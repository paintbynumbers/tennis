// Binary format for one motion sample sent phone -> desktop.
// 15 float64 values (120 bytes). Missing sensor values are NaN.
//  0 seq          running sample counter
//  1 t            phone clock, ms (performance.now())
//  2-4 acc        acceleration without gravity, m/s^2 (x, y, z)
//  5-7 accG       acceleration including gravity, m/s^2 (x, y, z)
//  8-10 rot       rotation rate, deg/s (alpha, beta, gamma)
//  11-13 orient   orientation, deg (alpha, beta, gamma)
//  14 interval    sensor interval reported by the browser, ms
export const MOTION_FIELDS = 15;

export function encodeMotion(s) {
  const a = new Float64Array(MOTION_FIELDS);
  a[0] = s.seq; a[1] = s.t;
  a.set(s.acc, 2); a.set(s.accG, 5); a.set(s.rot, 8); a.set(s.orient, 11);
  a[14] = s.interval;
  return a.buffer;
}

export function decodeMotion(buf) {
  const a = new Float64Array(buf);
  return {
    seq: a[0], t: a[1],
    acc: [a[2], a[3], a[4]],
    accG: [a[5], a[6], a[7]],
    rot: [a[8], a[9], a[10]],
    orient: [a[11], a[12], a[13]],
    interval: a[14],
  };
}

const n = (v) => (typeof v === 'number' ? v : NaN);
export const vec3 = (o, keys) => (o ? keys.map((k) => n(o[k])) : [NaN, NaN, NaN]);
