// Lightning geometry: recursive midpoint displacement with forking branches.
// Coordinates are CSS pixels, y down. Each segment carries an arrival time t (0..1)
// so the stepped leader can creep down before the return stroke.
export function makeBolt(rng, x0, y0, x1, y1, o = {}) {
  const segs = [];
  const width = o.width || 1.6, branchy = o.branchy ?? 1, maxDepth = o.maxDepth ?? 3;
  function displace(ax, ay, bx, by, rough, iters) {
    let pts = [ax, ay, bx, by];
    let disp = Math.hypot(bx - ax, by - ay) * rough;
    for (let k = 0; k < iters; k++) {
      const np = [];
      for (let i = 0; i < pts.length - 2; i += 2) {
        const px = pts[i], py = pts[i + 1], qx = pts[i + 2], qy = pts[i + 3];
        const dx = qx - px, dy = qy - py, l = Math.hypot(dx, dy) || 1;
        const off = (rng() * 2 - 1) * disp;
        // occasional sharp kink, like real tortuous channels
        const kink = rng() < 0.08 ? (rng() * 2 - 1) * disp * 1.2 : 0;
        np.push(px, py, (px + qx) / 2 - dy / l * (off + kink), (py + qy) / 2 + dx / l * (off + kink));
      }
      np.push(pts[pts.length - 2], pts[pts.length - 1]);
      pts = np;
      disp *= 0.48 + rng() * 0.1;
    }
    return pts;
  }
  function channel(ax, ay, bx, by, w, inten, depth, tA, tB, isMain) {
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 3) return;
    const iters = Math.max(2, Math.min(9, Math.round(Math.log2(len / 3))));
    const pts = displace(ax, ay, bx, by, 0.13 + rng() * 0.07, iters);
    const n = pts.length / 2 - 1;
    const cum = [0];
    for (let i = 0; i < n; i++) cum.push(cum[i] + Math.hypot(pts[2 * i + 2] - pts[2 * i], pts[2 * i + 3] - pts[2 * i + 1]));
    const total = cum[n] || 1;
    const dirx = (bx - ax) / len, diry = (by - ay) / len;
    const pBranch = (depth === 0 ? 0.042 : depth === 1 ? 0.022 : 0.015) * branchy;
    for (let i = 0; i < n; i++) {
      const f0 = cum[i] / total;
      const taper = isMain ? 1 : Math.pow(1 - f0, 0.9);
      const ww = w * (isMain ? 0.8 + 0.2 * (1 - f0) : 0.3 + 0.7 * taper);
      let ii = inten * taper;
      if (isMain && o.emerge !== false) ii *= Math.min(1, 0.15 + f0 * 7); // emerges from the cloud base
      segs.push([pts[2 * i], pts[2 * i + 1], pts[2 * i + 2], pts[2 * i + 3], ww, ii, tA + (tB - tA) * f0, isMain ? 1 : 0]);
      if (depth < maxDepth && f0 > 0.04 && f0 < 0.88 && rng() < pBranch) {
        const ang = (rng() < 0.5 ? -1 : 1) * (0.25 + rng() * 0.65);
        const c = Math.cos(ang), s = Math.sin(ang);
        const ndx = dirx * c - diry * s, ndy = dirx * s + diry * c;
        const bl = len * (1 - f0) * (0.2 + rng() * 0.45) * (depth === 0 ? 1 : 0.75);
        const sx = pts[2 * i], sy = pts[2 * i + 1];
        const ts = tA + (tB - tA) * f0;
        channel(sx, sy, sx + ndx * bl, sy + ndy * bl, w * 0.55, inten * (0.4 + rng() * 0.25), depth + 1,
          ts, ts + (tB - tA) * (bl / len) * 1.4, false);
      }
    }
  }
  channel(x0, y0, x1, y1, width, 1, 0, 0, 1, true);
  return segs;
}
