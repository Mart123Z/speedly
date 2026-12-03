// Speedly — construction des circuits (géométrie + données de course).
import * as THREE from '../../../vendor/three.module.min.js';

const N_SAMPLES = 700;

function mulberry(seed) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// Données pures (utilisables sans rendu)
export function computeTrackData(def) {
  const sc = def.scale || 1.6;
  const pts = def.points.map(([x, z]) => new THREE.Vector3(x * sc, 0, z * sc));
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  const raw = curve.getSpacedPoints(N_SAMPLES);
  raw.pop(); // le dernier = le premier
  const n = raw.length;
  const samples = [];
  let s = 0;
  for (let i = 0; i < n; i++) {
    const p = raw[i], q = raw[(i + 1) % n], o = raw[(i - 1 + n) % n];
    let tx = q.x - o.x, tz = q.z - o.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    if (i > 0) s += Math.hypot(p.x - raw[i - 1].x, p.z - raw[i - 1].z);
    samples.push({ x: p.x, z: p.z, tx, tz, nx: -tz, nz: tx, s });
  }
  const length = s + Math.hypot(raw[0].x - raw[n - 1].x, raw[0].z - raw[n - 1].z);
  // courbure (pour l'IA)
  for (let i = 0; i < n; i++) {
    const a = samples[i], b = samples[(i + 8) % n];
    const cross = a.tx * b.tz - a.tz * b.tx;
    a.curv = Math.asin(Math.max(-1, Math.min(1, cross)));
  }
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of samples) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  const W = def.width;
  const track = {
    def, samples, n, length, width: W, half: W / 2, wall: W / 2 + 5,
    bounds: { minX, maxX, minZ, maxZ },
    segLen: length / n,
  };
  track.project = (x, z, hint) => projectOnTrack(track, x, z, hint);
  track.at = (s, lat = 0) => pointAt(track, s, lat);
  return track;
}

export function pointAt(track, s, lat = 0) {
  const L = track.length;
  s = ((s % L) + L) % L;
  const i = Math.floor(s / track.segLen) % track.n;
  const a = track.samples[i], b = track.samples[(i + 1) % track.n];
  const f = (s - a.s) / track.segLen;
  const x = a.x + (b.x - a.x) * f, z = a.z + (b.z - a.z) * f;
  return { x: x + a.nx * lat, z: z + a.nz * lat, tx: a.tx, tz: a.tz, nx: a.nx, nz: a.nz, idx: i };
}

export function projectOnTrack(track, x, z, hint) {
  const { samples, n } = track;
  let best = -1, bd = Infinity;
  if (hint == null || hint < 0) {
    for (let i = 0; i < n; i++) { const p = samples[i]; const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = i; } }
  } else {
    for (let k = -25; k <= 25; k++) {
      const i = (hint + k + n) % n; const p = samples[i];
      const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = i; }
    }
    if (bd > (track.wall + 6) ** 2) return projectOnTrack(track, x, z, -1);
  }
  const p = samples[best];
  const dx = x - p.x, dz = z - p.z;
  const along = dx * p.tx + dz * p.tz;
  const lat = dx * p.nx + dz * p.nz;
  let s = p.s + along;
  if (s < 0) s += track.length; if (s >= track.length) s -= track.length;
  return { idx: best, s, lat, sample: p };
}

// ---------- Rendu ----------
function canvasTex(w, h, draw, repeat = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function ribbon(track, offA, offB, y, texScaleV, mat) {
  const { samples, n } = track;
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const p = samples[i % n];
    const s = i === n ? track.length : p.s;
    pos.push(p.x + p.nx * offA, y, p.z + p.nz * offA, p.x + p.nx * offB, y, p.z + p.nz * offB);
    uv.push(0, s / texScaleV, 1, s / texScaleV);
    if (i < n) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

function wallRibbon(track, off, h, mat) {
  const { samples, n } = track;
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const p = samples[i % n];
    const s = i === n ? track.length : p.s;
    const x = p.x + p.nx * off, z = p.z + p.nz * off;
    pos.push(x, 0, z, x, h, z);
    uv.push(s / 6, 0, s / 6, 1);
    if (i < n) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

export function buildTrackScene(track, scene) {
  const T = track.def.theme;
  const group = new THREE.Group();
  const night = T.night;

  scene.background = new THREE.Color(T.sky);
  scene.fog = new THREE.Fog(T.fog, 110, night ? 380 : 520);
  const hemi = new THREE.HemisphereLight(night ? '#6a5cff' : '#ffffff', night ? '#1a1030' : '#557744', night ? 0.9 : 1.5);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ffffff', night ? 0.5 : 1.6);
  sun.position.set(80, 140, 60); scene.add(sun);

  // Sol
  const b = track.bounds, cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const size = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) + 1000;
  const groundTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = T.ground; g.fillRect(0, 0, w, h);
    const r = mulberry(3);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${0.03 + r() * 0.05})`;
      g.fillRect(r() * w, r() * h, 2 + r() * 4, 2 + r() * 4);
    }
  });
  groundTex.repeat.set(size / 16, size / 16);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshLambertMaterial({ map: groundTex }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(cx, -0.05, cz);
  group.add(ground);
  if (T.sea) {
    // la plage : du sable autour de la piste, la mer au-delà
    const ext = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
    ground.geometry.dispose(); ground.geometry = new THREE.CircleGeometry(ext * 0.5 + 90, 48);
    groundTex.repeat.set(ext / 10, ext / 10);
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(size * 2, size * 2), new THREE.MeshLambertMaterial({ color: T.sea, emissive: T.sea, emissiveIntensity: 0.25 }));
    sea.rotation.x = -Math.PI / 2; sea.position.set(cx, -0.3, cz); group.add(sea);
  }

  // Bas-côté
  const edgeMat = new THREE.MeshLambertMaterial({ color: T.edge });
  group.add(ribbon(track, track.half, track.wall + 0.5, 0.0, 10, edgeMat));
  group.add(ribbon(track, -track.wall - 0.5, -track.half, 0.0, 10, edgeMat));

  // Route
  const roadTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = T.road; g.fillRect(0, 0, w, h);
    const r = mulberry(7);
    for (let i = 0; i < 2500; i++) { g.fillStyle = `rgba(255,255,255,${r() * 0.06})`; g.fillRect(r() * w, r() * h, 2, 2); }
    g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillRect(w / 2 - 3, 0, 6, h * 0.5);
    g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(6, 0, 4, h); g.fillRect(w - 10, 0, 4, h);
  });
  const roadMat = new THREE.MeshLambertMaterial({ map: roadTex });
  if (night) { roadMat.emissive = new THREE.Color('#1b1535'); }
  group.add(ribbon(track, -track.half, track.half, 0.02, track.width, roadMat));

  // Bordures rayées
  const curbTex = canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = T.curbA; g.fillRect(0, 0, w, h / 2); g.fillStyle = T.curbB; g.fillRect(0, h / 2, w, h / 2);
  });
  const curbMat = new THREE.MeshLambertMaterial({ map: curbTex });
  if (night) { curbMat.emissive = new THREE.Color('#ffffff'); curbMat.emissiveMap = curbTex; curbMat.emissiveIntensity = 0.8; }
  group.add(ribbon(track, track.half, track.half + 1.3, 0.04, 3, curbMat));
  group.add(ribbon(track, -track.half - 1.3, -track.half, 0.04, 3, curbMat));

  // Murs
  const wallTex = canvasTex(128, 32, (g, w, h) => {
    g.fillStyle = T.wall; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, h - 6, w, 6);
    g.fillStyle = night ? T.curbB : 'rgba(255,255,255,0.5)'; g.fillRect(0, 4, w, 4);
  });
  const wallMat = new THREE.MeshLambertMaterial({ map: wallTex, side: THREE.DoubleSide });
  if (night) { wallMat.emissive = new THREE.Color(T.wall); wallMat.emissiveIntensity = 0.6; }
  group.add(wallRibbon(track, track.wall + 0.6, 1.3, wallMat));
  group.add(wallRibbon(track, -track.wall - 0.6, 1.3, wallMat));

  // Ligne d'arrivée
  const checker = canvasTex(128, 32, (g, w, h) => {
    const c = 16; for (let y = 0; y < h / c; y++) for (let x = 0; x < w / c; x++) { g.fillStyle = (x + y) % 2 ? '#111' : '#fff'; g.fillRect(x * c, y * c, c, c); }
  }, false);
  const p0 = track.samples[0];
  const line = new THREE.Mesh(new THREE.PlaneGeometry(track.width, 2.4), new THREE.MeshBasicMaterial({ map: checker }));
  line.rotation.set(-Math.PI / 2, 0, 0);
  const lineHolder = new THREE.Group(); lineHolder.add(line);
  lineHolder.position.set(p0.x, 0.05, p0.z);
  lineHolder.rotation.y = Math.atan2(p0.tx, p0.tz);
  group.add(lineHolder);

  // Portique d'arrivée
  const archMat = new THREE.MeshLambertMaterial({ color: night ? '#28f0ff' : '#ff3b5c', emissive: night ? '#28f0ff' : '#000', emissiveIntensity: night ? 0.7 : 0 });
  const arch = new THREE.Group();
  const postG = new THREE.BoxGeometry(1, 8, 1);
  const pl = new THREE.Mesh(postG, archMat); pl.position.set(-(track.wall + 1), 4, 0);
  const pr = new THREE.Mesh(postG, archMat); pr.position.set(track.wall + 1, 4, 0);
  const banTex = canvasTex(512, 64, (g, w, h) => {
    g.fillStyle = '#111'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = 'bold 44px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('SPEEDLY', w / 2, h / 2 + 2);
  }, false);
  const banner = new THREE.Mesh(new THREE.BoxGeometry(track.wall * 2 + 3, 2, 0.6), [archMat, archMat, archMat, archMat, new THREE.MeshBasicMaterial({ map: banTex }), new THREE.MeshBasicMaterial({ map: banTex })]);
  banner.position.y = 8;
  arch.add(pl, pr, banner);
  arch.position.set(p0.x, 0, p0.z); arch.rotation.y = Math.atan2(p0.tx, p0.tz);
  group.add(arch);

  // Décor
  addScenery(track, group, T);

  // Plaques de boost
  const padTex = canvasTex(64, 128, (g, w, h) => {
    g.fillStyle = '#ff9d00'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffe14d';
    for (let k = 0; k < 3; k++) { const y = 10 + k * 40; g.beginPath(); g.moveTo(8, y + 30); g.lineTo(w / 2, y); g.lineTo(w - 8, y + 30); g.lineTo(w - 20, y + 30); g.lineTo(w / 2, y + 14); g.lineTo(20, y + 30); g.fill(); }
  }, false);
  const padMat = new THREE.MeshBasicMaterial({ map: padTex });
  track.boostPads = [];
  for (const [f, latF] of [[0.33, 0.22], [0.78, -0.22], [0.56, 0]]) {
    const s = track.length * f, lat = latF * track.width;
    const p = track.at(s, lat);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 5), padMat);
    m.rotation.x = -Math.PI / 2;
    const h = new THREE.Group(); h.add(m); h.position.set(p.x, 0.06, p.z); h.rotation.y = Math.atan2(p.tx, p.tz);
    group.add(h);
    track.boostPads.push({ x: p.x, z: p.z, s, lat });
  }

  scene.add(group);
  return group;
}

function addScenery(track, group, T) {
  const r = mulberry(track.def.id.length * 977 + 13);
  const b = track.bounds, pad = 70;
  const spots = [];
  const tries = 1400;
  const minD = track.wall + 5;
  for (let i = 0; i < tries && spots.length < 320; i++) {
    const x = b.minX - pad + r() * (b.maxX - b.minX + pad * 2);
    const z = b.minZ - pad + r() * (b.maxZ - b.minZ + pad * 2);
    let ok = true;
    for (let k = 0; k < track.n; k += 3) { const p = track.samples[k]; if ((p.x - x) ** 2 + (p.z - z) ** 2 < minD * minD) { ok = false; break; } }
    if (ok) spots.push([x, z, 0.7 + r() * 0.8, r() * Math.PI * 2]);
  }
  const dummy = new THREE.Object3D();
  const inst = (geo, mat, list, yOff = 0, scaleY = 1) => {
    const m = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach(([x, z, s, rot], i) => {
      dummy.position.set(x, yOff * s, z); dummy.rotation.set(0, rot, 0); dummy.scale.set(s, s * scaleY, s); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
    });
    group.add(m);
  };
  if (T.deco === 'tree') {
    inst(new THREE.CylinderGeometry(0.4, 0.6, 3, 6), new THREE.MeshLambertMaterial({ color: '#7a4b23' }), spots, 1.5);
    inst(new THREE.IcosahedronGeometry(2.6, 0), new THREE.MeshLambertMaterial({ color: '#2e9b3a', flatShading: true }), spots, 4.4);
    const flowers = spots.slice(0, 80).map(([x, z, s, rr]) => [x + 3, z + 2, 0.5, rr]);
    inst(new THREE.SphereGeometry(0.6, 6, 4), new THREE.MeshLambertMaterial({ color: '#ffd84d' }), flowers, 0.4);
  } else if (T.deco === 'cactus') {
    const cact = spots.filter((_, i) => i % 2 === 0), rocks = spots.filter((_, i) => i % 2 === 1);
    inst(new THREE.CylinderGeometry(0.7, 0.8, 6, 7), new THREE.MeshLambertMaterial({ color: '#3f8f3a' }), cact, 3);
    inst(new THREE.CylinderGeometry(0.45, 0.45, 2.5, 6), new THREE.MeshLambertMaterial({ color: '#4aa043' }), cact.map(([x, z, s, rr]) => [x + 1.1 * s, z, s, rr]), 3.6);
    inst(new THREE.DodecahedronGeometry(2.4, 0), new THREE.MeshLambertMaterial({ color: '#b8743c', flatShading: true }), rocks, 0.9, 0.7);
    const mesas = []; for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2; mesas.push([(b0(track).cx) + Math.cos(a) * b0(track).r, b0(track).cz + Math.sin(a) * b0(track).r, 8 + r() * 6, r() * 3]); }
    inst(new THREE.CylinderGeometry(5, 6.5, 4, 7), new THREE.MeshLambertMaterial({ color: '#c46a35', flatShading: true }), mesas, 2);
  } else if (T.deco === 'pine') {
    inst(new THREE.CylinderGeometry(0.35, 0.5, 2, 6), new THREE.MeshLambertMaterial({ color: '#6b4a2b' }), spots, 1);
    inst(new THREE.ConeGeometry(2.4, 6, 7), new THREE.MeshLambertMaterial({ color: '#1f6b45', flatShading: true }), spots, 4.5);
    inst(new THREE.ConeGeometry(1.6, 3, 7), new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true }), spots, 7.4);
    const mts = []; for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; mts.push([b0(track).cx + Math.cos(a) * (b0(track).r + 40), b0(track).cz + Math.sin(a) * (b0(track).r + 40), 9 + r() * 6, r() * 3]); }
    inst(new THREE.ConeGeometry(9, 14, 6), new THREE.MeshLambertMaterial({ color: '#9fb4cc', flatShading: true }), mts, 7);
  } else if (T.deco === 'volcano') {
    const rocks = spots.filter((_, i) => i % 3 !== 0), pools = spots.filter((_, i) => i % 3 === 0);
    inst(new THREE.DodecahedronGeometry(2.2, 0), new THREE.MeshLambertMaterial({ color: '#3a2a26', flatShading: true }), rocks, 0.8, 0.8);
    inst(new THREE.CircleGeometry(3, 12).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff6a1a' }), pools.map(([x, z, sc, rr]) => [x, z, sc, rr]), 0.03);
    inst(new THREE.CircleGeometry(1.8, 12).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd04d' }), pools.map(([x, z, sc, rr]) => [x, z, sc, rr]), 0.05);
    const c = b0(track), vol = [];
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2 + 0.4; vol.push([c.cx + Math.cos(a) * (c.r + 30), c.cz + Math.sin(a) * (c.r + 30), 1 + (i % 2) * 0.4, 0]); }
    inst(new THREE.ConeGeometry(70, 110, 9, 1, true), new THREE.MeshLambertMaterial({ color: '#2a1a18', flatShading: true }), vol, 55);
    inst(new THREE.CylinderGeometry(14, 14, 3, 12), new THREE.MeshBasicMaterial({ color: '#ff5a1a' }), vol, 104);
    const glow = []; vol.forEach(([x, z, sc]) => { const g = glowSpriteT('#ff7a1a', 60 * sc); g.position.set(x, 110 * sc, z); group.add(g); });
  } else if (T.deco === 'palm') {
    inst(new THREE.CylinderGeometry(0.35, 0.55, 7, 6), new THREE.MeshLambertMaterial({ color: '#9a6b3a' }), spots, 3.5);
    const leafG = new THREE.ConeGeometry(4.2, 1.6, 7); 
    inst(leafG, new THREE.MeshLambertMaterial({ color: '#2fae4a', flatShading: true }), spots, 7.3);
    inst(new THREE.SphereGeometry(0.45, 6, 4), new THREE.MeshLambertMaterial({ color: '#6b4422' }), spots.map(([x, z, sc, rr]) => [x + 0.5 * sc, z, sc, rr]), 6.6);
    const umbrellas = spots.slice(0, 40).map(([x, z, sc, rr]) => [x + 5, z + 3, 1, rr]);
    inst(new THREE.ConeGeometry(2.2, 1, 8), new THREE.MeshLambertMaterial({ color: '#ff5a7a' }), umbrellas, 2.6);
    inst(new THREE.CylinderGeometry(0.08, 0.08, 2.6, 4), new THREE.MeshLambertMaterial({ color: '#ffffff' }), umbrellas, 1.3);
  } else if (T.deco === 'space') {
    const cry = spots.filter((_, i) => i % 2 === 0), cry2 = spots.filter((_, i) => i % 2 === 1);
    inst(new THREE.OctahedronGeometry(1.8, 0), new THREE.MeshLambertMaterial({ color: '#28f0ff', emissive: '#28f0ff', emissiveIntensity: 0.7, flatShading: true }), cry, 2, 2.2);
    inst(new THREE.OctahedronGeometry(1.4, 0), new THREE.MeshLambertMaterial({ color: '#d65cff', emissive: '#d65cff', emissiveIntensity: 0.7, flatShading: true }), cry2, 1.6, 2.6);
    // étoiles + planète
    const sp = []; const rs = mulberry(5);
    for (let i = 0; i < 1500; i++) { const th = rs() * Math.PI * 2, ph = rs() * Math.PI * 0.5; const R = 700; sp.push(Math.cos(th) * Math.cos(ph) * R, Math.sin(ph) * R + 20, Math.sin(th) * Math.cos(ph) * R); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    const stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: '#ffffff', size: 2, sizeAttenuation: false, fog: false }));
    const c = b0(track); stars.position.set(c.cx, 0, c.cz); group.add(stars);
    const planet = new THREE.Mesh(new THREE.SphereGeometry(120, 32, 16), new THREE.MeshBasicMaterial({ color: '#ff8a5a', fog: false }));
    planet.position.set(c.cx + 450, 260, c.cz - 380); group.add(planet);
    const ring = new THREE.Mesh(new THREE.RingGeometry(150, 210, 48), new THREE.MeshBasicMaterial({ color: '#ffd0a0', side: THREE.DoubleSide, transparent: true, opacity: 0.6, fog: false }));
    ring.position.copy(planet.position); ring.rotation.x = 1.2; group.add(ring);
  } else if (T.deco === 'building') {
    const winTex = canvasTex(64, 128, (g, w, h) => {
      g.fillStyle = '#120d2a'; g.fillRect(0, 0, w, h);
      const rr = mulberry(11);
      for (let y = 4; y < h; y += 10) for (let x = 4; x < w; x += 10) { if (rr() < 0.55) { g.fillStyle = ['#ff2bd6', '#28f0ff', '#ffe14d', '#ffffff'][Math.floor(rr() * 4)]; g.fillRect(x, y, 5, 6); } }
    });
    const mat = new THREE.MeshLambertMaterial({ map: winTex, emissive: '#ffffff', emissiveMap: winTex, emissiveIntensity: 0.9 });
    const geo = new THREE.BoxGeometry(6, 12, 6);
    inst(geo, mat, spots.filter((_, i) => i % 2 === 0).map(([x, z, s, rr]) => [x, z, s * 1.2, rr]), 6, 1 + r() * 1.6);
    inst(geo, mat, spots.filter((_, i) => i % 2 === 1).map(([x, z, s, rr]) => [x, z, s, rr]), 6, 2.4);
    // lampadaires néon le long de la piste
    const lamps = [];
    for (let k = 0; k < track.n; k += 18) { const p = track.samples[k]; const side = (k / 18) % 2 ? 1 : -1; lamps.push([p.x + p.nx * (track.wall + 1.5) * side, p.z + p.nz * (track.wall + 1.5) * side, 1, 0]); }
    inst(new THREE.CylinderGeometry(0.15, 0.15, 6, 5), new THREE.MeshBasicMaterial({ color: '#28f0ff' }), lamps, 3);
    inst(new THREE.SphereGeometry(0.5, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff2bd6' }), lamps, 6.2);
  }
}
function glowSpriteT(color, scale) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  s.scale.set(scale, scale, 1); return s;
}
function b0(track) { const b = track.bounds; return { cx: (b.minX + b.maxX) / 2, cz: (b.minZ + b.maxZ) / 2, r: Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + 140 }; }
