// Весь звук синтезируется в WebAudio. Ни одного файла.

export class Audio3D {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.breathPhase = 0;
    this.heartPhase = 0;
    this.stepPhase = 0;
    this.growlTimer = 4;
  }

  init() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0.85;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.knee.value = 18;
    this.comp.ratio.value = 5;
    this.comp.attack.value = 0.003;
    this.comp.release.value = 0.25;
    this.master.connect(this.comp).connect(ctx.destination);

    // большой бетонный зал
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.makeImpulse(2.2, 3.0);
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.5;
    this.reverb.connect(this.wet).connect(this.master);

    this.noiseBuf = this.makeNoise(2.0);

    this.dry = ctx.createGain();
    this.dry.gain.value = 1;
    this.dry.connect(this.master);

    // фон: гул вентиляции
    const rumble = ctx.createBufferSource();
    rumble.buffer = this.noiseBuf;
    rumble.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 130;
    const rg = ctx.createGain();
    rg.gain.value = 0.16;
    rumble.connect(lp).connect(rg).connect(this.master);
    rumble.start();

    const hum = ctx.createOscillator();
    hum.type = 'sine';
    hum.frequency.value = 50;
    const hg = ctx.createGain();
    hg.gain.value = 0.02;
    hum.connect(hg).connect(this.master);
    hum.start();

    // мерцающая лампа
    this.buzzGain = ctx.createGain();
    this.buzzGain.gain.value = 0.0;
    this.buzzGain.connect(this.master);
    const buzz = ctx.createOscillator();
    buzz.type = 'sawtooth';
    buzz.frequency.value = 118;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900;
    bp.Q.value = 1.4;
    buzz.connect(bp).connect(this.buzzGain);
    buzz.start();

    // тревожный дрон по близости врага
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0;
    this.droneGain.connect(this.master);
    const d1 = ctx.createOscillator();
    d1.type = 'sine'; d1.frequency.value = 43;
    const d2 = ctx.createOscillator();
    d2.type = 'sine'; d2.frequency.value = 64.5;
    const dlp = ctx.createBiquadFilter();
    dlp.type = 'lowpass'; dlp.frequency.value = 240;
    d1.connect(dlp); d2.connect(dlp);
    dlp.connect(this.droneGain);
    d1.start(); d2.start();

    this.ready = true;
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  makeNoise(seconds) {
    const ctx = this.ctx;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  makeImpulse(seconds, decay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, decay);
        d[i] = (Math.random() * 2 - 1) * env * (0.7 + 0.3 * Math.sin(i * 0.001));
      }
    }
    return buf;
  }

  // ---------- элементарные источники ----------
  noise({ dur = 0.2, type = 'lowpass', freq = 1200, q = 0.8, gain = 0.4, attack = 0.002, when = 0, pan = 0, send = 0.2, decay = 1 }) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + when;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    src.connect(f).connect(g).connect(p).connect(this.dry);
    if (send > 0) {
      const s = ctx.createGain();
      s.gain.value = send;
      p.connect(s).connect(this.reverb);
    }
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  osc({ type = 'sine', f0 = 440, f1 = null, dur = 0.2, gain = 0.3, attack = 0.004, when = 0, pan = 0, send = 0.15, curve = 'exp' }) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== null) {
      if (curve === 'exp') o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
      else o.frequency.linearRampToValueAtTime(f1, t + dur);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    o.connect(g).connect(p).connect(this.dry);
    if (send > 0) {
      const s = ctx.createGain();
      s.gain.value = send;
      p.connect(s).connect(this.reverb);
    }
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  // ---------- события ----------
  gunshot() {
    if (!this.ready) return;
    this.noise({ dur: 0.05, type: 'highpass', freq: 2600, gain: 0.9, send: 0.5 });
    this.noise({ dur: 0.28, type: 'lowpass', freq: 1900, q: 1.1, gain: 0.85, send: 0.7, decay: 2 });
    this.noise({ dur: 0.9, type: 'lowpass', freq: 400, gain: 0.28, when: 0.04, send: 0.9 });
    this.osc({ type: 'sine', f0: 150, f1: 38, dur: 0.34, gain: 0.75, send: 0.4 });
    this.osc({ type: 'square', f0: 90, f1: 40, dur: 0.06, gain: 0.18, send: 0.1 });
    // звон в ушах
    this.osc({ type: 'sine', f0: 4200, f1: 3600, dur: 1.6, gain: 0.035, attack: 0.05, send: 0.1 });
  }

  dryClick() {
    this.noise({ dur: 0.04, type: 'bandpass', freq: 2400, q: 2, gain: 0.35, send: 0.3 });
    this.osc({ type: 'square', f0: 700, f1: 380, dur: 0.035, gain: 0.12, send: 0.2 });
  }

  cylinder() {
    for (let i = 0; i < 3; i++) {
      const w = i * 0.075;
      this.noise({ dur: 0.035, type: 'bandpass', freq: 2800 + i * 300, q: 3, gain: 0.22, when: w, send: 0.25 });
      this.osc({ type: 'square', f0: 1500 - i * 120, f1: 700, dur: 0.03, gain: 0.07, when: w, send: 0.2 });
    }
  }

  pickup() {
    this.noise({ dur: 0.05, type: 'bandpass', freq: 3200, q: 4, gain: 0.3, send: 0.35 });
    this.osc({ type: 'triangle', f0: 1900, f1: 2600, dur: 0.09, gain: 0.16, send: 0.4 });
    this.osc({ type: 'sine', f0: 520, f1: 1300, dur: 0.16, gain: 0.12, send: 0.5 });
  }

  footstep(sprint = false) {
    this.noise({ dur: 0.09, type: 'lowpass', freq: sprint ? 900 : 620, q: 0.7, gain: sprint ? 0.22 : 0.14, send: 0.25 });
    this.osc({ type: 'sine', f0: 110, f1: 55, dur: 0.08, gain: sprint ? 0.16 : 0.09, send: 0.15 });
    this.noise({ dur: 0.02, type: 'highpass', freq: 4200, gain: 0.05, send: 0.1 });
  }

  enemyStep(pan, vol) {
    this.osc({ type: 'sine', f0: 74, f1: 42, dur: 0.16, gain: 0.28 * vol, pan, send: 0.4 });
    this.noise({ dur: 0.12, type: 'lowpass', freq: 260, gain: 0.16 * vol, pan, send: 0.4 });
  }

  growl(pan, vol) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(48 + Math.random() * 12, t);
    o.frequency.linearRampToValueAtTime(38, t + 1.4);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.5 + Math.random() * 3;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 9;
    lfo.connect(lfoGain).connect(o.frequency);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.5 * vol, t + 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    o.connect(lp).connect(g).connect(p).connect(this.dry);
    const s = ctx.createGain();
    s.gain.value = 0.5;
    p.connect(s).connect(this.reverb);
    o.start(t); lfo.start(t);
    o.stop(t + 1.6); lfo.stop(t + 1.6);
    this.noise({ dur: 1.1, type: 'bandpass', freq: 520, q: 1.2, gain: 0.14 * vol, pan, send: 0.6 });
  }

  breath(intensity) {
    this.noise({ dur: 0.55, type: 'bandpass', freq: 780, q: 0.9, gain: 0.05 + intensity * 0.09, attack: 0.18, send: 0.1 });
  }

  heartbeat(vol) {
    this.osc({ type: 'sine', f0: 62, f1: 40, dur: 0.16, gain: 0.13 * vol, attack: 0.006, send: 0.05 });
    this.osc({ type: 'sine', f0: 54, f1: 34, dur: 0.13, gain: 0.09 * vol, attack: 0.005, when: 0.19, send: 0.05 });
  }

  deathStinger() {
    this.osc({ type: 'sawtooth', f0: 180, f1: 24, dur: 2.2, gain: 0.4, send: 0.7 });
    this.noise({ dur: 2.4, type: 'lowpass', freq: 900, gain: 0.32, send: 0.8 });
    this.noise({ dur: 0.9, type: 'highpass', freq: 3000, gain: 0.2, send: 0.6 });
  }

  winStinger() {
    this.osc({ type: 'sine', f0: 110, f1: 220, dur: 1.4, gain: 0.3, send: 0.6 });
    this.osc({ type: 'sine', f0: 165, f1: 330, dur: 1.6, gain: 0.2, send: 0.7 });
    this.noise({ dur: 1.8, type: 'lowpass', freq: 1400, gain: 0.15, send: 0.8 });
  }

  /**
   * @param {number} dt
   * @param {{proximity:number, exertion:number, moving:boolean, sprint:boolean, buzz:number}} s
   */
  update(dt, s) {
    if (!this.ready) return;

    this.buzzGain.gain.value += (s.buzz * 0.05 - this.buzzGain.gain.value) * Math.min(1, dt * 12);
    this.droneGain.gain.value += (Math.pow(s.proximity, 1.6) * 0.5 - this.droneGain.gain.value) * Math.min(1, dt * 3);

    // дыхание
    const cycle = 3.4 - s.exertion * 1.7;
    this.breathPhase += dt;
    if (this.breathPhase > cycle) {
      this.breathPhase = 0;
      this.breath(s.exertion);
    }

    // сердце
    const bpm = 54 + s.proximity * 78 + s.exertion * 14;
    this.heartPhase += dt;
    if (this.heartPhase > 60 / bpm) {
      this.heartPhase = 0;
      this.heartbeat(0.35 + s.proximity * 0.8);
    }

    // шаги
    if (s.moving) {
      this.stepPhase += dt;
      const interval = s.sprint ? 0.33 : 0.52;
      if (this.stepPhase > interval) {
        this.stepPhase = 0;
        this.footstep(s.sprint);
      }
    } else {
      this.stepPhase = 0.4;
    }

    // кто-то бормочет в темноте
    this.growlTimer -= dt;
    if (this.growlTimer <= 0 && s.proximity > 0.12) {
      this.growlTimer = 5 + Math.random() * 9;
      this.growl(s.growlPan || 0, 0.25 + s.proximity * 0.9);
    }
  }
}
