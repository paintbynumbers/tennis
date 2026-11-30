# Phone Tennis

A 3D tennis game in the browser. A phone joins by QR code and becomes the racket.
All motion and game data travels phone to desktop over a WebRTC data channel;
the server only relays the connection setup (SDP and ICE candidates).

## Status: step 1 of 4 (pairing and motion stream)

- `public/index.html`: the game screen. Shows a QR code, then live motion graphs,
  sample rate, dropped samples, latency and which network path WebRTC chose.
- `public/controller.html`: the phone page. Asks for motion permission (iPhone needs
  a tap) and streams accelerometer, gyroscope and orientation at the sensor rate
  (about 60 per second). Keeps the screen awake while playing.
- `public/js/rtc.js`: WebRTC link. Two data channels: `motion` (unordered, no
  retransmits, so a late sample is dropped instead of delaying newer ones) and
  `control` (reliable, for pings and game events).
- `public/js/config.js`: signaling URL and ICE servers. STUN by default; TURN can be
  added there and is only used when a direct route fails.
- `dev-server/server.js`: local static server plus a stand-in for the room relay.
- Signaling online uses the hockey game's Cloudflare room relay
  (`wss://ilmakiekko-relay.paintbynumbers.workers.dev`, source in paintbynumbers/ilmakiekko
  `tools/relay/worker.js`). The desktop page creates an unlisted room and puts its
  6-letter code in the QR link; the phone joins with it. Protocol notes are at the top of
  `public/js/signaling.js`. Add `?relay=wss://...` to the page URL to use another relay.

## Run it locally

```
npm install
npm run dev          # http://localhost:8080
npm test             # headless end-to-end test with a simulated phone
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
