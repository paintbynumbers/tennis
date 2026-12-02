// Unit check of tennis scoring.
import assert from 'node:assert/strict';
import { newMatch, addPoint, pointCall, server, serveSide } from '../public/js/score.js';

// Serve: changes every game, sides alternate deuce/ad, tiebreak rotation 1-2-2.
{
  const s = newMatch();
  assert.equal(server(s), 0); assert.equal(serveSide(s), 1);
  addPoint(s, 1); assert.equal(serveSide(s), -1);
  addPoint(s, 0); assert.equal(serveSide(s), 1);
  for (let i = 0; i < 4; i++) addPoint(s, 0);   // you win the game
  assert.equal(server(s), 1);
  for (let g = 0; g < 11; g++) for (let i = 0; i < 4; i++) addPoint(s, g % 2 ? 0 : 1); // to 6-6
  assert.equal(s.tiebreak, true);
  const first = server(s), seq = [first];
  for (let i = 0; i < 4; i++) { addPoint(s, i % 2); seq.push(server(s)); }
  assert.deepEqual(seq, [first, 1 - first, 1 - first, first, first], 'tiebreak serve order 1-2-2');
  for (let i = 0; i < 7; i++) addPoint(s, 0);
  assert.equal(s.sets.length, 1);
  assert.equal(server(s), 1 - first, 'after a tiebreak the first receiver serves');
}
const m = newMatch();
const pts = (w, n) => { let r; for (let i = 0; i < n; i++) r = addPoint(m, w); return r; };
pts(0, 1); pts(1, 2);
assert.equal(pointCall(m), '15-30');
pts(0, 2); pts(1, 1);
assert.equal(pointCall(m), 'Deuce');
pts(0, 1);
assert.equal(pointCall(m), 'Advantage you');
pts(1, 1);
assert.equal(pointCall(m), 'Deuce');
assert.equal(pts(0, 2), 'game');
assert.deepEqual(m.games, [1, 0]);
// 6-6 goes to a tiebreak, which ends the set at 7-6.
for (let i = 0; i < 5; i++) pts(1, 4);        // 1-5
for (let i = 0; i < 5; i++) pts(0, 4);        // 6-5
pts(1, 4);                                    // 6-6
assert.equal(m.tiebreak, true);
pts(0, 6); pts(1, 6);
assert.equal(pointCall(m), '6-6');
assert.equal(pts(0, 2), 'set');
assert.deepEqual(m.sets[0], [7, 6]);
for (let i = 0; i < 5; i++) pts(0, 4);
assert.equal(pts(0, 4), 'match');
assert.equal(m.winner, 0);
console.log('score tests PASS');
