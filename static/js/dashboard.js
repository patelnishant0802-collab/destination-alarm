let map, destinationMarker, currentLocationMarker, selected = null, watchId = null, activeJourneyId = null, alarmPlayed = false;
const $ = id => document.getElementById(id);

function initMap(){
  const mapElement = $('map');
  if (!mapElement) return;
  if (typeof L === 'undefined') {
    mapElement.innerHTML = '<div class="map-error">The map library could not load. Check your internet connection, then refresh this page.</div>';
    return;
  }
  map = L.map('map').setView([23.0225,72.5714], 12);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);
  map.on('click', e => chooseDestination(e.latlng.lat,e.latlng.lng, 'Pinned destination'));
  setTimeout(() => map.invalidateSize(), 250);
}

function chooseDestination(lat,lng,name){
  selected = {lat,lng,name};
  if(destinationMarker) map.removeLayer(destinationMarker);
  destinationMarker = L.marker([lat,lng]).addTo(map).bindPopup('Destination: '+name).openPopup();
  $('destination-name').value = name;
  map.setView([lat,lng],15);
  $('search-results').innerHTML = '';
  saveDashboardDraft();
}

function saveDashboardDraft(){
  const draft = {
    search: $('place-search')?.value || '',
    destinationName: $('destination-name')?.value || '',
    alertKm: $('alert-km')?.value || '2',
    selected: selected
  };
  localStorage.setItem('destinationAlarmDraft', JSON.stringify(draft));
}

function restoreDashboardDraft(){
  const raw = localStorage.getItem('destinationAlarmDraft');
  if (!raw) return;
  try {
    const draft = JSON.parse(raw);
    if ($('place-search')) $('place-search').value = draft.search || '';
    if ($('destination-name')) $('destination-name').value = draft.destinationName || '';
    if ($('alert-km') && draft.alertKm) $('alert-km').value = draft.alertKm;
    if (draft.selected && map && Number.isFinite(Number(draft.selected.lat)) && Number.isFinite(Number(draft.selected.lng))) {
      selected = {lat:Number(draft.selected.lat), lng:Number(draft.selected.lng), name:draft.selected.name || 'Selected destination'};
      destinationMarker = L.marker([selected.lat, selected.lng]).addTo(map)
        .bindPopup('Destination: ' + selected.name);
      map.setView([selected.lat, selected.lng], 15);
    }
    if ($('threshold') && $('alert-km')) $('threshold').textContent = $('alert-km').value + ' km';
  } catch (error) {
    console.warn('Could not restore saved dashboard draft:', error);
  }
}

async function searchPlace(){
  const q = $('place-search').value.trim();
  if(!q) { alert('Type a place, area, station or address first.'); return; }
  $('search-btn').disabled = true;
  $('search-results').textContent = 'Searching places…';
  try{
    const response = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q='+encodeURIComponent(q));
    if(!response.ok) throw new Error('Search service returned an error.');
    const results = await response.json();
    const holder = $('search-results');
    holder.innerHTML = '';
    if(!results.length){holder.textContent='No matching places found. Try a more specific search or click directly on the map.';return;}
    results.forEach(p=>{
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'search-result';
      item.textContent = p.display_name;
      item.addEventListener('click',()=>chooseDestination(Number(p.lat),Number(p.lon),p.display_name.split(',').slice(0,2).join(',')));
      holder.appendChild(item);
    });
  }catch(e){
    $('search-results').textContent = 'Place search could not connect. Check your internet connection, or click directly on the map.';
  }finally{$('search-btn').disabled=false;}
}

function haversine(lat1,lon1,lat2,lon2){
  const R=6371, rad=x=>x*Math.PI/180, dLat=rad(lat2-lat1),dLon=rad(lon2-lon1);
  const a=Math.sin(dLat/2)**2+Math.cos(rad(lat1))*Math.cos(rad(lat2))*Math.sin(dLon/2)**2;
  return 2*R*Math.asin(Math.sqrt(a));
}

async function startJourney(){
  if(!selected){alert('Search for a destination or click a point on the map first.');return;}
  if(!navigator.geolocation){alert('This browser does not support location services.');return;}
  const payload={name:$('destination-name').value.trim()||selected.name,lat:selected.lat,lng:selected.lng,alert_km:Number($('alert-km').value)};
  const res=await fetch('/api/journeys',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const data=await res.json();
  if(!res.ok){alert(data.error||'Could not save journey.');return;}
  activeJourneyId=data.id; alarmPlayed=false;
  $('status-title').textContent='Journey monitoring';
  $('status-text').textContent='Keep this page open and location enabled.';
  $('threshold').textContent=payload.alert_km+' km';
  $('stop-monitor').disabled=false;
  if(watchId!==null) navigator.geolocation.clearWatch(watchId);
  watchId=navigator.geolocation.watchPosition(updatePosition, err=>{
    $('status-text').textContent='Location error: '+err.message+'. Check browser location permission.';
  }, {enableHighAccuracy:true,maximumAge:3000,timeout:15000});
}

function updatePosition(position){
  if(!selected) return;
  const {latitude,longitude}=position.coords;
  const km=haversine(latitude,longitude,selected.lat,selected.lng);
  $('distance').textContent=km.toFixed(2)+' km';
  if(currentLocationMarker) currentLocationMarker.setLatLng([latitude,longitude]);
  else currentLocationMarker=L.circleMarker([latitude,longitude],{radius:8,color:'#168653'}).addTo(map).bindPopup('Your current location');
  if(km<=Number($('alert-km').value) && !alarmPlayed){
    alarmPlayed=true;
    $('status-title').textContent='You are near your destination!';
    $('status-text').textContent='Your destination alarm is active. Please check your surroundings.';
    playAlarm();
    if('Notification' in window && Notification.permission==='granted')
      new Notification('Destination Alarm',{body:'You are approaching '+$('destination-name').value});
  }
}

function playAlarm(){
  const audio=$('alarm-audio');
  if(audio.src){audio.play().catch(()=>alert('Tap Test sound first to allow audio playback.'));}
  else{
    try{
      const ctx=new (window.AudioContext||window.webkitAudioContext)();
      const osc=ctx.createOscillator(),gain=ctx.createGain();
      osc.connect(gain);gain.connect(ctx.destination);osc.frequency.value=880;gain.gain.value=.15;
      osc.start();osc.stop(ctx.currentTime+1.2);
    }catch(e){}
  }
}

function stopMonitoring(){
  if(watchId!==null) navigator.geolocation.clearWatch(watchId);
  watchId=null;activeJourneyId=null;
  $('status-title').textContent='Monitoring stopped';
  $('status-text').textContent='Start a new journey whenever you are ready.';
  $('stop-monitor').disabled=true;
}

$('search-btn').addEventListener('click',searchPlace);
$('place-search').addEventListener('keydown',e=>{if(e.key==='Enter')searchPlace();});
['place-search','destination-name','alert-km'].forEach(id => {
  $(id).addEventListener('input', saveDashboardDraft);
  $(id).addEventListener('change', saveDashboardDraft);
});
$('start-journey').addEventListener('click',startJourney);
$('stop-monitor').addEventListener('click',stopMonitoring);

$('use-location').addEventListener('click',()=>{
  if(!navigator.geolocation){alert('Your browser does not support location services.');return;}
  $('status-text').textContent='Finding your current location…';
  navigator.geolocation.getCurrentPosition(p=>{
    const lat=p.coords.latitude,lng=p.coords.longitude;
    map.setView([lat,lng],16);
    if(currentLocationMarker) currentLocationMarker.setLatLng([lat,lng]);
    else currentLocationMarker=L.circleMarker([lat,lng],{radius:9,color:'#168653'}).addTo(map);
    currentLocationMarker.bindPopup('Your current location').openPopup();
    $('status-text').textContent='Your current location is shown on the map. Search or click to choose your destination.';
  },e=>{
    let msg=e.code===1?'Location permission was denied. Allow location access in your browser settings.':
            e.code===2?'Your location is unavailable. Check device location services.':
            'Location request timed out. Try again.';
    $('status-text').textContent=msg;alert(msg);
  },{enableHighAccuracy:true,timeout:15000,maximumAge:0});
});

$('ringtone').addEventListener('change',e=>{
  const file=e.target.files[0];if(!file)return;
  $('alarm-audio').src=URL.createObjectURL(file);
});
$('test-sound').addEventListener('click',()=>{
  if($('alarm-audio').src)$('alarm-audio').play().catch(()=>alert('Tap again to allow audio.'));
  else playAlarm();
});

initMap();
restoreDashboardDraft();
