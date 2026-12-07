// Step 2 practice court: a ball machine feeds balls, the phone is the racket.
import * as THREE from '../vendor/three.module.min.js';
import { connectPhone } from './host.js';
import { RacketPose, SwingDetector, NetGesture } from './racket.js';
import { tuningSpec, setupTuning } from './tuning.js';
import { newMatch, addPoint, pointCall, server, serveSide as matchServeSide } from './score.js';
import { createShotInfo, swingCard } from './shotinfo.js';
import { setupTwoPlayer } from './twoplayer.js';
import { COURT, BALL_RADIUS, newBall, step, solveElevation, velocity, spinFor, predictBounce } from './physics.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};

// ---------- Tuning ----------
const TUNE = {
  infoShow: 6,            // s the shot info card stays on screen
  playerZ: 12.4,          // player stands just behind the baseline
  hitZ: 11.8,             // contact plane, a little in front of the body
  sideFore: 1.05,         // forehand: ball passes this far to the side of the body
  sideBack: 0.9,          // backhand: same, on the other side
  bodyTurn: 0.5,          // share of the racket's turn the shoulders follow (wind-up away, then into the swing)
  playerSpeed: 7,         // m/s auto movement
  netZ: 3.2,              // m from the net where the player stands to volley
  volleyReach: 0.6,       // m in front of the body the ball is volleyed
  volleyHigh: 1.7,        // m: a loopy ball is volleyed where it has come down to this height (step back to meet it)
  volleyDeep: 6.4,        // m from the net: a ball that only comes down behind this goes over you (back to the baseline)
  volleyBase: 11,         // m/s volley speed from a minimum swing (a short punch)
  volleyPerRad: 0.6,      // m/s more per rad/s of racket speed
  volleyPace: 0.3,        // share of the incoming ball's speed a volley sends back
  volleyDist: 10,         // m from contact to bounce for a neutral volley
  volleySpin: -30,        // rad/s: a neutral volley has a little backspin (a punch, not a full swing)
  timingWindow: 0.20,     // s either side of the ideal contact moment
  cpuSpeed: 6,            // m/s the computer opponent runs
  cpuError: 0.15,         // share of the opponent's shots that miss (net, long or wide)
  cpuFault: 0.3,          // share of the computer's first serves that miss (second serves miss much less)
  cpuServe: [28, 36, 44], // m/s computer first-serve pace for slow / medium / fast balls
  serveX: 0.8,             // m from the centre mark where the server stands
  tossPitch: 15,          // degrees above level: raising the phone past this lets the ball go
  tossRate: 100,          // degrees/s: the phone must be rising at least this fast to toss
  tossHeight: 0.3,        // m of extra toss height per 100°/s faster than that (rise = 0.6 m + ...)
  tossFront: 0.35,        // m in front of the body the ball is tossed
  serveBase: 30,          // m/s serve speed for a swing just over the threshold
  servePerRad: 1.3,       // extra m/s per rad/s of racket speed
  serveDepth: 1.3,        // m short of the service line a neutral serve lands
  serveSideSpin: 5,       // rad/s of sidespin per degree the swing goes across the ball on a serve
  serveAimRange: 12,      // degrees of face turn that aim the serve from the box centre to a corner
  serveScatter: 0.9,      // m of random spread for a serve 30 m/s faster than 30 m/s (kick serves spread less)
  serveFaceDepth: 0.06,   // m longer per degree of open face on a serve
  serveSpin: 40,          // rad/s topspin of a neutral serve; a low-to-high brush adds more (kick)
  kickFrom: 200,          // rad/s topspin from which a serve counts as a kick serve
  sliceFrom: 40,          // rad/s sidespin from which a serve counts as a slice serve (if not a kick)
  reach: 0.6,             // m: how far the racket strings may be from the ball at contact and still hit it
  timingAim: 110,         // degrees of aim change per second of early/late
  faceAim: 0.3,           // share of racket face direction added to aim
  faceDepth: 0.3,         // degrees of launch angle per degree of face tilt (open = higher)
  pathHeight: 0.5,        // degrees of launch angle per degree of low-to-high path beyond lobPathFrom
  lobPathFrom: 10,        // degrees of low-to-high path before the path itself starts adding height
  sliceLobFrom: 35,       // degrees open: beyond this, a downward swing lifts the ball (slice lob) instead of skimming it
  sliceLobDepth: 0.5,     // degrees of launch angle per degree open beyond sliceLobFrom on a downward swing
  highBallFrom: 7,        // degrees above a neutral swing that the panel calls a high ball
  maxLaunch: 40,          // degrees: highest launch angle
  heightSlows: 1.7,       // % of ball speed taken off per degree above a neutral swing
  targetDist: 19,         // m from contact to bounce for a neutral face
  aimKeep: 0.3,           // a neutral swing lands at this share of the contact point's sideways offset
  smashHeight: 2.6,       // contact height for high balls (overhead)
  smashDist: 13,          // m from contact to bounce for a smash
  smashFaceDepth: 0.08,   // face tilt matters much less on a smash (the face naturally points up)
  openBackspin: 4,        // rad/s of backspin per degree of open face (beyond 3°)
  closedTopspin: 8,       // rad/s of extra topspin per degree of closed face (brushing up the back of the ball)
  closedSafe: 10,         // degrees of closed face that topspin absorbs
  closedDepth: 0.3,       // extra degrees down per degree closed beyond that
  netAssist: 1.25,        // a ball that clears the net with this much more lift (degrees) is helped over
  highShare: 0.35,        // share of high balls in the "mix" setting
  driveBase: 14,          // m/s ball speed from a minimum swing (7 rad/s)
  drivePerRad: 1.25,      // m/s more per rad/s of racket speed
  smashBase: 18,          // m/s smash speed from a minimum swing
  smashPerRad: 1.4,       // m/s more per rad/s on a smash
  smashSpin: 40,          // rad/s topspin on a smash
  topspinBase: 0,         // rad/s spin of a level swing with a square face (flat)
  pathSpin: 12,           // rad/s of topspin per degree of low-to-high path (high to low gives backspin)
  maxAim: 28,             // degrees: widest sideways aim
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
const upper = new THREE.Group();
upper.add(torso, headM);
const shoulders = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.12, 0.16), bodyMat);
shoulders.position.y = 1.42; shoulders.castShadow = true; upper.add(shoulders);
player.add(upper);
const legs = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.6, 4, 10), new THREE.MeshLambertMaterial({ color: 0x1d3557 }));
legs.position.y = 0.42; legs.castShadow = true; player.add(legs);
scene.add(player);
// Free (tossing) hand and arm, shown in serve practice.
const skinMat = new THREE.MeshLambertMaterial({ color: 0xe8b996 });
const freeHand = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), skinMat);
const freeArm = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 8), bodyMat);
freeHand.castShadow = freeArm.castShadow = true;
scene.add(freeHand, freeArm);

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
const detector = new SwingDetector(pose, (s) => {
  // A swing that starts with the racket upright is the net rush gesture's
  // elbow extension, not a stroke: overheads and serves start with the racket behind the head.
  if (s.startUp >= Math.sin(netGesture.opts.netUpFrom * Math.PI / 180)) { s.gesture = true; debug.swings.push(s); return; }
  netGesture.mute(s.detectedAt);
  onSwing(s);
}, { handed });
// Racket upright, then elbow extension - flexion - extension: rush the net (again: back to the baseline).
// The phone ticks on each move that counts and buzzes when the player moves.
const netGesture = new NetGesture(pose, () => { setNet(!atNet); phone.send({ type: 'buzz', ms: 120 }); },
  {}, () => phone.send({ type: 'buzz', ms: 15 }));
const tuning = setupTuning($('tune'), $('tunebtn'), tuningSpec(TUNE, detector.opts, netGesture.opts));

function setStatus(text, state) {
  $('status').textContent = text;
  $('dot').className = `dot ${state || ''}`;
  $('pair').classList.toggle('small', state === 'on');
}
const phone = connectPhone({
  qrEl: $('qr'), urlEl: $('url'), onStatus: setStatus,
  onMotion: (s, t) => { pose.update(s); detector.feed(s, t / 1000); netGesture.feed(s, t / 1000); watchToss(s, t); },
  onControl: (msg) => {
    if (msg.type === 'calibrate') calibrate();
  },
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
let view = store.get('tennis.view', 'third');
$('view').value = view;
const setView = (v) => { view = v; $('view').value = v; store.set('tennis.view', v); };
$('view').onchange = (e) => setView(e.target.value);
let ballMode = store.get('tennis.balls', 'ground');
$('balls').value = ballMode;
if (ballMode === 'online') ballMode = 'rally';
$('balls').onchange = (e) => { if (ballMode === 'online') return; ballMode = e.target.value; store.set('tennis.balls', ballMode); if (ballMode === 'rally') match = newMatch(); if (ballMode === 'serve') setNet(false); showScore(); };

// A match: against the computer (rally) or another player (online, two-player).
const isMatch = () => ballMode === 'rally' || ballMode === 'online';
const online = () => ballMode === 'online';

// ---------- Game state ----------
let level = 1;
let paused = false;
let ball = null;            // physics ball
let rally = null;           // { phase: 'incoming'|'outgoing', ... }
let nextFeed = 1.5;         // seconds until the machine fires
const session = { balls: 0, hits: 0, in: 0, streak: 0 };
window.__stats = phone.stats;
const debug = window.__practice = { phoneLink: phone.link, setNet: (on) => setNet(on), netGesture: () => netGesture, get atNet() { return atNet; }, shoulderPos: (o) => shoulderPos(o), TUNE, tuning, swings: [], results: [], pose, detector, session, get rally() { return rally; } };

const info = createShotInfo($('info'), { store, button: $('infobtn'), showFor: () => TUNE.infoShow });
debug.info = info;
$('pause').onclick = () => togglePause();
function togglePause() { if (online()) return; paused = !paused; $('pause').firstChild.textContent = paused ? 'Resume ' : 'Pause '; }
addEventListener('keydown', (e) => {
  if (['SELECT', 'INPUT'].includes(e.target.tagName)) return;
  if (e.key === 'c' || e.key === 'C') calibrate();
  if (e.key === 't' || e.key === 'T') toss(1.2);
  if (e.key === 'v' || e.key === 'V') setView(view === 'first' ? 'third' : 'first');
  if (e.key === 'i' || e.key === 'I') info.toggle();
  if (e.key === ' ') { e.preventDefault(); togglePause(); }
});

const rand = (a, b) => a + Math.random() * (b - a);

// ---------- At the net ----------
// The net rush gesture (NetGesture: racket upright, elbow extension - flexion -
// extension) moves the player in to volley: the ball is met before it bounces, a little in front of the body.
// The same gesture again returns them to the baseline. In a match every point
// also starts from the baseline; in practice they stay at the net until pulled back.
let atNet = false;
const standZ = () => (atNet ? TUNE.netZ : TUNE.playerZ);
const contactZ = () => (atNet ? TUNE.netZ - TUNE.volleyReach : TUNE.hitZ);
function setNet(on) {
  if (ballMode === 'serve') on = false;
  atNet = on;
  // A ball already on its way: meet it at the new spot if there is still time.
  if (rally?.phase === 'incoming' && !rally.hit && !rally.actualCross && ball) {
    const plan = planContact(performance.now() / 1000, rally.kind === 'high');
    if (plan) Object.assign(rally, plan);
  }
}

// Fires the ball from the machine and predicts the contact point: for a
// groundstroke where it crosses the contact plane after the bounce, for a high
// ball where it comes down through overhead height before bouncing.
// opts (computer opponent): from = contact point, target = [x, z] bounce spot.
function feedBall(now, opts = {}) {
  const m = TUNE.machine[level];
  const high = !opts.from && (ballMode === 'high' || (ballMode === 'mix' && Math.random() < TUNE.highShare));
  const from = opts.from ? [...opts.from] : [rand(-1.5, 1.5), 1.0, -COURT.halfLength - 0.3];
  if (!opts.from) machine.position.x = from[0];
  let v, spin;
  if (high) {
    // A lob: steep launch, speed chosen so it comes down through smash height at the target.
    const target = [rand(-2.5, 2.5), rand(7.5, 10.5)];
    const dx = target[0] - from[0], dz = target[1] - from[2];
    const dist = Math.hypot(dx, dz), e = 52 * Math.PI / 180;
    const dirAt = (sp) => [dx / dist * Math.cos(e) * sp, Math.sin(e) * sp, dz / dist * Math.cos(e) * sp];
    const reach = (sp) => { const c = predictCross(from, dirAt(sp), [0, 0, 0], true); return c ? Math.hypot(c.p[0] - from[0], c.p[2] - from[2]) : 0; };
    let lo = 8, hi = 30;
    for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (reach(mid) < dist) lo = mid; else hi = mid; }
    v = dirAt((lo + hi) / 2);
    spin = [0, 0, 0];
  } else {
    // Aim to bounce between the service line and the baseline, somewhere across the court.
    // At the net the machine feeds volleys: flatter balls that come through at about waist height.
    if (!opts.from && atNet) opts = { ...volleyFeed(), speed: m.speed + 4, spin: m.spin * 0.4 };
    const target = opts.target || [rand(-3.0, 3.0), rand(COURT.serviceLine + 0.5, COURT.halfLength - 2.2)];
    const dx = target[0] - from[0], dz = target[1] - from[2];
    const heading = Math.atan2(dx, dz) * 180 / Math.PI;   // towards +z
    const spinOf = (dir) => spinFor(dir, opts.spin ?? m.spin);
    // solveElevation works in the "towards -z" frame; mirror z for a ball heading to +z.
    const sp = opts.speed ?? m.speed;
    const elev = opts.through ? elevThrough(from, heading, sp, spinOf, opts.through)
      : solveElevation([from[0], from[1], -from[2]], -heading, sp, spinOf, Math.hypot(dx, dz), -15, 40);
    v = velocity(-heading, elev, sp);
    v[2] = -v[2];
    spin = spinOf(v.map((x) => x / sp));
  }
  ball = newBall(from, v, spin);
  rally = {
    phase: 'incoming', kind: high ? 'high' : 'ground', launched: now,
    actualCross: null, hit: false, cpu: !!opts.from,
    ...(planContact(now, high) || planContact(now, high, true)),
  };
  session.balls++;
  updateSession();
}

// A ball for the player at the net: through the volley spot at about waist
// height, somewhere across the court (sideways: how far it may go from the middle).
function volleyFeed(sideways = 2.8) {
  const z = TUNE.netZ - TUNE.volleyReach, x = rand(-sideways, sideways);
  return { target: [x, z], through: [x, rand(0.8, 1.35), z] };
}
// Elevation (degrees) that sends a ball heading towards +z through [x, y, z]
// before it bounces, clearing the net.
function elevThrough(from, heading, sp, spinOf, [, ty, tz]) {
  const hAt = (elev) => {
    const v = velocity(-heading, elev, sp); v[2] = -v[2];
    const b = newBall(from, v, spinOf(v.map((x) => x / sp)));
    for (let i = 0; i < 2400 && !b.done; i++) {
      step(b, 1 / 240);
      if (b.hitNet || b.bounces) return -1;
      if (b.p[2] >= tz) return b.p[1];
    }
    return -1;
  };
  let lo = -10, hi = 30;
  for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (hAt(mid) < ty) lo = mid; else hi = mid; }
  return hi;
}

// Where and when to meet the ball now in flight, from where the player
// stands: a groundstroke after the bounce, a volley (at the net) before it, a
// high ball as it comes down through overhead height. Null when the ball won't
// come through that spot (e.g. it is already past it). force: a fallback plan.
function planContact(now, high, force = false) {
  let plane = contactZ(), volley = atNet && !high;
  let cross = predictCross(ball.p, ball.v, ball.w, high, plane, volley, ball.bounces);
  if (volley && (!cross || cross.p[2] > TUNE.volleyDeep)) {
    // Too deep to volley: run back and play it after the bounce.
    plane = TUNE.hitZ; volley = false;
    cross = predictCross(ball.p, ball.v, ball.w, high, plane, false, ball.bounces);
  }
  if (!cross) { if (!force) return null; cross = { t: 2, p: [0, 1, plane] }; }
  const hs = handed === 'right' ? 1 : -1;
  let targetX, targetZ, forehand = true;
  if (high) {
    targetX = cross.p[0] - hs * 0.25;            // ball just in front of the racket shoulder
    targetZ = cross.p[2] + 0.35;
  } else {
    // Forehand or backhand: whichever is the shorter way from where you stand (a little preference for the forehand).
    const fhX = cross.p[0] - TUNE.sideFore * hs, bhX = cross.p[0] + TUNE.sideBack * hs;
    forehand = Math.abs(fhX - player.position.x) <= Math.abs(bhX - player.position.x) + 0.3;
    targetX = cross.p[0] - (forehand ? TUNE.sideFore : -TUNE.sideBack) * hs;
    targetZ = volley ? cross.p[2] + TUNE.volleyReach : TUNE.playerZ;
  }
  return { crossAt: now + cross.t, crossP: cross.p, forehand, targetX, targetZ, plane, volley };
}

// True when the ball has just passed the contact point of this kind of ball.
// plane: z of the contact point. volley (at the net): met before the bounce at
// the plane, or further back where a loopy ball has come down to volley height;
// a short ball that bounces first is met at the plane (a half volley).
function crossed(b, prevP, high, plane = TUNE.hitZ, volley = false) {
  if (high) return b.bounces === 0 && b.v[1] < 0 && prevP[1] >= TUNE.smashHeight && b.p[1] < TUNE.smashHeight;
  const through = prevP[2] < plane && b.p[2] >= plane;
  if (!volley || b.bounces >= 1) return b.bounces >= 1 && through;
  const H = TUNE.volleyHigh;
  return b.p[2] >= plane && b.p[1] <= H && (prevP[2] < plane || prevP[1] > H);
}

function predictCross(from, v, spin, high, plane, volley, bounces = 0) {
  const sim = newBall(from, v, spin);
  sim.bounces = bounces;
  for (let i = 0; i < 2400; i++) {
    const prevP = [...sim.p];
    step(sim, 1 / 240);
    if (crossed(sim, prevP, high, plane, volley)) return { t: sim.t, p: [...sim.p] };
    if (sim.done || sim.hitNet) return null;
  }
  return null;
}

function onSwing(s) {
  debug.swings.push(s);
  // The panel shows only swings at a ball that is there to be hit. Waggles
  // between shots, the follow-through and getting back to the ready position
  // used to overwrite the shot just played.
  if (rally?.kind === 'serve') { if (serveSwingCounts(s)) { showSwing(s); serveSwing(s); } return; }
  if (!rally || rally.phase !== 'incoming' || rally.hit) return;
  showSwing(s);
  // A volley: met at the net before the ball bounces (an overhead stays a smash).
  const volley = rally.volley && s.type !== 'smash' && (rally.actualCross ? rally.actualCross.bounces : ball.bounces) === 0;
  const stroke = volley ? `${s.type} volley` : s.type;
  $('h-type').textContent = stroke;
  const crossAt = rally.actualCross?.t ?? rally.crossAt;
  const dt = s.t - crossAt;              // + late, - early
  if (Math.abs(dt) > TUNE.timingWindow) {
    $('h-timing').textContent = dt < 0 ? `${(-dt * 1000).toFixed(0)} ms early, missed` : `${(dt * 1000).toFixed(0)} ms late, missed`;
    info.show(swingCard(s, stroke, dt));
    return;
  }
  // The racket has to be where the ball is: strings centre (as drawn) within
  // TUNE.reach of the ball at contact. A smash swung at a low backhand misses.
  if (racketMisses(s, (rally.actualCross || { p: ball.p }).p, stroke, dt)) return;
  hitBall(s, dt, volley);
}

// True (and says why on the panel) when the racket strings, as drawn, are more
// than TUNE.reach from the ball at contact.
function racketMisses(s, bp, stroke = s.type, dt = null) {
  if (s.shaft && s.hasOrientation) {
    const head = racketHead(new THREE.Vector3().fromArray(s.shaft), new THREE.Vector3());
    const off = new THREE.Vector3(bp[0], bp[1], bp[2]).sub(head);   // from racket to ball
    if (off.length() > TUNE.reach) {
      const side = handed === 'right' ? 1 : -1;
      const parts = [];
      if (Math.abs(off.y) > 0.25) parts.push(`${Math.abs(off.y).toFixed(1)} m too ${off.y < 0 ? 'high' : 'low'}`);
      if (Math.abs(off.x) > 0.25) parts.push(`${Math.abs(off.x).toFixed(1)} m on the wrong side`.replace('wrong side', off.x * side > 0 ? 'backhand side of the ball' : 'forehand side of the ball'));
      if (Math.abs(off.z) > 0.25) parts.push(`${Math.abs(off.z).toFixed(1)} m ${off.z > 0 ? 'in front of' : 'behind'} the ball`);
      $('h-timing').textContent = `racket missed${parts.length ? ': ' + parts.join(', ') : ''}`;
      debug.lastMiss = { off: off.toArray(), dist: off.length() };
      info.show(swingCard(s, stroke, dt));
      return true;
    }
  }
  return false;
}

function hitBall(s, dt, volley = false) {
  rally.hit = true;
  const handSign = handed === 'right' ? 1 : -1;
  const smash = s.type === 'smash';
  const fhSign = s.type === 'backhand' ? -1 : 1;
  // A volley is a short punch: less of its pace comes from the swing, some from the incoming ball.
  const speed = smash ? THREE.MathUtils.clamp(TUNE.smashBase + (s.speed - 7) * TUNE.smashPerRad, 12, 50)
    : volley ? THREE.MathUtils.clamp(TUNE.volleyBase + (s.speed - 7) * TUNE.volleyPerRad + Math.hypot(...ball.v) * TUNE.volleyPace, 8, 32)
    : THREE.MathUtils.clamp(TUNE.driveBase + (s.speed - 7) * TUNE.drivePerRad, 8, 45);
  const dist = smash ? TUNE.smashDist : volley ? TUNE.volleyDist : TUNE.targetDist;
  // Early contact pulls the ball (a right-hander's forehand goes left), late pushes it.
  const timingDeg = -dt * TUNE.timingAim * fhSign * handSign;
  const faceDeg = s.hasOrientation ? s.faceYaw * TUNE.faceAim : 0;
  // A neutral swing aims back into the court: from a wide contact point, towards the middle.
  const fromX = (rally.actualCross ? rally.actualCross.p : ball.p)[0];
  const centreDeg = Math.atan2(fromX * (1 - TUNE.aimKeep), dist) * 180 / Math.PI;
  const heading = THREE.MathUtils.clamp(timingDeg + faceDeg + centreDeg, -TUNE.maxAim, TUNE.maxAim);
  const from = rally.actualCross ? rally.actualCross.p : [...ball.p];
  from[1] = Math.max(from[1], 0.3);
  const tilt = s.hasOrientation ? s.faceTilt : 0;
  const path = (s.lift || 0) * 10;                        // swing path in degrees: + low to high, - high to low
  // Spin comes mainly from the swing path: up = topspin, down = backspin, level
  // = almost none. The face adds to it: closed brushes up (topspin), open cuts
  // under (backspin).
  let topspin, spinPath = 0, spinFace = 0;
  if (smash) topspin = TUNE.smashSpin;
  else {
    const open = Math.max(0, tilt - 3), closed = Math.max(0, -tilt - 3);
    spinPath = path * TUNE.pathSpin;
    spinFace = closed * TUNE.closedTopspin - open * TUNE.openBackspin;
    topspin = volley ? THREE.MathUtils.clamp(TUNE.volleySpin + spinPath * 0.4 + spinFace, -180, 150)
      : THREE.MathUtils.clamp(TUNE.topspinBase + spinPath + spinFace, -180, 480);
  }
  const spinOf = (dir) => spinFor(dir, topspin);
  let shotSpeed = speed;
  const netFrom = (e) => { const r = predictBounce(from, velocity(heading, e, speed), spinOf(velocity(heading, e, 1))); return r && r.net; };
  let neutral = solveElevation(from, heading, speed, spinOf, dist, -35, 40);
  // A neutral swing always clears the net (e.g. a smash close to the net aims a little longer).
  for (let k = 0; k < 40 && netFrom(neutral); k++) neutral += 0.5;
  let elev = neutral, faceHeight = 0, pathHeight = 0, closedPenalty = 0;
  if (smash) { faceHeight = tilt * TUNE.smashFaceDepth; elev += faceHeight; } else {
    // Height comes from the face and the path together. A steep low-to-high
    // path lifts the ball whatever the face (topspin lob). On a downward swing an
    // open face goes into backspin, not height, until it is very open (slice lob).
    const down = THREE.MathUtils.clamp(-path / 10, 0, 1);
    faceHeight = THREE.MathUtils.clamp(tilt > 0
      ? tilt * TUNE.faceDepth * (1 - down) + Math.max(0, tilt - TUNE.sliceLobFrom) * TUNE.sliceLobDepth * down
      : tilt * TUNE.faceDepth, -35, 40);
    pathHeight = Math.max(0, path - TUNE.lobPathFrom) * TUNE.pathHeight;
    elev += faceHeight + pathHeight;
    // A face closed past ~10 degrees drives the ball down hard: topspin can't save a badly closed face.
    closedPenalty = Math.min(0, tilt + TUNE.closedSafe) * TUNE.closedDepth;
    elev += closedPenalty;
    elev = Math.min(elev, TUNE.maxLaunch);
  }
  // Help near misses over the net: a ball that would clip the tape gets lifted,
  // but only if a small lift is enough. Clearly bad swings still find the net.
  if (netFrom(elev)) {
    for (let lift = 0.25; lift <= TUNE.netAssist; lift += 0.25) {
      if (!netFrom(elev + lift)) { elev += lift; break; }
    }
  }
  // A higher ball is hit with less pace (the open face and the upward brush
  // take speed off), so extra height arcs the ball rather than sending it long.
  if (!smash && elev > neutral) shotSpeed = speed * Math.max(0.5, 1 - (elev - neutral) * TUNE.heightSlows / 100);
  const high = !smash && elev - neutral > TUNE.highBallFrom;
  const v = velocity(heading, elev, shotSpeed);
  ball = newBall(from, v, spinOf(v.map((x) => x / shotSpeed)));
  rally.phase = 'outgoing';
  const stroke = volley ? `${s.type} volley` : s.type;
  rally.shot = { type: s.type, volley, high, speed: shotSpeed, heading, elev, neutral, topspin, dt };
  info.show(swingCard(s, stroke, dt));
  rally.from = from.map((v) => +v.toFixed(2));
  if (online()) sendShot(false, high);
  session.hits++;
  updateSession();
  phone.send({ type: 'buzz', ms: 35, kind: 'hit' });
  $('h-timing').textContent = Math.abs(dt) < 0.03 ? 'perfect' : dt < 0 ? `${(-dt * 1000).toFixed(0)} ms early` : `${(dt * 1000).toFixed(0)} ms late`;
  $('h-ball').textContent = `${(shotSpeed * 3.6).toFixed(0)} km/h`;
  $('h-type').textContent = high ? `${stroke}, high ball` : stroke;
  const rpm = Math.abs(topspin * 9.55).toFixed(0);
  $('h-spin').textContent = topspin > 300 ? `heavy topspin ${rpm} rpm` : topspin > 60 ? `topspin ${rpm} rpm` : topspin < -40 ? `slice ${rpm} rpm` : 'flat';
}

function clearSwingPanel() {
  for (const id of ['h-type', 'h-speed', 'h-timing', 'h-face', 'h-spin', 'h-ball']) $(id).textContent = '–';
}
function showSwing(s) {
  clearSwingPanel();
  $('h-type').textContent = s.type;
  $('h-speed').textContent = `${s.speedDeg.toFixed(0)} °/s`;
  $('h-face').textContent = s.hasOrientation ? `${s.faceTilt >= 0 ? 'open' : 'closed'} ${Math.abs(s.faceTilt).toFixed(0)}°, ${s.faceYaw >= 0 ? 'left' : 'right'} ${Math.abs(s.faceYaw).toFixed(0)}°` : 'no orientation';
}

let match = newMatch();
const YOUR_POINT = ['WINNER', 'CPU NET', 'CPU OUT', 'CPU DOUBLE FAULT'];
let secondServe = false;   // the last serve of this point was a fault
const oppName = () => (online() ? opp.name : 'Computer');
function showScore() {
  $('score').hidden = !isMatch();
  $('score').style.bottom = `${$('controls').offsetHeight + 24}px`;   // above the buttons, however many rows they take
  const row = (i) => `<td>${i ? esc(oppName()) : 'You'}${server(match) === i && match.winner == null ? ' <span class="srv">●</span>' : ''}</td>${match.sets.map((g) => `<td>${g[i]}</td>`).join('')}<td class="cur">${match.games[i]}</td>`;
  $('score-table').innerHTML = `<tr>${row(0)}</tr><tr>${row(1)}</tr>`;
  $('score-call').textContent = match.winner != null ? (match.winner ? `${oppName()} wins the match` : 'You win the match!') : (match.tiebreak ? 'Tiebreak ' : '') + pointCall(match, ['you', online() ? opp.name : 'computer']);
}
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// A new match. Two players: the challenger (host) serves first.
function freshMatch() {
  const m = newMatch();
  if (online() && !opp.host) m.server = m.tbFirst = 1;
  return m;
}
// Match: every finished rally is a point for someone (w: 0 you, 1 the opponent).
function scorePoint(result, w = YOUR_POINT.includes(result) ? 0 : 1) {
  if (match.winner != null) match = freshMatch();
  const done = addPoint(match, w);
  showScore();
  const who = w ? oppName() : 'You';
  return done === 'match' ? `${who.toUpperCase()} WIN${w ? 'S' : ''} THE MATCH` : done === 'set' ? `SET ${who.toUpperCase()}` : done === 'game' ? `GAME ${who.toUpperCase()}` : result;
}
debug.match = () => match;
showScore();
addEventListener('resize', showScore);

// opts (two players): winner 0/1, label: what to show, remote: the other side called it.
function finishRally(result, cls, opts = {}) {
  debug.results.push(result);
  secondServe = false;
  const w = opts.winner ?? (YOUR_POINT.includes(result) ? 0 : 1);
  // Two players: the side the ball was coming to calls the point and tells the other.
  if (online() && !opts.remote) tp.send({ type: 'result', result, iWin: w === 0 });
  const label = opts.label ?? (online() ? ONLINE_LABEL[result] || result : result);
  if (isMatch()) { const text = scorePoint(label, w); if (text !== label) { flash(text, cls); flashHold = true; } }
  debug.bounces = (debug.bounces || []).concat([ball?.firstBounce && ball.firstBounce.map((v) => +v.toFixed(2))]);
  if (result === 'IN' || result === 'DEEP') { session.in++; session.streak++; } else session.streak = 0;
  updateSession();
  if (!flashHold) flash(label, cls);
  flashHold = false;
  rally = rally || {};
  rally.phase = 'done';
  rally.wait = 1.4;
  nextFeed = isMatch() ? 1.6 : TUNE.machine[level].every - 1.2;
}

function updateSession() {
  $('s-balls').textContent = session.balls;
  $('s-hits').textContent = session.hits;
  $('s-in').textContent = session.in;
  $('s-streak').textContent = session.streak;
}

let flashTimer = 0, flashHold = false;
function flash(text, cls) {
  const el = $('result');
  el.textContent = text;
  el.className = `show ${cls}`;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { el.className = ''; }, 1100);
}

// Test hook: the net rush gesture as orientation samples (60 per second): racket
// upright with the face to the side, then tipped forward, back up and forward again.
debug.netGesture = (amp = 45, moveTime = 0.15) => {
  const keep = pose.qEarth.clone(), keepMap = pose.qMap.clone();
  pose.qMap.identity();
  // World: shaft (y) up, face (z) to the side; tipping forward turns it about x.
  const upright = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
  const at = (deg) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -deg * Math.PI / 180).multiply(upright);
  let t = performance.now() / 1000 + 2000, fired = false;
  const feed = (deg) => {
    pose.qEarth.copy(at(deg));   // with qMap = identity this is the world pose
    if (netGesture.feed({ acc: [0, 0, 0], rot: [0, 0, 0], orient: [0, 0, 0] }, t)) fired = true;
    t += 1 / 60;
  };
  const n = Math.round(moveTime * 60);
  for (let i = 0; i < 20; i++) feed(10);
  for (const [a, b] of [[10, 10 + amp], [10 + amp, 10], [10, 10 + amp]]) for (let i = 1; i <= n; i++) feed(a + (b - a) * i / n);
  for (let i = 0; i < 20; i++) feed(10 + amp);
  pose.qEarth.copy(keep); pose.qMap.copy(keepMap);
  return fired;
};

// Test hook: a perfectly timed swing (forehand, or smash for a high ball) for the next ball.
debug.perfectSwing = (type = null, extra = {}) => new Promise((resolve) => {
  // Waits for the next ball to reach its contact point, then swings exactly on time.
  const wait = () => {
    if (!rally || rally.phase !== 'incoming' || !rally.actualCross) { setTimeout(wait, 5); return; }
    const t = rally.actualCross.t;
    const kind = type || (rally.kind === 'high' ? 'smash' : 'forehand');
    const s = { t, detectedAt: t, speed: 16, speedDeg: 917, type: kind, faceTilt: 0, faceYaw: 0, lift: 2, hasOrientation: true, ...extra };
    if (s.shaft === 'ball') {   // racket pointed straight at the ball from the shoulder
      const sh = shoulderPos(new THREE.Vector3());
      s.shaft = new THREE.Vector3(...rally.actualCross.p).sub(sh).normalize().toArray();
    }
    onSwing(s); resolve(s);
  };
  wait();
});

// ---------- Computer opponent (rally mode) ----------
// Stands on the far baseline, runs to where your ball will come through its
// contact plane after the bounce and hits it back somewhere into your court.
// Now and then it misses (net or out). A ball it can't reach is your winner.
const cpu = new THREE.Group();
{
  const mat = new THREE.MeshLambertMaterial({ color: 0x2b2d42 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.75, 4, 12), mat); body.position.y = 1.05;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), new THREE.MeshLambertMaterial({ color: 0xc98f6b })); head.position.y = 1.72;
  const legs = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.6, 4, 10), new THREE.MeshLambertMaterial({ color: 0xffffff })); legs.position.y = 0.42;
  [body, head, legs].forEach((m) => { m.castShadow = true; cpu.add(m); });
  // Racket on its right hand (world -x, it faces +z), swung about the vertical.
  const arm = new THREE.Group(); arm.position.set(-0.26, 1.2, 0); cpu.add(arm);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.45), new THREE.MeshLambertMaterial({ color: 0x222222 }));
  shaft.rotation.z = Math.PI / 2; shaft.position.x = -0.3; arm.add(shaft);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.012, 8, 24), new THREE.MeshLambertMaterial({ color: 0xff8c42 }));
  rim.rotation.y = Math.PI / 2; rim.scale.set(1, 1.2, 0.85); rim.position.x = -0.66; arm.add(rim);
  cpu.userData.arm = arm;
}
cpu.position.set(0, 0, -TUNE.playerZ);
cpu.visible = false;
scene.add(cpu);
const cpuTarget = new THREE.Vector3(0, 0, -TUNE.playerZ);
let cpuSwingT = 1;
const inCourt = ([x, z], sideSign) => Math.abs(x) <= COURT.singlesHalfWidth + BALL_RADIUS
  && z * sideSign >= -BALL_RADIUS && z * sideSign <= COURT.halfLength + BALL_RADIUS;
function showMarker([x, z], good) {
  marker.position.set(x, 0.01, z);
  marker.material.color.set(good ? 0xd7f34a : 0xff6a5a);
  marker.material.opacity = 0.9;
}
// Your ball landed in: count it and send the opponent to where it can hit it.
function cpuChase(now) {
  session.in++; session.streak++; updateSession();
  showMarker(ball.firstBounce, true);
  rally.phase = 'cpu';
  const sim = newBall(ball.p, ball.v, ball.w);
  sim.bounces = ball.bounces;
  for (let i = 0; i < 2400 && !sim.done && sim.bounces < 2; i++) {
    const z0 = sim.p[2];
    step(sim, SUB);
    if (z0 > -TUNE.hitZ && sim.p[2] <= -TUNE.hitZ) { rally.cpuAt = { p: [...sim.p], t: now + sim.t } ; break; }
  }
  const p = rally.cpuAt?.p || ball.firstBounce && [ball.firstBounce[0], 0, ball.firstBounce[1]];
  cpuTarget.set(p[0] + 0.9, 0, -TUNE.playerZ);           // ball passes on its forehand (its right = -x)
}
function cpuWatch(now, prevP) {
  const through = prevP[2] > -TUNE.hitZ && ball.p[2] <= -TUNE.hitZ && ball.bounces >= 1;
  if (through) {
    const reached = Math.hypot(cpu.position.x - cpuTarget.x, cpu.position.z - cpuTarget.z) < 0.35 && ball.p[1] < 2.6;
    if (reached) cpuReturn(now);
    else finishRally('WINNER', 'good');
  } else if (ball.done || ball.bounces >= 2 || ball.p[2] < -COURT.halfLength - 6) finishRally('WINNER', 'good');
}
function cpuReturn(now) {
  cpuSwingT = 0;
  // Aim somewhere deep-ish in your court; now and then a miss (long, wide or into the net).
  let target = [rand(-3.2, 3.2), rand(COURT.serviceLine + 0.8, COURT.halfLength - 1.5)];
  if (Math.random() < TUNE.cpuError) {
    const k = Math.random();
    target = k < 0.4 ? [target[0], COURT.halfLength + rand(0.5, 2)]
      : k < 0.75 ? [Math.sign(target[0] || 1) * (COURT.singlesHalfWidth + rand(0.4, 1.2)), target[1]]
      : [target[0], rand(-1.5, -0.5)];                     // short of the net: hits the tape
  }
  // Mix of shots: topspin, flat or slice.
  const k = Math.random(), m = TUNE.machine[level];
  const spin = k < 0.5 ? m.spin * 1.4 + 40 : k < 0.75 ? 20 : -rand(80, 160);
  // You at the net: it tries to drive the ball past you, low and wide (a miss stays a miss).
  const pass = atNet && target[1] > 0 && target[1] <= COURT.halfLength && Math.abs(target[0]) <= COURT.singlesHalfWidth;
  feedBall(now, pass ? { from: [...ball.p], ...volleyFeed(3.8), spin: spin * 0.5, speed: m.speed + 5 } : { from: [...ball.p], target, spin });
  rally.cpu = true;
  rally.cpuShot = k < 0.5 ? 'topspin' : k < 0.75 ? 'flat' : 'slice';
}
// A point in a match starts with a serve: yours (toss and serve with the phone)
// or the computer's. The server and the side (deuce/ad) follow the score.
function startPoint(now) {
  serveSide = matchServeSide(match);
  if (atNet) setNet(false);           // every point starts from the baseline
  ball = null;
  if (server(match) === 0) rally = { kind: 'serve', phase: 'ready' };
  else rally = { kind: 'cpuserve', phase: 'cputoss', t: 0 };
  if (secondServe) flash('SECOND SERVE', 'meh');
}
// The computer's serve: walk to the spot, toss, hit into your diagonal box.
function cpuServeUpdate(now, dt) {
  if (rally?.kind !== 'cpuserve' || rally.phase !== 'cputoss') return;
  const atSpot = Math.hypot(cpu.position.x + serveSide * TUNE.serveX, cpu.position.z + COURT.halfLength + 0.3) < 0.05;
  const playerSet = Math.hypot(player.position.x - serveSide * 2.3, player.position.z - COURT.halfLength - 0.5) < 0.05;
  if (!ball && !(atSpot && playerSet)) return;
  rally.t += dt;
  if (!ball && rally.t > 0.6) { ball = newBall([cpu.position.x - 0.15, 1.8, cpu.position.z + 0.35], [0, 5.6, 0]); rally.tossT = rally.t; }
  if (ball && ball.v[1] < 0 && ball.p[1] < 2.85) {         // coming down to its reach: hit it
    cpu.userData.serveT = 0;
    // First serves go for the T (fast), the body or wide; second serves are slower with more spin, to safer spots.
    const k = Math.random();
    const spot = secondServe ? (k < 0.5 ? 1.6 : k < 0.8 ? 2.6 : 1.0) : (k < 0.4 ? 0.35 : k < 0.65 ? 2.0 : COURT.singlesHalfWidth - 0.35);
    const tx = serveSide * (spot + rand(-0.25, 0.25));
    const tz = secondServe ? rand(COURT.serviceLine - 2.6, COURT.serviceLine - 1.2) : rand(COURT.serviceLine - 1.6, COURT.serviceLine - 0.35);
    const paceSpot = !secondServe && spot < 1 ? 1.08 : spot > 3 ? 0.95 : 1;
    let target = [tx, tz];
    if (Math.random() < (secondServe ? TUNE.cpuFault * 0.35 : TUNE.cpuFault)) {
      const k = Math.random();
      target = k < 0.45 ? [tx, COURT.serviceLine + rand(0.3, 1.5)] : k < 0.75 ? [serveSide * (COURT.singlesHalfWidth + rand(0.3, 1)), tz] : [tx, rand(-1.5, -0.5)];
    }
    const pace = TUNE.cpuServe[level] * (secondServe ? 0.72 : paceSpot);
    feedBall(now, { from: [...ball.p], target, spin: secondServe ? 220 : 50, speed: pace });
    rally.cpu = true;
    rally.cpuServe = true;
  }
}
// A serve that missed the box: second serve, or the point after two faults.
function serveFault(byCpu) {
  if (!secondServe) {
    secondServe = true;
    flash('FAULT', byCpu ? 'good' : 'bad');
    rally.phase = 'done';
    nextFeed = 1.3;
  } else finishRally(byCpu ? 'CPU DOUBLE FAULT' : 'DOUBLE FAULT', byCpu ? 'good' : 'bad');
  if (online() && byCpu && secondServe) tp.send({ type: 'fault' });
}
const inServiceBox = ([x, z], side, toFar) => {
  const r = BALL_RADIUS, zz = toFar ? -z : z;              // toFar: the computer's half
  const xx = toFar ? -x : x;
  return zz >= -r && zz <= COURT.serviceLine + r && xx * side >= -r && Math.abs(x) <= COURT.singlesHalfWidth + r;
};
function cpuMove(dt) {
  cpu.visible = isMatch();
  machine.visible = !isMatch() && ballMode !== 'serve';
  if (!cpu.visible) return;
  if (online()) cpuTarget.copy(oppPos);
  else if (rally?.kind === 'cpuserve' && rally.phase === 'cputoss') cpuTarget.set(-serveSide * TUNE.serveX, 0, -COURT.halfLength - 0.3);
  else if (rally?.kind === 'serve' && rally.phase !== 'cpu') cpuTarget.set(-serveSide * 2.3, 0, -COURT.halfLength - 0.5);
  else if (!rally || rally.phase !== 'cpu') cpuTarget.set(rally?.phase === 'incoming' ? cpuTarget.x * 0.98 : 0, 0, -TUNE.playerZ);
  const dx = cpuTarget.x - cpu.position.x, dz = cpuTarget.z - cpu.position.z, d = Math.hypot(dx, dz);
  if (d > 1e-4) { const k = Math.min(d, (online() ? 14 : TUNE.cpuSpeed) * dt) / d; cpu.position.x += dx * k; cpu.position.z += dz * k; }
  // Swing animation: racket from behind to across in 0.3 s, then back.
  const arm = cpu.userData.arm;
  cpuSwingT = Math.min(1, cpuSwingT + dt / 0.6);
  const a = cpuSwingT < 0.5 ? -1.2 + 2.6 * (cpuSwingT / 0.5) : 1.4 - 2.6 * ((cpuSwingT - 0.5) / 0.5);
  arm.rotation.set(0, cpuSwingT >= 1 ? -0.3 : a, 0);
  // Serve: while the ball is tossed the racket goes up behind the head, then
  // swings up and over through the ball, then back down.
  const st = cpu.userData.serveT ?? 1;
  if (rally?.kind === 'cpuserve' && rally.phase === 'cputoss' && rally.tossT != null) {
    const u = Math.min(1, (rally.t - rally.tossT) / 0.5);
    arm.rotation.set(-0.9 * u, 0, -1.7 * u);
  } else if (st < 1) {
    cpu.userData.serveT = Math.min(1, st + dt / 0.5);
    const f = st < 0.5 ? st / 0.5 : 1;
    const back = st < 0.5 ? 0 : (st - 0.5) / 0.5;
    arm.rotation.set(-0.9 + 2.4 * f, 0, -1.7 * (1 - back));
  }
}

// ---------- Two players (online) ----------
// Each player has their own screen and phone and sees themselves on the near
// side; the other player's world is turned half a turn about the net post line
// (x and z negated), which leaves the ball physics exactly the same. The player
// who hits sends the ball's launch state (where, how fast, which spin); both
// screens then fly the same ball. The side the ball is coming to calls the
// point (net, out, double fault, missed) and tells the other, so each point is
// called once. Positions go over the unreliable channel 20 times a second.
const ONLINE_LABEL = { 'CPU NET': 'NET', 'CPU OUT': 'OUT', 'CPU DOUBLE FAULT': 'DOUBLE FAULT' };
let opp = { name: 'Opponent', host: false };
let prevMode = 'rally', posT = 0;
const oppPos = new THREE.Vector3(0, 0, -TUNE.playerZ);
const turn = (a) => [-a[0], a[1], -a[2]];
const tp = setupTwoPlayer({
  panel: $('lobby'), button: $('lobbybtn'), store,
  onStart: (m) => startOnline(m), onMessage: (msg) => onlineMessage(msg), onEnd: (why) => endOnline(why),
});
debug.online = { tp, get opp() { return opp; } };

function startOnline({ name, host }) {
  opp = { name, host };
  if (ballMode !== 'online') prevMode = ballMode === 'serve' ? 'rally' : ballMode;
  ballMode = 'online';
  $('balls').value = 'online'; $('balls').disabled = true;
  if (paused) { paused = false; $('pause').firstChild.textContent = 'Pause '; }
  setNet(false);
  match = freshMatch();
  secondServe = false;
  ball = null;
  rally = { phase: 'done' };
  nextFeed = 2.5;
  oppPos.set(0, 0, -TUNE.playerZ);
  showScore();
  flash(`VS ${name}`, 'meh');
}
function endOnline(why) {
  if (!online()) return;
  ballMode = prevMode;
  $('balls').value = ballMode; $('balls').disabled = false;
  ball = null; rally = null; nextFeed = 1.5; secondServe = false;
  match = newMatch();
  showScore();
  flash('MATCH OVER', 'meh');
  debug.online.ended = why;
}
// Your shot or serve is on its way: send its launch state.
function sendShot(serve, high) {
  tp.send({ type: 'shot', p: ball.p, v: ball.v, w: ball.w, serve, high, side: serveSide });
}
// The other player's shot: fly it from where it was hit, caught up by the
// one-way delay, and plan your contact as for a computer ball.
function receiveShot(msg, now) {
  ball = newBall(turn(msg.p), turn(msg.v), turn(msg.w));
  const lat = Math.min(0.25, (tp.stats.rtt || 0) / 2000);
  acc += lat;                          // the loop flies the ball forward by this much at once
  if (msg.serve) { cpu.userData.serveT = 0; serveSide = msg.side; } else cpuSwingT = 0;
  let high = false, plan = planContact(now, false);
  if (!plan && msg.high) { plan = planContact(now, true); high = !!plan; }
  if (!plan) plan = planContact(now, false, true);
  plan.crossAt -= lat;
  rally = { phase: 'incoming', kind: high ? 'high' : 'ground', launched: now, actualCross: null, hit: false, cpu: true, cpuServe: !!msg.serve, ...plan };
  session.balls++;
  updateSession();
}
function onlineMessage(msg) {
  if (!online()) return;
  const now = performance.now() / 1000;
  if (msg.type === 'pos') oppPos.set(-msg.x, 0, -msg.z);
  else if (msg.type === 'toss') {
    // Their toss: shown, not judged.
    ball = newBall(turn(msg.p), turn(msg.v));
    serveSide = msg.side;
    if (atNet) setNet(false);
    rally = { kind: 'cpuserve', phase: 'cputoss', t: 0, tossT: 0, remote: true };
  } else if (msg.type === 'shot') receiveShot(msg, now);
  else if (msg.type === 'fault') {
    secondServe = true;
    flash('FAULT', 'bad');
    rally = rally || {};
    rally.phase = 'done';
    nextFeed = 1.3;
  } else if (msg.type === 'result') {
    // They called the point on your ball (or their own miss).
    const label = msg.result === 'MISS' ? 'WINNER' : ONLINE_LABEL[msg.result] || msg.result;
    finishRally(msg.result, msg.iWin ? 'bad' : 'good', { winner: msg.iWin ? 1 : 0, label, remote: true });
  }
}
function onlineUpdate(dt) {
  if (rally?.remote && rally.phase === 'cputoss') rally.t += dt;
  posT -= dt;
  if (posT <= 0) { posT = 0.05; tp.sendFast({ type: 'pos', x: +player.position.x.toFixed(3), z: +player.position.z.toFixed(3) }); }
}

// ---------- Serve practice ----------
// Flick the phone straight up to toss the ball, then swing at it as it comes
// down. Serves alternate between the deuce (right) and ad (left) sides and must
// land in the diagonal service box.
let serveSide = 1;                       // +1 deuce (right half), -1 ad
function serveUpdate(dt) {
  if (rally?.kind !== 'serve') rally = { kind: 'serve', phase: 'ready' };
  if (rally.phase === 'done') { rally.wait -= dt; if (rally.wait <= 0) { rally = { kind: 'serve', phase: 'ready' }; ball = null; } }
}
const playerServes = () => ballMode === 'serve' || (isMatch() && rally?.kind === 'serve');
function serveReady() {
  return playerServes() && rally?.phase === 'ready'
    && Math.hypot(player.position.x - serveSide * TUNE.serveX, player.position.z - COURT.halfLength - 0.3) < 0.05;
}
// The free hand holds the ball before the toss. It follows the racket's up and
// down tilt (the phone): pointing down keeps the hand low, raising the phone
// lifts it. Raising it quickly past the release angle lets the ball go at once.
let tossLift = 0.5, lastPitch = null, lastPitchT = 0;
const phonePitch = () => Math.asin(THREE.MathUtils.clamp(new THREE.Vector3(0, 1, 0).applyQuaternion(pose.quaternion(rq2)).y, -1, 1)) * 180 / Math.PI;
const rq2 = new THREE.Quaternion();
function tossHand(out, lift = tossLift) {
  const side = handed === 'right' ? 1 : -1;
  return out.set(player.position.x + side * (-0.42 + 0.7 * lift * lift), 0.85 + 1.0 * lift,
    player.position.z - 0.15 - (TUNE.tossFront - 0.15) * lift);
}
function ballInHand(out) { return tossHand(out).setY(out.y + 0.06); }
// Phone motion: the free hand follows; a quick raise past the release angle tosses.
function watchToss(s, tMs) {
  if (!playerServes() || !pose.hasOrientation) { lastPitch = null; return; }
  const pitch = phonePitch();
  tossLift = THREE.MathUtils.clamp((pitch + 60) / 120, 0, 1);
  const t = tMs / 1000;
  if (lastPitch != null && t > lastPitchT && serveReady()) {
    const rate = (pitch - lastPitch) / (t - lastPitchT);     // degrees per second, + = raising
    if (lastPitch < TUNE.tossPitch && pitch >= TUNE.tossPitch && rate > TUNE.tossRate) {
      toss(0.6 + (rate - TUNE.tossRate) / 100 * TUNE.tossHeight);
    }
  }
  lastPitch = pitch; lastPitchT = t;
}
function toss(rise) {
  if (!serveReady()) return;
  rise = THREE.MathUtils.clamp(rise, 0.3, 3);
  const h = ballInHand(new THREE.Vector3());
  ball = newBall([h.x, h.y, h.z], [0, Math.sqrt(2 * 9.81 * rise), 0]);
  rally = { kind: 'serve', phase: 'toss', hit: false, hist: [], tossAt: performance.now() / 1000 };
  if (online()) tp.send({ type: 'toss', p: ball.p, v: ball.v, side: serveSide, second: secondServe });
  clearSwingPanel();
  info.clear();
  $('h-type').textContent = 'serve';
  $('h-timing').textContent = `toss ${(h.y + rise).toFixed(1)} m high`;
}
// Ball position at time t during the toss (recorded every frame).
function tossBallAt(t) {
  const h = rally.hist;
  if (!h.length) return ball.p;
  let best = h[h.length - 1];
  for (const e of h) if (Math.abs(e.t - t) < Math.abs(best.t - t)) best = e;
  return best.p;
}
// A swing at the tossed ball (the toss flick itself is not a serve).
const serveSwingCounts = (s) => rally.phase === 'toss' && !rally.hit && s.t - rally.tossAt >= 0.3;
function serveSwing(s) {
  if (!serveSwingCounts(s)) return;
  const bp = tossBallAt(s.t);
  if (racketMisses(s, bp, 'serve')) return;
  rally.hit = true;
  session.balls++; session.hits++;
  updateSession();
  const from = [...bp];
  // Serve types (all from the one swing):
  //   aim:   the racket face turned left/right picks a spot across the box (T ... wide corner)
  //   pace:  racket speed; the faster, the more the serve scatters around the spot
  //   kick:  a low-to-high swing adds topspin: slower, higher over the net, scatters less
  //   slice: swinging across the ball sideways adds sidespin; the serve curves but still aims at the spot
  const tilt = s.hasOrientation ? s.faceTilt : 0;
  const path = (s.lift || 0) * 10;
  const topspin = THREE.MathUtils.clamp(TUNE.serveSpin + Math.max(0, path) * TUNE.pathSpin * 0.5, -100, 450);
  const kickShare = THREE.MathUtils.clamp((topspin - TUNE.serveSpin) / 400, 0, 0.6);
  const speed = THREE.MathUtils.clamp(TUNE.serveBase + (s.speed - 7) * TUNE.servePerRad, 15, 65) * (1 - kickShare * 0.6);
  const side = s.hasOrientation ? THREE.MathUtils.clamp(-(s.pathSideDeg || 0) * TUNE.serveSideSpin, -200, 200) : 0;
  const boxX = -serveSide;                               // the diagonal box is on this side of the centre line
  const aim = s.hasOrientation ? THREE.MathUtils.clamp(s.faceYaw / TUNE.serveAimRange, -1, 1) : 0;   // + = left
  let tx = boxX * COURT.singlesHalfWidth / 2 - aim * (COURT.singlesHalfWidth / 2 - 0.35);
  let tz = -(COURT.serviceLine - TUNE.serveDepth) - tilt * TUNE.serveFaceDepth;   // open face = longer
  const scatter = TUNE.serveScatter * Math.max(0, speed - 30) / 30 * (1 - kickShare);
  tx += rand(-1, 1) * scatter; tz += rand(-1, 1) * scatter;
  const spinOf = (dir) => { const w = spinFor(dir, topspin); w[1] = side; return w; };
  // Aim so the bounce lands on the spot, curve included.
  let heading = Math.atan2(-(tx - from[0]), from[2] - tz) * 180 / Math.PI, elev = 0;
  for (let k = 0; k < 4; k++) {
    elev = solveElevation(from, heading, speed, spinOf, Math.hypot(tx - from[0], tz - from[2]), -25, 30);
    const r = predictBounce(from, velocity(heading, elev, speed), spinOf(velocity(heading, elev, 1)));
    if (!r || r.net) break;
    heading += Math.atan2(r.p[0] - tx, from[2] - tz) * 180 / Math.PI;   // landed right of the spot -> aim more left
  }
  const netFrom = (e) => { const r = predictBounce(from, velocity(heading, e, speed), spinOf(velocity(heading, e, 1))); return r && r.net; };
  if (netFrom(elev)) for (let lift = 0.25; lift <= TUNE.netAssist; lift += 0.25) if (!netFrom(elev + lift)) { elev += lift; break; }
  const v = velocity(heading, elev, speed);
  ball = newBall(from, v, spinOf(v.map((x) => x / speed)));
  rally.phase = 'outgoing';
  rally.shot = { type: 'serve', speed, heading, elev, topspin, sidespin: side, aimAt: [+tx.toFixed(2), +tz.toFixed(2)] };
  if (online()) sendShot(true, false);
  phone.send({ type: 'buzz', ms: 35, kind: 'hit' });
  $('h-timing').textContent = `hit ${bp[1].toFixed(1)} m high`;
  $('h-ball').textContent = `${(speed * 3.6).toFixed(0)} km/h`;
  const sideTxt = Math.abs(side) > 20 ? `, ${side > 0 ? 'curving left' : 'curving right'} ${(Math.abs(side) * 9.55).toFixed(0)} rpm` : '';
  $('h-spin').textContent = (topspin > TUNE.kickFrom ? `kick ${(topspin * 9.55).toFixed(0)} rpm` : `${(topspin * 9.55).toFixed(0)} rpm`) + sideTxt;
  const serveType = topspin > TUNE.kickFrom ? 'kick serve' : Math.abs(side) > TUNE.sliceFrom ? 'slice serve' : 'flat serve';
  $('h-type').textContent = serveType;
  info.show(swingCard(s, serveType));
}
function judgeServe(ev, now) {
  // Two players: the receiver calls it; here just show where it landed.
  if (online()) {
    if (ev.includes('net')) rally.phase = 'remote';
    else if (ev.includes('bounce') && ball.bounces === 1) {
      const [x, z] = ball.firstBounce, r = BALL_RADIUS;
      showMarker(ball.firstBounce, z <= r && z >= -COURT.serviceLine - r && x * -serveSide >= -r && Math.abs(x) <= COURT.singlesHalfWidth + r);
      rally.phase = 'remote';
    }
    return;
  }
  if (ev.includes('net')) { serveDone('NET', 'bad'); return; }
  if (!ev.includes('bounce') || ball.bounces !== 1) return;
  const [x, z] = ball.firstBounce;
  const r = BALL_RADIUS;
  const inBox = z <= r && z >= -COURT.serviceLine - r && x * -serveSide >= -r && Math.abs(x) <= COURT.singlesHalfWidth + r;
  if (ballMode === 'rally' && inBox) { rally.kind = 'ground'; cpuChase(now); return; }
  serveDone(inBox ? 'IN' : z > 0 ? 'NET' : 'FAULT', inBox ? 'good' : 'bad');
  marker.position.set(x, 0.01, z);
  marker.material.color.set(inBox ? 0xd7f34a : 0xff6a5a);
  marker.material.opacity = 0.9;
}
function serveDone(result, cls) {
  if (isMatch()) { serveFault(false); return; }
  finishRally(result, cls);
  serveSide = -serveSide;
}
debug.toss = (rise = 1.1) => toss(rise);
// Test hook: wait for a tossed ball to come down to `height`, then serve at it with the racket aimed at it.
debug.perfectServe = (height = 2.35, extra = {}) => new Promise((resolve) => {
  // Fired from the game loop (not a timer), so a busy page can't miss the moment.
  debug.serveAt = { height, fire: () => {
    const t = rally.hist.at(-1).t;
    const shaft = new THREE.Vector3(...ball.p).sub(shoulderPos(new THREE.Vector3())).normalize().toArray();
    const s = { t, detectedAt: t, speed: 16, speedDeg: 917, type: 'smash', faceTilt: 0, faceYaw: 0, lift: 0, hasOrientation: true, shaft, ...extra };
    onSwing(s); resolve(s);
  } };
});

// ---------- Loop ----------
const SUB = 1 / 240;
let last = performance.now() / 1000;
let acc = 0;
const rq = new THREE.Quaternion();
const shaftDir = new THREE.Vector3(), hand = new THREE.Vector3();
let lookY = 0.6, camZ = TUNE.playerZ + 4.2;

function update(now, dt) {
  if (ballMode === 'serve') serveUpdate(dt);
  else if (!rally || rally.phase === 'done' || (rally.kind === 'serve' && !isMatch())) {
    nextFeed -= dt;
    if (nextFeed <= 0) { nextFeed = TUNE.machine[level].every; if (isMatch()) startPoint(now); else feedBall(now); }
  }
  if (online()) onlineUpdate(dt);
  if (ballMode === 'rally') {
    cpuServeUpdate(now, dt);
  }
  if (ball) {
    acc += dt;
    while (acc >= SUB) {
      acc -= SUB;
      const prevP = [...ball.p];
      const ev = step(ball, SUB);
      if (!rally) continue;
      if (rally.phase === 'toss') { rally.hist.push({ t: now - acc, p: [...ball.p] }); if (rally.hist.length > 400) rally.hist.shift(); }
      if (rally.phase === 'toss' && debug.serveAt && ball.v[1] <= 0 && ball.p[1] <= debug.serveAt.height) { const f = debug.serveAt.fire; debug.serveAt = null; f(); }
      if (rally.phase === 'incoming' && rally.cpuServe && !rally.hit && (ev.includes('net') || (ev.includes('bounce') && ball.bounces === 1 && !inServiceBox(ball.firstBounce, serveSide, false)))) {
        if (ball.firstBounce) showMarker(ball.firstBounce, false);
        serveFault(true);
      } else if (rally.phase === 'incoming' && rally.cpu && !rally.hit && (ev.includes('net') || (ev.includes('bounce') && ball.bounces === 1 && !inCourt(ball.firstBounce, 1)))) {
        finishRally(ev.includes('net') || ball.firstBounce[1] < 0 ? 'CPU NET' : 'CPU OUT', 'good');
        if (ball.firstBounce) showMarker(ball.firstBounce, false);
      } else if (rally.phase === 'incoming') {
        if (!rally.actualCross && crossed(ball, prevP, rally.kind === 'high', rally.plane, rally.volley)) rally.actualCross = { t: now, p: [...ball.p], bounces: ball.bounces };
        if (!rally.hit && now - (rally.actualCross?.t ?? rally.crossAt) > TUNE.timingWindow + 0.05) finishRally('MISS', 'bad');
        else if (ball.done) finishRally('MISS', 'bad');
      } else if (rally.phase === 'toss') {
        if (ball.p[1] < 0.6 || ball.done) { rally.phase = 'done'; rally.wait = 0.8; nextFeed = 0.8; flash('TOSS AGAIN', 'meh'); ball.done = true; }
      } else if (rally.phase === 'cpu') {
        cpuWatch(now, prevP);
      } else if (rally.phase === 'outgoing' && rally.kind === 'serve') {
        judgeServe(ev, now);
      } else if (rally.phase === 'outgoing' && online()) {
        // Two players: the other side calls the point; show where it landed.
        if (ev.includes('net')) rally.phase = 'remote';
        else if (ev.includes('bounce') && ball.bounces === 1) { showMarker(ball.firstBounce, inCourt(ball.firstBounce, -1)); rally.phase = 'remote'; }
      } else if (rally.phase === 'outgoing') {
        if (ev.includes('net')) finishRally('NET', 'bad');
        else if (ev.includes('bounce') && ball.bounces === 1) {
          const [x, z] = ball.firstBounce;
          const inside = Math.abs(x) <= COURT.singlesHalfWidth + BALL_RADIUS && z < 0 && z >= -COURT.halfLength - BALL_RADIUS;
          if (inside && ballMode === 'rally') cpuChase(now);
          else if (inside) finishRally(z < -COURT.serviceLine ? 'DEEP' : 'IN', 'good');
          else finishRally(z >= 0 ? 'NET' : 'OUT', 'bad');   // bouncing on our own side never crossed the net
          marker.position.set(x, 0.01, z);
          marker.material.color.set(inside ? 0xd7f34a : 0xff6a5a);
          marker.material.opacity = 0.9;
        }
      }
    }
  }
  // Player moves to the incoming ball, then back to the middle.
  const incoming = rally && rally.phase === 'incoming';
  let tx = incoming ? rally.targetX : 0, tz = incoming ? rally.targetZ : standZ();
  if (playerServes() && ['ready', 'toss', 'done'].includes(rally?.phase)) { tx = serveSide * TUNE.serveX; tz = COURT.halfLength + 0.3; }
  else if (rally?.kind === 'cpuserve' && rally.phase === 'cputoss') { tx = serveSide * 2.3; tz = COURT.halfLength + 0.5; }
  const dx = tx - player.position.x, dz = tz - player.position.z, d = Math.hypot(dx, dz);
  if (d > 1e-4) {
    const stepLen = Math.min(d, TUNE.playerSpeed * dt);
    player.position.x += dx / d * stepLen;
    player.position.z += dz / d * stepLen;
  }
  marker.material.opacity = Math.max(0, marker.material.opacity - dt * 0.4);
  cpuMove(dt);
}

let bodyYaw = 0, lastHeading = 0;
const STRINGS_FROM_HAND = 0.58;   // racket strings centre along the shaft (matches the model above)
// Your serve is always seen from behind (third person); the chosen view returns once the ball has crossed the net.
const viewNow = () => (playerServes() && (['ready', 'toss'].includes(rally?.phase)
  || (rally?.phase === 'done' && !rally.hit)
  || (rally?.phase === 'outgoing' && ball && ball.p[2] > 0 && !ball.hitNet)) ? 'third' : view);
const armLength = () => (viewNow() === 'first' ? 0.35 : 0.5);
function shoulderPos(out) {
  const side = handed === 'right' ? 1 : -1;
  if (viewNow() === 'first') return out.set(player.position.x + side * 0.35, 1.0, player.position.z - 0.65);
  const c = Math.cos(bodyYaw), sn = Math.sin(bodyYaw), sx = side * 0.26;
  return out.set(player.position.x + sx * c, 1.38, player.position.z - sx * sn);
}
// How far the arm is in the serve's trophy / racket-drop position (0..1): after
// the toss, with the racket pointing back behind the head or hanging down the
// back. Then the upper arm is up and the racket pivots at the elbow behind the
// head, on the racket side. With the racket pointing up (contact) it is 0, so
// the straight arm from the shoulder takes over again.
const smooth = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function elbowShare(shaft) {
  if (!playerServes() || rally?.phase !== 'toss' || rally.hit || viewNow() === 'first') return 0;
  const back = smooth(shaft.z + Math.max(0, -shaft.y) * 0.3, -0.05, 0.3);   // pointing behind the player
  return back * (1 - smooth(shaft.y, 0.4, 0.7));                            // fades out as the racket comes up
}
const elbowV = new THREE.Vector3(), forearmV = new THREE.Vector3();
// Racket hand for this shaft direction: a straight arm from the racket shoulder,
// blended into an elbow pivot behind the head during the serve.
function handPos(shaft, out) {
  shoulderPos(out);
  const w = elbowShare(shaft);
  if (w <= 0) return out.addScaledVector(shaft, armLength());
  const side = handed === 'right' ? 1 : -1;
  const c = Math.cos(bodyYaw), sn = Math.sin(bodyYaw);
  const local = (x, y, z, v) => v.set(x * c + z * sn, y, -x * sn + z * c);
  // Elbow up and out at about shoulder height; forearm up and a little back, so
  // the hand is behind the head on the racket side whichever way the racket hangs.
  const elbow = local(side * 0.14, 0.12, 0.03, elbowV).add(out);
  const hand = local(-side * 0.04, 0.27, 0.07, forearmV).add(elbow);
  const straight = out.addScaledVector(shaft, armLength());
  return straight.lerp(hand, w);
}
function racketHead(shaft, out) {
  handPos(shaft, out).addScaledVector(shaft, STRINGS_FROM_HAND);
  out.y = Math.max(out.y, 0.55 + STRINGS_FROM_HAND * Math.max(0, shaft.y));
  return out;
}
const shoulder = new THREE.Vector3();
function render() {
  // The racket hangs off the racket shoulder. The shoulders follow part of the
  // racket's turn about the vertical: away on the wind-up, into the swing. While
  // the racket is pointing up or down (smash wind-up) they hold still.
  const side = handed === 'right' ? 1 : -1;
  const fp = viewNow() === 'first';
  if (pose.hasOrientation) racket.quaternion.copy(pose.quaternion(rq));
  shaftDir.set(0, 1, 0).applyQuaternion(racket.quaternion);
  const flat = Math.min(1, Math.max(0, (0.8 - Math.abs(shaftDir.y)) / 0.4));
  let h = Math.atan2(-shaftDir.x, -shaftDir.z);
  if (Math.abs(h) > 2.6) h = lastHeading;                 // pointing straight back: keep the last turn
  lastHeading = h;
  const maxYaw = 80 * Math.PI / 180;
  const ew = elbowShare(shaftDir);   // serve trophy position: the shoulders don't chase the racket to the backhand side
  const yawTarget = flat > 0 && ew < 1 ? Math.max(-maxYaw, Math.min(maxYaw, h * TUNE.bodyTurn)) * flat * (1 - ew) : bodyYaw;
  bodyYaw += (yawTarget - bodyYaw) * 0.35;
  upper.rotation.y = bodyYaw;
  shoulderPos(shoulder);
  handPos(shaftDir, hand);
  hand.y = Math.max(hand.y, 0.55);
  racket.position.copy(hand);
  player.visible = !fp;
  if (ball) {
    ballM.position.set(...ball.p);
    blob.position.set(ball.p[0], 0.006, ball.p[2]);
    const h = Math.max(0, ball.p[1]);
    blob.scale.setScalar(1 + h * 0.3);
    blob.material.opacity = 0.35 / (1 + h * 0.6);
  }
  const serving = playerServes();
  freeHand.visible = freeArm.visible = serving && !fp;
  if (serving) {
    // Hand from the free shoulder; the arm is a cylinder between the two.
    tossHand(freeHand.position);
    const fs = new THREE.Vector3(player.position.x - side * 0.26, 1.38, player.position.z);
    const mid = fs.clone().add(freeHand.position).multiplyScalar(0.5);
    const dir = freeHand.position.clone().sub(fs);
    freeArm.position.copy(mid);
    freeArm.scale.set(1, dir.length(), 1);
    freeArm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  }
  if (serving && rally.phase === 'ready') {
    ballInHand(ballM.position);
    blob.position.set(ballM.position.x, 0.006, ballM.position.z);
  }
  if (fp) {
    // Eyes of the player; look a little up when a high ball is on its way down.
    const ballUp = ball && rally?.kind === 'high' && rally.phase === 'incoming' ? Math.max(0, ball.p[1] - 1.5) * 0.9 : 0;
    lookY += (0.9 + ballUp - lookY) * 0.08;
    camera.fov = 75;
    camera.position.set(player.position.x, 1.7, player.position.z + 0.1);
    camera.lookAt(player.position.x * 0.5, lookY, player.position.z - 12);
  } else {
    const ballUp = ball ? Math.max(0, ball.p[1] - 3) * 0.35 : 0;
    lookY += (0.6 + ballUp - lookY) * 0.08;
    camera.fov = 55;
    // Behind the baseline the camera holds still for short balls; at the net it follows you in.
    camZ += ((atNet ? player.position.z : Math.max(player.position.z, TUNE.playerZ - 2)) + 4.2 - camZ) * 0.06;
    camera.position.set(player.position.x * 0.6 - side * 0.7, 2.7, camZ);
    camera.lookAt(player.position.x * 0.3, lookY, -3);
  }
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
}

function tick() {
  const now = performance.now() / 1000;
  const dt = Math.min(now - last, 0.25);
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
