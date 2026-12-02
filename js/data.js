// Speedly — données du jeu : personnages, véhicules, circuits, objets.

export const VERSION = '1.0.0';
export const MAX_PLAYERS = 4;
export const TOTAL_RACERS = 8;
export const SLOT_COLORS = ['#ff3b5c', '#2f8bff', '#2fd16b', '#ffc21a'];
export const SLOT_NAMES = ['J1', 'J2', 'J3', 'J4'];

// Classe de poids : léger / moyen / lourd -> modifie les stats du véhicule
export const WEIGHT_CLASS = {
  leger: { label: 'Léger', speed: -0.3, accel: 0.5, handling: 0.5, weight: -1, offroad: 0 },
  moyen: { label: 'Moyen', speed: 0, accel: 0, handling: 0, weight: 0, offroad: 0 },
  lourd: { label: 'Lourd', speed: 0.4, accel: -0.5, handling: -0.3, weight: 1, offroad: 0.2 },
};

// unlock: { level, price } — débloqué au niveau indiqué OU en payant des pièces
export const CHARACTERS = [
  { id: 'zip',   name: 'Zip',   emoji: '🦊', color: '#ff7a1a', cls: 'leger', unlock: null },
  { id: 'bobo',  name: 'Bobo',  emoji: '🐻', color: '#8b5a2b', cls: 'lourd', unlock: null },
  { id: 'kiki',  name: 'Kiki',  emoji: '🐱', color: '#ff6fb5', cls: 'moyen', unlock: null },
  { id: 'pingo', name: 'Pingo', emoji: '🐧', color: '#3a4a6b', cls: 'leger', unlock: null },
  { id: 'lulu',  name: 'Lulu',  emoji: '🐰', color: '#f2f2f2', cls: 'leger', unlock: { level: 2, price: 100 } },
  { id: 'fizz',  name: 'Fizz',  emoji: '👽', color: '#7dff5a', cls: 'moyen', unlock: { level: 3, price: 150 } },
  { id: 'rocky', name: 'Rocky', emoji: '🤖', color: '#9aa7b8', cls: 'lourd', unlock: { level: 4, price: 200 } },
  { id: 'draco', name: 'Draco', emoji: '🐲', color: '#2bbd5a', cls: 'lourd', unlock: { level: 6, price: 300 } },
  { id: 'mimi',  name: 'Mimi',  emoji: '🦄', color: '#c48bff', cls: 'moyen', unlock: { level: 8, price: 400 } },
  { id: 'croco', name: 'Croco', emoji: '🐊', color: '#1f8f4a', cls: 'lourd', unlock: { level: 10, price: 500 } },
  { id: 'tigrou', name: 'Tigrou', emoji: '🐯', color: '#ffb000', cls: 'moyen', unlock: { level: 12, price: 650 } },
  { id: 'spectro', name: 'Spectro', emoji: '👻', color: '#e8e8ff', cls: 'leger', unlock: { level: 15, price: 800 } },
];

// type: kart (4 roues) | moto (2 roues). stats sur 5.
export const VEHICLES = [
  { id: 'kart',    name: 'Kart Classique', type: 'kart', emoji: '🏎️', stats: { speed: 3,   accel: 3,   handling: 3,   weight: 3,   offroad: 3 },   unlock: null },
  { id: 'moto',    name: 'Moto Éclair',    type: 'moto', emoji: '🏍️', stats: { speed: 3,   accel: 4,   handling: 4.5, weight: 2,   offroad: 2 },   unlock: null },
  { id: 'bolide',  name: 'Bolide',         type: 'kart', emoji: '🚗', stats: { speed: 4.5, accel: 2,   handling: 2.5, weight: 3.5, offroad: 1.5 }, unlock: { level: 2, price: 120 } },
  { id: 'buggy',   name: 'Buggy Tout-Terrain', type: 'kart', emoji: '🚙', stats: { speed: 3, accel: 3, handling: 3, weight: 4, offroad: 5 }, unlock: { level: 3, price: 150 } },
  { id: 'scoot',   name: 'Scooter Turbo',  type: 'moto', emoji: '🛵', stats: { speed: 2.5, accel: 5,   handling: 4,   weight: 1.5, offroad: 3 },   unlock: { level: 5, price: 250 } },
  { id: 'monster', name: 'Monster',        type: 'kart', emoji: '🛻', stats: { speed: 3.5, accel: 2,   handling: 2,   weight: 5,   offroad: 4.5 }, unlock: { level: 7, price: 350 } },
  { id: 'sport',   name: 'Moto Sport',     type: 'moto', emoji: '🏁', stats: { speed: 4.5, accel: 3,   handling: 3.5, weight: 2.5, offroad: 1.5 }, unlock: { level: 9, price: 450 } },
];

export function getChar(id) { return CHARACTERS.find(c => c.id === id) || CHARACTERS[0]; }
export function getVehicle(id) { return VEHICLES.find(v => v.id === id) || VEHICLES[0]; }

export function combinedStats(charId, vehId) {
  const c = getChar(charId), v = getVehicle(vehId), w = WEIGHT_CLASS[c.cls];
  const clamp = x => Math.max(0.5, Math.min(5.5, x));
  return {
    speed: clamp(v.stats.speed + w.speed),
    accel: clamp(v.stats.accel + w.accel),
    handling: clamp(v.stats.handling + w.handling),
    weight: clamp(v.stats.weight + w.weight),
    offroad: clamp(v.stats.offroad + w.offroad),
  };
}

// Circuits : points de contrôle (x, z), largeur, thème.
export const TRACKS = [
  {
    id: 'prairie', name: 'Prairie Pétillante', emoji: '🌳', width: 17,
    theme: { sky: '#8fd3ff', fog: '#bfe6ff', ground: '#5cbf4a', road: '#555a66', edge: '#3f9a35', curbA: '#ff3b3b', curbB: '#ffffff', wall: '#ffffff', deco: 'tree', night: false },
    points: [[0,0],[70,0],[120,12],[150,55],[135,105],[85,118],[55,95],[20,110],[-5,150],[-60,160],[-100,125],[-105,65],[-70,18]],
  },
  {
    id: 'desert', name: 'Canyon Doré', emoji: '🌵', width: 16,
    theme: { sky: '#ffcf8a', fog: '#ffe0b0', ground: '#e3b46b', road: '#7a6650', edge: '#c9964f', curbA: '#ff8c1a', curbB: '#fff3d6', wall: '#b5652c', deco: 'cactus', night: false },
    points: [[0,0],[100,0],[160,25],[165,85],[110,100],[75,70],[30,85],[35,140],[-25,175],[-105,150],[-140,85],[-120,25],[-60,0]],
  },
  {
    id: 'neige', name: 'Sommet Givré', emoji: '❄️', width: 16,
    theme: { sky: '#cfe3f5', fog: '#e9f3fb', ground: '#f4f8fc', road: '#6f7c8c', edge: '#d9e6f2', curbA: '#2f8bff', curbB: '#ffffff', wall: '#9fc4e8', deco: 'pine', night: false },
    points: [[0,0],[90,-10],[150,25],[140,85],[175,145],[120,200],[45,180],[0,215],[-70,200],[-105,140],[-60,105],[-75,70],[-105,40],[-70,5]],
  },
  {
    id: 'neon', name: 'Néon City', emoji: '🌃', width: 17,
    theme: { sky: '#0b0820', fog: '#140c35', ground: '#1a1433', road: '#2a2840', edge: '#3a2f6b', curbA: '#ff2bd6', curbB: '#28f0ff', wall: '#ff2bd6', deco: 'building', night: true },
    points: [[0,0],[110,0],[140,18],[145,95],[125,120],[65,122],[45,145],[45,190],[22,212],[-60,212],[-85,190],[-85,25],[-60,2]],
  },
];
export function getTrack(id) { return TRACKS.find(t => t.id === id) || TRACKS[0]; }

// Objets (noms originaux)
export const ITEMS = {
  turbo:   { id: 'turbo',   name: 'Turbo',            emoji: '⚡' },
  turbo3:  { id: 'turbo3',  name: 'Triple Turbo',     emoji: '⚡' , count: 3 },
  banane:  { id: 'banane',  name: 'Peau de banane',   emoji: '🍌' },
  neige:   { id: 'neige',   name: 'Boule de neige',   emoji: '❄️' },
  fusee:   { id: 'fusee',   name: 'Fusée chercheuse', emoji: '🚀' },
  bouclier:{ id: 'bouclier',name: 'Bouclier',         emoji: '🛡️' },
  nova:    { id: 'nova',    name: 'Super Nova',       emoji: '🌟' },
  orage:   { id: 'orage',   name: 'Orage',            emoji: '⛈️' },
  aimant:  { id: 'aimant',  name: 'Aimant à pièces',  emoji: '🧲' },
};

// Probabilités selon la position relative (0 = premier, 1 = dernier)
export function rollItem(rankFrac) {
  const table = rankFrac < 0.2
    ? { banane: 35, neige: 25, bouclier: 20, turbo: 10, aimant: 10 }
    : rankFrac < 0.5
    ? { banane: 18, neige: 22, turbo: 20, fusee: 12, bouclier: 12, aimant: 10, turbo3: 6 }
    : rankFrac < 0.8
    ? { turbo: 18, turbo3: 22, fusee: 22, neige: 12, nova: 10, bouclier: 8, aimant: 8 }
    : { turbo3: 28, fusee: 22, nova: 22, orage: 10, turbo: 12, aimant: 6 };
  let total = 0; for (const k in table) total += table[k];
  let r = Math.random() * total;
  for (const k in table) { r -= table[k]; if (r <= 0) return k; }
  return 'turbo';
}

export const DIFFICULTIES = {
  facile: { label: 'Facile', mult: 0.85, ai: 0.82 },
  normal: { label: 'Normal', mult: 1.0, ai: 0.93 },
  expert: { label: 'Expert', mult: 1.15, ai: 1.0 },
};

export const GP_POINTS = [15, 12, 10, 8, 6, 4, 2, 1];

export const CPU_NAMES = ['Turbo-Tom', 'Vroumette', 'Gaston', 'Nina Nitro', 'Pistache', 'Bolt', 'Caramel', 'Rillette', 'Zigzag', 'Pépito'];

export function placeLabel(p) { return p === 1 ? '1er' : p + 'e'; }
