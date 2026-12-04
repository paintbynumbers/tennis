// Unit check of the racket pose and swing detector. Phone data (orientation
// angles, gyro rates, gravity) is generated from a known racket motion.
import assert from 'node:assert/strict';
import * as THREE from '../public/vendor/three.module.min.js';
import { RacketPose, SwingDetector, NetGesture } from '../public/js/racket.js';

const R2D = 180 / Math.PI;
const HZ = 60;
// Ready pose: shaft (+y) forward (-z), phone on its edge. Face A: phone x up; face B: rolled over, x down.
const ready = (face) => {
  const x = new THREE.Vector3(0, face === 'A' ? 1 : -1, 0), y = new THREE.Vector3(0, 0, -1);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)));
};

// World (x east, y up, z south) -> earth (x east, y north, z up), then W3C angles (Z-X'-Y'').
const C = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
  new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0)));
function orientOf(q) {
  const e = new THREE.Euler().setFromQuaternion(C.clone().multiply(q), 'ZXY');
  return [e.z * R2D, e.x * R2D, e.y * R2D];
}

function sampleFrom(qPrev, q, t, lift = 0) {
  const dq = qPrev.clone().conjugate().multiply(q);           // body-frame rotation over one step
  if (dq.w < 0) { dq.x = -dq.x; dq.y = -dq.y; dq.z = -dq.z; dq.w = -dq.w; }
  const ang = 2 * Math.acos(Math.min(1, dq.w));
  const s = Math.sqrt(Math.max(1e-12, 1 - dq.w * dq.w));
  const w = ang < 1e-9 ? [0, 0, 0] : [dq.x / s * ang * HZ, dq.y / s * ang * HZ, dq.z / s * ang * HZ];
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q.clone().conjugate());
  const acc = new THREE.Vector3(0, lift, 0).applyQuaternion(q.clone().conjugate());
  return {
    seq: 0, t: t * 1000,
    acc: acc.toArray(), accG: acc.clone().addScaledVector(up, 9.81).toArray(),
    rot: [w[2] * R2D, w[0] * R2D, w[1] * R2D],                // alpha (z), beta (x), gamma (y)
    orient: orientOf(q), interval: 16,
  };
}

// A swing turning the racket about `axis` from angle a0 to a1 (degrees) in 0.3 s, fastest in the middle.
function run({ face = 'A', axis = [0, 1, 0], a0 = -150, a1 = 30, handed = 'right', count = 2, roll = 0 } = {}) {
  const pose = new RacketPose();
  const swings = [];
  const det = new SwingDetector(pose, (s) => swings.push(s), { handed });
  // roll: turn the racket about its own shaft (tilts the face up or down).
  const q0 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, -1), roll * Math.PI / 180).multiply(ready(face));
  const ax = new THREE.Vector3(...axis).normalize();   // a rotation axis must be a unit vector
  const at = (deg) => new THREE.Quaternion().setFromAxisAngle(ax, deg * Math.PI / 180).multiply(q0);
  let t = 0, prev = q0.clone();
  const feed = (q, lift) => { const s = sampleFrom(prev, q, t, lift); pose.update(s); det.feed(s, t); prev = q; t += 1 / HZ; };
  for (let i = 0; i < 30; i++) feed(q0, 0);                   // rest in the ready pose (auto calibration)
  for (let k = 0; k < count; k++) {
    for (let i = 0; i <= 30; i++) feed(at(a0 * i / 30), 0);   // slow take-back
    for (let i = 0; i < 20; i++) feed(at(a0), 0);
    for (let i = 0; i <= 18; i++) {
      const f = i / 18;
      feed(at(a0 + (a1 - a0) * (1 - Math.cos(Math.PI * f)) / 2), 4 * Math.sin(Math.PI * f));
    }
    for (let i = 0; i <= 30; i++) feed(at(a1 * (1 - i / 30)), 0); // back to ready
    for (let i = 0; i < 20; i++) feed(q0, 0);
  }
  return swings;
}

const types = (sw) => sw.map((s) => s.type).join(',');
const fhA = run();
assert.equal(fhA.length, 2, `two swings detected, got ${fhA.length}`);
assert.equal(types(fhA), 'forehand,forehand');
for (const s of fhA) {
  assert.ok(s.speedDeg > 850 && s.speedDeg < 1000, `speed ${s.speedDeg}`);
  assert.ok(Math.abs(s.pathDeg) < 5, `level swing path ${s.pathDeg}`);
  assert.ok(s.detectedAt - s.t < 0.07, 'reported soon after the peak');
}
assert.equal(types(run({ face: 'B' })), 'forehand,forehand', 'forehand with the other racket face is still a forehand');
assert.equal(types(run({ a0: 150, a1: -30 })), 'backhand,backhand', 'left-to-right swing is a backhand');
assert.equal(types(run({ face: 'B', a0: 150, a1: -30 })), 'backhand,backhand', 'backhand with the other face');
assert.equal(types(run({ handed: 'left' })), 'backhand,backhand', 'left-hander: right-to-left is a backhand');
// Low to high: the swing plane tilts so the racket head rises through contact.
const up = run({ axis: [1, 1, 0] });
assert.equal(types(up), 'forehand,forehand', 'low-to-high forehand');
for (const s of up) assert.ok(s.pathDeg > 8, `low-to-high path ${s.pathDeg}`);
for (const o of [{ face: 'B', axis: [1, 1, 0] }, { a0: 150, a1: -30, axis: [-1, 1, 0] }, { face: 'B', a0: 150, a1: -30, axis: [-1, 1, 0] }]) {
  for (const s of run(o)) console.log('path', JSON.stringify(o), s.pathDeg.toFixed(1));
  for (const s of run(o)) assert.ok(s.pathDeg > 8, `low-to-high path, other face / backhand ${JSON.stringify(o)} ${s.pathDeg}`);
}
const down = run({ axis: [-1, 1, 0] });
for (const s of down) assert.ok(s.pathDeg < -8, `high-to-low path ${s.pathDeg}`);
// Face angle is read from the face that meets the ball: the other side of the
// phone gives the same tilt, and the same racket angle is open on one wing and
// closed on the other.
const tilt = (o) => { const sw = run({ count: 1, ...o }); return sw[0].faceTilt; };
for (const roll of [20, -20]) {
  const fa = tilt({ roll }), fb = tilt({ roll, face: 'B' });
  const ba = tilt({ roll, a0: 150, a1: -30 }), bb = tilt({ roll, face: 'B', a0: 150, a1: -30 });
  console.log(`roll ${roll}: forehand ${fa.toFixed(1)} / ${fb.toFixed(1)}, backhand ${ba.toFixed(1)} / ${bb.toFixed(1)}`);
  assert.ok(Math.abs(fa) > 10, `tilt shows up (${fa})`);
  assert.ok(Math.abs(fa - fb) < 2 && Math.abs(ba - bb) < 2, 'both phone faces give the same tilt');
  assert.ok(Math.abs(fa + ba) < 2, 'the same racket angle is open on one wing and closed on the other');
}
// Overhead: racket turns about the sideways axis from behind the head, over the top, forwards.
const smash = run({ axis: [1, 0, 0], a0: 200, a1: 20 });
assert.equal(types(smash), 'smash,smash', `overhead swing is a smash (shaft up ${smash.map((s) => s.shaftUp.toFixed(2))})`);

// Net rush gesture: racket upright (face to the side), then elbow extension,
// flexion, extension: the racket tips forward, back and forward about the
// sideways axis. tips: angles from vertical (degrees) to move through, each in moveTime s.
function gesture({ tips = [10, 55, 10, 55], moveTime = 0.15, hold = 0.3 } = {}) {
  const pose = new RacketPose();
  const swings = [];
  let fired = 0;
  const g = new NetGesture(pose, () => fired++);
  const det = new SwingDetector(pose, (s) => swings.push(s));
  // Calibrate in the ready pose first, then raise the racket upright, face to the side.
  const upright = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
  const at = (deg) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -deg * Math.PI / 180).multiply(upright);
  let t = 0, prev = ready('A');
  const feed = (q) => { const s = sampleFrom(prev, q, t); pose.update(s); det.feed(s, t); g.feed(s, t); prev = q; t += 1 / HZ; };
  for (let i = 0; i < 30; i++) feed(ready('A'));
  for (let i = 0; i < hold * HZ; i++) feed(at(tips[0]));
  const n = Math.max(1, Math.round(moveTime * HZ));
  for (let k = 1; k < tips.length; k++) for (let i = 1; i <= n; i++) feed(at(tips[k - 1] + (tips[k] - tips[k - 1]) * (1 - Math.cos(Math.PI * i / n)) / 2));
  for (let i = 0; i < hold * HZ; i++) feed(at(tips.at(-1)));
  return { fired, swings, upFrom: Math.sin(g.opts.netUpFrom * Math.PI / 180) };
}
{
  const r = gesture();
  console.log('net gesture:', r.fired, 'swings', r.swings.map((s) => `${s.type} startUp ${s.startUp.toFixed(2)}`).join(', ') || 'none');
  assert.equal(r.fired, 1, 'extension - flexion - extension from upright: net rush');
  assert.ok(r.swings.every((s) => s.startUp >= r.upFrom), 'any swing it makes starts upright, so the game does not take it as a stroke');
}
assert.equal(gesture({ moveTime: 1.0 }).fired, 0, 'slow tilting is not the gesture');
assert.equal(gesture({ tips: [10, 55, 10] }).fired, 0, 'extension and flexion only: not yet');
assert.equal(gesture({ tips: [10, 25, 10, 25] }).fired, 0, 'tiny tips are not the gesture');
assert.equal(gesture({ tips: [60, 100, 60, 100] }).fired, 0, 'starting with the racket level is not the gesture');
assert.equal(gesture({ tips: [10, 55, 10, 55, 10, 55, 10] }).fired, 1, 'one gesture per extension - flexion - extension');
// Ordinary strokes never trigger it.
{
  const pose = new RacketPose();
  let fired = 0;
  const g = new NetGesture(pose, () => fired++);
  const det = new SwingDetector(pose, (s) => g.mute(s.detectedAt));
  const q0 = ready('A');
  let t = 0, prev = q0.clone();
  const feed = (q) => { const s = sampleFrom(prev, q, t); pose.update(s); det.feed(s, t); g.feed(s, t); prev = q; t += 1 / HZ; };
  for (let i = 0; i < 30; i++) feed(q0);
  for (const [axis, a0, a1] of [[[0, 1, 0], -150, 30], [[1, 1, 0], -150, 30], [[1, 0, 0], 200, 20], [[1, 0, 0], 200, 20], [[0, 1, 0], 150, -30]]) {
    const ax = new THREE.Vector3(...axis).normalize();
    const at = (deg) => new THREE.Quaternion().setFromAxisAngle(ax, deg * Math.PI / 180).multiply(q0);
    for (let i = 0; i <= 30; i++) feed(at(a0 * i / 30));
    for (let i = 0; i <= 18; i++) feed(at(a0 + (a1 - a0) * (1 - Math.cos(Math.PI * i / 18)) / 2));
    for (let i = 0; i <= 30; i++) feed(at(a1 * (1 - i / 30)));
  }
  assert.equal(fired, 0, 'forehands, backhands and smashes are not the net gesture');
}

// Free-form racket motion: segments turning the racket about the vertical to
// `to` degrees (0 = ready, pointing forward; - = to the right/forehand side)
// in `dur` seconds, eased. Returns the swings detected and when.
function play(segments, { handed = 'right' } = {}) {
  const pose = new RacketPose();
  const swings = [];
  const det = new SwingDetector(pose, (s) => swings.push(s), { handed });
  const q0 = ready('A');
  const ax = new THREE.Vector3(0, 1, 0);
  const at = (deg) => new THREE.Quaternion().setFromAxisAngle(ax, deg * Math.PI / 180).multiply(q0);
  let t = 0, prev = q0.clone(), cur = 0;
  const feed = (q) => { const s = sampleFrom(prev, q, t); pose.update(s); det.feed(s, t); prev = q; t += 1 / HZ; };
  for (let i = 0; i < 30; i++) feed(q0);
  const marks = {};
  for (const { to, dur, mark } of segments) {
    if (mark) marks[mark] = t;
    const from = cur, n = Math.max(1, Math.round(dur * HZ));
    for (let i = 1; i <= n; i++) feed(at(from + (to - from) * (1 - Math.cos(Math.PI * i / n)) / 2));
    cur = to;
  }
  return { swings, marks };
}
// Moving the racket quickly from the backhand side over to a forehand take-back
// (repositioning, not a stroke) must not count as a swing, and must not stop
// the real forehand that follows straight after from being detected.
{
  const { swings, marks } = play([
    { to: 120, dur: 0.6 },                 // racket over on the backhand side
    { to: 120, dur: 0.3 },
    { to: -150, dur: 0.35 },               // quick move across to the forehand take-back
    { to: -150, dur: 0.12 },               // brief pause
    { to: 30, dur: 0.3, mark: 'fh' },      // the forehand
    { to: 30, dur: 0.4 },
  ]);
  console.log('reposition then forehand:', swings.map((s) => `${s.type}@${s.t.toFixed(2)}`).join(' '), 'forehand starts', marks.fh.toFixed(2));
  assert.equal(swings.length, 1, `only the forehand counts, got ${swings.map((s) => s.type)}`);
  assert.equal(swings[0].type, 'forehand');
  assert.ok(swings[0].t > marks.fh + 0.1 && swings[0].t < marks.fh + 0.2, 'contact in the middle of the forehand');
  assert.ok(swings[0].speedDeg > 850, `full forehand speed ${swings[0].speedDeg}`);
}
// A quick take-back straight into the swing: the take-back is not a swing.
{
  const { swings, marks } = play([
    { to: -150, dur: 0.3 },
    { to: -150, dur: 0.08 },
    { to: 30, dur: 0.3, mark: 'fh' },
    { to: 30, dur: 0.4 },
  ]);
  console.log('quick take-back then forehand:', swings.map((s) => `${s.type}@${s.t.toFixed(2)}`).join(' '), 'forehand starts', marks.fh.toFixed(2));
  assert.equal(swings.length, 1, `only the forehand counts, got ${swings.map((s) => s.type)}`);
  assert.equal(swings[0].type, 'forehand');
  assert.ok(swings[0].t > marks.fh + 0.1, 'contact during the forehand');
}
// Same for a backhand after moving over from the forehand side.
{
  const { swings } = play([
    { to: -120, dur: 0.6 }, { to: -120, dur: 0.3 },
    { to: 150, dur: 0.35 }, { to: 150, dur: 0.12 },
    { to: -30, dur: 0.3 }, { to: -30, dur: 0.4 },
  ]);
  assert.deepEqual(swings.map((s) => s.type), ['backhand'], 'reposition to the backhand side, then a backhand');
}
console.log('forehand', JSON.stringify(fhA[0], (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v)));
console.log('swing tests PASS');
