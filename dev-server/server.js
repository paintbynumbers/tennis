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
  // Stand-in for the lobby Worker's GET /turn: a TURN login from the environment
  // (TURN_URLS comma separated, TURN_USER, TURN_PASS), or none.
  if (url.pathname === '/turn') {
    const urls = String(process.env.TURN_URLS || '').split(',').map((x) => x.trim()).filter(Boolean);
    const turn = urls.length && process.env.TURN_USER ? { urls, username: process.env.TURN_USER, credential: process.env.TURN_PASS || '' } : null;
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ turn }));
    return;
  }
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
const wss = new WebSocketServer({ noServer: true });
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

// Stand-in for the two-player lobby (ilmakkojahti relay/worker.js, which the
// pages use online): same protocol, minus the per-address limits and TURN.
const lobbyWss = new WebSocketServer({ noServer: true });
const lobby = new Map(); // ws -> {id, name, game, state, peer}
const findP = (id) => [...lobby].find(([, a]) => a.id === id);
const lobbyStatus = (a) => (a.state === 'available' || a.state === 'in_match' ? a.state : 'busy');
function lobbyBroadcast() {
  for (const [ws, a] of lobby) {
    if (!a.id) continue;
    const players = [...lobby.values()].filter((b) => b.id && b.game === a.game).map((b) => ({ id: b.id, name: b.name, status: lobbyStatus(b), platform: 'web', nat: 'unknown' }));
    send(ws, { t: 'players', players });
  }
}
function lobbyRelease(ws, notify) {
  const a = lobby.get(ws);
  const peerId = a.peer;
  a.state = 'available'; a.peer = '';
  const o = peerId && findP(peerId);
  if (!o) return;
  const [ows, b] = o;
  if (b.peer !== a.id || b.state === 'in_match') return;
  b.state = 'available'; b.peer = '';
  if (notify) send(ows, { ...notify, from: a.id });
}
lobbyWss.on('connection', (ws) => {
  lobby.set(ws, { id: '', state: 'new' });
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const a = lobby.get(ws);
    if (m.t === 'ping') { send(ws, { t: 'pong' }); return; }
    if (a.state === 'new') {
      if (m.t !== 'hello' || m.v !== 1) { send(ws, { t: 'error', reason: m.t === 'hello' ? 'version' : 'bad' }); ws.close(); return; }
      let name = String(m.name || '').toUpperCase().replace(/[^A-Z0-9 -]/g, '').slice(0, 12).trim() || 'PLAYER';
      const taken = new Set([...lobby.values()].map((b) => b.name));
      for (let i = 2, base = name; taken.has(name); i++) name = base.slice(0, 12 - String(i).length) + i;
      Object.assign(a, { id: Math.random().toString(16).slice(2, 14), name, game: Number(m.game) | 0, state: 'available', peer: '' });
      send(ws, { t: 'welcome', id: a.id, name });
      lobbyBroadcast();
      return;
    }
    if (m.t === 'challenge') {
      if (a.state !== 'available') { send(ws, { t: 'error', reason: 'busy' }); return; }
      const o = m.to !== a.id && findP(m.to);
      if (!o) { send(ws, { t: 'error', reason: 'gone' }); return; }
      const [ows, b] = o;
      if (b.state !== 'available' || b.game !== a.game) { send(ws, { t: 'error', reason: 'busy' }); return; }
      Object.assign(a, { state: 'challenging', peer: b.id });
      Object.assign(b, { state: 'challenged', peer: a.id });
      send(ows, { t: 'challenged', from: a.id, name: a.name, platform: 'web', nat: 'unknown' });
    } else if (m.t === 'cancel' && a.state === 'challenging') lobbyRelease(ws, { t: 'cancelled' });
    else if (m.t === 'decline' && a.state === 'challenged') lobbyRelease(ws, { t: 'declined' });
    else if (m.t === 'accept' && a.state === 'challenged') {
      const o = findP(a.peer);
      if (!o || o[1].peer !== a.id || o[1].state !== 'challenging') { lobbyRelease(ws, null); send(ws, { t: 'peer_gone', from: a.peer }); }
      else {
        const [ows, b] = o;
        a.state = b.state = 'matched';
        send(ows, { t: 'match', peer: a.id, name: a.name, host: true });
        send(ws, { t: 'match', peer: b.id, name: b.name, host: false });
      }
    } else if (m.t === 'signal') {
      if ((a.state === 'matched' || a.state === 'in_match') && typeof m.data === 'string' && m.data.length <= 8192) {
        const o = findP(a.peer);
        if (o && o[1].peer === a.id) send(o[0], { t: 'signal', from: a.id, data: m.data });
      }
      return;
    } else if (m.t === 'status') {
      if (m.s === 'in_match' && a.state === 'matched') a.state = 'in_match';
      else if (m.s === 'available' && a.state !== 'available') lobbyRelease(ws, a.state === 'in_match' ? null : { t: 'peer_gone' });
      else return;
    } else return;
    lobbyBroadcast();
  });
  ws.on('close', () => {
    const a = lobby.get(ws);
    if (a.id && a.state !== 'in_match') lobbyRelease(ws, { t: 'peer_gone' });
    lobby.delete(ws);
    lobbyBroadcast();
  });
});

server.on('upgrade', (req, socket, head) => {
  const p = new URL(req.url, 'http://x').pathname;
  const target = p === '/ws' ? wss : p === '/lobby' ? lobbyWss : null;
  if (!target) { socket.destroy(); return; }
  target.handleUpgrade(req, socket, head, (ws) => target.emit('connection', ws, req));
});

server.listen(port, () => console.log(`dev server on http://localhost:${port}`));
