// Grid path planning: obstacle inflation, A* with clearance cost, line-of-sight smoothing, right-hand lane offset.
export class Nav {
  constructor(base) {
    Object.assign(this, base);
    this.layers = {};
  }
  inflate(r) {
    if (this.layers[r]) return this.layers[r];
    const { GX, GZ, grid, RES } = this, k = Math.ceil(r / RES), out = new Uint8Array(GX * GZ), cost = new Uint8Array(GX * GZ);
    const offs = []; for (let dz = -k - 3; dz <= k + 3; dz++) for (let dx = -k - 3; dx <= k + 3; dx++) offs.push([dx, dz, Math.hypot(dx, dz)]);
    for (let j = 0; j < GZ; j++) for (let i = 0; i < GX; i++) {
      if (!grid[j * GX + i]) continue;
      for (const [dx, dz, d] of offs) {
        const x = i + dx, z = j + dz; if (x < 0 || z < 0 || x >= GX || z >= GZ) continue;
        const id = z * GX + x;
        if (d <= k) out[id] = 1; else if (d <= k + 3) cost[id] = Math.max(cost[id], 4 - (d - k));
      }
    }
    return (this.layers[r] = { block: out, cost });
  }
  cell(x, z) { return [Math.floor((x - this.x0) / this.RES), Math.floor((z - this.z0) / this.RES)]; }
  world(i, j) { return [this.x0 + (i + 0.5) * this.RES, this.z0 + (j + 0.5) * this.RES]; }
  free(L, i, j) { return i >= 0 && j >= 0 && i < this.GX && j < this.GZ && !L.block[j * this.GX + i]; }
  nearestFree(L, i, j) {
    if (this.free(L, i, j)) return [i, j];
    for (let r = 1; r < 30; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      if (this.free(L, i + dx, j + dz)) return [i + dx, j + dz];
    }
    return [i, j];
  }
  // extra: list of [x,z,r] temporary circular obstacles
  plan(ax, az, bx, bz, radius = 0.42, extra = null) {
    const base = this.inflate(radius);
    let L = base;
    if (extra && extra.length) {
      const blk = base.block.slice();
      for (const [x, z, r] of extra) { const [ci, cj] = this.cell(x, z), k = Math.ceil((r + radius) / this.RES); for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++) { if (dx * dx + dz * dz > k * k) continue; const i = ci + dx, j = cj + dz; if (i >= 0 && j >= 0 && i < this.GX && j < this.GZ) blk[j * this.GX + i] = 1; } }
      L = { block: blk, cost: base.cost };
    }
    const { GX, GZ } = this;
    let [si, sj] = this.nearestFree(L, ...this.cell(ax, az)); const [gi, gj] = this.nearestFree(L, ...this.cell(bx, bz));
    const N = GX * GZ, g = new Float32Array(N).fill(Infinity), came = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const heap = [], push = (id, f) => { heap.push([f, id]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const h = (i, j) => { const dx = Math.abs(i - gi), dz = Math.abs(j - gj); return (dx + dz) + (1.4142 - 2) * Math.min(dx, dz); };
    const s = sj * GX + si, goal = gj * GX + gi; g[s] = 0; push(s, h(si, sj));
    const D8 = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]];
    let found = false, it = 0;
    while (heap.length && it++ < 400000) {
      const [, id] = pop(); if (closed[id]) continue; closed[id] = 1;
      if (id === goal) { found = true; break; }
      const i = id % GX, j = (id / GX) | 0;
      for (const [dx, dz, c] of D8) {
        const ni = i + dx, nj = j + dz; if (!this.free(L, ni, nj)) continue;
        if (dx && dz && (!this.free(L, i + dx, j) || !this.free(L, i, j + dz))) continue;
        const nid = nj * GX + ni; if (closed[nid]) continue;
        const ng = g[id] + c * (1 + 0.6 * L.cost[nid]);
        if (ng < g[nid]) { g[nid] = ng; came[nid] = id; push(nid, ng + h(ni, nj)); }
      }
    }
    if (!found) return null;
    const cells = []; for (let c = goal; c !== -1; c = came[c]) cells.push(c); cells.reverse();
    // line-of-sight smoothing on the inflated grid
    const pts = cells.map(c => [c % GX, (c / GX) | 0]);
    const los = (a, b) => { let [x0, y0] = a; const [x1, y1] = b; const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1; let e = dx - dy; for (;;) { if (!this.free(L, x0, y0) || L.cost[y0 * GX + x0] >= 3) return false; if (x0 === x1 && y0 === y1) return true; const e2 = 2 * e; if (e2 > -dy) { e -= dy; x0 += sx; } if (e2 < dx) { e += dx; y0 += sy; } } };
    const out = [pts[0]]; let k = 0;
    while (k < pts.length - 1) { let m = pts.length - 1; while (m > k + 1 && !los(pts[k], pts[m])) m--; out.push(pts[m]); k = m; }
    let path = out.map(([i, j]) => this.world(i, j));
    path[0] = [ax, az]; path[path.length - 1] = [bx, bz];
    // densify, then shift long open segments to the right-hand lane so two Droplets pass each other
    const dense = [];
    for (let i = 0; i < path.length - 1; i++) { const [x0, z0] = path[i], [x1, z1] = path[i + 1], d = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(d / 0.5)); for (let s = 0; s < n; s++) dense.push([x0 + (x1 - x0) * s / n, z0 + (z1 - z0) * s / n, d]); }
    dense.push([bx, bz, 0]);
    const lane = radius > 0.35 ? 0.4 : 0;
    if (lane) for (let i = 2; i < dense.length - 3; i++) {
      const [x0, z0] = dense[i - 1], [x1, z1] = dense[i + 1]; const len = Math.hypot(x1 - x0, z1 - z0) || 1; const fx = (x1 - x0) / len, fz = (z1 - z0) / len;
      const rx = -fz, rz = fx; const ox = dense[i][0] + rx * lane, oz = dense[i][1] + rz * lane;
      const [ci, cj] = this.cell(ox, oz); if (this.free(L, ci, cj) && L.cost[cj * GX + ci] < 2 && dense[i][2] > 3) { dense[i][0] = ox; dense[i][1] = oz; }
    }
    // smooth the lane changes
    for (let pass = 0; pass < 2; pass++) for (let i = 1; i < dense.length - 1; i++) { dense[i][0] = (dense[i - 1][0] + 2 * dense[i][0] + dense[i + 1][0]) / 4; dense[i][1] = (dense[i - 1][1] + 2 * dense[i][1] + dense[i + 1][1]) / 4; }
    return dense.map(p => [p[0], p[1]]);
  }
}
