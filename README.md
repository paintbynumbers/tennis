# Phone Tennis

A 3D tennis game in the browser. A phone joins by QR code and becomes the racket.
All motion and game data travels phone to desktop over a WebRTC data channel;
the server only relays the connection setup (SDP and ICE candidates).

## Status: step 2 of 4 (swings on a practice court)

- `public/index.html` + `public/js/practice.js`: the practice court. A ball machine
  feeds balls, the player moves to the ball on their own, and the phone swing hits it.
  Racket speed sets ball speed, timing (early or late) and the racket face direction
  set the aim, the face tilt sets the depth, and an upward swing adds topspin.
  Spin: a low-to-high swing or a slightly closed face gives topspin, a level swing is
  flat, and a clearly open face (past about 12 degrees) on a level or downward swing gives
  slice. Height comes from the face angle and the swing path together: an open face swung
  low to high sends a high topspin ball. Near misses get a little help over the net. The camera can be third or first
  person (key V). The last swing's numbers are shown at the top right. The Tuning
  button opens a slider for every swing-to-ball setting (`public/js/tuning.js`), saved in
  the browser; "Copy settings" copies the changed values as JSON. The ball machine can
  send groundstrokes, high balls (to smash) or a mix.
  **At the net:** hold the racket upright (elbow half bent, face to the side), then quickly
  straighten the elbow, bend it and straighten it again: the player rushes the net. The same
  again goes back to the baseline (`NetGesture` in `racket.js`, from the racket's tilt alone:
  three quick tips of at least 25°, forward, back, forward, starting upright, within 1.5 s).
  A swing that starts with the racket upright is taken as part of the gesture, not a stroke;
  the gesture is ignored just after a stroke; the phone ticks on each move that counts. The ball is met before it bounces, a little in front of the body; a
  loopy ball is met where it has come down to volley height (the player steps back for it), and
  a ball too deep to volley is played after the bounce from the baseline. A volley is a short
  punch: less pace from the swing, some from the incoming ball, a little backspin and a shorter
  length. The info card says "Forehand volley" or "Backhand volley". At the net the machine
  feeds flatter balls through waist height, and in a match the computer tries to pass you low
  and wide. In a match every point starts from the baseline again. Flick strength and timing
  are in Tuning ("Net rush gesture").
- `public/js/racket.js`: racket pose from the phone's orientation angles, calibration,
  and the swing detector: forehand or backhand from which way the racket shaft turns
  during the swing, smash when the racket points up at contact. The gyroscope's rotation
  rate is used only for swing speed (its axes differ between phones). Tuning values sit at the top of `practice.js` (`TUNE`) and in
  `SWING_DEFAULTS`.
- `public/js/physics.js`: ball flight with gravity, drag, spin (Magnus), bounces, net.
- `public/sensors.html`: the step 1 page, raw motion graphs and connection details.
- `public/controller.html`: the phone page. Asks for motion permission (iPhone needs
  a tap), streams accelerometer, gyroscope and orientation (about 60 per second), and
  has a Calibrate button. Keeps the screen awake while playing.
- `public/js/host.js`, `rtc.js`, `signaling.js`: QR pairing and the WebRTC link. Two
  data channels: `motion` (unordered, no retransmits, so a late sample is dropped instead
  of delaying newer ones) and `control` (reliable: pings, calibration, vibration).
- `public/js/config.js`: relay, lobby and TURN-login URLs, ICE servers. STUN, plus the owner's TURN
  server once its login is fetched (only used when a direct route fails).
- `dev-server/server.js`: local static server plus a stand-in for the room relay.
- Signaling online uses the hockey game's Cloudflare room relay
  (`wss://ilmakiekko-relay.paintbynumbers.workers.dev`, source in paintbynumbers/ilmakiekko
  `tools/relay/worker.js`). The desktop page creates an unlisted room and puts its
  6-letter code in the QR link; the phone joins with it. Add `?relay=wss://...` to the
  page URL to use another relay.

### Two players

Each player opens the game on their own computer and connects their own phone. **Two players**
opens the lobby: type a name and go online, and everyone else online shows up in the list.
Challenge one; when they press Play the two computers link up directly (WebRTC) and the match
starts. The challenger serves first. **Leave match** (or closing the tab) ends it and both go back
to what they were practising.

- Lobby: ilmakkojahti's 1v1 lobby Worker (`wss://ilmakkojahti-lobby.paintbynumbers.workers.dev/lobby`,
  source in ilmakkojahti `relay/worker.js`). Tennis says `game: 7001` in its hello, so tennis players
  only see each other. The lobby passes the two WebRTC descriptions and the TURN login; no game data
  goes through it. `public/js/twoplayer.js` (lobby and panel), `public/js/matchlink.js` (the link,
  ported from ilmakkojahti's `web/rtc.js`: no trickle, candidates added after our own gathering,
  checks restarted when they all go unanswered). `?lobby=wss://…` uses another lobby; the dev
  server runs a stand-in at `/lobby`.
- Each screen shows its own player on the near side; the other player's world is turned half a turn
  (x and z negated), which leaves the ball physics identical. The hitter sends the ball's launch
  state (position, velocity, spin) and both screens fly the same ball, the receiver catching up by
  half the ping. The side the ball is coming to calls the point (net, out, fault, double fault,
  missed) and tells the other, so every point is called once; both keep the same score. Positions go
  20 times a second over an unreliable channel; shots, tosses and results over a reliable one.
- STUN first, TURN only as a fallback, for both links: the first try has no TURN server at all, so
  a direct route is used whenever one exists. Only if it fails or hasn't connected (phone 8 s, match
  10 s) does a second try add TURN, and ICE still prefers a direct route there.
- TURN: the owner's TURN server (the one ilmakkojahti uses). For the match link the lobby hands the
  login over with the match. For the phone link the pages fetch it from the same Worker's
  `GET /turn` (only answered for `https://paintbynumbers.github.io`; added in ilmakkojahti
  `relay/worker.js`, needs `npx wrangler deploy` there). Without it the phone link stays on STUN.
  Locally: `TURN_URLS=turn:host:port TURN_USER=… TURN_PASS=… npm run dev`.
- Test: `node test/twoplayer.mjs` (two pages meet in the lobby stand-in, play a point and a fault,
  one leaves).

### Holding the phone

Like a racket handle: top of the phone pointing at the game screen, phone on its edge.
Hold it there and press Calibrate (phone or desktop, key C). Recalibrate if the racket
on screen drifts.

## Run it locally

```
npm install
npm run dev          # http://localhost:8080
npm test             # swing unit test + headless end-to-end test with a simulated phone
```

Open `http://localhost:8080/controller.html?room=<code>&sim` in a second tab to
fake a phone that swings every two seconds.

## Online

GitHub Pages serves `public/` (workflow in `.github/workflows/pages.yml`) at
https://paintbynumbers.github.io/tennis/. Open it on the desktop and scan the QR code.

`RELAY=ws://127.0.0.1:8787 npm test` runs the test against the real relay code
(`npx wrangler dev` in the relay folder).

## Try a local build with a real phone

Phone motion sensors only work over HTTPS. Without deploying, use a temporary
Cloudflare tunnel:

```
npm run dev
npx cloudflared tunnel --url http://localhost:8080
```

Open the `https://….trycloudflare.com` address it prints on the desktop, then scan
the QR code with the phone and tap Start. On iPhone, allow "Motion & Orientation
Access" when asked.
