// Runtime configuration. Override any value by defining window.TENNIS_CONFIG
// before the page scripts load, or pass ?relay=wss://... in the page URL.
const params = new URLSearchParams(location.search);
const localRelay = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname) || location.hostname.endsWith('.local')
  || /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(location.hostname);

const defaults = {
  // Room relay base URL (the page adds /ws). On a local dev server the relay
  // stand-in runs on the same origin; everywhere else, the Cloudflare relay
  // shared with the hockey game.
  relayUrl: params.get('relay') || (isLocal ? localRelay : 'wss://ilmakiekko-relay.paintbynumbers.workers.dev'),
  // Two-player lobby: the ilmakkojahti 1v1 lobby Worker (paintbynumbers' own,
  // source in ilmakkojahti relay/worker.js). It keeps each game's players apart
  // by the "game" number in hello (twoplayer.js) and hands each match the
  // owner's TURN login. The dev server runs a stand-in at /lobby.
  lobbyUrl: params.get('lobby') || (isLocal ? `${localRelay}/lobby` : 'wss://ilmakkojahti-lobby.paintbynumbers.workers.dev/lobby'),
  // Where the TURN login comes from (the same lobby Worker, GET /turn; it
  // answers only pages on paintbynumbers.github.io). Empty = STUN only.
  turnUrl: params.get('turn') ?? (isLocal ? `${location.origin}/turn` : 'https://ilmakkojahti-lobby.paintbynumbers.workers.dev/turn'),
  // STUN first. ICE always prefers direct and STUN-derived routes, so TURN
  // entries added here are only used when those fail (common on mobile data).
  iceServers: [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
    // { urls: 'turn:your.turn.server:3478', username: '...', credential: '...' },
  ],
};

export const config = { ...defaults, ...(window.TENNIS_CONFIG || {}) };

// The owner's TURN server (the one ilmakkojahti uses), added to iceServers once
// its login has been fetched. The login is never in the page source: the lobby
// Worker hands it out. Resolves (true/false) within a few seconds either way;
// rtc.js waits for it before a phone link starts, matchlink.js gets its login
// from the lobby's match message instead.
export const turnReady = !config.turnUrl || typeof fetch === 'undefined' ? Promise.resolve(false)
  : Promise.race([
    fetch(config.turnUrl, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (!j?.turn?.urls) return false;
      config.turn = j.turn;
      config.iceServers = [...config.iceServers, j.turn];
      return true;
    }).catch(() => false),
    new Promise((r) => setTimeout(() => r(false), 4000)),
  ]);
