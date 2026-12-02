// Speedly — grand écran (PC / tablette / TV) : salon, course, résultats.
import { Host } from './net.js';
import { CHARACTERS, VEHICLES, TRACKS, MAX_PLAYERS, TOTAL_RACERS, SLOT_COLORS, CPU_NAMES, GP_POINTS, getChar, getVehicle, getTrack, placeLabel } from './data.js';
import { computeTrackData } from './game/track.js';
import { Race } from './game/race.js';
import { initAudio, sfx, playMusic, stopMusic, setMuted, muted } from './audio.js';
import { formatTime } from './profile.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = {
  phase: 'lobby',
  players: [null, null, null, null], // { pid, conn, name, char, veh, level, ready, connected, kind: 'phone'|'keyboard'|'gamepad', kb, pad }
  settings: loadSettings(),
  inputs: [{}, {}, {}, {}],
  race: null,
  gp: null,
  lastResults: null,
};

function loadSettings() {
  const def = { mode: 'course', track: 'prairie', difficulty: 'normal', vehicles: 'mixte', cpu: true };
  try { return { ...def, ...JSON.parse(localStorage.getItem('speedly.settings') || '{}') }; } catch { return def; }
}
function saveSettings() { try { localStorage.setItem('speedly.settings', JSON.stringify(state.settings)); } catch {} }

// ---------- Réseau ----------
const host = new Host({
  onOpen: code => {
    $('#code').textContent = code;
    const url = new URL('manette.html?code=' + code, location.href).href;
    $('#joinUrl').textContent = url.replace(/^https?:\/\//, '');
    const qr = window.qrcode(0, 'M'); qr.addData(url); qr.make();
    $('#qr').innerHTML = qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
    $('#netStatus').textContent = '✅ Prêt — en attente des joueurs';
    $('#netStatus').className = 'net-status ok';
  },
  onConnect: id => {},
  onData: (id, msg) => handleMsg(id, msg),
  onClose: id => {
    const slot = state.players.findIndex(p => p && p.conn === id);
    if (slot < 0) return;
    const p = state.players[slot];
    p.connected = false;
    if (state.phase === 'lobby') {
      // petite période de grâce pour une reconnexion
      p.leaveTimer = setTimeout(() => { if (!p.connected && state.phase === 'lobby') { state.players[slot] = null; renderLobby(); broadcastLobby(); } }, 8000);
    } else if (state.race) state.race.setDisconnected(slot, true);
    toast(`📵 ${p.name} s'est déconnecté`);
    renderLobby(); broadcastLobby();
  },
  onError: () => { $('#netStatus').textContent = '⚠️ Serveur de connexion injoignable — vérifie Internet'; $('#netStatus').className = 'net-status err'; },
});
host.start();

function handleMsg(id, m) {
  if (!m || typeof m !== 'object') return;
  const slot = state.players.findIndex(p => p && p.conn === id);
  const p = slot >= 0 ? state.players[slot] : null;
  switch (m.t) {
    case 'hello': return onHello(id, m);
    case 'in':
      if (p) state.inputs[slot] = { steer: +m.s || 0, gas: m.g ? 1 : 0, brake: m.b ? 1 : 0, drift: m.d ? 1 : 0, item: m.i | 0 };
      return;
    case 'sel':
      if (!p || state.phase === 'race') return;
      if (m.char && CHARACTERS.some(c => c.id === m.char)) p.char = m.char;
      if (m.veh && VEHICLES.some(v => v.id === m.veh)) p.veh = m.veh;
      renderLobby(); broadcastLobby();
      return;
    case 'ready':
      if (!p) return; p.ready = !!m.v; renderLobby(); broadcastLobby(); return;
    case 'set':
      if (slot !== leaderSlot()) return;
      setSetting(m.k, m.v); return;
    case 'start':
      if (slot === leaderSlot() && state.phase === 'lobby') startFromLobby();
      return;
    case 'next':
      if (slot === leaderSlot()) nextAction();
      return;
    case 'pause':
      if (state.race) togglePause();
      return;
    case 'prof':
      if (p) { p.level = m.level || p.level; renderLobby(); }
      return;
  }
}

function leaderSlot() { return state.players.findIndex(p => p && p.connected && p.kind === 'phone'); }

function onHello(id, m) {
  const name = String(m.name || 'Pilote').slice(0, 14);
  let slot = state.players.findIndex(p => p && p.kind === 'phone' && p.pid === m.pid);
  if (slot < 0) slot = state.players.findIndex(p => !p);
  if (slot < 0) { host.send(id, { t: 'full' }); setTimeout(() => host.kick(id), 500); return; }
  const old = state.players[slot];
  if (old && old.leaveTimer) clearTimeout(old.leaveTimer);
  const inRace = state.phase !== 'lobby';
  const p = old && old.pid === m.pid ? old : { pid: m.pid, kind: 'phone', ready: false, waiting: inRace };
  Object.assign(p, { conn: id, name, level: m.level || 1, connected: true });
  if (!old || old.pid !== m.pid) { p.char = getChar(m.char).id; p.veh = getVehicle(m.veh).id; }
  state.players[slot] = p;
  state.inputs[slot] = {};
  if (state.race && !p.waiting) state.race.setDisconnected(slot, false);
  host.send(id, { t: 'welcome', slot, color: SLOT_COLORS[slot], code: host.code, phase: p.waiting ? 'wait' : state.phase });
  sfx.join();
  toast(`🎮 ${name} a rejoint (J${slot + 1})`);
  renderLobby(); broadcastLobby();
}

function lobbyPayload() {
  return {
    t: 'lobby', phase: state.phase, settings: state.settings, leader: leaderSlot(),
    players: state.players.map((p, i) => p && { slot: i, name: p.name, char: p.char, veh: p.veh, level: p.level, ready: p.ready, connected: p.connected, kind: p.kind }),
  };
}
function broadcastLobby() { host.broadcast(lobbyPayload()); }

// ---------- Réglages ----------
function setSetting(k, v) {
  if (k === 'cpu') v = v === true || v === 'true';
  if (k === 'track' && !TRACKS.some(t => t.id === v)) return;
  if (!(k in state.settings)) return;
  state.settings[k] = v; saveSettings();
  renderSettings(); broadcastLobby();
}

function renderSettings() {
  document.querySelectorAll('.seg').forEach(seg => {
    const k = seg.dataset.key;
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', String(state.settings[k]) === b.dataset.v));
  });
  document.querySelectorAll('.track-card').forEach(c => c.classList.toggle('on', c.dataset.id === state.settings.track));
  $('#tracks').classList.toggle('gp', state.settings.mode === 'gp');
}

document.querySelectorAll('.seg').forEach(seg => seg.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  initAudio(); sfx.click(); setSetting(seg.dataset.key, b.dataset.v);
}));

function trackThumb(def, w = 120, h = 90) {
  const tr = computeTrackData(def);
  const c = document.createElement('canvas'); c.width = w * 2; c.height = h * 2;
  const g = c.getContext('2d'); const b = tr.bounds, pad = 14;
  const sc = Math.min((c.width - pad * 2) / (b.maxX - b.minX), (c.height - pad * 2) / (b.maxZ - b.minZ));
  const ox = (c.width - (b.maxX - b.minX) * sc) / 2, oy = (c.height - (b.maxZ - b.minZ) * sc) / 2;
  g.beginPath(); tr.samples.forEach((p, i) => { const x = ox + (p.x - b.minX) * sc, y = oy + (b.maxZ - p.z) * sc; i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath();
  g.lineJoin = 'round'; g.strokeStyle = def.theme.road; g.lineWidth = 12; g.stroke();
  g.strokeStyle = '#fff'; g.lineWidth = 4; g.stroke();
  return c;
}

$('#tracks').innerHTML = '';
for (const t of TRACKS) {
  const card = document.createElement('button');
  card.className = 'track-card'; card.dataset.id = t.id;
  card.style.setProperty('--bg', t.theme.ground); card.style.setProperty('--sky', t.theme.sky);
  card.appendChild(trackThumb(t));
  const lab = document.createElement('span'); lab.textContent = `${t.emoji} ${t.name}`; card.appendChild(lab);
  card.addEventListener('click', () => { initAudio(); sfx.click(); setSetting('track', t.id); });
  $('#tracks').appendChild(card);
}
renderSettings();

// ---------- Rendu du salon ----------
function renderLobby() {
  const el = $('#slots'); el.innerHTML = '';
  state.players.forEach((p, i) => {
    const d = document.createElement('div');
    d.className = 'slot' + (p ? ' filled' : '') + (p && !p.connected ? ' off' : '') + (p && p.ready ? ' ready' : '');
    d.style.setProperty('--slot', SLOT_COLORS[i]);
    if (p) {
      const c = getChar(p.char), v = getVehicle(effectiveVeh(p.veh));
      d.innerHTML = `<div class="slot-tag">J${i + 1}</div>
        <div class="slot-emoji">${c.emoji}</div>
        <div class="slot-name">${esc(p.name)}</div>
        <div class="slot-meta">${p.kind === 'phone' ? 'Niv. ' + p.level : p.kind === 'keyboard' ? '⌨️ ' + (p.kb === 0 ? 'Flèches' : 'ZQSD') : '🎮 Manette'} · ${v.emoji} ${esc(v.name)}</div>
        <div class="slot-state">${!p.connected ? '📵 déconnecté' : p.waiting ? '⏳ prochaine course' : p.ready ? '✅ Prêt' : '…'}</div>
        ${p.kind !== 'phone' ? `<button class="slot-x" data-slot="${i}">✕</button>` : ''}`;
    } else {
      d.innerHTML = `<div class="slot-tag">J${i + 1}</div><div class="slot-empty">📱<br>En attente…</div>`;
    }
    el.appendChild(d);
  });
  el.querySelectorAll('.slot-x').forEach(b => b.onclick = () => { state.players[+b.dataset.slot] = null; renderLobby(); broadcastLobby(); });
  const n = state.players.filter(p => p && p.connected).length;
  $('#btnStart').disabled = n === 0;
  $('#btnStart').textContent = n === 0 ? 'En attente de joueurs…' : `Lancer la course ▶ (${n} joueur${n > 1 ? 's' : ''})`;
}
renderLobby();

function effectiveVeh(vehId) {
  const v = getVehicle(vehId), mode = state.settings.vehicles;
  if (mode === 'kart' && v.type !== 'kart') return 'kart';
  if (mode === 'moto' && v.type !== 'moto') return 'moto';
  return v.id;
}

// ---------- Joueurs clavier / manettes ----------
const keys = new Set();
window.addEventListener('keydown', e => {
  keys.add(e.code);
  if ((e.code === 'Escape' || e.code === 'KeyP') && state.race) { togglePause(); e.preventDefault(); }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', e => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());
const KB = [
  { left: 'ArrowLeft', right: 'ArrowRight', gas: 'ArrowUp', brake: 'ArrowDown', drift: 'KeyK', item: 'KeyL', alt: { drift: 'ShiftRight', item: 'Enter' } },
  { left: 'KeyA', right: 'KeyD', gas: 'KeyW', brake: 'KeyS', drift: 'ShiftLeft', item: 'KeyE', alt: { drift: 'Space', item: 'KeyQ' } },
];
const kbItem = [{ n: 0, was: false }, { n: 0, was: false }];
function keyboardInput(kb) {
  const m = KB[kb], st = kbItem[kb];
  const itemDown = keys.has(m.item) || keys.has(m.alt.item);
  if (itemDown && !st.was) st.n++;
  st.was = itemDown;
  return { steer: (keys.has(m.right) ? 1 : 0) - (keys.has(m.left) ? 1 : 0), gas: keys.has(m.gas) ? 1 : 0, brake: keys.has(m.brake) ? 1 : 0, drift: keys.has(m.drift) || keys.has(m.alt.drift) ? 1 : 0, item: st.n };
}
const padItem = {};
function gamepadInput(index) {
  const gp = (navigator.getGamepads ? navigator.getGamepads() : [])[index];
  if (!gp) return {};
  const b = i => gp.buttons[i] && gp.buttons[i].pressed;
  let steer = gp.axes[0] || 0; if (Math.abs(steer) < 0.15) steer = 0;
  if (b(14)) steer = -1; if (b(15)) steer = 1;
  const st = padItem[index] || (padItem[index] = { n: 0, was: false });
  const it = b(4) || b(3) || b(1);
  if (it && !st.was) st.n++; st.was = it;
  return { steer, gas: b(0) || b(7) ? 1 : 0, brake: b(6) || b(2) ? 1 : 0, drift: b(5) ? 1 : 0, item: st.n };
}
function freeSlot() { return state.players.findIndex(p => !p); }

$('#btnKeyboard').onclick = () => {
  initAudio();
  const used = state.players.filter(p => p && p.kind === 'keyboard').map(p => p.kb);
  const kb = [0, 1].find(k => !used.includes(k));
  const slot = freeSlot();
  if (kb === undefined || slot < 0) { toast('Pas de place pour un autre joueur clavier'); return; }
  const c = CHARACTERS[Math.floor(Math.random() * 4)];
  state.players[slot] = { pid: 'kb' + kb, kind: 'keyboard', kb, name: 'Clavier ' + (kb + 1), char: c.id, veh: 'kart', level: 1, ready: true, connected: true };
  toast(kb === 0 ? '⌨️ Flèches = conduire · K = déraper · L = objet' : '⌨️ ZQSD/WASD = conduire · Maj gauche = déraper · E = objet');
  sfx.join(); renderLobby(); broadcastLobby();
};

window.addEventListener('gamepadconnected', e => {
  if (state.players.some(p => p && p.kind === 'gamepad' && p.pad === e.gamepad.index)) return;
  const slot = freeSlot(); if (slot < 0) return;
  const c = CHARACTERS[Math.floor(Math.random() * 4)];
  state.players[slot] = { pid: 'gp' + e.gamepad.index, kind: 'gamepad', pad: e.gamepad.index, name: 'Manette ' + (e.gamepad.index + 1), char: c.id, veh: 'kart', level: 1, ready: true, connected: true };
  toast('🎮 Manette connectée (J' + (slot + 1) + ')'); renderLobby(); broadcastLobby();
});

function getInput(slot) {
  const p = state.players[slot]; if (!p) return {};
  if (p.kind === 'keyboard') return keyboardInput(p.kb);
  if (p.kind === 'gamepad') return gamepadInput(p.pad);
  return state.inputs[slot] || {};
}

// ---------- Course ----------
function show(id) {
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === id));
}

$('#btnStart').onclick = () => { initAudio(); startFromLobby(); };

function startFromLobby() {
  const humans = state.players.filter(p => p && p.connected);
  if (!humans.length) return;
  state.players.forEach(p => { if (p) p.waiting = false; });
  if (state.settings.mode === 'gp') {
    const start = TRACKS.findIndex(t => t.id === state.settings.track);
    const order = TRACKS.map((_, i) => TRACKS[(start + i) % TRACKS.length].id);
    state.gp = { tracks: order, idx: 0, points: {} };
    startRace(order[0]);
  } else {
    state.gp = null;
    startRace(state.settings.track);
  }
}

function buildRacers() {
  const racers = [];
  const used = new Set();
  state.players.forEach((p, i) => {
    if (!p || !p.connected) return;
    used.add(p.char);
    racers.push({ name: p.name, char: p.char, veh: effectiveVeh(p.veh), human: true, slot: i, pid: p.pid });
  });
  if (state.settings.cpu) {
    const pool = CHARACTERS.filter(c => !used.has(c.id)).sort(() => Math.random() - 0.5);
    const names = [...CPU_NAMES].sort(() => Math.random() - 0.5);
    const vehs = VEHICLES.filter(v => state.settings.vehicles === 'mixte' || v.type === state.settings.vehicles);
    // en Grand Prix on garde les mêmes adversaires
    if (state.gp && state.gp.cpus) return racers.concat(state.gp.cpus);
    const cpus = [];
    while (racers.length + cpus.length < TOTAL_RACERS) {
      const c = pool.shift() || CHARACTERS[Math.floor(Math.random() * CHARACTERS.length)];
      cpus.push({ name: c.name, char: c.id, veh: vehs[Math.floor(Math.random() * vehs.length)].id, human: false, slot: -1, pid: 'cpu-' + c.id + cpus.length });
    }
    if (state.gp) state.gp.cpus = cpus;
    return racers.concat(cpus);
  }
  return racers;
}

function startRace(trackId) {
  const def = getTrack(trackId);
  state.phase = 'race';
  show('race');
  stopMusic();
  const racers = buildRacers();
  state.currentTrack = trackId;
  state.race = new Race({
    container: $('#race'), trackDef: def, racers, difficulty: state.settings.difficulty, laps: 3,
    getInput, onEvent: onRaceEvent,
  });
  setTimeout(() => playMusic('race'), 3900);
  broadcastLobby();
  const label = state.gp ? `Grand Prix · course ${state.gp.idx + 1}/${state.gp.tracks.length}` : 'Course';
  host.broadcast({ t: 'phase', phase: 'race', track: def.name, label });
  clearInterval(state.statusTimer);
  state.statusTimer = setInterval(sendStatus, 150);
  requestWakeLock();
}

function sendStatus() {
  if (!state.race) return;
  state.players.forEach((p, i) => {
    if (!p || p.kind !== 'phone' || !p.connected) return;
    const st = state.race.status(i);
    if (st) host.send(p.conn, { t: 'st', ...st });
  });
}

function phoneOf(slot) { const p = state.players[slot]; return p && p.kind === 'phone' && p.connected ? p : null; }

function onRaceEvent(type, data) {
  if (type === 'hit' && data.human) { const p = phoneOf(data.slot); if (p) host.send(p.conn, { t: 'buzz', p: [180, 60, 180] }); }
  if (type === 'itemReady' && data.human) { const p = phoneOf(data.slot); if (p) host.send(p.conn, { t: 'buzz', p: [30] }); }
  if (type === 'finished') { const p = phoneOf(data.slot); if (p) host.send(p.conn, { t: 'buzz', p: [100, 50, 100, 50, 300] }); }
  if (type === 'count' || type === 'go') host.broadcast({ t: 'count', v: type === 'go' ? 0 : data });
  if (type === 'end') onRaceEnd(data);
}

function onRaceEnd(results) {
  clearInterval(state.statusTimer);
  state.race = null;
  stopMusic();
  state.lastResults = results;
  const gp = state.gp;
  if (gp) {
    results.forEach(r => { gp.points[r.pid] = gp.points[r.pid] || { ...r, pts: 0 }; gp.points[r.pid].pts += GP_POINTS[r.place - 1] || 0; r.gain = GP_POINTS[r.place - 1] || 0; r.totalPts = gp.points[r.pid].pts; });
  }
  const last = gp && gp.idx === gp.tracks.length - 1;
  let gpRank = null;
  if (last) gpRank = Object.values(gp.points).sort((a, b) => b.pts - a.pts);

  // envoie le résultat à chaque téléphone (progression du profil)
  results.filter(r => r.human).forEach(r => {
    const p = phoneOf(r.slot); if (!p) return;
    const payload = { t: 'result', place: r.place, total: results.length, time: r.time, finished: r.finished, coins: r.coins, driftBoosts: r.driftBoosts, hits: r.hits, distance: r.distance, track: state.currentTrack, char: r.char, veh: r.veh, bestLap: r.bestLap };
    if (gp) { payload.gp = { idx: gp.idx, n: gp.tracks.length, pts: r.totalPts }; }
    if (last) { payload.gpFinal = true; payload.gpPlace = gpRank.findIndex(x => x.pid === r.pid) + 1; }
    host.send(p.conn, payload);
  });

  state.phase = 'results';
  renderResults(results, last);
  show('results');
  playMusic('lobby');
  broadcastLobby();
}

function renderResults(results, last) {
  const gp = state.gp;
  const t = getTrack(state.currentTrack);
  $('#resTitle').textContent = `${t.emoji} ${t.name}`;
  $('#resSub').textContent = gp ? `Grand Prix · course ${gp.idx + 1}/${gp.tracks.length}` : 'Course simple';
  $('#resTable').innerHTML = results.map(r => {
    const c = getChar(r.char), v = getVehicle(r.veh);
    return `<div class="res-row ${r.human ? 'human' : ''}" style="${r.human ? '--slot:' + SLOT_COLORS[r.slot] : ''}">
      <span class="res-place p${Math.min(r.place, 4)}">${placeLabel(r.place)}</span>
      <span class="res-emoji">${c.emoji}</span>
      <span class="res-name">${esc(r.name)}${r.human ? ` <i>J${r.slot + 1}</i>` : ''}</span>
      <span class="res-veh">${v.emoji}</span>
      <span class="res-time">${r.finished ? formatTime(r.time) : '~' + formatTime(r.time)}</span>
      ${gp ? `<span class="res-pts">+${r.gain} <b>${r.totalPts} pts</b></span>` : ''}
    </div>`;
  }).join('');
  $('#btnNext').textContent = gp ? (last ? 'Voir le podium 🏆' : 'Course suivante ▶') : 'Rejouer ↻';
}

function nextAction() {
  initAudio();
  if (state.phase === 'results') {
    if (state.gp) {
      if (state.gp.idx < state.gp.tracks.length - 1) { state.gp.idx++; startRace(state.gp.tracks[state.gp.idx]); }
      else showPodium();
    } else startRace(state.settings.track);
  } else if (state.phase === 'podium') backToLobby();
}

$('#btnNext').onclick = nextAction;
$('#btnLobby').onclick = backToLobby;
$('#btnPodiumDone').onclick = backToLobby;

function backToLobby() {
  if (state.race) { state.race.abort(); state.race = null; }
  clearInterval(state.statusTimer);
  state.phase = 'lobby'; state.gp = null;
  state.players.forEach((p, i) => { if (p && p.kind === 'phone') p.ready = false; if (p && !p.connected) state.players[i] = null; });
  $('#pause').classList.remove('on');
  show('lobby'); renderLobby(); broadcastLobby();
  host.broadcast({ t: 'phase', phase: 'lobby' });
  playMusic('lobby');
}

function showPodium() {
  state.phase = 'podium';
  const rank = Object.values(state.gp.points).sort((a, b) => b.pts - a.pts);
  const stage = $('#podiumStage'); stage.innerHTML = '';
  [1, 0, 2].forEach(i => {
    const r = rank[i]; if (!r) return;
    const c = getChar(r.char);
    const d = document.createElement('div'); d.className = 'step s' + (i + 1);
    if (r.human) d.style.setProperty('--slot', SLOT_COLORS[r.slot]);
    d.innerHTML = `<div class="step-emoji">${c.emoji}</div><div class="step-name">${esc(r.name)}</div><div class="step-pts">${r.pts} pts</div><div class="step-block">${i + 1}</div>`;
    stage.appendChild(d);
  });
  $('#podiumTable').innerHTML = rank.slice(3).map((r, i) => `<div class="res-row ${r.human ? 'human' : ''}" style="${r.human ? '--slot:' + SLOT_COLORS[r.slot] : ''}"><span class="res-place">${placeLabel(i + 4)}</span><span class="res-emoji">${getChar(r.char).emoji}</span><span class="res-name">${esc(r.name)}</span><span class="res-pts"><b>${r.pts} pts</b></span></div>`).join('');
  show('podium');
  sfx.finish();
  confetti();
  broadcastLobby();
}

// ---------- Pause ----------
function togglePause() {
  if (!state.race) return;
  state.race.paused = !state.race.paused;
  $('#pause').classList.toggle('on', state.race.paused);
  host.broadcast({ t: 'paused', v: state.race.paused });
}
$('#btnResume').onclick = togglePause;
$('#btnQuit').onclick = backToLobby;

// ---------- Divers ----------
$('#btnFullscreen').onclick = () => {
  const d = document.documentElement;
  if (!document.fullscreenElement) (d.requestFullscreen || d.webkitRequestFullscreen || (() => {})).call(d);
  else document.exitFullscreen && document.exitFullscreen();
};
$('#btnSound').onclick = () => { initAudio(); setMuted(!muted); $('#btnSound').textContent = muted ? '🔇 Muet' : '🔊 Son'; if (!muted && state.phase === 'lobby') playMusic('lobby'); };
document.addEventListener('pointerdown', () => { initAudio(); if (state.phase === 'lobby' && !state.musicStarted) { state.musicStarted = true; playMusic('lobby'); } }, { once: true });

let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3000);
}

let wakeLock = null;
async function requestWakeLock() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); } } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') requestWakeLock(); });
requestWakeLock();

function confetti() {
  const c = $('#confetti'), g = c.getContext('2d');
  c.width = innerWidth; c.height = innerHeight;
  const parts = Array.from({ length: 180 }, () => ({ x: Math.random() * c.width, y: -Math.random() * c.height, vy: 2 + Math.random() * 4, vx: -1 + Math.random() * 2, r: Math.random() * 6.28, col: ['#ff3b5c', '#2f8bff', '#2fd16b', '#ffc21a', '#c48bff'][Math.floor(Math.random() * 5)] }));
  let n = 0;
  const step = () => {
    if (state.phase !== 'podium' || n++ > 900) { g.clearRect(0, 0, c.width, c.height); return; }
    g.clearRect(0, 0, c.width, c.height);
    for (const p of parts) { p.y += p.vy; p.x += p.vx; p.r += 0.1; if (p.y > c.height) p.y = -10; g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.col; g.fillRect(-5, -3, 10, 6); g.restore(); }
    requestAnimationFrame(step);
  };
  step();
}

// Gamepad : bouton A dans le salon = lancer
setInterval(() => {
  if (state.phase !== 'lobby' && state.phase !== 'results' && state.phase !== 'podium') return;
  const gps = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const gp of gps) if (gp && gp.buttons[9] && gp.buttons[9].pressed) { state.phase === 'lobby' ? startFromLobby() : nextAction(); break; }
}, 200);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// Accès debug
window.speedly = { state, startFromLobby, nextAction, backToLobby };
