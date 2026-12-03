// Speedly — Sabres : moteur de duel (arène 3D, coups, parades, chocs, chute à l'eau, IA).
// Règles : on pousse l'adversaire hors de la plateforme. Une parade réussit si la lame
// est tenue en travers du coup (angle > 35° entre la garde et la trajectoire du coup).
import * as THREE from '../../../vendor/three.module.min.js';
import { emojiSprite, glowSprite } from '../carrace/models.js';
import { getChar, SLOT_COLORS } from '../../data.js';
import { sfx } from '../../audio.js';
import { AI_LEVELS, PLATFORM_HALF, START_GAP, ROUND_TIME } from './data.js';

const D2R = Math.PI / 180;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
// angle de ligne normalisé dans [-90, 90)
export const normLine = a => ((((a + 90) % 180) + 180) % 180) - 90;
const STRIKE = 0.12, SWING_END = 0.38, COOLDOWN = 0.46, REACH = 3.5;
const DECK_Y = 1.0;

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function buildFighter(charDef, color) {
  const L = c => new THREE.MeshLambertMaterial({ color: c });
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const legM = L('#2b2b38');
  for (const x of [-0.2, 0.2]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.9, 8), legM); l.position.set(x, 0.45, 0); body.add(l); }
  const torsoMat = new THREE.MeshLambertMaterial({ color: charDef.color });
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.44, 0.95, 10), torsoMat); torso.position.y = 1.35; body.add(torso);
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.14, 10), L(color)); belt.position.y = 0.98; body.add(belt);
  const head = emojiSprite(charDef.emoji, 1.25); head.position.y = 2.3; body.add(head);
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.06, 6, 14), L(color)); band.rotation.x = Math.PI / 2; band.position.y = 2.5; body.add(band);
  // Bras d'épée (pivot devant la poitrine), lame le long de +Y local
  const pivot = new THREE.Group(); pivot.rotation.order = 'ZXY'; pivot.position.set(0, 1.45, 0.42); body.add(pivot);
  const fist = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 6), L(charDef.color)); pivot.add(fist);
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.38, 6), L('#3a2a1a')); handle.position.y = 0.05; pivot.add(handle);
  const hilt = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.07, 0.1), L('#d9b44a')); hilt.position.y = 0.26; pivot.add(hilt);
  const bladeMat = new THREE.MeshLambertMaterial({ color: '#f4f7ff', emissive: color, emissiveIntensity: 0.35 });
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.11, 1.6, 0.05), bladeMat); blade.position.y = 1.08; pivot.add(blade);
  const tip = glowSprite(color, 0.7); tip.position.y = 1.9; pivot.add(tip);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.7, 16), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.3, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.02; root.add(shadow);
  return { root, body, pivot, blade, bladeMat, torsoMat, shadow, tip };
}

export class Duel {
  constructor({ container, arena, fighters, roundsToWin = 2, label = '', lives = null, getInput, onEvent }) {
    this.container = container; this.arena = arena; this.getInput = getInput; this.onEvent = onEvent || (() => {});
    this.roundsToWin = roundsToWin; this.label = label; this.lives = lives;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'race-canvas';
    container.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.buildArena();

    this.f = fighters.map((cfg, i) => {
      const dir = i === 0 ? 1 : -1;
      const color = cfg.human ? SLOT_COLORS[cfg.slot] : '#e8e8e8';
      const m = buildFighter(getChar(cfg.char), color);
      m.root.rotation.y = dir * Math.PI / 2;
      this.scene.add(m.root);
      return { ...cfg, i, dir, m, color, score: 0, hits: 0, blocks: 0, ai: cfg.ai == null ? null : { lvl: AI_LEVELS[clamp(cfg.ai, 0, AI_LEVELS.length - 1)], guardT: 0, block: false, guard: 0 }, lastN: null };
    });
    this.f[0].opp = this.f[1]; this.f[1].opp = this.f[0];
    this.humans = this.f.filter(f => f.human);
    this.cams = (this.humans.length ? this.humans : [this.f[0]]).map(f => ({ f, cam: new THREE.PerspectiveCamera(55, 1, 0.1, 500) }));
    this.particles = [];
    this.buildHud();
    this.round = 0;
    this.newRound();
    this.onResize = () => this.resize(); addEventListener('resize', this.onResize); this.resize();
    this.last = performance.now(); this.acc = 0; this.paused = false;
    this.loop = this.loop.bind(this); this.raf = requestAnimationFrame(this.loop);
  }

  buildArena() {
    const A = this.arena, s = this.scene;
    s.background = new THREE.Color(A.sky);
    s.fog = new THREE.Fog(A.fog, 40, 170);
    s.add(new THREE.HemisphereLight(A.night ? '#8090ff' : '#ffffff', A.night ? '#101030' : '#668866', A.night ? 0.9 : 1.4));
    const sun = new THREE.DirectionalLight(A.sun, A.night ? 0.6 : 1.5); sun.position.set(-20, 40, 25); s.add(sun);
    this.waterTex = canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = A.water; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 70; i++) { g.strokeStyle = `rgba(255,255,255,${0.08 + Math.random() * 0.15})`; g.lineWidth = 2; const x = Math.random() * w, y = Math.random() * h; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 10, y - 4, x + 22, y); g.stroke(); }
    });
    this.waterTex.repeat.set(40, 40);
    const water = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshLambertMaterial({ map: this.waterTex, emissive: A.water, emissiveIntensity: A.night ? 0.25 : 0.15 }));
    water.rotation.x = -Math.PI / 2; s.add(water);
    // Plateforme en planches
    const plank = canvasTex(256, 64, (g, w, h) => {
      g.fillStyle = A.deck; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? A.deck2 : A.deck; g.fillRect(i * 32, 0, 30, h); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(i * 32 + 30, 0, 2, h); }
    });
    const len = PLATFORM_HALF * 2 + 0.4;
    plank.repeat.set(len / 4, 1);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(len, 0.5, 3.4), [new THREE.MeshLambertMaterial({ color: A.deck2 }), new THREE.MeshLambertMaterial({ color: A.deck2 }), new THREE.MeshLambertMaterial({ map: plank }), new THREE.MeshLambertMaterial({ color: A.deck2 }), new THREE.MeshLambertMaterial({ color: A.deck2 }), new THREE.MeshLambertMaterial({ color: A.deck2 })]);
    deck.position.y = DECK_Y - 0.25; s.add(deck);
    const pillarM = new THREE.MeshLambertMaterial({ color: A.deck2 });
    for (let x = -PLATFORM_HALF; x <= PLATFORM_HALF + 0.01; x += PLATFORM_HALF / 2) for (const z of [-1.4, 1.4]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 3, 8), pillarM); p.position.set(x, -0.7, z); s.add(p);
    }
    // bords peints
    const edgeM = new THREE.MeshLambertMaterial({ color: '#ff3b5c', emissive: '#ff3b5c', emissiveIntensity: A.night ? 0.6 : 0.2 });
    for (const x of [-PLATFORM_HALF, PLATFORM_HALF]) { const e = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.06, 3.42), edgeM); e.position.set(x, DECK_Y + 0.01, 0); s.add(e); }
    // Portiques aux deux bouts
    const gateM = new THREE.MeshLambertMaterial({ color: '#d63a2f' }), darkM = new THREE.MeshLambertMaterial({ color: '#2a1a1a' });
    for (const x of [-PLATFORM_HALF - 1.2, PLATFORM_HALF + 1.2]) {
      const g = new THREE.Group();
      for (const z of [-2.2, 2.2]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 6, 8), gateM); p.position.set(0, 2.2, z); g.add(p); }
      const top = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.35, 6.4), darkM); top.position.y = 5.3; g.add(top);
      const top2 = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.25, 5.2), gateM); top2.position.y = 4.6; g.add(top2);
      g.position.x = x; s.add(g);
    }
    // Îles au loin
    const isl = new THREE.MeshLambertMaterial({ color: A.night ? '#1f3a2a' : '#3f9a45', flatShading: true });
    const rock = new THREE.MeshLambertMaterial({ color: A.night ? '#2a2a3a' : '#8a7a6a', flatShading: true });
    for (let i = 0; i < 14; i++) {
      const a = i / 14 * Math.PI * 2 + 0.2, r = 70 + (i % 3) * 25;
      const h = 8 + (i * 7) % 14;
      const m = new THREE.Mesh(new THREE.ConeGeometry(10 + (i % 4) * 4, h, 6), i % 3 ? isl : rock);
      m.position.set(Math.cos(a) * r, h / 2 - 1, Math.sin(a) * r); s.add(m);
    }
    // Lanternes / bouées
    this.lanterns = [];
    for (let x = -PLATFORM_HALF + 0.6; x <= PLATFORM_HALF; x += 3) for (const z of [-1.75, 1.75]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.2, 5), darkM); post.position.set(x, DECK_Y + 0.6, z); s.add(post);
      const l = glowSprite(A.night ? '#ffb347' : '#fff3c0', A.night ? 1.3 : 0.6); l.position.set(x, DECK_Y + 1.3, z); s.add(l);
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.38, 0.3), new THREE.MeshLambertMaterial({ color: '#ff7a3a', emissive: '#ff7a3a', emissiveIntensity: A.night ? 0.9 : 0.3 })); box.position.copy(l.position); s.add(box);
    }
  }

  buildHud() {
    this.hud = document.createElement('div'); this.hud.className = 'hud-root duel-hud';
    const plate = (f, side) => `<div class="dh-plate ${side}" style="--slot:${f.color}"><span class="dh-emoji">${getChar(f.char).emoji}</span><div><b>${esc(f.name)}</b><div class="dh-pips" data-i="${f.i}"></div></div></div>`;
    this.hud.innerHTML = `<div class="dh-top">${plate(this.f[0], 'l')}<div class="dh-mid"><div class="dh-round"></div><div class="dh-time"></div><div class="dh-label">${esc(this.label)}</div></div>${plate(this.f[1], 'r')}</div>
      <div class="dh-msg"></div><div class="dh-big"></div>${this.lives != null ? `<div class="dh-lives"></div>` : ''}`;
    this.container.appendChild(this.hud);
    this.msgEl = this.hud.querySelector('.dh-msg'); this.bigEl = this.hud.querySelector('.dh-big');
    this.updatePips();
  }
  updatePips() {
    this.hud.querySelectorAll('.dh-pips').forEach(el => {
      const f = this.f[+el.dataset.i];
      el.innerHTML = Array.from({ length: this.roundsToWin }, (_, k) => `<i class="${k < f.score ? 'on' : ''}"></i>`).join('');
    });
    const lv = this.hud.querySelector('.dh-lives'); if (lv) lv.textContent = '❤️'.repeat(this.lives) + '🖤'.repeat(Math.max(0, 3 - this.lives));
  }
  big(text, cls = '') { this.bigEl.innerHTML = text; this.bigEl.className = 'dh-big show ' + cls; clearTimeout(this.bigT); this.bigT = setTimeout(() => this.bigEl.className = 'dh-big', 1400); }
  msg(text, x, color) {
    this.cams.forEach((c, i) => {
      const vp = this.layout[i]; if (!vp) return;
      const el = document.createElement('div'); el.className = 'dh-pop'; el.textContent = text; el.style.color = color || '#fff';
      const p = new THREE.Vector3(x, 3.4, 0).project(c.cam);
      el.style.left = (vp.x + (p.x + 1) / 2 * vp.w) + 'px'; el.style.top = (vp.y + (1 - p.y) / 2 * vp.h) + 'px';
      this.hud.appendChild(el); setTimeout(() => el.remove(), 1000);
    });
  }

  resize() {
    const W = this.container.clientWidth || innerWidth, H = this.container.clientHeight || innerHeight;
    this.W = W; this.H = H; this.renderer.setSize(W, H);
    const n = this.cams.length;
    this.layout = n === 1 ? [{ x: 0, y: 0, w: W, h: H }] : [{ x: 0, y: 0, w: W / 2, h: H }, { x: W / 2, y: 0, w: W / 2, h: H }];
    this.cams.forEach((c, i) => { c.cam.aspect = this.layout[i].w / this.layout[i].h; c.cam.updateProjectionMatrix(); });
  }

  newRound() {
    this.round++;
    for (const f of this.f) {
      Object.assign(f, { x: -f.dir * START_GAP / 2, y: DECK_Y, vx: 0, vy: 0, guard: 0, block: false, swing: null, cooldown: 0, stun: 0, recoil: 0, combo: 0, fallen: false, flash: 0, spin: 0 });
      f.m.root.position.set(f.x, DECK_Y, 0); f.m.body.rotation.set(0, 0, 0);
    }
    this.phase = 'intro'; this.phaseT = 2.6; this.time = ROUND_TIME; this.lastCount = 0;
    this.hud.querySelector('.dh-round').textContent = this.round > 1 && this.f.every(f => f.score === this.roundsToWin - 1) ? 'MANCHE DÉCISIVE' : `MANCHE ${this.round}`;
    this.big(`MANCHE ${this.round}`);
    this.onEvent('round', this.round);
  }

  loop(now) {
    if (this.ended) return;
    this.raf = requestAnimationFrame(this.loop);
    let dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    if (!this.paused) { this.acc += dt; while (this.acc >= 1 / 60) { this.update(1 / 60); this.acc -= 1 / 60; } }
    this.render(dt);
  }

  update(dt) {
    if (this.phase === 'intro') {
      this.phaseT -= dt;
      const c = Math.ceil(this.phaseT);
      if (c !== this.lastCount && c <= 2 && c >= 1) { sfx.countdown(); this.big(String(c)); }
      if (this.phaseT <= 0) { this.phase = 'fight'; sfx.whistle(); this.big('EN GARDE !', 'go'); this.onEvent('go'); }
      this.lastCount = c;
      for (const f of this.f) this.readInput(f, dt, true);
      this.animate(dt);
      return;
    }
    if (this.phase === 'fight') {
      this.time -= dt;
      for (const f of this.f) { if (f.ai) this.aiThink(f, dt); else this.readInput(f, dt, false); }
      for (const f of this.f) this.tickFighter(f, dt);
      this.approach(dt);
      for (const f of this.f) if (!f.fallen && Math.abs(f.x) > PLATFORM_HALF) this.fall(f);
      if (this.time <= 0) {
        const [a, b] = this.f;
        const w = Math.abs(a.x) < Math.abs(b.x) ? a : b;
        this.big('⏱️ Temps écoulé !');
        this.endRound(w);
      }
    } else if (this.phase === 'roundEnd') {
      for (const f of this.f) this.tickFighter(f, dt);
      this.phaseT -= dt;
      if (this.phaseT <= 0) {
        const champ = this.f.find(f => f.score >= this.roundsToWin);
        if (champ) return this.finish(champ);
        this.newRound();
      }
    }
    this.animate(dt);
  }

  readInput(f, dt, introOnly) {
    if (f.ai) return;
    const inp = this.getInput(f.slot) || {};
    f.guard = clamp(normLine(+inp.g || 0), -90, 90);
    f.wantBlock = !!inp.b;
    if (f.lastN === null) f.lastN = inp.n || 0;
    if ((inp.n || 0) !== f.lastN) {
      f.lastN = inp.n || 0;
      if (!introOnly) this.startSwing(f, +inp.a || 0);
    }
    f.block = f.wantBlock && !f.swing && f.stun <= 0 && f.recoil <= 0;
  }

  aiThink(f, dt) {
    const a = f.ai, L = a.lvl, o = f.opp;
    a.guardT -= dt;
    if (a.guardT <= 0) {
      a.guardT = 0.5 + Math.random() * 1.1;
      a.block = Math.random() < L.guard;
      a.guard = [0, 90, 45, -45][Math.floor(Math.random() * 4)] + (Math.random() - 0.5) * 20;
    }
    // Lecture d'une attaque adverse
    if (o.swing && o.swing.t < 0.02 && !o.swing.read) {
      o.swing.read = true;
      if (!f.swing && f.stun <= 0 && f.recoil <= 0 && Math.random() < L.read) { a.block = true; a.guard = normLine(-o.swing.line + 90) + (Math.random() - 0.5) * 30; a.guardT = 0.6; }
    }
    f.guard = normLine(a.guard);
    f.block = a.block && !f.swing && f.stun <= 0 && f.recoil <= 0;
    // Attaque
    const dist = Math.abs(f.x - o.x);
    if (!f.swing && f.cooldown <= 0 && f.stun <= 0 && f.recoil <= 0 && dist < REACH && !o.fallen) {
      const rate = L.swing * (o.recoil > 0 || o.stun > 0 ? 3 : 1) * (a.block ? 0.5 : 1);
      if (Math.random() < rate * dt) {
        let line;
        if (o.block && Math.random() < L.smart) line = normLine(-o.guard + (Math.random() - 0.5) * 30); // vise la faille
        else line = [0, 90, 45, -45][Math.floor(Math.random() * 4)] + (Math.random() - 0.5) * 20;
        a.block = false; f.block = false;
        this.startSwing(f, line);
      }
    }
  }

  startSwing(f, line) {
    if (f.swing || f.cooldown > 0 || f.stun > 0 || f.recoil > 0 || f.fallen || this.phase !== 'fight') return;
    f.block = false;
    f.swing = { t: 0, line: normLine(line), done: false };
    f.cooldown = COOLDOWN;
    sfx.swoosh();
  }

  tickFighter(f, dt) {
    f.cooldown = Math.max(0, f.cooldown - dt);
    f.stun = Math.max(0, f.stun - dt);
    f.recoil = Math.max(0, f.recoil - dt);
    f.flash = Math.max(0, f.flash - dt);
    if (f.swing) {
      f.swing.t += dt;
      if (!f.swing.done && f.swing.t >= STRIKE) { f.swing.done = true; this.resolve(f); }
      if (f.swing && f.swing.t >= SWING_END) f.swing = null;
    }
    if (f.fallen) {
      f.vy -= 22 * dt; f.y += f.vy * dt; f.x += f.vx * dt; f.spin += dt * 6;
      if (f.y < 0.2 && !f.splashed) { f.splashed = true; this.splash(f.x); }
      return;
    }
    f.x += f.vx * dt;
    f.vx = damp(f.vx, 0, 5.5, dt);
  }

  approach(dt) {
    const [a, b] = this.f;
    if (a.fallen || b.fallen) return;
    const gap = Math.abs(b.x - a.x);
    if (gap > START_GAP + 0.05) {
      const step = Math.min((gap - START_GAP) / 2, 1.4 * dt);
      for (const f of this.f) if (f.stun <= 0 && Math.abs(f.vx) < 1.5) f.x += f.dir * step;
    } else if (gap < 1.6) {
      const push = (1.6 - gap) / 2; a.x -= a.dir * push; b.x -= b.dir * push;
    }
  }

  resolve(att) {
    const def = att.opp, line = att.swing.line;
    if (def.fallen || Math.abs(att.x - def.x) > REACH) return;
    // Choc des lames : les deux frappent en même temps
    if (def.swing && !def.swing.done && def.swing.t > 0.02) {
      def.swing = null; att.swing.done = true;
      for (const f of [att, def]) { f.recoil = 0.45; f.vx = -f.dir * 3.2; f.combo = 0; }
      sfx.clang(); this.sparks((att.x + def.x) / 2, '#fff2a8', 26);
      this.msg('CHOC !', (att.x + def.x) / 2, '#fff2a8');
      this.onEvent('clash', { a: att, b: def });
      return;
    }
    const seen = normLine(-line); // la ligne vue depuis le défenseur (gauche/droite inversées)
    const d = Math.abs(normLine(seen - def.guard));
    if (def.block && def.stun <= 0 && d > 35) {
      att.recoil = 0.75; att.combo = 0; att.vx = -att.dir * 2.2;
      def.vx = -def.dir * 1.6; def.blocks++;
      sfx.clang(); this.sparks(def.x + def.dir * 0.6, '#9fdcff', 20);
      this.msg('PARÉ !', def.x, '#9fdcff');
      this.onEvent('blocked', { att, def });
      return;
    }
    att.combo = Math.min(4, att.combo + 1); def.combo = 0;
    def.stun = 0.4; def.block = false; def.flash = 0.25;
    def.vx = -def.dir * (5.2 + att.combo * 1.7);
    att.hits++;
    sfx.thwack(); this.sparks(def.x, '#ffd84d', 14, true);
    this.msg(att.combo >= 2 ? `COMBO ×${att.combo} !` : 'TOUCHÉ !', def.x, att.combo >= 2 ? '#ffd84d' : '#fff');
    this.onEvent('hit', { att, def });
  }

  fall(f) {
    f.fallen = true; f.vy = 4; f.vx = Math.sign(f.x) * 3; f.block = false; f.swing = null;
    this.onEvent('fall', f);
    this.endRound(f.opp);
  }

  endRound(winner) {
    if (this.phase !== 'fight') return;
    this.phase = 'roundEnd'; this.phaseT = 2.8;
    winner.score++;
    this.updatePips();
    setTimeout(() => this.big(`${esc(winner.name)} gagne la manche !`, 'win'), 600);
    this.onEvent('roundWon', winner);
  }

  finish(champ) {
    this.ended = true;
    cancelAnimationFrame(this.raf);
    this.onEvent('end', { winner: champ.i, fighters: this.f.map(f => ({ name: f.name, char: f.char, human: f.human, slot: f.slot, pid: f.pid, score: f.score, hits: f.hits, blocks: f.blocks })) });
  }

  splash(x) {
    sfx.splash();
    for (let i = 0; i < 30; i++) {
      const s = glowSprite('#ffffff', 0.5 + Math.random() * 0.6);
      const a = Math.random() * Math.PI * 2, v = 2 + Math.random() * 4;
      s.position.set(x, 0.2, 0);
      this.scene.add(s);
      this.particles.push({ s, vx: Math.cos(a) * v * 0.5, vy: 5 + Math.random() * 5, vz: Math.sin(a) * v * 0.5, life: 1.2 });
    }
  }
  sparks(x, color, n, stars) {
    for (let i = 0; i < n; i++) {
      const s = stars && i % 3 === 0 ? emojiSprite('⭐', 0.5) : glowSprite(color, 0.35 + Math.random() * 0.3);
      s.position.set(x, 1.8 + Math.random() * 0.6, (Math.random() - 0.5) * 0.6);
      this.scene.add(s);
      const a = Math.random() * Math.PI * 2;
      this.particles.push({ s, vx: Math.cos(a) * 5, vy: Math.random() * 5, vz: Math.sin(a) * 5, life: 0.5 + Math.random() * 0.3 });
    }
  }

  animate(dt) {
    for (const f of this.f) {
      const m = f.m;
      m.root.position.set(f.x, f.y, 0);
      m.shadow.visible = !f.fallen;
      // posture
      let lean = 0; if (f.stun > 0) lean = -0.35; else if (f.recoil > 0) lean = -0.25; else if (f.swing) lean = 0.15;
      if (f.fallen) { m.body.rotation.x = -f.spin; }
      else m.body.rotation.x = damp(m.body.rotation.x, lean, 12, dt);
      m.torsoMat.emissive.set(f.flash > 0 ? '#ff2020' : '#000000');
      // épée
      const p = m.pivot;
      let pitch, roll = f.guard, fwd = 0.42;
      if (f.swing) {
        const t = f.swing.t / SWING_END;
        roll = f.swing.line; // ligne du coup (vue par l'attaquant)
        pitch = -1.2 + Math.min(1, t * 1.6) * 2.9;
        m.bladeMat.emissiveIntensity = 1;
      } else if (f.recoil > 0) { pitch = -1.3; m.bladeMat.emissiveIntensity = 0.2; }
      else if (f.block) { pitch = 0.1; fwd = 0.7; m.bladeMat.emissiveIntensity = 0.6; }
      else { pitch = 0.45; m.bladeMat.emissiveIntensity = 0.3; }
      p.rotation.z = damp(p.rotation.z, -roll * D2R, f.swing ? 30 : 14, dt);
      p.rotation.x = f.swing ? pitch : damp(p.rotation.x, pitch, 14, dt);
      p.position.z = damp(p.position.z, fwd, 12, dt);
    }
    for (const q of [...this.particles]) {
      q.life -= dt; q.vy -= 12 * dt;
      q.s.position.x += q.vx * dt; q.s.position.y += q.vy * dt; q.s.position.z += q.vz * dt;
      if (q.life <= 0 || q.s.position.y < -0.5) { this.scene.remove(q.s); this.particles.splice(this.particles.indexOf(q), 1); }
    }
    this.waterTex.offset.x += dt * 0.01; this.waterTex.offset.y += dt * 0.006;
  }

  render(dt) {
    const r = this.renderer; r.setScissorTest(true);
    this.cams.forEach((c, i) => {
      const vp = this.layout[i], f = c.f, o = f.opp, cam = c.cam;
      const side = this.cams.length === 2 ? 2.7 : 3.3;
      const tx = f.fallen ? f.x - f.dir * 3 : f.x - f.dir * 4.6, ty = 3.9, tz = side;
      cam.position.x = damp(cam.position.x || tx, tx, 4, dt); cam.position.y = damp(cam.position.y || ty, ty, 4, dt); cam.position.z = damp(cam.position.z || tz, tz, 4, dt);
      const lx = o.fallen ? f.x + f.dir * 2 : (f.x * 0.35 + o.x * 0.65);
      cam.lookAt(lx, 1.9, 0);
      r.setViewport(vp.x, this.H - vp.y - vp.h, vp.w, vp.h); r.setScissor(vp.x, this.H - vp.y - vp.h, vp.w, vp.h);
      r.render(this.scene, cam);
    });
    r.setScissorTest(false);
    const t = this.hud.querySelector('.dh-time');
    t.textContent = this.phase === 'fight' ? Math.ceil(this.time) : '';
    t.classList.toggle('low', this.time < 10);
  }

  status(slot) {
    const f = this.f.find(x => x.human && x.slot === slot); if (!f) return null;
    return { round: this.round, me: f.score, opp: f.opp.score, oppName: f.opp.name, oppEmoji: getChar(f.opp.char).emoji, toWin: this.roundsToWin, phase: this.phase, stun: f.stun > 0, recoil: f.recoil > 0, block: f.block, lives: this.lives };
  }

  destroy() {
    this.ended = true; cancelAnimationFrame(this.raf);
    removeEventListener('resize', this.onResize);
    this.scene.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    this.renderer.dispose(); this.renderer.domElement.remove(); this.hud.remove();
  }
}

function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
