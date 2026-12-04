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
  rearmMs: 120,       // quiet time after a swing before the next one can start
  minForward: 0.3,    // share of the racket head's motion that must go forwards (towards the net):
                      // a take-back or moving the racket across to the other side is not a swing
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
    this.hv = new THREE.Vector3();
    this.shNow = new THREE.Vector3();
    this.shPrev = null;
  }

  feed(sample, t) {
    const o = this.opts;
    if (!ok3(sample.rot)) return null;
    // rotationRate: alpha about z, beta about x, gamma about y (deg/s).
    const [ra, rb, rg] = sample.rot;
    this.pose.toWorld([rb * D2R, rg * D2R, ra * D2R], this.w);
    if (ok3(sample.acc)) this.pose.toWorld(sample.acc, this.a); else this.a.set(0, 0, 0);
    // Racket head motion from the orientation (the same source as the racket
    // pose, so it can't disagree with it): how the shaft tip moved since the
    // last sample. Gives the swing path and tells which face meets the ball.
    this.shNow.set(0, 1, 0).applyQuaternion(this.pose.quaternion(this.q));
    if (this.shPrev) this.hv.subVectors(this.shNow, this.shPrev); else this.hv.set(0, 0, 0);
    this.shPrev = (this.shPrev || new THREE.Vector3()).copy(this.shNow);
    const speed = this.w.length();

    if (this.state === 'idle') {
      if (speed >= o.startSpeed && t - this.quietSince >= 0) {
        this.state = 'active';
        this.s = { start: t, peak: 0, tPeak: t, turn: 0, lastHeading: this.heading(), lift: 0, fwd: 0, pathW: 0, n: 0, q: new THREE.Quaternion(), hv: new THREE.Vector3() };
      } else return null;
    }

    if (this.state === 'active') {
      const s = this.s;
      s.n++;
      // Swing path: the vertical share of the racket head's motion, low-to-high (+)
      // or high-to-low (-). Faster samples weigh more, so the path near contact wins.
      const hv = this.hv;
      const m = hv.length();
      if (m > 1e-6) { s.lift += hv.y * m; s.fwd -= hv.z * m; s.pathW += m * m; }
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
        if (m > 1e-6) s.hv.copy(hv);
      }
      if (speed < s.peak * o.releaseRatio || t - s.start > 0.8) {
        // Forward share of the racket head's path (1 = straight at the net, - = backwards).
        // Without orientation there is no path: take every swing.
        const forward = s.pathW > 0 ? s.fwd / s.pathW : 1;
        if (s.peak >= o.minPeak && forward >= o.minForward) {
          this.state = 'cooldown';
          return this.emit(s, t);
        }
        // Not a stroke (too slow, or the racket was being taken back or moved
        // across to the other side). Don't hold up the stroke that usually
        // follows straight after: re-arm as soon as the racket slows down or
        // starts speeding up again.
        this.state = 'settle';
        this.lastSpeed = speed;
      }
      return null;
    }

    if (this.state === 'settle') {
      if (speed < o.startSpeed * 0.6 || speed > this.lastSpeed) { this.state = 'idle'; this.quietSince = t; }
      this.lastSpeed = speed;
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
    // Racket face normal at contact, taken on the face that meets the ball: the
    // one facing the way the racket head moves. So either side of the phone, on
    // a forehand or a backhand, gives the same answer for the same racket angle.
    const n = new THREE.Vector3(0, 0, 1).applyQuaternion(s.q);
    if (s.hv.lengthSq() > 1e-12 ? n.dot(s.hv) < 0 : n.z > 0) n.negate();
    const faceTilt = Math.asin(Math.max(-1, Math.min(1, n.y))) / D2R;        // + open (face up), - closed
    const faceYaw = Math.atan2(-n.x, -n.z) / D2R;                             // + towards the left
    const pathDeg = s.pathW > 0 ? Math.asin(Math.max(-1, Math.min(1, s.lift / s.pathW))) / D2R : 0;
    const swing = {
      t: s.tPeak, detectedAt: t, speed: s.peak, speedDeg: s.peak / D2R, type,
      // lift = upward swing path in tens of degrees (2.5 = a 25° low-to-high path).
      // Sideways direction of the racket head at contact: + moving right, - moving left.
      pathSideDeg: s.hv.lengthSq() > 1e-12 ? Math.asin(Math.max(-1, Math.min(1, s.hv.x / s.hv.length()))) / D2R : 0,
      faceTilt, faceYaw, pathDeg, lift: pathDeg / 10, shaft: shaft.toArray(), shaftUp: shaft.y, turnDeg: s.turn / D2R,
      hasOrientation: this.pose.hasOrientation,
    };
    this.onSwing?.(swing);
    return swing;
  }
}


export const FLICK_DEFAULTS = {
  flickAccel: 10,     // m/s^2 forward (or backward) push of the phone that counts as a flick
  flickMaxRot: 6.5,   // rad/s: a flick may turn the phone a little, but less than the smallest swing (minPeak 7)
  flickGap: 0.7,      // s: the second flick must follow the first within this time
  flickBrake: 0.3,    // s: a push the other way this soon after a flick is just the hand stopping it
  flickQuiet: 0.6,    // s after a swing during which flicks are ignored
};

// Net rush gesture: two quick jabs of the phone along the racket's forward
// direction (towards the screen), the same way both times. The game toggles:
// at the baseline it rushes the net, at the net it goes back. The direction is
// reported (+1 forward, -1 back) but not relied on, since some phones report
// acceleration with the opposite sign. A jab turns the phone far less than a
// swing, so it can't be a swing and a swing can't be a jab. Feed times in seconds.
export class FlickDetector {
  constructor(pose, onFlick, opts = {}, onJab = null) {
    this.pose = pose;
    this.onFlick = onFlick;     // onFlick(+1) = forward twice, onFlick(-1) = back twice
    this.onJab = onJab;         // each single jab that counts (feedback while learning the gesture)
    this.opts = { ...FLICK_DEFAULTS, ...opts };
    this.a = new THREE.Vector3();
    this.armed = true;
    this.last = null;           // { dir, t } of the last flick
    this.rotT = -Infinity;      // last time the phone was turning fast
    this.busyUntil = -Infinity; // e.g. a swing: ignore flicks until then
  }

  // Call when a swing is detected (or anything else that should mute flicks for a moment).
  mute(t) { this.busyUntil = Math.max(this.busyUntil, t + this.opts.flickQuiet); }

  feed(sample, t) {
    const o = this.opts;
    // Without gravity-free acceleration, the one with gravity does: gravity is vertical, the flick horizontal.
    const acc = sample.acc.every(Number.isFinite) ? sample.acc : sample.accG;
    if (!this.pose.hasOrientation || !acc?.every(Number.isFinite)) return null;
    if (sample.rot.every(Number.isFinite) && Math.hypot(...sample.rot) * D2R > o.flickMaxRot) this.rotT = t;
    const fwd = -this.pose.toWorld(acc, this.a).z;           // + towards the net
    const mag = Math.abs(fwd);
    if (!this.armed) {
      if (mag < o.flickAccel * 0.4) this.armed = true;
      return null;
    }
    if (mag < o.flickAccel) return null;
    this.armed = false;
    if (t - this.rotT < 0.15 || t < this.busyUntil) { this.last = null; return null; }
    const dir = Math.sign(fwd);
    const prev = this.last;
    if (prev && dir !== prev.dir && t - prev.t < o.flickBrake) return null;   // stopping the last flick
    if (prev && dir === prev.dir && t - prev.t <= o.flickGap) {
      this.last = null;
      this.onFlick?.(dir);
      return dir;
    }
    this.last = { dir, t };
    this.onJab?.(dir);
    return null;
  }
}
