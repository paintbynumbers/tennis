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
        this.s = { startUp: this.shNow.y, start: t, peak: 0, tPeak: t, turn: 0, lastHeading: this.heading(), lift: 0, fwd: 0, pathW: 0, n: 0, q: new THREE.Quaternion(), hv: new THREE.Vector3() };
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
      faceTilt, faceYaw, pathDeg, lift: pathDeg / 10, shaft: shaft.toArray(), shaftUp: shaft.y, startUp: s.startUp, turnDeg: s.turn / D2R,
      hasOrientation: this.pose.hasOrientation,
    };
    this.onSwing?.(swing);
    return swing;
  }
}


export const NET_GESTURE_DEFAULTS = {
  netUpFrom: 55,      // degrees: the racket must start pointing at least this far up (phone upright)
  netAmp: 25,         // degrees each move must tip the racket forward or back
  netMoveTime: 0.35,  // s: each move must take no longer than this (quick, not a slow drift)
  netWindow: 1.5,     // s for the whole extension - flexion - extension
  netQuiet: 0.6,      // s after a swing during which the gesture is ignored
};

// Net rush gesture, from the racket's tilt alone (the orientation angles):
// racket held upright in front (elbow half bent, face to the side), then a
// quick elbow extension (racket tips forward), a quick flexion (back up) and a
// quick extension again. The game toggles: at the baseline it rushes the net,
// at the net it goes back. Feed times in seconds.
export class NetGesture {
  constructor(pose, onGesture, opts = {}, onMove = null) {
    this.pose = pose;
    this.onGesture = onGesture;
    this.onMove = onMove;       // each move of the pattern that counts (feedback while learning it)
    this.opts = { ...NET_GESTURE_DEFAULTS, ...opts };
    this.q = new THREE.Quaternion();
    this.v = new THREE.Vector3();
    this.reset(null, 0);
    this.busyUntil = -Infinity;
  }

  reset(e, t) { this.steps = []; this.want = 'down'; this.ext = e == null ? null : { e, t }; }

  // Call when a swing is detected: the gesture is ignored for a moment.
  mute(t) { this.busyUntil = Math.max(this.busyUntil, t + this.opts.netQuiet); this.reset(null, t); }

  // Racket elevation in degrees: 90 = pointing straight up, 0 = level.
  elevation() { return Math.asin(Math.max(-1, Math.min(1, this.v.set(0, 1, 0).applyQuaternion(this.pose.quaternion(this.q)).y))) / D2R; }

  feed(sample, t) {
    const o = this.opts;
    if (!this.pose.hasOrientation || t < this.busyUntil) return false;
    const e = this.elevation();
    if (!this.ext) { this.ext = { e, t }; return false; }
    if (this.steps.length && t - this.steps[0] > o.netWindow) this.reset(e, t);
    const down = this.want === 'down';
    // Follow the highest point (before tipping forward) or the lowest (before coming back up).
    // Holding still near it (within 3°, sensor jitter) keeps its time current, so a
    // quick move after a pause still counts as quick.
    if (down ? e > this.ext.e : e < this.ext.e) { this.ext = { e, t }; return false; }
    if (Math.abs(e - this.ext.e) < 3) { this.ext.t = t; return false; }
    if ((down ? this.ext.e - e : e - this.ext.e) < o.netAmp) return false;
    const quick = t - this.ext.t <= o.netMoveTime;
    const startsUp = this.steps.length > 0 || this.ext.e >= o.netUpFrom;
    if (!quick || !startsUp) { this.reset(e, t); return false; }
    this.steps.push(t);
    this.want = down ? 'up' : 'down';
    this.ext = { e, t };
    if (this.steps.length === 3) {             // extension, flexion, extension
      this.reset(e, t);
      this.onGesture?.();
      return true;
    }
    this.onMove?.(this.steps.length);
    return false;
  }
}
