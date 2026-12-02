// Stormcaller audio.
//  * Thunder: real CC0 recordings (BigSoundBank, see AUDIO_CREDITS.md) layered at runtime with a synthesized
//    N-wave "tearing" crack and a sub-bass boom, a coastal echo convolver, small-speaker EQ + harmonic exciter,
//    and a compressor / limiter master chain.  Falls back to a fully synthesized thunder until samples decode.
//  * Ambience: real rain + surf loops (CC0) over synthesized wind and a distant grumble.
const BASE = new URL('../audio/', import.meta.url).href;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const MAX_VOICES = 6;

function pickExt() {
  try {
    const a = document.createElement('audio');
    if (a.canPlayType('audio/mp4; codecs="mp4a.40.2"')) return 'm4a';
    if (a.canPlayType('audio/ogg; codecs="opus"')) return 'ogg';
  } catch (_) {}
  return 'm4a';
}

export class StormAudio {
  constructor() {
    this.ctx = null; this.muted = false; this.chargeNodes = null;
    this.buf = {}; this.raw = {}; this.man = null; this.voices = []; this._recent = [];
    this.stats = { thunders: 0, sampleThunders: 0, synthThunders: 0, killed: 0 };
    this.keepRaw = false;
  }
  get ready() { return !!this.ctx && this.ctx.state === 'running'; }
  get samplesReady() { return !!this.man && this.man.thunder.filter((t) => this.buf[t.f]).length >= 3; }
  get activeVoices() { return this.voices.length; }

  // ---------------------------------------------------------------- asset loading (works before the context exists)
  preload() {
    if (this._pre) return this._pre;
    this._pre = (async () => {
      try {
        this.ext = this.ext || pickExt();
        this.man = await (await fetch(BASE + 'manifest.json')).json();
        const names = [this.man.rain.f, ...this.man.thunder.map((t) => t.f), this.man.surf.f];
        await Promise.all(names.map(async (n) => {
          try { const r = await fetch(`${BASE}${n}.${this.ext}`); if (r.ok) this.raw[n] = await r.arrayBuffer(); } catch (_) {}
        }));
      } catch (e) { this.loadError = String(e); }
    })();
    return this._pre;
  }
  async _decodeAll() {
    await this.preload();
    if (!this.man) return;
    const ctx = this.ctx;
    const order = [this.man.rain.f, ...this.man.thunder.map((t) => t.f), this.man.surf.f];
    for (const n of order) {
      const data = this.raw[n]; if (!data) continue;
      try {
        this.buf[n] = await ctx.decodeAudioData(this.keepRaw ? data.slice(0) : data);
        if (!this.keepRaw) delete this.raw[n];
      } catch (e) { this.decodeError = String(e); }
      if (n === this.man.rain.f) this._startRain();
      if (n === this.man.surf.f) this._startSurf();
      if (!this.offline) await new Promise((r) => setTimeout(r, 25));   // keep the main thread smooth
    }
    this.samplesLoaded = true;
  }

  // ---------------------------------------------------------------- context
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC({ latencyHint: 'interactive' });
      this._build();
      this._decodeAll();
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }
  // for offline rendering / tests: use a supplied (Offline)AudioContext
  initWithContext(ctx, opts = {}) {
    this.ctx = ctx; this.offline = !!opts.offline; this.keepRaw = !!opts.keepRaw;
    if (opts.ext) this.ext = opts.ext;
    this._build(opts);
    return this._decodeAll();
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
  _src(buf, loop = true) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = loop; return s; }
  _filter(type, f, Q = 0.7) { const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = Q; return b; }
  _gain(v) { const g = this.ctx.createGain(); g.gain.value = v; return g; }

  // coastal impulse response: dark diffuse tail + discrete cliff / sea-wall echoes
  _makeIR() {
    const ctx = this.ctx, sr = ctx.sampleRate, len = Math.floor(sr * 7), ir = ctx.createBuffer(2, len, sr);
    const taps = [0.21, 0.46, 0.83, 1.28, 1.86, 2.55, 3.4];
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch); let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr, a = 0.55 * Math.exp(-t / 0.9) + 0.025;              // bright early, dark late
        lp += (Math.random() * 2 - 1 - lp) * a;
        d[i] = lp * Math.exp(-t / 1.7) * (t < 0.012 ? t / 0.012 : 1) * 0.55;
      }
      taps.forEach((tt, k) => {
        const t0 = Math.floor((tt + (Math.random() - 0.5) * 0.09 + ch * 0.02) * sr), n = Math.floor(sr * (0.09 + k * 0.03));
        const amp = 1.2 * Math.pow(0.66, k) * (0.8 + 0.4 * Math.random()); let l2 = 0;
        for (let j = 0; j < n && t0 + j < len; j++) {
          l2 += (Math.random() * 2 - 1 - l2) * 0.18;
          d[t0 + j] += l2 * amp * Math.exp(-j / (n * 0.35)) * (j < 60 ? j / 60 : 1);
        }
      });
    }
    return ir;
  }
  // synthesized "tearing" crack: many N-wave shocks from along the channel, arriving at different times
  _makeCracks(n = 6) {
    const ctx = this.ctx, sr = ctx.sampleRate; this.cracks = [];
    for (let v = 0; v < n; v++) {
      const len = Math.floor(sr * 1.3), buf = ctx.createBuffer(2, len, sr);
      let peak = 0;
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch); let lp = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr, e = Math.exp(-t / 0.03) * 0.8 + Math.exp(-t / 0.2) * 0.14;
          const w = Math.random() * 2 - 1; lp += (w - lp) * 0.5;
          d[i] = (w - lp * 0.4) * e * (0.3 + 0.7 * Math.random() * Math.random());
        }
        const T = 0.45 + Math.random() * 0.55, N = 36 + Math.floor(Math.random() * 34);
        for (let k = 0; k < N; k++) {
          const t = 0.0012 + (k === 0 ? 0 : T * Math.pow(Math.random(), 1.8)) + ch * Math.random() * 0.0009;
          const A = k === 0 ? 1.4 : (0.25 + 0.75 * Math.random()) * Math.pow(Math.max(0, 1 - t / (T + 0.003)), 1.1);
          const w = Math.floor(sr * (0.0006 + Math.random() * 0.0024)), s0 = Math.floor(t * sr);
          for (let j = 0; j < w && s0 + j < len; j++) d[s0 + j] += A * (1 - 2 * (j / w));
        }
        for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]));
      }
      for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] /= peak * 1.05; }
      this.cracks.push(buf);
    }
  }
  _softClipCurve(drive = 1) {
    const N = 2048, c = new Float32Array(N);
    for (let i = 0; i < N; i++) { const x = (i / (N - 1)) * 2 - 1; c[i] = Math.tanh(x * drive) / Math.tanh(drive); }
    return c;
  }

  _build(opts = {}) {
    const ctx = this.ctx;
    this.white = this._noise(4, 'white');
    this.pink = this._noise(6, 'pink');
    this.brown = this._noise(10, 'brown');
    // ---- master chain: glue compressor -> brickwall-ish limiter -> soft clip (never clips on phone speakers)
    this.master = this._gain(this.muted ? 0 : 1);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -13; comp.knee.value = 10; comp.ratio.value = 2.4; comp.attack.value = 0.022; comp.release.value = 0.32;
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -3; lim.knee.value = 2; lim.ratio.value = 20; lim.attack.value = 0.0012; lim.release.value = 0.09;
    const clip = ctx.createWaveShaper(); clip.curve = this._softClipCurve(1.1); clip.oversample = '2x';
    this.out = this._gain(0.93);
    this.master.connect(comp).connect(lim).connect(clip).connect(this.out).connect(ctx.destination);
    this.comp = comp; this.lim = lim;
    this.dry = this._gain(1); this.dry.connect(this.master);

    // ---- thunder bus: EQ tuned for small speakers + harmonic exciter (phones can't make 40 Hz, so synthesize 80-250 Hz overtones of it)
    this.tBus = this._gain(1);
    const hp = this._filter('highpass', 26, 0.7);
    const sh = this._filter('lowshelf', 80, 0.7); sh.gain.value = 3;
    const pk1 = this._filter('peaking', 135, 0.9); pk1.gain.value = 4.5;
    const pk2 = this._filter('peaking', 420, 0.8); pk2.gain.value = -2.5;
    const pk3 = this._filter('peaking', 2800, 0.9); pk3.gain.value = 2;
    const hs = this._filter('highshelf', 6500, 0.7); hs.gain.value = -5;
    this.tBus.connect(hp).connect(sh).connect(pk1).connect(pk2).connect(pk3).connect(hs).connect(this.master);
    const exL = this._filter('lowpass', 150, 0.7), exS = ctx.createWaveShaper(); exS.curve = this._softClipCurve(5);
    const exH = this._filter('highpass', 95, 0.7), exL2 = this._filter('lowpass', 460, 0.7), exG = this._gain(0.55);
    this.tBus.connect(exL).connect(exS).connect(exH).connect(exL2).connect(exG).connect(this.master);
    // coastal echo
    this.verb = ctx.createConvolver(); this.verb.buffer = this._makeIR();
    this.verbIn = this._gain(1);
    const vhp = this._filter('highpass', 40, 0.7), vlp = this._filter('lowpass', 2600, 0.7);
    this.verbIn.connect(this.verb).connect(vhp).connect(vlp).connect(this._gain(0.8)).connect(this.master);
    this._makeCracks(6);

    if (opts.bed === false) { this._nextWave = Infinity; return; }
    // ---- ambience: synthesized bed (instant, also the fallback) + real rain / surf loops that fade in when decoded
    const amb = this._gain(0); amb.connect(this.master); this.amb = amb;
    amb.gain.setValueAtTime(0, ctx.currentTime); amb.gain.linearRampToValueAtTime(1, ctx.currentTime + 2.5);
    const sb = this._gain(1); sb.connect(amb); this.synthBed = sb;
    const rain = this._src(this.pink); rain.connect(this._filter('highpass', 500)).connect(this._filter('lowpass', 8000)).connect(this._gain(0.20)).connect(sb); rain.start();
    const hiss = this._src(this.white); hiss.connect(this._filter('bandpass', 5200, 0.6)).connect(this._gain(0.035)).connect(sb); hiss.start();
    const pat = this._src(this.white); pat.connect(this._filter('bandpass', 2400, 1.4)).connect(this._gain(0.03)).connect(sb); pat.start();
    const surf = this._src(this.brown); this.surfG = this._gain(0.08); surf.connect(this._filter('lowpass', 420)).connect(this.surfG).connect(sb); surf.start();
    const wash = this._src(this.white); this.washG = this._gain(0.0); wash.connect(this._filter('bandpass', 1100, 0.45)).connect(this.washG).connect(sb); wash.start();
    // wind + distant grumble stay synthesized (they sit under the real recordings)
    const wind = this._src(this.pink); const wf = this._filter('bandpass', 380, 2.2); this.windG = this._gain(0.06);
    wind.connect(wf).connect(this.windG).connect(amb); wind.start();
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.06; const lfoG = this._gain(170); lfo.connect(lfoG).connect(wf.frequency); lfo.start();
    const grum = this._src(this.brown); grum.connect(this._filter('lowpass', 90)).connect(this._gain(0.07)).connect(amb); grum.start();
    this.realBed = this._gain(0); this.realBed.connect(amb);
    this._nextWave = ctx.currentTime + 1;
  }
  _fadeInReal() {
    if (this._realFaded || !this.realBed) return; this._realFaded = true;
    const t = this.ctx.currentTime;
    this.realBed.gain.setTargetAtTime(1, t, 1.2);
    this.synthBed.gain.setTargetAtTime(0.0, t, 1.4);
  }
  _startRain() {
    const b = this.buf[this.man.rain.f]; if (!b || !this.realBed || this._rainOn) return; this._rainOn = true;
    const s = this._src(b); const hp = this._filter('highpass', 140, 0.7);
    s.connect(hp).connect(this._gain(0.5)).connect(this.realBed); s.start(); this._fadeInReal();
  }
  _startSurf() {
    const b = this.buf[this.man.surf.f]; if (!b || !this.realBed || this._surfOn) return; this._surfOn = true;
    this.rsurfG = this._gain(0.4);
    const s = this._src(b); s.connect(this._filter('highpass', 60, 0.7)).connect(this.rsurfG).connect(this.realBed); s.start(Math.max(0, this.ctx.currentTime), 5);
    this._fadeInReal();
  }
  // called every frame: schedules slow swells
  tick() {
    if (!this.ctx || !this.surfG) return;
    const now = this.ctx.currentTime;
    if (now > this._nextWave) {
      const t = now + 0.05, up = 1.8 + Math.random() * 1.6, peak = 0.16 + Math.random() * 0.14;
      this.surfG.gain.cancelScheduledValues(t); this.surfG.gain.setTargetAtTime(peak, t, up / 3); this.surfG.gain.setTargetAtTime(0.06, t + up, 1.4);
      this.washG.gain.cancelScheduledValues(t); this.washG.gain.setTargetAtTime(0.0, t, 0.3);
      this.washG.gain.setTargetAtTime(peak * 0.35, t + up * 0.8, 0.25); this.washG.gain.setTargetAtTime(0, t + up * 0.8 + 0.9, 1.0);
      this.windG.gain.setTargetAtTime(0.04 + Math.random() * 0.06, t, 2.5);
      if (this.rsurfG) { this.rsurfG.gain.cancelScheduledValues(t); this.rsurfG.gain.setTargetAtTime(0.3 + Math.random() * 0.28, t, 2.2); }
      this._nextWave = now + 5.5 + Math.random() * 4.5;
    }
  }

  // ---------------------------------------------------------------- thunder
  _pick(list) {
    const pool = list.filter((t) => !this._recent.includes(t.f));
    const t = (pool.length ? pool : list)[Math.floor(Math.random() * (pool.length ? pool.length : list.length))];
    this._recent.push(t.f); if (this._recent.length > 4) this._recent.shift();
    return t;
  }
  _prune(now) { this.voices = this.voices.filter((v) => v.end > now && !v.dead); return this.voices; }
  // one sample layer: source -> (hp, lp) -> envelope -> optional irregular-roll modulation -> out
  _layer(v, out, t, o) {
    const ctx = this.ctx, R = Math.random, b = this.buf[o.t.f];
    const s = ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = o.rate;
    const lp = this._filter('lowpass', o.lp, 0.6);
    const g = this._gain(0), irr = this._gain(1), pn = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const tail = Math.min(o.tail, (b.duration - o.off) / o.rate - 0.1);
    s.connect(lp).connect(g).connect(irr);
    if (pn) { pn.pan.value = clamp(o.pan, -1, 1); irr.connect(pn); pn.connect(out); } else irr.connect(out);
    const pu = o.punch || 0;      // the first half-second hits harder than the roll that follows (a real clap's dynamics)
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(o.gain * (1 + pu), t + o.attack);
    if (pu) g.gain.linearRampToValueAtTime(o.gain, t + o.attack + 0.55);
    g.gain.setValueAtTime(o.gain, t + Math.max(o.attack + 0.55, tail * 0.18));
    g.gain.linearRampToValueAtTime(o.gain * 0.38, t + tail * 0.62); g.gain.linearRampToValueAtTime(0, t + tail);
    if (o.irregular) {      // slow random swells make the rolls feel like they come from different parts of the channel
      const n = 28, c = new Float32Array(n); let x = 0.8;
      for (let i = 0; i < n; i++) { x = clamp(x + (R() - 0.5) * 0.55, 0.45, 1); c[i] = x; }
      irr.gain.setValueCurveAtTime(c, t, Math.max(0.5, tail));
    }
    if (o.lpEnd) { lp.frequency.setValueAtTime(o.lp, t); lp.frequency.exponentialRampToValueAtTime(o.lpEnd, t + tail); }
    s.start(t, o.off); s.stop(t + tail + 0.05);
    this._track(v, s, [lp, g, irr, pn]);
    v.end = Math.max(v.end, t + tail + 0.1);
  }
  _track(v, src, nodes) {
    v.n = (v.n || 0) + 1; v.nodes.push(...nodes.filter(Boolean));
    src.onended = () => { if (--v.n === 0) this._release(v); };
  }
  _release(v) {
    v.dead = true;
    try { v.bus.disconnect(); v.send && v.send.disconnect(); } catch (_) {}
    for (const n of v.nodes) { try { n.disconnect(); } catch (_) {} }
  }
  _sub(v, out, t, { amp, f0, f1, dur, pan = 0 }) {
    const ctx = this.ctx;
    const mk = (type, a, ff0, ff1, d) => {
      const o = ctx.createOscillator(); o.type = type; const g = this._gain(0);
      o.frequency.setValueAtTime(ff0, t); o.frequency.exponentialRampToValueAtTime(ff1, t + d * 0.85);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a, t + 0.014); g.gain.exponentialRampToValueAtTime(0.0008, t + d);
      o.connect(g).connect(out); o.start(t); o.stop(t + d + 0.05); this._track(v, o, [g]); v.end = Math.max(v.end, t + d + 0.1);
    };
    mk('sine', amp, f0, f1, dur);
    mk('triangle', amp * 0.32, f0 * 2.02, f1 * 2.02, dur * 0.7);       // overtone that small speakers can actually reproduce
    const n = this._src(this.brown), lp = this._filter('lowpass', 95, 0.8), g = this._gain(0);
    n.connect(lp).connect(g).connect(out);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp * 0.85, t + 0.04); g.gain.exponentialRampToValueAtTime(0.0008, t + dur * 1.35);
    n.start(t, Math.random() * 6); n.stop(t + dur * 1.35 + 0.05); this._track(v, n, [lp, g]); v.end = Math.max(v.end, t + dur * 1.4);
  }
  _crack(v, out, t, { amp, rate, near, pan }) {
    const ctx = this.ctx, b = this.cracks[Math.floor(Math.random() * this.cracks.length)];
    const s = ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
    const hp = this._filter('highpass', 520 + Math.random() * 300, 0.7);
    const pk = this._filter('peaking', 2200 + Math.random() * 1600, 1); pk.gain.value = 5;
    const lp = this._filter('lowpass', 2500 + near * 9000, 0.7);
    const g = this._gain(amp), pn = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    s.connect(hp).connect(pk).connect(lp).connect(g);
    if (pn) { pn.pan.value = clamp(pan, -1, 1); g.connect(pn); pn.connect(out); } else g.connect(out);
    s.start(t); s.stop(t + b.duration / rate + 0.05); this._track(v, s, [hp, pk, lp, g, pn]); v.end = Math.max(v.end, t + b.duration / rate + 0.1);
  }

  // dist: 0 near .. 1 far, pan -1..1, power 1 normal / 2 charged megabolt, extraDelay: flash-to-thunder lead, at: absolute ctx time (offline)
  thunder(dist, pan = 0, power = 1, extraDelay = 0, at = null) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, R = Math.random, now = at == null ? ctx.currentTime : at;
    dist = clamp(dist, 0, 1);
    this.stats.thunders++;
    if (!this.samplesReady) { this.stats.synthThunders++; return this._thunderSynth(dist, pan, power, extraDelay); }
    this.stats.sampleThunders++;
    const near = 1 - dist, mega = power >= 1.5;
    const t0 = now + extraDelay + 0.03 + dist * dist * 1.6 + R() * 0.1;
    const th = this.man.thunder, claps = th.filter((t) => t.kind === 'clap' && this.buf[t.f]), longs = th.filter((t) => t.dur >= 17 && this.buf[t.f]);
    const all = th.filter((t) => this.buf[t.f]);

    // ---- voice management: cap polyphony, duck older rumbles so rapid taps stay punchy and clean
    const act = this._prune(now);
    const crowd = act.length;
    for (const o of act) { o.duck *= crowd > 2 ? 0.58 : 0.76; o.bus.gain.setTargetAtTime(o.duck, now, 0.07); }
    while (act.length >= MAX_VOICES) {
      const o = act.shift(); o.dead = true; this.stats.killed++;
      o.bus.gain.cancelScheduledValues(now); o.bus.gain.setTargetAtTime(0, now, 0.09);
      setTimeout(() => this._release(o), 700);      // sources end on their own; the bus is already silent
      if (this.offline) this._release(o);
    }
    const v = { bus: this._gain(1), nodes: [], n: 0, end: t0 + 1, duck: 1, power, dead: false };
    const send = this._gain((0.28 + dist * 0.5) * (mega ? 1.25 : 1) * (crowd > 2 ? 0.7 : 1)); v.send = send;
    send.connect(this.verbIn);
    const vp = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const P = clamp(pan, -1, 1) * 0.8;
    if (vp) { vp.pan.value = P; v.bus.connect(vp); vp.connect(this.tBus); vp.connect(send); v.nodes.push(vp); }
    else { v.bus.connect(this.tBus); v.bus.connect(send); }
    this.voices.push(v);

    // ---- loudness falls off with distance
    const lvl = (0.14 + 0.86 * Math.pow(near, 1.25)) * (0.82 + 0.18 * Math.min(power, 2));
    const out = v.bus;
    const sp = () => (R() * 2 - 1) * 0.5;
    const busy = crowd >= 3;                    // many overlapping strikes: fewer layers per voice

    if (mega) {
      // ---- the big one: slow, huge, several long rolls stacked at different depths
      const main = this._pick(longs.length ? longs : all);
      const rm = 0.8 + R() * 0.08;
      this._layer(v, out, t0, { t: main, off: Math.max(0, main.hitT - 0.05), rate: rm, gain: 0.72 * lvl, punch: 0.75, lp: 6000, tail: 11 + R() * 2.5, attack: 0.012, pan: sp() });
      const b2 = this._pick(longs.length ? longs : all);
      this._layer(v, out, t0 + 0.07, { t: b2, off: Math.max(0, b2.hitT - 0.05), rate: 0.66 + R() * 0.08, gain: 0.4 * lvl, lp: 420, lpEnd: 160, tail: 12 + R() * 2, attack: 0.03, pan: sp(), irregular: true });
      const b3 = this._pick(all);
      this._layer(v, out, t0 + 0.9 + R() * 0.8, { t: b3, off: R() * 1.5, rate: 0.74 + R() * 0.1, gain: 0.3 * lvl, lp: 380, lpEnd: 140, tail: 9 + R() * 2, attack: 0.25, pan: sp(), irregular: true });
      const b4 = this._pick(all);
      this._layer(v, out, t0 + 2.4 + R() * 1.4, { t: b4, off: R() * 2.5, rate: 0.7 + R() * 0.1, gain: 0.22 * lvl, lp: 320, lpEnd: 120, tail: 8 + R() * 2, attack: 0.5, pan: sp(), irregular: true });
      this._crack(v, out, t0 + 0.05 / rm - 0.004, { amp: 1.0 * lvl, rate: 0.8 + R() * 0.12, near, pan: sp() });
      this._crack(v, out, t0 + 0.05 / rm + 0.06 + R() * 0.06, { amp: 0.7 * lvl, rate: 0.7 + R() * 0.1, near, pan: sp() });
      this._sub(v, out, t0 + 0.04 / rm, { amp: 1.35 * lvl, f0: 58, f1: 25, dur: 2.6 });
      this._sub(v, out, t0 + 0.9, { amp: 0.6 * lvl, f0: 44, f1: 24, dur: 2.2 });
    } else if (near > 0.5) {
      // ---- close strike: crack + boom + a loud clap with rolls behind it
      const main = this._pick(claps.length ? claps : all);
      const rm = 0.84 + R() * 0.16;
      const onset = 0.05 / rm;
      this._layer(v, out, t0, { t: main, off: Math.max(0, main.hitT - 0.05), rate: rm, gain: 0.64 * lvl, punch: 0.75, lp: 7000, tail: 5.5 + R() * 3.5 + (1 - dist) * 1, attack: 0.01, pan: sp() });
      this._crack(v, out, t0 + onset - 0.004, { amp: (0.55 + 0.5 * near) * lvl, rate: 0.88 + R() * 0.24, near, pan: sp() * 0.5 });
      this._sub(v, out, t0 + onset * 0.8, { amp: (0.85 + 0.4 * near) * lvl, f0: 52 + R() * 12, f1: 30 + R() * 6, dur: 1.5 + R() * 0.6 });
      if (!busy) {
        const b2 = this._pick(all);
        this._layer(v, out, t0 + 0.3 + R() * 0.6, { t: b2, off: Math.max(0, b2.hitT) + R() * 1.2, rate: 0.72 + R() * 0.18, gain: 0.3 * lvl, lp: 360, lpEnd: 150, tail: 5.5 + R() * 3, attack: 0.18, pan: sp(), irregular: true });
        if (R() < 0.6) {
          const b3 = this._pick(all);
          this._layer(v, out, t0 + 1.4 + R() * 2.2, { t: b3, off: R() * 3, rate: 0.78 + R() * 0.15, gain: 0.2 * lvl, lp: 320, lpEnd: 130, tail: 5 + R() * 3, attack: 0.4, pan: sp(), irregular: true });
        }
      }
    } else if (near > 0.22) {
      // ---- middle distance: muffled clap, a softer snap, rolling growl
      const main = this._pick(claps.length ? claps : all);
      const rm = 0.88 + R() * 0.16;
      this._layer(v, out, t0, { t: main, off: Math.max(0, main.hitT - 0.12), rate: rm, gain: 0.68 * lvl, punch: 0.4, lp: 700 + near * 2500, lpEnd: 220, tail: 5 + R() * 3.5, attack: 0.06, pan: sp() });
      if (near > 0.32) this._crack(v, out, t0 + 0.05 / rm, { amp: 0.4 * lvl * (near - 0.2) * 3, rate: 0.8 + R() * 0.15, near: near * 0.45, pan: sp() * 0.5 });
      this._sub(v, out, t0 + 0.05, { amp: 0.5 * lvl, f0: 46, f1: 29, dur: 1.4 });
      if (!busy && R() < 0.7) { const b2 = this._pick(all); this._layer(v, out, t0 + 0.5 + R() * 1.2, { t: b2, off: R() * 2.5, rate: 0.75 + R() * 0.2, gain: 0.22 * lvl, lp: 300, lpEnd: 140, tail: 5 + R() * 3, attack: 0.35, pan: sp(), irregular: true }); }
    } else {
      // ---- far: soft, late, low-passed growl; no crack
      const main = this._pick(all);
      const lpf = 240 + near * 1500;
      this._layer(v, out, t0, { t: main, off: Math.max(0, main.hitT - 0.35 + R() * 0.25), rate: 0.9 + R() * 0.2, gain: 0.85 * lvl, lp: lpf, lpEnd: 130, tail: 6.5 + R() * 4 + dist * 1.5, attack: 0.35 + dist * 0.6, pan: sp(), irregular: true });
      this._sub(v, out, t0 + 0.2, { amp: 0.28 * lvl, f0: 40, f1: 28, dur: 1.8 });
    }
    return v;
  }

  // ---------------------------------------------------------------- fallback thunder (pure synthesis, used before samples are decoded)
  _sendGain(v) { const g = this._gain(v); g.connect(this.verbIn); setTimeout(() => g.disconnect(), 16000); return g; }
  _thunderSynth(dist, pan = 0, power = 1, extraDelay = 0) {
    const ctx = this.ctx, R = Math.random;
    const near = Math.max(0, 1 - dist);
    const delay = extraDelay + 0.03 + dist * dist * 1.6 + R() * 0.1;
    const t0 = ctx.currentTime + delay;
    const out = this._gain(1);
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (p) { p.pan.value = clamp(pan, -1, 1) * 0.8; out.connect(p); p.connect(this.tBus); p.connect(this._sendGain(0.35 + dist * 0.65)); }
    else { out.connect(this.tBus); out.connect(this._sendGain(0.5)); }
    const end = (s, t) => { s.stop(t); };
    if (near > 0.3) {
      const a = Math.min(1.25, (near - 0.2) * 1.4) * (0.75 + 0.25 * power);
      const s = this._src(this.white); const hp = this._filter('highpass', 600 + near * 900); const pk = this._filter('peaking', 2800 + R() * 1500, 1); pk.gain.value = 7;
      const g = this._gain(0); s.connect(hp).connect(pk).connect(g).connect(out);
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(a, t0 + 0.003);
      g.gain.exponentialRampToValueAtTime(a * 0.25, t0 + 0.06); g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.35 + 0.2 * power);
      s.start(t0, R() * 3); end(s, t0 + 0.8);
      const b = this._src(this.brown); const bl = this._filter('lowpass', 160 + near * 140); const bg = this._gain(0);
      b.connect(bl).connect(bg).connect(out);
      bg.gain.setValueAtTime(0, t0 + 0.01); bg.gain.linearRampToValueAtTime(a * 1.5, t0 + 0.04);
      bg.gain.exponentialRampToValueAtTime(0.0005, t0 + 1.6 + power * 0.6);
      b.start(t0, R() * 6); end(b, t0 + 2.6 + power);
      const o = ctx.createOscillator(); o.type = 'sine'; const og = this._gain(0);
      o.frequency.setValueAtTime(70, t0); o.frequency.exponentialRampToValueAtTime(32, t0 + 0.6);
      o.connect(og).connect(out); og.gain.setValueAtTime(0, t0); og.gain.linearRampToValueAtTime(a * 0.5, t0 + 0.02); og.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.9);
      o.start(t0); end(o, t0 + 1);
    }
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

  // ---------------------------------------------------------------- long-press charge hum / crackle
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
