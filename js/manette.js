// Speedly — le téléphone : compte joueur, télécommande (pointeur façon Wii) et manette de jeu.
// L'interface reste toujours en portrait ; quand un jeu se joue à l'horizontale,
// la manette est tournée automatiquement (verrouille la rotation de ton iPhone).
import { Client } from './net.js';
import { CHARACTERS, VEHICLES, TRACKS, ITEMS, SLOT_COLORS, getChar, getVehicle, getTrack, combinedStats, placeLabel, WEIGHT_CLASS } from './data.js';
import { loadProfile, saveProfile, newProfile, deleteProfile, isUnlocked, buyUnlock, applyRaceResult, applySabreResult, exportCode, importCode, xpForLevel, BADGES, formatTime } from './profile.js';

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
// Capteurs (orientation + accéléromètre)
// =====================================================================
const sensors = { ok: false, listening: false, gotOrient: false };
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
    if (!sensors.listening) {
      window.addEventListener('devicemotion', onMotion);
      window.addEventListener('deviceorientation', onOrient);
      sensors.listening = true;
    }
    sensors.ok = true;
    return true;
  } catch { return false; }
}

function onMotion(e) {
  const a = e.accelerationIncludingGravity;
  if (!a || a.x == null) return;
  sensors.grav = a;
  if (currentView === 'vPad') tiltFromGravity(a);
  if (currentView === 'vCalib') calWheelSample(a);
  if (currentView === 'vSword') swordMotion(e);
}

// Direction visée = bord haut du téléphone. Lacet (gauche/droite) = -alpha, tangage (haut/bas) = beta.
const aim = { yaw: 0, pitch: 0, ref: null, buf: [] };
function onOrient(e) {
  if (e.alpha == null || e.beta == null) return;
  sensors.gotOrient = true;
  if (aim.ref === null) aim.ref = -e.alpha;
  let dy = -e.alpha - aim.ref; while (dy > 180) dy -= 360; while (dy < -180) dy += 360;
  // léger lissage contre les tremblements
  if (!aim.init) { aim.yaw = dy; aim.pitch = e.beta; aim.init = true; }
  aim.yaw = aim.yaw * 0.6 + dy * 0.4;
  aim.pitch = aim.pitch * 0.6 + e.beta * 0.4;
  const now = performance.now();
  aim.buf.push([now, aim.yaw, aim.pitch]);
  while (aim.buf.length && now - aim.buf[0][0] > 200) aim.buf.shift();
  if (pointerActive() && profile.settings.gyroPointer) updatePointerFromAim();
}
function aimAverage() {
  if (!aim.buf.length) return { u: aim.yaw, v: aim.pitch };
  let u = 0, v = 0; for (const [, a, b] of aim.buf) { u += a; v += b; }
  return { u: u / aim.buf.length, v: v / aim.buf.length };
}

// =====================================================================
// Pointeur (télécommande façon Wii)
// =====================================================================
// Correspondance orientation -> écran : x = ax*lacet + bx*tangage + cx (idem y).
// Les gains viennent du calibrage (enregistré dans le profil) ; sinon valeurs par défaut.
const DEFAULT_GAINS = { ax: 1 / 34, bx: 0, ay: 0, by: -1 / 22 };
const ptr = { x: 0.5, y: 0.5, dirty: false, cx: 0.5, cy: 0.5, needCenter: true };
const gains = () => (profile && profile.settings.calib) || DEFAULT_GAINS;
function pointerActive() { return connected() && ['vRemote', 'vLobby', 'vResult'].includes(currentView); }
function updatePointerFromAim() {
  const g = gains();
  if (ptr.needCenter) { centerOn(aim.yaw, aim.pitch); ptr.needCenter = false; }
  const k = profile.settings.sensitivity;
  const x = 0.5 + ((g.ax * aim.yaw + g.bx * aim.pitch + ptr.cx) - 0.5) * k;
  const y = 0.5 + ((g.ay * aim.yaw + g.by * aim.pitch + ptr.cy) - 0.5) * k;
  ptr.x = clamp(x, 0, 1); ptr.y = clamp(y, 0, 1); ptr.dirty = true;
}
function centerOn(u, v) { const g = gains(); ptr.cx = 0.5 - (g.ax * u + g.bx * v); ptr.cy = 0.5 - (g.ay * u + g.by * v); }
function gyroOn() { return sensors.ok && sensors.gotOrient && profile.settings.gyroPointer; }
function movePointer(dx, dy) {
  if (gyroOn()) { ptr.cx += dx; ptr.cy += dy; updatePointerFromAim(); }
  else { ptr.x = clamp(ptr.x + dx, 0, 1); ptr.y = clamp(ptr.y + dy, 0, 1); ptr.dirty = true; }
}
function recenter() {
  if (gyroOn()) { centerOn(aim.yaw, aim.pitch); updatePointerFromAim(); }
  else { ptr.x = 0.5; ptr.y = 0.5; ptr.dirty = true; }
  vibrate(20);
}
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
    <button class="sensor-btn">📡 Activer la visée avec le téléphone</button>
    <button class="calib-btn">🎯 Calibrer la visée et le volant</button>`;
  const pad = el.querySelector('.touchpad');
  let pid = null, lx = 0, ly = 0, moved = 0, t0 = 0;
  pad.addEventListener('pointerdown', e => { pid = e.pointerId; lx = e.clientX; ly = e.clientY; moved = 0; t0 = performance.now(); pad.setPointerCapture(pid); pad.classList.add('down'); e.preventDefault(); });
  pad.addEventListener('pointermove', e => {
    if (e.pointerId !== pid) return;
    const dx = e.clientX - lx, dy = e.clientY - ly; lx = e.clientX; ly = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    movePointer(dx / pad.clientWidth * 1.6, dy / pad.clientHeight * 1.45);
  });
  const up = e => { if (e.pointerId !== pid) return; pid = null; pad.classList.remove('down'); if (moved < 10 && performance.now() - t0 < 350) clickA(); };
  pad.addEventListener('pointerup', up); pad.addEventListener('pointercancel', up);
  el.querySelector('.a').onclick = clickA;
  el.querySelector('.b').onclick = () => { connected() && client.send({ t: 'back' }); vibrate(15); };
  el.querySelector('.c').onclick = recenter;
  el.querySelector('.sensor-btn').onclick = async () => {
    const ok = await enableSensors();
    toast(ok ? '📡 Visée activée : pointe le centre de l\'écran et appuie sur 🎯' : 'Capteurs non autorisés — utilise le pavé');
    ptr.needCenter = true; updateSensorBtns();
  };
  el.querySelector('.calib-btn').onclick = startCalibration;
}
$$('.remote').forEach(buildRemote);
function updateSensorBtns() {
  const need = profile && profile.settings.gyroPointer && !sensors.ok;
  $$('.sensor-btn').forEach(b => b.style.display = need ? '' : 'none');
  $$('.calib-btn').forEach(b => { b.style.display = need ? 'none' : ''; b.classList.toggle('todo', !!profile && !profile.settings.calib); });
}

// =====================================================================
// Calibrage : 5 cibles à viser sur l'écran, puis le volant
// =====================================================================
const CAL_POINTS = [[0.5, 0.5], [0.12, 0.16], [0.88, 0.16], [0.88, 0.84], [0.12, 0.84]];
const cal = { step: 0, samples: [], wheel: null, phase: 'aim' };
async function startCalibration() {
  if (!connected()) return;
  if (!(await enableSensors())) { toast('Autorise les capteurs pour calibrer'); return; }
  cal.step = 0; cal.samples = []; cal.phase = 'aim'; cal.wheel = null;
  go('vCalib'); renderCal();
  client.send({ t: 'cal', step: 0, total: CAL_POINTS.length, x: CAL_POINTS[0][0], y: CAL_POINTS[0][1] });
}
function renderCal() {
  const box = $('#calBox');
  $('#vCalib').classList.toggle('wheel', cal.phase !== 'aim');
  layoutCal();
  if (cal.phase === 'aim') {
    const dots = CAL_POINTS.map((_, i) => `<i class="${i < cal.step ? 'done' : i === cal.step ? 'now' : ''}"></i>`).join('');
    box.innerHTML = `<div class="cal-step">Visée · cible ${cal.step + 1}/${CAL_POINTS.length}</div>
      <h2>Vise la cible <b style="color:var(--me)">n°${cal.step + 1}</b> sur l'écran</h2>
      <p class="muted">Pointe le haut du téléphone vers la cible, comme une télécommande, puis appuie sur A sans bouger.</p>
      <div class="cal-dots">${dots}</div>
      <button class="rb a cal-a" id="calA">A</button>
      <div class="cal-row"><button class="chip" id="calRedo">↺ Recommencer</button><button class="chip" id="calSkip">Passer au volant ›</button><button class="chip" id="calCancel">✕ Annuler</button></div>`;
    $('#calA').onclick = calAim;
    $('#calRedo').onclick = startCalibration;
    $('#calSkip').onclick = () => { client.send({ t: 'cal', step: -1 }); startWheel(); };
  } else if (cal.phase === 'wheel0') {
    box.innerHTML = `<div class="cal-step">Volant · 1/2</div><h2>Tiens le téléphone comme un volant, bien droit</h2>
      <p class="muted">À l'horizontale, comme pendant une course.</p><button class="big-btn" id="calW">OK, je le tiens droit</button><button class="chip" id="calCancel">✕ Annuler</button>`;
    $('#calW').onclick = () => { if (!cal.wheelNow) return toast('Bouge un peu le téléphone…'); cal.wheel = { a0: cal.wheelNow }; cal.phase = 'wheel1'; vibrate(30); renderCal(); };
  } else if (cal.phase === 'wheel1') {
    box.innerHTML = `<div class="cal-step">Volant · 2/2</div><h2>Tourne le volant vers la <b style="color:var(--me)">DROITE</b></h2>
      <p class="muted">Comme pour prendre un virage à droite, puis appuie.</p><button class="big-btn" id="calW">OK, je tourne à droite</button><button class="chip" id="calCancel">✕ Annuler</button>`;
    $('#calW').onclick = finishWheel;
  }
  const c = $('#calCancel'); if (c) c.onclick = () => { client.send({ t: 'cal', step: -1 }); followScreen(true); };
}
function calAim() {
  if (!sensors.gotOrient) { toast('Pas de données du gyroscope 😕'); return; }
  const { u, v } = aimAverage();
  cal.samples.push([u, v, ...CAL_POINTS[cal.step]]);
  vibrate(40);
  cal.step++;
  if (cal.step < CAL_POINTS.length) {
    client.send({ t: 'cal', step: cal.step, total: CAL_POINTS.length, x: CAL_POINTS[cal.step][0], y: CAL_POINTS[cal.step][1] });
    renderCal();
    return;
  }
  client.send({ t: 'cal', step: -1 });
  const fit = fitAim(cal.samples);
  if (!fit) { toast('Calibrage raté : vise bien chaque cible. On recommence !', 3500); setTimeout(startCalibration, 600); return; }
  profile.settings.calib = fit.gains; saveProfile(profile);
  ptr.cx = fit.cx; ptr.cy = fit.cy; ptr.needCenter = false;
  toast('🎯 Visée calibrée !');
  startWheel();
}
// Moindres carrés : [u v 1]·[a b c] = x  (corrige automatiquement les sens inversés)
function solve3(A, B) {
  const det = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(A); if (Math.abs(D) < 1e-9) return null;
  return [0, 1, 2].map(i => det(A.map((r, k) => r.map((x, j) => j === i ? B[k] : x))) / D);
}
function fitAim(S) {
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], Bx = [0, 0, 0], By = [0, 0, 0];
  for (const [u, v, x, y] of S) { const r = [u, v, 1]; for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) A[i][j] += r[i] * r[j]; Bx[i] += r[i] * x; By[i] += r[i] * y; } }
  const fx = solve3(A, Bx), fy = solve3(A, By);
  if (!fx || !fy) return null;
  // il faut avoir vraiment bougé : au moins ~6° pour traverser l'écran
  const spanX = Math.hypot(fx[0], fx[1]), spanY = Math.hypot(fy[0], fy[1]);
  if (spanX > 0.17 || spanY > 0.17 || spanX < 0.004 || spanY < 0.004) return null;
  return { gains: { ax: fx[0], bx: fx[1], ay: fy[0], by: fy[1] }, cx: fx[2], cy: fy[2] };
}

function startWheel() { cal.phase = 'wheel0'; cal.wheelNow = null; go('vCalib'); renderCal(); }
function calWheelSample(a) { if (Math.hypot(a.x, a.y) > 2.5) cal.wheelNow = Math.atan2(a.y, a.x) * DEG; }
function finishWheel() {
  let d = cal.wheelNow - cal.wheel.a0; while (d > 180) d -= 360; while (d < -180) d += 360;
  if (Math.abs(d) < 8) { toast('Tourne un peu plus franchement vers la droite'); return; }
  profile.settings.tiltSign = Math.sign(d);
  profile.settings.tiltRange = clamp(Math.abs(d) * 1.1, 18, 45);
  saveProfile(profile);
  vibrate([60, 40, 60]);
  toast('✅ Calibrage terminé !');
  followScreen(true);
}
function layoutCal() {
  const v = $('#vCalib');
  const rot = cal.phase !== 'aim' && innerHeight > innerWidth;
  v.classList.toggle('rot', rot);
  v.style.setProperty('--W', innerWidth + 'px'); v.style.setProperty('--H', innerHeight + 'px');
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
    ['🏁', s.races, 'courses'], ['🏆', s.wins, 'victoires'], ['🥇', s.podiums, 'podiums'], ['🏅', s.gpWins, 'GP gagnés'], ['🦘', s.jumps || 0, 'sauts'],
    ['🪙', s.coinsTotal, 'pièces ramassées'], ['🔥', s.driftBoosts, 'mini-turbos'], ['🎯', s.hits, 'adversaires touchés'],
    ['🛣️', (s.distance / 1000).toFixed(1) + ' km', 'parcourus'], ['⏱️', Math.round(s.timePlayed / 60000) + ' min', 'de jeu'],
    ['❤️', fav ? getChar(fav[0]).emoji : '–', 'perso préféré'], ['📈', s.races ? Math.round(s.wins / s.races * 100) + '%' : '–', 'de victoires'],
    ['⚔️', s.duelWins + '/' + s.duels, 'duels gagnés'], ['🛡️', s.swordBlocks, 'parades'], ['🗡️', s.soloBest, 'record Solo'],
  ];
  $('#profStats').innerHTML = cells.map(([e, v, l]) => `<div class="stat"><span>${e}</span><b>${v}</b><small>${l}</small></div>`).join('');
  $('#profBadges').innerHTML = BADGES.map(b => `<div class="badge ${p.badges.includes(b.id) ? 'on' : ''}"><span>${b.emoji}</span><b>${b.name}</b><small>${b.desc}</small></div>`).join('');
  $('#profTimes').innerHTML = TRACKS.map(t => `<div class="row"><span>${t.emoji} ${t.name}</span><b>${p.bestTimes[t.id] ? formatTime(p.bestTimes[t.id]) : '—'}</b></div>`).join('');
  $('#profHistory').innerHTML = p.history.length ? p.history.slice(0, 12).map(h => {
    const d0 = new Date(h.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    if (h.game === 'sabre') return `<div class="row"><span>⚔️ ${h.mode === 'solo' ? 'Défi Solo' : 'Duel ' + esc(h.opp || '')}</span><span class="muted">${d0}</span><b>${h.mode === 'solo' ? h.soloStage + ' 🗡️' : h.won ? '🏆' : '💦'}</b></div>`;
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
    case 'paused': $('#padPauseBox').classList.toggle('on', !!m.v); $('#swPauseBox').classList.toggle('on', !!m.v); break;
    case 'swst': updateSwordStatus(m); break;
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
  if (m.screen !== 'duel' && currentView === 'vSword') stopSword();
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
    case 'duel':
      if ((game.info.fighters || []).includes(game.slot)) return currentView === 'vSword' ? null : enterSword();
      setRemoteText('⚔️ Combat en cours', 'Tu es dans la file d\'attente : le gagnant reste, tu affronteras le prochain !'); return go('vRemote');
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
  $('#vLobby').dataset.game = L && L.game || '';
  const me = L && L.players[game.slot];
  const charId = me ? me.char : profile.char, vehId = me ? me.veh : profile.veh;
  const c = getChar(charId), v = getVehicle(vehId);
  const sab = L && L.game === 'sabre';
  $('#lobbyPreview').innerHTML = `<div class="pv-emoji" style="--c:${c.color}">${c.emoji}<span>${sab ? '⚔️' : v.emoji}</span></div><div><b>${c.name}</b><br><span class="muted">${sab ? 'Prêt pour le duel !' : v.name + ' · ' + WEIGHT_CLASS[c.cls].label}</span></div>`;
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
addEventListener('resize', () => { if (currentView === 'vPad') layoutPad(); if (currentView === 'vCalib') layoutCal(); });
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
  let s = (profile.settings.tiltSign || 1) * d / ((profile.settings.tiltRange || 32) / profile.settings.sensitivity);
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
// Sabres — manette (téléphone tenu debout comme une poignée)
// =====================================================================
const sw = { guard: 0, block: false, n: 0, lastSwing: 0, yAvg: 0, ySign: 0, loop: null, stroke: null, touchGuard: null };
function enterSword() {
  go('vSword');
  sw.block = false; sw.touchGuard = null;
  $('#swPauseBox').classList.remove('on');
  if (!sensors.ok) enableSensors().then(ok => { if (!ok) { profile.settings.swordMode = 'touch'; applySwordMode(); } });
  applySwordMode();
  clearInterval(sw.loop);
  sw.loop = setInterval(() => client && client.send({ t: 'gd', g: Math.round(sw.guard), b: sw.block ? 1 : 0 }), 50);
}
function stopSword() { clearInterval(sw.loop); sw.loop = null; }
function applySwordMode() {
  const mode = profile.settings.swordMode || 'gesture';
  $('#swMode').textContent = mode === 'gesture' ? '🎮 Gestes' : '👆 Glisser';
  $('#swInv').classList.toggle('on', !!profile.settings.swordInv);
  $('#swHint').innerHTML = mode === 'gesture'
    ? 'Donne un <b>coup</b> avec le téléphone<br><small>(tu peux aussi glisser le doigt ici)</small>'
    : '<b>Glisse</b> pour donner un coup<br><small>en parant : glisse pour orienter la lame</small>';
  drawBlade();
}
$('#swMode').onclick = async () => {
  const next = (profile.settings.swordMode || 'gesture') === 'gesture' ? 'touch' : 'gesture';
  if (next === 'gesture' && !(await enableSensors())) { toast('Capteurs non autorisés'); return; }
  profile.settings.swordMode = next; saveProfile(profile); applySwordMode();
};
$('#swInv').onclick = () => { profile.settings.swordInv = !profile.settings.swordInv; saveProfile(profile); applySwordMode(); toast(profile.settings.swordInv ? '⇄ Sens des diagonales inversé' : '⇄ Sens normal'); };
$('#swPause').onclick = () => client && client.send({ t: 'pause' });
$('#swResume').onclick = () => client && client.send({ t: 'resume' });
$('#swQuit').onclick = () => { if (confirm('Arrêter le combat pour tout le monde ?')) client && client.send({ t: 'quit' }); };
holdButton($('#swBlock'), () => { sw.block = true; vibrate(15); drawBlade(); }, () => { sw.block = false; sw.touchGuard = null; drawBlade(); });

const nLine = a => ((((a + 90) % 180) + 180) % 180) - 90;
function swordMotion(e) {
  const a = e.accelerationIncludingGravity; if (!a || a.x == null) return;
  // Téléphone debout = lame verticale. Le signe de l'accéléromètre (iOS/Android) est déduit tout seul.
  sw.yAvg = sw.yAvg * 0.95 + a.y * 0.05;
  if (!sw.ySign && Math.abs(sw.yAvg) > 5) sw.ySign = Math.sign(sw.yAvg);
  const sg = sw.ySign || 1, ux = a.x * sg, uy = a.y * sg;
  const inv = profile.settings.swordInv ? -1 : 1;
  if (Math.hypot(ux, uy) > 3 && (profile.settings.swordMode || 'gesture') === 'gesture') {
    let th = Math.atan2(ux, uy) * DEG;
    th = clamp(th, -100, 100);
    sw.guard = clamp(nLine(th * inv), -90, 90);
    drawBlade();
  }
  if ((profile.settings.swordMode || 'gesture') !== 'gesture' || sw.block) return;
  const r = e.rotationRate; if (!r) return;
  const rb = r.beta || 0, rg = r.gamma || 0, mag = Math.hypot(rb, rg);
  const now = performance.now();
  if (mag > 280 && now - sw.lastSwing > 420) {
    sw.lastSwing = now;
    swing(Math.atan2(rg, rb) * DEG * inv + sw.guard);
  }
}
function swing(line) {
  line = nLine(line);
  client && client.send({ t: 'sw', a: Math.round(line) });
  vibrate(20);
  const b = $('#swBlade'); b.classList.remove('slash'); void b.offsetWidth; b.classList.add('slash');
  b.style.setProperty('--line', (-line) + 'deg');
}
function drawBlade() {
  const b = $('#swBlade');
  b.style.transform = `rotate(${-(sw.touchGuard ?? sw.guard)}deg)`;
  b.classList.toggle('blocking', sw.block);
  $('#swBlock').classList.toggle('down', sw.block);
}
// Glisser : un trait = un coup ; en parant, le doigt oriente la lame
const swZone = $('#swZone');
swZone.addEventListener('pointerdown', e => { sw.stroke = { id: e.pointerId, x: e.clientX, y: e.clientY, done: false }; swZone.setPointerCapture(e.pointerId); e.preventDefault(); });
swZone.addEventListener('pointermove', e => {
  const st = sw.stroke; if (!st || st.id !== e.pointerId) return;
  if (sw.block) {
    const r = swZone.getBoundingClientRect();
    const g = nLine(Math.atan2(-(e.clientX - (r.left + r.width / 2)), -(e.clientY - (r.top + r.height / 2))) * DEG);
    sw.touchGuard = g; sw.guard = g; drawBlade(); return;
  }
  const dx = e.clientX - st.x, dy = e.clientY - st.y;
  if (!st.done && Math.hypot(dx, dy) > 45) { st.done = true; swing(Math.atan2(-dx, -dy) * DEG); }
});
const swEnd = e => { if (sw.stroke && sw.stroke.id === e.pointerId) sw.stroke = null; };
swZone.addEventListener('pointerup', swEnd); swZone.addEventListener('pointercancel', swEnd);

function updateSwordStatus(st) {
  const pips = (n, tot) => Array.from({ length: tot }, (_, k) => k < n ? '●' : '○').join('');
  $('#swInfo').innerHTML = `Manche ${st.round} · <b>Toi ${pips(st.me, st.toWin)}</b> <span class="muted">vs</span> ${st.oppEmoji} ${esc(st.oppName)} ${pips(st.opp, st.toWin)}${st.lives != null ? ' · ' + '❤️'.repeat(st.lives) : ''}`;
  const state = st.stun ? 'Sonné ! 💫' : st.recoil ? 'Déséquilibré !' : st.phase === 'intro' ? 'Prépare-toi…' : '';
  $('#swState').textContent = state;
  $('#swZone').classList.toggle('hurt', !!st.stun);
}

function onSabreResult(r) {
  game.lastResultAt = Date.now();
  const sum = applySabreResult(profile, r);
  client && client.send({ t: 'prof', level: profile.level });
  go('vResult');
  const win = r.won;
  $('#resPlace').innerHTML = r.mode === 'solo' ? `${win ? '👑' : '🗡️'}<br>${r.soloStage}<small> adversaire${r.soloStage > 1 ? 's' : ''} battu${r.soloStage > 1 ? 's' : ''}</small>` : `${win ? '🏆' : '💦'}<br>${win ? 'Victoire !' : 'Défaite'}`;
  $('#resInfo').innerHTML = r.mode === 'solo' ? `⚔️ Défi Solo · record : <b>${profile.stats.soloBest}</b>` : `⚔️ Duel contre ${esc(r.oppName || '')} · ${r.score} – ${r.oppScore}<br>🗡️ ${r.hits} touches · 🛡️ ${r.blocks} parades`;
  $('#resLevel').textContent = `Niveau ${profile.level}`;
  $('#resXp').textContent = `+${sum.xp} XP · 🪙 ${profile.coins}`;
  const need = xpForLevel(profile.level);
  $('#resBar').style.width = '0%';
  setTimeout(() => $('#resBar').style.width = Math.round(profile.xp / need * 100) + '%', 100);
  const news = [];
  if (sum.levelUp) news.push(`<div class="news lv">⬆️ Niveau ${sum.level} atteint !</div>`);
  sum.newUnlocks.forEach(u => news.push(`<div class="news">🔓 ${u.emoji} ${u.name} débloqué !</div>`));
  sum.newBadges.forEach(b => news.push(`<div class="news">${b.emoji} Badge « ${b.name} »</div>`));
  $('#resNews').innerHTML = news.join('');
  if (win || sum.levelUp) vibrate([100, 60, 100, 60, 250]);
}

// =====================================================================
// Résultat d'une course → progression du profil
// =====================================================================
function onResult(r) {
  stopInputLoop(); stopSword();
  if (r.game === 'sabre') return onSabreResult(r);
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
window.speedlyPad = { onMsg, go, game, ptr, get profile() { return profile; }, _fakeClient() { window.__sent = []; client = { send(m) { window.__sent.push(m); }, disconnect() {} }; } };
