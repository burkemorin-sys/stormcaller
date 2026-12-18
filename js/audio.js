// Stormcaller audio.
//  * Thunder (v3, "cracking"): real close-range CC0 thunderclap recordings (c01..c03) whose crack transient is
//    trimmed to fire with the bolt, plus a DRY synthesized electric whip-crack (0-50 ms) and a jagged tearing
//    crackle (20-350 ms) that bypass the thunder EQ and the reverb.  The recorded clap keeps its own crack, gets a
//    mud cut and low-mid punch, and only its rolling tail is sent to the coastal echo.  BigSoundBank rumbles
//    (t01..t11) are the rolling tails and the far thunder.  A gentle, transient-preserving master chain.
//    Falls back to a fully synthesized thunder until samples decode.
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
  get samplesReady() { return !!this.man && ((this.man.close || []).some((t) => this.buf[t.f]) || this.man.thunder.filter((t) => this.buf[t.f]).length >= 3); }
  get closeReady() { return !!this.man && (this.man.close || []).some((t) => this.buf[t.f]); }
  get activeVoices() { return this.voices.length; }

  // ---------------------------------------------------------------- asset loading (works before the context exists)
  preload() {
    if (this._pre) return this._pre;
    this._pre = (async () => {
      try {
        this.ext = this.ext || pickExt();
        this.man = await (await fetch(BASE + 'manifest.json')).json();
        const names = [...(this.man.close || []).map((t) => t.f), this.man.rain.f, ...this.man.thunder.map((t) => t.f), this.man.surf.f];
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
    const order = [...(this.man.close || []).map((t) => t.f), this.man.rain.f, ...this.man.thunder.map((t) => t.f), this.man.surf.f];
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
  // DRY electric whip-crack: a steep shock front (N-wave) + a burst of jagged micro-discharges, mostly 2-12 kHz, ~60 ms
  _makeSnaps(n = 8) {
    const ctx = this.ctx, sr = ctx.sampleRate; this.snaps = [];
    for (let v = 0; v < n; v++) {
      const len = Math.floor(sr * 0.07), buf = ctx.createBuffer(2, len, sr);
      let peak = 0;
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        // main shock: asymmetric N-wave, ~0.35-0.6 ms wide, with a couple of close reflections off the ground / channel
        const fronts = [[0.0004, 1.0, 0.00035 + Math.random() * 0.00025]];
        const nr = 1 + Math.floor(Math.random() * 3);
        for (let k = 0; k < nr; k++) fronts.push([0.002 + Math.random() * 0.012, (0.35 + Math.random() * 0.4) * Math.pow(0.7, k), 0.0003 + Math.random() * 0.0004]);
        for (const [t0, A, w] of fronts) {
          const s0 = Math.floor((t0 + ch * 0.00004) * sr), ww = Math.max(3, Math.floor(w * sr));
          for (let j = 0; j < ww * 3 && s0 + j < len; j++) {
            const u = j / ww;
            d[s0 + j] += A * (u < 1 ? 1 - 2 * u : -Math.exp(-(u - 1) * 1.6));   // sharp rise, linear drop through zero, short negative recovery
          }
        }
        // jagged micro-discharges right after the front (the "rip"), bright and irregular
        const N = 26 + Math.floor(Math.random() * 22);
        for (let k = 0; k < N; k++) {
          const t = 0.0008 + 0.05 * Math.pow(Math.random(), 1.7);
          const A = (0.12 + 0.5 * Math.random()) * Math.exp(-t / 0.016);
          const w = Math.max(2, Math.floor(sr * (0.00008 + Math.random() * 0.00035))), s0 = Math.floor((t + ch * Math.random() * 0.0002) * sr);
          const pol = Math.random() < 0.5 ? -1 : 1;
          for (let j = 0; j < w && s0 + j < len; j++) d[s0 + j] += pol * A * (1 - 2 * (j / w));
        }
        // bright crackle noise, very short
        let hp = 0, prev = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr, w = Math.random() * 2 - 1; hp = 0.72 * (hp + w - prev); prev = w;
          d[i] += hp * 0.28 * Math.exp(-t / 0.012);
        }
        // one-pole high-pass ~1.1 kHz so the snap is all crack, no thud
        let y = 0, xl = 0; const a = Math.exp(-2 * Math.PI * 1100 / sr);
        for (let i = 0; i < len; i++) { const x = d[i]; y = a * (y + x - xl); xl = x; d[i] = y; }
        for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]));
      }
      for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] /= peak * 1.02; }
      this.snaps.push(buf);
    }
  }
  // jagged tearing crackle: multi-leader micro-cracks / branched discharges, 0.8-7 kHz, over ~380 ms
  _makeTears(n = 6) {
    const ctx = this.ctx, sr = ctx.sampleRate; this.tears = [];
    for (let v = 0; v < n; v++) {
      const len = Math.floor(sr * 0.4), buf = ctx.createBuffer(2, len, sr);
      let peak = 0;
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        // clusters of micro-cracks (branch points), each cluster a handful of impulses a few ms apart
        const clusters = 5 + Math.floor(Math.random() * 5);
        for (let c = 0; c < clusters; c++) {
          const tc = 0.012 + 0.33 * Math.pow((c + Math.random()) / clusters, 0.8);
          const Ac = (0.45 + 0.55 * Math.random()) * Math.pow(1 - tc / 0.42, 0.8);
          const m = 3 + Math.floor(Math.random() * 7);
          for (let k = 0; k < m; k++) {
            const t = tc + Math.random() * 0.018 + ch * Math.random() * 0.0006;
            const A = Ac * (0.3 + 0.7 * Math.random()) * (k === 0 ? 1.3 : 1);
            const w = Math.max(3, Math.floor(sr * (0.00025 + Math.random() * 0.0012))), s0 = Math.floor(t * sr);
            const pol = Math.random() < 0.5 ? -1 : 1;
            for (let j = 0; j < w * 2 && s0 + j < len; j++) { const u = j / w; d[s0 + j] += pol * A * (u < 1 ? 1 - 2 * u : -0.3 * Math.exp(-(u - 1) * 2)); }
          }
        }
        // ripping noise between the cracks: band-limited, irregularly modulated
        let lo = 0, lo2 = 0, mod = 0.5;
        for (let i = 0; i < len; i++) {
          const t = i / sr, w = Math.random() * 2 - 1;
          lo += (w - lo) * 0.55; lo2 += (lo - lo2) * 0.12;
          if ((i & 63) === 0) mod = 0.25 + 0.75 * Math.random() * Math.random();
          d[i] += (lo - lo2) * 0.55 * mod * Math.exp(-t / 0.13) * (t < 0.006 ? t / 0.006 : 1);
        }
        for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]));
      }
      for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] /= peak * 1.02; }
      this.tears.push(buf);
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
    // ---- master chain: light glue compressor -> peak limiter -> soft clip (never clips on phone speakers).
    // v3: the compressor barely touches single strikes (threshold -7) and the limiter is a safety net at -1.5 dB, so the
    // crack transient is not squashed or pumped; rapid taps are handled by voice ducking instead.
    this.master = this._gain(this.muted ? 0 : 1);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -7; comp.knee.value = 8; comp.ratio.value = 2.0; comp.attack.value = 0.012; comp.release.value = 0.22;
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -2.5; lim.knee.value = 1; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.06;
    const clip = ctx.createWaveShaper(); clip.curve = this._softClipCurve(1.0); clip.oversample = '4x';
    this.out = this._gain(0.9);
    this.master.connect(comp).connect(lim).connect(clip).connect(this.out).connect(ctx.destination);
    this.comp = comp; this.lim = lim;
    this.dry = this._gain(1); this.dry.connect(this.master);

    // ---- thunder bus (recorded clap, boom, rolls): cut sub that phones can't reproduce, keep the 90-170 Hz chest punch,
    //      cut mud at 200-350 Hz, lift presence 2-6 kHz, and NO high cut: the recorded crack stays intact.
    this.tBus = this._gain(1);
    const hp = this._filter('highpass', 42, 0.7);
    const ls = this._filter('lowshelf', 110, 0.7); ls.gain.value = 2.5;
    const pk1 = this._filter('peaking', 130, 1.0); pk1.gain.value = 1.5;
    const pk2 = this._filter('peaking', 280, 1.1); pk2.gain.value = -4.5;
    const pk3 = this._filter('peaking', 3200, 0.8); pk3.gain.value = 3.5;
    const hs = this._filter('highshelf', 6500, 0.7); hs.gain.value = 2;
    this.tBus.connect(hp).connect(ls).connect(pk1).connect(pk2).connect(pk3).connect(hs).connect(this.master);
    // small-speaker translation of the boom: harmonics of the 60-170 Hz punch (exciter), lighter than before
    const exL = this._filter('lowpass', 170, 0.7), exS = ctx.createWaveShaper(); exS.curve = this._softClipCurve(4);
    const exH = this._filter('highpass', 110, 0.7), exL2 = this._filter('lowpass', 520, 0.7), exG = this._gain(0.35);
    this.tBus.connect(exL).connect(exS).connect(exH).connect(exL2).connect(exG).connect(this.master);
    // ---- dry crack bus: the electric snap + tearing crackle go straight to the master, never through reverb or thunder EQ
    this.crackBus = this._gain(1);
    const chp = this._filter('highpass', 650, 0.7), cpk = this._filter('peaking', 4800, 0.7); cpk.gain.value = 2.5;
    this.crackBus.connect(chp).connect(cpk).connect(this.master);
    // coastal echo: fed only by the rolling tail (the send is delayed 180 ms and faded in), so it never smears the crack
    this.verb = ctx.createConvolver(); this.verb.buffer = this._makeIR();
    this.verbIn = this._gain(1);
    const vhp = this._filter('highpass', 60, 0.7), vlp = this._filter('lowpass', 4200, 0.7);
    this.verbIn.connect(this.verb).connect(vhp).connect(vlp).connect(this._gain(0.7)).connect(this.master);
    this._makeSnaps(8);
    this._makeTears(6);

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
    if (!list.length) return null;          // nothing decoded yet (e.g. rumble files still loading)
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
    try { v.bus.disconnect(); v.crack && v.crack.disconnect(); v.send && v.send.disconnect(); } catch (_) {}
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
  // play a synthesized crack buffer (snap or tear) into the DRY crack bus
  _dry(v, bufs, t, { amp, rate = 1, pan = 0, hp = 0, lp = 0 }) {
    const ctx = this.ctx, b = bufs[Math.floor(Math.random() * bufs.length)];
    const s = ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
    let node = s; const nodes = [];
    if (hp) { const f = this._filter('highpass', hp, 0.7); node.connect(f); node = f; nodes.push(f); }
    if (lp) { const f = this._filter('lowpass', lp, 0.7); node.connect(f); node = f; nodes.push(f); }
    const g = this._gain(amp); node.connect(g); nodes.push(g);
    const pn = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pn) { pn.pan.value = clamp(pan, -1, 1); g.connect(pn); pn.connect(v.crack); nodes.push(pn); } else g.connect(v.crack);
    s.start(t); s.stop(t + b.duration / rate + 0.02); this._track(v, s, nodes); v.end = Math.max(v.end, t + b.duration / rate + 0.1);
  }
  // close-range recorded thunderclap: starts so that its crack transient lands at tHit. Optional gentle low-pass for distance.
  _close(v, out, tHit, c, { rate, gain, tail, lp = 0, attack = 0.0015 }) {
    const ctx = this.ctx, b = this.buf[c.f];
    const s = ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
    const lead = c.crackT / rate;                      // pre-roll before the crack
    const t = tHit - lead;
    const off = t < 0 ? -t * rate : 0;
    let node = s; const nodes = [];
    if (lp) { const f = this._filter('lowpass', lp, 0.6); node.connect(f); node = f; nodes.push(f); }
    const g = this._gain(0); node.connect(g); node = g; nodes.push(g);
    const pn = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pn) { pn.pan.value = 0; node.connect(pn); node = pn; nodes.push(pn); }
    node.connect(out);
    const ts = Math.max(0, t);
    g.gain.setValueAtTime(0, ts); g.gain.linearRampToValueAtTime(gain, ts + attack);
    const tl = Math.min(tail, (b.duration - c.crackT) / rate - 0.05);
    g.gain.setValueAtTime(gain, ts + lead + tl * 0.45);
    g.gain.linearRampToValueAtTime(gain * 0.35, ts + lead + tl * 0.75); g.gain.linearRampToValueAtTime(0, ts + lead + tl);
    s.start(ts, off); s.stop(ts + lead + tl + 0.05);
    this._track(v, s, nodes); v.end = Math.max(v.end, ts + lead + tl + 0.1);
  }
  // chest punch that small speakers can reproduce: 120 -> 75 Hz sine + its octave, short and tight
  _punch(v, out, t, { amp, f0 = 120, f1 = 72, dur = 0.55 }) {
    const ctx = this.ctx;
    const mk = (type, a, ff0, ff1, d, atk) => {
      const o = ctx.createOscillator(); o.type = type; const g = this._gain(0);
      o.frequency.setValueAtTime(ff0, t); o.frequency.exponentialRampToValueAtTime(ff1, t + d * 0.8);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a, t + atk); g.gain.exponentialRampToValueAtTime(0.0008, t + d);
      o.connect(g).connect(out); o.start(t); o.stop(t + d + 0.05); this._track(v, o, [g]); v.end = Math.max(v.end, t + d + 0.1);
    };
    mk('sine', amp, f0, f1, dur, 0.006);
    mk('triangle', amp * 0.45, f0 * 2, f1 * 2, dur * 0.6, 0.004);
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
    // close bolts crack almost with the return stroke (0-25 ms jitter); the delay grows with distance
    const t0 = now + extraDelay + (dist < 0.5 ? R() * 0.025 : 0.02 + (dist - 0.5) * (dist - 0.5) * 6.4 + R() * (0.03 + dist * 0.08));
    const th = this.man.thunder, all = th.filter((t) => this.buf[t.f]);
    const close = (this.man.close || []).filter((t) => this.buf[t.f]);

    // ---- voice management: cap polyphony, duck older rumbles (tails) so rapid taps stay punchy and clean;
    //      the dry crack of an older voice is ducked much less, so every new tap still cracks through.
    const act = this._prune(now);
    const crowd = act.length;
    for (const o of act) {
      o.duck *= crowd > 2 ? 0.58 : 0.76; o.bus.gain.setTargetAtTime(o.duck, now, 0.07);
      if (o.crack) { o.cduck *= crowd > 2 ? 0.8 : 0.9; o.crack.gain.setTargetAtTime(o.cduck, now, 0.05); }
    }
    while (act.length >= MAX_VOICES) {
      const o = act.shift(); o.dead = true; this.stats.killed++;
      o.bus.gain.cancelScheduledValues(now); o.bus.gain.setTargetAtTime(0, now, 0.09);
      if (o.crack) { o.crack.gain.cancelScheduledValues(now); o.crack.gain.setTargetAtTime(0, now, 0.06); }
      setTimeout(() => this._release(o), 700);      // sources end on their own; the bus is already silent
      if (this.offline) this._release(o);
    }
    const v = { bus: this._gain(1), crack: this._gain(1), nodes: [], n: 0, end: t0 + 1, duck: 1, cduck: 1, power, dead: false };
    // reverb send: only the rolling tail. The send opens 180 ms after the strike and is delayed, so the crack stays dry.
    const send = this._gain(0); v.send = send;
    const dly = ctx.createDelay(1.0); dly.delayTime.value = 0.12 + dist * 0.2;
    send.connect(dly).connect(this.verbIn); v.nodes.push(dly);
    const wet = (0.22 + dist * 0.45) * (mega ? 1.3 : 1) * (crowd > 2 ? 0.7 : 1);
    send.gain.setValueAtTime(0, Math.max(0, t0)); send.gain.setValueAtTime(0, t0 + 0.18); send.gain.linearRampToValueAtTime(wet, t0 + 0.6);
    const vp = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const P = clamp(pan, -1, 1) * 0.8;
    if (vp) { vp.pan.value = P; v.bus.connect(vp); vp.connect(this.tBus); vp.connect(send); v.nodes.push(vp);
      const cp = ctx.createStereoPanner(); cp.pan.value = P * 0.7; v.crack.connect(cp); cp.connect(this.crackBus); v.nodes.push(cp); }
    else { v.bus.connect(this.tBus); v.bus.connect(send); v.crack.connect(this.crackBus); }
    this.voices.push(v);

    // ---- loudness falls off with distance
    const lvl = (0.14 + 0.86 * Math.pow(near, 1.25)) * (0.82 + 0.18 * Math.min(power, 2));
    const out = v.bus;
    const sp = () => (R() * 2 - 1) * 0.5;
    const busy = crowd >= 3;                    // many overlapping strikes: fewer layers per voice
    const sharp = clamp((near - 0.3) / 0.45, 0, 1);   // 0 at dist .7 .. 1 at dist <= .25
    const pickClose = () => this._pick(close);

    if (close.length && (mega || near > 0.3)) {
      // ---- close / megabolt: dry snap + tearing crackle + real close thunderclap, rolling tail behind
      const c = pickClose();
      const rate = (mega ? 0.9 : 0.95) + R() * 0.1;
      const k = mega ? 1.15 : 1;
      this._close(v, out, t0, c, { rate, gain: (mega ? 0.95 : 0.84) * lvl * (0.55 + 0.45 * sharp + (mega ? 0.2 : 0)), tail: mega ? 9 + R() * 1.5 : 5.5 + R() * 2.5, lp: sharp >= 1 ? 0 : 2500 + sharp * 12000 });
      // dry electric snap, right on the strike
      this._dry(v, this.snaps, t0, { amp: (1.0 + 0.3 * sharp) * lvl * k * (0.35 + 0.65 * sharp), rate: 0.92 + R() * 0.2, pan: sp() * 0.4, hp: sharp >= 1 ? 0 : 900 });
      // tearing crackle just after it; branched / mega bolts tear more
      const tearAmt = (0.5 + 0.22 * Math.min(power, 2)) * lvl * sharp;
      if (tearAmt > 0.01) {
        this._dry(v, this.tears, t0 + 0.012 + R() * 0.012, { amp: tearAmt, rate: 0.9 + R() * 0.25, pan: sp() * 0.6 });
        if ((mega || R() < 0.5) && !busy) this._dry(v, this.tears, t0 + 0.09 + R() * 0.12, { amp: tearAmt * (mega ? 0.7 : 0.45), rate: 0.8 + R() * 0.3, pan: sp() * 0.8 });
      }
      if (mega) {   // restrikes: extra snaps a little later, like the mega bolt's multiple return strokes
        this._dry(v, this.snaps, t0 + 0.07 + R() * 0.05, { amp: 0.6 * lvl, rate: 0.85 + R() * 0.15, pan: sp() * 0.6 });
        if (R() < 0.7) this._dry(v, this.snaps, t0 + 0.18 + R() * 0.08, { amp: 0.42 * lvl, rate: 0.8 + R() * 0.2, pan: sp() * 0.8 });
      }
      this._punch(v, out, t0 + 0.012, { amp: (mega ? 0.6 : 0.38) * lvl * (0.5 + 0.5 * sharp), f0: (mega ? 105 : 120) + R() * 15, f1: 70 + R() * 8, dur: mega ? 1.1 : 0.55 });
      // rolling tail from the rumble recordings, starting after the clap has cracked
      if (!busy || mega) {
        const b2 = this._pick(all);
        if (b2) this._layer(v, out, t0 + 0.45 + R() * 0.5, { t: b2, off: Math.max(0, b2.hitT) + R() * 1.2, rate: (mega ? 0.7 : 0.76) + R() * 0.16, gain: (mega ? 0.6 : 0.48) * lvl, lp: 700, lpEnd: 150, tail: (mega ? 10 : 5.5) + R() * 3, attack: 0.3, pan: sp(), irregular: true });
      }
      if (mega) {
        const b3 = this._pick(all);
        if (b3) this._layer(v, out, t0 + 2.2 + R() * 1.2, { t: b3, off: R() * 2.5, rate: 0.7 + R() * 0.12, gain: 0.38 * lvl, lp: 420, lpEnd: 120, tail: 8 + R() * 2, attack: 0.5, pan: sp(), irregular: true });
        this._punch(v, out, t0 + 0.9, { amp: 0.3 * lvl, f0: 90, f1: 60, dur: 1.4 });
      } else if (!busy && R() < 0.6) {
        const b3 = this._pick(all);
        if (b3) this._layer(v, out, t0 + 1.6 + R() * 2.0, { t: b3, off: R() * 3, rate: 0.78 + R() * 0.15, gain: 0.3 * lvl, lp: 400, lpEnd: 130, tail: 5 + R() * 3, attack: 0.4, pan: sp(), irregular: true });
      }
    } else if (near > 0.22) {
      // ---- middle distance: the close clap heard from farther away (duller, later), a faint snap, rolling growl
      if (close.length) {
        const c = pickClose();
        this._close(v, out, t0, c, { rate: 0.92 + R() * 0.1, gain: 0.8 * lvl, tail: 5 + R() * 3, lp: 900 + near * 3000, attack: 0.004 });
        this._dry(v, this.snaps, t0, { amp: 0.22 * lvl * (near - 0.22) / 0.3, rate: 0.85 + R() * 0.15, pan: sp() * 0.5, lp: 3500 });
      } else {
        const main = this._pick(all);
        if (main) this._layer(v, out, t0, { t: main, off: Math.max(0, main.hitT - 0.12), rate: 0.88 + R() * 0.16, gain: 0.68 * lvl, punch: 0.4, lp: 700 + near * 2500, lpEnd: 220, tail: 5 + R() * 3.5, attack: 0.06, pan: sp() });
      }
      this._punch(v, out, t0 + 0.03, { amp: 0.3 * lvl, f0: 100, f1: 65, dur: 0.7 });
      if (!busy && R() < 0.7) { const b2 = this._pick(all); if (b2) this._layer(v, out, t0 + 0.5 + R() * 1.2, { t: b2, off: R() * 2.5, rate: 0.75 + R() * 0.2, gain: 0.22 * lvl, lp: 300, lpEnd: 140, tail: 5 + R() * 3, attack: 0.35, pan: sp(), irregular: true }); }
    } else {
      // ---- far: soft, late, low-passed growl; no crack
      const main = this._pick(all);
      if (!main) return v;
      const lpf = 240 + near * 1500;
      this._layer(v, out, t0, { t: main, off: Math.max(0, main.hitT - 0.35 + R() * 0.25), rate: 0.9 + R() * 0.2, gain: 1.7 * lvl, lp: lpf, lpEnd: 130, tail: 6.5 + R() * 4 + dist * 1.5, attack: 0.35 + dist * 0.6, pan: sp(), irregular: true });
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
  // ---------------------------------------------------------------- 10 s hold: massive diffuse discharge + glass fracture
  // one colossal close thunderclap (the megabolt voice, reinforced) and, layered right on the impact, a crisp glass
  // fracture: a sharp stress crack plus a spiderweb of crystalline micro-snaps and tiny tinkling shards.
  diffuseThunder(pan = 0) {
    if (!this.ctx || this.muted) return;
    this.stats.diffuse = (this.stats.diffuse || 0) + 1;
    this.stopCharge();
    this.thunder(0.04, pan, 2.6);
    this.glassCrack(pan);
  }
  _makeGlass() {
    const ctx = this.ctx, sr = ctx.sampleRate, dur = 1.25, len = Math.floor(sr * dur);
    const buf = ctx.createBuffer(2, len, sr);
    const R = Math.random;
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      // 1) sharp glass stress crack at the impact: a very short bright burst with a hard edge + a few immediate splinters
      const burst = (t0, A, dec, bright) => {
        const s0 = Math.floor(t0 * sr), n = Math.floor(sr * dec * 6); let hp = 0, prev = 0;
        for (let j = 0; j < n && s0 + j < len; j++) {
          const w = R() * 2 - 1; hp = bright * (hp + w - prev); prev = w;
          d[s0 + j] += hp * A * Math.exp(-(j / sr) / dec) * (j < 3 ? j / 3 : 1);
        }
      };
      burst(0.001, 1.0, 0.006, 0.9);
      burst(0.004 + R() * 0.004, 0.6, 0.004, 0.92);
      burst(0.012 + R() * 0.006, 0.45, 0.008, 0.88);
      // 2) spiderweb crunch: dense crystalline micro-snaps radiating outward, dense at first then thinning
      const N = 150;
      for (let k = 0; k < N; k++) {
        const u = Math.pow(R(), 1.9);
        const t = 0.006 + 0.62 * u + ch * R() * 0.0008;
        const A = (0.18 + 0.5 * R()) * Math.exp(-t / 0.2) * (R() < 0.08 ? 1.8 : 1);
        const s0 = Math.floor(t * sr), w = Math.max(2, Math.floor(sr * (0.00004 + R() * 0.00025)));
        const pol = R() < 0.5 ? -1 : 1;
        for (let j = 0; j < w * 2 && s0 + j < len; j++) { const q = j / w; d[s0 + j] += pol * A * (q < 1 ? 1 - 2 * q : -0.25 * Math.exp(-(q - 1) * 2)); }
        // some snaps ring as tiny glass shards (short high-Q sine pings 3-11 kHz)
        if (R() < 0.45) {
          const f = 3000 + R() * 8000, dec = 0.004 + R() * 0.02, m = Math.floor(sr * dec * 5), ph = R() * 6.28;
          for (let j = 0; j < m && s0 + j < len; j++) d[s0 + j] += A * 0.45 * Math.sin(ph + 2 * Math.PI * f * j / sr) * Math.exp(-(j / sr) / dec);
        }
      }
      // 3) fine crackling grit between the snaps (the fracture racing across the pane), 4-14 kHz
      let hp = 0, prev = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr, w = R() * 2 - 1; hp = 0.8 * (hp + w - prev); prev = w;
        const gate = R() < 0.3 ? 1 : 0.25;
        if (t > 0.004) d[i] += hp * 0.16 * gate * Math.exp(-t / 0.16);
      }
      // 4) late tinkling: a few small shards settling, sparse and quiet
      for (let k = 0; k < 9; k++) {
        const t = 0.45 + R() * 0.7, f = 4000 + R() * 7000, dec = 0.015 + R() * 0.04, s0 = Math.floor(t * sr), m = Math.floor(sr * dec * 5), A = 0.05 + R() * 0.08;
        for (let j = 0; j < m && s0 + j < len; j++) d[s0 + j] += A * Math.sin(2 * Math.PI * f * j / sr) * Math.exp(-(j / sr) / dec);
      }
      // high-pass ~1.8 kHz: glass lives in the top, keep it out of the thunder's body
      let y = 0, xl = 0; const a = Math.exp(-2 * Math.PI * 1800 / sr);
      for (let i = 0; i < len; i++) { const x = d[i]; y = a * (y + x - xl); xl = x; d[i] = y; }
      // fade the very end
      for (let i = 0; i < len; i++) { const t = i / sr; if (t > dur - 0.15) d[i] *= (dur - t) / 0.15; }
    }
    let peak = 0; for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i])); }
    for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] /= peak * 1.02; }
    return buf;
  }
  glassCrack(pan = 0) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    if (!this.glassBuf) this.glassBuf = this._makeGlass();
    const s = ctx.createBufferSource(); s.buffer = this.glassBuf; s.playbackRate.value = 0.94 + Math.random() * 0.12;
    const hp = this._filter('highpass', 1500, 0.7), pk = this._filter('peaking', 6500, 0.8); pk.gain.value = 2;
    const g = this._gain(0.62);
    s.connect(hp).connect(pk).connect(g);
    const pn = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pn) { pn.pan.value = clamp(pan, -1, 1) * 0.5; g.connect(pn).connect(this.crackBus); } else g.connect(this.crackBus);
    const t = ctx.currentTime + 0.004;
    s.start(t);
    s.onended = () => { try { s.disconnect(); hp.disconnect(); pk.disconnect(); g.disconnect(); pn && pn.disconnect(); } catch (_) {} };
    this.stats.glassCracks = (this.stats.glassCracks || 0) + 1;
  }

  // ---------------------------------------------------------------- long-press charge hum / crackle
  // tension (0..1) is the extra buildup from ~2.5 s toward the 10 s diffuse discharge: louder, brighter, more agitated
  charge(level, pan = 0, tension = 0) {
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
    const tn = clamp(tension, 0, 1);
    const crackle = Math.random() < 0.35 + tn * 0.3 ? 1.6 + tn * 0.6 : Math.random() * 0.6;
    c.g.gain.setTargetAtTime(level * 0.22 * crackle * (1 + tn * 0.9), now, 0.012);
    c.f.frequency.setTargetAtTime(1800 + level * 3500 + tn * 1800, now, 0.05);
    c.o.frequency.setTargetAtTime(50 + level * 70 + tn * 45 + (tn > 0.7 ? Math.sin(now * 55) * 6 * tn : 0), now, 0.08);
    c.og.gain.setTargetAtTime(level * 0.05 * (1 + tn * 2.2), now, 0.05);
  }
  stopCharge() {
    if (!this.chargeNodes) return;
    const c = this.chargeNodes, now = this.ctx.currentTime;
    c.g.gain.setTargetAtTime(0, now, 0.02); c.og.gain.setTargetAtTime(0, now, 0.02);
    c.n.stop(now + 0.2); c.o.stop(now + 0.2);
    this.chargeNodes = null;
  }
}
