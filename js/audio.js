// Speedly — sons synthétisés (aucun fichier audio nécessaire).
let ctx = null, master = null, musicGain = null, engines = [], musicTimer = null;
export let muted = false;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
    musicGain = ctx.createGain(); musicGain.gain.value = 0.18; musicGain.connect(master);
  } catch { ctx = null; }
}

export function setMuted(m) { muted = m; if (master) master.gain.value = m ? 0 : 0.5; }

function tone(freq, dur, type = 'square', vol = 0.3, when = 0, slide = 0, dest = null) {
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(dest || master);
  o.start(t); o.stop(t + dur + 0.02);
}

function noise(dur, vol = 0.3, when = 0, freq = 1200) {
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const s = ctx.createBufferSource(); s.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
  const g = ctx.createGain(); g.gain.value = vol;
  s.connect(f); f.connect(g); g.connect(master); s.start(t);
}

export const sfx = {
  countdown() { tone(440, 0.25, 'square', 0.25); },
  go() { tone(880, 0.6, 'square', 0.3); tone(1320, 0.6, 'triangle', 0.15); },
  item() { for (let i = 0; i < 6; i++) tone(500 + i * 120, 0.06, 'triangle', 0.15, i * 0.05); },
  coin() { tone(988, 0.07, 'square', 0.12); tone(1319, 0.15, 'square', 0.12, 0.07); },
  boost() { tone(200, 0.5, 'sawtooth', 0.15, 0, 600); },
  miniTurbo() { tone(300, 0.3, 'sawtooth', 0.12, 0, 400); },
  hit() { noise(0.4, 0.4, 0, 900); tone(300, 0.4, 'square', 0.15, 0, -220); },
  bump() { noise(0.12, 0.25, 0, 500); },
  throw() { tone(600, 0.15, 'triangle', 0.15, 0, -300); },
  lap() { [660, 880, 1100].forEach((f, i) => tone(f, 0.12, 'square', 0.18, i * 0.1)); },
  finalLap() { [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, 0.14, 'square', 0.18, i * 0.11)); },
  finish() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.3, 'square', 0.2, i * 0.13)); },
  thunder() { noise(1.2, 0.5, 0, 400); },
  click() { tone(700, 0.05, 'triangle', 0.15); },
  swoosh() { noise(0.18, 0.25, 0, 2500); },
  clang() { tone(1800, 0.25, 'square', 0.12); tone(2600, 0.3, 'triangle', 0.1); noise(0.08, 0.2, 0, 6000); },
  thwack() { noise(0.15, 0.45, 0, 700); tone(160, 0.2, 'sine', 0.3, 0, -80); },
  splash() { noise(0.9, 0.45, 0, 1500); noise(0.5, 0.3, 0.15, 3000); },
  whistle() { tone(1400, 0.35, 'sine', 0.2, 0, 300); },
  jump() { tone(300, 0.25, 'triangle', 0.2, 0, 500); },
  event() { [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.12, 'triangle', 0.18, i * 0.08)); },
  join() { tone(523, 0.1, 'triangle', 0.2); tone(784, 0.18, 'triangle', 0.2, 0.1); },
};

// Moteurs : un oscillateur par joueur humain
export function setEngines(n) {
  if (!ctx) return;
  stopEngines();
  for (let i = 0; i < n; i++) {
    const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    o.type = 'sawtooth'; o2.type = 'square'; f.type = 'lowpass'; f.frequency.value = 600;
    o.frequency.value = 60; o2.frequency.value = 30; g.gain.value = 0;
    o.connect(f); o2.connect(f); f.connect(g); g.connect(master);
    o.start(); o2.start();
    engines.push({ o, o2, g, f });
  }
}
export function updateEngine(i, speedFrac, boosting) {
  const e = engines[i]; if (!e) return;
  const t = ctx.currentTime;
  const base = 55 + speedFrac * 140 + (boosting ? 40 : 0);
  e.o.frequency.setTargetAtTime(base, t, 0.05);
  e.o2.frequency.setTargetAtTime(base / 2, t, 0.05);
  e.g.gain.setTargetAtTime(0.03 + speedFrac * 0.05 / Math.max(1, engines.length * 0.7), t, 0.1);
}
export function stopEngines() {
  for (const e of engines) { try { e.o.stop(); e.o2.stop(); } catch {} e.g.disconnect(); }
  engines = [];
}

// Petite musique en boucle (arpèges)
const SONGS = {
  lobby: { bpm: 112, prog: [[60, 64, 67, 72], [57, 60, 64, 69], [53, 57, 60, 65], [55, 59, 62, 67]] },
  race: { bpm: 150, prog: [[57, 60, 64, 69], [53, 57, 60, 65], [55, 59, 62, 67], [52, 56, 59, 64]] },
};
export function playMusic(name) {
  stopMusic();
  if (!ctx) return;
  const song = SONGS[name]; if (!song) return;
  const step = 60 / song.bpm / 2;
  let i = 0;
  const midi = m => 440 * Math.pow(2, (m - 69) / 12);
  const tick = () => {
    const chord = song.prog[Math.floor(i / 8) % song.prog.length];
    const n = chord[[0, 1, 2, 3, 2, 1, 2, 3][i % 8]];
    tone(midi(n + 12), step * 0.9, 'triangle', 0.5, 0, 0, musicGain);
    if (i % 4 === 0) tone(midi(chord[0] - 12), step * 3, 'sine', 0.8, 0, 0, musicGain);
    if (name === 'race' && i % 2 === 1) noise(0.04, 0.05, 0, 6000);
    i++;
  };
  musicTimer = setInterval(tick, step * 1000);
}
export function stopMusic() { clearInterval(musicTimer); musicTimer = null; }
