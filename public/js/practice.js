// Step 2 practice court: a ball machine feeds balls, the phone is the racket.
import * as THREE from '../vendor/three.module.min.js';
import { connectPhone } from './host.js';
import { RacketPose, SwingDetector } from './racket.js';
import { COURT, BALL_RADIUS, newBall, step, solveElevation, velocity, spinFor } from './physics.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};

// ---------- Tuning ----------
const TUNE = {
  playerZ: 12.4,          // player stands just behind the baseline
  hitZ: 11.8,             // contact plane, a little in front of the body
  sideOffset: 0.75,       // ball passes this far to the side of the body
  playerSpeed: 7,         // m/s auto movement
  timingWindow: 0.20,     // s either side of the ideal contact moment
  timingAim: 110,         // degrees of aim change per second of early/late
  faceAim: 0.3,           // share of racket face direction added to aim
  faceDepth: 0.35,        // degrees of launch angle per degree of face tilt
  targetDist: 19,         // m from contact to bounce for a neutral face
  machine: [
    { speed: 15, spin: 80, every: 3.6 },
    { speed: 19, spin: 120, every: 3.2 },
    { speed: 24, spin: 160, every: 2.8 },
  ],
};

// ---------- Scene ----------
const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fc3e0);
scene.fog = new THREE.Fog(0x8fc3e0, 40, 90);
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 200);

scene.add(new THREE.HemisphereLight(0xffffff, 0x3a5a40, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(-8, 20, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 18, bottom: -18, near: 1, far: 50 });
scene.add(sun);

function buildCourt() {
  const g = new THREE.Group();
  const surround = new THREE.Mesh(new THREE.PlaneGeometry(40, 50), new THREE.MeshLambertMaterial({ color: 0x3f7f5a }));
  surround.rotation.x = -Math.PI / 2; surround.receiveShadow = true; g.add(surround);
  const court = new THREE.Mesh(new THREE.PlaneGeometry(COURT.doublesHalfWidth * 2, COURT.length), new THREE.MeshLambertMaterial({ color: 0x2f6fa8 }));
  court.rotation.x = -Math.PI / 2; court.position.y = 0.002; court.receiveShadow = true; g.add(court);
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const line = (x1, z1, x2, z2, w = 0.05) => {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 === x2 ? w : len, x1 === x2 ? len : w), lineMat);
    m.rotation.x = -Math.PI / 2; m.position.set((x1 + x2) / 2, 0.004, (z1 + z2) / 2); g.add(m);
  };
  const L = COURT.halfLength, S = COURT.singlesHalfWidth, D = COURT.doublesHalfWidth, SL = COURT.serviceLine;
  for (const z of [-L, L]) line(-D, z, D, z, 0.1);
  for (const x of [-D, D, -S, S]) line(x, -L, x, L);
  for (const z of [-SL, SL]) line(-S, z, S, z);
  line(0, -SL, 0, SL);
  for (const z of [-L, L]) line(0, z, 0, z - Math.sign(z) * 0.2, 0.05);
  // Net
  const net = new THREE.Mesh(new THREE.PlaneGeometry(COURT.netHalfWidth * 2, COURT.netCenter),
    new THREE.MeshLambertMaterial({ color: 0x111111, transparent: true, opacity: 0.55, side: THREE.DoubleSide }));
  net.position.set(0, COURT.netCenter / 2, 0); g.add(net);
  const tape = new THREE.Mesh(new THREE.BoxGeometry(COURT.netHalfWidth * 2, 0.06, 0.02), new THREE.MeshLambertMaterial({ color: 0xffffff }));
  tape.position.set(0, COURT.netCenter, 0); g.add(tape);
  for (const x of [-COURT.netHalfWidth, COURT.netHalfWidth]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, COURT.netPost), new THREE.MeshLambertMaterial({ color: 0x333333 }));
    post.position.set(x, COURT.netPost / 2, 0); post.castShadow = true; g.add(post);
  }
  return g;
}
scene.add(buildCourt());

// Ball machine
const machine = new THREE.Group();
const mBody = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.8, 0.8), new THREE.MeshLambertMaterial({ color: 0xe05a3a }));
mBody.position.y = 0.4; mBody.castShadow = true; machine.add(mBody);
const mTube = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.6), new THREE.MeshLambertMaterial({ color: 0x222222 }));
mTube.rotation.x = Math.PI / 2.6; mTube.position.set(0, 0.95, 0.15); machine.add(mTube);
machine.position.set(0, 0, -COURT.halfLength - 0.6);
scene.add(machine);

// Player: simple body and a racket that follows the phone.
const player = new THREE.Group();
const bodyMat = new THREE.MeshLambertMaterial({ color: 0xf1f1f1 });
const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.75, 4, 12), bodyMat);
torso.position.y = 1.05; torso.castShadow = true; player.add(torso);
const headM = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), new THREE.MeshLambertMaterial({ color: 0xe8b996 }));
headM.position.y = 1.72; headM.castShadow = true; player.add(headM);
const legs = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.6, 4, 10), new THREE.MeshLambertMaterial({ color: 0x1d3557 }));
legs.position.y = 0.42; legs.castShadow = true; player.add(legs);
scene.add(player);

const racket = new THREE.Group();
const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.28), new THREE.MeshLambertMaterial({ color: 0x222222 }));
handle.position.y = 0.14; racket.add(handle);
const throat = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.16), new THREE.MeshLambertMaterial({ color: 0xd7f34a }));
throat.position.y = 0.34; racket.add(throat);
const frame = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.013, 8, 32), new THREE.MeshLambertMaterial({ color: 0xd7f34a }));
frame.scale.set(0.82, 1.1, 1); frame.position.y = 0.58; frame.castShadow = true; racket.add(frame);
const strings = new THREE.Mesh(new THREE.CircleGeometry(0.15, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
strings.scale.set(0.82, 1.1, 1); strings.position.y = 0.58; racket.add(strings);
scene.add(racket);

// Ball and its shadow blob (helps judge height).
const ballM = new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS * 1.6, 16, 12), new THREE.MeshLambertMaterial({ color: 0xdfff4f, emissive: 0x2a3300 }));
ballM.castShadow = true; scene.add(ballM);
const blob = new THREE.Mesh(new THREE.CircleGeometry(0.07, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3 }));
blob.rotation.x = -Math.PI / 2; scene.add(blob);
const marker = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.2, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 }));
marker.rotation.x = -Math.PI / 2; marker.position.y = 0.01; scene.add(marker);

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------- Phone ----------
const pose = new RacketPose();
let handed = store.get('tennis.hand', 'right');
$('hand').value = handed;
const detector = new SwingDetector(pose, (s) => onSwing(s), { handed });

function setStatus(text, state) {
  $('status').textContent = text;
  $('dot').className = `dot ${state || ''}`;
  $('pair').classList.toggle('small', state === 'on');
}
const phone = connectPhone({
  qrEl: $('qr'), urlEl: $('url'), onStatus: setStatus,
  onMotion: (s, t) => { pose.update(s); detector.feed(s, t / 1000); },
  onControl: (msg) => { if (msg.type === 'calibrate') calibrate(); },
});

function calibrate() {
  if (!pose.hasOrientation) { flash('NO PHONE', 'bad'); return; }
  pose.calibrate();
  flash('CALIBRATED', 'meh');
  phone.send({ type: 'buzz', ms: 60 });
}
$('calibrate').onclick = calibrate;
$('hand').onchange = (e) => { handed = e.target.value; detector.opts.handed = handed; store.set('tennis.hand', handed); };
$('level').onchange = (e) => { level = +e.target.value; };

// ---------- Game state ----------
let level = 1;
let paused = false;
let ball = null;            // physics ball
let rally = null;           // { phase: 'incoming'|'outgoing', ... }
let nextFeed = 1.5;         // seconds until the machine fires
const session = { balls: 0, hits: 0, in: 0, streak: 0 };
window.__stats = phone.stats;
const debug = window.__practice = { swings: [], results: [], pose, detector, session, get rally() { return rally; } };

$('pause').onclick = () => togglePause();
function togglePause() { paused = !paused; $('pause').firstChild.textContent = paused ? 'Resume ' : 'Pause '; }
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT') return;
  if (e.key === 'c' || e.key === 'C') calibrate();
  if (e.key === ' ') { e.preventDefault(); togglePause(); }
});

const rand = (a, b) => a + Math.random() * (b - a);

function feedBall(now) {
  const m = TUNE.machine[level];
  const from = [rand(-1.5, 1.5), 1.0, -COURT.halfLength - 0.3];
  machine.position.x = from[0];
  // Aim to bounce between the service line and the baseline, somewhere across the court.
  const target = [rand(-3.0, 3.0), rand(COURT.serviceLine + 0.5, COURT.halfLength - 2.2)];
  const dx = target[0] - from[0], dz = target[1] - from[2];
  const heading = Math.atan2(dx, dz) * 180 / Math.PI;   // towards +z
  const dist = Math.hypot(dx, dz);
  const spinOf = (dir) => spinFor(dir, m.spin);
  // solveElevation works in the "towards -z" frame; mirror z for a ball heading to +z.
  const mirrored = [from[0], from[1], -from[2]];
  const elev = solveElevation(mirrored, -heading, m.speed, spinOf, dist);
  const v = velocity(-heading, elev, m.speed);
  v[2] = -v[2];
  const dir = v.map((x) => x / m.speed);
  ball = newBall(from, v, spinOf(dir));
  // Predict where the ball crosses the contact plane after its bounce.
  const sim = newBall(from, v, spinOf(dir));
  let cross = null;
  for (let i = 0; i < 2000 && !cross; i++) {
    const pz = sim.p[2];
    step(sim, 1 / 240);
    if (sim.bounces >= 1 && pz < TUNE.hitZ && sim.p[2] >= TUNE.hitZ) cross = { t: sim.t, p: [...sim.p] };
  }
  if (!cross) cross = { t: sim.t, p: [...sim.p] };
  const forehand = (handed === 'right' ? cross.p[0] >= -0.3 : cross.p[0] <= 0.3);
  const side = (forehand ? 1 : -1) * (handed === 'right' ? 1 : -1);
  rally = {
    phase: 'incoming', launched: now, crossAt: now + cross.t, crossP: cross.p, actualCross: null,
    forehand, targetX: cross.p[0] - side * TUNE.sideOffset, hit: false,
  };
  session.balls++;
  updateSession();
}

function onSwing(s) {
  debug.swings.push(s);
  showSwing(s);
  if (!rally || rally.phase !== 'incoming' || rally.hit) return;
  const crossAt = rally.actualCross?.t ?? rally.crossAt;
  const dt = s.t - crossAt;              // + late, - early
  if (Math.abs(dt) > TUNE.timingWindow) {
    $('h-timing').textContent = dt < 0 ? `${(-dt * 1000).toFixed(0)} ms early, missed` : `${(dt * 1000).toFixed(0)} ms late, missed`;
    return;
  }
  hitBall(s, dt);
}

function hitBall(s, dt) {
  rally.hit = true;
  const handSign = handed === 'right' ? 1 : -1;
  const fhSign = s.type === 'forehand' ? 1 : -1;
  const speed = THREE.MathUtils.clamp(14 + (s.speed - 7) * 1.25, 12, 40);
  // Early contact pulls the ball (a right-hander's forehand goes left), late pushes it.
  let heading = -dt * TUNE.timingAim * fhSign * handSign;
  if (s.hasOrientation) heading += s.faceYaw * TUNE.faceAim;
  heading = THREE.MathUtils.clamp(heading, -28, 28);
  const topspin = THREE.MathUtils.clamp(120 + s.lift * 22, -200, 450);
  const from = rally.actualCross ? rally.actualCross.p : [...ball.p];
  from[1] = Math.max(from[1], 0.3);
  const spinOf = (dir) => spinFor(dir, topspin);
  let elev = solveElevation(from, heading, speed, spinOf, TUNE.targetDist);
  if (s.hasOrientation) elev += THREE.MathUtils.clamp(s.faceTilt, -40, 40) * TUNE.faceDepth;
  const v = velocity(heading, elev, speed);
  ball = newBall(from, v, spinOf(v.map((x) => x / speed)));
  rally.phase = 'outgoing';
  rally.shot = { speed, heading, elev, topspin, dt };
  session.hits++;
  updateSession();
  phone.send({ type: 'buzz', ms: 35 });
  $('h-timing').textContent = Math.abs(dt) < 0.03 ? 'perfect' : dt < 0 ? `${(-dt * 1000).toFixed(0)} ms early` : `${(dt * 1000).toFixed(0)} ms late`;
  $('h-ball').textContent = `${(speed * 3.6).toFixed(0)} km/h`;
  $('h-spin').textContent = topspin > 60 ? `topspin ${(topspin * 9.55).toFixed(0)} rpm` : topspin < -30 ? `slice ${(-topspin * 9.55).toFixed(0)} rpm` : 'flat';
}

function showSwing(s) {
  $('h-type').textContent = s.type;
  $('h-speed').textContent = `${s.speedDeg.toFixed(0)} °/s`;
  $('h-face').textContent = s.hasOrientation ? `${s.faceTilt >= 0 ? 'open' : 'closed'} ${Math.abs(s.faceTilt).toFixed(0)}°, ${s.faceYaw >= 0 ? 'left' : 'right'} ${Math.abs(s.faceYaw).toFixed(0)}°` : 'no orientation';
  $('h-timing').textContent = '–';
}

function finishRally(result, cls) {
  debug.results.push(result);
  if (result === 'IN' || result === 'DEEP') { session.in++; session.streak++; } else session.streak = 0;
  updateSession();
  flash(result, cls);
  rally.phase = 'done';
  nextFeed = TUNE.machine[level].every - 1.2;
}

function updateSession() {
  $('s-balls').textContent = session.balls;
  $('s-hits').textContent = session.hits;
  $('s-in').textContent = session.in;
  $('s-streak').textContent = session.streak;
}

let flashTimer = 0;
function flash(text, cls) {
  const el = $('result');
  el.textContent = text;
  el.className = `show ${cls}`;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { el.className = ''; }, 1100);
}

// Test hook: a perfectly timed forehand for the next incoming ball.
debug.perfectSwing = () => new Promise((resolve) => {
  const wait = () => {
    if (!rally || rally.phase !== 'incoming') { setTimeout(wait, 20); return; }
    const at = rally.crossAt;
    setTimeout(() => {
      const t = performance.now() / 1000;
      const s = { t, detectedAt: t, speed: 16, speedDeg: 917, type: 'forehand', faceTilt: 0, faceYaw: 0, lift: 2, hasOrientation: true };
      onSwing(s); resolve(s);
    }, Math.max(0, (at - performance.now() / 1000) * 1000));
  };
  wait();
});

// ---------- Loop ----------
const SUB = 1 / 240;
let last = performance.now() / 1000;
let acc = 0;
const rq = new THREE.Quaternion();

function update(now, dt) {
  if (!rally || rally.phase === 'done') {
    nextFeed -= dt;
    if (nextFeed <= 0) { nextFeed = TUNE.machine[level].every; feedBall(now); }
  }
  if (ball) {
    acc += dt;
    while (acc >= SUB) {
      acc -= SUB;
      const pz = ball.p[2];
      const ev = step(ball, SUB);
      if (!rally) continue;
      if (rally.phase === 'incoming') {
        if (!rally.actualCross && ball.bounces >= 1 && pz < TUNE.hitZ && ball.p[2] >= TUNE.hitZ) rally.actualCross = { t: now, p: [...ball.p] };
        if (ball.p[2] > TUNE.hitZ + 1 && !rally.hit && now - (rally.actualCross?.t ?? rally.crossAt) > TUNE.timingWindow + 0.05) finishRally('MISS', 'bad');
        if (ball.done) finishRally('MISS', 'bad');
      } else if (rally.phase === 'outgoing') {
        if (ev.includes('net')) finishRally('NET', 'bad');
        else if (ev.includes('bounce') && ball.bounces === 1) {
          const [x, z] = ball.firstBounce;
          const inside = Math.abs(x) <= COURT.singlesHalfWidth + BALL_RADIUS && z < 0 && z >= -COURT.halfLength - BALL_RADIUS;
          if (inside) finishRally(z < -COURT.serviceLine ? 'DEEP' : 'IN', 'good');
          else finishRally(z >= 0 ? 'SHORT' : 'OUT', 'bad');
          marker.position.set(x, 0.01, z);
          marker.material.color.set(inside ? 0xd7f34a : 0xff6a5a);
          marker.material.opacity = 0.9;
        }
      }
    }
  }
  // Player moves to the incoming ball.
  const tx = rally && rally.phase === 'incoming' ? rally.targetX : 0;
  const dx = tx - player.position.x;
  player.position.x += Math.sign(dx) * Math.min(Math.abs(dx), TUNE.playerSpeed * dt);
  player.position.z = TUNE.playerZ;
  marker.material.opacity = Math.max(0, marker.material.opacity - dt * 0.4);
}

function render() {
  // Racket at the hand, on the forehand side, oriented like the phone.
  const side = handed === 'right' ? 1 : -1;
  racket.position.set(player.position.x + side * 0.3, 1.0, player.position.z - 0.25);
  if (pose.hasOrientation) racket.quaternion.copy(pose.quaternion(rq));
  if (ball) {
    ballM.position.set(...ball.p);
    blob.position.set(ball.p[0], 0.006, ball.p[2]);
    const h = Math.max(0, ball.p[1]);
    blob.scale.setScalar(1 + h * 0.3);
    blob.material.opacity = 0.35 / (1 + h * 0.6);
  }
  camera.position.set(player.position.x * 0.6 - side * 0.7, 2.7, TUNE.playerZ + 4.2);
  camera.lookAt(player.position.x * 0.3, 0.6, -3);
  renderer.render(scene, camera);
}

function tick() {
  const now = performance.now() / 1000;
  const dt = Math.min(now - last, 0.05);
  last = now;
  if (!paused) update(now, dt);
  render();
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

setInterval(() => {
  const st = phone.stats;
  $('s-lat').textContent = st.rtt != null && st.connected ? `${(st.rtt / 2).toFixed(0)} ms` : '–';
}, 1000);
