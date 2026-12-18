// ---------------------------------------------------------------------------
// ZONE//99 — synthesized sound effects (Web Audio, no asset downloads)
// ---------------------------------------------------------------------------
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.sfxBus = null;
    this.noiseBuffer = null;
    this.muted = false;
    this.ambient = null;
    this.volume = 0.7;
    this._lastPlay = new Map();
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);
      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 0.9;
      this.sfxBus.connect(this.master);
      // One second of white noise, reused for every noisy effect.
      const len = Math.floor(this.ctx.sampleRate * 1.2);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;
      this.ctx.resume().catch(() => {});
    } catch (err) {
      this.ctx = null;
    }
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this.master && this.ctx) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, now, 0.03);
    }
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx && !this.muted) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
  }

  _ready() {
    return this.ctx && this.ctx.state === 'running' && !this.muted;
  }

  _canPlay(name, minGap = 0) {
    if (!this._ready()) return false;
    if (minGap > 0) {
      const now = performance.now();
      const last = this._lastPlay.get(name) || 0;
      if (now - last < minGap) return false;
      this._lastPlay.set(name, now);
    }
    return true;
  }

  _panNode(pan) {
    if (!this.ctx.createStereoPanner) return null;
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan || 0));
    return p;
  }

  _connectOut(node, pan) {
    const p = this._panNode(pan);
    if (p) { node.connect(p); p.connect(this.sfxBus); } else node.connect(this.sfxBus);
  }

  /** Simple oscillator voice with optional pitch slide. */
  _tone({ freq = 440, endFreq = null, type = 'sine', dur = 0.15, gain = 0.2, attack = 0.005, pan = 0, delay = 0, curve = 2 }) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    this._connectOut(g, pan);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  /** Filtered noise burst. */
  _noise({ dur = 0.15, gain = 0.2, filter = 'lowpass', freq = 1800, endFreq = null, q = 0.8, pan = 0, delay = 0, attack = 0.003 }) {
    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const flt = ctx.createBiquadFilter();
    flt.type = filter;
    flt.frequency.setValueAtTime(freq, t0);
    if (endFreq) flt.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t0 + dur);
    flt.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(flt); flt.connect(g);
    this._connectOut(g, pan);
    src.start(t0, Math.random() * 0.3);
    src.stop(t0 + dur + 0.04);
  }

  _gun(kind, vol, pan) {
    const v = Math.max(0, vol) * 1.35;
    if (kind === 'pistol') {
      this._noise({ dur: 0.13, gain: 0.34 * v, filter: 'bandpass', freq: 1900, endFreq: 700, q: 0.7, pan });
      this._tone({ freq: 155, endFreq: 62, type: 'triangle', dur: 0.12, gain: 0.35 * v, pan });
    } else if (kind === 'smg') {
      this._noise({ dur: 0.085, gain: 0.27 * v, filter: 'bandpass', freq: 2400, endFreq: 1000, q: 0.8, pan });
      this._tone({ freq: 125, endFreq: 60, type: 'triangle', dur: 0.085, gain: 0.28 * v, pan });
    } else if (kind === 'rifle') {
      this._noise({ dur: 0.2, gain: 0.44 * v, filter: 'lowpass', freq: 2400, endFreq: 420, q: 0.9, pan });
      this._noise({ dur: 0.06, gain: 0.22 * v, filter: 'highpass', freq: 1800, q: 0.7, pan });
      this._tone({ freq: 112, endFreq: 42, type: 'sine', dur: 0.19, gain: 0.5 * v, pan });
    } else if (kind === 'rifle2') {
      this._noise({ dur: 0.15, gain: 0.4 * v, filter: 'bandpass', freq: 1700, endFreq: 500, q: 0.7, pan });
      this._noise({ dur: 0.045, gain: 0.2 * v, filter: 'highpass', freq: 2200, q: 0.6, pan });
      this._tone({ freq: 138, endFreq: 55, type: 'triangle', dur: 0.14, gain: 0.42 * v, pan });
    } else if (kind === 'shotgun') {
      this._noise({ dur: 0.36, gain: 0.62 * v, filter: 'lowpass', freq: 1900, endFreq: 150, q: 0.6, pan });
      this._noise({ dur: 0.08, gain: 0.35 * v, filter: 'highpass', freq: 900, q: 0.5, pan });
      this._tone({ freq: 86, endFreq: 32, type: 'sine', dur: 0.34, gain: 0.7 * v, pan });
      // Mechanical pump click.
      this._noise({ dur: 0.035, gain: 0.12 * v, filter: 'bandpass', freq: 1400, q: 2, pan, delay: 0.36 });
    } else if (kind === 'sniper') {
      this._noise({ dur: 0.48, gain: 0.62 * v, filter: 'lowpass', freq: 3600, endFreq: 180, q: 0.8, pan });
      this._noise({ dur: 0.07, gain: 0.44 * v, filter: 'highpass', freq: 1400, q: 0.5, pan });
      this._tone({ freq: 96, endFreq: 28, type: 'sine', dur: 0.46, gain: 0.7 * v, pan });
      // Rolling echo.
      this._noise({ dur: 0.34, gain: 0.14 * v, filter: 'lowpass', freq: 700, endFreq: 180, q: 0.5, pan, delay: 0.11 });
    } else if (kind === 'dmr') {
      this._noise({ dur: 0.26, gain: 0.5 * v, filter: 'lowpass', freq: 3000, endFreq: 320, q: 0.8, pan });
      this._noise({ dur: 0.05, gain: 0.3 * v, filter: 'highpass', freq: 1600, q: 0.6, pan });
      this._tone({ freq: 110, endFreq: 40, type: 'sine', dur: 0.24, gain: 0.55 * v, pan });
      this._noise({ dur: 0.18, gain: 0.1 * v, filter: 'lowpass', freq: 800, endFreq: 260, q: 0.5, pan, delay: 0.08 });
    } else if (kind === 'lmg') {
      this._noise({ dur: 0.16, gain: 0.4 * v, filter: 'lowpass', freq: 1700, endFreq: 360, q: 0.9, pan });
      this._noise({ dur: 0.05, gain: 0.2 * v, filter: 'highpass', freq: 1300, q: 0.6, pan });
      this._tone({ freq: 84, endFreq: 36, type: 'sine', dur: 0.15, gain: 0.55 * v, pan });
    } else if (kind === 'revolver') {
      this._noise({ dur: 0.24, gain: 0.5 * v, filter: 'bandpass', freq: 1300, endFreq: 420, q: 0.7, pan });
      this._noise({ dur: 0.06, gain: 0.26 * v, filter: 'highpass', freq: 1700, q: 0.7, pan });
      this._tone({ freq: 104, endFreq: 38, type: 'triangle', dur: 0.22, gain: 0.6 * v, pan });
    }
  }

  play(name, opts = {}) {
    if (!this.ctx) return;
    try {
      const vol = opts.volume == null ? 1 : Math.max(0, opts.volume);
      const pan = opts.pan || 0;
      if (name === 'pistol' || name === 'smg' || name === 'rifle' || name === 'rifle2' || name === 'shotgun' || name === 'sniper' || name === 'dmr' || name === 'lmg' || name === 'revolver') {
        if (!this._canPlay(name, 18)) return;
        this._gun(name, vol, pan);
        return;
      }
      if (!this._canPlay(name, 0)) return;
      switch (name) {
        case 'hitmarker':
          this._tone({ freq: 1450, endFreq: 1100, type: 'square', dur: 0.05, gain: 0.07 * vol });
          this._noise({ dur: 0.025, gain: 0.08 * vol, filter: 'bandpass', freq: 3200, q: 1.5 });
          break;
        case 'killConfirm':
          this._tone({ freq: 980, endFreq: 1480, type: 'triangle', dur: 0.16, gain: 0.15 * vol });
          this._tone({ freq: 1480, type: 'sine', dur: 0.2, gain: 0.09 * vol, delay: 0.085 });
          break;
        case 'impact':
          this._noise({ dur: 0.06, gain: 0.16 * vol, filter: 'bandpass', freq: 700, q: 1.2, pan });
          break;
        case 'wallHit':
          this._noise({ dur: 0.045, gain: 0.1 * vol, filter: 'bandpass', freq: 2100, q: 2, pan });
          break;
        case 'hurtImpact':
          this._noise({ dur: 0.18, gain: 0.3 * vol, filter: 'lowpass', freq: 600, q: 0.7, pan });
          this._tone({ freq: 95, endFreq: 48, type: 'sine', dur: 0.22, gain: 0.28 * vol });
          break;
        case 'dry':
          this._noise({ dur: 0.035, gain: 0.1 * vol, filter: 'bandpass', freq: 2300, q: 3 });
          break;
        case 'switch':
          this._noise({ dur: 0.06, gain: 0.09 * vol, filter: 'bandpass', freq: 1700, q: 2 });
          this._tone({ freq: 260, endFreq: 170, type: 'triangle', dur: 0.07, gain: 0.06 * vol });
          break;
        case 'reloadStart':
          this._noise({ dur: 0.045, gain: 0.13 * vol, filter: 'bandpass', freq: 1100, q: 2.5 });
          this._tone({ freq: 210, type: 'square', dur: 0.035, gain: 0.04 * vol });
          this._noise({ dur: 0.05, gain: 0.1 * vol, filter: 'bandpass', freq: 800, q: 2, delay: 0.16 });
          break;
        case 'reloadDone':
          this._noise({ dur: 0.04, gain: 0.15 * vol, filter: 'bandpass', freq: 1500, q: 2.5 });
          this._tone({ freq: 320, endFreq: 470, type: 'triangle', dur: 0.06, gain: 0.09 * vol, delay: 0.015 });
          break;
        case 'pickup':
          this._tone({ freq: 560, endFreq: 940, type: 'sine', dur: 0.11, gain: 0.11 * vol });
          this._tone({ freq: 930, endFreq: 1240, type: 'sine', dur: 0.1, gain: 0.06 * vol, delay: 0.06 });
          break;
        case 'pickupAmmo':
          this._noise({ dur: 0.035, gain: 0.12 * vol, filter: 'bandpass', freq: 1800, q: 3 });
          this._noise({ dur: 0.035, gain: 0.1 * vol, filter: 'bandpass', freq: 1300, q: 3, delay: 0.055 });
          break;
        case 'healStart':
          this._tone({ freq: 380, endFreq: 520, type: 'sine', dur: 0.22, gain: 0.07 * vol });
          break;
        case 'healDone':
          this._tone({ freq: 660, type: 'sine', dur: 0.16, gain: 0.1 * vol });
          this._tone({ freq: 880, type: 'sine', dur: 0.22, gain: 0.09 * vol, delay: 0.1 });
          break;
        case 'zoneAlarm':
          this._tone({ freq: 330, type: 'square', dur: 0.16, gain: 0.07 * vol });
          this._tone({ freq: 330, type: 'square', dur: 0.16, gain: 0.07 * vol, delay: 0.24 });
          break;
        case 'airdrop':
          this._tone({ freq: 440, type: 'square', dur: 0.14, gain: 0.06 * vol });
          this._tone({ freq: 554, type: 'square', dur: 0.14, gain: 0.06 * vol, delay: 0.18 });
          this._tone({ freq: 660, type: 'square', dur: 0.2, gain: 0.07 * vol, delay: 0.36 });
          break;
        case 'airdropOpen':
          [523, 659, 784, 1046].forEach((f, i) => this._tone({ freq: f, type: 'triangle', dur: 0.22, gain: 0.11 * vol, delay: i * 0.075 }));
          this._noise({ dur: 0.3, gain: 0.1 * vol, filter: 'bandpass', freq: 2600, q: 0.8 });
          break;
        case 'thud':
          this._noise({ dur: 0.25, gain: 0.3 * vol, filter: 'lowpass', freq: 280, q: 0.6 });
          this._tone({ freq: 70, endFreq: 36, type: 'sine', dur: 0.3, gain: 0.3 * vol });
          break;
        case 'land':
          this._noise({ dur: 0.22, gain: 0.24 * vol, filter: 'lowpass', freq: 420, q: 0.6 });
          this._tone({ freq: 80, endFreq: 42, type: 'sine', dur: 0.22, gain: 0.24 * vol });
          break;
        case 'victory':
          [392, 523, 659, 784, 1046].forEach((f, i) => {
            this._tone({ freq: f, type: 'triangle', dur: 0.5, gain: 0.13 * vol, delay: i * 0.12 });
            this._tone({ freq: f / 2, type: 'sine', dur: 0.55, gain: 0.07 * vol, delay: i * 0.12 });
          });
          break;
        case 'defeat':
          [330, 294, 247, 175].forEach((f, i) => this._tone({ freq: f, type: 'triangle', dur: 0.46, gain: 0.11 * vol, delay: i * 0.16 }));
          break;
        case 'click':
          this._tone({ freq: 700, endFreq: 520, type: 'sine', dur: 0.05, gain: 0.08 * vol });
          break;
        case 'deny':
          this._tone({ freq: 150, type: 'square', dur: 0.1, gain: 0.06 * vol });
          break;
        default:
          break;
      }
    } catch (err) {
      // Audio must never break gameplay.
    }
  }

  startAmbient() {
    if (!this.ctx || this.ambient || !this.noiseBuffer) return;
    try {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 320; lp.Q.value = 0.4;
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      gain.gain.setTargetAtTime(0.05, ctx.currentTime, 1.4);
      src.connect(lp); lp.connect(gain); gain.connect(this.master);
      src.start();
      // Low desert drone.
      const osc = ctx.createOscillator();
      osc.type = 'sine'; osc.frequency.value = 54;
      const og = ctx.createGain();
      og.gain.value = 0.0001;
      og.gain.setTargetAtTime(0.018, ctx.currentTime, 2.5);
      osc.connect(og); og.connect(this.master);
      osc.start();
      this.ambient = { src, gain, osc, og };
    } catch (err) { /* ignore */ }
  }

  stopAmbient() {
    if (!this.ambient || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      this.ambient.gain.gain.setTargetAtTime(0.0001, now, 0.25);
      this.ambient.og.gain.setTargetAtTime(0.0001, now, 0.25);
      const a = this.ambient;
      setTimeout(() => { try { a.src.stop(); a.osc.stop(); } catch (e) { /* ignore */ } }, 900);
    } catch (err) { /* ignore */ }
    this.ambient = null;
  }
}
