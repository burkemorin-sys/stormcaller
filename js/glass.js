// Stormcaller cracked-glass overlay (2D canvas above the WebGL scene).
// A fracture is generated once per 10 s hold impact, centred on the fingertip, and pre-rendered into an offscreen
// canvas (crisp, device-pixel resolution) so every frame only composites it.  Layers:
//   * dense crushed-glass impact core: bright pulverised patch + tiny micro-flakes / shards
//   * primary radial fractures spidering out to the screen edges (jagged, kinking, occasional forks)
//   * secondary concentric stress arcs between neighbouring radials + fine branching micro-fissures
//   * dual-edge glass look: dark refractive shadow edge + bright specular white/ice-blue edge, prismatic glints
//   * a flash-lit copy that is blended in whenever lightning flashes, so the fracture edges catch the light.
const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };

// jagged polyline from (x0,y0) toward angle a0 over length len; returns points and the heading at each point
function jaggedLine(rng, x0, y0, a0, len, o = {}) {
  const pts = [[x0, y0]], head = [a0];
  let x = x0, y = y0, a = a0, s = 0;
  const step = o.step || 7, wander = o.wander ?? 0.16, kinkP = o.kinkP ?? 0.07, drift = o.drift || 0;
  while (s < len) {
    const L = step * (0.6 + rng() * 0.9);
    a += (rng() - 0.5) * wander * 2 + drift * L * 0.01;
    if (rng() < kinkP) a += (rng() < 0.5 ? -1 : 1) * (0.25 + rng() * 0.55);    // sharp fracture kink
    if (o.pull) a += (o.pull - a) * o.pullK;                                     // gentle curvature (arcs)
    x += Math.cos(a) * L; y += Math.sin(a) * L; s += L;
    pts.push([x, y]); head.push(a);
  }
  return { pts, head };
}
function distToEdge(x, y, a, W, H) {
  const dx = Math.cos(a), dy = Math.sin(a); let t = 1e9;
  if (dx > 1e-6) t = Math.min(t, (W - x) / dx); else if (dx < -1e-6) t = Math.min(t, -x / dx);
  if (dy > 1e-6) t = Math.min(t, (H - y) / dy); else if (dy < -1e-6) t = Math.min(t, -y / dy);
  return Math.max(0, t);
}

export function makeFracture(rng, cx, cy, W, H) {
  const D = Math.hypot(W, H), S = Math.min(W, H);
  const F = { cx, cy, radials: [], arcs: [], twigs: [], flakes: [], chips: [], shards: [], coreR: 9 + rng() * 4 };
  // ---- primary radials: uneven angular spacing, every one runs to (or past) the screen edge
  const n = 9 + Math.floor(rng() * 4);
  const angs = [];
  let acc = rng() * TAU;
  const gaps = Array.from({ length: n }, () => 0.55 + rng() * 0.9); const gsum = gaps.reduce((a, b) => a + b, 0);
  for (let i = 0; i < n; i++) { angs.push(acc); acc += gaps[i] / gsum * TAU; }
  F.angs = angs;
  angs.forEach((a0, i) => {
    const r0 = F.coreR * (0.4 + rng() * 0.5);
    const x0 = cx + Math.cos(a0) * r0, y0 = cy + Math.sin(a0) * r0;
    const len = distToEdge(x0, y0, a0, W, H) + 24;
    const L = jaggedLine(rng, x0, y0, a0 + (rng() - 0.5) * 0.12, len, { step: 6 + rng() * 4, wander: 0.1, kinkP: 0.06 });
    const rad = { pts: L.pts, head: L.head, a0, r0, w: 1.0 + rng() * 0.5, fork: null };
    // cumulative length
    rad.cum = [0]; for (let k = 1; k < L.pts.length; k++) rad.cum.push(rad.cum[k - 1] + Math.hypot(L.pts[k][0] - L.pts[k - 1][0], L.pts[k][1] - L.pts[k - 1][1]));
    rad.len = rad.cum[rad.cum.length - 1];
    F.radials.push(rad);
    // occasional fork: a secondary radial splitting off and running to the edge too
    if (rng() < 0.45) {
      const k = 2 + Math.floor(rng() * Math.max(1, L.pts.length * 0.3));
      const [fx, fy] = L.pts[Math.min(k, L.pts.length - 1)];
      const fa = L.head[Math.min(k, L.head.length - 1)] + (rng() < 0.5 ? -1 : 1) * (0.25 + rng() * 0.3);
      const fl = distToEdge(fx, fy, fa, W, H) + 20;
      const FL = jaggedLine(rng, fx, fy, fa, fl, { step: 6 + rng() * 3, wander: 0.12, kinkP: 0.06 });
      F.twigs.push({ pts: FL.pts, w: 0.55, kind: 'fork' });
    }
    // fine micro-fissures branching off the radial
    const nb = 3 + Math.floor(rng() * 4);
    for (let b = 0; b < nb; b++) {
      const k = 1 + Math.floor(rng() * (L.pts.length - 1));
      const [bx, by] = L.pts[k];
      const ba = L.head[k] + (rng() < 0.5 ? -1 : 1) * (0.35 + rng() * 0.8);
      const bl = (8 + rng() * 34) * (1 + rad.cum[k] / (S * 0.6));
      const B = jaggedLine(rng, bx, by, ba, bl, { step: 4, wander: 0.22, kinkP: 0.12 });
      F.twigs.push({ pts: B.pts, w: 0.35 + rng() * 0.2, kind: 'micro' });
      if (rng() < 0.35 && B.pts.length > 3) {
        const m = 1 + Math.floor(rng() * (B.pts.length - 2));
        const C = jaggedLine(rng, B.pts[m][0], B.pts[m][1], ba + (rng() - 0.5) * 1.4, bl * (0.3 + rng() * 0.4), { step: 3.5, wander: 0.3, kinkP: 0.15 });
        F.twigs.push({ pts: C.pts, w: 0.25, kind: 'micro' });
      }
    }
  });
  // ---- point on radial i at distance r from the impact
  const at = (i, r) => {
    const rad = F.radials[i], target = Math.max(0, r - rad.r0);
    let k = 1; while (k < rad.cum.length - 1 && rad.cum[k] < target) k++;
    const seg = rad.cum[k] - rad.cum[k - 1] || 1, f = clamp((target - rad.cum[k - 1]) / seg, 0, 1);
    return [rad.pts[k - 1][0] + (rad.pts[k][0] - rad.pts[k - 1][0]) * f, rad.pts[k - 1][1] + (rad.pts[k][1] - rad.pts[k - 1][1]) * f];
  };
  F.at = at;
  // ---- secondary concentric / arcing stress rings: jagged arcs jumping between neighbouring radials, some missing
  const radii = []; let r = F.coreR * 1.5 + rng() * 4;
  while (r < D * 0.62) { radii.push(r); r *= 1.28 + rng() * 0.22; r += 4; }
  F.radii = radii;
  radii.forEach((rr, ri) => {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const pA = at(i, rr * (0.94 + rng() * 0.12)), pB = at(j, rr * (0.94 + rng() * 0.12));
      const gap = Math.hypot(pB[0] - pA[0], pB[1] - pA[1]);
      if (gap < 6) continue;
      if (rng() < (ri === 0 ? 0.12 : 0.3)) continue;                  // incomplete rings
      // arc: walk from pA to pB with jitter, bowed slightly outward
      const pts = [pA]; const m = Math.max(3, Math.round(gap / 6));
      const mx = (pA[0] + pB[0]) / 2, my = (pA[1] + pB[1]) / 2; const ox = mx - cx, oy = my - cy, ol = Math.hypot(ox, oy) || 1;
      const bow = (rng() * 0.12 - 0.02) * gap;
      for (let k = 1; k < m; k++) {
        const f = k / m, s = Math.sin(f * Math.PI);
        const jx = (rng() - 0.5) * Math.min(7, gap * 0.09), jy = (rng() - 0.5) * Math.min(7, gap * 0.09);
        pts.push([pA[0] + (pB[0] - pA[0]) * f + ox / ol * bow * s + jx, pA[1] + (pB[1] - pA[1]) * f + oy / ol * bow * s + jy]);
      }
      pts.push(pB);
      F.arcs.push({ pts, w: clamp(0.75 - ri * 0.07, 0.35, 0.75), ring: ri });
      // micro-fissures off the arc
      if (rng() < 0.5 && pts.length > 2) {
        const k = 1 + Math.floor(rng() * (pts.length - 2));
        const a = Math.atan2(pts[k][1] - cy, pts[k][0] - cx) + (rng() - 0.5) * 0.6;
        const M = jaggedLine(rng, pts[k][0], pts[k][1], a, 6 + rng() * 22, { step: 3.5, wander: 0.25, kinkP: 0.12 });
        F.twigs.push({ pts: M.pts, w: 0.28, kind: 'micro' });
      }
    }
  });
  // ---- crushed core: micro-flakes (tiny bright slivers), chips, and shard outlines around the impact
  const nf = 46 + Math.floor(rng() * 24);
  for (let k = 0; k < nf; k++) {
    const a = rng() * TAU, rr = Math.pow(rng(), 0.8) * F.coreR * 2.4;
    F.flakes.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr, a: rng() * TAU, l: 0.8 + rng() * 2.6, b: 0.35 + rng() * 0.65 });
  }
  for (let k = 0; k < 14; k++) {
    const a = rng() * TAU, rr = F.coreR * (0.6 + rng() * 1.6);
    const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr, s = 1.5 + rng() * 3.5, t = rng() * TAU;
    F.chips.push([[x, y], [x + Math.cos(t) * s, y + Math.sin(t) * s], [x + Math.cos(t + 1.6 + rng()) * s * 0.8, y + Math.sin(t + 1.6 + rng()) * s * 0.8]]);
  }
  // shard boundaries radiating a short way out of the core (dense star of short cracks)
  const ns = 16 + Math.floor(rng() * 8);
  for (let k = 0; k < ns; k++) {
    const a = (k + rng() * 0.6) / ns * TAU;
    const Sh = jaggedLine(rng, cx + Math.cos(a) * 2, cy + Math.sin(a) * 2, a, F.coreR * (1.2 + rng() * 1.8), { step: 3, wander: 0.2, kinkP: 0.1 });
    F.shards.push(Sh.pts);
  }
  return F;
}

function path(ctx, pts) { ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]); }

// tapering stroke: draw a polyline in chunks whose width shrinks with distance from the impact
function tapered(ctx, pts, cx, cy, w0, w1, rScale, style) {
  ctx.strokeStyle = style; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let i = 1; i < pts.length; i++) {
    const mx = (pts[i][0] + pts[i - 1][0]) / 2, my = (pts[i][1] + pts[i - 1][1]) / 2;
    const f = clamp(Math.hypot(mx - cx, my - cy) / rScale, 0, 1);
    ctx.lineWidth = w0 + (w1 - w0) * f;
    ctx.beginPath(); ctx.moveTo(pts[i - 1][0], pts[i - 1][1]); ctx.lineTo(pts[i][0], pts[i][1]); ctx.stroke();
  }
}

function renderLayers(F, W, H, dpr) {
  const mk = () => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(W * dpr)); c.height = Math.max(1, Math.round(H * dpr)); const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); return [c, g]; };
  const [base, g] = mk(), [lit, lg] = mk();
  const { cx, cy } = F, S = Math.min(W, H), rScale = S * 0.55;
  const all = [
    ...F.radials.map((r) => ({ pts: r.pts, w: r.w, t: 1 })),
    ...F.twigs.filter((t) => t.kind === 'fork').map((t) => ({ pts: t.pts, w: t.w, t: 0.8 })),
    ...F.arcs.map((a) => ({ pts: a.pts, w: a.w, t: 0.75 })),
    ...F.twigs.filter((t) => t.kind === 'micro').map((t) => ({ pts: t.pts, w: t.w, t: 0.5 })),
    ...F.shards.map((p) => ({ pts: p, w: 0.45, t: 0.7 })),
  ];
  const px = 1 / dpr;   // ~one device pixel in CSS px

  // ---------- base layer (visible in any light)
  // dark refractive shadow edge, offset down-right
  g.save(); g.translate(0.9, 1.1);
  for (const c of all) tapered(g, c.pts, cx, cy, (c.w * 1.5 + 0.6), c.w * 0.9 + 0.4, rScale, `rgba(2,4,10,${0.5 * c.t})`);
  g.restore();
  // faint frosted halo hugging the major cracks (light scattered inside the fracture)
  for (const c of all) if (c.t >= 0.75) tapered(g, c.pts, cx, cy, c.w * 4.5, c.w * 2.6, rScale, `rgba(190,210,245,${0.045 * c.t})`);
  // bright specular edge, offset up-left
  g.save(); g.translate(-0.45 * Math.max(px, 0.5), -0.55 * Math.max(px, 0.5));
  for (const c of all) tapered(g, c.pts, cx, cy, c.w * 1.05, c.w * 0.55, rScale, `rgba(236,244,255,${0.8 * c.t})`);
  g.restore();
  // hairline white core on the major radials
  for (const c of all) if (c.t >= 1) tapered(g, c.pts, cx, cy, c.w * 0.5, c.w * 0.3, rScale, 'rgba(255,255,255,0.9)');
  // prismatic glints: short alternating cyan / magenta / amber dashes along major cracks
  let gi = 0;
  const prism = ['rgba(120,220,255,0.55)', 'rgba(255,140,230,0.45)', 'rgba(255,225,140,0.4)', 'rgba(160,255,200,0.4)'];
  for (const r of F.radials) {
    g.lineWidth = r.w * 0.9; g.lineCap = 'butt';
    for (let i = 1; i < r.pts.length; i++, gi++) {
      if ((gi * 7 + r.pts.length) % 5 > 1) continue;
      g.strokeStyle = prism[gi % prism.length];
      g.beginPath(); g.moveTo(r.pts[i - 1][0] + 0.6, r.pts[i - 1][1] - 0.4); g.lineTo(r.pts[i][0] + 0.6, r.pts[i][1] - 0.4); g.stroke();
    }
  }
  // crushed core: pulverised bright patch, irregular
  const cr = F.coreR;
  const grd = g.createRadialGradient(cx, cy, 0, cx, cy, cr * 2.6);
  grd.addColorStop(0, 'rgba(255,255,255,0.95)'); grd.addColorStop(0.25, 'rgba(225,236,255,0.7)'); grd.addColorStop(0.55, 'rgba(190,210,245,0.28)'); grd.addColorStop(1, 'rgba(180,200,240,0)');
  g.fillStyle = grd; g.beginPath(); g.arc(cx, cy, cr * 2.6, 0, TAU); g.fill();
  // dark crushed rim speckle
  for (const ch of F.chips) { g.fillStyle = 'rgba(6,8,16,0.35)'; g.beginPath(); g.moveTo(ch[0][0] + 0.6, ch[0][1] + 0.7); g.lineTo(ch[1][0] + 0.6, ch[1][1] + 0.7); g.lineTo(ch[2][0] + 0.6, ch[2][1] + 0.7); g.closePath(); g.fill();
    g.fillStyle = 'rgba(225,236,255,0.55)'; g.beginPath(); g.moveTo(ch[0][0], ch[0][1]); g.lineTo(ch[1][0], ch[1][1]); g.lineTo(ch[2][0], ch[2][1]); g.closePath(); g.fill(); }
  g.lineCap = 'round';
  for (const f of F.flakes) { g.strokeStyle = `rgba(255,255,255,${0.55 + 0.45 * f.b})`; g.lineWidth = 0.6 + f.b * 0.5; g.beginPath(); g.moveTo(f.x, f.y); g.lineTo(f.x + Math.cos(f.a) * f.l, f.y + Math.sin(f.a) * f.l); g.stroke(); }

  // ---------- flash-lit layer: the same edges, much brighter and slightly wider, added when lightning flashes
  for (const c of all) tapered(lg, c.pts, cx, cy, c.w * 3.2, c.w * 1.8, rScale, `rgba(170,195,255,${0.22 * c.t})`);
  for (const c of all) tapered(lg, c.pts, cx, cy, c.w * 1.3, c.w * 0.7, rScale, `rgba(255,255,255,${0.95 * c.t})`);
  const lg2 = lg.createRadialGradient(cx, cy, 0, cx, cy, cr * 3);
  lg2.addColorStop(0, 'rgba(255,255,255,1)'); lg2.addColorStop(0.4, 'rgba(220,230,255,0.6)'); lg2.addColorStop(1, 'rgba(200,215,255,0)');
  lg.fillStyle = lg2; lg.beginPath(); lg.arc(cx, cy, cr * 3, 0, TAU); lg.fill();
  for (const f of F.flakes) { lg.strokeStyle = 'rgba(255,255,255,1)'; lg.lineWidth = 0.8 + f.b * 0.6; lg.beginPath(); lg.moveTo(f.x, f.y); lg.lineTo(f.x + Math.cos(f.a) * f.l, f.y + Math.sin(f.a) * f.l); lg.stroke(); }
  return { base, lit };
}

export class GlassLayer {
  constructor(canvas) { this.canvas = canvas; this.ctx = canvas.getContext('2d'); this.items = []; this.W = 1; this.H = 1; this.dpr = 1; this.enabled = true; }
  resize(W, H, dpr) {
    this.W = W; this.H = H; this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(W * dpr)); this.canvas.height = Math.max(1, Math.round(H * dpr));
    for (const it of this.items) Object.assign(it, renderLayers(it.F, W, H, dpr));
  }
  add(rng, x, y, now) {
    const F = makeFracture(rng, x, y, this.W, this.H);
    const it = { F, x, y, born: now, ...renderLayers(F, this.W, this.H, this.dpr) };
    this.items.push(it);
    while (this.items.length > 3) this.items.shift();
    return it;
  }
  // full visibility for 20 s, then smooth fade over 2.8 s
  static alpha(age) {
    if (age < 0) return 0;
    const grow = smooth(0, 0.07, age);                 // the fracture races outward in a few frames
    if (age < 20) return grow;
    return grow * (1 - smooth(20, 22.8, age));
  }
  get active() { return this.items.length > 0; }
  state(now) { return this.items.map((it) => ({ x: it.x, y: it.y, age: +(now - it.born).toFixed(2), alpha: +GlassLayer.alpha(now - it.born).toFixed(3) })); }
  draw(now, flash) {
    const g = this.ctx, dpr = this.dpr;
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.enabled) return;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i], age = now - it.born;
      if (age > 22.9) { this.items.splice(i, 1); continue; }
      const a = GlassLayer.alpha(age); if (a <= 0.002) continue;
      // during the first ~70 ms the cracks propagate outward from the impact
      let clip = null;
      if (age < 0.07) { clip = 12 + Math.hypot(this.W, this.H) * 1.05 * (age / 0.07); }
      const paint = () => {
        g.globalCompositeOperation = 'source-over'; g.globalAlpha = a;
        g.drawImage(it.base, 0, 0);
        const fl = clamp(flash, 0, 1.5);
        if (fl > 0.01) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = a * Math.min(1, fl * 0.85); g.drawImage(it.lit, 0, 0); }
      };
      if (clip) { g.save(); g.beginPath(); g.arc(it.x * dpr, it.y * dpr, clip * dpr, 0, TAU); g.clip(); paint(); g.restore(); }
      else paint();
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }
}
