// Phone motion -> racket pose and swings.
//
// Coordinates: the game world is Three.js style, metres, y up. The player
// stands at the near baseline (+z) and faces the net and the far side (-z);
// +x is the player's right.
//
// Phone frame (W3C): x to the right of the screen, y to the top of the phone,
// z out of the screen. The phone is the racket handle: its top (+y) is the
// racket shaft, its screen normal (+z) the racket face.
//
// The pose is tracked from the gyroscope (integrated) with gravity correcting
// the tilt. The browser's deviceorientation angles are not used: they hit a
// singularity exactly when the phone is held on its edge like a racket, and
// flip between the two racket faces.
//
// Calibration: hold the phone like a racket pointing at the screen, top of
// the phone forward, phone on its edge, and calibrate. The forward direction
// then maps to -z (towards the net).
import * as THREE from '../vendor/three.module.min.js';

const D2R = Math.PI / 180;
const ok3 = (v) => v.every(Number.isFinite);
const WORLD_UP = new THREE.Vector3(0, 1, 0);

export class RacketPose {
  constructor() {
    this.q = new THREE.Quaternion();     // phone -> world
    this.up = new THREE.Vector3(0, 0, 1); // world up seen in the phone frame (from gravity)
    this.calibrated = false;
    this.hasOrientation = false;
    this.lastT = null;
    this.dq = new THREE.Quaternion();
    this.corr = new THREE.Quaternion();
    this.v = new THREE.Vector3();
  }

  update(sample) {
    // Gravity: acceleration including gravity minus linear acceleration points up.
    let g = null;
    if (ok3(sample.accG)) {
      g = this.v.set(...sample.accG);
      if (ok3(sample.acc)) g.sub(new THREE.Vector3(...sample.acc));
      const len = g.length();
      if (len < 6 || len > 14) g = null; else g.divideScalar(len);
    }
    if (g) { this.up.copy(g); this.hasOrientation = true; }
    if (!this.calibrated) { if (g) this.calibrate(); this.lastT = sample.t; return; }

    const dt = this.lastT == null ? 0 : Math.min(Math.max((sample.t - this.lastT) / 1000, 0), 0.05);
    this.lastT = sample.t;
    if (dt > 0 && ok3(sample.rot)) {
      // rotationRate: alpha about z, beta about x, gamma about y (deg/s), in the phone frame.
      const [ra, rb, rg] = sample.rot;
      const wx = rb * D2R, wy = rg * D2R, wz = ra * D2R;
      const ang = Math.hypot(wx, wy, wz) * dt;
      if (ang > 1e-9) {
        this.dq.setFromAxisAngle(this.v.set(wx, wy, wz).normalize(), ang);
        this.q.multiply(this.dq);
      }
    }
    if (g) {
      // Nudge the tilt towards gravity (complementary filter). Yaw is left alone.
      const predicted = this.v.copy(this.up).applyQuaternion(this.q);
      this.corr.setFromUnitVectors(predicted, WORLD_UP);
      this.q.premultiply(new THREE.Quaternion().slerp(this.corr, 0.04));
      this.q.normalize();
    }
  }

  calibrate() {
    // Phone basis: up (from gravity), forward = the top of the phone made
    // horizontal (or the back of the phone if it points straight up or down).
    const up = this.up.clone().normalize();
    let f = new THREE.Vector3(0, 1, 0);
    f.addScaledVector(up, -f.dot(up));
    if (f.lengthSq() < 0.05) { f = new THREE.Vector3(0, 0, -1); f.addScaledVector(up, -f.dot(up)); }
    f.normalize();
    const r = new THREE.Vector3().crossVectors(f, up).normalize();
    // Phone basis (r, f, up) -> world basis (+x, -z, +y).
    const phone = new THREE.Matrix4().makeBasis(r, f, up);
    const world = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0));
    this.q.setFromRotationMatrix(world.multiply(phone.transpose()));
    this.calibrated = true;
  }

  // Racket orientation in the world (local +y shaft, +z face normal).
  quaternion(out = new THREE.Quaternion()) { return out.copy(this.q); }

  // A phone-frame vector (e.g. rotation rate, acceleration) in world axes.
  toWorld(v, out = new THREE.Vector3()) { return out.set(v[0], v[1], v[2]).applyQuaternion(this.q); }
}

export const SWING_DEFAULTS = {
  startSpeed: 5,      // rad/s (~290 deg/s): a swing begins
  minPeak: 7,         // rad/s (~400 deg/s): weaker motions are ignored
  releaseRatio: 0.85, // contact is reported once speed falls below this share of the peak
  rearmMs: 300,       // quiet time before the next swing can start
  smashShaftUp: 0.55, // racket pointing this far upwards at contact = smash
  handed: 'right',
};

// Detects swings from the stream of samples (feed times in seconds). Calls onSwing at the moment the
// racket speed has peaked (taken as the contact moment), a few samples after it.
export class SwingDetector {
  constructor(pose, onSwing, opts = {}) {
    this.pose = pose;
    this.onSwing = onSwing;
    this.opts = { ...SWING_DEFAULTS, ...opts };
    this.state = 'idle';
    this.quietSince = 0;
    this.w = new THREE.Vector3();
    this.a = new THREE.Vector3();
    this.q = new THREE.Quaternion();
  }

  feed(sample, t) {
    const o = this.opts;
    if (!ok3(sample.rot)) return null;
    // rotationRate: alpha about z, beta about x, gamma about y (deg/s).
    const [ra, rb, rg] = sample.rot;
    this.pose.toWorld([rb * D2R, rg * D2R, ra * D2R], this.w);
    if (ok3(sample.acc)) this.pose.toWorld(sample.acc, this.a); else this.a.set(0, 0, 0);
    const speed = this.w.length();

    if (this.state === 'idle') {
      if (speed >= o.startSpeed && t - this.quietSince >= 0) {
        this.state = 'active';
        this.s = { start: t, peak: 0, tPeak: t, yaw: 0, lift: 0, n: 0, q: new THREE.Quaternion() };
      } else return null;
    }

    if (this.state === 'active') {
      const s = this.s;
      s.n++;
      s.lift += this.a.y;
      if (speed > s.peak) {
        s.peak = speed; s.tPeak = t; s.yaw = this.w.y; s.wPeak = this.w.clone();
        this.pose.quaternion(s.q);
      }
      if (speed < s.peak * o.releaseRatio || t - s.start > 0.8) {
        this.state = 'cooldown';
        if (s.peak >= o.minPeak) return this.emit(s, t);
      }
      return null;
    }

    // cooldown: wait for the racket to slow down before re-arming
    if (speed < o.startSpeed * 0.6) {
      this.state = 'idle';
      this.quietSince = t + o.rearmMs / 1000;
    }
    return null;
  }

  emit(s, t) {
    const handedSign = this.opts.handed === 'left' ? -1 : 1;
    // Racket shaft pointing up at contact: an overhead (smash). Otherwise the
    // swing direction decides: turning counter-clockwise seen from above
    // (right to left) is a right-hander's forehand, whichever face hits.
    const shaft = new THREE.Vector3(0, 1, 0).applyQuaternion(s.q);
    const type = shaft.y > this.opts.smashShaftUp ? 'smash' : s.yaw * handedSign >= 0 ? 'forehand' : 'backhand';
    // Racket face normal at contact, taken on the side facing the net.
    const n = new THREE.Vector3(0, 0, 1).applyQuaternion(s.q);
    if (n.z > 0) n.negate();
    const faceTilt = Math.asin(Math.max(-1, Math.min(1, n.y))) / D2R;        // + open (face up), - closed
    const faceYaw = Math.atan2(-n.x, -n.z) / D2R;                             // + towards the left
    const swing = {
      t: s.tPeak, detectedAt: t, speed: s.peak, speedDeg: s.peak / D2R, type,
      faceTilt, faceYaw, lift: s.n ? s.lift / s.n : 0, shaftUp: shaft.y,
      hasOrientation: this.pose.hasOrientation,
    };
    this.onSwing?.(swing);
    return swing;
  }
}
