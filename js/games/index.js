// Speedly — catalogue des jeux de la plateforme.
// orientation : sens dans lequel le téléphone doit être tenu pendant la partie.
export const GAMES = [
  {
    id: 'carrace', name: 'Car Race', emoji: '🏎️', tagline: 'Course de karts et motos', players: '1 à 4 joueurs',
    orientation: 'landscape', colors: ['#ff3b5c', '#ff8a1a'], available: true,
  },
  {
    id: 'sabre', name: 'Sabres', emoji: '⚔️', tagline: 'Duel au sabre sur le ponton', players: '1 à 4 joueurs',
    orientation: 'portrait', colors: ['#2f8bff', '#5b3cff'], available: true,
  },
  { id: 'soon2', name: 'Bientôt…', emoji: '🧠', tagline: 'Un nouveau jeu arrive', players: '', colors: ['#3b3a6b', '#2a2858'], available: false },
];
export const getGame = id => GAMES.find(g => g.id === id);
