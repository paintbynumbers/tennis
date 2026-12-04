// Local development server: serves /public and runs a stand-in for the room
// relay at /ws. Only SDP offers/answers and ICE candidates pass through it;
// all game and motion data travels peer to peer over the WebRTC data channel.
// Online, the pages use the Cloudflare relay instead (public/js/config.js).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const port = Number(process.env.PORT || 8080);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let file = path.normalize(path.join(root, decodeURIComponent(url.pathname)));
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

// Stand-in for the Cloudflare room relay (paintbynumbers/ilmakiekko
// tools/relay/worker.js), same protocol, minus the room list and rate limits.
const rooms = new Map(); // code -> { host, joiner }
const wss = new WebSocketServer({ server, path: '/ws' });
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const makeCode = () => Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
const send = (ws, obj) => { try { ws?.send(JSON.stringify(obj)); } catch {} };

wss.on('connection', (ws, req) => {
  const code = (new URL(req.url, 'http://x').searchParams.get('code') || '').toUpperCase();
  let role = '';
  let myCode = code;
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'ping') { send(ws, { t: 'pong' }); return; }
    if (!role) {
      if (!code && m.t === 'create') {
        do { myCode = makeCode(); } while (rooms.has(myCode));
        rooms.set(myCode, { host: ws, joiner: null });
        role = 'host';
        send(ws, { t: 'created', code: myCode });
      } else if (code && m.t === 'join') {
        const r = rooms.get(code);
        if (!r) { send(ws, { t: 'error', reason: 'gone' }); ws.close(); return; }
        if (r.joiner) { send(ws, { t: 'error', reason: 'full' }); ws.close(); return; }
        r.joiner = ws; role = 'joiner';
        send(ws, { t: 'joined', name: 'tennis' });
        send(r.host, { t: 'peer', on: 1 });
      } else { send(ws, { t: 'error', reason: 'bad' }); ws.close(); }
      return;
    }
    if (m.t === 'signal' && typeof m.data === 'string' && m.data.length <= 1024) {
      const r = rooms.get(myCode);
      send(role === 'host' ? r?.joiner : r?.host, { t: 'signal', data: m.data });
    }
  });
  ws.on('close', () => {
    const r = rooms.get(myCode);
    if (!r) return;
    if (role === 'host' && r.host === ws) {
      send(r.joiner, { t: 'left' }); r.joiner?.close();
      rooms.delete(myCode);
    } else if (role === 'joiner' && r.joiner === ws) {
      r.joiner = null;
      send(r.host, { t: 'left' });
    }
  });
});

server.listen(port, () => console.log(`dev server on http://localhost:${port}`));
