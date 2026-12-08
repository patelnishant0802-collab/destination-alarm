import os, sqlite3, json
from functools import wraps
from flask import Flask, render_template, request, redirect, url_for, session, flash, jsonify, g
from werkzeug.security import generate_password_hash, check_password_hash

app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY", "dev-only-change-this-secret")
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("DATABASE_PATH", os.path.join(BASE_DIR, "destination_alarm.db"))

def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
    return g.db

@app.teardown_appcontext
def close_db(_error):
    db = g.pop("db", None)
    if db is not None:
        db.close()

def init_db():
    os.makedirs(os.path.dirname(DB_PATH) or ".", exist_ok=True)
    with sqlite3.connect(DB_PATH) as conn:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            full_name TEXT NOT NULL,
            email TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            security_question TEXT NOT NULL,
            security_answer_hash TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS journeys (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            destination_name TEXT NOT NULL,
            lat REAL NOT NULL,
            lng REAL NOT NULL,
            alert_km REAL NOT NULL DEFAULT 2,
            status TEXT NOT NULL DEFAULT 'active',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS settings (
            user_id INTEGER PRIMARY KEY,
            theme TEXT DEFAULT 'light',
            notifications INTEGER DEFAULT 1,
            date_format TEXT DEFAULT 'DD/MM/YYYY',
            time_format TEXT DEFAULT '12',
            language TEXT DEFAULT 'English',
            country TEXT DEFAULT 'India',
            FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS login_activity (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            ip TEXT,
            device TEXT,
            logged_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        """)

def current_user():
    uid = session.get("user_id")
    if not uid:
        return None
    return get_db().execute("SELECT id, username, full_name, email, created_at FROM users WHERE id=?", (uid,)).fetchone()

def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not current_user():
            return redirect(url_for("login"))
        return fn(*args, **kwargs)
    return wrapper

@app.context_processor
def inject_user():
    user = current_user()
    prefs = {}
    if user:
        row = get_db().execute("SELECT * FROM settings WHERE user_id=?", (user["id"],)).fetchone()
        if row:
            prefs = dict(row)
    return {"current_user": user, "prefs": prefs}

@app.route("/")
def index():
    return redirect(url_for("dashboard" if current_user() else "login"))

@app.route("/register", methods=["GET", "POST"])
def register():
    if request.method == "POST":
        name = request.form.get("full_name", "").strip()
        username = request.form.get("username", "").strip().lower()
        email = request.form.get("email", "").strip()
        password = request.form.get("password", "")
        question = request.form.get("security_question", "").strip()
        answer = request.form.get("security_answer", "").strip().lower()
        if not all([name, username, email, password, question, answer]):
            flash("Please complete every field.", "error")
        elif len(username) < 3 or len(password) < 8:
            flash("Username must be 3+ characters and password must be at least 8 characters.", "error")
        else:
            try:
                db = get_db()
                cur = db.execute("""INSERT INTO users(username,full_name,email,password_hash,security_question,security_answer_hash)
                    VALUES(?,?,?,?,?,?)""",
                    (username, name, email, generate_password_hash(password), question, generate_password_hash(answer)))
                db.execute("INSERT INTO settings(user_id) VALUES(?)", (cur.lastrowid,))
                db.commit()
                flash("Account created. Please log in.", "success")
                return redirect(url_for("login"))
            except sqlite3.IntegrityError:
                flash("That username is already registered.", "error")
    return render_template("register.html")

@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        username = request.form.get("username", "").strip().lower()
        password = request.form.get("password", "")
        user = get_db().execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        if user and check_password_hash(user["password_hash"], password):
            session.clear()
            session["user_id"] = user["id"]
            db = get_db()
            db.execute("INSERT INTO login_activity(user_id,ip,device) VALUES(?,?,?)",
                       (user["id"], request.remote_addr, request.headers.get("User-Agent", "")[:180]))
            db.commit()
            return redirect(url_for("dashboard"))
        flash("Username or password is incorrect.", "error")
    return render_template("login.html")

@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("login"))

@app.route("/forgot-password", methods=["GET", "POST"])
def forgot_password():
    question = None
    if request.method == "POST":
        username = request.form.get("username", "").strip().lower()
        user = get_db().execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        if user and not request.form.get("new_password"):
            question = user["security_question"]
            session["reset_username"] = username
        elif user and session.get("reset_username") == username:
            answer = request.form.get("security_answer", "").strip().lower()
            new_password = request.form.get("new_password", "")
            if check_password_hash(user["security_answer_hash"], answer) and len(new_password) >= 8:
                get_db().execute("UPDATE users SET password_hash=? WHERE id=?",
                                 (generate_password_hash(new_password), user["id"]))
                get_db().commit()
                session.pop("reset_username", None)
                flash("Password updated. Please log in.", "success")
                return redirect(url_for("login"))
            flash("Answer is incorrect or password is too short.", "error")
            question = user["security_question"]
        else:
            flash("If the username exists, its security question will be shown.", "error")
    return render_template("forgot.html", question=question)

@app.route("/dashboard")
@login_required
def dashboard():
    journeys = get_db().execute("SELECT * FROM journeys WHERE user_id=? AND status='active' ORDER BY id DESC",
                                (session["user_id"],)).fetchall()
    return render_template("dashboard.html", journeys=journeys)

@app.route("/api/journeys", methods=["GET", "POST"])
@login_required
def journeys_api():
    db = get_db()
    uid = session["user_id"]
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        try:
            name = str(data["name"]).strip()[:100]
            lat, lng = float(data["lat"]), float(data["lng"])
            alert_km = float(data.get("alert_km", 2))
            if not name or not (-90 <= lat <= 90) or not (-180 <= lng <= 180) or not (0.1 <= alert_km <= 50):
                raise ValueError()
        except (KeyError, TypeError, ValueError):
            return jsonify(error="Enter a destination and valid coordinates/alert distance."), 400
        db.execute("UPDATE journeys SET status='paused' WHERE user_id=? AND status='active'", (uid,))
        cur = db.execute("INSERT INTO journeys(user_id,destination_name,lat,lng,alert_km) VALUES(?,?,?,?,?)",
                         (uid, name, lat, lng, alert_km))
        db.commit()
        return jsonify(id=cur.lastrowid, message="Journey saved.")
    rows = db.execute("SELECT * FROM journeys WHERE user_id=? ORDER BY id DESC LIMIT 20", (uid,)).fetchall()
    return jsonify([dict(r) for r in rows])

@app.route("/api/journeys/<int:journey_id>", methods=["DELETE", "PATCH"])
@login_required
def journey_detail(journey_id):
    db = get_db()
    row = db.execute("SELECT * FROM journeys WHERE id=? AND user_id=?", (journey_id, session["user_id"])).fetchone()
    if not row:
        return jsonify(error="Journey not found."), 404
    if request.method == "DELETE":
        db.execute("DELETE FROM journeys WHERE id=?", (journey_id,))
    else:
        db.execute("UPDATE journeys SET status='completed' WHERE id=?", (journey_id,))
    db.commit()
    return jsonify(ok=True)

@app.route("/profile")
@login_required
def profile():
    count = get_db().execute("SELECT COUNT(*) FROM journeys WHERE user_id=?", (session["user_id"],)).fetchone()[0]
    return render_template("profile.html", journey_count=count)

@app.route("/settings", methods=["GET", "POST"])
@login_required
def settings():
    db = get_db()
    if request.method == "POST":
        db.execute("""UPDATE settings SET theme=?,notifications=?,date_format=?,time_format=?,language=?,country=?
                      WHERE user_id=?""",
                   (request.form.get("theme", "light"), 1 if request.form.get("notifications") else 0,
                    request.form.get("date_format", "DD/MM/YYYY"), request.form.get("time_format", "12"),
                    request.form.get("language", "English"), request.form.get("country", "India"), session["user_id"]))
        db.commit()
        flash("Settings saved.", "success")
        return redirect(url_for("settings"))
    activity = db.execute("SELECT * FROM login_activity WHERE user_id=? ORDER BY id DESC LIMIT 10",
                          (session["user_id"],)).fetchall()
    return render_template("settings.html", activity=activity)

@app.route("/change-password", methods=["POST"])
@login_required
def change_password():
    old = request.form.get("old_password", "")
    new = request.form.get("new_password", "")
    user = get_db().execute("SELECT * FROM users WHERE id=?", (session["user_id"],)).fetchone()
    if check_password_hash(user["password_hash"], old) and len(new) >= 8:
        get_db().execute("UPDATE users SET password_hash=? WHERE id=?", (generate_password_hash(new), user["id"]))
        get_db().commit()
        flash("Password changed.", "success")
    else:
        flash("Check your current password. New password must be at least 8 characters.", "error")
    return redirect(url_for("settings"))

@app.route("/premium")
@login_required
def premium():
    return render_template("premium.html")

with app.app_context():
    init_db()

if __name__ == "__main__":
    app.run(debug=False)
