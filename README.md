# Destination Alarm

A beginner-friendly Flask prototype for a location-based travel alarm.

## Features
- Account registration/login and password reset using a security question (prototype only)
- Interactive map using Leaflet and OpenStreetMap
- Select a destination by searching or clicking the map
- Save an active journey and choose an alert radius in kilometres
- Browser GPS monitoring while the dashboard remains open
- Browser-selected custom ringtone (the audio file stays on the user's device)
- Profile, settings, theme, and login activity

## Run in PyCharm or VS Code
1. Open this folder.
2. Create and activate a virtual environment.
3. Install dependencies: `pip install -r requirements.txt`
4. Run: `python app.py`
5. Open http://127.0.0.1:5000

## Important limitations
This is a web prototype, not a guaranteed background mobile alarm. Keep the dashboard open, allow location access, and keep the device/browser active. Mobile browsers may suspend GPS and audio when the screen is locked or the tab is backgrounded. A native Android app is needed for reliable background geofencing and alarm delivery.

The alarm radius is measured in kilometres, not minutes. Estimated travel time depends on route, traffic, transport mode, and GPS speed; this prototype uses a simple distance threshold.

SQLite is suitable for local development. For a public multi-user deployment, use a persistent database (preferably managed PostgreSQL) and configure backups. Do not rely on an ephemeral hosting filesystem for user data.

The password-reset security question is a learning-project placeholder, not production-grade account recovery. Two-factor authentication and biometric authentication are not implemented in this web prototype. Browser biometrics require a secure WebAuthn implementation; device biometrics belong in a native mobile app.

OpenStreetMap map data and public geocoding services are subject to their usage policies. Do not send automated high-volume requests.
