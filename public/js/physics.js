// Tennis ball flight: gravity, air drag, Magnus force from spin, bounces and
// the net. World: metres, y up, net at z = 0, near (player) side z > 0.
export const COURT = {
  length: 23.77, halfLength: 11.885,
  singlesHalfWidth: 4.115, doublesHalfWidth: 5.485,
  serviceLine: 6.40,
  netCenter: 0.914, netPost: 1.07, netHalfWidth: 6.4,
};
export const BALL_RADIUS = 0.0335;
const G = 9.81;
const DRAG = 0.0204;     // 0.5 * rho * Cd * A / m   (rho 1.2, Cd 0.55, A = pi r^2, m 0.057 kg)
const MAGNUS = 0.0011;   // tuned lift per (rad/s * m/s)
const RESTITUTION = 0.75;
const FRICTION = 0.72;   // share of horizontal speed kept after a bounce

export function netHeight(x) {
  const t = Math.min(Math.abs(x) / COURT.netHalfWidth, 1);
  return COURT.netCenter + (COURT.netPost - COURT.netCenter) * t;
}

export function newBall(pos, vel, spin = [0, 0, 0]) {
  return { p: [...pos], v: [...vel], w: [...spin], bounces: 0, firstBounce: null, hitNet: false, done: false, t: 0 };
}

// Advances the ball by dt seconds. Returns events: 'bounce', 'net'.
export function step(b, dt, events = []) {
  if (b.done) return events;
  const [vx, vy, vz] = b.v;
  const sp = Math.hypot(vx, vy, vz);
  const [wx, wy, wz] = b.w;
  // a = g - k|v|v + c (w x v)
  const ax = -DRAG * sp * vx + MAGNUS * (wy * vz - wz * vy);
  const ay = -G - DRAG * sp * vy + MAGNUS * (wz * vx - wx * vz);
  const az = -DRAG * sp * vz + MAGNUS * (wx * vy - wy * vx);
  const prevZ = b.p[2];
  b.v[0] += ax * dt; b.v[1] += ay * dt; b.v[2] += az * dt;
  b.p[0] += b.v[0] * dt; b.p[1] += b.v[1] * dt; b.p[2] += b.v[2] * dt;
  b.t += dt;

  // Net: crossing z = 0 below the tape.
  if (!b.hitNet && Math.sign(prevZ) !== Math.sign(b.p[2]) && Math.abs(b.p[0]) < COURT.netHalfWidth + 0.5) {
    if (b.p[1] < netHeight(b.p[0]) + BALL_RADIUS) {
      b.hitNet = true;
      b.p[2] = prevZ > 0 ? 0.05 : -0.05;
      b.v = [b.v[0] * 0.1, Math.min(b.v[1], 0), -b.v[2] * 0.05];
      b.w = [0, 0, 0];
      events.push('net');
    }
  }
  // Ground.
  if (b.p[1] < BALL_RADIUS) {
    b.p[1] = BALL_RADIUS;
    if (b.v[1] < 0) {
      if (b.bounces === 0) b.firstBounce = [b.p[0], b.p[2]];
      b.bounces++;
      // Spin about the axis across the flight: + topspin, - backspin.
      const vh = Math.hypot(b.v[0], b.v[2]);
      const top = vh > 1e-6 ? (b.w[0] * b.v[2] - b.w[2] * b.v[0]) / vh : 0;
      // Topspin keeps more pace and kicks up a little higher; backspin (slice)
      // loses a bit more pace and stays low, but always skids on forwards.
      b.v[1] = -b.v[1] * RESTITUTION * (1 + Math.max(-0.15, Math.min(0.1, top * 0.0005)));
      const keep = FRICTION * (1 + Math.max(-0.22, Math.min(0.15, top * 0.0012)));
      b.v[0] *= keep;
      b.v[2] *= keep;
      b.w = b.w.map((x) => x * 0.5);
      events.push('bounce');
      if (Math.abs(b.v[1]) < 0.4) { b.v[1] = 0; b.done = true; }
    }
  }
  return events;
}

// Simulates until the first bounce (or a limit). Returns the bounce point and time.
export function predictBounce(pos, vel, spin, maxT = 4, dt = 1 / 240) {
  const b = newBall(pos, vel, spin);
  while (b.t < maxT) {
    const ev = step(b, dt);
    if (ev.includes('net')) return { net: true, t: b.t, p: [...b.p] };
    if (ev.includes('bounce')) return { net: false, t: b.t, p: [...b.p] };
  }
  return null;
}

// Finds the launch elevation (degrees) that makes a ball with the given speed,
// heading and spin land `dist` metres away horizontally. Bisection on angle.
export function solveElevation(pos, headingDeg, speed, spinFn, dist, lo = -12, hi = 40) {
  const h = headingDeg * Math.PI / 180;
  const land = (elev) => {
    const e = elev * Math.PI / 180;
    const dir = [-Math.sin(h) * Math.cos(e), Math.sin(e), -Math.cos(h) * Math.cos(e)];
    const vel = dir.map((d) => d * speed);
    const r = predictBounce(pos, vel, spinFn(dir));
    if (!r) return Infinity;
    return Math.hypot(r.p[0] - pos[0], r.p[2] - pos[2]);
  };
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    if (land(mid) < dist) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// Velocity vector from heading (0 = towards -z, positive = towards -x / left),
// elevation (degrees) and speed.
export function velocity(headingDeg, elevDeg, speed) {
  const h = headingDeg * Math.PI / 180, e = elevDeg * Math.PI / 180;
  return [-Math.sin(h) * Math.cos(e) * speed, Math.sin(e) * speed, -Math.cos(h) * Math.cos(e) * speed];
}

// Topspin (positive) / backspin (negative) in rad/s around the axis
// perpendicular to the flight direction.
export function spinFor(dir, topspin) {
  const ax = dir[2], az = -dir[0];
  const l = Math.hypot(ax, az) || 1;
  // w x v points down for topspin.
  return [(ax / l) * topspin, 0, (az / l) * topspin];
}
