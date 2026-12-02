// Speedly — le téléphone devient la manette + compte joueur.
import { Client } from './net.js';
import { CHARACTERS, VEHICLES, TRACKS, ITEMS, SLOT_COLORS, getChar, getVehicle, getTrack, combinedStats, placeLabel, WEIGHT_CLASS } from './data.js';
import { loadProfile, saveProfile, newProfile, deleteProfile, isUnlocked, buyUnlock, applyRaceResult, exportCode, importCode, xpForLevel, BADGES, formatTime } from './profile.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let profile = loadProfile();
let client = null;
const game = { slot: -1, color: '#fff', lobby: null, phase: 'none', ready: false, code: null, status: null };

// ---------- Navigation ----------
function go(id) {
  $$('.view').forEach(v => v.classList.toggle('active', v.id === id));
  document.body.dataset.view = id;
  window.scrollTo(0, 0);
  if (id === 'vHome') renderHome();
  if (id === 'vProfile') renderProfile();
  if (id === 'vGarage') renderGarage();
  if (id === 'vLobby') renderLobby();
  updateRotateHint();
}
$$('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));

function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), ms);
}
function vibrate(p) { if (profile && profile.settings.vibrate && navigator.vibrate) { try { navigator.vibrate(p); } catch {} } }

// ---------- Création de compte ----------
let setupChar = 'zip';
function renderSetup() {
  const el = $('#setupChars'); el.innerHTML = '';
  CHARACTERS.filter(c => !c.unlock).forEach(c => {
    const b = document.createElement('button');
    b.className = 'pick' + (c.id === setupChar ? ' on' : '');
    b.innerHTML = `<span class="e">${c.emoji}</span><span>${c.name}</span><small>${WEIGHT_CLASS[c.cls].label}</small>`;
    b.onclick = () => { setupChar = c.id; renderSetup(); };
    el.appendChild(b);
  });
}
$('#setupGo').onclick = () => {
  const name = $('#setupName').value.trim();
  if (name.length < 2) { toast('Choisis un pseudo (2 lettres minimum)'); $('#setupName').focus(); return; }
  profile = newProfile(name, setupChar);
  saveProfile(profile);
  afterProfileReady();
};
$('#setupImport').onclick = doImport;

function doImport() {
  const code = prompt('Colle ton code de sauvegarde Speedly :');
  if (!code) return;
  try { profile = importCode(code); toast('Compte importé ✅'); afterProfileReady(); }
  catch { toast('Code invalide ❌'); }
}

// ---------- Accueil ----------
function headHtml(p) {
  const c = getChar(p.char);
  const need = xpForLevel(p.level);
  return `<div class="ph-emoji">${c.emoji}</div>
    <div class="ph-info"><div class="ph-name">${esc(p.name)}</div>
      <div class="ph-level">Niveau ${p.level} · <span class="coins">🪙 ${p.coins}</span></div>
      <div class="xpbar"><div style="width:${Math.round(p.xp / need * 100)}%"></div></div>
      <div class="ph-xp">${p.xp} / ${need} XP</div></div>`;
}
function renderHome() {
  $('#homeHead').innerHTML = headHtml(profile);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const hint = $('#installHint');
  if (standalone) hint.style.display = 'none';
  else {
    hint.style.display = '';
    hint.innerHTML = ios
      ? `<b>📲 Installe Speedly</b><br>Dans Safari, touche <b>Partager</b> <span class="ios-share">⬆︎</span> puis <b>« Sur l'écran d'accueil »</b>. Speedly s'ouvrira comme une vraie appli.`
      : `<b>📲 Installe Speedly</b><br>Menu du navigateur ⋮ → <b>« Ajouter à l'écran d'accueil »</b> / « Installer l'application ».`;
    if (deferredInstall) { const b = document.createElement('button'); b.className = 'chip'; b.textContent = 'Installer maintenant'; b.onclick = () => deferredInstall.prompt(); hint.appendChild(b); }
  }
}
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; if (document.body.dataset.view === 'vHome') renderHome(); });

$('#joinCode').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
$('#joinBtn').onclick = () => {
  const code = $('#joinCode').value.trim().toUpperCase();
  if (code.length !== 4) { toast('Le code fait 4 caractères'); return; }
  join(code);
};

// ---------- Profil ----------
function renderProfile() {
  const p = profile;
  $('#profHead').innerHTML = headHtml(p);
  const s = p.stats;
  const fav = Object.entries(p.charUse).sort((a, b) => b[1] - a[1])[0];
  const cells = [
    ['🏁', s.races, 'courses'], ['🏆', s.wins, 'victoires'], ['🥇', s.podiums, 'podiums'], ['🏅', s.gpWins, 'GP gagnés'],
    ['🪙', s.coinsTotal, 'pièces ramassées'], ['🔥', s.driftBoosts, 'mini-turbos'], ['🎯', s.hits, 'adversaires touchés'],
    ['🛣️', (s.distance / 1000).toFixed(1) + ' km', 'parcourus'], ['⏱️', Math.round(s.timePlayed / 60000) + ' min', 'de course'],
    ['❤️', fav ? getChar(fav[0]).emoji : '–', 'pilote préféré'], ['📈', s.races ? Math.round(s.wins / s.races * 100) + '%' : '–', 'de victoires'],
  ];
  $('#profStats').innerHTML = cells.map(([e, v, l]) => `<div class="stat"><span>${e}</span><b>${v}</b><small>${l}</small></div>`).join('');
  $('#profBadges').innerHTML = BADGES.map(b => `<div class="badge ${p.badges.includes(b.id) ? 'on' : ''}" title="${esc(b.desc)}"><span>${b.emoji}</span><b>${b.name}</b><small>${b.desc}</small></div>`).join('');
  $('#profTimes').innerHTML = TRACKS.map(t => `<div class="row"><span>${t.emoji} ${t.name}</span><b>${p.bestTimes[t.id] ? formatTime(p.bestTimes[t.id]) : '—'}</b></div>`).join('');
  $('#profHistory').innerHTML = p.history.length ? p.history.slice(0, 12).map(h => {
    const t = getTrack(h.track), d = new Date(h.at);
    return `<div class="row"><span>${getChar(h.char).emoji} ${t.emoji} ${t.name}</span><span class="muted">${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</span><b>${placeLabel(h.place)}/${h.total}</b></div>`;
  }).join('') : '<p class="muted">Aucune course pour l\'instant.</p>';
  $$('[data-set]').forEach(seg => seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', String(p.settings[seg.dataset.set]) === b.dataset.v)));
  $('#sens').value = p.settings.sensitivity;
}
$$('[data-set]').forEach(seg => seg.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  let v = b.dataset.v; if (v === 'true') v = true; if (v === 'false') v = false;
  if (seg.dataset.set === 'steer' && v === 'tilt') { const ok = await askTilt(); if (!ok) { toast('Inclinaison non autorisée'); return; } }
  profile.settings[seg.dataset.set] = v; saveProfile(profile); renderProfile(); applyPadMode();
}));
$('#sens').oninput = e => { profile.settings.sensitivity = +e.target.value; saveProfile(profile); };
$('#btnExport').onclick = async () => {
  const code = exportCode(profile);
  try { await navigator.clipboard.writeText(code); toast('Code copié 📋 Garde-le précieusement !'); }
  catch { prompt('Copie ce code :', code); }
};
$('#btnImport').onclick = () => { if (confirm('Importer un autre compte remplacera celui-ci sur ce téléphone. Continuer ?')) doImport(); };
$('#btnRename').onclick = () => {
  const n = prompt('Nouveau pseudo :', profile.name);
  if (n && n.trim().length >= 2) { profile.name = n.trim().slice(0, 14); saveProfile(profile); renderProfile(); if (client) sendHello(); }
};
$('#btnDelete').onclick = () => {
  if (confirm('Supprimer définitivement ton compte et ta progression ?')) { deleteProfile(); profile = null; if (client) client.disconnect(); renderSetup(); go('vSetup'); }
};

// ---------- Garage ----------
function lockInfo(kind, it) {
  if (isUnlocked(profile, kind, it)) return null;
  return it.unlock;
}
function renderGarage() {
  $('#garageCoins').textContent = '🪙 ' + profile.coins;
  const mk = (kind, list, el) => {
    el.innerHTML = '';
    list.forEach(it => {
      const lock = lockInfo(kind, it);
      const b = document.createElement('div');
      b.className = 'pick' + (lock ? ' locked' : '') + ((kind === 'char' ? profile.char : profile.veh) === it.id ? ' on' : '');
      const sub = kind === 'char' ? WEIGHT_CLASS[it.cls].label : (it.type === 'moto' ? '2 roues' : '4 roues');
      b.innerHTML = `<span class="e">${it.emoji}</span><span>${it.name}</span><small>${sub}</small>` +
        (lock ? `<div class="lock">🔒 Niv. ${lock.level}<button class="buy" ${profile.coins < lock.price ? 'disabled' : ''}>🪙 ${lock.price}</button></div>` : '');
      if (lock) b.querySelector('.buy').onclick = ev => {
        ev.stopPropagation();
        if (confirm(`Débloquer ${it.name} pour ${lock.price} pièces ?`) && buyUnlock(profile, kind, it)) { toast(`${it.emoji} ${it.name} débloqué !`); renderGarage(); }
      };
      else b.onclick = () => { if (kind === 'char') profile.char = it.id; else profile.veh = it.id; saveProfile(profile); renderGarage(); };
      el.appendChild(b);
    });
  };
  mk('char', CHARACTERS, $('#garageChars'));
  mk('veh', VEHICLES, $('#garageVehs'));
}

// ---------- Connexion ----------
function join(code) {
  game.code = code;
  $('#connOverlay').classList.add('on');
  $('#connText').textContent = `Connexion à la partie ${code}…`;
  if (client) client.disconnect();
  client = new Client({
    onOpen: () => { sendHello(); },
    onData: onMsg,
    onStatus: (s) => {
      const txt = { connecting: `Connexion à ${code}…`, notfound: `Partie ${code} introuvable… nouvelle tentative`, offline: 'Pas de connexion Internet… nouvelle tentative', lost: 'Connexion perdue… reconnexion' }[s];
      if (s === 'connected') { $('#connOverlay').classList.remove('on'); return; }
      if (txt) { $('#connText').textContent = txt; $('#connOverlay').classList.add('on'); }
    },
  });
  client.connect(code);
  try { localStorage.setItem('speedly.lastCode', code); } catch {}
}
$('#connCancel').onclick = leave;
$('#leaveBtn').onclick = leave;
$('#waitLeave').onclick = leave;
function leave() {
  if (client) client.disconnect();
  client = null; game.slot = -1; game.phase = 'none';
  $('#connOverlay').classList.remove('on');
  stopInputLoop();
  history.replaceState(null, '', location.pathname);
  go('vHome');
}

function sendHello() {
  client.send({ t: 'hello', pid: profile.id, name: profile.name, char: profile.char, veh: profile.veh, level: profile.level });
}

function onMsg(m) {
  switch (m.t) {
    case 'welcome':
      game.slot = m.slot; game.color = m.color; game.ready = false;
      document.documentElement.style.setProperty('--me', m.color);
      requestWakeLock();
      if (m.phase === 'wait') { go('vWait'); game.phase = 'wait'; }
      else if (m.phase === 'race') enterPad();
      else go('vLobby');
      vibrate(40);
      break;
    case 'full': toast('Partie complète (4 joueurs max) 😕', 4000); leave(); break;
    case 'lobby': {
      game.lobby = m;
      const me = m.players[game.slot];
      if (me) game.ready = me.ready;
      if (m.phase === 'lobby' && ['vPad', 'vWait'].includes(document.body.dataset.view)) { stopInputLoop(); go('vLobby'); }
      if (document.body.dataset.view === 'vLobby') renderLobby();
      if (document.body.dataset.view === 'vResult') renderResultButtons();
      break;
    }
    case 'phase':
      if (m.phase === 'race') enterPad();
      if (m.phase === 'lobby') { stopInputLoop(); go('vLobby'); }
      break;
    case 'count': padMsg(m.v === 0 ? 'GO !' : String(m.v), 700); if (m.v === 0) vibrate(120); else vibrate(30); break;
    case 'st': updatePadStatus(m); break;
    case 'buzz': vibrate(m.p); break;
    case 'paused': padMsg(m.v ? '⏸ Pause' : '', m.v ? 99999 : 1); break;
    case 'result': onResult(m); break;
  }
}

// ---------- Salon ----------
function renderLobby() {
  const L = game.lobby;
  const me = L && L.players[game.slot];
  $('#connBar').innerHTML = `<span class="dot" style="background:${game.color}"></span> Partie <b>${game.code || ''}</b> · tu es <b style="color:${game.color}">J${game.slot + 1}</b>`;
  const charId = me ? me.char : profile.char, vehId = me ? me.veh : profile.veh;
  const c = getChar(charId), v = getVehicle(vehId);
  $('#lobbyPreview').innerHTML = `<div class="pv-emoji" style="--c:${c.color}">${c.emoji}<span>${v.emoji}</span></div><div><b>${esc(profile.name)}</b><br><span class="muted">${c.name} · ${v.name}</span></div>`;
  const restrict = L ? L.settings.vehicles : 'mixte';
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
        saveProfile(profile);
        client && client.send({ t: 'sel', char: profile.char, veh: profile.veh });
        vibrate(15);
      };
      el.appendChild(b);
    });
  };
  mk($('#lobbyChars'), CHARACTERS, 'char', charId);
  mk($('#lobbyVehs'), VEHICLES, 'veh', vehId);
  const st = combinedStats(charId, vehId);
  const labels = { speed: 'Vitesse', accel: 'Accélération', handling: 'Maniabilité', weight: 'Poids', offroad: 'Tout-terrain' };
  $('#lobbyStats').innerHTML = Object.keys(labels).map(k => `<div class="sb"><span>${labels[k]}</span><div><i style="width:${st[k] / 5.5 * 100}%"></i></div></div>`).join('');

  const leader = L && L.leader === game.slot;
  $('#leaderBox').style.display = leader ? '' : 'none';
  if (leader) {
    const lt = $('#leaderTracks');
    if (!lt.children.length) lt.innerHTML = TRACKS.map(t => `<button data-v="${t.id}">${t.emoji} ${t.name}</button>`).join('');
    $$('[data-lset]').forEach(seg => seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', String(L.settings[seg.dataset.lset]) === b.dataset.v)));
  }
  const players = L ? L.players.filter(Boolean) : [];
  $('#lobbyPlayers').innerHTML = players.map(p => `<div class="mp" style="--slot:${SLOT_COLORS[p.slot]}"><span>${getChar(p.char).emoji}</span>${esc(p.name)} ${p.ready ? '✅' : ''}</div>`).join('');
  $('#readyBtn').textContent = game.ready ? '✅ Prêt ! (annuler)' : 'Je suis prêt !';
  $('#readyBtn').classList.toggle('ok', game.ready);
}
$$('[data-lset]').forEach(seg => seg.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !client) return;
  let v = b.dataset.v; if (v === 'true') v = true; if (v === 'false') v = false;
  client.send({ t: 'set', k: seg.dataset.lset, v }); vibrate(10);
}));
$('#leaderStart').onclick = () => { client && client.send({ t: 'start' }); };
$('#readyBtn').onclick = () => { game.ready = !game.ready; client && client.send({ t: 'ready', v: game.ready }); renderLobby(); vibrate(20); };

// ---------- Manette de course ----------
const input = { s: 0, g: 0, b: 0, d: 0, i: 0 };
let steerTouch = 0, btnSteer = 0, tiltSteer = 0;
let loopT = null;

function enterPad() {
  game.phase = 'race';
  go('vPad');
  applyPadMode();
  input.i = 0; input.g = 0; input.b = 0; input.d = 0;
  updatePadStatus({ place: '-', lap: 1, laps: 3, item: null, coins: 0 });
  startInputLoop();
  goFullscreen();
}
function startInputLoop() {
  stopInputLoop();
  loopT = setInterval(sendInput, 33);
}
function stopInputLoop() { clearInterval(loopT); loopT = null; }
function sendInput() {
  const mode = profile.settings.steer;
  let s = mode === 'tilt' ? tiltSteer : mode === 'buttons' ? btnSteer : steerTouch;
  s = Math.max(-1, Math.min(1, s));
  input.s = Math.round(s * 100) / 100;
  const gas = profile.settings.autoGas ? !input.b : input.g;
  client && client.send({ t: 'in', s: input.s, g: gas ? 1 : 0, b: input.b, d: input.d, i: input.i });
}

function applyPadMode() {
  const mode = profile ? profile.settings.steer : 'touch';
  $('#vPad').dataset.steer = mode;
  $('#vPad').dataset.autogas = profile && profile.settings.autoGas ? '1' : '0';
  $('#steerLabel').textContent = mode === 'tilt' ? 'Incline le téléphone' : mode === 'buttons' ? '' : 'Glisse pour tourner';
  if (mode === 'tilt') startTilt();
}

// Glisser (zone de gauche)
const zone = $('#steerZone'), knob = $('#steerKnob');
let steerPid = null, steerX0 = 0;
zone.addEventListener('pointerdown', e => {
  if (profile.settings.steer !== 'touch' || steerPid !== null) return;
  steerPid = e.pointerId; steerX0 = e.clientX; zone.setPointerCapture(e.pointerId);
  e.preventDefault();
});
zone.addEventListener('pointermove', e => {
  if (e.pointerId !== steerPid) return;
  const range = zone.clientWidth * 0.22 / profile.settings.sensitivity;
  steerTouch = Math.max(-1, Math.min(1, (e.clientX - steerX0) / range));
  knob.style.transform = `translateX(${steerTouch * 100}%)`;
});
const endSteer = e => { if (e.pointerId !== steerPid) return; steerPid = null; steerTouch = 0; knob.style.transform = ''; };
zone.addEventListener('pointerup', endSteer); zone.addEventListener('pointercancel', endSteer);

// Boutons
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
holdButton($('#btnItem'), () => { input.i++; sendInput(); vibrate(25); }, () => {});
holdButton($('#btnL'), () => { btnSteer = -1; }, () => { btnSteer = 0; });
holdButton($('#btnR'), () => { btnSteer = 1; }, () => { btnSteer = 0; });
$('#padPause').onclick = () => client && client.send({ t: 'pause' });

// Inclinaison
async function askTilt() {
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission();
      return r === 'granted';
    }
    return 'DeviceOrientationEvent' in window;
  } catch { return false; }
}
let tiltOn = false;
function startTilt() {
  if (tiltOn) return; tiltOn = true;
  window.addEventListener('deviceorientation', e => {
    const angle = (screen.orientation && screen.orientation.angle) ?? window.orientation ?? 0;
    let v;
    if (angle === 90) v = e.beta; else if (angle === -90 || angle === 270) v = -e.beta; else v = e.gamma;
    if (v == null) return;
    tiltSteer = Math.max(-1, Math.min(1, v / (28 / profile.settings.sensitivity)));
    if (Math.abs(tiltSteer) < 0.06) tiltSteer = 0;
    const ind = $('#tiltInd div'); if (ind) ind.style.transform = `translateX(${tiltSteer * 100}%)`;
  });
}

function updatePadStatus(st) {
  game.status = st;
  $('#padPlace').textContent = typeof st.place === 'number' ? placeLabel(st.place) : '–';
  $('#padPlace').className = 'pad-place p' + Math.min(4, st.place || 4);
  $('#padLap').textContent = st.finished ? '🏁 Arrivé !' : `Tour ${st.lap}/${st.laps}`;
  $('#padCoins').textContent = '🪙 ' + (st.coins || 0);
  const it = st.item === '?' ? '❔' : st.item ? ITEMS[st.item].emoji + (st.itemCount > 1 ? '×' + st.itemCount : '') : '';
  $('#itemEmoji').textContent = it;
  $('#btnItem').classList.toggle('has', !!st.item && st.item !== '?');
  $('#btnDrift').dataset.lvl = st.drift > 0 ? st.drift : st.drift === 0 ? '0' : '';
}
function padMsg(text, ms) {
  const m = $('#padMsg'); m.textContent = text; m.classList.toggle('on', !!text);
  clearTimeout(padMsg.t); if (text) padMsg.t = setTimeout(() => m.classList.remove('on'), ms);
}

function goFullscreen() {
  const d = document.documentElement;
  if (!document.fullscreenElement && d.requestFullscreen) d.requestFullscreen().catch(() => {});
  try { screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(() => {}); } catch {}
}

function updateRotateHint() {
  const portrait = innerHeight > innerWidth;
  $('#rotateHint').classList.toggle('on', document.body.dataset.view === 'vPad' && portrait);
}
addEventListener('resize', updateRotateHint);

// ---------- Résultat ----------
function onResult(r) {
  stopInputLoop();
  const before = { level: profile.level };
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
  renderResultButtons();
}
function renderResultButtons() {
  const leader = game.lobby && game.lobby.leader === game.slot;
  $('#resNext').style.display = leader ? '' : 'none';
  $('#resWait').style.display = leader ? 'none' : '';
}
$('#resNext').onclick = () => client && client.send({ t: 'next' });

// ---------- Divers ----------
let wakeLock = null;
async function requestWakeLock() { try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); } } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && client) requestWakeLock(); });
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('dblclick', e => e.preventDefault());

function afterProfileReady() {
  const params = new URLSearchParams(location.search);
  const code = (params.get('code') || '').toUpperCase();
  go('vHome');
  if (code.length === 4) { $('#joinCode').value = code; join(code); }
  else { const last = localStorage.getItem('speedly.lastCode'); if (last) $('#joinCode').value = last; }
}

if (profile) afterProfileReady();
else { renderSetup(); go('vSetup'); }

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// Accès debug (tests)
window.speedlyPad = { onMsg, go, game, get profile() { return profile; } };
