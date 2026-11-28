'use strict';

/* ============================================================
   Treasure Hunt — one player hides clues in the real world,
   the other follows the camera, the compass and a distance
   readout to find them.

   Everything is pinned to a real coordinate: the hider records
   the spot with the browser's location, and the seeker's screen
   projects each coordinate onto the camera view using the
   compass heading and the phone's tilt. No AR runtime, no
   pre-scanned map, so it works in any street, park or room.
   ============================================================ */

/* ---------- storage ---------- */

const STORE_KEY = 'treasure-hunt.v1';
const BUILD = '4';
const EMOJIS = [
  '🗝️', '🔍', '🧭', '💎', '🪙', '🏴‍☠️',
  '🗺️', '📜', '🕯️', '🔮', '🐾', '🍀',
  '🎁', '🕵️', '🐚', '⭐️', '🌙', '🦜',
  '🪝', '⚱️', '🥾', '🧿', '🌿', '🫙'
];

const app = document.getElementById('app');
const modalEl = document.getElementById('modal');

const state = {
  screen: 'home',
  huntId: null
};

const draft = {
  kind: 'clue',
  emoji: '🗝️',
  riddle: '',
  message: ''
};

let hunts = loadHunts();
let pageTimer = null;
let seekRaf = null;
let seekRefs = null;
let placeRaf = null;
let placeRefs = null;
let lastHudTime = 0;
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
    /* private mode, quota: the hunt still lives for this visit */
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

function statusText(hunt) {
  if (isComplete(hunt)) return 'Found';
  if (hunt.startedAt) return 'In progress';
  if (isReady(hunt)) return 'Ready';
  return 'Empty';
}

function subtitleText(hunt) {
  const count = hunt.clues.length;
  const word = count === 1 ? 'clue' : 'clues';
  if (isComplete(hunt)) return 'Treasure found in ' + elapsedText(hunt.startedAt, hunt.finishedAt);
  if (hunt.startedAt) return foundCount(hunt) + ' of ' + count + ' ' + word + ' found';
  if (isReady(hunt)) return count + ' ' + word + ' · hidden by ' + hunt.hiderName;
  return count + ' ' + word + ' hidden so far';
}

function elapsedText(start, end) {
  if (!start) return '–';
  const seconds = Math.max(0, Math.round(((end || Date.now()) - start) / 1000));
  return Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's';
}

function accuracyText(accuracy) {
  if (!accuracy || accuracy <= 0) return 'unknown';
  return '± ' + Math.round(Math.max(1, accuracy)) + ' m';
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
  });
}

/* ---------- geo ---------- */

const METERS_PER_DEGREE_LATITUDE = 111132;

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

function formattedDistance(meters) {
  if (meters < 10) return meters.toFixed(1) + ' m';
  if (meters < 1000) return Math.round(meters) + ' m';
  return (meters / 1000).toFixed(1) + ' km';
}

function normalizeDegrees(degrees) {
  let value = degrees % 360;
  if (value > 180) value -= 360;
  if (value < -180) value += 360;
  return value;
}

const EYE_HEIGHT = 1.4;
const MAX_AIM_DISTANCE = 12;

/// The coordinate that many metres away from the hider, on that bearing.
function coordinateAtDistance(distance, bearingDegrees) {
  const radians = bearingDegrees * Math.PI / 180;
  const east = Math.sin(radians) * distance;
  const north = Math.cos(radians) * distance;
  return {
    lat: live.position.lat + north / METERS_PER_DEGREE_LATITUDE,
    lon: live.position.lon + east / metersPerDegreeLongitude(live.position.lat)
  };
}

/// Where the camera is aimed on the ground.
///
/// The phone tells us how far it is tilted down; eye height over the tangent of
/// that angle is how far away the ground under the middle of the screen is. That
/// is the same ground hit an AR engine would ray-cast, worked out from the tilt,
/// so the hider points the camera at the spot and the clue is pinned there.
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

/* ---------- targets ---------- */

function markerTargets(hunt) {
  const list = hunt.clues
    .filter(function (clue) { return !clue.isFound; })
    .map(function (clue) {
      return {
        id: clue.id,
        kind: 'clue',
        emoji: clue.emoji,
        lat: clue.lat,
        lon: clue.lon,
        accuracy: clue.accuracy
      };
    });

  if (hunt.treasure && !hunt.treasure.isOpened) {
    list.push({
      id: hunt.treasure.id,
      kind: 'treasure',
      emoji: '🎁',
      lat: hunt.treasure.lat,
      lon: hunt.treasure.lon,
      accuracy: hunt.treasure.accuracy
    });
  }

  return list;
}

function remainingTargets(hunt) {
  const list = hunt.clues
    .filter(function (clue) { return !clue.isFound; })
    .map(function (clue) {
      return {
        id: clue.id,
        kind: 'clue',
        emoji: clue.emoji,
        lat: clue.lat,
        lon: clue.lon,
        accuracy: clue.accuracy
      };
    });

  if (hunt.treasure && !hunt.treasure.isOpened && foundCount(hunt) === hunt.clues.length) {
    list.push({
      id: hunt.treasure.id,
      kind: 'treasure',
      emoji: '🎁',
      lat: hunt.treasure.lat,
      lon: hunt.treasure.lon,
      accuracy: hunt.treasure.accuracy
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
      /* no compass: the distance readout still guides the seeker */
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
  const current = live.position;

  // A coarse fix must not throw away a sharp one that is still recent.
  if (current && next.accuracy > current.accuracy + 20 && now - live.positionAt < 15000) {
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
    live.locationError = 'Location was refused for this site.';
    return;
  }

  if (live.position) return;

  if (code === 3) {
    live.locationState = 'searching';
    live.locationError = null;
    // A timeout is not a refusal: restart the fine watch in a moment.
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
  live.locationError = 'No position yet.';
}

function onCoarseError() {
  /* the fine watch has the final say; the screens report what is happening */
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

/// The one line to read out when something is stuck.
function diagnosticsText() {
  return 'v' + BUILD
    + ' · https ' + (window.isSecureContext ? 'yes' : 'no')
    + ' · in-app ' + (window.self !== window.top ? 'yes' : 'no')
    + ' · gps ' + (navigator.geolocation ? 'yes' : 'no')
    + ' · permission ' + (live.permission || 'unknown')
    + ' · state ' + (live.locationState || 'starting')
    + (live.position ? ' · fix ' + accuracyText(live.position.accuracy) : '');
}

/// What is standing between the page and a position, in plain words.
function environmentProblem() {
  if (window.isSecureContext === false) {
    return 'This page is not on https, so the browser blocks location.';
  }
  if (window.self !== window.top) {
    return 'This page is inside another app’s browser, which blocks location and the camera. Open the link in Safari on the phone.';
  }
  return '';
}

function locationMessage() {
  if (!navigator.geolocation) return 'This browser has no location support.';
  if (live.position) return 'Your spot is accurate to ' + accuracyText(live.position.accuracy) + '.';

  const environment = environmentProblem();
  if (environment) return environment;
  if (live.locationState === 'denied') return 'Location is blocked for this site — tap to fix.';
  if (live.locationState === 'unavailable') return 'No position yet — still trying.';
  return 'Looking for your position…';
}

/// How close is close enough to open a clue: a loose fix gets a wider ring.
function revealRadius(position) {
  const accuracy = position && position.accuracy ? position.accuracy : 10;
  return Math.max(12, Math.min(40, accuracy + 10));
}

function startCamera() {
  if (cameraStream || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;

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

/* ---------- the seek maths ---------- */

function projectTarget(target) {
  if (!live.position || live.heading === null || !seekRefs || !seekRefs.stage) return null;

  const rect = seekRefs.stage.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;

  const distance = distanceBetween(live.position, target);
  const bearing = bearingBetween(live.position, target);
  const delta = normalizeDegrees(bearing - live.heading);

  const verticalField = 64;
  const horizontalField = 2 * Math.atan(
    Math.tan(verticalField * Math.PI / 360) * (rect.width / rect.height)
  ) * 180 / Math.PI;

  const pitch = (live.pitch === null ? 0 : live.pitch - 90);
  const elevation = -Math.atan2(1.2, Math.max(distance, 1)) * 180 / Math.PI;
  const pitchOffset = elevation - pitch;

  const x = (delta / (horizontalField / 2)) * (rect.width / 2);
  const y = -(pitchOffset / (verticalField / 2)) * (rect.height / 2);

  const visible = Math.abs(delta) < (horizontalField / 2) + 10
    && Math.abs(pitchOffset) < (verticalField / 2) + 10
    && distance < 140;

  const scale = Math.min(1.5, Math.max(0.55, 1.35 - distance / 45));

  return { x: x, y: y, distance: distance, bearing: bearing, visible: visible, scale: scale };
}

/* ---------- rendering ---------- */

function render() {
  closeModal();

  if (pageTimer) {
    clearInterval(pageTimer);
    pageTimer = null;
  }

  const needsCamera = state.screen === 'seek' || state.screen === 'place';
  if (!needsCamera) {
    stopSeekLoop();
    stopPlaceLoop();
    stopCamera();
  }

  const hunt = state.huntId ? huntById(state.huntId) : null;

  switch (state.screen) {
    case 'home':
      app.innerHTML = homeView();
      break;
    case 'create':
      app.innerHTML = createView();
      break;
    case 'hunt':
      app.innerHTML = hunt ? huntView(hunt) : homeView();
      break;
    case 'compose':
      app.innerHTML = hunt ? composeView(hunt) : homeView();
      break;
    case 'place':
      app.innerHTML = placeView();
      break;
    case 'handoff':
      app.innerHTML = hunt ? handoffView(hunt) : homeView();
      break;
    case 'seek':
      app.innerHTML = hunt ? seekView(hunt) : homeView();
      break;
    case 'done':
      app.innerHTML = hunt ? doneView(hunt) : homeView();
      break;
    default:
      app.innerHTML = homeView();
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
  const list = hunts.map(function (hunt) {
    const emoji = isComplete(hunt) ? '💎' : (hunt.clues[0] ? hunt.clues[0].emoji : '🧭');
    return '<button class="row" data-action="open-hunt" data-id="' + hunt.id + '">'
      + '<span class="emoji-badge">' + escapeHtml(emoji) + '</span>'
      + '<span class="row-text">'
      + '<span class="row-title">' + escapeHtml(hunt.name) + '</span>'
      + '<span class="row-sub">' + escapeHtml(subtitleText(hunt)) + '</span>'
      + '</span>'
      + '<span class="pill' + (isComplete(hunt) ? ' gold' : '') + '">' + escapeHtml(statusText(hunt)) + '</span>'
      + '</button>';
  }).join('');

  return '<div class="screen">'
    + '<div class="scroll">'
    + '<div class="eyebrow"><span class="dot"></span>Treasure Hunt</div>'
    + '<h1>Hide clues in the real world. Then hunt them with the camera.</h1>'
    + '<button class="btn gold" data-action="create">Hide a new hunt</button>'
    + '<button class="btn quiet" data-action="practice" style="margin-top:10px">Play a practice hunt — no GPS needed</button>'
    + (hunts.length
      ? '<div class="section-label">Your hunts</div>' + list
      : emptyState())
    + '<div class="build">Treasure Hunt v' + escapeHtml(BUILD) + '</div>'
    + '</div>'
    + '</div>';
}

function emptyState() {
  return '<div class="panel" style="margin-top:22px">'
    + '<h2>No hunts yet</h2>'
    + '<p class="muted">One player hides a few clues — a riddle at the old oak, one under the bench — and a treasure at the end. Then hand the phone over and let the other player follow the camera.</p>'
    + '<div class="steps">'
    + '<span class="step"><b>1</b>Hide</span>'
    + '<span class="step"><b>2</b>Hand over</span>'
    + '<span class="step"><b>3</b>Seek</span>'
    + '</div>'
    + '</div>';
}

function createView() {
  return '<div class="screen">'
    + '<div class="topbar">'
    + '<button class="icon-btn" data-action="go-home">✕</button>'
    + '<div class="topbar-title">New hunt</div>'
    + '<span style="width:40px"></span>'
    + '</div>'
    + '<div class="scroll">'
    + '<h1 style="margin-top:6px">Name your hunt</h1>'
    + '<label class="field-label" for="hunt-name">Hunt name</label>'
    + '<input class="field" id="hunt-name" placeholder="Midnight Garden" autocomplete="off">'
    + '<label class="field-label" for="hider-name">Who is hiding?</label>'
    + '<input class="field" id="hider-name" placeholder="Your name" autocomplete="off">'
    + '<div class="panel" style="margin-top:22px">'
    + '<p class="muted">Next you stand at each spot, write a riddle, and pin it to your position. The treasure goes somewhere at the end.</p>'
    + '</div>'
    + '<button class="btn gold" data-action="create-submit">Start hiding</button>'
    + '</div>'
    + '</div>';
}

function huntView(hunt) {
  const clueRows = hunt.clues.map(function (clue) {
    return '<div class="row">'
      + '<span class="emoji-badge">' + escapeHtml(clue.emoji) + '</span>'
      + '<span class="row-text">'
      + '<span class="row-title" style="font-weight:600;font-size:14px">' + escapeHtml(clue.riddle) + '</span>'
      + '<span class="row-sub">' + (clue.isFound ? 'Found' : 'Pinned · ' + escapeHtml(accuracyText(clue.accuracy))) + '</span>'
      + '</span>'
      + '<button class="icon-btn" data-action="remove-clue" data-id="' + clue.id + '">✕</button>'
      + '</div>';
  }).join('');

  const treasureRow = hunt.treasure
    ? '<div class="row">'
      + '<span class="emoji-badge">' + (hunt.treasure.isOpened ? '🎉' : '🎁') + '</span>'
      + '<span class="row-text">'
      + '<span class="row-title" style="font-weight:600;font-size:14px">'
      + escapeHtml(hunt.treasure.message || 'The chest') + '</span>'
      + '<span class="row-sub">' + (hunt.treasure.isOpened ? 'Opened' : 'Pinned · ' + escapeHtml(accuracyText(hunt.treasure.accuracy))) + '</span>'
      + '</span>'
      + '<button class="icon-btn" data-action="remove-treasure">✕</button>'
      + '</div>'
    : '<button class="btn quiet" data-action="compose-treasure">Hide the treasure</button>';

  const footer = isComplete(hunt)
    ? '<div class="footer">'
      + '<button class="btn gold" data-action="start-hunt">Seek it again</button>'
      + '</div>'
    : '<div class="footer">'
      + (isReady(hunt) ? '' : '<div class="hint">Needs a clue and the treasure first.</div>')
      + '<button class="btn gold" data-action="start-hunt">Start the hunt</button>'
      + '</div>';

  return '<div class="screen">'
    + '<div class="topbar">'
    + '<button class="icon-btn" data-action="go-home">‹</button>'
    + '<div class="topbar-title">' + escapeHtml(hunt.name) + '</div>'
    + '<button class="icon-btn" data-action="delete-hunt">🗑</button>'
    + '</div>'
    + '<div class="scroll">'
    + '<div class="panel">'
    + '<div class="row" style="border:0;background:transparent;padding:0;margin:0">'
    + '<span class="emoji-badge" style="width:52px;height:52px;font-size:26px">' + (isComplete(hunt) ? '💎' : '🧭') + '</span>'
    + '<span class="row-text">'
    + '<span class="row-title">' + escapeHtml(hunt.name) + '</span>'
    + '<span class="row-sub">Hidden by ' + escapeHtml(hunt.hiderName) + '</span>'
    + '</span>'
    + '<span class="pill' + (isComplete(hunt) ? ' gold' : '') + '">' + escapeHtml(statusText(hunt)) + '</span>'
    + '</div>'
    + '<p class="muted" style="margin:14px 0 0">'
    + (isComplete(hunt)
      ? 'Finished in ' + escapeHtml(elapsedText(hunt.startedAt, hunt.finishedAt)) + ' with ' + foundCount(hunt) + ' of ' + hunt.clues.length + ' clues found.'
      : 'Everything is pinned to a real place. When the seeker is ready, hand over the phone and press Start.')
    + '</p>'
    + '</div>'
    + '<div class="section-label">Clues (' + foundCount(hunt) + '/' + hunt.clues.length + ')</div>'
    + (hunt.clues.length ? clueRows : '<p class="muted">No clues yet.</p>')
    + '<button class="btn quiet" data-action="compose-clue">Add a clue</button>'
    + '<div class="section-label">Treasure</div>'
    + treasureRow
    + (isComplete(hunt)
      ? '<button class="btn quiet" data-action="reset-progress" style="margin-top:16px">Reset progress</button>'
      : '')
    + '</div>'
    + footer
    + '</div>';
}

function composeView(hunt) {
  const isTreasure = draft.kind === 'treasure';

  const emojiGrid = isTreasure ? '' : '<div class="section-label">Pick a marker</div>'
    + '<div class="emoji-grid">'
    + EMOJIS.map(function (emoji) {
      return '<button class="emoji-option' + (draft.emoji === emoji ? ' selected' : '')
        + '" data-action="pick-emoji" data-emoji="' + emoji + '">' + emoji + '</button>';
    }).join('')
    + '</div>';

  const field = isTreasure
    ? '<label class="field-label" for="message">What is inside?</label>'
      + '<textarea class="field" id="message" placeholder="A message for whoever gets here.">' + escapeHtml(draft.message) + '</textarea>'
    : '<label class="field-label" for="riddle">Write the riddle</label>'
      + '<textarea class="field" id="riddle" placeholder="What will they read when they get here?">' + escapeHtml(draft.riddle) + '</textarea>';

  return '<div class="screen">'
    + '<div class="topbar">'
    + '<button class="icon-btn" data-action="back-to-hunt">✕</button>'
    + '<div class="topbar-title">' + (isTreasure ? 'The treasure' : 'New clue') + '</div>'
    + '<span style="width:40px"></span>'
    + '</div>'
    + '<div class="scroll">'
    + (isTreasure
      ? '<div class="row" style="border:0;background:transparent;padding:0;margin-bottom:6px">'
        + '<span class="emoji-badge" style="width:56px;height:56px;font-size:30px">🎁</span>'
        + '<span class="row-text"><span class="row-title">The end of the hunt</span>'
        + '<span class="row-sub">A chest the seeker opens once every clue is found.</span></span>'
        + '</div>'
      : '')
    + emojiGrid
    + field
    + '<p class="muted" style="margin-top:16px">Next you stand where the '
    + (isTreasure ? 'chest' : 'clue') + ' should be and pin it to your position.</p>'
    + '</div>'
    + '<div class="footer">'
    + '<button class="btn gold" data-action="next-place">Next: place it</button>'
    + '</div>'
    + '</div>';
}

function placeView() {
  const isTreasure = draft.kind === 'treasure';
  const glyph = isTreasure ? '🎁' : draft.emoji;

  return '<div class="seek">'
    + '<video id="camera" class="camera" playsinline muted autoplay></video>'
    + '<div class="camera-hint" id="camera-hint">Camera is blocked in this browser — open this page in Safari. Aim with the compass, or place it at your feet.</div>'
    + '<div class="stage">'
    + '<div class="place-float" id="place-marker" style="opacity:0.4">'
    + '<span class="marker-glow"></span>'
    + '<span class="place-float-glyph">' + escapeHtml(glyph) + '</span>'
    + '</div>'
    + '</div>'
    + '<div class="seek-top">'
    + '<button class="icon-btn clear" data-action="back-to-compose">‹</button>'
    + '<div class="seek-title">'
    + '<div class="seek-name">' + (isTreasure ? 'Place the chest' : 'Place the clue') + '</div>'
    + '<div class="seek-progress">Aim at the spot</div>'
    + '</div>'
    + '<span style="width:40px"></span>'
    + '</div>'
    + '<button class="sensor-banner" id="sensor-banner" data-action="sensor-help"></button>'
    + '<div class="seek-bottom">'
    + '<div class="hud">'
    + '<span class="emoji-badge">' + escapeHtml(glyph) + '</span>'
    + '<span class="hud-text">'
    + '<span class="hud-title">Point the camera at the spot</span>'
    + '<span class="hud-distance" id="place-status">Finding your position…</span>'
    + '</span>'
    + '<button class="pill-btn" id="place-button" data-action="place-now">Place</button>'
    + '</div>'
    + '<button class="btn quiet" data-action="place-at-feet" style="margin-top:10px">Place at my feet</button>'
    + '</div>'
    + '</div>';
}

function handoffView(hunt) {
  return '<div class="screen">'
    + '<div class="centered">'
    + '<div class="big-emoji">🤝</div>'
    + '<h1 style="margin:0">Hand the phone over</h1>'
    + '<p class="muted">' + escapeHtml(hunt.hiderName) + ' hid ' + hunt.clues.length + ' clues and a treasure out there. Give the phone to the seeker — they walk, look through the camera, and find them.</p>'
    + '</div>'
    + '<div class="footer">'
    + '<button class="btn gold" data-action="begin-seek">I\'m the seeker — start</button>'
    + '<button class="btn quiet" data-action="back-to-hunt">Not yet</button>'
    + '</div>'
    + '</div>';
}

function seekView(hunt) {
  const markers = markerTargets(hunt).map(function (target) {
    const action = target.kind === 'treasure' ? 'open-treasure' : 'read-clue';
    return '<button class="marker" data-marker="' + target.id + '" data-action="' + action + '"'
      + ' data-id="' + target.id + '" style="opacity:0;pointer-events:none">'
      + '<span class="marker-glow"></span>'
      + '<span class="marker-glyph">' + escapeHtml(target.emoji) + '</span>'
      + '<span class="marker-tag"></span>'
      + '</button>';
  }).join('');

  return '<div class="seek">'
    + '<video id="camera" class="camera" playsinline muted autoplay></video>'
    + '<div class="stage" id="stage">'
    + markers
    + '<div class="needle-wrap" id="needle-wrap">'
    + '<div class="needle-face">'
    + '<div class="needle-arrow" id="needle">'
    + '<svg viewBox="0 0 24 24" width="54" height="54" aria-hidden="true">'
    + '<path d="M12 2.4 18.2 21 12 16.4 5.8 21 Z" fill="#f2c151"/>'
    + '</svg>'
    + '</div>'
    + '<div class="needle-label" id="needle-distance">—</div>'
    + '</div>'
    + '</div>'
    + '</div>'
    + '<div class="seek-top">'
    + '<button class="icon-btn clear" data-action="exit-seek">✕</button>'
    + '<div class="seek-title">'
    + '<div class="seek-name">' + escapeHtml(hunt.name) + '</div>'
    + '<div class="seek-progress" id="seek-progress">' + foundCount(hunt) + ' of ' + hunt.clues.length + ' clues</div>'
    + '</div>'
    + '<span style="width:40px"></span>'
    + '</div>'
    + '<div class="camera-hint" id="camera-hint">Camera is blocked in this browser — open this page in Safari. The compass still works.</div>'
    + '<button class="sensor-banner" id="seek-banner" data-action="sensor-help"></button>'
    + '<div class="seek-bottom">'
    + '<div class="hud">'
    + '<span class="emoji-badge" id="hud-emoji">🧭</span>'
    + '<span class="hud-text">'
    + '<span class="hud-title" id="hud-title">Finding your position…</span>'
    + '<span class="hud-distance" id="hud-distance">Location is needed to hunt</span>'
    + '</span>'
    + '<button class="pill-btn" id="hud-action" data-action="noop" style="display:none">Read</button>'
    + '</div>'
    + '</div>'
    + '</div>';
}

function doneView(hunt) {
  const message = hunt.treasure && hunt.treasure.message ? hunt.treasure.message : '';
  return '<div class="screen">'
    + '<div class="scroll" style="display:flex;flex-direction:column;justify-content:center">'
    + '<div style="text-align:center"><div class="big-emoji">🎉</div></div>'
    + '<h1 style="text-align:center;margin:6px 0 4px">Treasure found</h1>'
    + '<p class="muted" style="text-align:center">' + escapeHtml(hunt.hiderName) + ' left it there for you.</p>'
    + (message ? '<div class="panel" style="margin-top:22px"><div class="message">' + escapeHtml(message) + '</div></div>' : '')
    + '<div class="panel" style="margin-top:12px"><div class="finish-stats">'
    + '<div class="finish-stat"><span class="finish-value">' + foundCount(hunt) + '/' + hunt.clues.length + '</span><span class="finish-label">Clues</span></div>'
    + '<div class="finish-stat"><span class="finish-value">' + escapeHtml(elapsedText(hunt.startedAt, hunt.finishedAt)) + '</span><span class="finish-label">Time</span></div>'
    + '</div></div>'
    + '<button class="btn gold" data-action="back-to-hunt" style="margin-top:22px">Done</button>'
    + '</div>'
    + '</div>';
}

/* ---------- seek loop ---------- */

function buildSeekRefs() {
  const stage = document.getElementById('stage');
  const markers = new Map();

  if (stage) {
    const elements = stage.querySelectorAll('[data-marker]');
    Array.prototype.forEach.call(elements, function (element) {
      markers.set(element.getAttribute('data-marker'), element);
    });
  }

  seekRefs = {
    stage: stage,
    markers: markers,
    needleWrap: document.getElementById('needle-wrap'),
    needle: document.getElementById('needle'),
    needleDistance: document.getElementById('needle-distance'),
    hudEmoji: document.getElementById('hud-emoji'),
    hudTitle: document.getElementById('hud-title'),
    hudDistance: document.getElementById('hud-distance'),
    hudAction: document.getElementById('hud-action'),
    seekProgress: document.getElementById('seek-progress'),
    banner: document.getElementById('seek-banner')
  };
}

function startSeekLoop() {
  stopSeekLoop();
  lastHudTime = 0;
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
  if (state.screen !== 'seek' || !seekRefs || !seekRefs.stage) return;

  const hunt = huntById(state.huntId);
  if (!hunt) return;

  const targets = remainingTargets(hunt);
  const position = seekPosition();

  seekRefs.markers.forEach(function (element, id) {
    const target = targets.find(function (item) { return item.id === id; });
    if (!target) {
      element.style.opacity = '0';
      element.style.pointerEvents = 'none';
      return;
    }
    const screen = projectTarget(target);
    if (!screen || !screen.visible) {
      element.style.opacity = '0';
      element.style.pointerEvents = 'none';
      return;
    }
    element.style.opacity = '1';
    element.style.pointerEvents = 'auto';
    element.style.transform = 'translate(' + screen.x.toFixed(1) + 'px,' + screen.y.toFixed(1) + 'px) scale(' + screen.scale.toFixed(2) + ')';
  });

  const nearest = nearestTarget(targets, position);

  if (seekRefs.needleWrap) {
    const showNeedle = !!nearest && nearest.distance > 22;
    seekRefs.needleWrap.classList.toggle('visible', showNeedle);
    if (showNeedle && seekRefs.needle && live.heading !== null) {
      const delta = normalizeDegrees(nearest.bearing - live.heading);
      seekRefs.needle.style.transform = 'rotate(' + delta.toFixed(1) + 'deg)';
      if (seekRefs.needleDistance) {
        seekRefs.needleDistance.textContent = formattedDistance(nearest.distance);
      }
    }
  }

  if (time - lastHudTime > 200) {
    lastHudTime = time;
    updateHud(hunt, nearest);

    seekRefs.markers.forEach(function (element, id) {
      const target = targets.find(function (item) { return item.id === id; });
      const tag = element.querySelector('.marker-tag');
      if (!tag) return;
      tag.textContent = target && position ? formattedDistance(distanceBetween(position, target)) : '';
    });

    if (seekRefs.banner) {
      let message = '';
      if (!live.position) {
        message = hunt.practiceOrigin
          ? 'Practice hunt — no location here, so the start is stood in for you.'
          : environmentProblem() || (live.locationState === 'denied'
            ? 'Location is blocked for this site — tap for the fix.'
            : 'No position yet — tap for help.');
      } else if (live.heading === null) {
        message = 'No compass here — walk until the distance drops, then tap Read.';
      }
      seekRefs.banner.textContent = message;
      seekRefs.banner.classList.toggle('visible', message !== '');
    }
  }
}

function updateHud(hunt, nearest) {
  if (!seekRefs) return;
  const action = seekRefs.hudAction;
  const titleEl = seekRefs.hudTitle;
  const distanceEl = seekRefs.hudDistance;
  const emojiEl = seekRefs.hudEmoji;
  if (!action || !titleEl || !distanceEl || !emojiEl) return;

  const position = seekPosition();
  if (!nearest) {
    emojiEl.textContent = '🧭';
    titleEl.textContent = position ? 'Nothing left to find' : 'Finding your position…';
    distanceEl.textContent = position ? 'Every clue is found' : 'Location is needed to hunt';
    action.style.display = 'none';
    return;
  }

  const target = nearest.target;
  emojiEl.textContent = target.kind === 'treasure' ? '🎁' : target.emoji;
  titleEl.textContent = target.kind === 'treasure'
    ? 'The treasure'
    : 'Clue ' + (foundCount(hunt) + 1) + ' of ' + hunt.clues.length;
  distanceEl.textContent = formattedDistance(nearest.distance) + ' away';

  const reachable = nearest.distance <= revealRadius(position);
  action.style.display = 'grid';
  action.style.opacity = reachable ? '1' : '0.35';
  action.textContent = target.kind === 'treasure' ? 'Open' : 'Read';
  action.dataset.action = target.kind === 'treasure' ? 'open-treasure' : 'read-clue';
  action.dataset.id = target.id;
}

/* ---------- placing with the camera ---------- */

function buildPlaceRefs() {
  placeRefs = {
    marker: document.getElementById('place-marker'),
    status: document.getElementById('place-status'),
    button: document.getElementById('place-button'),
    banner: document.getElementById('sensor-banner')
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
  const marker = placeRefs.marker;
  const statusEl = placeRefs.status;
  const button = placeRefs.button;
  const banner = placeRefs.banner;

  if (marker) {
    if (aim) {
      const scale = Math.min(1.45, Math.max(0.55, 1.6 - aim.distance / 9));
      marker.style.opacity = '1';
      marker.style.transform = 'scale(' + scale.toFixed(2) + ')';
    } else {
      marker.style.opacity = '0.4';
    }
  }

  if (statusEl) {
    if (!navigator.geolocation) {
      statusEl.textContent = 'This browser has no location support.';
    } else if (!live.position) {
      statusEl.textContent = locationMessage();
    } else if (live.heading === null) {
      statusEl.textContent = 'No compass here — Place drops it at your feet.';
    } else if (aim) {
      statusEl.textContent = (aim.limited ? 'Far ahead · ' : '') + aim.distance.toFixed(1) + ' m away · '
        + accuracyText(live.position.accuracy);
    }
  }

  if (banner) {
    let message = '';
    if (!live.position) {
      message = 'No position yet — tap Place for the fix, or lay a practice trail.';
    } else if (live.heading === null) {
      message = 'Motion is off, so there is no aim — Place will drop it at your feet.';
    }
    banner.textContent = message;
    banner.classList.toggle('visible', message !== '');
  }

  if (button) {
    button.disabled = false;
    button.textContent = !live.position ? 'Place' : (aim ? 'Place' : 'At my feet');
  }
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

/* ---------- actions ---------- */

function createHunt() {
  const nameEl = document.getElementById('hunt-name');
  const hiderEl = document.getElementById('hider-name');
  const name = (nameEl ? nameEl.value : '').trim() || 'Untitled hunt';
  const hider = (hiderEl ? hiderEl.value : '').trim() || 'the hider';

  const hunt = {
    id: uid(),
    name: name,
    hiderName: hider,
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    clues: [],
    treasure: null
  };

  hunts.unshift(hunt);
  saveHunts();
  state.huntId = hunt.id;
  state.screen = 'hunt';
  render();
}

function startDraft(kind) {
  draft.kind = kind;
  draft.emoji = kind === 'treasure' ? '🎁' : '🗝️';
  draft.riddle = '';
  draft.message = '';
  state.screen = 'compose';
  render();
}

function placeDraft(useAim) {
  const hunt = huntById(state.huntId);
  if (!hunt) return;

  const aim = live.position && useAim ? aimPlacement() : null;
  const practice = !live.position;
  const coordinate = practice
    ? practicePoint(hunt)
    : (aim ? aim.coordinate : { lat: live.position.lat, lon: live.position.lon });
  const accuracy = practice ? 4 : Math.max(1, live.position.accuracy || 10);

  if (draft.kind === 'treasure') {
    hunt.treasure = {
      id: uid(),
      message: draft.message.trim(),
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
      riddle: draft.riddle.trim() || 'No riddle — just find it.',
      lat: coordinate.lat,
      lon: coordinate.lon,
      accuracy: accuracy,
      isFound: false,
      foundAt: null
    });
  }

  saveHunts();
  state.screen = 'hunt';
  render();
}

function beginSeek() {
  const hunt = huntById(state.huntId);
  if (!hunt) return;

  if (!hunt.startedAt) {
    hunt.startedAt = Date.now();
    saveHunts();
  }

  state.screen = 'seek';
  render();
  startSensors();
}

function exitSeek() {
  stopSeekLoop();
  stopCamera();
  state.screen = 'hunt';
  render();
}

function withinReach(target) {
  const position = seekPosition();
  if (!position) return false;
  return distanceBetween(position, target) <= revealRadius(position);
}

function refreshSeekProgress() {
  if (!seekRefs || !seekRefs.seekProgress) return;
  const hunt = huntById(state.huntId);
  if (!hunt) return;
  seekRefs.seekProgress.textContent = foundCount(hunt) + ' of ' + hunt.clues.length + ' clues';
}

function openClue(id) {
  const hunt = huntById(state.huntId);
  if (!hunt) return;

  const clue = hunt.clues.find(function (item) { return item.id === id; });
  if (!clue || clue.isFound) return;
  if (!withinReach(clue)) return;

  openModal('<div class="sheet">'
    + '<div class="sheet-emoji">' + escapeHtml(clue.emoji) + '</div>'
    + '<div class="sheet-eyebrow">A clue</div>'
    + '<p class="sheet-riddle">' + escapeHtml(clue.riddle) + '</p>'
    + '<button class="btn gold" data-action="found-clue" data-id="' + clue.id + '">I found this one</button>'
    + '<button class="btn quiet" data-action="close-modal">Not yet</button>'
    + '</div>');
}

function markFound(id) {
  const hunt = huntById(state.huntId);
  if (!hunt) return;

  const clue = hunt.clues.find(function (item) { return item.id === id; });
  if (clue && !clue.isFound) {
    clue.isFound = true;
    clue.foundAt = Date.now();
    saveHunts();
  }

  closeModal();

  if (seekRefs && seekRefs.markers.has(id)) {
    const element = seekRefs.markers.get(id);
    if (element) element.remove();
    seekRefs.markers.delete(id);
  }

  refreshSeekProgress();
}

function openTreasure() {
  const hunt = huntById(state.huntId);
  if (!hunt || !hunt.treasure) return;
  if (!withinReach(hunt.treasure)) return;

  hunt.treasure.isOpened = true;
  hunt.treasure.openedAt = Date.now();
  hunt.finishedAt = Date.now();
  saveHunts();

  const marker = seekRefs && seekRefs.markers.get(hunt.treasure.id);
  if (marker) marker.querySelector('.marker-glyph').textContent = '🎉';

  window.setTimeout(function () {
    if (state.screen !== 'seek') return;
    stopSeekLoop();
    stopCamera();
    state.screen = 'done';
    render();
  }, 1400);
}

function deleteHunt() {
  const hunt = huntById(state.huntId);
  if (!hunt) return;
  if (!window.confirm('Delete ' + hunt.name + '?')) return;

  const index = hunts.findIndex(function (item) { return item.id === hunt.id });
  hunts.splice(index, 1);
  saveHunts();
  state.huntId = null;
  state.screen = 'home';
  render();
}

function removeClue(id) {
  const hunt = huntById(state.huntId);
  if (!hunt) return;
  hunt.clues = hunt.clues.filter(function (clue) { return clue.id !== id; });
  saveHunts();
  render();
}

function removeTreasure() {
  const hunt = huntById(state.huntId);
  if (!hunt) return;
  hunt.treasure = null;
  hunt.finishedAt = null;
  saveHunts();
  render();
}

function resetProgress() {
  const hunt = huntById(state.huntId);
  if (!hunt) return;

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
  saveHunts();
  render();
}

/* ---------- never a dead tap ---------- */

/// The place button always does something: aim if it can, feet if it cannot,
/// help if there is no position at all.
function placeFromScreen() {
  if (live.position) {
    placeDraft(true);
    return;
  }
  openNoFixSheet();
}

/// No position yet: the honest choice between the fix and a practice trail.
function openNoFixSheet() {
  const environment = environmentProblem();
  const body = environment || (live.locationState === 'denied'
    ? 'Safari has refused location for this site. Tap the aA button → Website Settings → Location → Allow, then reload. Also check Settings → Privacy & Security → Location Services → Safari Websites.'
    : 'Still looking for a fix — indoors it can take a minute. A practice trail needs no GPS: it lays the clues out on a small grid so you can play the whole game here.');

  openModal('<div class="sheet">'
    + '<div class="sheet-emoji">📍</div>'
    + '<div class="sheet-eyebrow">No position yet</div>'
    + '<p class="sheet-riddle" style="font-size:17px;font-weight:500">' + escapeHtml(body) + '</p>'
    + '<div class="diagnostics">' + escapeHtml(diagnosticsText()) + '</div>'
    + '<button class="btn gold" data-action="practice-place">Lay a practice trail</button>'
    + '<button class="btn quiet" data-action="retry-sensors">Try again</button>'
    + '<button class="btn quiet" data-action="reload-page">Reload the page</button>'
    + '<button class="btn quiet" data-action="close-modal">Close</button>'
    + '</div>');
}

const PRACTICE_ORIGIN = { lat: 51.5007, lon: -0.1246 };

/// With no position at all, a clue is laid on a small practice grid so the game
/// can still be built and played through here. On the phone it goes on the spot.
function practicePoint(hunt) {
  if (!hunt.practiceOrigin) {
    hunt.practiceOrigin = {
      lat: live.position ? live.position.lat : PRACTICE_ORIGIN.lat,
      lon: live.position ? live.position.lon : PRACTICE_ORIGIN.lon
    };
  }

  const step = hunt.clues.length;
  return coordinateFrom(hunt.practiceOrigin, 2 + step * 2, step % 2 === 0 ? 0.7 : -0.7);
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
    title = denied ? 'Location is blocked' : 'Location is not here yet';
    body = denied
      ? 'Safari has refused location for this site. Tap the aA button, open Website Settings, set Location to Allow, then reload the page. Also check Settings → Privacy & Security → Location Services → Safari Websites is on.'
      : 'Treasure Hunt needs your position to pin a clue and to measure the distance. In Safari: aA → Website Settings → Location → Allow, and check Settings → Privacy & Security → Location Services → Safari Websites. Indoors it can take a minute to find a fix.';
  } else {
    title = 'Motion is off';
    body = 'The compass needs motion access. Reload the page and tap Allow when Safari asks. Without it the hunt still works: walk until the distance drops, then tap Read.';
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

function openMissingSheet(hunt) {
  const needsClue = hunt.clues.length === 0;
  const needsTreasure = !hunt.treasure;
  const line = needsClue
    ? 'Hide one clue first — a riddle pinned to a real spot.'
    : needsTreasure
      ? 'Now hide the treasure — the chest at the end of the trail.'
      : 'Both are ready.';

  openModal('<div class="sheet">'
    + '<div class="sheet-emoji">🧭</div>'
    + '<div class="sheet-eyebrow">Almost there</div>'
    + '<p class="sheet-riddle" style="font-size:17px;font-weight:500">' + escapeHtml(line) + '</p>'
    + '<button class="btn gold" data-action="' + (needsClue ? 'compose-clue' : 'compose-treasure') + '">'
    + (needsClue ? 'Add a clue' : 'Hide the treasure') + '</button>'
    + '<button class="btn quiet" data-action="close-modal">Close</button>'
    + '</div>');
}

function startHunt() {
  const hunt = huntById(state.huntId);
  if (!hunt) return;

  if (!isReady(hunt)) {
    openMissingSheet(hunt);
    return;
  }

  state.screen = 'handoff';
  render();
}

/* ---------- practice hunt ---------- */

/// A ready-made hunt, laid out from where the hider is standing (or a fixed
/// spot when there is no GPS), so the whole game can be played in one go.
function createPracticeHunt() {
  const origin = live.position
    ? { lat: live.position.lat, lon: live.position.lon }
    : { lat: 51.5007, lon: -0.1246 };

  const samples = [
    { emoji: '🗝️', riddle: 'Where the roots of the old oak split the paving.', north: 2, east: 0.6 },
    { emoji: '📜', riddle: 'Under the bench that looks at the water.', north: 4, east: 1.4 },
    { emoji: '🪙', riddle: 'Count the steps to the blue door.', north: 6, east: 0.3 }
  ];

  const clues = samples.map(function (sample) {
    const point = coordinateFrom(origin, sample.north, sample.east);
    return {
      id: uid(),
      emoji: sample.emoji,
      riddle: sample.riddle,
      lat: point.lat,
      lon: point.lon,
      accuracy: 5,
      isFound: false,
      foundAt: null
    };
  });

  const chestPoint = coordinateFrom(origin, 7, 0.9);

  const hunt = {
    id: uid(),
    name: 'Practice hunt',
    hiderName: 'practice',
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    clues: clues,
    treasure: {
      id: uid(),
      message: 'You followed it all the way. That was the whole game.',
      lat: chestPoint.lat,
      lon: chestPoint.lon,
      accuracy: 5,
      isOpened: false,
      openedAt: null
    },
    practiceOrigin: { lat: origin.lat, lon: origin.lon }
  };

  hunts.unshift(hunt);
  saveHunts();
  state.huntId = hunt.id;
  state.screen = 'hunt';

  requestOrientation();
  startLocation();
  render();
}

/// The seeker's position: the real one, or — in a practice hunt with no GPS —
/// a stand-in a few metres before the first clue, so the loop can be played.
function seekPosition() {
  if (live.position) return live.position;

  const hunt = state.huntId ? huntById(state.huntId) : null;
  if (hunt && hunt.practiceOrigin) {
    return {
      lat: hunt.practiceOrigin.lat - 4 / METERS_PER_DEGREE_LATITUDE,
      lon: hunt.practiceOrigin.lon,
      accuracy: 4
    };
  }

  return null;
}

function coordinateFrom(origin, north, east) {
  return {
    lat: origin.lat + north / METERS_PER_DEGREE_LATITUDE,
    lon: origin.lon + east / metersPerDegreeLongitude(origin.lat)
  };
}

function handleAction(action, dataset) {
  switch (action) {
    case 'go-home':
      state.screen = 'home';
      state.huntId = null;
      render();
      break;

    case 'create':
      state.screen = 'create';
      render();
      break;

    case 'practice':
      createPracticeHunt();
      break;

    case 'start-hunt':
      startHunt();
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

    case 'practice-place':
      placeDraft(false);
      break;

    case 'create-submit':
      createHunt();
      break;

    case 'open-hunt':
      if (!dataset.id) return;
      state.huntId = dataset.id;
      state.screen = 'hunt';
      render();
      break;

    case 'back-to-hunt':
      state.screen = 'hunt';
      render();
      break;

    case 'delete-hunt':
      deleteHunt();
      break;

    case 'compose-clue':
      startDraft('clue');
      break;

    case 'compose-treasure':
      startDraft('treasure');
      break;

    case 'pick-emoji':
      draft.emoji = dataset.emoji || '🗝️';
      render();
      break;

    case 'next-place':
      state.screen = 'place';
      render();
      break;

    case 'back-to-compose':
      state.screen = 'compose';
      render();
      break;

    case 'place-now':
      placeFromScreen();
      break;

    case 'place-at-feet':
      if (!live.position) {
        openSensorHelp();
        break;
      }
      placeDraft(false);
      break;

    case 'handoff':
      state.screen = 'handoff';
      render();
      break;

    case 'begin-seek':
      beginSeek();
      break;

    case 'exit-seek':
      exitSeek();
      break;

    case 'read-clue':
      openClue(dataset.id);
      break;

    case 'open-treasure':
      openTreasure();
      break;

    case 'found-clue':
      markFound(dataset.id);
      break;

    case 'close-modal':
      closeModal();
      break;

    case 'remove-clue':
      removeClue(dataset.id);
      break;

    case 'remove-treasure':
      removeTreasure();
      break;

    case 'reset-progress':
      resetProgress();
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
  if (!action || action === 'noop') return;

  handleAction(action, {
    id: target.getAttribute('data-id'),
    emoji: target.getAttribute('data-emoji')
  });
});

document.addEventListener('input', function (event) {
  if (event.target.id === 'riddle') draft.riddle = event.target.value;
  if (event.target.id === 'message') draft.message = event.target.value;
});

modalEl.addEventListener('click', function (event) {
  if (event.target === modalEl) closeModal();
});

/* ---------- start ---------- */

watchPermission();
render();
