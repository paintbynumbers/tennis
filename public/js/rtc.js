// WebRTC link between the desktop (host) and the phone (controller).
// The host creates the offer and two data channels:
//   "motion"  unordered, no retransmits: latest sensor sample wins, a lost
//             packet is better skipped than delivered late.
//   "control" reliable and ordered: pings, calibration, game events.
import { config } from './config.js';

export class PeerLink extends EventTarget {
  constructor(signaling, role) {
    super();
    this.sig = signaling;
    this.role = role;
    this.pc = null;
    this.channels = {};
    this.pendingIce = [];

    signaling.addEventListener('peer-joined', () => {
      if (role === 'host') this.start();
    });
    signaling.addEventListener('peer-left', () => this.emit('peer-left'));
    signaling.addEventListener('signal', (e) => this.onSignal(e.detail.data));
  }

  newPc() {
    if (this.pc) this.pc.close();
    this.channels = {};
    this.pendingIce = [];
    const pc = new RTCPeerConnection({ iceServers: config.iceServers });
    this.pc = pc;
    pc.onicecandidate = (e) => { if (e.candidate) this.sig.send({ ice: e.candidate }); };
    pc.onconnectionstatechange = () => {
      if (pc !== this.pc) return;
      this.emit('state', pc.connectionState);
      if (pc.connectionState === 'failed') {
        // Retry with a fresh ICE gathering; TURN (if configured) gets another chance.
        if (this.role === 'host') this.start();
      }
    };
    pc.ondatachannel = (e) => this.setupChannel(e.channel);
    return pc;
  }

  async start() {
    const pc = this.newPc();
    this.setupChannel(pc.createDataChannel('motion', { ordered: false, maxRetransmits: 0 }));
    this.setupChannel(pc.createDataChannel('control', { ordered: true }));
    await pc.setLocalDescription(await pc.createOffer());
    this.sig.send({ sdp: pc.localDescription });
  }

  async onSignal(data) {
    if (data.sdp) {
      if (data.sdp.type === 'offer') {
        const pc = this.newPc();
        await pc.setRemoteDescription(data.sdp);
        await pc.setLocalDescription(await pc.createAnswer());
        this.sig.send({ sdp: pc.localDescription });
      } else if (this.pc) {
        await this.pc.setRemoteDescription(data.sdp);
      }
      for (const c of this.pendingIce.splice(0)) await this.pc.addIceCandidate(c).catch(() => {});
    } else if (data.ice) {
      if (this.pc && this.pc.remoteDescription) await this.pc.addIceCandidate(data.ice).catch(() => {});
      else this.pendingIce.push(data.ice);
    }
  }

  setupChannel(ch) {
    ch.binaryType = 'arraybuffer';
    this.channels[ch.label] = ch;
    ch.onopen = () => {
      if (this.channels.motion?.readyState === 'open' && this.channels.control?.readyState === 'open') {
        this.emit('open');
      }
    };
    ch.onclose = () => this.emit('channel-close', ch.label);
    ch.onmessage = (e) => this.emit(ch.label, e.data);
  }

  send(label, data) {
    const ch = this.channels[label];
    if (!ch || ch.readyState !== 'open') return false;
    // Never let motion back up: if the buffer is filling, drop this sample.
    if (label === 'motion' && ch.bufferedAmount > 4096) return false;
    ch.send(data);
    return true;
  }

  // Which network path ICE picked: "host" (same network), "srflx" (via STUN)
  // or "relay" (via TURN).
  async routeType() {
    if (!this.pc) return null;
    const stats = await this.pc.getStats();
    let pair = null;
    stats.forEach((s) => {
      if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
    });
    if (!pair) stats.forEach((s) => { if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') pair = s; });
    if (!pair) return null;
    const local = stats.get(pair.localCandidateId);
    const remote = stats.get(pair.remoteCandidateId);
    return { local: local?.candidateType, remote: remote?.candidateType };
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}
