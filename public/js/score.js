// Tennis scoring: points, games (deuce and advantage), sets to 6 with a
// two-game lead and a tiebreak at 6-6 (first to 7 by two), best of three sets.
// Side 0 = you, 1 = the computer.
const CALLS = ['0', '15', '30', '40'];

export function newMatch(setsToWin = 2) {
  return { points: [0, 0], games: [0, 0], sets: [], setsWon: [0, 0], tiebreak: false, winner: null, setsToWin };
}

// Adds a point for side w. Returns what it completed: 'point', 'game', 'set' or 'match'.
export function addPoint(m, w) {
  if (m.winner != null) return 'match';
  const l = 1 - w;
  m.points[w]++;
  const need = m.tiebreak ? 7 : 4;
  if (m.points[w] < need || m.points[w] - m.points[l] < 2) return 'point';
  m.points = [0, 0];
  m.games[w]++;
  const g = m.games;
  const setDone = m.tiebreak || (g[w] >= 6 && g[w] - g[l] >= 2);
  m.tiebreak = !setDone && g[0] === 6 && g[1] === 6;
  if (!setDone) return 'game';
  m.sets.push([...g]);
  m.setsWon[w]++;
  m.games = [0, 0];
  if (m.setsWon[w] >= m.setsToWin) { m.winner = w; return 'match'; }
  return 'set';
}

// The current game's score as said aloud, e.g. "30-15", "Deuce", "Advantage you".
export function pointCall(m, names = ['you', 'computer']) {
  const [a, b] = m.points;
  if (m.tiebreak) return `${a}-${b}`;
  if (a >= 3 && b >= 3) return a === b ? 'Deuce' : `Advantage ${names[a > b ? 0 : 1]}`;
  return `${CALLS[a]}-${CALLS[b]}`;
}
