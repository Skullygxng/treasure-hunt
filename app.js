'use strict';

/* ============================================================
   Treasure Hunt — a game for children aged 3 to 6.

   Two big buttons: FIND IT and HIDE IT.
   Pictures instead of riddles. No reading, no typing.
   The phone talks, and a ring grows from cold to hot as the
   child walks towards the next picture.

   Clues are real coordinates: the hider pins each picture where
   they stand (or points the camera at it), and the seeker's
   phone measures the distance and bearing back to it.
   ============================================================ */

const STORE_KEY = 'treasure-hunt.kids.v1';
const BUILD = '8';

const METERS_PER_DEGREE_LATITUDE = 111132;
const EYE_HEIGHT = 1.4;
const MAX_AIM_DISTANCE = 12;
const PRACTICE_ORIGIN = { lat: 51.5007, lon: -0.1246 };

const PICTURES = [
  { emoji: '🧸', word: 'teddy' },
  { emoji: '⚽️', word: 'ball' },
  { emoji: '🍎', word: 'apple' },
  { emoji: '🪁', word: 'kite' },
  { emoji: '🐶', word: 'puppy' },
  { emoji: '🚗', word: 'car' },
  { emoji: '🌸', word: 'flower' },
  { emoji: '🎈', word: 'balloon' }
];

const app = document.getElementById('app');
const modalEl = document.getElementById('modal');

const state = { screen: 'home', huntId: null };
const draft = { kind: 'picture', emoji: '🧸', word: 'teddy' };

let hunts = loadHunts();
let muted = loadMuted();
let lastSaid = '';
let lastTargetId = null;
let lastWarmLevel = 0;
let lastWarmTime = 0;

let practiceWalk = 0;
let seekRaf = null;
let seekRefs = null;
let placeRaf = null;
let placeRefs = null;
let locationWatch = null;
let coarseWatch = null;
let cameraStream = null;
let orientationStarted = false;

const live = {
  position: null,
  positionAt: 0,
  heading: null,
  pitch: null,
  cameraReady: false,
  locationError: null,
  locationState: null,
  permission: null
};

/* ---------- storage ---------- */

function loadHunts() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function saveHunts() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(hunts));
  } catch (error) {
    /* the game still works for this visit */
  }
}

function loadMuted() {
  try {
    return localStorage.getItem(STORE_KEY + '.muted') === '1';
  } catch (error) {
    return false;
  }
}

function saveMuted() {
  try {
    localStorage.setItem(STORE_KEY + '.muted', muted ? '1' : '0');
  } catch (error) {
    /* speech is a bonus */
  }
}

function uid() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  return 'h-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

function huntById(id) {
  return hunts.find(function (item) { return item.id === id; }) || null;
}

/* ---------- hunt helpers ---------- */

function foundCount(hunt) {
  return hunt.clues.filter(function (clue) { return clue.isFound; }).length;
}

function isReady(hunt) {
  return hunt.clues.length > 0 && !!hunt.treasure;
}

function isComplete(hunt) {
  return isReady(hunt) && foundCount(hunt) === hunt.clues.length && !!hunt.treasure.isOpened;
}

function resetHunt(hunt) {
  hunt.clues.forEach(function (clue) {
    clue.isFound = false;
    clue.foundAt = null;
  });
  if (hunt.treasure) {
    hunt.treasure.isOpened = false;
    hunt.treasure.openedAt = null;
  }
  hunt.startedAt = null;
  hunt.finishedAt = null;
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
  });
}

function dotsMarkup(done, total) {
  let markup = '';
  for (let index = 0; index < total; index += 1) {
    markup += '<span class="dot-big' + (index < done ? ' filled' : '') + '"></span>';
  }
  return markup;
}

/* ---------- speech ---------- */

function speak(text) {
  if (muted || !text) return;
  if (text === lastSaid) return;
  lastSaid = text;

  if (!('speechSynthesis' in window) || typeof window.SpeechSynthesisUtterance !== 'function') return;

  try {
    window.speechSynthesis.cancel();
    const utterance = new window.SpeechSynthesisUtterance(text);
    utterance.rate = 0.88;
    utterance.pitch = 1.2;
    window.speechSynthesis.speak(utterance);
  } catch (error) {
    /* a silent game is still a game */
  }
}

/* ---------- geo ---------- */

function metersPerDegreeLongitude(latitude) {
  return Math.max(1, 111320 * Math.cos(latitude * Math.PI / 180));
}

function offsetMeters(from, to) {
  return {
    east: (to.lon - from.lon) * metersPerDegreeLongitude(from.lat),
    north: (to.lat - from.lat) * METERS_PER_DEGREE_LATITUDE
  };
}

function distanceBetween(a, b) {
  const offset = offsetMeters(a, b);
  return Math.sqrt(offset.east * offset.east + offset.north * offset.north);
}

function bearingBetween(a, b) {
  const offset = offsetMeters(a, b);
  let degrees = Math.atan2(offset.east, offset.north) * 180 / Math.PI;
  if (degrees < 0) degrees += 360;
  return degrees;
}

function normalizeDegrees(degrees) {
  let value = degrees % 360;
  if (value > 180) value -= 360;
  if (value < -180) value += 360;
  return value;
}

function coordinateFrom(origin, north, east) {
  return {
    lat: origin.lat + north / METERS_PER_DEGREE_LATITUDE,
    lon: origin.lon + east / metersPerDegreeLongitude(origin.lat)
  };
}

function coordinateAtDistance(distance, bearingDegrees) {
  const radians = bearingDegrees * Math.PI / 180;
  return coordinateFrom(live.position, Math.cos(radians) * distance, Math.sin(radians) * distance);
}

function stepsText(meters) {
  const steps = Math.max(1, Math.round(meters / 0.65));
  return 'About ' + steps + (steps === 1 ? ' step' : ' steps') + ' away';
}

/* ---------- targets ---------- */

function remainingTargets(hunt) {
  const list = hunt.clues
    .filter(function (clue) { return !clue.isFound; })
    .map(function (clue) {
      return {
        id: clue.id,
        kind: 'clue',
        emoji: clue.emoji,
        word: clue.riddle,
        lat: clue.lat,
        lon: clue.lon
      };
    });

  if (hunt.treasure && !hunt.treasure.isOpened && foundCount(hunt) === hunt.clues.length) {
    list.push({
      id: hunt.treasure.id,
      kind: 'treasure',
      emoji: '🎁',
      word: 'treasure',
      lat: hunt.treasure.lat,
      lon: hunt.treasure.lon
    });
  }

  return list;
}

function nearestTarget(targets, position) {
  if (!position || !targets.length) return null;

  let best = null;
  targets.forEach(function (target) {
    const distance = distanceBetween(position, target);
    if (!best || distance < best.distance) {
      best = { target: target, distance: distance, bearing: bearingBetween(position, target) };
    }
  });
  return best;
}

/// How warm the child is: 0 cold, 1 cool, 2 warm, 3 hot enough to tap.
function warmth(distance, radius) {
  if (distance <= radius) return 3;
  if (distance <= Math.max(radius * 2.5, 25)) return 2;
  if (distance <= 60) return 1;
  return 0;
}

/// A loose fix gets a slightly wider ring, but never so wide that a picture can
/// be collected from across a garden.
function revealRadius(position) {
  const accuracy = position && position.accuracy ? position.accuracy : 10;
  return Math.max(6, Math.min(15, accuracy + 3));
}

/* ---------- sensors ---------- */

function requestOrientation() {
  if (orientationStarted) return;

  const start = function () {
    if (orientationStarted) return;
    orientationStarted = true;
    window.addEventListener('deviceorientation', onOrientation, true);
    window.addEventListener('deviceorientationabsolute', onOrientation, true);
  };

  if (typeof DeviceOrientationEvent !== 'undefined'
      && typeof DeviceOrientationEvent.requestPermission === 'function') {
    DeviceOrientationEvent.requestPermission().then(function (response) {
      if (response === 'granted') start();
    }).catch(function () {
      /* the distance ring still guides the child */
    });
  } else {
    start();
  }
}

function onOrientation(event) {
  let value = null;

  if (typeof event.webkitCompassHeading === 'number' && event.webkitCompassHeading >= 0) {
    value = event.webkitCompassHeading;
  } else if (typeof event.alpha === 'number') {
    value = (360 - event.alpha) % 360;
  }

  if (value !== null) {
    if (live.heading === null) {
      live.heading = value;
    } else {
      const delta = normalizeDegrees(value - live.heading);
      live.heading = (live.heading + delta * 0.25 + 360) % 360;
    }
  }

  if (typeof event.beta === 'number') {
    live.pitch = event.beta;
  }
}

function startLocation() {
  if (!navigator.geolocation) {
    live.locationState = 'unsupported';
    return;
  }

  if (locationWatch === null) {
    locationWatch = navigator.geolocation.watchPosition(onLocation, onLocationError, {
      enableHighAccuracy: true,
      maximumAge: 5000,
      timeout: 30000
    });
  }

  if (coarseWatch === null) {
    coarseWatch = navigator.geolocation.watchPosition(onLocation, onCoarseError, {
      enableHighAccuracy: false,
      maximumAge: 15000,
      timeout: 30000
    });
  }
}

function onLocation(position) {
  const next = {
    lat: position.coords.latitude,
    lon: position.coords.longitude,
    accuracy: position.coords.accuracy
  };
  const now = Date.now();

  // A coarse fix must not throw away a sharp one that is still recent.
  if (live.position && next.accuracy > live.position.accuracy + 20 && now - live.positionAt < 15000) {
    return;
  }

  live.position = next;
  live.positionAt = now;
  live.locationError = null;
  live.locationState = 'ready';
}

function onLocationError(error) {
  const code = error ? error.code : 0;

  if (code === 1) {
    live.locationState = 'denied';
    live.locationError = 'Location is off.';
    return;
  }

  if (live.position) return;

  if (code === 3) {
    live.locationState = 'searching';
    if (locationWatch !== null) {
      navigator.geolocation.clearWatch(locationWatch);
      locationWatch = null;
      window.setTimeout(function () {
        if (!live.position) startLocation();
      }, 2500);
    }
    return;
  }

  live.locationState = 'unavailable';
}

function onCoarseError() {
  /* the fine watch reports what matters */
}

function stopWatches() {
  if (!navigator.geolocation) return;

  if (locationWatch !== null) {
    navigator.geolocation.clearWatch(locationWatch);
    locationWatch = null;
  }
  if (coarseWatch !== null) {
    navigator.geolocation.clearWatch(coarseWatch);
    coarseWatch = null;
  }
}

function startCamera() {
  if (cameraStream || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    window.setTimeout(function () {
      if (live.cameraReady) return;
      const hint = document.getElementById('camera-hint');
      if (hint) hint.classList.add('visible');
    }, 2500);
    return;
  }

  // If the camera never arrives, say so rather than showing a black square.
  window.setTimeout(function () {
    if (live.cameraReady) return;
    const hint = document.getElementById('camera-hint');
    if (hint) hint.classList.add('visible');
  }, 2500);

  navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' } },
    audio: false
  }).then(function (stream) {
    const video = document.getElementById('camera');
    if (!video) {
      stream.getTracks().forEach(function (track) { track.stop(); });
      return;
    }
    cameraStream = stream;
    video.srcObject = stream;
    video.muted = true;
    video.setAttribute('playsinline', '');
    video.classList.add('live');
    const playing = video.play();
    if (playing && typeof playing.catch === 'function') playing.catch(function () {});
    live.cameraReady = true;
  }).catch(function () {
    live.cameraReady = false;
    const hint = document.getElementById('camera-hint');
    if (hint) hint.classList.add('visible');
  });
}

function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach(function (track) { track.stop(); });
    cameraStream = null;
  }
  live.cameraReady = false;
}

function startSensors() {
  requestOrientation();
  startLocation();
  startCamera();
}

/// What is standing between the page and a position, in plain words.
function environmentProblem() {
  if (window.isSecureContext === false) {
    return 'This page is not on https, so the browser blocks location.';
  }
  if (window.self !== window.top) {
    return 'This page is inside another app’s browser, which blocks location and the camera. Open the link in Safari.';
  }
  return '';
}

function watchPermission() {
  if (!navigator.permissions || !navigator.permissions.query) return;

  navigator.permissions.query({ name: 'geolocation' }).then(function (status) {
    live.permission = status.state;
    status.onchange = function () {
      live.permission = status.state;
    };
  }).catch(function () {
    live.permission = 'unknown';
  });
}

function diagnosticsText() {
  return 'v' + BUILD
    + ' · https ' + (window.isSecureContext ? 'yes' : 'no')
    + ' · in-app ' + (window.self !== window.top ? 'yes' : 'no')
    + ' · gps ' + (navigator.geolocation ? 'yes' : 'no')
    + ' · permission ' + (live.permission || 'unknown')
    + ' · state ' + (live.locationState || 'starting');
}

/* ---------- where the child is ---------- */

/// The real position, or — in a practice game with no GPS — a stand-in that
/// starts across the garden and walks closer each time the ring is tapped.
function seekPosition() {
  if (live.position) return live.position;

  const hunt = state.huntId ? huntById(state.huntId) : null;
  if (hunt && hunt.practiceOrigin) {
    const metres = Math.max(0, 12 - practiceWalk);
    return {
      lat: hunt.practiceOrigin.lat - metres / METERS_PER_DEGREE_LATITUDE,
      lon: hunt.practiceOrigin.lon,
      accuracy: 4
    };
  }

  return null;
}

/// Where the camera is aimed on the ground, from the phone's tilt.
function aimPlacement() {
  if (!live.position || live.heading === null) return null;

  const beta = live.pitch === null ? 70 : live.pitch;
  let downAngle = 90 - beta;
  let limited = false;

  if (downAngle < 5) {
    downAngle = 5;
    limited = true;
  }
  if (downAngle > 80) downAngle = 80;

  const reach = EYE_HEIGHT / Math.tan(downAngle * Math.PI / 180);
  const distance = Math.min(MAX_AIM_DISTANCE, Math.max(0.7, reach));

  return {
    distance: distance,
    limited: limited,
    coordinate: coordinateAtDistance(distance, live.heading)
  };
}

/// With no position at all, a picture is laid on a small practice grid so the
/// game can still be built and played. On the phone it goes on the spot.
function practicePoint(hunt) {
  if (!hunt.practiceOrigin) {
    hunt.practiceOrigin = {
      lat: live.position ? live.position.lat : PRACTICE_ORIGIN.lat,
      lon: live.position ? live.position.lon : PRACTICE_ORIGIN.lon
    };
  }

  const step = draft.kind === 'treasure' ? hunt.clues.length : hunt.clues.length;
  return coordinateFrom(hunt.practiceOrigin, 2 + step * 2, step % 2 === 0 ? 0.7 : -0.7);
}

/* ---------- rendering ---------- */

function render() {
  closeModal();
  lastSaid = '';
  lastTargetId = null;
  lastWarmLevel = 0;

  if (state.screen !== 'seek') stopSeekLoop();
  if (state.screen !== 'place') stopPlaceLoop();
  if (state.screen !== 'seek' && state.screen !== 'place') stopCamera();

  const hunt = state.huntId ? huntById(state.huntId) : null;

  switch (state.screen) {
    case 'hide':
      app.innerHTML = hunt ? hideView(hunt) : homeView();
      break;
    case 'place':
      app.innerHTML = placeView();
      break;
    case 'seek':
      app.innerHTML = hunt ? seekView(hunt) : homeView();
      break;
    case 'found':
      app.innerHTML = foundView();
      break;
    case 'finish':
      app.innerHTML = finishView();
      break;
    default:
      app.innerHTML = homeView();
  }

  if (state.screen === 'hide' && hunt) {
    speak('Hide the pictures. Tap one, then put it somewhere.');
  }

  if (state.screen === 'seek' && hunt) {
    buildSeekRefs();
    startSeekLoop();
  }

  if (state.screen === 'place') {
    buildPlaceRefs();
    requestOrientation();
    startLocation();
    startCamera();
    startPlaceLoop();
  }
}

/* ---------- views ---------- */

function homeView() {
  const ready = hunts.filter(function (hunt) { return isReady(hunt) && !isComplete(hunt); });
  const cards = ready.length > 1
    ? '<div class="hunt-cards">' + ready.map(function (hunt) {
      const picture = hunt.clues[0] ? hunt.clues[0].emoji : '🎁';
      return '<button class="hunt-card" data-action="play-hunt" data-id="' + hunt.id + '">'
        + '<span class="hunt-card-picture">' + picture + '</span>'
        + '<span class="dots">'
        + dotsMarkup(foundCount(hunt), hunt.clues.length + 1)
        + '</span>'
        + '</button>';
    }).join('') + '</div>'
    : '';

  return '<div class="screen home">'
    + '<div class="scroll home-scroll">'
    + '<div class="home-title">Treasure Hunt</div>'
    + '<button class="big-btn find" data-action="find">'
    + '<span class="big-btn-icon">🔍</span>Find it'
    + '</button>'
    + '<button class="big-btn hide" data-action="hide-new">'
    + '<span class="big-btn-icon">🎁</span>Hide it'
    + '</button>'
    + cards
    + '<div class="home-foot">'
    + '<button class="mute" data-action="mute">' + (muted ? '🔇' : '🔊') + '</button>'
    + '<span class="build">v' + BUILD + '</span>'
    + '</div>'
    + '</div>'
    + '</div>';
}

function hideView(hunt) {
  const hidden = hunt.clues.length + (hunt.treasure ? 1 : 0);
  const pictures = PICTURES.map(function (picture) {
    return '<button class="picture-tile" data-action="pick-picture"'
      + ' data-emoji="' + picture.emoji + '" data-word="' + picture.word + '">'
      + picture.emoji
      + '</button>';
  }).join('');

  return '<div class="screen">'
    + '<div class="topbar">'
    + '<button class="round-btn" data-action="go-home">‹</button>'
    + '<div class="topbar-title">Hide</div>'
    + '<span class="round-btn ghost"></span>'
    + '</div>'
    + '<div class="scroll">'
    + '<div class="dots">' + dotsMarkup(hidden, 4) + '</div>'
    + '<div class="kid-hint">Tap a picture, then put it somewhere.</div>'
    + '<div class="picture-grid">' + pictures + '</div>'
    + '<button class="big-btn treasure" data-action="pick-treasure">'
    + '<span class="big-btn-icon">🎁</span>Hide the treasure'
    + '</button>'
    + '</div>'
    + '<div class="footer">'
    + '<button class="big-btn go" data-action="start-find">'
    + '<span class="big-btn-icon">▶️</span>Let\'s find it!'
    + '</button>'
    + '</div>'
    + '</div>';
}

function placeView() {
  return '<div class="seek">'
    + '<video id="camera" class="camera" playsinline muted autoplay></video>'
    + '<div class="camera-hint" id="camera-hint">No camera here — tap the big button to put it at your feet.</div>'
    + '<div class="stage" id="stage">'
    + '<div class="place-float" id="place-marker" style="opacity:0.4">'
    + '<span class="marker-glow"></span>'
    + '<span class="place-float-glyph">' + escapeHtml(draft.emoji) + '</span>'
    + '</div>'
    + '</div>'
    + '<div class="topbar clean">'
    + '<button class="round-btn" data-action="back-to-hide">‹</button>'
    + '<div class="topbar-title">Put it here</div>'
    + '<span class="round-btn ghost"></span>'
    + '</div>'
    + '<div class="seek-bottom">'
    + '<div class="place-line" id="place-status">Getting ready…</div>'
    + '<button class="giant-btn" id="place-button" data-action="place-now">Put it here</button>'
    + '<button class="quiet-line" data-action="place-at-feet">Put it at my feet</button>'
    + '</div>'
    + '</div>';
}

function seekView(hunt) {
  const done = foundCount(hunt) + (hunt.treasure && hunt.treasure.isOpened ? 1 : 0);
  const total = hunt.clues.length + 1;
  const practice = !!hunt.practiceOrigin && !live.position;

  const kiteOpen = practice
    ? '<button class="kite" id="kite" data-action="practice-walk">'
    : '<div class="kite" id="kite">';
  const kiteClose = practice ? '</button>' : '</div>';

  return '<div class="seek">'
    + '<video id="camera" class="camera" playsinline muted autoplay></video>'
    + '<div class="camera-hint" id="camera-hint">No camera here — follow the ring.</div>'
    + '<div class="stage">'
    + kiteOpen
    + '<div class="kite-ring" id="kite-ring"></div>'
    + '<div class="kite-arrow" id="kite-arrow">'
    + '<svg viewBox="0 0 24 24" width="92" height="92" aria-hidden="true">'
    + '<path d="M12 2.4 20 21 12 16.6 4 21 Z" fill="#f2c151"/>'
    + '</svg>'
    + '</div>'
    + kiteClose
    + '</div>'
    + '<div class="topbar clean">'
    + '<button class="round-btn" data-action="go-home">‹</button>'
    + '<div class="dots">' + dotsMarkup(done, total) + '</div>'
    + '<span class="round-btn ghost"></span>'
    + '</div>'
    + '<button class="sensor-banner" id="seek-banner" data-action="sensor-help"></button>'
    + '<button class="compass-chip" id="compass-chip" data-action="sensor-help">🧭</button>'
    + '<div class="seek-bottom">'
    + '<button class="collect" id="collect" data-action="collect">'
    + '<span class="collect-picture" id="collect-picture">🧸</span>'
    + '</button>'
    + '</div>'
    + '</div>';
}

function foundView() {
  return '<div class="celebrate">'
    + '<div class="celebrate-picture">' + escapeHtml(draft.emoji) + '</div>'
    + '<div class="celebrate-title">You found it!</div>'
    + '<button class="big-btn go" data-action="next">'
    + '<span class="big-btn-icon">➜</span>Next'
    + '</button>'
    + '</div>';
}

function finishView() {
  return '<div class="celebrate">'
    + '<div class="celebrate-chest">🎁</div>'
    + '<div class="celebrate-title">Treasure!</div>'
    + '<div class="celebrate-sub">You found it all!</div>'
    + '<button class="big-btn go" data-action="play-again">'
    + '<span class="big-btn-icon">🔁</span>Again'
    + '</button>'
    + '<button class="big-btn quiet" data-action="go-home">'
    + '<span class="big-btn-icon">🏠</span>Home'
    + '</button>'
    + '</div>';
}

/* ---------- the seek loop ---------- */

function buildSeekRefs() {
  seekRefs = {
    kite: document.getElementById('kite'),
    ring: document.getElementById('kite-ring'),
    arrow: document.getElementById('kite-arrow'),
    collect: document.getElementById('collect'),
    picture: document.getElementById('collect-picture'),
    banner: document.getElementById('seek-banner'),
    compass: document.getElementById('compass-chip')
  };
}

function startSeekLoop() {
  stopSeekLoop();
  const tick = function (time) {
    updateSeek(time);
    seekRaf = window.requestAnimationFrame(tick);
  };
  seekRaf = window.requestAnimationFrame(tick);
}

function stopSeekLoop() {
  if (seekRaf) {
    window.cancelAnimationFrame(seekRaf);
    seekRaf = null;
  }
}

function updateSeek(time) {
  if (state.screen !== 'seek' || !seekRefs) return;

  const hunt = huntById(state.huntId);
  if (!hunt) return;

  const position = seekPosition();
  const targets = remainingTargets(hunt);
  const nearest = nearestTarget(targets, position);

  if (seekRefs.banner) {
    let message = '';
    if (hunt.practiceOrigin && !live.position) {
      message = 'Practice game — tap the ring to walk closer.';
    } else if (!position) {
      message = 'No location yet — a grown-up can tap here.';
    }
    seekRefs.banner.textContent = message;
    seekRefs.banner.classList.toggle('visible', message !== '');
  }

  if (!nearest) return;

  const radius = revealRadius(position);
  const warm = warmth(nearest.distance, radius);

  if (seekRefs.picture) seekRefs.picture.textContent = nearest.target.emoji;

  // The ring is always there, so the child can watch it grow hot.
  if (seekRefs.kite) seekRefs.kite.classList.add('visible');
  if (seekRefs.ring) seekRefs.ring.className = 'kite-ring warmth-' + warm;

  // The arrow only turns when the compass knows north; otherwise it stays hidden
  // rather than lying about the way.
  const showArrow = live.heading !== null && nearest.distance > radius;
  if (seekRefs.arrow) {
    seekRefs.arrow.style.display = showArrow ? 'grid' : 'none';
    if (showArrow) {
      const turn = normalizeDegrees(nearest.bearing - live.heading);
      seekRefs.arrow.style.transform = 'rotate(' + turn.toFixed(1) + 'deg)';
    }
  }

  if (seekRefs.compass) {
    seekRefs.compass.classList.toggle('visible', live.heading === null);
  }

  if (seekRefs.collect) {
    const close = nearest.distance <= radius;
    seekRefs.collect.className = 'collect warmth-' + warm + (close ? ' ready' : '');
  }

  if (lastTargetId !== nearest.target.id) {
    lastTargetId = nearest.target.id;
    lastWarmLevel = 0;
    speak(nearest.target.kind === 'treasure'
      ? 'Find the treasure'
      : 'Find the ' + (nearest.target.word || 'picture'));
  }

  if (warm >= 2 && lastWarmLevel < 2 && time - lastWarmTime > 2000) {
    lastWarmTime = time;
    speak('Warmer');
  }
  if (warm === 3 && lastWarmLevel < 3) {
    speak('Hot! Tap it!');
  }
  lastWarmLevel = warm;
}

/* ---------- the place loop ---------- */

function buildPlaceRefs() {
  placeRefs = {
    marker: document.getElementById('place-marker'),
    status: document.getElementById('place-status'),
    button: document.getElementById('place-button')
  };
}

function startPlaceLoop() {
  stopPlaceLoop();
  const tick = function () {
    updatePlace();
    placeRaf = window.requestAnimationFrame(tick);
  };
  placeRaf = window.requestAnimationFrame(tick);
}

function stopPlaceLoop() {
  if (placeRaf) {
    window.cancelAnimationFrame(placeRaf);
    placeRaf = null;
  }
}

function updatePlace() {
  if (state.screen !== 'place' || !placeRefs) return;

  const aim = aimPlacement();
  const statusEl = placeRefs.status;
  const button = placeRefs.button;

  if (placeRefs.marker) {
    if (aim) {
      const scale = Math.min(1.6, Math.max(0.7, 1.7 - aim.distance / 8));
      placeRefs.marker.style.opacity = '1';
      placeRefs.marker.style.transform = 'scale(' + scale.toFixed(2) + ')';
    } else {
      placeRefs.marker.style.opacity = '0.5';
    }
  }

  if (statusEl) {
    if (!navigator.geolocation) {
      statusEl.textContent = 'No location here';
    } else if (!live.position) {
      statusEl.textContent = 'Looking for your position…';
    } else if (live.heading === null) {
      statusEl.textContent = 'Put it at your feet';
    } else if (aim) {
      statusEl.textContent = stepsText(aim.distance);
    }
  }

  if (button) {
    button.disabled = false;
    button.textContent = live.position ? (aim ? 'Put it here' : 'Put it at my feet') : 'Put it here';
  }
}

/* ---------- placing ---------- */

function placeDraft() {
  const hunt = huntById(state.huntId);
  if (!hunt) return;

  const aim = live.position ? aimPlacement() : null;
  const practice = !live.position;
  const coordinate = practice
    ? practicePoint(hunt)
    : (aim ? aim.coordinate : { lat: live.position.lat, lon: live.position.lon });
  const accuracy = practice ? 4 : Math.max(1, live.position.accuracy || 10);

  if (draft.kind === 'treasure') {
    hunt.treasure = {
      id: uid(),
      message: '',
      lat: coordinate.lat,
      lon: coordinate.lon,
      accuracy: accuracy,
      isOpened: false,
      openedAt: null
    };
  } else {
    hunt.clues.push({
      id: uid(),
      emoji: draft.emoji,
      riddle: draft.word,
      lat: coordinate.lat,
      lon: coordinate.lon,
      accuracy: accuracy,
      isFound: false,
      foundAt: null
    });
  }

  saveHunts();
  state.screen = 'hide';
  render();
  speak('Nice!');
}

function placeFromScreen() {
  if (!live.position && (live.locationState === 'denied' || live.locationState === 'unsupported')) {
    openNoFixSheet();
    return;
  }
  placeDraft();
}

function openNeedMoreSheet() {
  openModal('<div class="sheet">'
    + '<div class="sheet-emoji">🎁</div>'
    + '<div class="sheet-eyebrow">Not yet</div>'
    + '<p class="sheet-riddle" style="font-size:19px;font-weight:600">Hide at least one picture and the treasure.</p>'
    + '<button class="btn gold" data-action="close-modal">OK</button>'
    + '</div>');
}

function openNoFixSheet() {
  const environment = environmentProblem();
  const body = environment || (live.locationState === 'denied'
    ? 'Location is off for this site. In Safari: aA → Website Settings → Location → Allow, then reload. A practice game needs no location at all.'
    : 'Still looking for a position — indoors it can take a minute. A practice game needs no location at all.');

  openModal('<div class="sheet">'
    + '<div class="sheet-emoji">📍</div>'
    + '<div class="sheet-eyebrow">No location yet</div>'
    + '<p class="sheet-riddle" style="font-size:17px;font-weight:500">' + escapeHtml(body) + '</p>'
    + '<div class="diagnostics">' + escapeHtml(diagnosticsText()) + '</div>'
    + '<button class="btn gold" data-action="practice-place">Put it here anyway</button>'
    + '<button class="btn quiet" data-action="retry-sensors">Try again</button>'
    + '<button class="btn quiet" data-action="reload-page">Reload the page</button>'
    + '<button class="btn quiet" data-action="close-modal">Close</button>'
    + '</div>');
}

function openSensorHelp() {
  const environment = environmentProblem();
  const noLocation = !live.position;
  const denied = live.locationState === 'denied';

  let title;
  let body;

  if (environment) {
    title = 'Open it in Safari';
    body = environment;
  } else if (noLocation) {
    title = denied ? 'Location is blocked' : 'No location yet';
    body = 'The game needs your position to know how far away a picture is. In Safari: aA → Website Settings → Location → Allow, then reload; also Settings → Privacy & Security → Location Services → Safari Websites.';
  } else {
    title = 'No compass';
    body = 'Without the compass there is no arrow, but the ring still turns hot as you get close — walk until it is red, then tap the picture.';
  }

  openModal('<div class="sheet">'
    + '<div class="sheet-emoji">' + (noLocation ? '📍' : '🧭') + '</div>'
    + '<div class="sheet-eyebrow">' + escapeHtml(title) + '</div>'
    + '<p class="sheet-riddle" style="font-size:17px;font-weight:500">' + escapeHtml(body) + '</p>'
    + '<div class="diagnostics">' + escapeHtml(diagnosticsText()) + '</div>'
    + '<button class="btn gold" data-action="retry-sensors">Try again</button>'
    + '<button class="btn quiet" data-action="reload-page">Reload the page</button>'
    + '<button class="btn quiet" data-action="close-modal">Close</button>'
    + '</div>');
}

function retrySensors() {
  closeModal();
  stopWatches();
  live.locationError = null;
  live.locationState = null;
  startLocation();
  requestOrientation();
  startCamera();
}

/* ---------- modal ---------- */

function openModal(html) {
  modalEl.innerHTML = html;
  modalEl.classList.remove('hidden');
}

function closeModal() {
  modalEl.innerHTML = '';
  modalEl.classList.add('hidden');
}

/* ---------- the two big buttons ---------- */

function hideNew() {
  const hunt = {
    id: uid(),
    name: 'My hunt',
    hiderName: 'grown-up',
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    clues: [],
    treasure: null
  };

  hunts.unshift(hunt);
  saveHunts();
  state.huntId = hunt.id;
  state.screen = 'hide';
  startLocation();
  render();
}

function find() {
  const ready = hunts.filter(function (hunt) { return isReady(hunt); });
  if (!ready.length) {
    createPracticeHunt();
    return;
  }

  const open = ready.filter(function (hunt) { return !isComplete(hunt); });
  startFinding(open.length ? open[0] : ready[0]);
}

function startFinding(hunt) {
  if (!hunt) return;
  state.huntId = hunt.id;
  practiceWalk = 0;
  if (isComplete(hunt)) resetHunt(hunt);
  if (!hunt.startedAt) hunt.startedAt = Date.now();
  saveHunts();
  state.screen = 'seek';
  render();
  startSensors();
}

function createPracticeHunt() {
  const origin = live.position
    ? { lat: live.position.lat, lon: live.position.lon }
    : { lat: PRACTICE_ORIGIN.lat, lon: PRACTICE_ORIGIN.lon };

  const samples = [
    { emoji: '🧸', word: 'teddy', north: 2, east: 0.6 },
    { emoji: '⚽️', word: 'ball', north: 4, east: 1.4 }
  ];

  const clues = samples.map(function (sample) {
    const point = coordinateFrom(origin, sample.north, sample.east);
    return {
      id: uid(),
      emoji: sample.emoji,
      riddle: sample.word,
      lat: point.lat,
      lon: point.lon,
      accuracy: 5,
      isFound: false,
      foundAt: null
    };
  });

  const chest = coordinateFrom(origin, 7, 0.9);

  const hunt = {
    id: uid(),
    name: 'Practice game',
    hiderName: 'grown-up',
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    clues: clues,
    treasure: {
      id: uid(),
      message: '',
      lat: chest.lat,
      lon: chest.lon,
      accuracy: 5,
      isOpened: false,
      openedAt: null
    },
    practiceOrigin: { lat: origin.lat, lon: origin.lon }
  };

  hunts.unshift(hunt);
  saveHunts();
  startFinding(hunt);
}

function collect() {
  const hunt = huntById(state.huntId);
  if (!hunt) return;

  const position = seekPosition();
  const nearest = nearestTarget(remainingTargets(hunt), position);

  if (!nearest) return;

  if (nearest.distance > revealRadius(position)) {
    // In a practice game there is nowhere to walk, so the picture walks you closer.
    if (hunt.practiceOrigin && !live.position) {
      practiceWalk = Math.min(14, practiceWalk + 4);
      speak('Warmer');
      return;
    }
    speak('Walk closer!');
    return;
  }

  if (nearest.target.kind === 'treasure') {
    hunt.treasure.isOpened = true;
    hunt.treasure.openedAt = Date.now();
    hunt.finishedAt = Date.now();
    saveHunts();
    state.screen = 'finish';
    render();
    speak('Treasure! You found it all!');
    return;
  }

  const clue = hunt.clues.find(function (item) { return item.id === nearest.target.id; });
  if (clue && !clue.isFound) {
    clue.isFound = true;
    clue.foundAt = Date.now();
    saveHunts();
  }

  draft.emoji = nearest.target.emoji;
  draft.word = clue ? clue.riddle : '';
  state.screen = 'found';
  render();
  speak('You found it!');
}

function nextFromFound() {
  const hunt = huntById(state.huntId);
  if (!hunt) {
    state.screen = 'home';
    render();
    return;
  }

  if (isComplete(hunt)) {
    state.screen = 'finish';
    render();
    speak('Treasure! You found it all!');
    return;
  }

  state.screen = 'seek';
  render();
}

function playAgain() {
  const hunt = huntById(state.huntId);
  practiceWalk = 0;

  if (!hunt) {
    state.screen = 'home';
    render();
    return;
  }

  resetHunt(hunt);
  hunt.startedAt = Date.now();
  saveHunts();
  state.screen = 'seek';
  render();
  speak('Again!');
}

/* ---------- actions ---------- */

function handleAction(action, dataset) {
  switch (action) {
    case 'find':
      find();
      break;

    case 'hide-new':
      hideNew();
      break;

    case 'play-hunt':
      if (!dataset.id) return;
      startFinding(huntById(dataset.id) || null);
      break;

    case 'pick-picture':
      draft.kind = 'picture';
      draft.emoji = dataset.emoji || '🧸';
      draft.word = dataset.word || 'picture';
      state.screen = 'place';
      render();
      break;

    case 'pick-treasure':
      draft.kind = 'treasure';
      draft.emoji = '🎁';
      draft.word = 'treasure';
      state.screen = 'place';
      render();
      break;

    case 'back-to-hide':
      state.screen = 'hide';
      render();
      break;

    case 'place-now':
      placeFromScreen();
      break;

    case 'place-at-feet':
      if (!live.position) {
        openNoFixSheet();
        break;
      }
      placeDraft();
      break;

    case 'practice-place':
      draft.kind = draft.kind || 'picture';
      placeDraft();
      break;

    case 'start-find': {
      const hunt = huntById(state.huntId);
      if (!hunt) break;
      if (!isReady(hunt)) {
        openNeedMoreSheet();
        break;
      }
      startFinding(hunt);
      break;
    }

    case 'practice-walk':
      if (live.position) break;
      practiceWalk = Math.min(14, practiceWalk + 4);
      speak('Warmer');
      break;

    case 'collect':
      collect();
      break;

    case 'next':
      nextFromFound();
      break;

    case 'play-again':
      playAgain();
      break;

    case 'go-home':
      stopSeekLoop();
      stopPlaceLoop();
      stopCamera();
      state.screen = 'home';
      state.huntId = null;
      render();
      break;

    case 'mute':
      muted = !muted;
      saveMuted();
      if (muted) {
        try { window.speechSynthesis.cancel(); } catch (error) { /* nothing to cancel */ }
      }
      render();
      break;

    case 'sensor-help':
      openSensorHelp();
      break;

    case 'retry-sensors':
      retrySensors();
      break;

    case 'reload-page':
      window.location.reload();
      break;

    case 'close-modal':
      closeModal();
      break;

    default:
      break;
  }
}

/* ---------- events ---------- */

document.addEventListener('click', function (event) {
  const node = event.target instanceof Element ? event.target : null;
  if (!node) return;

  const target = node.closest('[data-action]');
  if (!target) return;

  const action = target.getAttribute('data-action');
  if (!action) return;

  // iOS only shows the compass prompt inside a tap, so ask before anything else.
  if (action === 'find' || action === 'start-find') requestOrientation();

  handleAction(action, {
    id: target.getAttribute('data-id'),
    emoji: target.getAttribute('data-emoji'),
    word: target.getAttribute('data-word')
  });
});

modalEl.addEventListener('click', function (event) {
  if (event.target === modalEl) closeModal();
});

/* ---------- start ---------- */

watchPermission();
render();
