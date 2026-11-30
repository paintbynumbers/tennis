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
  // STUN first. ICE always prefers direct and STUN-derived routes, so TURN
  // entries added here are only used when those fail (common on mobile data).
  iceServers: [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
    // { urls: 'turn:your.turn.server:3478', username: '...', credential: '...' },
  ],
};

export const config = { ...defaults, ...(window.TENNIS_CONFIG || {}) };
