// Grid A* over the walkable floor (ported from the legacy office.js POC).
// Built once from a Walkability; findPath returns smoothed waypoints in pixels.

export class NavGrid {
  constructor(walk, cell = 8) {
    this.cell = cell;
    this.cols = Math.ceil(walk.width / cell);
    this.rows = Math.ceil(walk.height / cell);
    this.grid = new Uint8Array(this.cols * this.rows);
    for (let r = 0; r < this.rows; r++)
      for (let c = 0; c < this.cols; c++)
        this.grid[r * this.cols + c] = walk.isWalkable((c + 0.5) * cell, (r + 0.5) * cell) ? 1 : 0;
  }

  free(c, r) {
    return c >= 0 && r >= 0 && c < this.cols && r < this.rows && this.grid[r * this.cols + c] === 1;
  }

  centre(i) {
    return { x: ((i % this.cols) + 0.5) * this.cell, y: (Math.floor(i / this.cols) + 0.5) * this.cell };
  }

  nearestFree(x, y) {
    let best = -1, bestD = Infinity;
    for (let i = 0; i < this.grid.length; i++) {
      if (!this.grid[i]) continue;
      const p = this.centre(i);
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  /** Waypoints from `from` to `to` (both {x, y}), or null when unreachable. */
  findPath(from, to) {
    const { cols, grid } = this;
    const start = this.nearestFree(from.x, from.y);
    const goal = this.nearestFree(to.x, to.y);
    if (start < 0 || goal < 0) return null;
    const cost = new Float64Array(grid.length).fill(Infinity);
    const prev = new Int32Array(grid.length).fill(-1);
    const done = new Uint8Array(grid.length);
    const gc = goal % cols, gr = Math.floor(goal / cols);
    const guess = (i) => Math.hypot((i % cols) - gc, Math.floor(i / cols) - gr);
    const open = new MinHeap();
    open.push(guess(start), start);
    cost[start] = 0;
    while (open.size) {
      const cur = open.pop();
      if (cur === goal) break;
      if (done[cur]) continue;
      done[cur] = 1;
      const c = cur % cols, r = Math.floor(cur / cols);
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          if ((!dr && !dc) || !this.free(c + dc, r + dr)) continue;
          if (dr && dc && (!this.free(c + dc, r) || !this.free(c, r + dr))) continue; // no corner cutting
          const n = (r + dr) * cols + c + dc;
          const g = cost[cur] + (dr && dc ? Math.SQRT2 : 1);
          if (g < cost[n]) { cost[n] = g; prev[n] = cur; open.push(g + guess(n), n); }
        }
    }
    if (goal !== start && prev[goal] === -1) return null;
    const cells = [];
    for (let i = goal; i !== -1; i = prev[i]) cells.push(this.centre(i));
    return this.smooth(cells.reverse());
  }

  clearLine(a, b) {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 3);
    for (let i = 0; i <= steps; i++) {
      const t = steps ? i / steps : 0;
      if (!this.free(Math.floor((a.x + (b.x - a.x) * t) / this.cell),
                     Math.floor((a.y + (b.y - a.y) * t) / this.cell))) return false;
    }
    return true;
  }

  /** Drop waypoints that a straight walk can skip. */
  smooth(points) {
    const out = [points[0]];
    let i = 0;
    while (i < points.length - 1) {
      let j = points.length - 1;
      while (j > i + 1 && !this.clearLine(points[i], points[j])) j--;
      out.push(points[j]);
      i = j;
    }
    return out;
  }
}

class MinHeap {
  constructor() { this.items = []; }
  get size() { return this.items.length; }
  push(priority, value) {
    const a = this.items;
    let i = a.push([priority, value]) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= priority) break;
      a[i] = a[p]; i = p;
    }
    a[i] = [priority, value];
  }
  pop() {
    const a = this.items;
    const top = a[0], last = a.pop();
    if (a.length) {
      let i = 0;
      for (;;) {
        let k = 2 * i + 1;
        if (k >= a.length) break;
        if (k + 1 < a.length && a[k + 1][0] < a[k][0]) k++;
        if (a[k][0] >= last[0]) break;
        a[i] = a[k]; i = k;
      }
      a[i] = last;
    }
    return top[1];
  }
}
