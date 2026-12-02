// Fully synthesized storm audio: ambient rain / surf / wind, and randomized thunder.
export class StormAudio {
  constructor() { this.ctx = null; this.muted = false; this.chargeNodes = null; }
  get ready() { return !!this.ctx && this.ctx.state === 'running'; }
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC({ latencyHint: 'interactive' });
      this._build();
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }
  setMuted(m) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.08);
  }
  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); }
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); }

  _noise(sec, kind) {
    const ctx = this.ctx, sr = ctx.sampleRate, len = Math.floor(sr * sec);
    const buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (kind === 'white') d[i] = w;
        else if (kind === 'pink') {
          b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
          d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
        } else { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
      }
    }
    return buf;
  }
  _src(buf, loop = true) {
    const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = loop; return s;
  }
  _filter(type, f, Q = 0.7) { const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = Q; return b; }
  _gain(v) { const g = this.ctx.createGain(); g.gain.value = v; return g; }

  _build() {
    const ctx = this.ctx;
    this.white = this._noise(4, 'white');
    this.pink = this._noise(6, 'pink');
    this.brown = this._noise(10, 'brown');
    this.master = this._gain(this.muted ? 0 : 1);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 6; comp.attack.value = 0.004; comp.release.value = 0.35;
    this.master.connect(comp).connect(ctx.destination);
    // reverb (generated impulse) for distance and the "rolling" quality
    const irLen = Math.floor(ctx.sampleRate * 4.5), ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < irLen; i++) { const x = i / irLen; d[i] = (Math.random() * 2 - 1) * Math.pow(1 - x, 2.6) * (x < 0.01 ? x / 0.01 : 1); }
    }
    this.verb = ctx.createConvolver(); this.verb.buffer = ir;
    this.verbIn = this._gain(1);
    this.verbIn.connect(this.verb).connect(this._gain(0.55)).connect(this.master);
    this.dry = this._gain(1); this.dry.connect(this.master);

    // ---- ambience
    const amb = this._gain(0); amb.connect(this.master); this.amb = amb;
    amb.gain.setValueAtTime(0, ctx.currentTime); amb.gain.linearRampToValueAtTime(1, ctx.currentTime + 2.5);
    const rain = this._src(this.pink); rain.connect(this._filter('highpass', 500)).connect(this._filter('lowpass', 8000)).connect(this._gain(0.20)).connect(amb); rain.start();
    const hiss = this._src(this.white); hiss.connect(this._filter('bandpass', 5200, 0.6)).connect(this._gain(0.035)).connect(amb); hiss.start();
    // patter: rain on rocks, a slowly modulated band
    const pat = this._src(this.white); const patF = this._filter('bandpass', 2400, 1.4); const patG = this._gain(0.03);
    pat.connect(patF).connect(patG).connect(amb); pat.start();
    // surf: brown noise swells + foam hiss on each wave
    const surf = this._src(this.brown); this.surfG = this._gain(0.08); surf.connect(this._filter('lowpass', 420)).connect(this.surfG).connect(amb); surf.start();
    const wash = this._src(this.white); this.washG = this._gain(0.0); wash.connect(this._filter('bandpass', 1100, 0.45)).connect(this.washG).connect(amb); wash.start();
    // wind
    const wind = this._src(this.pink); const wf = this._filter('bandpass', 380, 2.2); this.windG = this._gain(0.06);
    wind.connect(wf).connect(this.windG).connect(amb); wind.start();
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.06; const lfoG = this._gain(170); lfo.connect(lfoG).connect(wf.frequency); lfo.start();
    // distant ever-present grumble
    const grum = this._src(this.brown); grum.connect(this._filter('lowpass', 90)).connect(this._gain(0.07)).connect(amb); grum.start();
    this._nextWave = ctx.currentTime + 1;
  }
  // called every frame: schedules wave crashes
  tick() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now > this._nextWave) {
      const t = now + 0.05, up = 1.8 + Math.random() * 1.6, peak = 0.16 + Math.random() * 0.14;
      this.surfG.gain.cancelScheduledValues(t); this.surfG.gain.setTargetAtTime(peak, t, up / 3); this.surfG.gain.setTargetAtTime(0.06, t + up, 1.4);
      this.washG.gain.cancelScheduledValues(t); this.washG.gain.setTargetAtTime(0.0, t, 0.3);
      this.washG.gain.setTargetAtTime(peak * 0.35, t + up * 0.8, 0.25); this.washG.gain.setTargetAtTime(0, t + up * 0.8 + 0.9, 1.0);
      this.windG.gain.setTargetAtTime(0.04 + Math.random() * 0.06, t, 2.5);
      this._nextWave = now + 5.5 + Math.random() * 4.5;
    }
  }
  // dist: 0 near .. 1 far, pan -1..1, power 1 normal / 2 charged
  thunder(dist, pan = 0, power = 1, extraDelay = 0) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, R = Math.random;
    const near = Math.max(0, 1 - dist);
    const delay = extraDelay + 0.03 + dist * dist * 1.6 + R() * 0.1;
    const t0 = ctx.currentTime + delay;
    const out = this._gain(1);
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (p) { p.pan.value = Math.max(-1, Math.min(1, pan)) * 0.8; out.connect(p); p.connect(this.dry); p.connect(this._sendGain(0.35 + dist * 0.65)); }
    else { out.connect(this.dry); out.connect(this._sendGain(0.5)); }
    const nodes = [];
    const end = (s, t) => { s.stop(t); nodes.push(s); };
    // ---- 1) the tearing crack (close strikes)
    if (near > 0.3) {
      const a = Math.min(1.25, (near - 0.2) * 1.4) * (0.75 + 0.25 * power);
      const s = this._src(this.white); const hp = this._filter('highpass', 600 + near * 900); const pk = this._filter('peaking', 2800 + R() * 1500, 1); pk.gain.value = 7;
      const g = this._gain(0); s.connect(hp).connect(pk).connect(g).connect(out);
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(a, t0 + 0.003);
      g.gain.exponentialRampToValueAtTime(a * 0.25, t0 + 0.06); g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.35 + 0.2 * power);
      s.start(t0, R() * 3); end(s, t0 + 0.8);
      // crackle: a ragged burst of micro-snaps
      const c = this._src(this.white); const cb = this._filter('bandpass', 3200 + R() * 2000, 0.9); const cg = this._gain(0);
      c.connect(cb).connect(cg).connect(out);
      const nSnaps = Math.floor(10 + R() * 14 * power);
      let tk = t0 + 0.008;
      for (let k = 0; k < nSnaps; k++) {
        tk += 0.006 + R() * 0.035 * (1 + k / nSnaps);
        const amp = a * (0.35 + R() * 0.65) * (1 - k / nSnaps * 0.7);
        cg.gain.setValueAtTime(amp, tk); cg.gain.exponentialRampToValueAtTime(0.0005, tk + 0.008 + R() * 0.02);
      }
      c.start(t0, R() * 3); end(c, tk + 0.1);
      // the boom body
      const b = this._src(this.brown); const bl = this._filter('lowpass', 160 + near * 140); const bg = this._gain(0);
      b.connect(bl).connect(bg).connect(out);
      bg.gain.setValueAtTime(0, t0 + 0.01); bg.gain.linearRampToValueAtTime(a * 1.5, t0 + 0.04);
      bg.gain.exponentialRampToValueAtTime(0.0005, t0 + 1.6 + power * 0.6);
      b.start(t0, R() * 6); end(b, t0 + 2.6 + power);
      // sub punch
      const o = ctx.createOscillator(); o.type = 'sine'; const og = this._gain(0);
      o.frequency.setValueAtTime(70, t0); o.frequency.exponentialRampToValueAtTime(32, t0 + 0.6);
      o.connect(og).connect(out); og.gain.setValueAtTime(0, t0); og.gain.linearRampToValueAtTime(a * 0.5, t0 + 0.02); og.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.9);
      o.start(t0); end(o, t0 + 1);
    }
    // ---- 2) rolling rumble (everyone)
    const D = 3.2 + dist * 4.5 + R() * 2.5 + (power - 1) * 2.5;
    const A = (0.35 + 0.55 * near) * (0.8 + 0.2 * power) * (dist > 0.85 ? 0.6 : 1);
    const r = this._src(this.brown); const lp = this._filter('lowpass', 260 + near * 700, 0.9); const lp2 = this._filter('lowpass', 900);
    const rg = this._gain(0);
    r.connect(lp).connect(lp2).connect(rg).connect(out);
    const ts = t0 + (near > 0.3 ? 0.05 : 0.02);
    lp.frequency.setValueAtTime(260 + near * 700, ts); lp.frequency.exponentialRampToValueAtTime(70 + R() * 40, ts + D);
    rg.gain.setValueAtTime(0, ts);
    rg.gain.linearRampToValueAtTime(A * (near > 0.3 ? 0.9 : 0.45), ts + (near > 0.3 ? 0.08 : 0.4 + dist * 0.6));
    const bumps = 4 + Math.floor(R() * 6);
    let tb = ts + 0.3;
    for (let k = 0; k < bumps; k++) {
      tb += (D / bumps) * (0.5 + R() * 0.9);
      if (tb > ts + D - 0.5) break;
      const amp = A * (0.3 + R() * 0.8) * (1 - (tb - ts) / D * 0.6);
      rg.gain.linearRampToValueAtTime(amp, tb); rg.gain.linearRampToValueAtTime(amp * 0.4, tb + 0.25 + R() * 0.4);
    }
    rg.gain.linearRampToValueAtTime(A * 0.15, ts + D * 0.85);
    rg.gain.linearRampToValueAtTime(0.0001, ts + D + 0.4);
    r.start(ts, R() * 4); end(r, ts + D + 0.5);
  }
  _sendGain(v) { const g = this._gain(v); g.connect(this.verbIn); setTimeout(() => g.disconnect(), 16000); return g; }

  // long-press charge hum/crackle: level 0..1, call each frame while charging
  charge(level, pan = 0) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, now = ctx.currentTime;
    if (!this.chargeNodes) {
      const n = this._src(this.white); const f = this._filter('bandpass', 2600, 6); const g = this._gain(0);
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 55; const of = this._filter('lowpass', 300); const og = this._gain(0);
      n.connect(f).connect(g).connect(this.dry); o.connect(of).connect(og).connect(this.dry);
      n.start(); o.start();
      this.chargeNodes = { n, f, g, o, og };
    }
    const c = this.chargeNodes;
    c.g.gain.setTargetAtTime(level * 0.22 * (Math.random() < 0.35 ? 1.6 : Math.random() * 0.6), now, 0.012);
    c.f.frequency.setTargetAtTime(1800 + level * 3500, now, 0.05);
    c.o.frequency.setTargetAtTime(50 + level * 70, now, 0.08);
    c.og.gain.setTargetAtTime(level * 0.05, now, 0.05);
  }
  stopCharge() {
    if (!this.chargeNodes) return;
    const c = this.chargeNodes, now = this.ctx.currentTime;
    c.g.gain.setTargetAtTime(0, now, 0.02); c.og.gain.setTargetAtTime(0, now, 0.02);
    c.n.stop(now + 0.2); c.o.stop(now + 0.2);
    this.chargeNodes = null;
  }
}
