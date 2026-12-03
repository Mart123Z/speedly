// Speedly — le téléphone : compte joueur, télécommande (pointeur façon Wii) et manette de jeu.
// L'interface reste toujours en portrait ; quand un jeu se joue à l'horizontale,
// la manette est tournée automatiquement (verrouille la rotation de ton iPhone).
import { Client } from './net.js';
import { CHARACTERS, VEHICLES, TRACKS, ITEMS, SLOT_COLORS, getChar, getVehicle, getTrack, combinedStats, placeLabel, WEIGHT_CLASS } from './data.js';
import { loadProfile, saveProfile, newProfile, deleteProfile, isUnlocked, buyUnlock, applyRaceResult, exportCode, importCode, xpForLevel, BADGES, formatTime } from './profile.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const DEG = 180 / Math.PI;

let profile = loadProfile();
let client = null;
const game = { slot: -1, color: '#fff', code: null, screen: null, info: null, ready: false, orientation: 'portrait', lastResultAt: 0 };

// =====================================================================
// Navigation
// =====================================================================
let currentView = null;
function go(id) {
  currentView = id;
  $$('.view').forEach(v => v.classList.toggle('active', v.id === id));
  document.body.dataset.view = id;
  window.scrollTo(0, 0);
  if (id === 'vHome') renderHome();
  if (id === 'vProfile') renderProfile();
  if (id === 'vGarage') renderGarage();
  if (id === 'vLobby') renderLobby();
  if (id === 'vPad') layoutPad();
  updateConnBars();
}
$$('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
$$('[data-back]').forEach(b => b.addEventListener('click', () => connected() ? followScreen(true) : go('vHome')));
$$('[data-leave]').forEach(b => b.addEventListener('click', () => { if (confirm('Quitter la partie ?')) leave(); }));
const connected = () => !!(client && game.slot >= 0);

function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), ms);
}
function vibrate(p) { if (profile && profile.settings.vibrate && navigator.vibrate) { try { navigator.vibrate(p); } catch {} } }

// =====================================================================
// Capteurs (gyroscope / accéléromètre)
// =====================================================================
const sensors = { ok: false, up: null, accSign: 0, zAvg: 0, lastT: 0, listening: false };
async function enableSensors() {
  // iOS : la permission doit être demandée pendant un appui de l'utilisateur
  if (sensors.ok) return true;
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      const r = await DeviceMotionEvent.requestPermission();
      if (r !== 'granted') return false;
      try { await DeviceOrientationEvent.requestPermission(); } catch {}
    }
    if (!('DeviceMotionEvent' in window)) return false;
    if (!sensors.listening) { window.addEventListener('devicemotion', onMotion); sensors.listening = true; }
    sensors.ok = true;
    return true;
  } catch { return false; }
}

function onMotion(e) {
  const a = e.accelerationIncludingGravity;
  const now = performance.now();
  const dt = sensors.lastT ? Math.min(0.1, (now - sensors.lastT) / 1000) : 0;
  sensors.lastT = now;
  if (!a || a.x == null) return;
  // Le signe de l'accéléromètre diffère entre iOS et Android : on le déduit
  // (quand on regarde son téléphone, l'écran est plutôt tourné vers le haut).
  sensors.zAvg = sensors.zAvg * 0.98 + a.z * 0.02;
  if (!sensors.accSign && Math.abs(sensors.zAvg) > 2.5) sensors.accSign = Math.sign(sensors.zAvg);
  const sg = sensors.accSign || 1;
  const ux = a.x * sg, uy = a.y * sg, uz = a.z * sg;
  const n = Math.hypot(ux, uy, uz) || 1;
  sensors.up = { x: ux / n, y: uy / n, z: uz / n };

  if (currentView === 'vPad') tiltFromGravity(a);
  else if (pointerActive() && profile.settings.gyroPointer && e.rotationRate && dt > 0) {
    const r = e.rotationRate; // deg/s : alpha = autour de z, beta = autour de x, gamma = autour de y
    const w = { x: r.beta || 0, y: r.gamma || 0, z: r.alpha || 0 };
    const u = sensors.up;
    const yaw = w.x * u.x + w.y * u.y + w.z * u.z;   // rotation autour de la verticale = gauche/droite
    const pitch = w.x;                                // basculer le haut du téléphone = haut/bas
    const k = profile.settings.sensitivity;
    if (Math.abs(yaw) > 1.5 || Math.abs(pitch) > 1.5) movePointer(-yaw * dt / 32 * k, -pitch * dt / 22 * k);
  }
}

// =====================================================================
// Pointeur (télécommande façon Wii)
// =====================================================================
const ptr = { x: 0.5, y: 0.5, dirty: false };
function pointerActive() { return connected() && ['vRemote', 'vLobby', 'vResult'].includes(currentView); }
function movePointer(dx, dy) { ptr.x = clamp(ptr.x + dx, 0, 1); ptr.y = clamp(ptr.y + dy, 0, 1); ptr.dirty = true; }
function recenter() { ptr.x = 0.5; ptr.y = 0.5; ptr.dirty = true; vibrate(20); }
setInterval(() => { if (ptr.dirty && pointerActive()) { client.send({ t: 'ptr', x: +ptr.x.toFixed(4), y: +ptr.y.toFixed(4) }); ptr.dirty = false; } }, 33);
function clickA() { if (!connected()) return; client.send({ t: 'ptr', x: ptr.x, y: ptr.y }); client.send({ t: 'click' }); vibrate(25); }

function buildRemote(el) {
  const compact = el.dataset.remote === 'compact';
  el.classList.toggle('compact', compact);
  el.innerHTML = `
    <div class="touchpad"><span>${compact ? 'Pavé : glisse = pointeur · tape = clic' : 'Glisse ici pour déplacer le pointeur<br>tape pour cliquer'}</span></div>
    <div class="rbtns">
      <button class="rb a">A</button>
      <button class="rb b">B<small>retour</small></button>
      <button class="rb c">🎯<small>centrer</small></button>
    </div>
    <button class="sensor-btn">📡 Activer la visée avec le téléphone</button>`;
  const pad = el.querySelector('.touchpad');
  let pid = null, lx = 0, ly = 0, moved = 0, t0 = 0;
  pad.addEventListener('pointerdown', e => { pid = e.pointerId; lx = e.clientX; ly = e.clientY; moved = 0; t0 = performance.now(); pad.setPointerCapture(pid); pad.classList.add('down'); e.preventDefault(); });
  pad.addEventListener('pointermove', e => {
    if (e.pointerId !== pid) return;
    const dx = e.clientX - lx, dy = e.clientY - ly; lx = e.clientX; ly = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    const k = 1.6 * profile.settings.sensitivity;
    movePointer(dx / pad.clientWidth * k, dy / pad.clientHeight * k * 0.9);
  });
  const up = e => { if (e.pointerId !== pid) return; pid = null; pad.classList.remove('down'); if (moved < 10 && performance.now() - t0 < 350) clickA(); };
  pad.addEventListener('pointerup', up); pad.addEventListener('pointercancel', up);
  el.querySelector('.a').onclick = clickA;
  el.querySelector('.b').onclick = () => { connected() && client.send({ t: 'back' }); vibrate(15); };
  el.querySelector('.c').onclick = recenter;
  el.querySelector('.sensor-btn').onclick = async () => {
    const ok = await enableSensors();
    toast(ok ? '📡 Visée activée : pointe l\'écran !' : 'Capteurs non autorisés — utilise le pavé');
    updateSensorBtns(); recenter();
  };
}
$$('.remote').forEach(buildRemote);
function updateSensorBtns() {
  const need = profile && profile.settings.gyroPointer && !sensors.ok;
  $$('.sensor-btn').forEach(b => b.style.display = need ? '' : 'none');
}

// =====================================================================
// Création de compte / accueil / profil / garage
// =====================================================================
let setupChar = 'zip';
function renderSetup() {
  const el = $('#setupChars'); el.innerHTML = '';
  CHARACTERS.filter(c => !c.unlock).forEach(c => {
    const b = document.createElement('button');
    b.className = 'pick' + (c.id === setupChar ? ' on' : '');
    b.innerHTML = `<span class="e">${c.emoji}</span><span>${c.name}</span>`;
    b.onclick = () => { setupChar = c.id; renderSetup(); };
    el.appendChild(b);
  });
}
$('#setupGo').onclick = () => {
  const name = $('#setupName').value.trim();
  if (name.length < 2) { toast('Choisis un pseudo (2 lettres minimum)'); $('#setupName').focus(); return; }
  profile = newProfile(name, setupChar);
  saveProfile(profile);
  enableSensors();
  afterProfileReady();
};
$('#setupImport').onclick = doImport;
function doImport() {
  const code = prompt('Colle ton code de sauvegarde Speedly :');
  if (!code) return;
  try { profile = importCode(code); toast('Compte importé ✅'); afterProfileReady(); } catch { toast('Code invalide ❌'); }
}

function headHtml(p) {
  const c = getChar(p.char), need = xpForLevel(p.level);
  return `<div class="ph-emoji">${c.emoji}</div>
    <div class="ph-info"><div class="ph-name">${esc(p.name)}</div>
      <div class="ph-level">Niveau ${p.level} · <span class="coins">🪙 ${p.coins}</span></div>
      <div class="xpbar"><div style="width:${Math.round(p.xp / need * 100)}%"></div></div>
      <div class="ph-xp">${p.xp} / ${need} XP</div></div>`;
}
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; if (currentView === 'vHome') renderHome(); });
function renderHome() {
  $('#homeHead').innerHTML = headHtml(profile);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const hint = $('#installHint');
  if (standalone) { hint.style.display = 'none'; return; }
  hint.style.display = '';
  hint.innerHTML = ios
    ? `<b>📲 Installe Speedly</b><br>Dans Safari, touche <b>Partager</b> <span class="ios-share">⬆︎</span> puis <b>« Sur l'écran d'accueil »</b>. Speedly s'ouvrira comme une vraie appli.`
    : `<b>📲 Installe Speedly</b><br>Menu du navigateur ⋮ → <b>« Ajouter à l'écran d'accueil »</b> / « Installer l'application ».`;
  if (deferredInstall) { const b = document.createElement('button'); b.className = 'chip'; b.textContent = 'Installer maintenant'; b.onclick = () => deferredInstall.prompt(); hint.appendChild(b); }
}
$('#joinCode').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
$('#joinBtn').onclick = () => {
  const code = $('#joinCode').value.trim().toUpperCase();
  if (code.length !== 4) { toast('Le code fait 4 caractères'); return; }
  enableSensors(); // appui utilisateur = moment idéal pour la permission iOS
  join(code);
};

function renderProfile() {
  const p = profile, s = p.stats;
  $('#profHead').innerHTML = headHtml(p);
  const fav = Object.entries(p.charUse).sort((a, b) => b[1] - a[1])[0];
  const cells = [
    ['🏁', s.races, 'courses'], ['🏆', s.wins, 'victoires'], ['🥇', s.podiums, 'podiums'], ['🏅', s.gpWins, 'GP gagnés'],
    ['🪙', s.coinsTotal, 'pièces ramassées'], ['🔥', s.driftBoosts, 'mini-turbos'], ['🎯', s.hits, 'adversaires touchés'],
    ['🛣️', (s.distance / 1000).toFixed(1) + ' km', 'parcourus'], ['⏱️', Math.round(s.timePlayed / 60000) + ' min', 'de jeu'],
    ['❤️', fav ? getChar(fav[0]).emoji : '–', 'perso préféré'], ['📈', s.races ? Math.round(s.wins / s.races * 100) + '%' : '–', 'de victoires'],
  ];
  $('#profStats').innerHTML = cells.map(([e, v, l]) => `<div class="stat"><span>${e}</span><b>${v}</b><small>${l}</small></div>`).join('');
  $('#profBadges').innerHTML = BADGES.map(b => `<div class="badge ${p.badges.includes(b.id) ? 'on' : ''}"><span>${b.emoji}</span><b>${b.name}</b><small>${b.desc}</small></div>`).join('');
  $('#profTimes').innerHTML = TRACKS.map(t => `<div class="row"><span>${t.emoji} ${t.name}</span><b>${p.bestTimes[t.id] ? formatTime(p.bestTimes[t.id]) : '—'}</b></div>`).join('');
  $('#profHistory').innerHTML = p.history.length ? p.history.slice(0, 12).map(h => {
    const t = getTrack(h.track), d = new Date(h.at);
    return `<div class="row"><span>🏎️ ${getChar(h.char).emoji} ${t.name}</span><span class="muted">${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</span><b>${placeLabel(h.place)}/${h.total}</b></div>`;
  }).join('') : '<p class="muted">Aucune partie pour l\'instant.</p>';
  $$('[data-set]').forEach(seg => seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', String(p.settings[seg.dataset.set]) === b.dataset.v)));
  $('#sens').value = p.settings.sensitivity;
}
$$('[data-set]').forEach(seg => seg.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  let v = b.dataset.v; if (v === 'true') v = true; if (v === 'false') v = false;
  if ((seg.dataset.set === 'steer' && v === 'tilt') || (seg.dataset.set === 'gyroPointer' && v)) {
    if (!(await enableSensors())) toast('Capteurs non autorisés sur ce téléphone');
  }
  profile.settings[seg.dataset.set] = v; saveProfile(profile); renderProfile(); updateSensorBtns();
}));
$('#sens').oninput = e => { profile.settings.sensitivity = +e.target.value; saveProfile(profile); };
$('#btnExport').onclick = async () => {
  const code = exportCode(profile);
  try { await navigator.clipboard.writeText(code); toast('Code copié 📋 Garde-le précieusement !'); } catch { prompt('Copie ce code :', code); }
};
$('#btnImport').onclick = () => { if (confirm('Importer un autre compte remplacera celui-ci sur ce téléphone. Continuer ?')) doImport(); };
$('#btnRename').onclick = () => {
  const n = prompt('Nouveau pseudo :', profile.name);
  if (n && n.trim().length >= 2) { profile.name = n.trim().slice(0, 14); saveProfile(profile); renderProfile(); if (connected()) sendHello(); }
};
$('#btnDelete').onclick = () => {
  if (confirm('Supprimer définitivement ton compte et ta progression ?')) { deleteProfile(); profile = null; leave(true); renderSetup(); go('vSetup'); }
};

function renderGarage() {
  $('#garageCoins').textContent = '🪙 ' + profile.coins;
  const mk = (kind, list, el) => {
    el.innerHTML = '';
    list.forEach(it => {
      const lock = isUnlocked(profile, kind, it) ? null : it.unlock;
      const b = document.createElement('div');
      b.className = 'pick' + (lock ? ' locked' : '') + ((kind === 'char' ? profile.char : profile.veh) === it.id ? ' on' : '');
      const sub = kind === 'char' ? WEIGHT_CLASS[it.cls].label : (it.type === 'moto' ? '2 roues' : '4 roues');
      b.innerHTML = `<span class="e">${it.emoji}</span><span>${it.name}</span><small>${sub}</small>` +
        (lock ? `<div class="lock">🔒 Niv. ${lock.level}<button class="buy" ${profile.coins < lock.price ? 'disabled' : ''}>🪙 ${lock.price}</button></div>` : '');
      if (lock) b.querySelector('.buy').onclick = ev => {
        ev.stopPropagation();
        if (confirm(`Débloquer ${it.name} pour ${lock.price} pièces ?`) && buyUnlock(profile, kind, it)) { toast(`${it.emoji} ${it.name} débloqué !`); renderGarage(); }
      };
      else b.onclick = () => { if (kind === 'char') profile.char = it.id; else profile.veh = it.id; saveProfile(profile); renderGarage(); sendSel(); };
      el.appendChild(b);
    });
  };
  mk('char', CHARACTERS, $('#garageChars'));
  mk('veh', VEHICLES, $('#garageVehs'));
}

// =====================================================================
// Connexion à l'écran
// =====================================================================
function join(code) {
  game.code = code;
  $('#connOverlay').classList.add('on');
  $('#connText').textContent = `Connexion à la partie ${code}…`;
  if (client) client.disconnect();
  client = new Client({
    onOpen: () => sendHello(),
    onData: onMsg,
    onStatus: s => {
      const txt = { connecting: `Connexion à ${code}…`, notfound: `Partie ${code} introuvable… nouvelle tentative`, offline: 'Pas de connexion Internet… nouvelle tentative', lost: 'Connexion perdue… reconnexion' }[s];
      if (s === 'connected') { $('#connOverlay').classList.remove('on'); return; }
      if (txt) { $('#connText').textContent = txt; $('#connOverlay').classList.add('on'); }
    },
  });
  client.connect(code);
  try { localStorage.setItem('speedly.lastCode', code); } catch {}
}
$('#connCancel').onclick = () => leave();
function leave(silent) {
  if (client) client.disconnect();
  client = null; game.slot = -1; game.screen = null;
  $('#connOverlay').classList.remove('on');
  stopInputLoop();
  history.replaceState(null, '', location.pathname);
  if (!silent && profile) go('vHome');
}
function sendHello() { client.send({ t: 'hello', pid: profile.id, name: profile.name, char: profile.char, veh: profile.veh, level: profile.level }); }
function sendSel() { if (connected()) client.send({ t: 'sel', char: profile.char, veh: profile.veh }); }

function updateConnBars() {
  $$('.conn-bar').forEach(b => {
    b.querySelector('.dot').style.background = game.color;
    b.querySelector('.conn-txt').innerHTML = `Partie <b>${game.code || ''}</b> · <b style="color:${game.color}">J${game.slot + 1}</b> ${esc(profile ? profile.name : '')}`;
  });
  document.documentElement.style.setProperty('--me', game.color);
}

function onMsg(m) {
  switch (m.t) {
    case 'welcome':
      game.slot = m.slot; game.color = m.color; game.ready = false;
      updateConnBars(); requestWakeLock(); vibrate(40); updateSensorBtns();
      break;
    case 'full': toast('Partie complète (4 joueurs max) 😕', 4000); leave(); break;
    case 'screen': onScreen(m); break;
    case 'count': padMsg(m.v === 0 ? 'GO !' : String(m.v), 700); vibrate(m.v === 0 ? 120 : 30); if (m.v === 3) recenterTilt(); break;
    case 'st': updatePadStatus(m); break;
    case 'buzz': vibrate(m.p); break;
    case 'paused': $('#padPauseBox').classList.toggle('on', !!m.v); break;
    case 'result': onResult(m); break;
  }
}

function onScreen(m) {
  const prev = game.screen;
  game.info = m; game.screen = m.screen; game.orientation = m.orientation;
  const me = m.players[game.slot];
  if (me) game.ready = me.ready;
  if (m.screen === 'race' && prev !== 'race') { enterPad(); return; }
  if (m.screen !== 'race' && currentView === 'vPad') stopInputLoop();
  followScreen(false);
}

// Affiche la vue qui correspond à l'écran (sans interrompre le profil/garage)
function followScreen(force) {
  if (!connected()) return go('vHome');
  if (!force && ['vProfile', 'vGarage'].includes(currentView) && game.screen !== 'race') return;
  switch (game.screen) {
    case 'hub': setRemoteText('Choisis un jeu sur l\'écran', 'Vise l\'écran avec ton téléphone, puis appuie sur A.'); return go('vRemote');
    case 'lobby': return go('vLobby');
    case 'race': return currentView === 'vPad' ? null : enterPad();
    case 'results': return go(Date.now() - game.lastResultAt < 120000 ? 'vResult' : 'vRemote');
    case 'podium': setRemoteText('🏆 Podium !', 'Regarde l\'écran — appuie sur A pour continuer.'); return go('vRemote');
    case 'wait': return go('vWait');
    default: return go('vRemote');
  }
}
function setRemoteText(t, s) { $('#remoteTitle').textContent = t; $('#remoteSub').textContent = s; }

// =====================================================================
// Car Race — salon (choix du pilote)
// =====================================================================
function renderLobby() {
  const L = game.info;
  const me = L && L.players[game.slot];
  const charId = me ? me.char : profile.char, vehId = me ? me.veh : profile.veh;
  const c = getChar(charId), v = getVehicle(vehId);
  $('#lobbyPreview').innerHTML = `<div class="pv-emoji" style="--c:${c.color}">${c.emoji}<span>${v.emoji}</span></div><div><b>${c.name}</b><br><span class="muted">${v.name} · ${WEIGHT_CLASS[c.cls].label}</span></div>`;
  const restrict = L && L.settings ? L.settings.vehicles : 'mixte';
  const mk = (el, list, kind, cur) => {
    el.innerHTML = '';
    list.forEach(it => {
      const lock = !isUnlocked(profile, kind, it);
      const forbidden = kind === 'veh' && restrict !== 'mixte' && it.type !== restrict;
      const b = document.createElement('button');
      b.className = 'pick small' + (it.id === cur ? ' on' : '') + (lock || forbidden ? ' locked' : '');
      b.innerHTML = `<span class="e">${it.emoji}</span><span>${it.name.split(' ')[0]}</span>${lock ? `<small>🔒 niv.${it.unlock.level}</small>` : forbidden ? '<small>interdit</small>' : ''}`;
      b.onclick = () => {
        if (lock) { toast(`🔒 Débloqué au niveau ${it.unlock.level} (ou au Garage)`); return; }
        if (forbidden) { toast(restrict === 'kart' ? 'Course réservée aux 4 roues' : 'Course réservée aux 2 roues'); return; }
        if (kind === 'char') profile.char = it.id; else profile.veh = it.id;
        saveProfile(profile); sendSel(); vibrate(15);
      };
      el.appendChild(b);
    });
  };
  mk($('#lobbyChars'), CHARACTERS, 'char', charId);
  mk($('#lobbyVehs'), VEHICLES, 'veh', vehId);
  const st = combinedStats(charId, vehId);
  const labels = { speed: 'Vitesse', accel: 'Accélération', handling: 'Maniabilité', weight: 'Poids', offroad: 'Tout-terrain' };
  $('#lobbyStats').innerHTML = Object.keys(labels).map(k => `<div class="sb"><span>${labels[k]}</span><div><i style="width:${st[k] / 5.5 * 100}%"></i></div></div>`).join('');
  const players = L ? L.players.filter(Boolean) : [];
  $('#lobbyPlayers').innerHTML = players.map(p => `<div class="mp" style="--slot:${SLOT_COLORS[p.slot]}"><span>${getChar(p.char).emoji}</span>${esc(p.name)} ${p.ready ? '✅' : ''}</div>`).join('');
  $('#readyBtn').textContent = game.ready ? '✅ Prêt ! (annuler)' : 'Je suis prêt !';
  $('#readyBtn').classList.toggle('ok', game.ready);
}
$('#readyBtn').onclick = () => { game.ready = !game.ready; client && client.send({ t: 'ready', v: game.ready }); renderLobby(); vibrate(20); };

// =====================================================================
// Car Race — manette de course
// =====================================================================
const input = { s: 0, g: 0, b: 0, d: 0, dl: 0, i: 0 };
let steerTouch = 0, btnSteer = 0, tiltSteer = 0, tiltNeutral = null;
let loopT = null;

function enterPad() {
  go('vPad');
  Object.assign(input, { g: 0, b: 0, d: 0, dl: 0, i: 0 });
  $('#padPauseBox').classList.remove('on');
  if (profile.settings.steer === 'tilt' && !sensors.ok) {
    enableSensors().then(ok => { if (!ok) { profile.settings.steer = 'touch'; saveProfile(profile); applyPadMode(); toast('Inclinaison indisponible → mode glisser'); } });
  }
  applyPadMode();
  tiltNeutral = null;
  updatePadStatus({ place: '-', lap: 1, laps: 3, item: null, coins: 0 });
  startInputLoop();
}
function startInputLoop() { stopInputLoop(); loopT = setInterval(sendInput, 33); }
function stopInputLoop() { clearInterval(loopT); loopT = null; }
function sendInput() {
  const mode = profile.settings.steer;
  const s = clamp(mode === 'tilt' ? tiltSteer : mode === 'buttons' ? btnSteer : steerTouch, -1, 1);
  const gas = profile.settings.autoGas ? !input.b : input.g;
  client && client.send({ t: 'in', s: Math.round(s * 100) / 100, g: gas ? 1 : 0, b: input.b, d: input.d || input.dl ? 1 : 0, i: input.i });
}

// Rotation automatique : si l'écran du téléphone est en portrait (rotation verrouillée),
// on tourne la manette de 90° pour qu'elle se tienne à l'horizontale.
function layoutPad() {
  const W = innerWidth, H = innerHeight;
  const rot = game.orientation === 'landscape' && H > W;
  const pad = $('#vPad');
  pad.classList.toggle('rot', rot);
  pad.style.setProperty('--W', W + 'px'); pad.style.setProperty('--H', H + 'px');
}
addEventListener('resize', () => { if (currentView === 'vPad') layoutPad(); });
const isRot = () => $('#vPad').classList.contains('rot');

const STEER_MODES = ['tilt', 'touch', 'buttons'];
const STEER_LABEL = { tilt: '📱 Inclinaison', touch: '👆 Glisser', buttons: '◀ ▶ Boutons' };
function applyPadMode() {
  const mode = profile.settings.steer;
  $('#vPad').dataset.steer = mode;
  $('#vPad').dataset.autogas = profile.settings.autoGas ? '1' : '0';
  $('#padSteerMode').textContent = STEER_LABEL[mode];
  $('#padRecenter').style.display = mode === 'tilt' ? '' : 'none';
  $('#steerLabel').textContent = mode === 'tilt' ? 'Tourne le téléphone comme un volant' : mode === 'buttons' ? '' : 'Glisse pour tourner';
}
$('#padSteerMode').onclick = async () => {
  const next = STEER_MODES[(STEER_MODES.indexOf(profile.settings.steer) + 1) % STEER_MODES.length];
  if (next === 'tilt' && !(await enableSensors())) { profile.settings.steer = 'touch'; toast('Inclinaison non autorisée'); }
  else profile.settings.steer = next;
  saveProfile(profile); applyPadMode(); recenterTilt();
};
$('#padRecenter').onclick = () => { recenterTilt(); toast('🎯 Volant recentré'); };
function recenterTilt() { tiltNeutral = null; }

// Inclinaison : angle de la gravité dans le plan de l'écran, relatif à la position de départ.
// Fonctionne quel que soit le côté où l'on tient le téléphone, sur iOS comme sur Android.
function tiltFromGravity(a) {
  if (Math.hypot(a.x, a.y) < 2.5) return; // téléphone trop à plat : on garde la dernière valeur
  const ang = Math.atan2(a.y, a.x) * DEG;
  if (tiltNeutral === null) tiltNeutral = ang;
  let d = ang - tiltNeutral; while (d > 180) d -= 360; while (d < -180) d += 360;
  let s = d / (32 / profile.settings.sensitivity);
  if (Math.abs(s) < 0.05) s = 0;
  tiltSteer = clamp(s, -1, 1);
  const ind = $('#tiltInd div'); if (ind) ind.style.transform = `translateX(${tiltSteer * 100}%)`;
}

// Glisser (zone de gauche) — tient compte de la rotation de la manette
const zone = $('#steerZone'), knob = $('#steerKnob');
let steerPid = null, steerX0 = 0;
const contentX = e => isRot() ? e.clientY : e.clientX;
zone.addEventListener('pointerdown', e => {
  if (profile.settings.steer !== 'touch' || steerPid !== null) return;
  steerPid = e.pointerId; steerX0 = contentX(e); zone.setPointerCapture(e.pointerId); e.preventDefault();
});
zone.addEventListener('pointermove', e => {
  if (e.pointerId !== steerPid) return;
  const range = zone.offsetWidth * 0.22 / profile.settings.sensitivity;
  steerTouch = clamp((contentX(e) - steerX0) / range, -1, 1);
  knob.style.transform = `translateX(${steerTouch * 100}%)`;
});
const endSteer = e => { if (e.pointerId !== steerPid) return; steerPid = null; steerTouch = 0; knob.style.transform = ''; };
zone.addEventListener('pointerup', endSteer); zone.addEventListener('pointercancel', endSteer);

function holdButton(el, on, off) {
  const pids = new Set();
  el.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); pids.add(e.pointerId); try { el.setPointerCapture(e.pointerId); } catch {} el.classList.add('down'); on(); });
  const up = e => { if (!pids.delete(e.pointerId)) return; if (!pids.size) { el.classList.remove('down'); off(); } };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', up);
  el.addEventListener('contextmenu', e => e.preventDefault());
}
holdButton($('#btnGas'), () => { input.g = 1; sendInput(); }, () => { input.g = 0; sendInput(); });
holdButton($('#btnBrake'), () => { input.b = 1; sendInput(); }, () => { input.b = 0; sendInput(); });
holdButton($('#btnDrift'), () => { input.d = 1; sendInput(); vibrate(15); }, () => { input.d = 0; sendInput(); });
holdButton($('#btnDriftL'), () => { input.dl = 1; sendInput(); vibrate(15); }, () => { input.dl = 0; sendInput(); });
holdButton($('#btnItem'), () => { input.i++; sendInput(); vibrate(25); }, () => {});
holdButton($('#btnL'), () => { btnSteer = -1; }, () => { btnSteer = 0; });
holdButton($('#btnR'), () => { btnSteer = 1; }, () => { btnSteer = 0; });
$('#padPause').onclick = () => client && client.send({ t: 'pause' });
$('#padResume').onclick = () => client && client.send({ t: 'resume' });
$('#padQuit').onclick = () => { if (confirm('Quitter la course pour tout le monde ?')) client && client.send({ t: 'quit' }); };

function updatePadStatus(st) {
  $('#padPlace').textContent = typeof st.place === 'number' ? placeLabel(st.place) : '–';
  $('#padPlace').className = 'pad-place p' + Math.min(4, st.place || 4);
  $('#padLap').textContent = st.finished ? '🏁 Arrivé !' : `Tour ${st.lap}/${st.laps}`;
  $('#padCoins').textContent = '🪙 ' + (st.coins || 0);
  $('#itemEmoji').textContent = st.item === '?' ? '❔' : st.item ? ITEMS[st.item].emoji + (st.itemCount > 1 ? '×' + st.itemCount : '') : '';
  $('#btnItem').classList.toggle('has', !!st.item && st.item !== '?');
  const lvl = st.drift > 0 ? String(st.drift) : st.drift === 0 ? '0' : '';
  $('#btnDrift').dataset.lvl = lvl; $('#btnDriftL').dataset.lvl = lvl;
}
function padMsg(text, ms) {
  const m = $('#padMsg'); m.textContent = text; m.classList.toggle('on', !!text);
  clearTimeout(padMsg.t); if (text) padMsg.t = setTimeout(() => m.classList.remove('on'), ms);
}

// =====================================================================
// Résultat d'une course → progression du profil
// =====================================================================
function onResult(r) {
  stopInputLoop();
  game.lastResultAt = Date.now();
  const sum = applyRaceResult(profile, r);
  client && client.send({ t: 'prof', level: profile.level });
  go('vResult');
  const medal = r.place === 1 ? '🥇' : r.place === 2 ? '🥈' : r.place === 3 ? '🥉' : '🏁';
  $('#resPlace').innerHTML = `${medal}<br>${placeLabel(r.place)}<small>/${r.total}</small>`;
  const t = getTrack(r.track);
  $('#resInfo').innerHTML = `${t.emoji} ${t.name} · ${r.finished ? formatTime(r.time) : 'non terminé'}${r.gp ? `<br>Grand Prix : <b>${r.gp.pts} pts</b> (course ${r.gp.idx + 1}/${r.gp.n})` : ''}${r.gpFinal ? `<br>🏆 Classement final du Grand Prix : <b>${placeLabel(r.gpPlace)}</b>` : ''}`;
  $('#resLevel').textContent = `Niveau ${profile.level}`;
  $('#resXp').textContent = `+${sum.xp} XP · 🪙 ${profile.coins}`;
  const need = xpForLevel(profile.level);
  $('#resBar').style.width = '0%';
  setTimeout(() => $('#resBar').style.width = Math.round(profile.xp / need * 100) + '%', 100);
  const news = [];
  if (sum.levelUp) news.push(`<div class="news lv">⬆️ Niveau ${sum.level} atteint !</div>`);
  if (sum.newRecord) news.push(`<div class="news">⏱️ Nouveau record sur ${t.name} !</div>`);
  sum.newUnlocks.forEach(u => news.push(`<div class="news">🔓 ${u.emoji} ${u.name} débloqué !</div>`));
  sum.newBadges.forEach(b => news.push(`<div class="news">${b.emoji} Badge « ${b.name} »</div>`));
  $('#resNews').innerHTML = news.join('');
  if (sum.levelUp || r.place === 1) vibrate([100, 60, 100, 60, 250]);
}

// =====================================================================
// Divers
// =====================================================================
let wakeLock = null;
async function requestWakeLock() { try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); } } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && client) requestWakeLock(); });
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('dblclick', e => e.preventDefault());
// Sur Android on peut verrouiller l'orientation en portrait (sur iPhone : verrou de rotation du Centre de contrôle)
try { screen.orientation && screen.orientation.lock && screen.orientation.lock('portrait').catch(() => {}); } catch {}

function afterProfileReady() {
  const code = (new URLSearchParams(location.search).get('code') || '').toUpperCase();
  go('vHome');
  updateSensorBtns();
  if (code.length === 4) { $('#joinCode').value = code; join(code); }
  else { const last = localStorage.getItem('speedly.lastCode'); if (last) $('#joinCode').value = last; }
}
// Sur Android les capteurs n'ont pas besoin de permission : on les active tout de suite
if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission !== 'function') enableSensors();

if (profile) afterProfileReady(); else { renderSetup(); go('vSetup'); }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// Accès debug (tests)
window.speedlyPad = { onMsg, go, game, ptr, get profile() { return profile; }, _fakeClient() { client = { send() {}, disconnect() {} }; } };
