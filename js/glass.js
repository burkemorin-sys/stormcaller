// Stormcaller cracked-glass system (v2, photoreal shattered smartphone glass).
//
// A fracture is generated once per 10 s hold impact, centred on the fingertip.  It is built as a proper planar
// fracture network (a "crack graph") rather than a bundle of drawn lines:
//   * pulverised impact crater: irregular crushed zone of tiny polygonal chips + glass powder
//   * 14-22 primary radial cracks running to the screen edges, piecewise-jagged, with sharp kinks, Y-bifurcations
//     (new radials born at a kink and diverging 20-50 degrees) and uneven sector spacing
//   * secondary hoop (tangential) cracks that nucleate ON one radial and arrest ON a neighbouring radial -> T-junctions,
//     never X-crossings; dense, small panes near the impact, sparse large panes toward the edges
//   * hairline micro-crazing off stress corners
// The network splits the screen into shards.  Every shard is rasterised once (per fracture, and on resize) into a
// shard map texture: per-shard tilt (nx, ny) + shard id.  The WebGL composite shader (shaders.js) uses that map to
// refract the storm scene per shard (background jogs across crack lines) and to give each tilted shard its own
// faint Fresnel sheen that flashes when lightning strikes.
// The crack edges themselves are pre-rendered into 2D overlay canvases with the double-wall look of thick glass:
// razor top-surface hairline, offset rear-surface edge with a silver-blue internal-reflection ribbon between the
// two walls, dark TIR shadow bevel on the opposite side, and sparse specular glints.

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const PROP = 0.095;                  // outward propagation time (s); fully formed well before 0.1 s

// ------------------------------------------------------------------ geometry helpers
function distToEdge(x, y, a, W, H) {
  const dx = Math.cos(a), dy = Math.sin(a); let t = 1e9;
  if (dx > 1e-6) t = Math.min(t, (W - x) / dx); else if (dx < -1e-6) t = Math.min(t, -x / dx);
  if (dy > 1e-6) t = Math.min(t, (H - y) / dy); else if (dy < -1e-6) t = Math.min(t, -y / dy);
  return Math.max(0, t);
}
// rectangle boundary parametrisation (clockwise from the top-left corner), perimeter coords
function perimOf(x, y, W, H) {
  const dl = x, dr = W - x, dt = y, db = H - y, m = Math.min(dl, dr, dt, db);
  if (m === dt) return x;
  if (m === dr) return W + y;
  if (m === db) return W + H + (W - x);
  return 2 * W + H + (H - y);
}
function perimPoint(s, W, H) {
  const P = 2 * (W + H); s = ((s % P) + P) % P;
  if (s <= W) return [s, 0];
  if (s <= W + H) return [W, s - W];
  if (s <= 2 * W + H) return [W - (s - W - H), H];
  return [0, H - (s - 2 * W - H)];
}
// points of the rectangle boundary strictly between perimeter coords s0 and s1 (clockwise)
function boundaryBetween(s0, s1, W, H) {
  const P = 2 * (W + H); const corners = [0, W, W + H, 2 * W + H];
  const span = ((s1 - s0) % P + P) % P; const out = [];
  for (let rep = 0; rep < 2; rep++) for (const c of corners) {
    const d = ((c - s0) % P + P) % P + rep * P;
    if (d > 1e-6 && d < span - 1e-6) out.push([d, perimPoint(c, W, H)]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return out.map((o) => o[1]);
}
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; };

// ------------------------------------------------------------------ fracture network
export function makeFracture(rng, cx, cy, W, H) {
  const S = Math.min(W, H), D = Math.hypot(W, H);
  const F = { cx, cy, W, H, cracks: [], hairs: [], flakes: [], chips: [], crater: [] };
  const coreR = 7 + rng() * 4;                  // crushed crater radius (css px)
  F.coreR = coreR;
  // irregular crater outline
  const nc = 11 + Math.floor(rng() * 5);
  for (let k = 0; k < nc; k++) { const a = k / nc * TAU; const r = coreR * (0.7 + rng() * 0.65); F.crater.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r * (0.9 + rng() * 0.2)]); }
  const craterR = (a) => { // radius of crater outline in direction a
    let best = coreR; const ux = Math.cos(a), uy = Math.sin(a);
    for (let k = 0; k < F.crater.length; k++) {
      const p = F.crater[k], q = F.crater[(k + 1) % F.crater.length];
      // intersect ray with segment
      const ex = q[0] - p[0], ey = q[1] - p[1], px = p[0] - cx, py = p[1] - cy;
      const den = ux * ey - uy * ex; if (Math.abs(den) < 1e-9) continue;
      const t = (px * ey - py * ex) / den, u = (px * uy - py * ux) / den;
      if (t > 0 && u >= 0 && u <= 1) best = t;
    }
    return best;
  };

  // ---- radials. Each radial: { pts, cum (distance from impact), birth (distance at which it starts), kind }
  const radials = [];
  const mkRadial = (x0, y0, a0, birth, kind, o = {}) => {
    const pts = [[x0, y0]]; let x = x0, y = y0, a = a0, guard = 0;
    const step = o.step || 9;
    const base = a0;
    while (guard++ < 400) {
      const L = step * (0.55 + rng() * 1.0);
      // piecewise jagged deflection
      a += (rng() - 0.5) * 0.2;
      if (rng() < 0.11) a += (rng() < 0.5 ? -1 : 1) * (0.12 + rng() * 0.3);        // sharp kink
      a += angDiff(base, a) * 0.12;                                                   // keep the overall radial heading
      x += Math.cos(a) * L; y += Math.sin(a) * L;
      pts.push([x, y]);
      if (x < -2 || y < -2 || x > W + 2 || y > H + 2) break;
    }
    // make sure it ends outside the screen: extend last heading
    const lp = pts[pts.length - 1];
    if (lp[0] >= 0 && lp[1] >= 0 && lp[0] <= W && lp[1] <= H) { const e = distToEdge(lp[0], lp[1], a, W, H) + 3; pts.push([lp[0] + Math.cos(a) * e, lp[1] + Math.sin(a) * e]); }
    const cum = [Math.hypot(pts[0][0] - cx, pts[0][1] - cy)];
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    const r = { pts, cum, birth, kind, a0, head: a, w: kind === 'primary' ? 1 : 0.82 };
    radials.push(r); return r;
  };
  // uneven angular spacing: clustered sectors + wide intact panes
  const nP = 11 + Math.floor(rng() * 4);
  const gaps = Array.from({ length: nP }, () => { const u = rng(); return u < 0.35 ? 0.35 + rng() * 0.3 : u < 0.8 ? 0.8 + rng() * 0.5 : 1.4 + rng() * 0.8; });
  const gsum = gaps.reduce((a, b) => a + b, 0);
  let acc = rng() * TAU;
  for (let i = 0; i < nP; i++) {
    const a0 = acc; acc += gaps[i] / gsum * TAU;
    const r0 = craterR(a0) * (0.85 + rng() * 0.15);
    mkRadial(cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0, a0 + (rng() - 0.5) * 0.08, 0, 'primary');
  }
  // Y-bifurcations: a primary kinks and a new radial is born there, diverging 20-50 degrees, running to the edge
  const nB = 4 + Math.floor(rng() * 4);
  const prim = radials.slice();
  for (let b = 0; b < nB; b++) {
    const p = prim[Math.floor(rng() * prim.length)];
    const k = 2 + Math.floor(rng() * Math.max(1, Math.min(p.pts.length - 3, p.pts.length * 0.45)));
    const [bx, by] = p.pts[k];
    const hd = Math.atan2(p.pts[Math.min(k + 1, p.pts.length - 1)][1] - by, p.pts[Math.min(k + 1, p.pts.length - 1)][0] - bx);
    const side = rng() < 0.5 ? -1 : 1;
    const ba = hd + side * (0.35 + rng() * 0.5);
    // parent deflects slightly the other way after the split (classic Y)
    for (let m = k + 1; m < p.pts.length; m++) { /* keep as is */ }
    mkRadial(bx, by, ba, p.cum[k], 'branch');
    p.forkAt = k; p.forkSide = side;
  }
  F.radials = radials;

  // point on a polyline at cumulative distance s
  const atCum = (r, s) => {
    const c = r.cum; let k = 1; while (k < c.length - 1 && c[k] < s) k++;
    const seg = c[k] - c[k - 1] || 1, f = clamp((s - c[k - 1]) / seg, 0, 1);
    return { x: r.pts[k - 1][0] + (r.pts[k][0] - r.pts[k - 1][0]) * f, y: r.pts[k - 1][1] + (r.pts[k][1] - r.pts[k - 1][1]) * f, k, f,
      a: Math.atan2(r.pts[k][1] - r.pts[k - 1][1], r.pts[k][0] - r.pts[k - 1][0]) };
  };
  // insert a vertex on radial at cumulative s (so T-junctions share exact vertices); returns point
  const nodeAt = (r, s) => {
    s = clamp(s, r.cum[0], r.cum[r.cum.length - 1]);
    const q = atCum(r, s);
    if (Math.abs(r.cum[q.k] - s) < 0.4) return { x: r.pts[q.k][0], y: r.pts[q.k][1] };
    if (Math.abs(r.cum[q.k - 1] - s) < 0.4) return { x: r.pts[q.k - 1][0], y: r.pts[q.k - 1][1] };
    r.pts.splice(q.k, 0, [q.x, q.y]); r.cum.splice(q.k, 0, s);
    return { x: q.x, y: q.y };
  };

  // sort radials angularly by the direction of a point well outside the crater
  const farAngle = (r) => { const s = Math.min(r.cum[r.cum.length - 1], r.birth + Math.max(60, S * 0.35)); const q = atCum(r, s); return Math.atan2(q.y - cy, q.x - cx); };
  radials.forEach((r) => { r.fa = farAngle(r); });

  // ---- secondary hoop cracks: rings at geometrically growing spacing; each hoop runs from one radial to a neighbour
  const hoops = [];
  const ringR = []; let rr = coreR * 2.3 + rng() * 4;
  while (rr < D * 0.75) { ringR.push(rr); rr *= 1.2 + rng() * 0.16; rr += 5 + rng() * 6; }
  F.ringR = ringR;
  const activeAt = (s) => radials.filter((r) => r.birth <= s - 4 && r.cum[r.cum.length - 1] > s + 2).sort((a, b) => a.fa - b.fa);
  ringR.forEach((R0, ri) => {
    const act = activeAt(R0);
    if (act.length < 2) return;
    const skipP = 0.12 + 0.55 * smooth(coreR * 3, S * 0.9, R0);      // sparser hoops further out
    let i = 0;
    while (i < act.length) {
      const A = act[i];
      // sometimes a hoop spans two sectors (skips a radial -> larger pane)
      let span = 1; if (ri > 1 && rng() < 0.22 && i + 2 <= act.length) span = 2;
      const B = act[(i + span) % act.length];
      i += span;
      if (A === B) continue;
      if (rng() < skipP) continue;
      if (span === 2) { const M = act[(i - 1) % act.length]; if (M.birth > R0 - 4) continue; }
      const sA = R0 * (0.74 + rng() * 0.52), sB = R0 * (0.74 + rng() * 0.52);
      if (sA < A.birth + 3 || sB < B.birth + 3) continue;
      const pA = nodeAt(A, sA), pB = nodeAt(B, sB);
      const gap = Math.hypot(pB.x - pA.x, pB.y - pA.y);
      if (gap < 5) continue;
      // hoop polyline: slightly bowed (hoop stress), jagged, meeting the radials at near-right angles (T)
      const pts = [[pA.x, pA.y]]; const m = Math.max(2, Math.round(gap / (5 + rng() * 4)));
      const mx = (pA.x + pB.x) / 2 - cx, my = (pA.y + pB.y) / 2 - cy, ml = Math.hypot(mx, my) || 1;
      const bow = (rng() * 0.10 - 0.03) * gap;
      for (let k = 1; k < m; k++) {
        const f = k / m, s = Math.sin(f * Math.PI);
        const j = (rng() - 0.5) * Math.min(2.2, gap * 0.03);
        pts.push([pA.x + (pB.x - pA.x) * f + mx / ml * (bow * s + j), pA.y + (pB.y - pA.y) * f + my / ml * (bow * s + j) + (rng() - 0.5) * 1.5]);
      }
      pts.push([pB.x, pB.y]);
      hoops.push({ pts, kind: 'hoop', w: clamp(0.8 - ri * 0.04, 0.5, 0.8), ring: ri, dist: R0 });
    }
  });
  F.hoops = hoops;

  // ---- crack list (for drawing): radials clipped to screen, hoops, crater outline
  for (const r of radials) F.cracks.push({ pts: r.pts, kind: r.kind, w: r.w });
  for (const h of hoops) F.cracks.push(h);

  // ---- hairline micro-crazing: very fine short cracks leaving stress corners (T-junctions / kinks), tapering to nothing
  const hair = (x, y, a, len) => {
    const pts = [[x, y]]; let px = x, py = y, aa = a;
    const n = 2 + Math.floor(rng() * 3);
    for (let k = 0; k < n; k++) { const L = len / n * (0.7 + rng() * 0.6); aa += (rng() - 0.5) * 0.5; px += Math.cos(aa) * L; py += Math.sin(aa) * L; pts.push([px, py]); }
    F.hairs.push(pts);
    if (rng() < 0.4) { const m = 1; const b2 = aa + (rng() < 0.5 ? -1 : 1) * (0.4 + rng() * 0.5); const q = pts[m]; const L2 = len * 0.45; F.hairs.push([q, [q[0] + Math.cos(b2) * L2 * 0.5, q[1] + Math.sin(b2) * L2 * 0.5], [q[0] + Math.cos(b2 + 0.2) * L2, q[1] + Math.sin(b2 + 0.2) * L2]]); }
  };
  for (const h of hoops) {
    if (rng() < 0.55) { const e = rng() < 0.5 ? 0 : h.pts.length - 1; const p = h.pts[e]; const q = h.pts[e === 0 ? 1 : h.pts.length - 2];
      const a = Math.atan2(p[1] - q[1], p[0] - q[0]) + (rng() - 0.5) * 0.9; hair(p[0], p[1], a + Math.PI * (rng() < 0.5 ? 0 : 1) * 0 + (rng() < 0.5 ? 0.5 : -0.5), 5 + rng() * 16); }
  }
  for (const r of radials) {
    const nb = 2 + Math.floor(rng() * 4);
    for (let b = 0; b < nb; b++) {
      const k = 1 + Math.floor(rng() * (r.pts.length - 2));
      const p = r.pts[k]; const a = Math.atan2(p[1] - cy, p[0] - cx) + (rng() < 0.5 ? -1 : 1) * (0.5 + rng() * 0.9);
      hair(p[0], p[1], a, 6 + rng() * 20);
    }
  }

  // ---- pulverised crater: chips (tiny polygons) and powder
  const nChips = 260 + Math.floor(rng() * 60);
  for (let k = 0; k < nChips; k++) {
    const a = rng() * TAU, d = Math.pow(rng(), 0.7) * coreR * 1.9;
    const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
    const s = (0.5 + rng() * 1.5) * (0.55 + d / coreR * 0.55), t = rng() * TAU, nv = 3 + Math.floor(rng() * 3);
    const poly = []; for (let v = 0; v < nv; v++) { const va = t + v / nv * TAU + (rng() - 0.5) * 0.6, vs = s * (0.55 + rng() * 0.6); poly.push([x + Math.cos(va) * vs, y + Math.sin(va) * vs]); }
    F.chips.push({ poly, b: rng(), d: d / coreR });
  }
  const nFl = 520 + Math.floor(rng() * 160);
  for (let k = 0; k < nFl; k++) {
    const a = rng() * TAU, d = Math.pow(rng(), 0.6) * coreR * 2.6;
    F.flakes.push({ x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, b: rng(), s: 0.3 + rng() * 0.6 });
  }
  return F;
}

// ------------------------------------------------------------------ planar graph -> shards (faces)
// Build a DCEL-ish half-edge structure from all crack polylines + the screen border, then walk faces.
function buildFaces(F) {
  const { W, H, cx, cy } = F;
  const V = [];            // vertices [x,y]
  const vkey = new Map();
  const vid = (x, y) => { const kx = Math.round(x * 4), ky = Math.round(y * 4), k = kx + ',' + ky; let id = vkey.get(k); if (id === undefined) { id = V.length; V.push([x, y]); vkey.set(k, id); } return id; };
  const E = new Map();     // undirected edges "a_b" -> crack kind weight
  const addEdge = (a, b, kind) => { if (a === b) return; const k = a < b ? a + '_' + b : b + '_' + a; if (!E.has(k)) E.set(k, kind); };

  // clip segment to rectangle; returns [t0,t1] or null
  const clipSeg = (x0, y0, x1, y1) => {
    let t0 = 0, t1 = 1; const dx = x1 - x0, dy = y1 - y0;
    const p = [-dx, dx, -dy, dy], q = [x0, W - x0, y0, H - y0];
    for (let i = 0; i < 4; i++) {
      if (Math.abs(p[i]) < 1e-12) { if (q[i] < 0) return null; }
      else { const t = q[i] / p[i]; if (p[i] < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; } }
    }
    return [t0, t1];
  };
  const onBorder = (x, y) => x <= 0.01 || y <= 0.01 || x >= W - 0.01 || y >= H - 0.01;
  const borderPts = [];    // { s, id }
  const addBorder = (x, y) => { x = clamp(x, 0, W); y = clamp(y, 0, H); const id = vid(x, y); borderPts.push({ s: perimOf(x, y, W, H), id }); return id; };
  // corners
  for (const [x, y] of [[0, 0], [W, 0], [W, H], [0, H]]) addBorder(x, y);

  for (const c of F.cracks) {
    const pts = c.pts; let prev = -1;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      const cl = clipSeg(x0, y0, x1, y1);
      if (!cl) { prev = -1; continue; }
      const [t0, t1] = cl;
      const ax = x0 + (x1 - x0) * t0, ay = y0 + (y1 - y0) * t0, bx = x0 + (x1 - x0) * t1, by = y0 + (y1 - y0) * t1;
      const ia = onBorder(ax, ay) ? addBorder(ax, ay) : vid(ax, ay);
      if (prev >= 0 && prev !== ia) addEdge(prev, ia, c.kind);
      const ib = onBorder(bx, by) ? addBorder(bx, by) : vid(bx, by);
      addEdge(ia, ib, c.kind);
      prev = t1 < 1 - 1e-9 ? -1 : ib;        // left the screen: stop
      if (t1 < 1 - 1e-9) break;
    }
  }
  // crater outline: closes the crushed zone (its radials start on it)
  {
    const ids = F.crater.map(([x, y]) => vid(x, y));
    for (let i = 0; i < ids.length; i++) addEdge(ids[i], ids[(i + 1) % ids.length], 'crater');
    // connect radial starts to nearest crater vertex if not already on it
    for (const r of F.radials) { if (r.birth > 0) continue; const [x, y] = r.pts[0]; const id = vid(x, y);
      let best = -1, bd = 1e9; ids.forEach((c) => { const d = Math.hypot(V[c][0] - x, V[c][1] - y); if (d < bd) { bd = d; best = c; } });
      if (best >= 0 && bd < F.coreR * 0.6) addEdge(id, best, 'crater'); }
    // branches start on their parent: the parent polyline already has a vertex there (node sharing by coordinate rounding is not guaranteed),
    // so connect branch start to the closest parent vertex
    for (const r of F.radials) { if (r.birth === 0) continue; const [x, y] = r.pts[0]; const id = vid(x, y);
      let best = -1, bd = 1e9; for (const p of F.radials) { if (p === r) continue; for (const q of p.pts) { const d = Math.hypot(q[0] - x, q[1] - y); if (d < bd) { bd = d; best = vid(q[0], q[1]); } } }
      if (best >= 0 && bd < 1.5) addEdge(id, best, 'branch'); }
  }
  // border edges in perimeter order
  borderPts.sort((a, b) => a.s - b.s);
  const bp = borderPts.filter((b, i) => i === 0 || b.id !== borderPts[i - 1].id);
  for (let i = 0; i < bp.length; i++) addEdge(bp[i].id, bp[(i + 1) % bp.length].id, 'border');

  // half edges
  const out = V.map(() => []);   // outgoing half edges per vertex
  const HE = [];                 // { from, to, twin, next, ang, face }
  for (const k of E.keys()) {
    const [a, b] = k.split('_').map(Number);
    const h1 = HE.length; HE.push({ from: a, to: b, twin: h1 + 1, next: -1, face: -1 });
    const h2 = HE.length; HE.push({ from: b, to: a, twin: h1, next: -1, face: -1 });
    out[a].push(h1); out[b].push(h2);
  }
  for (let v = 0; v < V.length; v++) out[v].sort((p, q) => Math.atan2(V[HE[p].to][1] - V[v][1], V[HE[p].to][0] - V[v][0]) - Math.atan2(V[HE[q].to][1] - V[v][1], V[HE[q].to][0] - V[v][0]));
  const pos = new Map(); out.forEach((lst) => lst.forEach((h, i) => pos.set(h, i)));
  // next half-edge: at the head, take the twin and rotate clockwise (previous in CCW-sorted order)
  for (let h = 0; h < HE.length; h++) {
    const t = HE[h].twin, v = HE[h].to, lst = out[v], i = pos.get(t);
    HE[h].next = lst[(i - 1 + lst.length) % lst.length];
  }
  const faces = [];
  for (let h = 0; h < HE.length; h++) {
    if (HE[h].face >= 0) continue;
    const poly = []; let e = h, guard = 0;
    do { HE[e].face = faces.length; poly.push(V[HE[e].from]); e = HE[e].next; } while (e !== h && guard++ < 100000);
    let area = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; area += p[0] * q[1] - q[0] * p[1]; }
    area /= 2;
    faces.push({ poly, area });
  }
  // the outer face (border outside the rectangle / unbounded) has negative or huge area; with clockwise border the interior faces are positive
  return { faces: faces.filter((f) => f.area > 0.05 && f.poly.length >= 3), V };
}

// ------------------------------------------------------------------ rendering
function renderAll(F, W, H, dpr) {
  const PW = Math.max(1, Math.round(W * dpr)), PH = Math.max(1, Math.round(H * dpr));
  const mk = () => { const c = document.createElement('canvas'); c.width = PW; c.height = PH; const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); return [c, g]; };
  const { faces } = buildFaces(F);
  const { cx, cy } = F;

  // ---- shard map: RGBA = nx, ny (encoded), shard hash, unused
  const mapC = document.createElement('canvas'); mapC.width = PW; mapC.height = PH;
  const mg = mapC.getContext('2d', { willReadFrequently: false });
  mg.setTransform(dpr, 0, 0, dpr, 0, 0);
  mg.fillStyle = 'rgb(128,128,0)'; mg.fillRect(0, 0, W, H);
  // deterministic per-shard random
  let seed = 12345 + Math.round(cx * 7 + cy * 13);
  const sr = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const S = Math.min(W, H);
  const shardInfo = [];
  faces.forEach((f, i) => {
    let ax = 0, ay = 0; for (const p of f.poly) { ax += p[0]; ay += p[1]; } ax /= f.poly.length; ay /= f.poly.length;
    const d = Math.hypot(ax - cx, ay - cy);
    // tilt amplitude: stronger near impact, subtle at the edges; a few shards barely tilted
    const near = 1 - 0.6 * smooth(F.coreR * 2, S * 0.95, d);
    let amp = (0.25 + sr() * 0.75) * near; if (sr() < 0.18) amp *= 0.25;
    const dir = sr() * TAU;
    const nx = Math.cos(dir) * amp, ny = Math.sin(dir) * amp;
    const inCore = d < F.coreR * 1.1;
    const R = Math.round(128 + nx * 120), G = Math.round(128 + ny * 120), B = Math.floor(sr() * 255);
    mg.fillStyle = 'rgb(' + R + ',' + G + ',' + B + ')';
    mg.beginPath(); mg.moveTo(f.poly[0][0], f.poly[0][1]); for (let k = 1; k < f.poly.length; k++) mg.lineTo(f.poly[k][0], f.poly[k][1]); mg.closePath(); mg.fill();
    // stroke with same colour to avoid antialiased gaps between shards
    mg.strokeStyle = mg.fillStyle; mg.lineWidth = 1.0 / dpr * 1.5; mg.stroke();
    shardInfo.push({ nx, ny, d, inCore });
  });

  // ---- crack overlay layers
  const [base, g] = mk(), [lit, lg] = mk();
  const px = 1 / dpr;
  const path = (ctx, pts, close) => { ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]); if (close) ctx.closePath(); };
  // crack width in CSS px: physical-pixel thin. dpr 3 -> 1 physical px = 0.33 css
  const cracks = F.cracks.map((c) => ({ pts: c.pts, w: c.w, kind: c.kind }));

  // light direction for the bevel (from upper-left): the rear-wall reflection sits toward the light, the TIR shadow away from it
  const LX = -0.55, LY = -0.83;
  // Glass thickness ~0.5-0.8 mm: the crack is a wall through the glass, so we see the top-surface hairline and,
  // slightly offset by parallax/refraction through the pane, the rear-surface edge. Offset is in CSS px.
  const drawCracks = (ctx, litPass) => {
    ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
    const hp = Math.max(px, 0.34);                 // ~1 physical pixel in CSS px
    for (const c of cracks) {
      const major = c.kind === 'primary' || c.kind === 'branch';
      const crater = c.kind === 'crater';
      const wmul = major ? 1 : c.kind === 'hoop' ? 0.82 : 0.62;
      const off = major ? 1.15 : 0.8;               // rear-wall offset (css px)
      // 1) dark TIR shadow bevel, opposite the light, hugging the top hairline
      if (!litPass) {
        ctx.save(); ctx.translate(-LX * hp * 1.1, -LY * hp * 1.1);
        path(ctx, c.pts, c.close); ctx.strokeStyle = 'rgba(0,2,7,' + ((crater ? 0.35 : 0.5) * wmul) + ')'; ctx.lineWidth = hp * (major ? 1.9 : 1.5); ctx.stroke();
        ctx.restore();
      }
      // 2) internal-reflection ribbon between the two walls (very faint silver-blue band)
      ctx.save(); ctx.translate(LX * off * 0.5, LY * off * 0.5);
      path(ctx, c.pts, c.close); ctx.strokeStyle = litPass ? 'rgba(200,220,255,' + (0.22 * wmul) + ')' : 'rgba(176,200,234,' + (0.09 * wmul) + ')'; ctx.lineWidth = off; ctx.stroke();
      ctx.restore();
      // 3) rear-surface edge: faint, slightly offset
      ctx.save(); ctx.translate(LX * off, LY * off);
      path(ctx, c.pts, c.close); ctx.strokeStyle = litPass ? 'rgba(220,234,255,' + (0.55 * wmul) + ')' : 'rgba(190,208,236,' + ((crater ? 0.16 : 0.3) * wmul) + ')'; ctx.lineWidth = hp * 0.8; ctx.stroke();
      ctx.restore();
      // 4) top-surface hairline, razor sharp
      path(ctx, c.pts, c.close); ctx.strokeStyle = litPass ? 'rgba(255,255,255,' + (0.95 * wmul) + ')' : 'rgba(226,236,250,' + ((major ? 0.72 : crater ? 0.4 : 0.56) * wmul) + ')'; ctx.lineWidth = hp * (major ? 0.95 : 0.75); ctx.stroke();
    }
  };
  drawCracks(g, false);
  drawCracks(lg, true);

  // specular hot-spots along angled facets of major cracks: short bright dashes where a facet catches the light
  let hs = 7;
  const hr = () => { hs = (hs * 1103515245 + 12345) >>> 0; return hs / 4294967296; };
  for (const c of F.cracks) {
    if (c.kind === 'hoop' && hr() < 0.5) continue;
    for (let i = 1; i < c.pts.length; i++) {
      if (hr() > 0.10) continue;
      const [x0, y0] = c.pts[i - 1], [x1, y1] = c.pts[i];
      const f0 = hr() * 0.5, f1 = Math.min(1, f0 + 0.3 + hr() * 0.5);
      const a0 = [x0 + (x1 - x0) * f0, y0 + (y1 - y0) * f0], a1 = [x0 + (x1 - x0) * f1, y0 + (y1 - y0) * f1];
      g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = Math.max(px, 0.34) * 1.1; g.beginPath(); g.moveTo(a0[0], a0[1]); g.lineTo(a1[0], a1[1]); g.stroke();
      lg.strokeStyle = 'rgba(255,255,255,1)'; lg.lineWidth = Math.max(px, 0.34) * 2.2; lg.beginPath(); lg.moveTo(a0[0], a0[1]); lg.lineTo(a1[0], a1[1]); lg.stroke();
    }
  }

  // hairline micro-crazing (sub-pixel, faint)
  for (const h of F.hairs) {
    for (const [ctx, col, lw] of [[g, 'rgba(215,228,248,0.42)', Math.max(px, 0.3) * 0.8], [lg, 'rgba(240,246,255,0.8)', Math.max(px, 0.3) * 1.0]]) {
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(h[0][0] + 0.4, h[0][1] + 0.5); ctx.lineTo(h[1][0] + 0.4, h[1][1] + 0.5); ctx.strokeStyle = 'rgba(0,2,6,0.35)'; if (ctx === g) ctx.stroke();
      ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(h[0][0], h[0][1]); for (let k = 1; k < h.length; k++) ctx.lineTo(h[k][0], h[k][1]); ctx.stroke();
    }
  }

  // pulverised crater: crushed, powdery, micro-faceted crystalline chips (irregular, not a glow disc)
  const cr = F.coreR;
  // irregular crushed outline, bigger than the crater polygon, lumpy
  const blob = []; { let sd = 99 + Math.round(cx * 3 + cy); const rr = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return sd / 4294967296; };
    const nb = 26; const ph = rr() * TAU; for (let k = 0; k < nb; k++) { const an = k / nb * TAU; const rad = cr * (1.25 + 0.28 * Math.sin(an * 3 + ph) + 0.18 * Math.sin(an * 7 + ph * 2) + (rr() - 0.5) * 0.35); blob.push([cx + Math.cos(an) * rad, cy + Math.sin(an) * rad * 0.92]); } }
  for (const ctx of [g, lg]) {
    const lit2 = ctx !== g;
    ctx.save(); path(ctx, blob, true); ctx.clip();
    // crushed glass scatters light: milky base, denser toward the centre, fading irregularly
    const grd = ctx.createRadialGradient(cx, cy, 0, cx, cy, cr * 1.7);
    grd.addColorStop(0, lit2 ? 'rgba(240,246,255,0.62)' : 'rgba(214,226,244,0.40)');
    grd.addColorStop(0.55, lit2 ? 'rgba(220,232,250,0.34)' : 'rgba(196,210,234,0.22)');
    grd.addColorStop(1, 'rgba(190,205,230,0)');
    ctx.fillStyle = grd; ctx.fillRect(cx - cr * 3, cy - cr * 3, cr * 6, cr * 6);
    for (const ch of F.chips) {
      // dark facet gap on the lower-right side of each chip (depth)
      ctx.fillStyle = lit2 ? 'rgba(30,40,60,0.22)' : 'rgba(2,4,9,' + (0.3 + 0.3 * ch.b) + ')';
      path(ctx, ch.poly.map(([x, y]) => [x + 0.3, y + 0.4])); ctx.closePath(); ctx.fill();
      const v = ch.b; const al = lit2 ? 0.6 + 0.4 * v : 0.38 + 0.58 * v;
      ctx.fillStyle = 'rgba(' + Math.round(222 + 33 * v) + ',' + Math.round(231 + 24 * v) + ',255,' + al + ')';
      path(ctx, ch.poly); ctx.closePath(); ctx.fill();
    }
    for (const f of F.flakes) { ctx.fillStyle = 'rgba(255,255,255,' + ((lit2 ? 0.7 : 0.45) + 0.4 * f.b) + ')'; ctx.fillRect(f.x, f.y, f.s * 0.8, f.s * 0.8); }
    ctx.restore();
  }
  return { base, lit, map: mapC, faces: faces.length };
}

export class GlassLayer {
  constructor(canvas) { this.canvas = canvas; this.ctx = canvas.getContext('2d'); this.items = []; this.W = 1; this.H = 1; this.dpr = 1; this.enabled = true; this.version = 0; this.gpuDirty = true; }
  resize(W, H, dpr) {
    this.W = W; this.H = H; this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(W * dpr)); this.canvas.height = Math.max(1, Math.round(H * dpr));
    for (const it of this.items) Object.assign(it, renderAll(it.F, W, H, dpr));
    this.gpuDirty = true;
  }
  add(rng, x, y, now) {
    const t0 = performance.now();
    const F = makeFracture(rng, x, y, this.W, this.H);
    const it = { F, x, y, born: now, ...renderAll(F, this.W, this.H, this.dpr) };
    it.buildMs = performance.now() - t0;
    this.items.push(it);
    while (this.items.length > 2) this.items.shift();
    this.gpuDirty = true;
    return it;
  }
  // full visibility for 20 s, then smooth fade over 2.8 s
  static alpha(age) {
    if (age < 0) return 0;
    const grow = smooth(0, PROP, age);
    if (age < 20) return grow;
    return grow * (1 - smooth(20, 22.8, age));
  }
  get active() { return this.items.length > 0; }
  state(now) { return this.items.map((it) => ({ x: it.x, y: it.y, age: +(now - it.born).toFixed(2), alpha: +GlassLayer.alpha(now - it.born).toFixed(3), faces: it.faces, buildMs: Math.round(it.buildMs || 0) })); }
  // newest live fracture drives the refraction map
  top(now) { for (let i = this.items.length - 1; i >= 0; i--) { const it = this.items[i]; if (now - it.born <= 22.9) return it; } return null; }
  // GPU state for the composite shader: { map, alpha, radius (css px), x, y, dirty }
  gpuState(now) {
    if (!this.enabled) return { alpha: 0 };
    const it = this.top(now); if (!it) return { alpha: 0 };
    const age = now - it.born, a = GlassLayer.alpha(age);
    const radius = age < PROP ? 10 + Math.hypot(this.W, this.H) * 1.05 * (age / PROP) : 1e5;
    return { map: it.map, alpha: a, radius, x: it.x, y: it.y, it };
  }
  draw(now, flash) {
    const g = this.ctx, dpr = this.dpr;
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.enabled) return;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i], age = now - it.born;
      if (age > 22.9) { this.items.splice(i, 1); this.gpuDirty = true; continue; }
      const a = GlassLayer.alpha(age); if (a <= 0.002) continue;
      let clip = null;
      if (age < PROP) { clip = 10 + Math.hypot(this.W, this.H) * 1.05 * (age / PROP); }
      const paint = () => {
        g.globalCompositeOperation = 'source-over'; g.globalAlpha = a;
        g.drawImage(it.base, 0, 0);
        const fl = clamp(flash, 0, 1.5);
        if (fl > 0.01) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = a * Math.min(1, fl * 0.9); g.drawImage(it.lit, 0, 0); }
      };
      if (clip) { g.save(); g.beginPath(); g.arc(it.x * dpr, it.y * dpr, clip * dpr, 0, TAU); g.clip(); paint(); g.restore(); }
      else paint();
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }
}
