// Speedly — grand écran : plateforme (menu des jeux) + Car Race.
// L'écran n'est qu'un affichage : on le pilote avec les téléphones (pointeur façon Wii),
// ou au clavier pour les joueurs clavier.
import { Host } from './net.js';
import { GAMES, getGame } from './games/index.js';
import { CHARACTERS, VEHICLES, TRACKS, TOTAL_RACERS, SLOT_COLORS, CPU_NAMES, GP_POINTS, getChar, getVehicle, getTrack, placeLabel } from './data.js';
import { computeTrackData } from './games/carrace/track.js';
import { Race } from './games/carrace/race.js';
import { initAudio, sfx, playMusic, stopMusic, setMuted, muted } from './audio.js';
import { formatTime } from './profile.js';
import { createSabre } from './games/sabre/host.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = {
  screen: 'hub',      // hub | lobby | race | results | podium
  game: null,         // id du jeu ouvert
  players: [null, null, null, null], // { pid, conn, name, char, veh, level, ready, connected, kind: 'phone'|'keyboard'|'gamepad' }
  settings: loadSettings(),
  inputs: [{}, {}, {}, {}],
  race: null, gp: null,
};

function loadSettings() {
  const def = { mode: 'course', track: 'prairie', difficulty: 'normal', vehicles: 'mixte', cpu: true, events: true };
  try { return { ...def, ...JSON.parse(localStorage.getItem('speedly.settings') || '{}') }; } catch { return def; }
}
function saveSettings() { try { localStorage.setItem('speedly.settings', JSON.stringify(state.settings)); } catch {} }

// =====================================================================
// Réseau
// =====================================================================
const host = new Host({
  onOpen: code => {
    $('#code').textContent = code; $('#codeSmall').textContent = code;
    const url = new URL('manette.html?code=' + code, location.href).href;
    $('#joinUrl').textContent = url.replace(/^https?:\/\//, '');
    const qr = window.qrcode(0, 'M'); qr.addData(url); qr.make();
    $('#qr').innerHTML = qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
    $('#netStatus').textContent = '✅ Prêt — en attente des joueurs';
    $('#netStatus').className = 'net-status ok';
  },
  onData: (id, msg) => handleMsg(id, msg),
  onClose: id => {
    const slot = state.players.findIndex(p => p && p.conn === id);
    if (slot < 0) return;
    const p = state.players[slot];
    p.connected = false;
    hideCursor(slot);
    if (state.screen === 'race' && state.race) state.race.setDisconnected(slot, true);
    else p.leaveTimer = setTimeout(() => { if (!p.connected && state.screen !== 'race') { state.players[slot] = null; refreshPlayers(); } }, 8000);
    toast(`📵 ${p.name} s'est déconnecté`);
    refreshPlayers();
  },
  onError: () => { $('#netStatus').textContent = '⚠️ Serveur de connexion injoignable — vérifie Internet'; $('#netStatus').className = 'net-status err'; },
});
host.start();

function handleMsg(id, m) {
  if (!m || typeof m !== 'object') return;
  const slot = state.players.findIndex(p => p && p.conn === id);
  const p = slot >= 0 ? state.players[slot] : null;
  if (m.t === 'hello') return onHello(id, m);
  if (!p) return;
  if (state.game === 'sabre' && sabre.handleMsg(slot, m)) return;
  switch (m.t) {
    case 'in': state.inputs[slot] = { steer: +m.s || 0, gas: m.g ? 1 : 0, brake: m.b ? 1 : 0, drift: m.d ? 1 : 0, item: m.i | 0 }; return;
    case 'ptr': moveCursor(slot, m.x, m.y); return;
    case 'click': clickCursor(slot); return;
    case 'back': goBack(); return;
    case 'cal': showCalTarget(slot, m); return;
    case 'sel':
      if (state.screen === 'race') return;
      if (m.char && CHARACTERS.some(c => c.id === m.char)) p.char = m.char;
      if (m.veh && VEHICLES.some(v => v.id === m.veh)) p.veh = m.veh;
      refreshPlayers(); return;
    case 'ready': p.ready = !!m.v; refreshPlayers(); return;
    case 'start': if (state.screen === 'lobby') startFromLobby(); return;
    case 'next': nextAction(); return;
    case 'pause': setPause(!paused); return;
    case 'resume': setPause(false); return;
    case 'quit': if (state.race) backToLobby(); else if (state.game === 'sabre') sabre.backToLobby(); return;
    case 'prof': p.level = m.level || p.level; refreshPlayers(); return;
  }
}

function onHello(id, m) {
  const name = String(m.name || 'Pilote').slice(0, 14);
  let slot = state.players.findIndex(p => p && p.kind === 'phone' && p.pid === m.pid);
  if (slot < 0) slot = state.players.findIndex(p => !p);
  if (slot < 0) { host.send(id, { t: 'full' }); setTimeout(() => host.kick(id), 500); return; }
  const old = state.players[slot];
  if (old && old.leaveTimer) clearTimeout(old.leaveTimer);
  const same = old && old.pid === m.pid;
  const p = same ? old : { pid: m.pid, kind: 'phone', ready: false, waiting: state.screen === 'race' };
  Object.assign(p, { conn: id, name, level: m.level || 1, connected: true });
  if (!same) { p.char = getChar(m.char).id; p.veh = getVehicle(m.veh).id; }
  state.players[slot] = p;
  state.inputs[slot] = {};
  if (state.race && !p.waiting) state.race.setDisconnected(slot, false);
  host.send(id, { t: 'welcome', slot, color: SLOT_COLORS[slot], code: host.code });
  sendScreen(p);
  sfx.join();
  toast(`🎮 ${name} a rejoint (J${slot + 1})`);
  refreshPlayers();
}

// Ce que chaque téléphone doit afficher
function screenPayload(p) {
  const g = state.game ? getGame(state.game) : null;
  return {
    t: 'screen', screen: p && p.waiting && state.screen === 'race' ? 'wait' : state.screen,
    game: state.game, orientation: g ? g.orientation : 'portrait',
    fighters: state.game === 'sabre' ? sabre.fightersFor() : [],
    sabre: state.sabre ? state.sabre.settings : null,
    settings: state.settings,
    players: state.players.map((q, i) => q && { slot: i, name: q.name, char: q.char, veh: q.veh, level: q.level, ready: q.ready, connected: q.connected, kind: q.kind }),
  };
}
function sendScreen(p) { if (p && p.kind === 'phone' && p.connected) host.send(p.conn, screenPayload(p)); }
function broadcastScreen() { state.players.forEach(p => sendScreen(p)); }

function refreshPlayers() { renderPbar(); renderSlots(); if (state.game === 'sabre' && state.screen === 'lobby') sabre.renderLobby(); broadcastScreen(); }

function show(id) {
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === id));
  document.body.dataset.screen = id;
}
function setScreen(s) {
  state.screen = s;
  const sab = state.game === 'sabre';
  show({ hub: 'hub', lobby: sab ? 'swLobby' : 'crLobby', race: 'race', duel: 'duel', results: sab ? 'swResults' : 'results', podium: 'podium' }[s]);
  if (s === 'race' || s === 'duel') hideAllCursors();
  if (s !== 'race' && s !== 'duel' && paused) { paused = false; $('#pause').classList.remove('on'); host.broadcast({ t: 'paused', v: false }); }
  broadcastScreen();
}

// =====================================================================
// Pointeurs (téléphones = télécommandes)
// =====================================================================
const cursors = [];
function cursorEl(slot) {
  if (cursors[slot]) return cursors[slot];
  const el = document.createElement('div');
  el.className = 'cursor';
  el.style.setProperty('--slot', SLOT_COLORS[slot]);
  el.innerHTML = `<svg viewBox="0 0 32 32"><path d="M4 2 L4 26 L10.5 20 L15 30 L19 28.2 L14.6 18.5 L23 18.5 Z"/></svg><span>J${slot + 1}</span>`;
  $('#cursors').appendChild(el);
  return cursors[slot] = { el, x: 0.5, y: 0.5, hover: null, t: 0 };
}
function moveCursor(slot, x, y) {
  if (state.screen === 'race' || state.screen === 'duel') return;
  const c = cursorEl(slot);
  c.x = Math.max(0, Math.min(1, +x || 0)); c.y = Math.max(0, Math.min(1, +y || 0));
  const px = c.x * innerWidth, py = c.y * innerHeight;
  c.el.style.transform = `translate(${px}px, ${py}px)`;
  c.el.classList.add('on');
  clearTimeout(c.t); c.t = setTimeout(() => hideCursor(slot), 5000);
  const target = pointTarget(px, py);
  if (target !== c.hover) {
    if (c.hover) c.hover.classList.remove('ptr-hover');
    c.hover = target;
    if (target) { target.classList.add('ptr-hover'); target.style.setProperty('--hover', SLOT_COLORS[slot]); }
  }
}
function pointTarget(px, py) {
  const el = document.elementFromPoint(px, py);
  if (!el) return null;
  const t = el.closest('button, a, [data-ptr]');
  return t && !t.disabled ? t : null;
}
function clickCursor(slot) {
  const c = cursors[slot]; if (!c || !c.el.classList.contains('on')) return;
  const px = c.x * innerWidth, py = c.y * innerHeight;
  c.el.classList.remove('click'); void c.el.offsetWidth; c.el.classList.add('click');
  const t = pointTarget(px, py);
  if (t) { initAudio(); t.click(); }
}
function hideCursor(slot) {
  const c = cursors[slot]; if (!c) return;
  c.el.classList.remove('on');
  if (c.hover) { c.hover.classList.remove('ptr-hover'); c.hover = null; }
}
function hideAllCursors() { cursors.forEach((_, i) => hideCursor(i)); }

// Calibrage de la visée : une cible par joueur
const calTargets = [];
function showCalTarget(slot, m) {
  let el = calTargets[slot];
  if (m.step < 0) { if (el) el.remove(); calTargets[slot] = null; document.body.classList.toggle('calibrating', calTargets.some(Boolean)); return; }
  if (!el) {
    el = calTargets[slot] = document.createElement('div');
    el.className = 'cal-target'; el.style.setProperty('--slot', SLOT_COLORS[slot]);
    $('#cursors').appendChild(el);
    hideCursor(slot);
  }
  el.innerHTML = `<div class="ct-ring"></div><div class="ct-num">${m.step + 1}</div><div class="ct-label">J${slot + 1} · vise ici et appuie sur A<br><small>cible ${m.step + 1}/${m.total}</small></div>`;
  el.style.left = (m.x * 100) + '%'; el.style.top = (m.y * 100) + '%';
  document.body.classList.add('calibrating');
  el.classList.toggle('left', m.x > 0.6);
  el.classList.toggle('up', m.y > 0.6);
  sfx.click();
}

// =====================================================================
// Menu des jeux
// =====================================================================
function renderGames() {
  const el = $('#games'); el.innerHTML = '';
  for (const g of GAMES) {
    const b = document.createElement('button');
    b.className = 'game-card' + (g.available ? '' : ' soon');
    b.style.setProperty('--a', g.colors[0]); b.style.setProperty('--b', g.colors[1]);
    b.innerHTML = `<span class="gc-emoji">${g.emoji}</span><span class="gc-name">${g.name}</span><span class="gc-tag">${g.tagline}</span>${g.players ? `<span class="gc-players">👥 ${g.players}</span>` : '<span class="gc-players">🔒 Bientôt disponible</span>'}`;
    b.onclick = () => { if (g.available) openGame(g.id); else toast('Ce jeu arrive bientôt 😉'); };
    el.appendChild(b);
  }
}
renderGames();

function openGame(id) {
  sfx.click();
  state.game = id;
  state.players.forEach(p => { if (p) { p.ready = p.kind !== 'phone'; } });
  setScreen('lobby');
  if (id === 'sabre') sabre.renderLobby();
  else { renderSlots(); renderSettings(); }
}
function goBack() {
  if (state.screen === 'lobby') { state.game = null; setScreen('hub'); }
  else if (state.screen === 'results' || state.screen === 'podium') { if (state.game === 'sabre') sabre.backToLobby(); else backToLobby(); }
}
$('#btnBackHub').onclick = goBack;

function renderPbar() {
  $('#pbar').innerHTML = state.players.map((p, i) => p
    ? `<div class="pb ${p.connected ? '' : 'off'}" style="--slot:${SLOT_COLORS[i]}"><span>${getChar(p.char).emoji}</span><b>${esc(p.name)}</b><i>J${i + 1}</i></div>`
    : `<div class="pb empty"><span>📱</span><b>J${i + 1} libre</b></div>`).join('');
}

// =====================================================================
// Car Race — salon
// =====================================================================
function setSetting(k, v) {
  if (k === 'cpu' || k === 'events') v = v === true || v === 'true';
  if (k === 'track' && !TRACKS.some(t => t.id === v)) return;
  if (!(k in state.settings)) return;
  state.settings[k] = v; saveSettings();
  renderSettings(); renderSlots(); broadcastScreen();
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

function effectiveVeh(vehId) {
  const v = getVehicle(vehId), mode = state.settings.vehicles;
  if (mode === 'kart' && v.type !== 'kart') return 'kart';
  if (mode === 'moto' && v.type !== 'moto') return 'moto';
  return v.id;
}

function renderSlots() {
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
        <div class="slot-state">${!p.connected ? '📵 déconnecté' : p.ready ? '✅ Prêt' : '… choisit son pilote'}</div>
        ${p.kind !== 'phone' ? `<button class="slot-x" data-slot="${i}">✕</button>` : ''}`;
    } else {
      d.innerHTML = `<div class="slot-tag">J${i + 1}</div><div class="slot-empty">📱<br>Scanne le QR code<br><small>code ${esc(host.code || '')}</small></div>`;
    }
    el.appendChild(d);
  });
  el.querySelectorAll('.slot-x').forEach(b => b.onclick = () => { state.players[+b.dataset.slot] = null; refreshPlayers(); });
  const active = state.players.filter(p => p && p.connected);
  const ready = active.filter(p => p.ready).length;
  $('#btnStart').disabled = active.length === 0;
  $('#btnStart').textContent = active.length === 0 ? 'En attente de joueurs…' : `Lancer la course ▶  (${ready}/${active.length} prêts)`;
}

// =====================================================================
// Joueurs clavier / manettes de jeu
// =====================================================================
const keys = new Set();
window.addEventListener('keydown', e => {
  keys.add(e.code);
  if ((e.code === 'Escape' || e.code === 'KeyP') && (state.race || state.screen === 'duel')) { setPause(!paused); e.preventDefault(); }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  // Le clavier peut aussi valider les menus
  if (e.code === 'Enter' && !state.race && state.screen !== 'duel') {
    if (state.screen === 'hub') openGame('carrace');
    else nextAction();
  }
  if (e.code === 'Backspace' && !state.race && state.screen !== 'duel') goBack();
});
window.addEventListener('keyup', e => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());
const KB = [
  { left: 'ArrowLeft', right: 'ArrowRight', gas: 'ArrowUp', brake: 'ArrowDown', drift: 'KeyK', item: 'KeyL', alt: { drift: 'ShiftRight', item: 'KeyM' } },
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
const freeSlot = () => state.players.findIndex(p => !p);

$('#btnKeyboard').onclick = () => {
  initAudio();
  const used = state.players.filter(p => p && p.kind === 'keyboard').map(p => p.kb);
  const kb = [0, 1].find(k => !used.includes(k));
  const slot = freeSlot();
  if (kb === undefined || slot < 0) { toast('Pas de place pour un autre joueur clavier'); return; }
  const c = CHARACTERS[Math.floor(Math.random() * 4)];
  state.players[slot] = { pid: 'kb' + kb, kind: 'keyboard', kb, name: 'Clavier ' + (kb + 1), char: c.id, veh: 'kart', level: 1, ready: true, connected: true };
  toast(kb === 0 ? '⌨️ Flèches = conduire · K = déraper · L = objet · Entrée = valider' : '⌨️ ZQSD/WASD = conduire · Maj gauche = déraper · E = objet');
  sfx.join(); refreshPlayers();
};
window.addEventListener('gamepadconnected', e => {
  if (state.players.some(p => p && p.kind === 'gamepad' && p.pad === e.gamepad.index)) return;
  const slot = freeSlot(); if (slot < 0) return;
  const c = CHARACTERS[Math.floor(Math.random() * 4)];
  state.players[slot] = { pid: 'gp' + e.gamepad.index, kind: 'gamepad', pad: e.gamepad.index, name: 'Manette ' + (e.gamepad.index + 1), char: c.id, veh: 'kart', level: 1, ready: true, connected: true };
  toast('🎮 Manette connectée (J' + (slot + 1) + ')'); refreshPlayers();
});
function getInput(slot) {
  const p = state.players[slot]; if (!p) return {};
  if (p.kind === 'keyboard') return keyboardInput(p.kb);
  if (p.kind === 'gamepad') return gamepadInput(p.pad);
  return state.inputs[slot] || {};
}

// =====================================================================
// Car Race — course
// =====================================================================
$('#btnStart').onclick = () => { initAudio(); startFromLobby(); };

function startFromLobby() {
  if (state.game === 'sabre') return sabre.start();
  const humans = state.players.filter(p => p && p.connected);
  if (!humans.length) return;
  state.players.forEach(p => { if (p) p.waiting = false; });
  if (state.settings.mode === 'gp') {
    const start = TRACKS.findIndex(t => t.id === state.settings.track);
    const order = Array.from({ length: 4 }, (_, i) => TRACKS[(start + i) % TRACKS.length].id);
    state.gp = { tracks: order, idx: 0, points: {} };
    startRace(order[0]);
  } else { state.gp = null; startRace(state.settings.track); }
}

function buildRacers() {
  const racers = [];
  const used = new Set();
  state.players.forEach((p, i) => {
    if (!p || !p.connected) return;
    used.add(p.char);
    racers.push({ name: p.name, char: p.char, veh: effectiveVeh(p.veh), human: true, slot: i, pid: p.pid });
  });
  if (!state.settings.cpu) return racers;
  if (state.gp && state.gp.cpus) return racers.concat(state.gp.cpus.slice(0, TOTAL_RACERS - racers.length));
  const pool = CHARACTERS.filter(c => !used.has(c.id)).sort(() => Math.random() - 0.5);
  const vehs = VEHICLES.filter(v => state.settings.vehicles === 'mixte' || v.type === state.settings.vehicles);
  const cpus = [];
  while (racers.length + cpus.length < TOTAL_RACERS) {
    const c = pool.shift() || CHARACTERS[Math.floor(Math.random() * CHARACTERS.length)];
    cpus.push({ name: c.name, char: c.id, veh: vehs[Math.floor(Math.random() * vehs.length)].id, human: false, slot: -1, pid: 'cpu-' + c.id + cpus.length });
  }
  if (state.gp) state.gp.cpus = cpus;
  return racers.concat(cpus);
}

function startRace(trackId) {
  const def = getTrack(trackId);
  state.currentTrack = trackId;
  stopMusic();
  setScreen('race');
  state.race = new Race({ container: $('#race'), trackDef: def, racers: buildRacers(), difficulty: state.settings.difficulty, laps: 3, events: state.settings.events !== false, getInput, onEvent: onRaceEvent });
  setTimeout(() => { if (state.race) playMusic('race'); }, 3900);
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
const phoneOf = slot => { const p = state.players[slot]; return p && p.kind === 'phone' && p.connected ? p : null; };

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
  const gp = state.gp;
  if (gp) results.forEach(r => { gp.points[r.pid] = gp.points[r.pid] || { ...r, pts: 0 }; r.gain = GP_POINTS[r.place - 1] || 0; gp.points[r.pid].pts += r.gain; r.totalPts = gp.points[r.pid].pts; });
  const last = gp && gp.idx === gp.tracks.length - 1;
  const gpRank = last ? Object.values(gp.points).sort((a, b) => b.pts - a.pts) : null;
  results.filter(r => r.human).forEach(r => {
    const p = phoneOf(r.slot); if (!p) return;
    const payload = { t: 'result', place: r.place, total: results.length, time: r.time, finished: r.finished, coins: r.coins, driftBoosts: r.driftBoosts, hits: r.hits, distance: r.distance, jumps: r.jumps, track: state.currentTrack, char: r.char, veh: r.veh, bestLap: r.bestLap };
    if (gp) payload.gp = { idx: gp.idx, n: gp.tracks.length, pts: r.totalPts };
    if (last) { payload.gpFinal = true; payload.gpPlace = gpRank.findIndex(x => x.pid === r.pid) + 1; }
    host.send(p.conn, payload);
  });
  renderResults(results, last);
  setScreen('results');
  playMusic('lobby');
}

function renderResults(results, last) {
  const gp = state.gp, t = getTrack(state.currentTrack);
  $('#resTitle').textContent = `${t.emoji} ${t.name}`;
  $('#resSub').textContent = gp ? `Grand Prix · course ${gp.idx + 1}/${gp.tracks.length}` : 'Course simple';
  $('#resTable').innerHTML = results.map(r => {
    const c = getChar(r.char), v = getVehicle(r.veh);
    return `<div class="res-row ${r.human ? 'human' : ''}" style="${r.human ? '--slot:' + SLOT_COLORS[r.slot] : ''}">
      <span class="res-place p${Math.min(r.place, 4)}">${placeLabel(r.place)}</span><span class="res-emoji">${c.emoji}</span>
      <span class="res-name">${esc(r.name)}${r.human ? ` <i>J${r.slot + 1}</i>` : ''}</span><span class="res-veh">${v.emoji}</span>
      <span class="res-time">${r.finished ? formatTime(r.time) : '~' + formatTime(r.time)}</span>
      ${gp ? `<span class="res-pts">+${r.gain} <b>${r.totalPts} pts</b></span>` : ''}</div>`;
  }).join('');
  $('#btnNext').textContent = gp ? (last ? 'Voir le podium 🏆' : 'Course suivante ▶') : 'Rejouer ↻';
}

function nextAction() {
  initAudio();
  if (state.game === 'sabre') return sabre.next();
  if (state.screen === 'results') {
    if (state.gp) { if (state.gp.idx < state.gp.tracks.length - 1) { state.gp.idx++; startRace(state.gp.tracks[state.gp.idx]); } else showPodium(); }
    else startRace(state.settings.track);
  } else if (state.screen === 'podium') backToLobby();
  else if (state.screen === 'lobby') startFromLobby();
}
$('#btnNext').onclick = nextAction;
$('#btnLobby').onclick = backToLobby;
$('#btnPodiumDone').onclick = backToLobby;

function backToLobby() {
  if (state.race) { state.race.abort(); state.race = null; }
  clearInterval(state.statusTimer);
  state.gp = null;
  state.players.forEach((p, i) => { if (!p) return; if (!p.connected) state.players[i] = null; else if (p.kind === 'phone') p.ready = false; });
  $('#pause').classList.remove('on');
  setScreen('lobby'); refreshPlayers();
  playMusic('lobby');
}

function showPodium() {
  const rank = Object.values(state.gp.points).sort((a, b) => b.pts - a.pts);
  const stage = $('#podiumStage'); stage.innerHTML = '';
  [1, 0, 2].forEach(i => {
    const r = rank[i]; if (!r) return;
    const d = document.createElement('div'); d.className = 'step s' + (i + 1);
    if (r.human) d.style.setProperty('--slot', SLOT_COLORS[r.slot]);
    d.innerHTML = `<div class="step-emoji">${getChar(r.char).emoji}</div><div class="step-name">${esc(r.name)}</div><div class="step-pts">${r.pts} pts</div><div class="step-block">${i + 1}</div>`;
    stage.appendChild(d);
  });
  $('#podiumTable').innerHTML = rank.slice(3).map((r, i) => `<div class="res-row ${r.human ? 'human' : ''}" style="${r.human ? '--slot:' + SLOT_COLORS[r.slot] : ''}"><span class="res-place">${placeLabel(i + 4)}</span><span class="res-emoji">${getChar(r.char).emoji}</span><span class="res-name">${esc(r.name)}</span><span class="res-pts"><b>${r.pts} pts</b></span></div>`).join('');
  setScreen('podium');
  sfx.finish(); confetti();
}

let paused = false;
function setPause(v) {
  if (!state.race && state.screen !== 'duel') return;
  paused = v;
  if (state.race) state.race.paused = v;
  sabre.setPause(v);
  $('#pause').classList.toggle('on', v);
  host.broadcast({ t: 'paused', v });
}
$('#btnResume').onclick = () => setPause(false);
$('#btnQuit').onclick = () => { setPause(false); if (state.game === 'sabre') sabre.backToLobby(); else backToLobby(); };

// =====================================================================
// Divers
// =====================================================================
$('#btnFullscreen').onclick = () => {
  const d = document.documentElement;
  if (!document.fullscreenElement) (d.requestFullscreen || d.webkitRequestFullscreen || (() => {})).call(d);
  else document.exitFullscreen && document.exitFullscreen();
};
$('#btnSound').onclick = () => { initAudio(); setMuted(!muted); $('#btnSound').textContent = muted ? '🔇' : '🔊'; };
let musicStarted = false;
function startMusicOnce() { if (musicStarted) return; musicStarted = true; initAudio(); if (state.screen !== 'race') playMusic('lobby'); }
document.addEventListener('pointerdown', startMusicOnce, { once: true });
document.addEventListener('keydown', startMusicOnce, { once: true });

let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200); }

let wakeLock = null;
async function requestWakeLock() { try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); } } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') requestWakeLock(); });
requestWakeLock();

function confetti() {
  const c = $('#confetti'), g = c.getContext('2d');
  c.width = innerWidth; c.height = innerHeight;
  const parts = Array.from({ length: 180 }, () => ({ x: Math.random() * c.width, y: -Math.random() * c.height, vy: 2 + Math.random() * 4, vx: -1 + Math.random() * 2, r: Math.random() * 6.28, col: ['#ff3b5c', '#2f8bff', '#2fd16b', '#ffc21a', '#c48bff'][Math.floor(Math.random() * 5)] }));
  let n = 0;
  const step = () => {
    g.clearRect(0, 0, c.width, c.height);
    if (state.screen !== 'podium' || n++ > 900) return;
    for (const p of parts) { p.y += p.vy; p.x += p.vx; p.r += 0.1; if (p.y > c.height) p.y = -10; g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.col; g.fillRect(-5, -3, 10, 6); g.restore(); }
    requestAnimationFrame(step);
  };
  step();
}

// Manette de jeu : Start = valider
setInterval(() => {
  if (state.race) return;
  const gps = navigator.getGamepads ? navigator.getGamepads() : [];
  const down = [...gps].some(gp => gp && gp.buttons[9] && gp.buttons[9].pressed);
  if (down && !startWas) { if (state.screen === 'hub') openGame('carrace'); else nextAction(); }
  startWas = down;
}, 100);
let startWas = false;

const sabre = createSabre({ state, $, esc, toast, host, sfx, setScreen, phoneOf, broadcastScreen, goBack, stopMusic, playMusic, requestWakeLock });
renderPbar(); renderSlots();
document.body.dataset.screen = 'hub';
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
window.speedly = { get sabre() { return sabre; }, state, startFromLobby, nextAction, backToLobby, openGame, moveCursor, clickCursor, goBack, showCalTarget };
