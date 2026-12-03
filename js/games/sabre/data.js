// Speedly — Sabres : arènes, adversaires et réglages.

export const ARENAS = [
  { id: 'ile', name: 'Île du Dojo', emoji: '🏝️', sky: '#7fd0ff', fog: '#bfe8ff', water: '#2a9fd6', deck: '#c98a4b', deck2: '#a86b34', night: false, sun: '#ffffff' },
  { id: 'couchant', name: 'Ponton du Couchant', emoji: '🌅', sky: '#ff9a6b', fog: '#ffc39b', water: '#d86a5a', deck: '#8a5a3c', deck2: '#6b4129', night: false, sun: '#ffd0a0' },
  { id: 'lanternes', name: 'Nuit des Lanternes', emoji: '🏮', sky: '#0d1030', fog: '#1a1d4a', water: '#14204a', deck: '#5a3a2a', deck2: '#3d261a', night: true, sun: '#8fa0ff' },
];
export const getArena = id => ARENAS.find(a => a.id === id) || ARENAS[0];

// Niveaux de l'IA : attaques par seconde, garde, précision de la parade, ruse (vise la faille)
export const AI_LEVELS = [
  { swing: 0.55, guard: 0.25, read: 0.35, smart: 0.15 },
  { swing: 0.7, guard: 0.35, read: 0.45, smart: 0.3 },
  { swing: 0.85, guard: 0.45, read: 0.55, smart: 0.4 },
  { swing: 1.0, guard: 0.5, read: 0.62, smart: 0.5 },
  { swing: 1.15, guard: 0.55, read: 0.7, smart: 0.6 },
  { swing: 1.3, guard: 0.6, read: 0.77, smart: 0.7 },
  { swing: 1.45, guard: 0.65, read: 0.83, smart: 0.8 },
  { swing: 1.6, guard: 0.7, read: 0.9, smart: 0.9 },
];
export const SOLO_STAGES = 8;
export const SOLO_LIVES = 3;
export const DIFF_OFFSET = { facile: 0, normal: 1, expert: 3 };

export const PLATFORM_HALF = 6.2;     // au-delà, on tombe à l'eau
export const START_GAP = 2.6;
export const ROUND_TIME = 60;
