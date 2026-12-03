// Speedly — modèles 3D low-poly générés par code (véhicules, pilotes, objets).
import * as THREE from '../../../vendor/three.module.min.js';

const texCache = new Map();

export function emojiTexture(emoji, size = 128) {
  const key = emoji + size;
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `${Math.floor(size * 0.8)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  g.fillText(emoji, size / 2, size / 2 + size * 0.05);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, t);
  return t;
}

export function emojiSprite(emoji, scale = 1) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: emojiTexture(emoji), transparent: true, depthWrite: false }));
  s.scale.set(scale, scale, scale);
  return s;
}

export function labelSprite(text, color) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = 'bold 34px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const w = Math.min(250, g.measureText(text).width + 30);
  g.fillStyle = color; roundRect(g, (256 - w) / 2, 6, w, 46, 18); g.fill();
  g.beginPath(); g.moveTo(118, 50); g.lineTo(138, 50); g.lineTo(128, 62); g.fill();
  g.fillStyle = '#fff'; g.fillText(text, 128, 30);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false }));
  s.scale.set(3.2, 0.8, 1); s.renderOrder = 10;
  return s;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}
export function glowSprite(color, scale) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  s.scale.set(scale, scale, scale);
  return s;
}

const L = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, ...extra });
const wheelGeoCache = {};
function wheel(r, w) {
  const k = r + '_' + w;
  if (!wheelGeoCache[k]) { const g = new THREE.CylinderGeometry(r, r, w, 12); g.rotateZ(Math.PI / 2); wheelGeoCache[k] = g; }
  const m = new THREE.Mesh(wheelGeoCache[k], L('#1d1d22'));
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.45, r * 0.45, w + 0.02, 8).rotateZ(Math.PI / 2), L('#cfd3da'));
  m.add(hub);
  return m;
}

function box(w, h, d, mat) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); }

// Construit un véhicule + pilote. Avant = +Z local.
export function buildVehicle(charDef, vehDef, accent) {
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const paint = L(charDef.color);
  const acc = L(accent || '#ffffff');
  const dark = L('#26262e');
  const wheels = [], front = [];
  let driverY = 1.15, headY = 2.0, lean = 0, rearZ = -1.4, rearY = 0.45, sparkX = 0.8;

  const addWheel = (x, y, z, r, w, isFront) => {
    const pivot = new THREE.Group(); pivot.position.set(x, y, z);
    const wh = wheel(r, w); pivot.add(wh); body.add(pivot);
    wheels.push(wh); if (isFront) front.push(pivot);
  };

  switch (vehDef.id) {
    case 'moto': case 'sport': case 'scoot': {
      const isScoot = vehDef.id === 'scoot', isSport = vehDef.id === 'sport';
      const r = isScoot ? 0.36 : 0.5;
      const frame = box(0.45, isScoot ? 0.35 : 0.5, isScoot ? 1.6 : 2.1, paint); frame.position.y = r + 0.25; body.add(frame);
      if (isSport) { const fair = box(0.7, 0.6, 0.9, paint); fair.position.set(0, r + 0.65, 0.65); fair.rotation.x = -0.4; body.add(fair); const stripe = box(0.72, 0.1, 1.9, acc); stripe.position.y = r + 0.52; body.add(stripe); }
      else if (isScoot) { const shield = box(0.8, 0.9, 0.15, paint); shield.position.set(0, r + 0.6, 0.65); shield.rotation.x = -0.2; body.add(shield); const floor = box(0.6, 0.12, 0.9, acc); floor.position.set(0, r + 0.1, -0.05); body.add(floor); }
      else { const tank = box(0.6, 0.45, 0.8, acc); tank.position.set(0, r + 0.6, 0.35); body.add(tank); }
      const seat = box(0.5, 0.18, 0.8, dark); seat.position.set(0, r + 0.6, -0.4); body.add(seat);
      const bar = box(1.1, 0.08, 0.08, dark); bar.position.set(0, r + 1.0, 0.85); body.add(bar);
      addWheel(0, r, isScoot ? 0.75 : 1.0, r, 0.28, true);
      addWheel(0, r, isScoot ? -0.7 : -0.95, r, 0.32, false);
      driverY = r + 1.0; headY = r + 1.85; lean = isSport ? 0.5 : 0.25; rearZ = -1.1; rearY = r; sparkX = 0.15;
      break;
    }
    case 'bolide': {
      const ch = box(2.0, 0.35, 3.1, paint); ch.position.y = 0.5; body.add(ch);
      const nose = box(1.4, 0.25, 0.8, paint); nose.position.set(0, 0.45, 1.8); body.add(nose);
      const stripe = box(0.4, 0.37, 3.15, acc); stripe.position.y = 0.5; body.add(stripe);
      const spoilerT = box(2.1, 0.1, 0.5, acc); spoilerT.position.set(0, 1.15, -1.45); body.add(spoilerT);
      for (const x of [-0.7, 0.7]) { const p = box(0.1, 0.5, 0.2, dark); p.position.set(x, 0.85, -1.4); body.add(p); }
      const seat = box(0.8, 0.5, 0.6, dark); seat.position.set(0, 0.9, -0.5); body.add(seat);
      for (const [x, z, f] of [[-1.05, 1.1, 1], [1.05, 1.1, 1], [-1.05, -1.1, 0], [1.05, -1.1, 0]]) addWheel(x, 0.42, z, 0.42, 0.45, f);
      driverY = 1.0; headY = 1.85; rearZ = -1.7; sparkX = 1.0;
      break;
    }
    case 'buggy': {
      const ch = box(1.7, 0.45, 2.4, paint); ch.position.y = 0.85; body.add(ch);
      const cage = L('#33333a');
      for (const [x, z] of [[-0.75, 0.5], [0.75, 0.5], [-0.75, -0.8], [0.75, -0.8]]) { const b = box(0.12, 1.3, 0.12, cage); b.position.set(x, 1.7, z); body.add(b); }
      const top = box(1.65, 0.12, 1.45, cage); top.position.set(0, 2.35, -0.15); body.add(top);
      const bump = box(1.9, 0.3, 0.3, acc); bump.position.set(0, 0.7, 1.3); body.add(bump);
      for (const [x, z, f] of [[-1.0, 0.95, 1], [1.0, 0.95, 1], [-1.0, -0.95, 0], [1.0, -0.95, 0]]) addWheel(x, 0.6, z, 0.6, 0.5, f);
      driverY = 1.45; headY = 2.15; rearZ = -1.4; rearY = 0.6; sparkX = 1.0;
      break;
    }
    case 'monster': {
      const ch = box(2.0, 0.8, 2.8, paint); ch.position.y = 1.65; body.add(ch);
      const cab = box(1.6, 0.7, 1.2, paint); cab.position.set(0, 2.35, -0.3); body.add(cab);
      const win = box(1.62, 0.4, 0.9, L('#8fd3ff')); win.position.set(0, 2.45, -0.3); body.add(win);
      const stripe = box(2.02, 0.2, 2.82, acc); stripe.position.y = 1.5; body.add(stripe);
      for (const [x, z, f] of [[-1.15, 1.1, 1], [1.15, 1.1, 1], [-1.15, -1.1, 0], [1.15, -1.1, 0]]) addWheel(x, 0.85, z, 0.85, 0.7, f);
      driverY = 2.4; headY = 3.25; rearZ = -1.6; rearY = 0.85; sparkX = 1.15;
      break;
    }
    default: { // kart
      const ch = box(1.6, 0.3, 2.5, paint); ch.position.y = 0.45; body.add(ch);
      const nose = box(1.2, 0.35, 0.7, acc); nose.position.set(0, 0.5, 1.35); body.add(nose);
      const sideL = box(0.25, 0.35, 1.4, acc); sideL.position.set(-0.85, 0.5, 0); body.add(sideL);
      const sideR = sideL.clone(); sideR.position.x = 0.85; body.add(sideR);
      const seat = box(0.8, 0.6, 0.25, dark); seat.position.set(0, 0.9, -0.55); body.add(seat);
      const eng = box(0.9, 0.45, 0.5, L('#9aa0aa')); eng.position.set(0, 0.75, -1.05); body.add(eng);
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.5, 6), L('#cfd3da')); pipe.rotation.x = Math.PI / 2; pipe.position.set(0.3, 0.8, -1.4); body.add(pipe);
      const sw = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.05, 6, 12), dark); sw.position.set(0, 1.05, 0.45); sw.rotation.x = -0.9; body.add(sw);
      for (const [x, z, f] of [[-0.95, 0.9, 1], [0.95, 0.9, 1], [-0.95, -0.9, 0], [0.95, -0.9, 0]]) addWheel(x, 0.38, z, 0.38, 0.42, f);
      driverY = 1.0; headY = 1.75; rearZ = -1.4; sparkX = 0.95;
    }
  }

  // Pilote : torse + tête emoji
  const driver = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.8, 8), L(charDef.color));
  torso.position.y = 0.4; driver.add(torso);
  const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.09, 6, 10), acc); scarf.rotation.x = Math.PI / 2; scarf.position.y = 0.78; driver.add(scarf);
  driver.position.set(0, driverY - 0.2, vehDef.type === 'moto' ? -0.25 : -0.2);
  driver.rotation.x = lean;
  body.add(driver);
  const head = emojiSprite(charDef.emoji, 1.35);
  head.position.set(0, headY + 0.15, vehDef.type === 'moto' ? -0.25 + lean * 0.8 : -0.2);
  body.add(head);

  // Ombre
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(1.4, 16), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.25, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.06; shadow.scale.set(vehDef.type === 'moto' ? 0.6 : 1, 1.3, 1);
  root.add(shadow);

  // Effets
  const sparks = [];
  for (const x of vehDef.type === 'moto' ? [0] : [-sparkX, sparkX]) {
    const s = glowSprite('#48b6ff', 1.0); s.position.set(x, 0.3, rearZ + 0.2); s.visible = false; body.add(s); sparks.push(s);
  }
  const flame = new THREE.Group();
  const fl = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.6, 8), new THREE.MeshBasicMaterial({ color: '#ff9d1a', transparent: true, opacity: 0.85 }));
  fl.rotation.x = -Math.PI / 2; fl.position.z = -0.8; flame.add(fl);
  const fl2 = glowSprite('#ffcf4d', 1.6); flame.add(fl2);
  flame.position.set(0, rearY + 0.3, rearZ); flame.visible = false; body.add(flame);

  const shield = new THREE.Mesh(new THREE.SphereGeometry(2.0, 16, 12), new THREE.MeshBasicMaterial({ color: '#6fd3ff', transparent: true, opacity: 0.28, depthWrite: false }));
  shield.position.y = 1.1; shield.visible = false; root.add(shield);

  const orbit = new THREE.Group(); orbit.position.y = 1.2; root.add(orbit); // objets tenus (bananes...)

  return { root, body, wheels, front, sparks, flame, shield, head, orbit, paint, materials: [paint, acc] };
}

// ---------- Objets du décor de course ----------
let boxTex = null;
export function itemBoxMesh() {
  if (!boxTex) {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 128, 128);
    gr.addColorStop(0, '#ff5fd2'); gr.addColorStop(0.5, '#5fd2ff'); gr.addColorStop(1, '#ffe14d');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    g.fillStyle = 'rgba(255,255,255,0.9)'; g.font = 'bold 90px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('?', 64, 70);
    g.strokeStyle = '#fff'; g.lineWidth = 8; g.strokeRect(4, 4, 120, 120);
    boxTex = new THREE.CanvasTexture(c); boxTex.colorSpace = THREE.SRGBColorSpace;
  }
  const m = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 1.5), new THREE.MeshBasicMaterial({ map: boxTex, transparent: true, opacity: 0.88 }));
  return m;
}

const coinGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.15, 14).rotateX(Math.PI / 2);
const coinMat = new THREE.MeshLambertMaterial({ color: '#ffcc1a', emissive: '#8a5a00', emissiveIntensity: 0.5 });
export function coinMesh() { return new THREE.Mesh(coinGeo, coinMat); }

export function snowballMesh() {
  const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.7, 1), new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#88bbff', emissiveIntensity: 0.3, flatShading: true }));
  return m;
}
