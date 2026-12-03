// Speedly — compte joueur (stocké sur le téléphone) et progression.
import { CHARACTERS, VEHICLES, TRACKS } from './data.js';

const KEY = 'speedly.profile.v1';

export function xpForLevel(level) { return 100 + (level - 1) * 60; }

export const BADGES = [
  { id: 'first_race', emoji: '🚦', name: 'Premier départ', desc: 'Termine ta première course', test: p => p.stats.races >= 1 },
  { id: 'first_win', emoji: '🏆', name: 'Première victoire', desc: 'Gagne une course', test: p => p.stats.wins >= 1 },
  { id: 'races_10', emoji: '🔟', name: 'Habitué', desc: '10 courses terminées', test: p => p.stats.races >= 10 },
  { id: 'races_50', emoji: '🛞', name: 'Pilote confirmé', desc: '50 courses terminées', test: p => p.stats.races >= 50 },
  { id: 'podium_10', emoji: '🥉', name: 'Abonné au podium', desc: '10 podiums', test: p => p.stats.podiums >= 10 },
  { id: 'wins_10', emoji: '👑', name: 'Roi de la piste', desc: '10 victoires', test: p => p.stats.wins >= 10 },
  { id: 'gp_win', emoji: '🏅', name: 'Champion', desc: 'Gagne un Grand Prix', test: p => p.stats.gpWins >= 1 },
  { id: 'coins_100', emoji: '🪙', name: 'Tirelire', desc: 'Ramasse 100 pièces au total', test: p => p.stats.coinsTotal >= 100 },
  { id: 'coins_1000', emoji: '💰', name: 'Fortune', desc: 'Ramasse 1000 pièces au total', test: p => p.stats.coinsTotal >= 1000 },
  { id: 'drift_50', emoji: '🔥', name: 'Roi du dérapage', desc: '50 mini-turbos', test: p => p.stats.driftBoosts >= 50 },
  { id: 'hits_25', emoji: '🎯', name: 'Tireur d\'élite', desc: 'Touche 25 adversaires', test: p => p.stats.hits >= 25 },
  { id: 'jumps_25', emoji: '🦘', name: 'Cascadeur', desc: '25 sauts sur les tremplins', test: p => (p.stats.jumps || 0) >= 25 },
  { id: 'all_tracks', emoji: '🗺️', name: 'Globe-trotteur', desc: 'Termine tous les circuits', test: p => TRACKS.every(t => p.bestTimes[t.id]) },
  { id: 'level_10', emoji: '⭐', name: 'Niveau 10', desc: 'Atteins le niveau 10', test: p => p.level >= 10 },
  { id: 'duel_win', emoji: '⚔️', name: 'Première lame', desc: 'Gagne un duel au sabre', test: p => p.stats.duelWins >= 1 },
  { id: 'duel_10', emoji: '🥷', name: 'Bretteur', desc: 'Gagne 10 duels', test: p => p.stats.duelWins >= 10 },
  { id: 'parry_50', emoji: '🛡️', name: 'Mur d\'acier', desc: '50 parades réussies', test: p => p.stats.swordBlocks >= 50 },
  { id: 'solo_5', emoji: '🗡️', name: 'Maître du sabre', desc: 'Bats 5 adversaires en Solo', test: p => p.stats.soloBest >= 5 },
  { id: 'solo_8', emoji: '👑', name: 'Invincible', desc: 'Termine le défi Solo', test: p => p.stats.soloBest >= 8 },
];

function uid() {
  return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function newProfile(name, charId) {
  return {
    v: 1, id: uid(), name: name.slice(0, 14), createdAt: Date.now(),
    char: charId, veh: 'kart', level: 1, xp: 0, coins: 0,
    unlocked: [], badges: [],
    settings: { steer: 'tilt', autoGas: false, vibrate: true, sensitivity: 1, gyroPointer: true },
    stats: { races: 0, wins: 0, podiums: 0, gpWins: 0, gps: 0, coinsTotal: 0, driftBoosts: 0, hits: 0, distance: 0, timePlayed: 0, duels: 0, duelWins: 0, swordHits: 0, swordBlocks: 0, soloBest: 0, jumps: 0 },
    charUse: {}, bestTimes: {}, history: [],
  };
}

export function loadProfile() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    const base = newProfile(p.name || 'Pilote', p.char || 'zip');
    return { ...base, ...p, stats: { ...base.stats, ...(p.stats || {}) }, settings: { ...base.settings, ...(p.settings || {}) } };
  } catch { return null; }
}

export function saveProfile(p) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch {}
}

export function deleteProfile() { localStorage.removeItem(KEY); }

export function isUnlocked(p, kind, item) {
  if (!item.unlock) return true;
  if (p.level >= item.unlock.level) return true;
  return p.unlocked.includes(kind + ':' + item.id);
}

export function buyUnlock(p, kind, item) {
  if (isUnlocked(p, kind, item)) return true;
  if (p.coins < item.unlock.price) return false;
  p.coins -= item.unlock.price;
  p.unlocked.push(kind + ':' + item.id);
  saveProfile(p);
  return true;
}

// Applique le résultat d'une course envoyé par l'écran. Retourne un résumé.
export function applyRaceResult(p, r) {
  const prevLevel = p.level;
  const lockedBefore = [...CHARACTERS.map(c => ['char', c]), ...VEHICLES.map(v => ['veh', v])]
    .filter(([k, it]) => !isUnlocked(p, k, it)).map(([k, it]) => it);

  const n = r.total || 8;
  let xp = 20 + Math.max(0, (n - r.place)) * 10 + (r.place === 1 ? 30 : 0) + (r.coins || 0) * 2;
  if (r.gpFinal) xp += r.gpPlace === 1 ? 120 : r.gpPlace <= 3 ? 60 : 25;

  p.stats.races++;
  if (r.place === 1) p.stats.wins++;
  if (r.place <= 3) p.stats.podiums++;
  if (r.gpFinal) { p.stats.gps++; if (r.gpPlace === 1) p.stats.gpWins++; }
  p.stats.coinsTotal += r.coins || 0;
  p.stats.driftBoosts += r.driftBoosts || 0;
  p.stats.hits += r.hits || 0;
  p.stats.distance += r.distance || 0;
  p.stats.jumps = (p.stats.jumps || 0) + (r.jumps || 0);
  p.stats.timePlayed += r.time || 0;
  p.coins += (r.coins || 0) + Math.max(0, n - r.place + 1) * 3;
  p.charUse[r.char] = (p.charUse[r.char] || 0) + 1;
  let newRecord = false;
  if (r.finished && r.time && (!p.bestTimes[r.track] || r.time < p.bestTimes[r.track])) {
    p.bestTimes[r.track] = r.time; newRecord = true;
  }
  p.history.unshift({ at: Date.now(), track: r.track, place: r.place, total: n, time: r.time, char: r.char, veh: r.veh });
  p.history = p.history.slice(0, 30);

  p.xp += xp;
  while (p.xp >= xpForLevel(p.level)) { p.xp -= xpForLevel(p.level); p.level++; }

  const newBadges = [];
  for (const b of BADGES) {
    if (!p.badges.includes(b.id) && b.test(p)) { p.badges.push(b.id); newBadges.push(b); }
  }
  const newUnlocks = lockedBefore.filter(it => p.level >= it.unlock.level);
  saveProfile(p);
  return { xp, levelUp: p.level > prevLevel, level: p.level, newBadges, newUnlocks, newRecord };
}

// Résultat d'un combat de Sabres
export function applySabreResult(p, r) {
  const prevLevel = p.level;
  const lockedBefore = [...CHARACTERS.map(c => ['char', c]), ...VEHICLES.map(v => ['veh', v])].filter(([k, it]) => !isUnlocked(p, k, it)).map(([, it]) => it);
  let xp = 20 + (r.hits || 0) * 3 + (r.blocks || 0) * 2;
  if (r.mode === 'duel') { p.stats.duels++; if (r.won) { p.stats.duelWins++; xp += 40; } }
  else { xp += (r.soloStage || 0) * 18 + (r.won ? 80 : 0); p.stats.soloBest = Math.max(p.stats.soloBest || 0, r.soloStage || 0); }
  p.stats.swordHits += r.hits || 0; p.stats.swordBlocks += r.blocks || 0;
  p.coins += (r.won ? 12 : 4) + Math.floor((r.hits || 0) / 2) + (r.soloStage || 0) * 3;
  p.history.unshift({ at: Date.now(), game: 'sabre', mode: r.mode, won: !!r.won, soloStage: r.soloStage, opp: r.oppName, score: r.score, oppScore: r.oppScore });
  p.history = p.history.slice(0, 30);
  p.xp += xp;
  while (p.xp >= xpForLevel(p.level)) { p.xp -= xpForLevel(p.level); p.level++; }
  const newBadges = [];
  for (const b of BADGES) if (!p.badges.includes(b.id) && b.test(p)) { p.badges.push(b.id); newBadges.push(b); }
  const newUnlocks = lockedBefore.filter(it => p.level >= it.unlock.level);
  saveProfile(p);
  return { xp, levelUp: p.level > prevLevel, level: p.level, newBadges, newUnlocks };
}

// Sauvegarde transférable (code texte) pour changer de téléphone
export function exportCode(p) {
  const json = JSON.stringify(p);
  return 'SPDLY1.' + btoa(unescape(encodeURIComponent(json)));
}
export function importCode(code) {
  code = code.trim();
  if (!code.startsWith('SPDLY1.')) throw new Error('Code invalide');
  const p = JSON.parse(decodeURIComponent(escape(atob(code.slice(7)))));
  if (!p.id || !p.name) throw new Error('Code invalide');
  saveProfile(p);
  return loadProfile();
}

export function formatTime(ms) {
  if (!ms && ms !== 0) return '--:--.--';
  const m = Math.floor(ms / 60000), s = Math.floor(ms / 1000) % 60, c = Math.floor(ms / 10) % 100;
  return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}
