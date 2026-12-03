// Speedly — moteur de course : physique arcade, IA, objets, écran partagé, HUD, minimap.
import * as THREE from '../../../vendor/three.module.min.js';
import { computeTrackData, buildTrackScene } from './track.js';
import { buildVehicle, labelSprite, emojiSprite, itemBoxMesh, coinMesh, snowballMesh, glowSprite } from './models.js';
import { getChar, getVehicle, combinedStats, rollItem, ITEMS, DIFFICULTIES, SLOT_COLORS, placeLabel } from '../../data.js';
import { sfx, setEngines, updateEngine, stopEngines } from '../../audio.js';
import { formatTime } from '../../profile.js';

const KART_R = 1.1;
const SPARK_COLORS = [null, '#48b6ff', '#ff9d1a', '#d65cff'];
const wrapAngle = a => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

export function computeLayout(nHumans, W, H) {
  const vps = [];
  let map;
  if (nHumans <= 1) {
    vps.push({ x: 0, y: 0, w: W, h: H });
    const s = Math.min(W, H) * 0.3; map = { x: W - s - 24, y: H / 2 - s / 2, w: s, h: s, mode: 'corner' };
  } else if (nHumans === 2) {
    vps.push({ x: 0, y: 0, w: W / 2, h: H }, { x: W / 2, y: 0, w: W / 2, h: H });
    const s = Math.min(W, H) * 0.3; map = { x: W / 2 - s / 2, y: H - s - 16, w: s, h: s, mode: 'center' };
  } else {
    const w = W / 2, h = H / 2;
    vps.push({ x: 0, y: 0, w, h }, { x: w, y: 0, w, h }, { x: 0, y: h, w, h });
    if (nHumans === 4) {
      vps.push({ x: w, y: h, w, h });
      const s = Math.min(W, H) * 0.22; map = { x: W / 2 - s / 2, y: H / 2 - s / 2, w: s, h: s, mode: 'center' };
    } else {
      map = { x: w, y: h, w, h, mode: 'quad' };
    }
  }
  return { vps, map };
}

class Kart {
  constructor(race, cfg, gridIdx) {
    this.race = race;
    Object.assign(this, cfg); // name, char, veh, human, slot, pid
    this.charDef = getChar(cfg.char); this.vehDef = getVehicle(cfg.veh);
    const st = combinedStats(cfg.char, cfg.veh);
    const diff = race.diff;
    this.st = st;
    this.maxSpeed = (24 + st.speed * 2.4) * diff.mult * (cfg.human ? 1 : diff.ai * (0.95 + Math.random() * 0.05));
    this.accel = 7 + st.accel * 2.6;
    this.turn = 1.25 + st.handling * 0.2;
    this.offFactor = 0.36 + st.offroad * 0.09;
    this.weight = 1 + st.weight * 0.35;
    this.isMoto = this.vehDef.type === 'moto';

    const tr = race.track;
    const row = Math.floor(gridIdx / 2), col = gridIdx % 2;
    const s = tr.length - 7 - row * 5.5;
    const p = tr.at(s, (col ? 1 : -1) * tr.width * 0.22);
    this.x = p.x; this.z = p.z; this.h = Math.atan2(p.tx, p.tz);
    this.y = 0; this.vy = 0; this.speed = 0; this.ex = 0; this.ez = 0;
    this.s = s; this.prevS = s; this.idx = p.idx; this.lat = 0; this.lap = 0;
    this.progress = s;
    this.steerV = 0; this.drift = { active: false, dir: 0, charge: 0, level: 0 };
    this.boostT = 0; this.spinT = 0; this.shieldT = 0; this.novaT = 0; this.shrinkT = 0;
    this.item = null; this.itemCount = 0; this.rollT = 0;
    this.coins = 0; this.coinsCollected = 0; this.driftBoosts = 0; this.hits = 0; this.distance = 0;
    this.finished = false; this.finishTime = 0; this.place = gridIdx + 1;
    this.lapStart = 0; this.bestLap = 0; this.wrongT = 0; this.offroad = false;
    this.lastItemPress = 0; this.stuckT = 0;
    this.ai = { lane: (Math.random() - 0.5) * tr.width * 0.5, laneT: 2 + Math.random() * 4, itemT: 0, driftHold: 0 };
    this.startCharge = 0;
    this.air = false; this.trick = false; this.trickT = 0; this.jumps = 0; this.prevDrift = 0; this.onRamp = null;
    this.disconnected = false;

    const accent = cfg.human ? SLOT_COLORS[cfg.slot] : '#ffffff';
    this.model = buildVehicle(this.charDef, this.vehDef, accent);
    race.scene.add(this.model.root);
    if (cfg.human) {
      this.tag = labelSprite(cfg.name, SLOT_COLORS[cfg.slot]);
      this.tag.position.y = this.isMoto ? 3.6 : 3.3;
      if (this.vehDef.id === 'monster') this.tag.position.y = 4.6;
      this.model.root.add(this.tag);
    }
    this.spinVis = 0;
  }

  get forwardX() { return Math.sin(this.h); }
  get forwardZ() { return Math.cos(this.h); }

  hit(attacker, strong = false) {
    if (this.novaT > 0 || this.finished || this.spinT > 0.3) return false;
    if (this.shieldT > 0) { this.shieldT = 0; this.race.fx(this, 'shield'); return false; }
    this.spinT = strong ? 1.6 : 1.15;
    this.speed *= 0.25;
    this.boostT = 0;
    this.drift.active = false; this.drift.charge = 0; this.drift.level = 0;
    const lost = Math.min(this.coins, 3); this.coins -= lost;
    this.vy = 6;
    if (attacker && attacker !== this) attacker.hits++;
    this.race.onKartHit(this, attacker);
    return true;
  }
}

export class Race {
  constructor({ container, trackDef, racers, difficulty = 'normal', laps = 3, events = true, getInput, onEvent }) {
    this.eventsOn = events;
    this.container = container;
    this.getInput = getInput; this.onEvent = onEvent || (() => {});
    this.diff = DIFFICULTIES[difficulty] || DIFFICULTIES.normal;
    this.laps = laps;
    this.track = computeTrackData(trackDef);
    this.humans = racers.filter(r => r.human).sort((a, b) => a.slot - b.slot);

    // Rendu
    this.renderer = new THREE.WebGLRenderer({ antialias: this.humans.length <= 2, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.humans.length > 2 ? 1 : 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'race-canvas';
    container.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    buildTrackScene(this.track, this.scene);

    // Pilotes : CPU devant, humains derrière (comme la tradition le veut)
    const cpus = racers.filter(r => !r.human);
    const order = [...cpus, ...this.humans];
    this.karts = order.map((r, i) => new Kart(this, r, i));
    this.humanKarts = this.karts.filter(k => k.human).sort((a, b) => a.slot - b.slot);

    // Caméras
    this.cams = this.humanKarts.map(k => {
      const cam = new THREE.PerspectiveCamera(72, 1, 0.1, 900);
      const fx = k.forwardX, fz = k.forwardZ;
      cam.position.set(k.x - fx * 14, 8, k.z - fz * 14);
      cam.lookAt(k.x, 1, k.z);
      return { cam, kart: k, fov: 72, orbit: 0 };
    });

    this.setupItems();
    this.buildHud();
    this.hazards = []; this.projectiles = [];
    this.grav = trackDef.gravity || 1; this.gravMult = 1; this.windMult = 1; this.evT = 16 + Math.random() * 8; this.event = null;
    this.time = 0; this.raceTime = 0; this.phase = 'countdown'; this.countdown = 3.9; this.lastCount = 4;
    this.paused = false; this.endTimer = -1; this.ended = false;
    this.inputs = new Map();

    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);
    this.resize();
    setEngines(this.humanKarts.length);
    this.last = performance.now();
    this.netT = 0; this.hudT = 0; this.mapT = 0;
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  // ---------- Objets sur la piste ----------
  setupItems() {
    const tr = this.track;
    // Tremplins
    this.ramps = [];
    const RL = 8, RH = 1.7;
    const rampTex = (() => { const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d');
      g.fillStyle = '#ffb000'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#222'; for (let i = -64; i < 64; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 8, 0); g.lineTo(i + 72, 64); g.lineTo(i + 64, 64); g.fill(); }
      const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t; })();
    for (const f of (tr.def.ramps || [])) {
      const s0 = tr.length * f, w = tr.width * 0.62;
      const shape = new THREE.Shape(); shape.moveTo(0, 0); shape.lineTo(RL, 0); shape.lineTo(RL, RH); shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false }); geo.translate(0, 0, -w / 2);
      rampTex.repeat.set(1, 1);
      const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: rampTex, emissive: tr.def.theme.night ? '#553300' : '#000' }));
      const p = tr.at(s0, 0);
      m.position.set(p.x, 0.03, p.z); m.rotation.y = Math.atan2(-p.tz, p.tx);
      this.scene.add(m);
      this.ramps.push({ s0, len: RL, h: RH, half: w / 2 });
    }
    // Obstacles qui traversent la piste
    this.crossers = (tr.def.crossers || []).map((c, i) => {
      const size = c.size || 2.2;
      const sp = emojiSprite(c.emoji, size);
      const sh = new THREE.Mesh(new THREE.CircleGeometry(size * 0.4, 12), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.3, depthWrite: false }));
      sh.rotation.x = -Math.PI / 2;
      this.scene.add(sp, sh);
      return { ...c, size, s: tr.length * c.f, sp, sh, phase: i * 1.7, x: 0, z: 0, y: 0 };
    });
    this.meteors = [];
    this.boxes = [];
    for (const f of [0.17, 0.46, 0.7, 0.9]) {
      for (const lf of [-0.32, -0.11, 0.11, 0.32]) {
        const p = tr.at(tr.length * f, lf * tr.width);
        const m = itemBoxMesh(); m.position.set(p.x, 1.2, p.z); this.scene.add(m);
        this.boxes.push({ x: p.x, z: p.z, mesh: m, t: 0 });
      }
    }
    this.coinsOnTrack = [];
    for (const f of [0.08, 0.27, 0.38, 0.6, 0.82]) {
      const lat = (Math.sin(f * 40) * 0.3) * tr.width;
      for (let i = 0; i < 5; i++) {
        const p = tr.at(tr.length * f + i * 3.2, lat);
        const m = coinMesh(); m.position.set(p.x, 1, p.z); this.scene.add(m);
        this.coinsOnTrack.push({ x: p.x, z: p.z, mesh: m, t: 0 });
      }
    }
  }

  // ---------- HUD (DOM) ----------
  buildHud() {
    this.hudRoot = document.createElement('div'); this.hudRoot.className = 'hud-root';
    this.container.appendChild(this.hudRoot);
    this.huds = this.humanKarts.map(k => {
      const el = document.createElement('div'); el.className = 'hud-vp';
      el.style.setProperty('--slot', SLOT_COLORS[k.slot]);
      el.innerHTML = `
        <div class="hud-tl"><div class="hud-name">${escapeHtml(k.name)}</div><div class="hud-lap"></div><div class="hud-time"></div></div>
        <div class="hud-tr"><div class="hud-item"><span></span><b></b></div></div>
        <div class="hud-bl"><div class="hud-coins">🪙 <span>0</span></div></div>
        <div class="hud-br"><div class="hud-place"></div></div>
        <div class="hud-msg"></div>
        <div class="hud-big"></div>`;
      this.hudRoot.appendChild(el);
      return { el, lap: el.querySelector('.hud-lap'), time: el.querySelector('.hud-time'), item: el.querySelector('.hud-item span'), itemN: el.querySelector('.hud-item b'), itemBox: el.querySelector('.hud-item'), coins: el.querySelector('.hud-coins span'), place: el.querySelector('.hud-place'), msg: el.querySelector('.hud-msg'), big: el.querySelector('.hud-big'), msgT: 0, kart: k };
    });
    this.countEl = document.createElement('div'); this.countEl.className = 'hud-countdown';
    this.hudRoot.appendChild(this.countEl);
    this.flashEl = document.createElement('div'); this.flashEl.className = 'hud-flash';
    this.hudRoot.appendChild(this.flashEl);
    this.mapCanvas = document.createElement('canvas'); this.mapCanvas.className = 'hud-map';
    this.hudRoot.appendChild(this.mapCanvas);
    this.standEl = document.createElement('div'); this.standEl.className = 'hud-standings';
    this.hudRoot.appendChild(this.standEl);
  }

  resize() {
    const W = this.container.clientWidth || window.innerWidth, H = this.container.clientHeight || window.innerHeight;
    this.W = W; this.H = H;
    this.renderer.setSize(W, H);
    this.layout = computeLayout(this.humanKarts.length, W, H);
    this.layout.vps.forEach((vp, i) => {
      const c = this.cams[i]; c.cam.aspect = vp.w / vp.h; c.cam.updateProjectionMatrix();
      const el = this.huds[i].el;
      Object.assign(el.style, { left: vp.x + 'px', top: vp.y + 'px', width: vp.w + 'px', height: vp.h + 'px' });
      el.style.fontSize = Math.max(11, Math.min(vp.w / 38, vp.h / 22)) + 'px';
      // éloigne les infos du coin occupé par la minimap centrale
      const m = this.layout.map, n = this.humanKarts.length;
      el.style.setProperty('--mh', (m.mode === 'center' ? m.w / 2 + 8 : 0) + 'px');
      el.dataset.near = m.mode !== 'center' ? '' : n === 2 ? (i === 0 ? 'br' : 'bl') : ['br', 'bl', 'tr', 'tl'][i];
    });
    const m = this.layout.map;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    Object.assign(this.mapCanvas.style, { left: m.x + 'px', top: m.y + 'px', width: m.w + 'px', height: m.h + 'px' });
    this.mapCanvas.className = 'hud-map ' + m.mode;
    this.mapCanvas.width = m.w * dpr; this.mapCanvas.height = m.h * dpr; this.mapDpr = dpr;
    this.standEl.style.display = m.mode === 'quad' ? 'block' : 'none';
    if (m.mode === 'quad') Object.assign(this.standEl.style, { left: (m.x + m.w * 0.64) + 'px', top: (m.y + 16) + 'px', fontSize: Math.max(12, m.h / 22) + 'px' });
    this.prepareMap();
  }

  prepareMap() {
    const m = this.layout.map, b = this.track.bounds, dpr = this.mapDpr;
    const quad = m.mode === 'quad';
    const areaW = (quad ? m.w * 0.62 : m.w) * dpr, areaH = m.h * dpr, pad = 14 * dpr;
    const sc = Math.min((areaW - pad * 2) / (b.maxX - b.minX), (areaH - pad * 2) / (b.maxZ - b.minZ));
    const ox = (areaW - (b.maxX - b.minX) * sc) / 2, oz = (areaH - (b.maxZ - b.minZ) * sc) / 2;
    this.mapTf = (x, z) => [ox + (x - b.minX) * sc, oz + (b.maxZ - z) * sc];
    const off = document.createElement('canvas'); off.width = this.mapCanvas.width; off.height = this.mapCanvas.height;
    const g = off.getContext('2d');
    g.lineJoin = 'round'; g.lineCap = 'round';
    const path = () => { g.beginPath(); this.track.samples.forEach((p, i) => { const [x, y] = this.mapTf(p.x, p.z); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); };
    path(); g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = Math.max(8, this.track.width * sc * 1.25 + 4 * dpr); g.stroke();
    path(); g.strokeStyle = 'rgba(255,255,255,0.92)'; g.lineWidth = Math.max(5, this.track.width * sc * 0.9); g.stroke();
    const p0 = this.track.samples[0];
    const [sx, sy] = this.mapTf(p0.x + p0.nx * 9, p0.z + p0.nz * 9), [ex, ey] = this.mapTf(p0.x - p0.nx * 9, p0.z - p0.nz * 9);
    g.strokeStyle = '#ff3b5c'; g.lineWidth = 3 * dpr; g.beginPath(); g.moveTo(sx, sy); g.lineTo(ex, ey); g.stroke();
    this.mapBg = off;
  }

  drawMap() {
    const g = this.mapCanvas.getContext('2d'), dpr = this.mapDpr;
    g.clearRect(0, 0, this.mapCanvas.width, this.mapCanvas.height);
    g.drawImage(this.mapBg, 0, 0);
    const sorted = [...this.karts].sort((a, b) => (a.human - b.human) || (b.place - a.place));
    for (const k of sorted) {
      const [x, y] = this.mapTf(k.x, k.z);
      if (k.human) {
        const r = 9 * dpr;
        g.fillStyle = SLOT_COLORS[k.slot]; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#fff'; g.lineWidth = 2.5 * dpr; g.stroke();
        g.font = `${Math.round(11 * dpr)}px "Apple Color Emoji","Segoe UI Emoji",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(k.charDef.emoji, x, y + dpr);
      } else {
        g.fillStyle = k.charDef.color; g.beginPath(); g.arc(x, y, 5 * dpr, 0, Math.PI * 2); g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 1.5 * dpr; g.stroke();
      }
    }
    for (const p of this.projectiles) { const [x, y] = this.mapTf(p.x, p.z); g.fillStyle = p.type === 'fusee' ? '#ff3b3b' : '#9fdcff'; g.fillRect(x - 3 * dpr, y - 3 * dpr, 6 * dpr, 6 * dpr); }
  }

  // ---------- Boucle ----------
  loop(now) {
    if (this.ended) return;
    this.raf = requestAnimationFrame(this.loop);
    let dt = (now - this.last) / 1000; this.last = now;
    if (dt > 0.1) dt = 0.1;
    if (!this.paused) {
      // sous-pas pour stabilité
      const steps = dt > 0.034 ? 2 : 1;
      for (let i = 0; i < steps; i++) this.update(dt / steps);
    }
    this.render(dt);
  }

  update(dt) {
    this.time += dt;
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      const c = Math.ceil(this.countdown);
      if (c !== this.lastCount && c <= 3 && c >= 1) { sfx.countdown(); this.showCount(String(c)); this.onEvent('count', c); }
      if (c !== this.lastCount && c <= 0) { sfx.go(); this.showCount('GO !'); this.onEvent('go'); this.phase = 'race'; this.startBoosts(); }
      this.lastCount = c;
      for (const k of this.humanKarts) {
        const inp = this.readInput(k);
        if (inp.gas && this.countdown < 1.6) k.startCharge += dt; else if (!inp.gas) k.startCharge = 0;
      }
      this.updateVisuals(dt);
      return;
    }
    if (this.phase === 'race' || this.phase === 'ending') this.raceTime += dt;

    for (const k of this.karts) {
      const inp = k.human && !k.disconnected && !k.finished ? this.readInput(k) : this.aiInput(k, dt);
      this.physics(k, inp, dt);
    }
    this.collideKarts();
    this.updateProjectiles(dt);
    this.updatePickups(dt);
    this.updateHazards(dt);
    if (this.phase === 'race' && this.eventsOn) this.updateEvents(dt);
    this.rank();

    if (this.phase === 'race' && this.humanKarts.every(k => k.finished)) {
      this.phase = 'ending'; this.endTimer = 3.5;
    }
    if (this.phase === 'ending') {
      this.endTimer -= dt;
      if (this.endTimer <= 0) this.finishRace();
    }
    this.updateVisuals(dt);
  }

  startBoosts() {
    for (const k of this.humanKarts) {
      if (k.startCharge > 0.15 && k.startCharge < 1.3) { k.boostT = 1.2; k.speed = k.maxSpeed * 0.8; this.message(k, 'Départ canon ! 🚀'); sfx.boost(); }
    }
    for (const k of this.karts) if (!k.human && Math.random() < 0.5) { k.boostT = 0.8; }
  }

  readInput(k) {
    const inp = this.getInput(k.slot) || { steer: 0, gas: 0, brake: 0, drift: 0, item: 0 };
    return inp;
  }

  aiInput(k, dt) {
    const tr = this.track, a = k.ai;
    a.laneT -= dt;
    if (a.laneT <= 0) { a.laneT = 2 + Math.random() * 4; a.lane = (Math.random() - 0.5) * tr.width * 0.55; }
    const look = 9 + Math.abs(k.speed) * 0.42;
    const p = tr.at(k.s + look, a.lane);
    const desired = Math.atan2(p.x - k.x, p.z - k.z);
    const diff = wrapAngle(desired - k.h);
    let steer = clamp(-diff * 2.6, -1, 1);
    const ahead = tr.samples[(k.idx + Math.round(look / tr.segLen)) % tr.n];
    const sharp = Math.abs(ahead.curv);
    let drift = 0;
    if (sharp > 0.22 && k.speed > 20) a.driftHold = 0.9;
    a.driftHold -= dt;
    if (a.driftHold > 0 && Math.abs(steer) > 0.25) drift = 1;
    // Objets
    let item = k.lastItemPress;
    if (k.item && !k.rollT) {
      a.itemT += dt;
      const behind = this.karts.find(o => o !== k && o.place === k.place + 1);
      const wantDrop = k.item === 'banane' ? (behind && Math.abs(behind.progress - k.progress) < 25) || a.itemT > 6 : a.itemT > 1.5 + Math.random() * 2;
      if (wantDrop) { item = k.lastItemPress + 1; a.itemT = 0; }
    }
    // Élastique : les CPU restent dans le coup
    const best = Math.max(...this.humanKarts.map(h => h.progress));
    const gap = k.progress - best;
    k.rubber = gap > 120 ? 0.9 : gap < -150 ? 1.1 : gap < -60 ? 1.05 : 1;
    if (k.finished) { steer = clamp(-diff * 2, -1, 1); return { steer, gas: 0.7, brake: 0, drift: 0, item: k.lastItemPress }; }
    return { steer, gas: 1, brake: 0, drift, item };
  }

  physics(k, inp, dt) {
    const tr = this.track;
    // Lissage du volant
    k.steerV = damp(k.steerV, clamp(inp.steer || 0, -1, 1), 14, dt);
    const steer = k.steerV;

    // Objet
    if ((inp.item || 0) > k.lastItemPress) { k.lastItemPress = inp.item; if (!k.spinT) this.useItem(k); }
    else if ((inp.item || 0) < k.lastItemPress) k.lastItemPress = inp.item || 0;

    k.boostT = Math.max(0, k.boostT - dt);
    k.shieldT = Math.max(0, k.shieldT - dt);
    k.novaT = Math.max(0, k.novaT - dt);
    k.shrinkT = Math.max(0, k.shrinkT - dt);
    if (k.rollT > 0) { k.rollT -= dt; if (k.rollT <= 0) { k.rollT = 0; this.onEvent('itemReady', k); } }

    // Vertical
    // Tremplins : on monte la rampe puis on s'envole
    if (k.y <= 0.05 || k.onRamp) {
      let on = null;
      for (const r of this.ramps) {
        let ds = k.s - r.s0; if (ds < -this.track.length / 2) ds += this.track.length;
        if (ds >= 0 && ds <= r.len && Math.abs(k.lat) < r.half && k.speed > 3) { on = r; k.y = r.h * ds / r.len; k.vy = 0; break; }
      }
      if (!on && k.onRamp && k.speed > 8) {
        k.vy = (5.5 + k.speed * 0.16) * Math.pow(this.grav * this.gravMult, 0.25);
        k.air = true; k.trickT = 0.55; k.jumps++;
        if (k.human) sfx.jump();
      }
      k.onRamp = on;
    }
    if (!k.onRamp) { k.vy -= 28 * dt * this.grav * this.gravMult; k.y += k.vy * dt; }
    // Figure en l'air (appuyer sur DÉRAPE juste après le saut) = turbo à l'atterrissage
    if (k.air) {
      k.trickT -= dt;
      if (k.trickT > 0 && !k.trick && inp.drift && !k.prevDrift) { k.trick = true; k.trickSpin = 0; if (k.human) this.message(k, 'Figure ! ✨', 0.8); }
      if (!k.human && k.trickT > 0.3 && !k.trick && Math.random() < 0.5) k.trick = true;
    }
    if (k.y <= 0 && !k.onRamp) {
      if (k.air) {
        k.air = false;
        if (k.trick) { k.boostT = Math.max(k.boostT, 1.0); if (k.human) sfx.miniTurbo(); }
        k.trick = false;
      }
      k.y = 0; k.vy = Math.max(0, k.vy);
    }
    k.prevDrift = inp.drift ? 1 : 0;

    const offroad = Math.abs(k.lat) > tr.half + 1.4;
    k.offroad = offroad;
    let target = k.maxSpeed * (1 + k.coins * 0.01) * (k.rubber || 1) * this.windMult;
    if (offroad && k.boostT <= 0 && k.novaT <= 0 && k.y < 0.3) target *= k.offFactor;
    if (k.shrinkT > 0) target *= 0.7;
    if (k.novaT > 0) target *= 1.15;
    const boosting = k.boostT > 0;
    if (boosting) target = k.maxSpeed * 1.38;

    if (k.spinT > 0) {
      k.spinT -= dt; k.spinVis += dt * 14;
      k.speed = damp(k.speed, 0, 3, dt);
    } else if (boosting) {
      k.speed = Math.min(target, k.speed + 60 * dt);
    } else if (inp.brake && !inp.gas) {
      if (k.speed > 0) k.speed -= 38 * dt; else k.speed = Math.max(-9, k.speed - 12 * dt);
    } else if (inp.gas) {
      const g = typeof inp.gas === 'number' ? inp.gas : 1;
      if (k.speed < target * g) k.speed += k.accel * dt * (k.speed < target * 0.5 ? 1.25 : 0.75) * (inp.brake ? 0.3 : 1);
      else k.speed = damp(k.speed, target * g, 1.6, dt);
    } else {
      k.speed = damp(k.speed, 0, 0.8, dt);
      if (Math.abs(k.speed) < 0.3) k.speed = 0;
    }
    if (k.speed > target && !boosting) k.speed = damp(k.speed, target, 2.2, dt);

    // Dérapage
    const d = k.drift;
    if (k.spinT <= 0) {
      if (!d.active && inp.drift && Math.abs(steer) > 0.2 && k.speed > 13 && k.y < 0.2) {
        d.active = true; d.dir = Math.sign(steer); d.charge = 0; d.level = 0; k.vy = 4.5;
      }
      if (d.active && (!inp.drift || k.speed < 9)) {
        if (d.level > 0) {
          k.boostT = Math.max(k.boostT, [0, 0.7, 1.15, 1.7][d.level]);
          k.driftBoosts++;
          if (k.human) sfx.miniTurbo();
        }
        d.active = false; d.charge = 0; d.level = 0;
      }
    }
    let turnRate;
    const sf = clamp(Math.abs(k.speed) / 10, 0, 1) * (1 - 0.22 * clamp(Math.abs(k.speed) / k.maxSpeed, 0, 1.3));
    if (d.active) {
      const inner = (steer * d.dir + 1) / 2; // 0 = contre-braquage, 1 = braquage serré
      const base = k.isMoto ? 0.62 : 0.5;
      turnRate = d.dir * k.turn * (base + 0.68 * inner) * 1.05;
      d.charge += dt * (0.55 + 0.75 * inner);
      const lvl = d.charge > 3.1 ? 3 : d.charge > 1.9 ? 2 : d.charge > 0.9 ? 1 : 0;
      d.level = lvl;
    } else {
      turnRate = k.turn * steer * sf;
    }
    if (k.spinT > 0) turnRate = 0;
    if (k.air) turnRate *= 0.4;
    k.h -= turnRate * dt * (k.speed < 0 ? -1 : 1);

    // Déplacement
    const slip = d.active ? d.dir * (k.isMoto ? 0.12 : 0.22) : 0;
    const mh = k.h + slip;
    const ox = k.x, oz = k.z;
    k.x += (Math.sin(mh) * k.speed + k.ex) * dt;
    k.z += (Math.cos(mh) * k.speed + k.ez) * dt;
    k.ex = damp(k.ex, 0, 4, dt); k.ez = damp(k.ez, 0, 4, dt);
    k.distance += Math.hypot(k.x - ox, k.z - oz);

    // Projection sur la piste + murs
    const pr = tr.project(k.x, k.z, k.idx);
    k.idx = pr.idx; k.lat = pr.lat;
    const lim = tr.wall - KART_R;
    if (Math.abs(pr.lat) > lim) {
      const sg = Math.sign(pr.lat), over = Math.abs(pr.lat) - lim;
      k.x -= pr.sample.nx * sg * over; k.z -= pr.sample.nz * sg * over;
      const into = (Math.sin(k.h) * pr.sample.nx + Math.cos(k.h) * pr.sample.nz) * sg;
      if (into > 0.15) {
        k.speed *= 1 - 0.55 * into;
        // réaligne le véhicule le long du mur
        const along = Math.atan2(pr.sample.tx, pr.sample.tz);
        const back = Math.atan2(-pr.sample.tx, -pr.sample.tz);
        const tgt = Math.abs(wrapAngle(along - k.h)) < Math.PI / 2 ? along : back;
        k.h += wrapAngle(tgt - k.h) * 0.35;
        k.ex -= pr.sample.nx * sg * 4; k.ez -= pr.sample.nz * sg * 4;
        if (k.human && into > 0.4) sfx.bump();
      }
      k.lat = sg * lim;
    }

    // Tours
    const s = pr.s, L = tr.length;
    const ds = s - k.prevS;
    if (ds < -L / 2) this.crossLine(k, 1);
    else if (ds > L / 2) k.lap--;
    k.prevS = s; k.s = s;
    k.progress = k.lap * L + s;

    // Contresens
    const fwdDot = Math.sin(k.h) * pr.sample.tx + Math.cos(k.h) * pr.sample.tz;
    if (fwdDot < -0.35 && k.speed > 2 && !k.finished) k.wrongT += dt; else k.wrongT = Math.max(0, k.wrongT - dt * 2);

    // Bloqué ? (IA uniquement) -> replacement
    if (!k.human || k.disconnected) {
      if (this.phase !== 'countdown' && Math.abs(k.speed) < 2 && k.spinT <= 0) k.stuckT += dt; else k.stuckT = 0;
      if (k.stuckT > 2.5 || k.wrongT > 2.5) this.respawn(k);
    }

    // Plaques de boost
    for (const bp of tr.boostPads) {
      if (Math.abs(bp.x - k.x) < 2.6 && Math.abs(bp.z - k.z) < 2.6) { if (k.boostT < 0.2 && k.human) sfx.boost(); k.boostT = Math.max(k.boostT, 1.0); }
    }
  }

  respawn(k) {
    const p = this.track.at(k.s, 0);
    k.x = p.x; k.z = p.z; k.h = Math.atan2(p.tx, p.tz); k.speed = 5; k.stuckT = 0; k.wrongT = 0; k.lat = 0;
  }

  crossLine(k, dir) {
    k.lap += dir;
    if (k.lap < 1) return;
    if (k.lap > 1) {
      const lt = this.raceTime - k.lapStart;
      if (!k.bestLap || lt < k.bestLap) k.bestLap = lt;
    }
    k.lapStart = this.raceTime;
    if (k.lap > this.laps && !k.finished) {
      k.finished = true; k.finishTime = this.raceTime;
      k.drift.active = false;
      if (k.human) { sfx.finish(); this.onEvent('finished', k); }
      return;
    }
    if (k.human && k.lap > 1) {
      if (k.lap === this.laps) { this.message(k, 'TOUR FINAL !', 2.5); sfx.finalLap(); }
      else { this.message(k, `TOUR ${k.lap}/${this.laps}`, 1.6); sfx.lap(); }
      this.onEvent('lap', k);
    }
  }

  collideKarts() {
    const ks = this.karts;
    for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
      const a = ks[i], b = ks[j];
      const dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz, R = KART_R * 2;
      if (d2 > R * R || d2 < 1e-6) continue;
      const d = Math.sqrt(d2), nx = dx / d, nz = dz / d, over = R - d;
      if (a.novaT > 0 && b.novaT <= 0) { b.hit(a); continue; }
      if (b.novaT > 0 && a.novaT <= 0) { a.hit(b); continue; }
      const wa = b.weight / (a.weight + b.weight), wb = a.weight / (a.weight + b.weight);
      a.x -= nx * over * wa; a.z -= nz * over * wa;
      b.x += nx * over * wb; b.z += nz * over * wb;
      const push = 7;
      a.ex -= nx * push * wa; a.ez -= nz * push * wa;
      b.ex += nx * push * wb; b.ez += nz * push * wb;
      if ((a.human || b.human) && Math.random() < 0.3) sfx.bump();
    }
  }

  // ---------- Objets ----------
  useItem(k) {
    if (!k.item || k.rollT > 0) return;
    const type = k.item;
    k.itemCount--;
    if (k.itemCount <= 0) { k.item = null; k.itemCount = 0; }
    const fx = k.forwardX, fz = k.forwardZ;
    switch (type) {
      case 'turbo': case 'turbo3': k.boostT = Math.max(k.boostT, 1.3); if (k.human) sfx.boost(); break;
      case 'banane': {
        const m = emojiSprite('🍌', 1.6);
        const h = { type: 'banane', x: k.x - fx * 2.8, z: k.z - fz * 2.8, owner: k, t: 0, mesh: m };
        m.position.set(h.x, 0.7, h.z); this.scene.add(m); this.hazards.push(h);
        if (this.hazards.length > 24) this.removeHazard(this.hazards[0]);
        if (k.human) sfx.throw();
        break;
      }
      case 'neige': {
        const m = snowballMesh();
        const sp = Math.max(55, k.speed + 30);
        const p = { type: 'neige', x: k.x + fx * 2.5, z: k.z + fz * 2.5, vx: fx * sp, vz: fz * sp, owner: k, t: 0, ttl: 5, mesh: m, idx: k.idx, bounces: 4 };
        m.position.set(p.x, 0.8, p.z); this.scene.add(m); this.projectiles.push(p);
        if (k.human) sfx.throw();
        break;
      }
      case 'fusee': {
        const target = this.karts.find(o => o.place === k.place - 1 && !o.finished) || null;
        const m = emojiSprite('🚀', 2);
        const p = { type: 'fusee', x: k.x + fx * 2.5, z: k.z + fz * 2.5, s: k.s + 2.5, lat: k.lat, owner: k, target, t: 0, ttl: 10, mesh: m, idx: k.idx, lapS: k.progress + 2.5 };
        const glow = glowSprite('#ff6a1a', 2.2); m.add(glow);
        m.position.set(p.x, 1.2, p.z); this.scene.add(m); this.projectiles.push(p);
        if (k.human) sfx.throw();
        break;
      }
      case 'bouclier': k.shieldT = 10; break;
      case 'nova': k.novaT = 7; k.boostT = Math.max(k.boostT, 0.6); if (k.human) sfx.boost(); break;
      case 'orage': {
        sfx.thunder();
        this.flashEl.classList.remove('on'); void this.flashEl.offsetWidth; this.flashEl.classList.add('on');
        for (const o of this.karts) if (o !== k && o.place < k.place && !o.finished) { if (o.hit(k)) o.shrinkT = 4; }
        break;
      }
      case 'aimant': { k.coins = Math.min(10, k.coins + 5); k.coinsCollected += 5; if (k.human) sfx.coin(); break; }
    }
    this.onEvent('itemUsed', k);
  }

  removeHazard(h) { this.scene.remove(h.mesh); this.hazards.splice(this.hazards.indexOf(h), 1); }
  removeProj(p) { this.scene.remove(p.mesh); this.projectiles.splice(this.projectiles.indexOf(p), 1); }

  updateProjectiles(dt) {
    const tr = this.track;
    for (const h of [...this.hazards]) {
      h.t += dt;
      for (const k of this.karts) {
        if (h.owner === k && h.t < 0.5) continue;
        if ((k.x - h.x) ** 2 + (k.z - h.z) ** 2 < 2.0 ** 2) { k.hit(h.owner); this.removeHazard(h); break; }
      }
    }
    for (const p of [...this.projectiles]) {
      p.t += dt;
      if (p.t > p.ttl) { this.removeProj(p); continue; }
      if (p.type === 'neige') {
        p.x += p.vx * dt; p.z += p.vz * dt;
        const pr = tr.project(p.x, p.z, p.idx); p.idx = pr.idx;
        if (Math.abs(pr.lat) > tr.wall - 0.6) {
          const n = pr.sample, sg = Math.sign(pr.lat);
          const vn = p.vx * n.nx + p.vz * n.nz;
          if (vn * sg > 0) { p.vx -= 2 * vn * n.nx; p.vz -= 2 * vn * n.nz; }
          p.x -= n.nx * sg * (Math.abs(pr.lat) - tr.wall + 0.6); p.z -= n.nz * sg * (Math.abs(pr.lat) - tr.wall + 0.6);
          if (--p.bounces < 0) { this.removeProj(p); continue; }
        }
        p.mesh.rotation.x += dt * 10;
      } else if (p.type === 'fusee') {
        const tg = p.target;
        const speed = 78;
        if (tg && !tg.finished && Math.hypot(tg.x - p.x, tg.z - p.z) < 16) {
          const dx = tg.x - p.x, dz = tg.z - p.z, d = Math.hypot(dx, dz) || 1;
          p.x += dx / d * speed * dt; p.z += dz / d * speed * dt;
          const pr = tr.project(p.x, p.z, p.idx); p.idx = pr.idx; p.s = pr.s; p.lat = pr.lat;
        } else {
          p.s += speed * dt;
          if (tg) p.lat = damp(p.lat, tg.lat, 2, dt); else p.lat = damp(p.lat, 0, 1, dt);
          const q = tr.at(p.s, p.lat); p.x = q.x; p.z = q.z; p.idx = q.idx;
        }
      }
      p.mesh.position.set(p.x, p.type === 'fusee' ? 1.2 : 0.8, p.z);
      // impacts
      for (const k of this.karts) {
        if (k === p.owner && p.t < 0.6) continue;
        if ((k.x - p.x) ** 2 + (k.z - p.z) ** 2 < 2.1 ** 2) {
          k.hit(p.owner, p.type === 'fusee');
          this.removeProj(p);
          break;
        }
      }
      if (!this.projectiles.includes(p)) continue;
      for (const h of [...this.hazards]) {
        if ((h.x - p.x) ** 2 + (h.z - p.z) ** 2 < 2.2 ** 2) { this.removeHazard(h); this.removeProj(p); break; }
      }
    }
  }

  updatePickups(dt) {
    const n = this.karts.length;
    for (const b of this.boxes) {
      if (b.t > 0) { b.t -= dt; b.mesh.visible = b.t <= 0; if (b.t <= 0) b.mesh.scale.setScalar(0.1); continue; }
      for (const k of this.karts) {
        if ((k.x - b.x) ** 2 + (k.z - b.z) ** 2 < 2.3 ** 2) {
          b.t = 3.5; b.mesh.visible = false;
          if (!k.item && !k.rollT) {
            k.item = rollItem((k.place - 1) / Math.max(1, n - 1));
            k.itemCount = ITEMS[k.item].count || 1;
            k.rollT = k.human ? 1.1 : 0.5;
            if (k.human) { sfx.item(); this.onEvent('itemRoll', k); }
          }
          break;
        }
      }
    }
    for (const c of this.coinsOnTrack) {
      if (c.t > 0) { c.t -= dt; c.mesh.visible = c.t <= 0; continue; }
      for (const k of this.karts) {
        if ((k.x - c.x) ** 2 + (k.z - c.z) ** 2 < 2.0 ** 2) {
          c.t = 9; c.mesh.visible = false;
          k.coins = Math.min(10, k.coins + 1); k.coinsCollected++;
          if (k.human) sfx.coin();
          break;
        }
      }
    }
  }

  rank() {
    const sorted = [...this.karts].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1; if (b.finished) return 1;
      return b.progress - a.progress;
    });
    sorted.forEach((k, i) => k.place = i + 1);
    this.sorted = sorted;
  }

  // ---------- Obstacles, chutes d'objets ----------
  updateHazards(dt) {
    const tr = this.track, t = this.time;
    for (const c of this.crossers) {
      const lat = Math.sin(t * Math.PI * 2 / c.period + c.phase) * (tr.wall - 1.5);
      const p = tr.at(c.s, lat);
      c.x = p.x; c.z = p.z;
      c.y = c.fly ? 2.2 + Math.sin(t * 3 + c.phase) * 0.6 : c.size * 0.45 + Math.abs(Math.sin(t * 6 + c.phase)) * 0.4;
      c.sp.position.set(c.x, c.y, c.z); c.sh.position.set(c.x, 0.05, c.z);
      if (c.roll) c.sp.material.rotation = -lat * 0.4;
      for (const k of this.karts) {
        if (k.y > c.y + c.size * 0.3) continue; // on peut sauter par-dessus
        if ((k.x - c.x) ** 2 + (k.z - c.z) ** 2 < (c.size * 0.45 + 1) ** 2) { if (k.hit(null)) { k.ex += (k.x - c.x) * 2; k.ez += (k.z - c.z) * 2; } }
      }
    }
    for (const mt of [...this.meteors]) {
      mt.t -= dt;
      if (mt.t > 0) { mt.ring.material.opacity = 0.35 + Math.sin(this.time * 20) * 0.2; mt.sp.position.y = Math.max(1, mt.t * 30); continue; }
      if (!mt.hitDone) {
        mt.hitDone = true; sfx.bump();
        for (const k of this.karts) if (k.y < 2 && (k.x - mt.x) ** 2 + (k.z - mt.z) ** 2 < 3.4 ** 2) k.hit(null, true);
        this.scene.remove(mt.ring); mt.sp.position.y = 1;
      }
      if (mt.t < -0.8) { this.scene.remove(mt.sp); this.meteors.splice(this.meteors.indexOf(mt), 1); }
    }
  }
  dropMeteor() {
    const tr = this.track;
    const k = this.karts[Math.floor(Math.random() * this.karts.length)];
    const p = tr.at(k.s + 25 + Math.random() * 60, (Math.random() - 0.5) * tr.width * 0.8);
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.4, 3.4, 24), new THREE.MeshBasicMaterial({ color: '#ff2b2b', transparent: true, opacity: 0.5, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(p.x, 0.08, p.z);
    const sp = emojiSprite(tr.def.meteor || '☄️', 3); sp.position.set(p.x, 40, p.z);
    this.scene.add(ring, sp);
    this.meteors.push({ x: p.x, z: p.z, t: 1.4, ring, sp });
  }

  // ---------- Événements aléatoires ----------
  updateEvents(dt) {
    const ev = this.event;
    if (ev) {
      ev.t -= dt;
      if (ev.type === 'meteors') { ev.next -= dt; if (ev.next <= 0) { ev.next = 0.45 + Math.random() * 0.4; this.dropMeteor(); } }
      if (ev.t <= 0) this.endEvent();
      return;
    }
    this.evT -= dt;
    if (this.evT <= 0) { this.evT = 24 + Math.random() * 14; this.startEvent(); }
  }
  startEvent() {
    const tr = this.track;
    const pool = ['coins', 'items', 'fog', 'wind', 'meteors', 'meteors', 'lowgrav', 'turbo'];
    const type = pool[Math.floor(Math.random() * pool.length)];
    const names = { coins: 'Pluie de pièces 🪙', items: 'Festival d\'objets 🎁', fog: 'Brouillard soudain 🌫️', wind: 'Vent arrière 💨', meteors: tr.def.meteorName || 'Pluie de météores ☄️', lowgrav: 'Apesanteur 🪐', turbo: 'Turbo pour tous ⚡' };
    const ev = this.event = { type, t: 10, next: 0 };
    if (type === 'coins') {
      ev.t = 1; const lead = this.sorted ? this.sorted[0] : this.karts[0];
      for (let i = 0; i < 36; i++) {
        const p = tr.at((lead.s + 30 + i * 18) % tr.length, (Math.random() - 0.5) * tr.width * 0.8);
        const m = coinMesh(); m.position.set(p.x, 1, p.z); this.scene.add(m);
        this.coinsOnTrack.push({ x: p.x, z: p.z, mesh: m, t: 0, temp: true });
      }
    } else if (type === 'items') {
      ev.t = 1;
      for (const k of this.karts) if (!k.item && !k.rollT && !k.finished) { k.item = rollItem((k.place - 1) / Math.max(1, this.karts.length - 1)); k.itemCount = ITEMS[k.item].count || 1; k.rollT = k.human ? 1.1 : 0.5; }
      sfx.item();
    } else if (type === 'fog') {
      ev.t = 12; this.fogSave = [this.scene.fog.near, this.scene.fog.far]; this.scene.fog.near = 8; this.scene.fog.far = 55;
    } else if (type === 'wind') { this.windMult = 1.12; }
    else if (type === 'lowgrav') { ev.t = 12; this.gravMult = 0.45; }
    else if (type === 'turbo') { ev.t = 1; for (const k of this.karts) k.boostT = Math.max(k.boostT, 1.5); }
    else if (type === 'meteors') { ev.t = 9; }
    sfx.event();
    for (const k of this.humanKarts) this.message(k, '⚡ ' + names[type], 2.6);
    this.onEvent('event', names[type]);
  }
  endEvent() {
    const ev = this.event; this.event = null;
    if (ev.type === 'fog' && this.fogSave) { this.scene.fog.near = this.fogSave[0]; this.scene.fog.far = this.fogSave[1]; }
    if (ev.type === 'wind') this.windMult = 1;
    if (ev.type === 'lowgrav') this.gravMult = 1;
    if (ev.type === 'coins') setTimeout(() => {
      for (const c of [...this.coinsOnTrack]) if (c.temp) { this.scene.remove(c.mesh); this.coinsOnTrack.splice(this.coinsOnTrack.indexOf(c), 1); }
    }, 25000);
  }

  onKartHit(k, attacker) {
    this.fx(k, 'hit');
    if (k.human) { sfx.hit(); this.message(k, 'Aïe ! 💫', 1.2); }
    this.onEvent('hit', k);
  }

  fx(k, type) {
    if (type === 'shield' && k.human) this.message(k, 'Bouclier ! 🛡️', 1);
  }

  message(k, text, dur = 1.5) {
    const h = this.huds.find(h => h.kart === k); if (!h) return;
    h.msg.textContent = text; h.msg.classList.remove('show'); void h.msg.offsetWidth; h.msg.classList.add('show');
    h.msgT = dur;
  }

  showCount(text) {
    this.countEl.textContent = text;
    this.countEl.classList.remove('pop'); void this.countEl.offsetWidth; this.countEl.classList.add('pop');
  }

  // ---------- Visuels ----------
  updateVisuals(dt) {
    const t = this.time;
    for (const k of this.karts) {
      const m = k.model;
      m.root.position.set(k.x, k.y, k.z);
      m.root.rotation.y = k.h;
      const dYaw = k.drift.active ? k.drift.dir * (k.isMoto ? 0.25 : 0.45) : 0;
      k.visYaw = damp(k.visYaw || 0, dYaw, 10, dt);
      if (k.spinT <= 0) k.spinVis = 0;
      m.body.rotation.y = k.visYaw + k.spinVis;
      const sfrac = clamp(k.speed / k.maxSpeed, 0, 1.4);
      const lean = k.isMoto ? k.steerV * 0.38 * sfrac + (k.drift.active ? k.drift.dir * 0.25 : 0) : -k.steerV * 0.06 * sfrac;
      m.body.rotation.z = damp(m.body.rotation.z, lean, 8, dt);
      m.body.position.y = (k.speed > 1 ? Math.sin(t * 30 + k.x) * 0.03 : 0) + (k.offroad ? Math.sin(t * 40) * 0.06 : 0);
      for (const w of m.wheels) w.rotation.x += k.speed * dt / 0.45;
      for (const f of m.front) f.rotation.y = -k.steerV * 0.45;
      if (k.trick && k.air) { k.trickSpin = (k.trickSpin || 0) + dt * 14; m.body.rotation.x = -Math.min(k.trickSpin, Math.PI * 2); }
      else if (!k.air) { k.trickSpin = 0; if (m.body.rotation.x) m.body.rotation.x = 0; }
      const lvl = k.drift.active ? k.drift.level : 0;
      for (const s of m.sparks) {
        s.visible = lvl > 0;
        if (lvl > 0) { s.material.color.set(SPARK_COLORS[lvl]); const sc = 0.8 + Math.random() * 0.7 + lvl * 0.2; s.scale.set(sc, sc, sc); }
      }
      m.flame.visible = k.boostT > 0;
      if (k.boostT > 0) m.flame.scale.setScalar(0.8 + Math.random() * 0.5);
      m.shield.visible = k.shieldT > 0;
      if (k.novaT > 0) { m.paint.emissive.setHSL((t * 2) % 1, 1, 0.45); }
      else m.paint.emissive.setRGB(0, 0, 0);
      const sc = k.shrinkT > 0 ? 0.6 : 1;
      m.root.scale.setScalar(damp(m.root.scale.x, sc, 6, dt));
    }
    for (const b of this.boxes) { b.mesh.rotation.y += dt * 1.5; b.mesh.rotation.x = Math.sin(t + b.x) * 0.3; b.mesh.position.y = 1.3 + Math.sin(t * 2 + b.z) * 0.2; if (b.mesh.scale.x < 1) b.mesh.scale.setScalar(Math.min(1, b.mesh.scale.x + dt * 2)); }
    for (const c of this.coinsOnTrack) c.mesh.rotation.y += dt * 3;
    for (const h of this.hazards) h.mesh.position.y = 0.7;
  }

  render(dt) {
    const r = this.renderer;
    r.setScissorTest(true);
    const H = this.H;
    this.layout.vps.forEach((vp, i) => {
      const c = this.cams[i], k = c.kart;
      this.updateCamera(c, dt);
      r.setViewport(vp.x, H - vp.y - vp.h, vp.w, vp.h);
      r.setScissor(vp.x, H - vp.y - vp.h, vp.w, vp.h);
      if (k.tag) k.tag.visible = false;
      r.render(this.scene, c.cam);
      if (k.tag) k.tag.visible = true;
    });
    if (this.layout.map.mode === 'quad') {
      const m = this.layout.map;
      r.setViewport(m.x, H - m.y - m.h, m.w, m.h); r.setScissor(m.x, H - m.y - m.h, m.w, m.h);
      r.setClearColor('#14122b'); r.clear();
    }
    r.setScissorTest(false);

    // HUD
    this.hudT -= dt; this.mapT -= dt;
    if (this.hudT <= 0) { this.hudT = 0.08; this.updateHud(); }
    if (this.mapT <= 0) { this.mapT = 0.05; this.drawMap(); }
    for (const [i, k] of this.humanKarts.entries()) {
      updateEngine(i, clamp(Math.abs(k.speed) / k.maxSpeed, 0, 1.3), k.boostT > 0);
    }
  }

  updateCamera(c, dt) {
    const k = c.kart, cam = c.cam;
    let fx = k.forwardX, fz = k.forwardZ;
    if (k.finished) {
      c.orbit += dt * 0.5;
      const a = k.h + Math.PI + c.orbit;
      const tx = k.x + Math.sin(a) * 9, tz = k.z + Math.cos(a) * 9;
      cam.position.x = damp(cam.position.x, tx, 3, dt); cam.position.z = damp(cam.position.z, tz, 3, dt); cam.position.y = damp(cam.position.y, 4, 3, dt);
      cam.lookAt(k.x, k.y + 1.2, k.z);
      return;
    }
    const back = this.phase === 'countdown' ? 6.5 + Math.max(0, this.countdown - 1) * 4 : 6.4;
    const up = this.phase === 'countdown' ? 2.8 + Math.max(0, this.countdown - 1) * 1.5 : 2.7;
    const tx = k.x - fx * back, tz = k.z - fz * back, ty = k.y * 0.5 + up;
    const kk = this.phase === 'countdown' ? 3 : 9;
    cam.position.x = damp(cam.position.x, tx, kk, dt);
    cam.position.z = damp(cam.position.z, tz, kk, dt);
    cam.position.y = damp(cam.position.y, ty, kk, dt);
    cam.lookAt(k.x + fx * 4, k.y * 0.5 + 1.3, k.z + fz * 4);
    const fov = 72 + (k.boostT > 0 ? 10 : 0) + clamp(k.speed / k.maxSpeed, 0, 1) * 4;
    c.fov = damp(c.fov, fov, 4, dt);
    if (Math.abs(cam.fov - c.fov) > 0.05) { cam.fov = c.fov; cam.updateProjectionMatrix(); }
  }

  updateHud() {
    for (const h of this.huds) {
      const k = h.kart;
      const lap = clamp(k.lap, 1, this.laps);
      h.lap.innerHTML = `TOUR <b>${lap}</b>/${this.laps}`;
      h.time.textContent = formatTime((k.finished ? k.finishTime : this.raceTime) * 1000);
      h.coins.textContent = k.coins;
      h.place.textContent = placeLabel(k.place);
      h.place.className = 'hud-place p' + Math.min(k.place, 4);
      const rolling = k.rollT > 0;
      h.item.textContent = rolling ? randomItemEmoji() : (k.item ? ITEMS[k.item].emoji : '');
      h.itemN.textContent = !rolling && k.itemCount > 1 ? '×' + k.itemCount : '';
      h.itemBox.classList.toggle('rolling', rolling);
      if (h.msgT > 0) { h.msgT -= 0.08; if (h.msgT <= 0) h.msg.classList.remove('show'); }
      if (k.wrongT > 1.2 && !k.finished) { h.big.textContent = '⛔ MAUVAIS SENS'; h.big.className = 'hud-big show warn'; }
      else if (k.finished) { h.big.innerHTML = `ARRIVÉE !<small>${placeLabel(k.place)} · ${formatTime(k.finishTime * 1000)}</small>`; h.big.className = 'hud-big show done'; }
      else if (k.disconnected) { h.big.textContent = '📵 Manette déconnectée'; h.big.className = 'hud-big show warn'; }
      else h.big.className = 'hud-big';
    }
    if (this.standEl.style.display !== 'none' && this.sorted) {
      this.standEl.innerHTML = this.sorted.map(k => `<div class="${k.human ? 'me' : ''}" style="${k.human ? '--slot:' + SLOT_COLORS[k.slot] : ''}"><span>${k.place}</span>${k.charDef.emoji} ${escapeHtml(k.name)}</div>`).join('');
    }
  }

  // Statut pour les manettes
  status(slot) {
    const k = this.humanKarts.find(k => k.slot === slot); if (!k) return null;
    return { place: k.place, total: this.karts.length, lap: clamp(k.lap, 1, this.laps), laps: this.laps, item: k.rollT > 0 ? '?' : k.item, itemCount: k.itemCount, coins: k.coins, finished: k.finished, drift: k.drift.active ? k.drift.level : -1, boost: k.boostT > 0 };
  }

  setDisconnected(slot, v) { const k = this.humanKarts.find(k => k.slot === slot); if (k) k.disconnected = v; }

  results() {
    this.rank();
    // estime le temps des non-arrivés
    const leader = this.sorted[0];
    return this.sorted.map(k => {
      let time = k.finishTime;
      if (!k.finished) {
        const remaining = this.laps * this.track.length + this.track.length - k.progress;
        time = this.raceTime + remaining / Math.max(10, k.maxSpeed * 0.85);
      }
      return { name: k.name, char: k.char, veh: k.veh, human: k.human, slot: k.slot, pid: k.pid, place: k.place, time: Math.round(time * 1000), finished: k.finished, bestLap: Math.round(k.bestLap * 1000), coins: k.coinsCollected, driftBoosts: k.driftBoosts, hits: k.hits, distance: Math.round(k.distance), jumps: k.jumps };
    });
  }

  finishRace() {
    if (this.ended) return;
    const res = this.results();
    this.destroy();
    this.onEvent('end', res);
  }

  abort() { this.destroy(); }

  destroy() {
    this.ended = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    stopEngines();
    this.scene.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.hudRoot.remove();
  }
}

const ALL_EMOJI = Object.values(ITEMS).map(i => i.emoji);
function randomItemEmoji() { return ALL_EMOJI[Math.floor(Math.random() * ALL_EMOJI.length)]; }
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
