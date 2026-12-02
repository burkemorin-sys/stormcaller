import { FS_TRI, SCENE, BOLT_VS, BOLT_FS, BLUR, COMPOSITE } from './shaders.js';
import { makeBolt } from './bolt.js';
import { StormAudio } from './audio.js';

const qs = new URLSearchParams(location.search);
const seedParam = qs.get('seed');
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rng = seedParam ? mulberry32(+seedParam) : Math.random;

const canvas = document.getElementById('c');
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: qs.has('pdb') });
if (!gl) { document.getElementById('nogl').style.display = 'flex'; throw new Error('WebGL2 unavailable'); }

// ------------------------------------------------------------------ GL helpers
function compile(type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src.split('\n').map((l, i) => (i + 1) + ': ' + l).join('\n'));
  return s;
}
function program(vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); const name = info.name.replace(/\[0\]$/, ''); u[name] = gl.getUniformLocation(p, info.name); }
  return { p, u };
}
const floatRT = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
gl.getExtension('OES_texture_float_linear');
function target(w, h, hdr) {
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  if (hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (!ok && hdr) { gl.deleteTexture(tex); gl.deleteFramebuffer(fb); return target(w, h, false); }
  return { tex, fb, w, h, hdr };
}
function freeTarget(t) { if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); } }

const P = {
  scene: program(FS_TRI, SCENE),
  bolt: program(BOLT_VS, BOLT_FS),
  blur: program(FS_TRI, BLUR),
  comp: program(FS_TRI, COMPOSITE),
};
const emptyVAO = gl.createVertexArray();

// noise texture (256², linear, repeat)
const noiseTex = gl.createTexture();
{
  const N = 256, d = new Uint8Array(N * N * 4); const r = mulberry32(1337);
  for (let i = 0; i < d.length; i++) d[i] = Math.floor(r() * 256);
  gl.bindTexture(gl.TEXTURE_2D, noiseTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, d);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
}

// instanced bolt geometry
const boltVAO = gl.createVertexArray();
gl.bindVertexArray(boltVAO);
const cornerBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuf);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
const locC = gl.getAttribLocation(P.bolt.p, 'aC'), locSeg = gl.getAttribLocation(P.bolt.p, 'aSeg'), locP = gl.getAttribLocation(P.bolt.p, 'aP');
gl.enableVertexAttribArray(locC); gl.vertexAttribPointer(locC, 2, gl.FLOAT, false, 0, 0);
const instBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
gl.enableVertexAttribArray(locSeg); gl.vertexAttribPointer(locSeg, 4, gl.FLOAT, false, 28, 0); gl.vertexAttribDivisor(locSeg, 1);
gl.enableVertexAttribArray(locP); gl.vertexAttribPointer(locP, 3, gl.FLOAT, false, 28, 16); gl.vertexAttribDivisor(locP, 1);
gl.bindVertexArray(null);
let instData = new Float32Array(7 * 8192);

// ------------------------------------------------------------------ sizing & adaptive quality
const Q = { dprCap: Math.min(window.devicePixelRatio || 1, 2), sceneScale: 0.55, minScene: 0.3, maxScene: 0.8 };
if (qs.get('q')) Q.sceneScale = +qs.get('q');
let cssW = 1, cssH = 1, W = 1, H = 1, RT = {};
const L = { A: 1, hz: 0.4, headX: 0.5, headS: 0.6 };
function layout() {
  L.A = cssW / cssH;
  const land = Math.min(1, Math.max(0, (L.A - 0.6) / 1.2));
  L.hz = 0.43 - 0.05 * land;
  L.headS = Math.min(0.78, Math.max(0.42, 0.42 + (L.A - 0.46) * 0.21));
  const ux = 0.73 + 0.09 * land;
  L.headX = (ux - 0.5) * L.A;
}
function resize() {
  cssW = Math.max(1, window.innerWidth); cssH = Math.max(1, window.innerHeight);
  const dpr = Q.dprCap;
  W = Math.max(1, Math.round(cssW * dpr)); H = Math.max(1, Math.round(cssH * dpr));
  canvas.width = W; canvas.height = H;
  canvas.style.width = cssW + 'px'; canvas.style.height = cssH + 'px';
  layout(); buildTargets();
}
function buildTargets() {
  Object.values(RT).forEach(freeTarget);
  const sw = Math.max(1, Math.round(W * Q.sceneScale)), sh = Math.max(1, Math.round(H * Q.sceneScale));
  RT.scene = target(sw, sh, floatRT);
  RT.bolt = target(W, H, floatRT);
  const w4 = Math.max(1, W >> 2), h4 = Math.max(1, H >> 2), w8 = Math.max(1, W >> 3), h8 = Math.max(1, H >> 3);
  RT.a4 = target(w4, h4, floatRT); RT.b4 = target(w4, h4, floatRT);
  RT.a8 = target(w8, h8, floatRT); RT.b8 = target(w8, h8, floatRT);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 150));
resize();

// ------------------------------------------------------------------ simulation state
const audio = new StormAudio();
let simT = qs.get('t') ? +qs.get('t') : 8 + rng() * 100; // start mid-storm
const bolts = [], ripples = [], ambients = [], sparks = [];
const pointers = new Map();
let shake = 0, flash = 0, expo = 1;
const stats = { frames: 0, ema: 16.7, strikes: 0, segs: 0, lastBolt: null };

function cssToUv(x, y) { return [x / cssW, 1 - y / cssH]; }
function uvToQ(u, v) { return [(u - 0.5) * L.A, v]; }

function strike(x, y, opt = {}) {
  const power = opt.power || 1;
  const [u, v] = cssToUv(x, y);
  let ox, oy;
  if (v > 0.8 && !opt.origin) { // tap high in the sky: crawler / intracloud bolt
    ox = x + (rng() < 0.5 ? -1 : 1) * (0.25 + rng() * 0.3) * cssW; ox = Math.max(-0.05 * cssW, Math.min(1.05 * cssW, ox));
    oy = Math.max(-0.04 * cssH, y + (rng() - 0.6) * 0.12 * cssH);
  } else if (opt.origin) { [ox, oy] = opt.origin; }
  else {
    const span = Math.min(cssW, cssH) * 0.55 + cssW * 0.1;
    ox = Math.max(0.03 * cssW, Math.min(0.97 * cssW, x + (rng() * 2 - 1) * span));
    oy = cssH * (-0.03 + rng() * 0.09);
    oy = Math.min(oy, y - 0.18 * cssH);
  }
  const len = Math.hypot(x - ox, y - oy);
  const segs = makeBolt(rng, ox, oy, x, y, {
    width: (opt.width || 1.5) * (power > 1 ? 1.8 : 1) * (0.85 + rng() * 0.35),
    branchy: (opt.branchy ?? 1) * (power > 1 ? 1.9 : 1), maxDepth: power > 1 ? 4 : 3,
  });
  const restrikes = [0];
  const nr = power > 1 ? 3 + Math.floor(rng() * 2) : Math.floor(rng() * 3.2);
  let tt = 0;
  for (let i = 0; i < nr; i++) { tt += 0.04 + rng() * 0.09; restrikes.push(tt); }
  const b = {
    segs, born: simT, lead: (opt.instant ? 0 : 0.035 + 0.07 * len / cssH) * (power > 1 ? 0.6 : 1),
    strokes: restrikes, power, ox, oy, x, y, far: !!opt.far, life: 1.3 + 0.2 * nr, tint: rng() < 0.35 ? [0.82, 0.62, 1.0] : [0.62, 0.72, 1.0],
    flick: rng() * 100,
  };
  if (opt.age) b.born -= opt.age;
  bolts.push(b);
  while (bolts.length > 8) bolts.shift();
  stats.strikes++; stats.lastBolt = { ox, oy, x, y, segs: segs.length };
  // effects
  if (v < L.hz - 0.004 && !opt.far) ripples.push({ q: uvToQ(u, v)[0], v, born: simT + b.lead, s: power > 1 ? 1.4 : 1 });
  while (ripples.length > 4) ripples.shift();
  if (power > 1) shake = 1;
  if (!opt.silent) {
    const dist = opt.far ? 0.95 : Math.min(1, Math.max(0, (v - 0.05) / (L.hz + 0.35)) * 0.9 + (v > 0.8 ? 0.2 : 0));
    audio.thunder(dist, u * 2 - 1, power, b.lead);
    if (!opt.far && navigator.vibrate) { try { navigator.vibrate(power > 1 ? [35, 40, 70, 30, 110] : dist < 0.5 ? [18, 30, 28] : [12]); } catch (e) {} }
  }
  return b;
}

function boltLevel(b, t) {
  const age = t - b.born;
  if (age < b.lead) return { lead: age / b.lead, I: 0, br: 0 };
  const tau = age - b.lead;
  let I = 0;
  for (let k = 0; k < b.strokes.length; k++) { const d = tau - b.strokes[k]; if (d >= 0) I = Math.max(I, Math.exp(-d / 0.05) * (k === 0 ? 1 : 0.8)); }
  I = Math.max(I, 0.10 * Math.exp(-tau / 0.4));
  I *= 0.82 + 0.18 * Math.sin(tau * 190 + b.flick) * Math.sin(tau * 77 + b.flick * 2);
  const br = Math.exp(-tau / 0.07) + 0.15 * Math.exp(-tau / 0.3);
  return { lead: 1, I, br, tau };
}

function scheduleAmbient(t) {
  ambients.push({ born: t, q: (rng() - 0.5) * L.A * 1.1, v: L.hz + 0.06 + rng() * 0.4, r: 0.3 + rng() * 0.35, I: 0.35 + rng() * 0.7,
    pulses: Array.from({ length: 2 + Math.floor(rng() * 3) }, (_, i) => i * (0.06 + rng() * 0.12)) });
  // distant thunder for sheet lightning
  audio.thunder(0.9 + rng() * 0.1, rng() * 2 - 1, 0.7, 0.5 + rng() * 1.5);
  // sometimes a tiny far bolt to the sea on the horizon
  if (rng() < 0.4) {
    const u = 0.08 + rng() * 0.84;
    const x = u * cssW, y = (1 - (L.hz + 0.003)) * cssH;
    strike(x, y, { far: true, silent: true, width: 0.7, branchy: 0.6, origin: [x + (rng() - 0.5) * 0.12 * cssW, (1 - (L.hz + 0.15 + rng() * 0.1)) * cssH] });
  }
}
let nextAmbient = simT + 2 + rng() * 3;

// ------------------------------------------------------------------ input
const hint = document.getElementById('hint');
let hintGone = false;
function dismissHint() { if (!hintGone) { hintGone = true; hint.classList.add('gone'); } }
setTimeout(dismissHint, 9000);
canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  audio.unlock(); dismissHint();
  try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, t0: simT, charge: 0, lastSpark: 0 });
  strike(e.clientX, e.clientY);
}, { passive: false });
canvas.addEventListener('pointermove', (e) => { const p = pointers.get(e.pointerId); if (p) { p.x = e.clientX; p.y = e.clientY; } });
function release(e) {
  const p = pointers.get(e.pointerId); if (!p) return;
  pointers.delete(e.pointerId);
  if (p.charge > 0.2) strike(p.x, p.y, { power: 1 + p.charge, branchy: 1 + p.charge * 0.5 });
  if (![...pointers.values()].some((o) => o.charge > 0)) audio.stopCharge();
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
for (const ev of ['contextmenu', 'gesturestart', 'dblclick']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
// iOS sometimes only honours AudioContext.resume() inside touchend/click
for (const ev of ['touchend', 'click']) document.addEventListener(ev, () => audio.unlock(), { passive: true });
let fpsEl = null;
if (qs.has('fps')) { fpsEl = document.createElement('div'); fpsEl.style.cssText = 'position:fixed;left:8px;bottom:8px;color:#9fb;font:11px monospace;pointer-events:none;z-index:9;text-shadow:0 0 3px #000'; document.body.appendChild(fpsEl); }

const muteBtn = document.getElementById('mute');
muteBtn.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
muteBtn.addEventListener('click', (e) => {
  e.stopPropagation(); audio.unlock();
  audio.setMuted(!audio.muted); muteBtn.classList.toggle('off', audio.muted);
  try { localStorage.setItem('storm-muted', audio.muted ? '1' : '0'); } catch (_) {}
});
try { if (localStorage.getItem('storm-muted') === '1') { audio.muted = true; muteBtn.classList.add('off'); } } catch (_) {}

addEventListener('load', () => setTimeout(() => audio.preload(), 400));   // fetch (and let the service worker cache) the thunder recordings
document.addEventListener('visibilitychange', () => { if (document.hidden) audio.suspend(); else { audio.resume(); lastNow = performance.now(); } });

// ------------------------------------------------------------------ per-frame
const lightU = new Float32Array(32), lightC = new Float32Array(32), ripU = new Float32Array(16);
function update(dt) {
  simT += dt;
  // ambient sheet lightning
  if (simT > nextAmbient) { scheduleAmbient(simT); nextAmbient = simT + 3.5 + rng() * 7; }
  // long-press charge
  let maxCharge = 0, chargePan = 0;
  for (const p of pointers.values()) {
    const held = simT - p.t0;
    if (held > 0.38) {
      p.charge = Math.min(1, (held - 0.38) / 1.8);
      if (p.charge > maxCharge) { maxCharge = p.charge; chargePan = p.x / cssW * 2 - 1; }
      if (simT - p.lastSpark > 0.05 + (1 - p.charge) * 0.08) {
        p.lastSpark = simT;
        const a = rng() * Math.PI * 2, r = 14 + rng() * (24 + 50 * p.charge);
        sparks.push({ born: simT, life: 0.07 + rng() * 0.06, segs: makeBolt(rng, p.x, p.y, p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, { width: 1.0, branchy: 2.5, maxDepth: 1, emerge: false }) });
      }
    }
  }
  if (maxCharge > 0) audio.charge(maxCharge, chargePan);
  for (let i = sparks.length - 1; i >= 0; i--) if (simT - sparks[i].born > sparks[i].life) sparks.splice(i, 1);
  for (let i = bolts.length - 1; i >= 0; i--) if (simT - bolts[i].born > bolts[i].life + bolts[i].lead) bolts.splice(i, 1);
  for (let i = ripples.length - 1; i >= 0; i--) if (simT - ripples[i].born > 3) ripples.splice(i, 1);
  for (let i = ambients.length - 1; i >= 0; i--) if (simT - ambients[i].born > 1.2) ambients.splice(i, 1);
  shake *= Math.exp(-dt * 6);
  audio.tick();

  // ---- collect lights (brightest 8)
  const lights = [];
  flash = 0;
  for (const b of bolts) {
    const lv = boltLevel(b, simT);
    const k = b.far ? 0.35 : 1;
    const lead = lv.lead < 1 ? 0.08 * lv.lead : 0;
    const I = (lv.I + lead) * k * (b.power > 1 ? 1.5 : 1);
    if (!b.far) flash += lv.I * 0.4 * (b.power > 1 ? 1.6 : 1);
    else flash += lv.I * 0.08;
    const [ou, ov] = cssToUv(b.ox, b.oy), [tu, tv] = cssToUv(b.x, b.y);
    const oq = uvToQ(ou, Math.min(ov, 1.02)), tq = uvToQ(tu, tv);
    const c = b.tint;
    lights.push([oq[0], oq[1], I * 2.0, b.far ? 0.16 : 0.42, c]);
    lights.push([(oq[0] + tq[0]) / 2, (oq[1] + tq[1]) / 2, I * 0.7, b.far ? 0.08 : 0.26, c]);
    lights.push([tq[0], tq[1], I * 1.3, b.far ? 0.05 : 0.15, c]);
  }
  for (const a of ambients) {
    const age = simT - a.born; let I = 0;
    for (const p of a.pulses) { const d = age - p; if (d >= 0) I = Math.max(I, Math.exp(-d / 0.07)); }
    I *= a.I * (0.7 + 0.3 * Math.sin(age * 120));
    flash += I * 0.12;
    lights.push([a.q, a.v, I, a.r, [0.75, 0.78, 1.0]]);
  }
  for (const p of pointers.values()) if (p.charge > 0) {
    const [u, v] = cssToUv(p.x, p.y); const q = uvToQ(u, v);
    const fl = 0.7 + 0.3 * Math.sin(simT * 53) * Math.sin(simT * 17);
    lights.push([q[0], 1.0, p.charge * 0.9 * fl, 0.32, [0.8, 0.7, 1.0]]);
    lights.push([q[0], v, p.charge * 0.7 * fl, 0.07, [0.8, 0.7, 1.0]]);
    flash += p.charge * 0.05 * fl;
  }
  flash = 1.5 * (1 - Math.exp(-flash / 1.5));            // soft-saturate stacked strikes
  // slow 'eye adaptation': the first flash is blinding, sustained barrages get tamed
  const target = 1 / (1 + flash * 1.2);
  expo += (target - expo) * (1 - Math.exp(-dt / (target < expo ? 0.18 : 0.6)));
  const lk = Math.pow(Math.max(1, bolts.filter((b) => !b.far).length), -0.75);
  const rk = Math.pow(Math.min(1, L.A), 0.85);
  for (const l of lights) { l[2] *= lk; l[3] *= rk; }
  if (qs.has('dbgnl')) lights.length = 0; if (qs.has('dbgnf')) flash = 0;
  lights.sort((a, b) => b[2] - a[2]);
  const nl = Math.min(8, lights.length);
  for (let i = 0; i < nl; i++) {
    const l = lights[i]; lightU.set([l[0], l[1], l[2], l[3]], i * 4); lightC.set([l[4][0], l[4][1], l[4][2], 0], i * 4);
  }
  update.nl = nl;
  let nr = 0;
  for (const r of ripples) { const age = simT - r.born; if (age < 0) continue; ripU.set([r.q, r.v, age, r.s], nr * 4); nr++; if (nr >= 4) break; }
  update.nr = nr;
}

function buildInstances() {
  let n = 0;
  const sx = W / cssW, sy = H / cssH;
  const push = (ax, ay, bx, by, w, I, kind) => {
    if (n * 7 + 7 > instData.length) { const nd = new Float32Array(instData.length * 2); nd.set(instData); instData = nd; }
    const o = n * 7;
    instData[o] = ax * sx; instData[o + 1] = H - ay * sy; instData[o + 2] = bx * sx; instData[o + 3] = H - by * sy;
    instData[o + 4] = w * sx; instData[o + 5] = I; instData[o + 6] = kind; n++;
  };
  for (const b of bolts) {
    const lv = boltLevel(b, simT);
    const farK = b.far ? 0.6 : 1;
    if (lv.lead < 1) {
      const pr = lv.lead;
      for (const s of b.segs) if (s[6] <= pr) {
        const tip = s[6] > pr - 0.06 ? 2.2 : 1;
        push(s[0], s[1], s[2], s[3], s[4] * 0.6, s[5] * 0.22 * tip * farK, 0);
      }
    } else {
      const fade = Math.max(0, 1 - (lv.tau - b.life * 0.6) / (b.life * 0.4));
      for (const s of b.segs) {
        const I = s[7] ? lv.I * s[5] : lv.br * s[5] * Math.min(1, lv.I * 3 + 0.2);
        if (I * fade < 0.004) continue;
        push(s[0], s[1], s[2], s[3], s[4], I * fade * farK, 0);
      }
      // attachment glow at the fingertip
      if (!b.far && lv.tau < 0.4) push(b.x, b.y, b.x, b.y, 7 * (b.power > 1 ? 1.7 : 1), lv.I * 0.9, 0);
    }
  }
  for (const sp of sparks) {
    const k = 1 - (simT - sp.born) / sp.life;
    for (const s of sp.segs) push(s[0], s[1], s[2], s[3], s[4], s[5] * k * 1.3, 1);
  }
  for (const p of pointers.values()) if (p.charge > 0) {
    const fl = 0.75 + 0.25 * Math.sin(simT * 41);
    push(p.x, p.y, p.x, p.y, 3 + p.charge * 7, (0.4 + p.charge * 0.8) * fl, 1);
  }
  stats.segs = n;
  return n;
}

function drawTri() { gl.bindVertexArray(emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); }
function blurPass(src, dst, off) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb); gl.viewport(0, 0, dst.w, dst.h);
  gl.useProgram(P.blur.p);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex);
  gl.uniform1i(P.blur.u.uTex, 0); gl.uniform2f(P.blur.u.uTexel, 1 / src.w, 1 / src.h);
  gl.uniform2f(P.blur.u.uOut, dst.w, dst.h); gl.uniform1f(P.blur.u.uOff, off);
  drawTri();
}

function render() {
  const beam = simT * 0.48;
  // ---- scene
  gl.disable(gl.BLEND);
  gl.bindFramebuffer(gl.FRAMEBUFFER, RT.scene.fb); gl.viewport(0, 0, RT.scene.w, RT.scene.h);
  const u = P.scene.u; gl.useProgram(P.scene.p);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, noiseTex); gl.uniform1i(u.uN, 0);
  gl.uniform2f(u.uRes, RT.scene.w, RT.scene.h);
  gl.uniform1f(u.uT, simT); gl.uniform1f(u.uA, L.A); gl.uniform1f(u.uHz, L.hz);
  gl.uniform1f(u.uFlash, flash); gl.uniform1f(u.uBeam, beam); gl.uniform1f(u.uEnc, RT.scene.hdr ? 0 : 1);
  gl.uniform3f(u.uHead, L.headX, L.headS, 0);
  gl.uniform4fv(u.uL, lightU); gl.uniform4fv(u.uLc, lightC); gl.uniform1i(u.uNL, update.nl || 0);
  gl.uniform4fv(u.uRip, ripU); gl.uniform1i(u.uNR, update.nr || 0);
  drawTri();
  // ---- bolts
  gl.bindFramebuffer(gl.FRAMEBUFFER, RT.bolt.fb); gl.viewport(0, 0, W, H);
  gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  const n = buildInstances();
  if (n > 0) {
    gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(P.bolt.p); gl.uniform2f(P.bolt.u.uRes, W, H);
    gl.bindVertexArray(boltVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf); gl.bufferData(gl.ARRAY_BUFFER, instData.subarray(0, n * 7), gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    gl.disable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD);
  }
  // ---- bloom chain
  blurPass(RT.bolt, RT.a4, 0.5); blurPass(RT.a4, RT.b4, 1.0); blurPass(RT.b4, RT.a4, 2.0);
  blurPass(RT.a4, RT.a8, 0.5); blurPass(RT.a8, RT.b8, 1.5); blurPass(RT.b8, RT.a8, 2.5); blurPass(RT.a8, RT.b8, 3.5);
  // ---- composite
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
  const c = P.comp.u; gl.useProgram(P.comp.p);
  [[RT.scene, 'uScene'], [RT.bolt, 'uBolt'], [RT.a4, 'uB1'], [RT.b8, 'uB2']].forEach(([t, name], i) => {
    gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t.tex); gl.uniform1i(c[name], i);
  });
  gl.uniform2f(c.uRes, W, H);
  const sh = shake * 0.006;
  gl.uniform2f(c.uShake, (rng() - 0.5) * sh, (rng() - 0.5) * sh);
  gl.uniform1f(c.uT, simT); gl.uniform1f(c.uHz, L.hz); gl.uniform1f(c.uFlash, flash); gl.uniform1f(c.uExpo, expo); gl.uniform1f(c.uEnc, RT.scene.hdr ? 0 : 1);
  drawTri();
}

// ------------------------------------------------------------------ loop + adaptive resolution
let manual = qs.has('manual'), lastNow = performance.now(), qTimer = 0, goodTime = 0;
function adapt(ms, dt) {
  stats.ema = stats.ema * 0.92 + ms * 0.08;
  qTimer += dt; if (qTimer < 1.0) return; qTimer = 0;
  if (qs.has('fixed')) return;
  if (stats.ema > 20 && Q.sceneScale > Q.minScene) { Q.sceneScale = Math.max(Q.minScene, Q.sceneScale * 0.85); buildTargets(); goodTime = 0; }
  else if (stats.ema > 24 && Q.dprCap > 1) { Q.dprCap = Math.max(1, Q.dprCap - 0.25); resize(); goodTime = 0; }
  else if (stats.ema < 14.5) { goodTime++; if (goodTime > 3 && Q.sceneScale < Q.maxScene) { Q.sceneScale = Math.min(Q.maxScene, Q.sceneScale * 1.08); buildTargets(); goodTime = 0; } }
  else goodTime = 0;
}
function frame(now) {
  requestAnimationFrame(frame);
  if (manual || document.hidden) { lastNow = now; return; }
  const ms = now - lastNow; lastNow = now;
  const dt = Math.min(0.05, Math.max(0, ms / 1000));
  update(dt); render(); stats.frames++;
  adapt(ms, dt);
  if (fpsEl && stats.frames % 15 === 0) fpsEl.textContent = `${stats.ema.toFixed(1)} ms  scene ${Q.sceneScale.toFixed(2)}  dpr ${Q.dprCap}  ${W}x${H}  segs ${stats.segs}`;
}
update(0);
requestAnimationFrame(frame);
setTimeout(() => document.getElementById('hint').classList.add('show'), 400);

// ------------------------------------------------------------------ debug / test hooks
window.storm = {
  strike: (x, y, o) => { const b = strike(x, y, o); return { segs: b.segs.length, ox: b.ox, oy: b.oy, x: b.x, y: b.y, end: b.segs.filter(s => s[7]).slice(-1)[0] }; },
  manual: (m) => { manual = m; },
  tick: (dt = 1 / 60, steps = 1) => { for (let i = 0; i < steps; i++) update(dt); render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); return stats.segs; },
  setTime: (t) => { simT = t; },
  hold: (id, x, y, secs) => { pointers.set(id, { x, y, t0: simT - secs, charge: 0, lastSpark: 0 }); },
  release: (id) => release({ pointerId: id }),
  get audioState() { return audio.ctx ? audio.ctx.state : 'none'; },
  get audio() { return audio; },
  stats, Q, L, get flash() { return flash; }, get floatRT() { return floatRT; }, get bolts() { return bolts.length; },
  quality: (s) => { Q.sceneScale = s; buildTargets(); },
};
