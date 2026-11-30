// Unit check of the racket pose and swing detector with synthetic phone data.
import assert from 'node:assert/strict';
import { RacketPose, SwingDetector } from '../public/js/racket.js';

function run({ handed = 'right', dir = 1, tiltGamma = -90 } = {}) {
  const pose = new RacketPose();
  const swings = [];
  const det = new SwingDetector(pose, (s) => swings.push(s), { handed });
  const sample = (alpha, rate, lift = 0) => ({ seq: 0, t: 0, acc: [lift, 0, 0], accG: [lift + 9.8, 0, 0], rot: [0, rate, 0], orient: [alpha, 0, tiltGamma], interval: 16 });
  // Calibrate at rest, top of the phone pointing forward.
  pose.update(sample(0, 0)); pose.calibrate();
  let t = 0;
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < 60; i++, t += 1 / 60) { const s = sample(0, 0); pose.update(s); det.feed(s, t); }
    for (let i = 0; i <= 18; i++, t += 1 / 60) {
      const f = i / 18;
      const alpha = dir * (-180 + 180 * (1 - Math.cos(Math.PI * f)) / 2);
      const rate = dir * (180 * Math.PI / 2 / 0.3) * Math.sin(Math.PI * f);
      const s = sample(alpha, rate, 4 * Math.sin(Math.PI * f));
      pose.update(s); det.feed(s, t);
    }
  }
  return swings;
}

const fh = run();
assert.equal(fh.length, 3, 'three swings detected');
for (const s of fh) {
  assert.equal(s.type, 'forehand');
  assert.ok(s.speedDeg > 850 && s.speedDeg < 1000, `speed ${s.speedDeg}`);
  assert.ok(Math.abs(s.faceTilt) < 5, `face tilt ${s.faceTilt}`);
  assert.ok(Math.abs(s.faceYaw) < 15, `face yaw ${s.faceYaw}`);
  assert.ok(s.lift > 1, `lift ${s.lift}`);
  assert.ok(s.detectedAt - s.t < 0.07, 'reported soon after the peak');
}
const bh = run({ dir: -1 });
assert.ok(bh.every((s) => s.type === 'backhand'), 'reverse rotation is a backhand');
const lefty = run({ handed: 'left' });
assert.ok(lefty.every((s) => s.type === 'backhand'), 'left-hander: same rotation is a backhand');
// Open face: phone tilted back (face normal pointing up a little).
const open = run({ tiltGamma: -70 });
console.log('forehand', fh[0], '\nopen face tilt', open[0].faceTilt.toFixed(1));
assert.ok(Math.abs(open[0].faceTilt) > 10, 'tilted phone gives a tilted face');
console.log('swing tests PASS');
