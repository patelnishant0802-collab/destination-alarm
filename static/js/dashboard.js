
let map, destinationMarker, currentLocationMarker;
let selected = null;
let watchId = null;
let activeJourneyId = null;
let alarmPlayed = false;
let alarmContext = null;
let alarmOscillator = null;
let alarmGain = null;

const $ = id => document.getElementById(id);

function initMap() {
  const mapElement = $('map');
  if (!mapElement) return;

  if (typeof L === 'undefined') {
    mapElement.innerHTML = '<div class="map-error">Map library could not load. Refresh the page.</div>';
    return;
  }

  map = L.map('map').setView([23.0225, 72.5714], 12);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  map.on('click', e => {
    chooseDestination(e.latlng.lat, e.latlng.lng, 'Pinned destination');
  });

  setTimeout(() => map.invalidateSize(), 250);
}

function chooseDestination(lat, lng, name) {
  selected = { lat, lng, name };

  if (destinationMarker) map.removeLayer(destinationMarker);

  destinationMarker = L.marker([lat, lng])
    .addTo(map)
    .bindPopup('Destination: ' + name)
    .openPopup();

  $('destination-name').value = name;
  map.setView([lat, lng], 15);
  $('search-results').innerHTML = '';

  saveDashboardDraft();
}

function saveDashboardDraft() {
  const draft = {
    search: $('place-search').value || '',
    destinationName: $('destination-name').value || '',
    alertKm: $('alert-km').value || '2',
    selected: selected
  };

  localStorage.setItem('destinationAlarmDraft', JSON.stringify(draft));
}

function restoreDashboardDraft() {
  const raw = localStorage.getItem('destinationAlarmDraft');
  if (!raw) return;

  try {
    const draft = JSON.parse(raw);

    $('place-search').value = draft.search || '';
    $('destination-name').value = draft.destinationName || '';

    if (draft.alertKm) {
      $('alert-km').value = draft.alertKm;
    }

    if (draft.selected && map) {
      const lat = Number(draft.selected.lat);
      const lng = Number(draft.selected.lng);

      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        selected = {
          lat,
          lng,
          name: draft.selected.name || 'Selected destination'
        };

        destinationMarker = L.marker([lat, lng])
          .addTo(map)
          .bindPopup('Destination: ' + selected.name);

        map.setView([lat, lng], 15);
      }
    }

    $('threshold').textContent = $('alert-km').value + ' km';
  } catch (error) {
    console.warn('Could not restore dashboard draft:', error);
  }
}

async function searchPlace() {
  const q = $('place-search').value.trim();

  if (!q) {
    alert('Type a place or address first.');
    return;
  }

  $('search-btn').disabled = true;
  $('search-results').textContent = 'Searching places…';

  try {
    const response = await fetch(
      'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=' +
      encodeURIComponent(q)
    );

    if (!response.ok) throw new Error('Search failed');

    const results = await response.json();
    const holder = $('search-results');

    holder.innerHTML = '';

    if (!results.length) {
      holder.textContent = 'No matching places found.';
      return;
    }

    results.forEach(p => {
      const item = document.createElement('button');

      item.type = 'button';
      item.className = 'search-result';
      item.textContent = p.display_name;

      item.addEventListener('click', () => {
        chooseDestination(
          Number(p.lat),
          Number(p.lon),
          p.display_name.split(',').slice(0, 2).join(',')
        );
      });

      holder.appendChild(item);
    });

  } catch (error) {
    $('search-results').textContent =
      'Place search failed. Check your internet connection.';
  } finally {
    $('search-btn').disabled = false;
  }
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const rad = x => x * Math.PI / 180;

  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) *
    Math.cos(rad(lat2)) *
    Math.sin(dLon / 2) ** 2;

  return 2 * R * Math.asin(Math.sqrt(a));
}

async function startJourney() {
  if (activeJourneyId !== null) {
    alert('A journey is already running.');
    return;
  }

  if (!selected) {
    alert('Select a destination on the map first.');
    return;
  }

  if (!navigator.geolocation) {
    alert('This browser does not support location services.');
    return;
  }

  const payload = {
    name: $('destination-name').value.trim() || selected.name,
    lat: selected.lat,
    lng: selected.lng,
    alert_km: Number($('alert-km').value)
  };

  try {
    const res = await fetch('/api/journeys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await res.json();

    if (!res.ok) {
      alert(data.error || 'Could not save journey.');
      return;
    }

    activeJourneyId = data.id;
    alarmPlayed = false;

    $('status-title').textContent = 'Journey monitoring';
    $('status-text').textContent =
      'Your journey is active. Keep this page open and location enabled.';

    $('threshold').textContent = payload.alert_km + ' km';

    $('start-journey').disabled = true;
    $('stop-journey').disabled = false;
    $('stop-alarm').disabled = true;

    if (watchId !== null) {
      navigator.geolocation.clearWatch(watchId);
    }

    watchId = navigator.geolocation.watchPosition(
      updatePosition,
      error => {
        $('status-text').textContent =
          'Location error: ' + error.message +
          '. Check browser location permission.';
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 15000
      }
    );

  } catch (error) {
    alert('Could not start journey. Check your internet connection.');
  }
}

function updatePosition(position) {
  if (!selected || activeJourneyId === null) return;

  const latitude = position.coords.latitude;
  const longitude = position.coords.longitude;

  const km = haversine(
    latitude,
    longitude,
    selected.lat,
    selected.lng
  );

  $('distance').textContent = km.toFixed(2) + ' km';

  if (currentLocationMarker) {
    currentLocationMarker.setLatLng([latitude, longitude]);
  } else {
    currentLocationMarker = L.circleMarker(
      [latitude, longitude],
      { radius: 8, color: '#168653' }
    ).addTo(map).bindPopup('Your current location');
  }

  if (km <= Number($('alert-km').value) && !alarmPlayed) {
    alarmPlayed = true;

    $('status-title').textContent = 'You are near your destination!';
    $('status-text').textContent =
      'Your destination alarm is active. Please check your surroundings.';

    $('stop-alarm').disabled = false;

    playAlarm();

    if ('Notification' in window &&
        Notification.permission === 'granted') {
      new Notification('Destination Alarm', {
        body: 'You are approaching ' + $('destination-name').value
      });
    }
  }
}

function playAlarm() {
  const audio = $('alarm-audio');

  if (audio.src) {
    audio.currentTime = 0;
    audio.play().catch(() => {
      alert('Tap Test sound first to allow audio playback.');
    });
    return;
  }

  try {
    alarmContext = new (window.AudioContext || window.webkitAudioContext)();

    alarmOscillator = alarmContext.createOscillator();
    alarmGain = alarmContext.createGain();

    alarmOscillator.connect(alarmGain);
    alarmGain.connect(alarmContext.destination);

    alarmOscillator.type = 'sine';
    alarmOscillator.frequency.value = 880;
    alarmGain.gain.value = 0.15;

    alarmOscillator.start();

  } catch (error) {
    console.error('Could not play alarm:', error);
  }
}

function stopAlarm() {
  const audio = $('alarm-audio');

  audio.pause();
  audio.currentTime = 0;

  if (alarmOscillator) {
    try {
      alarmOscillator.stop();
      alarmOscillator.disconnect();
    } catch (error) {}

    alarmOscillator = null;
  }

  if (alarmGain) {
    alarmGain.disconnect();
    alarmGain = null;
  }

  if (alarmContext) {
    alarmContext.close().catch(() => {});
    alarmContext = null;
  }

  $('stop-alarm').disabled = true;

  if (activeJourneyId !== null) {
    $('status-text').textContent =
      'Alarm stopped. Journey monitoring is still active.';
  }
}

function stopJourney() {
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
  }

  watchId = null;
  activeJourneyId = null;

  stopAlarm();

  $('status-title').textContent = 'Journey stopped';
  $('status-text').textContent =
    'Monitoring has stopped. Start a new journey whenever you are ready.';

  $('distance').textContent = '—';

  $('start-journey').disabled = false;
  $('stop-journey').disabled = true;
  $('stop-alarm').disabled = true;
}

$('search-btn').addEventListener('click', searchPlace);

$('place-search').addEventListener('keydown', e => {
  if (e.key === 'Enter') searchPlace();
});

['place-search', 'destination-name', 'alert-km'].forEach(id => {
  $(id).addEventListener('input', saveDashboardDraft);
  $(id).addEventListener('change', saveDashboardDraft);
});

$('start-journey').addEventListener('click', startJourney);
$('stop-journey').addEventListener('click', stopJourney);
$('stop-alarm').addEventListener('click', stopAlarm);

$('use-location').addEventListener('click', () => {
  if (!navigator.geolocation) {
    alert('Your browser does not support location services.');
    return;
  }

  $('status-text').textContent = 'Finding your current location…';

  navigator.geolocation.getCurrentPosition(
    p => {
      const lat = p.coords.latitude;
      const lng = p.coords.longitude;

      map.setView([lat, lng], 16);

      if (currentLocationMarker) {
        currentLocationMarker.setLatLng([lat, lng]);
      } else {
        currentLocationMarker = L.circleMarker(
          [lat, lng],
          { radius: 9, color: '#168653' }
        ).addTo(map);
      }

      currentLocationMarker
        .bindPopup('Your current location')
        .openPopup();

      $('status-text').textContent =
        'Your current location is shown on the map.';
    },
    error => {
      let msg = 'Location request timed out. Try again.';

      if (error.code === 1) {
        msg = 'Location permission was denied. Allow location access in your browser.';
      } else if (error.code === 2) {
        msg = 'Your location is unavailable. Check device location services.';
      }

      $('status-text').textContent = msg;
      alert(msg);
    },
    {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0
    }
  );
});

$('ringtone').addEventListener('change', e => {
  const file = e.target.files[0];

  if (!file) return;

  $('alarm-audio').src = URL.createObjectURL(file);
});

$('test-sound').addEventListener('click', () => {
  if ($('alarm-audio').src) {
    $('alarm-audio').play().catch(() => {
      alert('Tap again to allow audio playback.');
    });
  } else {
    playAlarm();
  }
});

initMap();
restoreDashboardDraft();
