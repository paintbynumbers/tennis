// Phone motion -> racket pose and swings.
//
// Coordinates: the game world is Three.js style, metres, y up. The player
// stands at the near baseline (+z) and faces the net and the far side (-z);
// +x is the player's right.
//
// Phone frame (W3C DeviceOrientation): x to the right of the screen, y to the
// top of the phone, z out of the screen. The phone is the racket handle:
// its top (+y) is the racket shaft, its screen normal (+z) the racket face.
//
// The racket pose comes from the browser's deviceorientation angles. The
// gyroscope's rotation rate is used only for its size (swing speed), never
// for directions: phones disagree on its axes.
//
// Calibration: hold the phone like a racket pointing at the screen, top of
// the phone forward, phone on its edge, and calibrate. The forward direction
// then maps to -z (towards the net).
import * as THREE from '../vendor/three.module.min.js';

const D2R = Math.PI / 180;
const ok3 = (v) => v.every(Number.isFinite);

export class RacketPose {
  constructor() {
    this.qEarth = new THREE.Quaternion();   // phone -> earth (x east, y north, z up)
    this.qMap = new THREE.Quaternion();     // earth -> game world, set by calibrate()
    this.calibrated = false;
    this.hasOrientation = false;
    this.euler = new THREE.Euler();
  }

  update(sample) {
    const [a, b, g] = sample.orient;
    if (ok3(sample.orient)) {
      // W3C: R = Rz(alpha) * Rx(beta) * Ry(gamma)
      this.euler.set(b * D2R, g * D2R, a * D2R, 'ZXY');
      this.qEarth.setFromEuler(this.euler);
      this.hasOrientation = true;
      if (!this.calibrated) this.calibrate();
    }
  }

  calibrate() {
    // Forward = the phone's top direction, flattened to horizontal. If the
    // phone points straight up or down, fall back to the back of the phone.
    const up = new THREE.Vector3(0, 0, 1);
    let f = new THREE.Vector3(0, 1, 0).applyQuaternion(this.qEarth);
    f.z = 0;
    if (f.lengthSq() < 0.05) { f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.qEarth); f.z = 0; }
    if (f.lengthSq() < 1e-6) f.set(0, 1, 0);
    f.normalize();
    const r = new THREE.Vector3().crossVectors(f, up).normalize();
    // Earth basis (r, f, up) -> world basis (+x, -z, +y).
    const earth = new THREE.Matrix4().makeBasis(r, f, up);
    const world = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0));
    const m = world.multiply(earth.transpose());
    this.qMap.setFromRotationMatrix(m);
    this.calibrated = this.hasOrientation;
  }

  // Racket orientation in the world (local +y shaft, +z face normal).
  quaternion(out = new THREE.Quaternion()) { return out.copy(this.qMap).multiply(this.qEarth); }

  // A phone-frame vector (e.g. rotation rate, acceleration) in world axes.
  toWorld(v, out = new THREE.Vector3()) { return out.set(v[0], v[1], v[2]).applyQuaternion(this.quaternion(tmpQ)); }
}
const tmpQ = new THREE.Quaternion();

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
    this.sh = new THREE.Vector3();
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
        this.s = { start: t, peak: 0, tPeak: t, turn: 0, lastHeading: this.heading(), lift: 0, n: 0, q: new THREE.Quaternion() };
      } else return null;
    }

    if (this.state === 'active') {
      const s = this.s;
      s.n++;
      s.lift += this.a.y;
      // How far the racket shaft has turned about the vertical (counter-clockwise +).
      const h = this.heading();
      if (h != null && s.lastHeading != null) {
        let d = h - s.lastHeading;
        if (d > Math.PI) d -= 2 * Math.PI;
        if (d < -Math.PI) d += 2 * Math.PI;
        s.turn += d;
      }
      if (h != null) s.lastHeading = h;
      if (speed > s.peak) {
        s.peak = speed; s.tPeak = t;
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

  // Heading of the racket shaft in the horizontal plane (radians), or null when it points nearly straight up or down.
  heading() {
    const sh = this.sh.set(0, 1, 0).applyQuaternion(this.pose.quaternion(this.q));
    if (sh.x * sh.x + sh.z * sh.z < 0.04) return null;
    return Math.atan2(-sh.x, -sh.z);
  }

  emit(s, t) {
    const handedSign = this.opts.handed === 'left' ? -1 : 1;
    // Racket shaft pointing up at contact: an overhead (smash). Otherwise the
    // swing direction decides: the shaft turning counter-clockwise seen from
    // above (right to left) is a right-hander's forehand, whichever face hits.
    const shaft = new THREE.Vector3(0, 1, 0).applyQuaternion(s.q);
    const type = shaft.y > this.opts.smashShaftUp ? 'smash' : s.turn * handedSign >= 0 ? 'forehand' : 'backhand';
    // Racket face normal at contact, taken on the side facing the net.
    const n = new THREE.Vector3(0, 0, 1).applyQuaternion(s.q);
    if (n.z > 0) n.negate();
    const faceTilt = Math.asin(Math.max(-1, Math.min(1, n.y))) / D2R;        // + open (face up), - closed
    const faceYaw = Math.atan2(-n.x, -n.z) / D2R;                             // + towards the left
    const swing = {
      t: s.tPeak, detectedAt: t, speed: s.peak, speedDeg: s.peak / D2R, type,
      faceTilt, faceYaw, lift: s.n ? s.lift / s.n : 0, shaftUp: shaft.y, turnDeg: s.turn / D2R,
      hasOrientation: this.pose.hasOrientation,
    };
    this.onSwing?.(swing);
    return swing;
  }
}

// Racket position from the phone's acceleration (gravity removed). Phones
// cannot track position for long: integrating acceleration drifts within a
// second. So this follows quick moves (a push forward, a lift, a step back)
// and then glides back to the rest point. Result in metres, world frame.
export class RacketShift {
  constructor(pose, opts = {}) {
    this.pose = pose;
    this.opts = { damp: 0.35, home: 0.6, max: 0.5, ...opts }; // s, s, m
    this.v = new THREE.Vector3();
    this.p = new THREE.Vector3();
    this.a = new THREE.Vector3();
  }

  feed(sample) {
    const { damp, home, max } = this.opts;
    if (!ok3(sample.acc) || !this.pose.hasOrientation) return;
    const dt = Math.min(0.05, Math.max(0.004, (sample.interval || 16) / 1000));
    this.pose.toWorld(sample.acc, this.a);
    if (this.a.lengthSq() < 0.04) this.a.set(0, 0, 0);     // ignore sensor noise when still
    this.v.addScaledVector(this.a, dt).multiplyScalar(Math.exp(-dt / damp));
    this.p.addScaledVector(this.v, dt).multiplyScalar(Math.exp(-dt / home));
    if (this.p.length() > max) this.p.setLength(max);
  }

  reset() { this.v.set(0, 0, 0); this.p.set(0, 0, 0); }
}
