// Tuning panel: a slider for each swing-to-ball setting. Changes apply at
// once and are saved in this browser (only values that differ from the
// defaults). "Copy settings" puts the changed values on the clipboard as JSON.
const KEY = 'tennis.tune.v2'; // v2: spin and height model from the swing path (old saved values no longer fit)

// [object, key, label, min, max, step, hint]
export function tuningSpec(T, S, F) {
  return [
    ['Info flash', [
      [T, 'infoShow', 'Show time (s)', 1, 20, 0.5, 'How long the info card stays on screen after each shot.'],
    ]],
    ['Timing and aim', [
      [T, 'timingWindow', 'Timing window (s)', 0.05, 0.4, 0.01, 'How early or late a swing may be and still hit the ball, either side.'],
      [T, 'reach', 'Racket reach tolerance (m)', 0.2, 2, 0.05, 'How far the racket strings may be from the ball at contact and still hit it. Higher = more forgiving.'],
      [T, 'timingAim', 'Aim from timing (°/s)', 0, 250, 5, 'Sideways aim per second early or late. Early pulls, late pushes.'],
      [T, 'faceAim', 'Aim from face direction', 0, 1, 0.05, 'Share of where the racket face points that goes into the aim.'],
      [T, 'aimKeep', 'Wide balls go back wide', 0, 1, 0.05, '0 aims a neutral swing at the centre line, 1 straight ahead from where you hit it.'],
      [T, 'maxAim', 'Widest aim (°)', 5, 45, 1, 'Limit for sideways aim.'],
    ]],
    ['Player and racket', [
      [T, 'sideFore', 'Distance from the ball, forehand (m)', 0.5, 1.6, 0.05, 'How far to the side of the body the ball passes on a forehand.'],
      [T, 'sideBack', 'Distance from the ball, backhand (m)', 0.5, 1.6, 0.05, 'How far to the side of the body the ball passes on a backhand.'],
      [T, 'bodyTurn', 'Shoulder turn with the racket', 0, 1, 0.05, 'Share of the racket turn the shoulders follow: away on the wind-up, into the swing. 0 = no turn.'],
    ]],
    ['Power', [
      [T, 'driveBase', 'Ball speed, slowest swing (m/s)', 6, 30, 0.5, 'Ball speed for a swing just over the swing threshold.'],
      [T, 'drivePerRad', 'Ball speed per racket speed', 0, 3, 0.05, 'Extra m/s per rad/s of racket speed (1 rad/s ≈ 57°/s).'],
    ]],
    ['Depth and net', [
      [T, 'targetDist', 'Neutral swing length (m)', 12, 24, 0.5, 'Distance from contact to bounce for a neutral face. About 19 lands deep.'],
      [T, 'faceDepth', 'Height from face tilt', 0, 1, 0.02, 'Degrees of launch angle per degree of open (higher) or closed (lower) face.'],
      [T, 'closedSafe', 'Closed face allowed (°)', 0, 30, 1, 'How far the face may close before it drives the ball down.'],
      [T, 'closedDepth', 'Penalty for a closed face', 0, 1, 0.02, 'Extra degrees down per degree closed beyond the allowed amount.'],
      [T, 'netAssist', 'Net help (°)', 0, 5, 0.25, 'A ball that clears the tape with this much more lift is helped over. 0 = no help.'],
    ]],
    ['Spin', [
      [T, 'pathSpin', 'Spin from swing path', 0, 30, 0.5, 'rad/s per degree of path: low to high = topspin, high to low = backspin. 100 rad/s ≈ 950 rpm.'],
      [T, 'closedTopspin', 'Topspin from closed face', 0, 30, 0.5, 'rad/s per degree the face is closed (beyond 3°).'],
      [T, 'openBackspin', 'Backspin from open face', 0, 30, 0.5, 'rad/s per degree the face is open (beyond 3°).'],
      [T, 'topspinBase', 'Spin of a level, square swing (rad/s)', -100, 300, 5, '0 = a flat ball. Positive adds topspin to every swing.'],
    ]],
    ['Height', [
      [T, 'lobPathFrom', 'Upward path before it adds height (°)', 0, 40, 1, 'A low-to-high path steeper than this starts lifting the ball (topspin lob), whatever the face.'],
      [T, 'pathHeight', 'Height from steep upward swing', 0, 2, 0.05, 'Degrees of launch angle per degree of path beyond the setting above.'],
      [T, 'heightSlows', 'Pace taken off by height (%/°)', 0, 5, 0.1, 'Ball speed lost per degree above a neutral swing. Lower = high balls fly longer.'],
      [T, 'maxLaunch', 'Highest launch angle (°)', 15, 60, 1, 'Upper limit for how steeply the ball can leave the racket.'],
      [T, 'highBallFrom', '"High ball" label from (°)', 2, 20, 0.5, 'The panel calls a shot a high ball when it leaves this much above a neutral swing.'],
    ]],
    ['Slice', [
      [T, 'sliceLobFrom', 'Face open for a slice lob (°)', 10, 70, 1, 'On a high-to-low swing, a face open beyond this lifts the ball (slice lob) instead of skimming it low.'],
      [T, 'sliceLobDepth', 'Slice lob height', 0, 2, 0.05, 'Degrees of launch angle per degree open beyond the slice lob setting.'],
    ]],
    ['Volley', [
      [T, 'netZ', 'Where you stand at the net (m)', 1.5, 6, 0.1, 'Distance from the net when you move in to volley.'],
      [T, 'volleyDist', 'Volley length (m)', 6, 16, 0.5, 'Distance from contact to bounce for a neutral volley.'],
      [T, 'volleyBase', 'Volley speed, slowest swing (m/s)', 5, 25, 0.5, 'Volley speed for a short punch just over the swing threshold.'],
      [T, 'volleyPerRad', 'Volley speed per racket speed', 0, 2, 0.05, 'Extra m/s per rad/s of racket speed on a volley.'],
      [T, 'volleyPace', 'Pace used from the incoming ball', 0, 0.8, 0.05, 'Share of the incoming ball speed a volley sends back.'],
      [T, 'volleySpin', 'Spin of a neutral volley (rad/s)', -150, 100, 5, 'Negative = a little backspin, as on a punched volley.'],
      [T, 'volleyHigh', 'Highest volley (m)', 1.2, 2.4, 0.05, 'A loopy ball is met where it has come down to this height; you step back to meet it.'],
    ]],
    ['Smash', [
      [T, 'smashDist', 'Smash length (m)', 8, 20, 0.5, 'Distance from contact to bounce for a smash.'],
      [T, 'smashBase', 'Smash speed, slowest swing (m/s)', 10, 40, 0.5, 'Smash speed for a swing just over the threshold.'],
      [T, 'smashPerRad', 'Smash speed per racket speed', 0, 3, 0.05, 'Extra m/s per rad/s on a smash.'],
      [T, 'smashFaceDepth', 'Smash depth from face tilt', 0, 0.5, 0.01, 'Degrees of launch angle per degree of face tilt on a smash.'],
      [T, 'smashSpin', 'Smash topspin (rad/s)', -100, 200, 5, 'Spin on a smash.'],
    ]],
    ['Computer opponent', [
      [T, 'cpuSpeed', 'Running speed (m/s)', 2, 10, 0.25, 'How fast the opponent runs to your ball.'],
      [T, 'cpuError', 'Error rate', 0, 0.6, 0.01, 'Share of its shots that go into the net, long or wide.'],
      [T, 'cpuFault', 'First-serve fault rate', 0, 0.8, 0.01, 'Share of its first serves that miss the box. Second serves miss about a third as often.'],
    ]],
    ['Serve', [
      [T, 'tossPitch', 'Toss release angle (°)', -30, 60, 1, 'Raising the phone past this angle above level lets the ball go.'],
      [T, 'tossRate', 'Toss raise speed (°/s)', 20, 400, 5, 'The phone must be rising at least this fast when it passes the release angle.'],
      [T, 'tossHeight', 'Toss height per speed', 0, 1.5, 0.05, 'Metres of extra toss height per 100°/s faster raise.'],
      [T, 'tossFront', 'Toss in front (m)', 0, 1, 0.05, 'How far in front of the body the ball is tossed.'],
      [T, 'serveBase', 'Serve speed, slowest swing (m/s)', 15, 50, 0.5, 'Serve speed for a swing just over the threshold.'],
      [T, 'servePerRad', 'Serve speed per racket speed', 0, 3, 0.05, 'Extra m/s per rad/s of racket speed.'],
      [T, 'serveDepth', 'Serve lands short of the service line (m)', 0, 4, 0.1, 'Where a neutral serve bounces.'],
      [T, 'serveAimRange', 'Face turn to aim at a corner (°)', 4, 30, 1, 'Turning the face this far left or right aims the serve at that corner of the box.'],
      [T, 'serveScatter', 'Hard serve spread (m)', 0, 2, 0.05, 'How much a fast serve scatters around its spot. Kick serves spread less.'],
      [T, 'serveSideSpin', 'Slice from swinging across', 0, 15, 0.25, 'rad/s of sidespin per degree the racket moves sideways through the ball. Across to the left curves the serve left.'],
      [T, 'serveSpin', 'Serve topspin (rad/s)', -50, 300, 5, 'Spin of a flat serve; brushing up (low to high) adds kick.'],
    ]],
    ['Swing detection', [
      [S, 'startSpeed', 'Swing starts at (rad/s)', 2, 12, 0.25, 'Racket turning faster than this starts a swing (5 ≈ 290°/s).'],
      [S, 'minPeak', 'Smallest swing (rad/s)', 3, 20, 0.25, 'Swings whose top speed stays below this are ignored (7 ≈ 400°/s).'],
      [S, 'releaseRatio', 'Contact reported at', 0.5, 0.98, 0.01, 'Contact is reported when speed drops to this share of the peak. Higher = sooner.'],
      [S, 'minForward', 'Forward share of a swing', -1, 1, 0.05, 'How much of the racket head\'s path must go towards the net. Keeps take-backs and moving the racket across to the other side from counting as swings (-1 = off).'],
      [S, 'smashShaftUp', 'Racket up for a smash', 0, 1, 0.05, 'How far up the racket must point at contact to count as a smash (1 = straight up).'],
    ]],
    ...(F ? [['Net rush gesture', [
      [F, 'netUpFrom', 'Racket upright from (°)', 20, 85, 1, 'The gesture starts with the racket pointing at least this far up (90 = straight up). Swings that start this upright are not strokes.'],
      [F, 'netAmp', 'Tip of each move (°)', 10, 60, 1, 'How far each elbow extension tips the racket forward, and each flexion brings it back. Lower = easier, but easier to set off by accident.'],
      [F, 'netMoveTime', 'Longest move (s)', 0.1, 0.8, 0.05, 'Each move must be at least this quick.'],
      [F, 'netWindow', 'Whole gesture within (s)', 0.5, 3, 0.1, 'Extension, flexion and extension must all happen within this time.'],
      [F, 'netQuiet', 'No gesture after a swing (s)', 0, 2, 0.05, 'The gesture is ignored for this long after a stroke.'],
    ]]] : []),
  ];
}

const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const save = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage unavailable */ } };

export function setupTuning(panel, button, spec) {
  const defaults = new Map();
  const saved = load();
  const fields = [];
  for (const [, items] of spec) {
    for (const [obj, key] of items) {
      defaults.set(key, obj[key]);
      if (typeof saved[key] === 'number') obj[key] = saved[key];
    }
  }
  const changed = () => {
    const out = {};
    for (const [, items] of spec) for (const [obj, key] of items) if (obj[key] !== defaults.get(key)) out[key] = obj[key];
    return out;
  };
  const fmt = (v, step) => (step >= 1 ? String(Math.round(v)) : v.toFixed(Math.min(3, Math.max(0, -Math.floor(Math.log10(step))))));

  const body = document.createElement('div');
  body.className = 'tune-body';
  for (const [group, items] of spec) {
    const h = document.createElement('h2');
    h.textContent = group;
    body.append(h);
    for (const [obj, key, label, min, max, step, hint] of items) {
      const row = document.createElement('label');
      row.className = 'tune-row';
      row.title = hint;
      row.innerHTML = `<span class="tune-label"></span><span class="tune-val"></span><input type="range"><small></small>`;
      row.querySelector('.tune-label').textContent = label;
      row.querySelector('small').textContent = hint;
      const input = row.querySelector('input');
      Object.assign(input, { min, max, step, value: obj[key] });
      const val = row.querySelector('.tune-val');
      const show = () => {
        val.textContent = fmt(obj[key], step);
        row.classList.toggle('changed', obj[key] !== defaults.get(key));
      };
      input.addEventListener('input', () => { obj[key] = +input.value; show(); save(changed()); });
      fields.push(() => { input.value = obj[key]; show(); });
      show();
      body.append(row);
    }
  }
  const actions = document.createElement('div');
  actions.className = 'tune-actions';
  actions.innerHTML = '<button type="button" data-a="copy">Copy settings</button><button type="button" data-a="reset">Reset all</button><button type="button" data-a="close" class="primary">Close</button>';
  actions.addEventListener('click', async (e) => {
    const a = e.target.dataset.a;
    if (a === 'reset') {
      for (const [, items] of spec) for (const [obj, key] of items) obj[key] = defaults.get(key);
      save({});
      fields.forEach((f) => f());
    } else if (a === 'copy') {
      const text = JSON.stringify(changed(), null, 1);
      try { await navigator.clipboard.writeText(text); e.target.textContent = 'Copied'; } catch { prompt('Copy these settings:', text); }
      setTimeout(() => { e.target.textContent = 'Copy settings'; }, 1500);
    } else if (a === 'close') panel.hidden = true;
  });
  panel.append(actions, body);
  button.addEventListener('click', () => { panel.hidden = !panel.hidden; });
  return { changed };
}
