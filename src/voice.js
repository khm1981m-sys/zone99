// ---------------------------------------------------------------------------
// ZONE//99 — voice chat for duels (WebRTC, signaling over the duel API)
// ---------------------------------------------------------------------------
import { sendDuelVoice, fetchDuelVoice } from './social.js';

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
];

function waitForIce(pc, ms = 3500) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; pc.removeEventListener('icegatheringstatechange', onChange); resolve(); };
    const onChange = () => { if (pc.iceGatheringState === 'complete') finish(); };
    pc.addEventListener('icegatheringstatechange', onChange);
    setTimeout(finish, ms);
  });
}

export class DuelVoice {
  constructor(duelId, isCaller, onState) {
    this.duelId = duelId;
    this.isCaller = !!isCaller;
    this.onState = typeof onState === 'function' ? onState : () => {};
    this.pc = null;
    this.stream = null;
    this.audio = null;
    this.timer = null;
    this.stopped = false;
    this.appliedSdp = '';
    this.startAt = Date.now();
    this.connected = false;
  }

  setState(s, detail) { try { this.onState(s, detail); } catch (err) { /* ignore */ } }

  async start() {
    this.setState('requesting');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      this.setState('unsupported');
      return;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    } catch (err) {
      this.setState('denied');
      return;
    }
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc = pc;
    for (const track of this.stream.getTracks()) pc.addTrack(track, this.stream);
    this.audio = new Audio();
    this.audio.autoplay = true;
    this.audio.setAttribute('playsinline', '');
    this.audio.style.display = 'none';
    try { document.body.appendChild(this.audio); } catch (err) {}
    // Unlock playback while we still have the user's click.
    try { const p = this.audio.play(); if (p && p.catch) p.catch(() => {}); } catch (err) {}
    pc.ontrack = (ev) => {
      const stream = (ev.streams && ev.streams[0]) || new MediaStream([ev.track]);
      this.audio.srcObject = stream;
      try { const p = this.audio.play(); if (p && p.catch) p.catch(() => {}); } catch (err) {}
    };
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'connected') { this.connected = true; this.setState('connected'); }
      else if (st === 'failed' || st === 'closed') {
        if (!this.stopped) this.setState('failed');
      }
    };
    this.setState('connecting');
    if (this.isCaller) {
      try {
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);
        await waitForIce(pc);
        await sendDuelVoice(this.duelId, { sdp: pc.localDescription.sdp, type: 'offer' });
      } catch (err) { this.setState('failed'); return; }
    }
    this.startAt = Date.now();
    this.timer = setInterval(() => this.poll(), 1200);
    this.poll();
  }

  async poll() {
    if (this.stopped || !this.pc) return;
    if (this.audio && this.audio.srcObject && this.audio.paused) {
      try { const p = this.audio.play(); if (p && p.catch) p.catch(() => {}); } catch (err) {}
    }
    let d;
    try { d = await fetchDuelVoice(this.duelId); } catch (err) { return; }
    if (this.stopped || !this.pc) return;
    const other = this.isCaller ? d.opponentVoice : d.challengerVoice;
    const otherAt = Number(this.isCaller ? d.opponentVoiceAt : d.challengerVoiceAt) || 0;
    if (!other) {
      if (otherAt > this.startAt && this.connected) { this.setState('ended'); this.stop(false); }
      return;
    }
    if (other.sdp === this.appliedSdp) return;
    if (this.isCaller) {
      if (other.type !== 'answer') return;
      this.appliedSdp = other.sdp;
      try { await this.pc.setRemoteDescription({ type: 'answer', sdp: other.sdp }); } catch (err) { this.appliedSdp = ''; }
    } else {
      if (other.type !== 'offer') return;
      this.appliedSdp = other.sdp;
      try {
        await this.pc.setRemoteDescription({ type: 'offer', sdp: other.sdp });
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        await waitForIce(this.pc);
        await sendDuelVoice(this.duelId, { sdp: this.pc.localDescription.sdp, type: 'answer' });
      } catch (err) { this.appliedSdp = ''; this.setState('failed'); }
    }
  }

  stop(notify = true) {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    try { if (this.stream) for (const t of this.stream.getTracks()) t.stop(); } catch (err) {}
    try { if (this.pc) this.pc.close(); } catch (err) {}
    if (this.audio) {
      try { this.audio.pause(); this.audio.srcObject = null; this.audio.remove(); } catch (err) {}
      this.audio = null;
    }
    this.pc = null; this.stream = null;
    if (notify) { try { sendDuelVoice(this.duelId, { hangup: true }); } catch (err) {} }
    this.setState('off');
  }
}
