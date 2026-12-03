// Speedly — Sabres côté grand écran : salon, file « le gagnant reste », mode solo, résultats.
import { Duel, normLine } from './duel.js';
import { ARENAS, getArena, SOLO_STAGES, SOLO_LIVES, DIFF_OFFSET } from './data.js';
import { CHARACTERS, SLOT_COLORS, getChar } from '../../data.js';

export function createSabre(api) {
  const { state, $, esc, toast, host, sfx } = api;
  const S = state.sabre = {
    settings: loadSettings(),
    queue: [], duel: null, inputs: [{}, {}, {}, {}], soloSlot: null, solo: null, last: null, fighters: [],
  };
  function loadSettings() {
    const def = { mode: 'duel', arena: 'ile', rounds: 2, difficulty: 'normal' };
    try { return { ...def, ...JSON.parse(localStorage.getItem('speedly.sabre') || '{}') }; } catch { return def; }
  }
  const save = () => { try { localStorage.setItem('speedly.sabre', JSON.stringify(S.settings)); } catch {} };

  // ---------- Salon ----------
  const active = () => state.players.map((p, i) => p && p.connected ? i : -1).filter(i => i >= 0);
  function syncQueue() {
    const act = active();
    S.queue = S.queue.filter(i => act.includes(i));
    for (const i of act) if (!S.queue.includes(i)) S.queue.push(i);
    if (S.soloSlot == null || !act.includes(S.soloSlot)) S.soloSlot = act[0] ?? null;
  }

  // Cartes d'arène
  const arenasEl = $('#swArenas');
  for (const a of ARENAS) {
    const b = document.createElement('button');
    b.className = 'arena-card'; b.dataset.id = a.id;
    b.style.setProperty('--sky', a.sky); b.style.setProperty('--water', a.water);
    b.innerHTML = `<span class="ac-emoji">${a.emoji}</span><span>${a.name}</span>`;
    b.onclick = () => { sfx.click(); set('arena', a.id); };
    arenasEl.appendChild(b);
  }
  document.querySelectorAll('#swLobby .seg').forEach(seg => seg.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    sfx.click(); let v = b.dataset.v; if (seg.dataset.key === 'rounds') v = +v; set(seg.dataset.key, v);
  }));
  $('#swSoloWho').onclick = () => {
    const act = active(); if (!act.length) return;
    S.soloSlot = act[(act.indexOf(S.soloSlot) + 1) % act.length]; sfx.click(); renderLobby();
  };
  $('#swBack').onclick = () => api.goBack();
  $('#swStart').onclick = () => start();

  function set(k, v) { S.settings[k] = v; save(); renderLobby(); api.broadcastScreen(); }

  function renderLobby() {
    syncQueue();
    const st = S.settings;
    document.querySelectorAll('#swLobby .seg').forEach(seg => seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', String(st[seg.dataset.key]) === b.dataset.v)));
    document.querySelectorAll('.arena-card').forEach(c => c.classList.toggle('on', c.dataset.id === st.arena));
    $('#swLobby').dataset.mode = st.mode;
    const P = i => state.players[i];
    const card = (i, cpu) => {
      if (cpu) return `<div class="vs-card cpu"><div class="vs-emoji">🤖</div><b>Ordinateur</b><small>${SOLO_STAGES} adversaires · ${SOLO_LIVES} vies</small></div>`;
      if (i == null) return `<div class="vs-card empty"><div class="vs-emoji">📱</div><b>En attente…</b><small>scanne le QR code</small></div>`;
      const p = P(i);
      return `<div class="vs-card" style="--slot:${SLOT_COLORS[i]}"><div class="vs-emoji">${getChar(p.char).emoji}</div><b>${esc(p.name)}</b><small>J${i + 1}${p.kind === 'phone' ? ' · niv. ' + p.level : p.kind === 'keyboard' ? ' · ⌨️' : ''}</small></div>`;
    };
    if (st.mode === 'solo') {
      $('#swVs').innerHTML = card(S.soloSlot) + '<div class="vs-x">VS</div>' + card(null, true);
      $('#swQueue').innerHTML = active().length > 1 ? `<button class="chip big" id="swSoloWho2">🔁 Changer de joueur</button>` : '';
      const w = $('#swSoloWho2'); if (w) w.onclick = () => $('#swSoloWho').click();
    } else {
      $('#swVs').innerHTML = card(S.queue[0]) + '<div class="vs-x">VS</div>' + card(S.queue[1]);
      const rest = S.queue.slice(2);
      $('#swQueue').innerHTML = rest.length ? `<span class="muted">File d'attente (le gagnant reste) :</span> ` + rest.map(i => `<span class="q-chip" style="--slot:${SLOT_COLORS[i]}">${getChar(P(i).char).emoji} ${esc(P(i).name)}</span>`).join('') : '<span class="muted">À 3 ou 4 joueurs : le gagnant reste, le perdant passe son tour.</span>';
    }
    const ok = st.mode === 'solo' ? S.soloSlot != null : S.queue.length >= 2;
    $('#swStart').disabled = !ok;
    $('#swStart').textContent = ok ? '⚔️ Combattre !' : st.mode === 'solo' ? 'En attente d\'un joueur…' : 'Il faut 2 joueurs (ou le mode Solo)';
  }

  // ---------- Combat ----------
  function start() {
    syncQueue();
    if (S.settings.mode === 'solo') {
      if (S.soloSlot == null) return;
      const pool = CHARACTERS.filter(c => c.id !== state.players[S.soloSlot].char).sort(() => Math.random() - 0.5);
      S.solo = { slot: S.soloSlot, stage: 0, lives: SOLO_LIVES, opps: Array.from({ length: SOLO_STAGES }, (_, k) => pool[k % pool.length]), hits: 0, blocks: 0 };
      startSoloMatch();
    } else {
      if (S.queue.length < 2) { toast('Il faut 2 joueurs pour un duel — essaie le mode Solo 🤖'); return; }
      S.solo = null;
      const [a, b] = S.queue;
      launch([fighterOf(a), fighterOf(b)], S.settings.rounds, '');
    }
  }
  function fighterOf(slot) { const p = state.players[slot]; return { name: p.name, char: p.char, human: true, slot, pid: p.pid }; }
  function startSoloMatch() {
    const so = S.solo, opp = so.opps[so.stage];
    const lvl = Math.min(7, so.stage + (DIFF_OFFSET[S.settings.difficulty] || 0));
    launch([fighterOf(so.slot), { name: opp.name, char: opp.id, human: false, slot: -1, pid: 'cpu', ai: lvl }], 1, `Adversaire ${so.stage + 1}/${SOLO_STAGES}`, so.lives);
  }

  function launch(fighters, rounds, label, lives = null) {
    S.fighters = fighters.filter(f => f.human).map(f => f.slot);
    fighters.forEach(f => { if (f.human) S.inputs[f.slot] = {}; });
    api.stopMusic();
    api.setScreen('duel');
    S.duel = new Duel({
      container: $('#duel'), arena: getArena(S.settings.arena), fighters, roundsToWin: rounds, label, lives,
      getInput: slot => inputOf(slot), onEvent,
    });
    clearInterval(S.stT); S.stT = setInterval(sendStatus, 150);
    api.requestWakeLock();
  }

  function sendStatus() {
    if (!S.duel) return;
    for (const slot of S.fighters) {
      const p = api.phoneOf(slot); if (!p) continue;
      const st = S.duel.status(slot); if (st) host.send(p.conn, { t: 'swst', ...st });
    }
  }
  const buzz = (slot, pattern) => { const p = api.phoneOf(slot); if (p) host.send(p.conn, { t: 'buzz', p: pattern }); };

  function onEvent(type, d) {
    if (type === 'hit') { if (d.def.human) buzz(d.def.slot, [160, 40, 160]); if (d.att.human) buzz(d.att.slot, [30]); }
    if (type === 'blocked') { if (d.def.human) buzz(d.def.slot, [40]); if (d.att.human) buzz(d.att.slot, [80, 30, 80]); }
    if (type === 'clash') { for (const f of [d.a, d.b]) if (f.human) buzz(f.slot, [60]); }
    if (type === 'fall' && d.human) buzz(d.slot, [400]);
    if (type === 'end') onEnd(d);
  }

  function onEnd(res) {
    clearInterval(S.stT);
    const duel = S.duel; S.duel = null;
    setTimeout(() => duel.destroy(), 50);
    const W = res.fighters[res.winner], Lz = res.fighters[1 - res.winner];
    const so = S.solo;
    let title, sub, next;
    if (so) {
      const me = res.fighters[0];
      so.hits += me.hits; so.blocks += me.blocks;
      if (res.winner === 0) { so.stage++; title = `🏆 ${esc(me.name)} bat ${esc(Lz.name)} !`; }
      else { so.lives--; title = `💦 ${esc(W.name)} a gagné…`; }
      const over = so.lives <= 0 || so.stage >= SOLO_STAGES;
      if (over) {
        sub = so.stage >= SOLO_STAGES ? `Incroyable ! Les ${SOLO_STAGES} adversaires sont battus 👑` : `Fin du défi : ${so.stage} adversaire${so.stage > 1 ? 's' : ''} battu${so.stage > 1 ? 's' : ''}`;
        next = 'Rejouer le défi ↻';
        const p = api.phoneOf(so.slot);
        if (p) host.send(p.conn, { t: 'result', game: 'sabre', mode: 'solo', won: so.stage >= SOLO_STAGES, hits: so.hits, blocks: so.blocks, soloStage: so.stage });
        S.soloOver = true;
      } else {
        sub = res.winner === 0 ? `Adversaire suivant : ${so.opps[so.stage].emoji} ${so.opps[so.stage].name}` : `Il te reste ${'❤️'.repeat(so.lives)} — on réessaie !`;
        next = 'Combat suivant ▶';
        S.soloOver = false;
      }
    } else {
      title = `🏆 ${esc(W.name)} remporte le duel !`;
      sub = `${W.score} – ${Lz.score}`;
      // le perdant passe à la fin de la file
      S.queue = S.queue.filter(i => i !== Lz.slot); S.queue.push(Lz.slot);
      const nxt = S.queue.slice(0, 2).map(i => state.players[i] && state.players[i].name).filter(Boolean);
      next = nxt.length === 2 ? `Combat suivant : ${esc(nxt[0])} vs ${esc(nxt[1])} ▶` : 'Rejouer ▶';
      for (const f of res.fighters) {
        const p = api.phoneOf(f.slot);
        if (p) host.send(p.conn, { t: 'result', game: 'sabre', mode: 'duel', won: f === W, hits: f.hits, blocks: f.blocks, score: f.score, oppScore: (f === W ? Lz : W).score, oppName: (f === W ? Lz : W).name });
      }
    }
    S.last = { res, title, sub };
    $('#swResTitle').innerHTML = title;
    $('#swResSub').innerHTML = sub;
    $('#swResWinner').innerHTML = `<div class="sw-champ" style="--slot:${W.human ? SLOT_COLORS[W.slot] : '#aaa'}">${getChar(W.char).emoji}</div>`;
    $('#swResStats').innerHTML = res.fighters.map(f => `<div class="res-row ${f.human ? 'human' : ''}" style="${f.human ? '--slot:' + SLOT_COLORS[f.slot] : ''}"><span class="res-emoji">${getChar(f.char).emoji}</span><span class="res-name">${esc(f.name)}</span><span class="res-pts">🗡️ ${f.hits} touches · 🛡️ ${f.blocks} parades · <b>${f.score} manche${f.score > 1 ? 's' : ''}</b></span></div>`).join('');
    $('#swNext').textContent = next;
    api.setScreen('results');
    sfx.finish();
    api.playMusic('lobby');
  }

  function next() {
    if (api.state.screen === 'results') {
      if (S.solo && !S.soloOver) startSoloMatch();
      else start();
    } else if (api.state.screen === 'lobby') start();
  }
  $('#swNext').onclick = next;
  $('#swLobbyBtn').onclick = () => backToLobby();

  function backToLobby() {
    if (S.duel) { S.duel.destroy(); S.duel = null; }
    clearInterval(S.stT); S.solo = null;
    api.setScreen('lobby'); renderLobby();
    api.playMusic('lobby');
  }

  // ---------- Entrées ----------
  function inputOf(slot) {
    const p = state.players[slot]; if (!p) return {};
    if (p.kind === 'keyboard') return kb[p.kb];
    return S.inputs[slot] || {};
  }
  function handleMsg(slot, m) {
    const inp = S.inputs[slot] || (S.inputs[slot] = {});
    if (m.t === 'gd') { inp.g = +m.g || 0; inp.b = !!m.b; return true; }
    if (m.t === 'sw') { inp.n = (inp.n || 0) + 1; inp.a = normLine(+m.a || 0); return true; }
    return false;
  }
  // Clavier : flèches = coups (↑ vertical, ← horizontal, → et ↓ diagonales), K maintenu = parade
  // (la dernière flèche pendant la parade oriente la garde). Joueur 2 : Z/W Q/A D S + Maj gauche.
  const kb = [{ g: 90, b: false, n: 0, a: 0 }, { g: 90, b: false, n: 0, a: 0 }];
  const KMAP = [
    { lines: { ArrowUp: 0, ArrowLeft: 90, ArrowRight: 45, ArrowDown: -45 }, block: ['KeyK', 'ShiftRight'] },
    { lines: { KeyW: 0, KeyA: 90, KeyD: 45, KeyS: -45 }, block: ['ShiftLeft', 'KeyE'] },
  ];
  addEventListener('keydown', e => {
    if (!S.duel || e.repeat) return;
    KMAP.forEach((m, k) => {
      if (m.block.includes(e.code)) kb[k].b = true;
      if (e.code in m.lines) { if (kb[k].b) kb[k].g = m.lines[e.code]; else { kb[k].n++; kb[k].a = m.lines[e.code]; } }
    });
  });
  addEventListener('keyup', e => KMAP.forEach((m, k) => { if (m.block.includes(e.code)) kb[k].b = false; }));

  function setPause(v) { if (S.duel) S.duel.paused = v; }

  return { renderLobby, start, next, backToLobby, handleMsg, setPause, get active() { return !!S.duel; }, fightersFor: () => S.fighters };
}
