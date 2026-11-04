/** Grid path-finding for the 2D office: A* on a walkability grid, then string-pulled. */
import { FURNITURE, type Rect, WALLS, WORLD } from './layout';

export interface Pt {
  x: number;
  y: number;
}

export const CELL = 10;
/** Clearance kept from walls and furniture (≈ a walker's radius). */
export const CLEARANCE = 11;

export class NavGrid {
  readonly cols: number;
  readonly rows: number;
  /** 1 = blocked. */
  readonly blocked: Uint8Array;

  constructor(obstacles: Rect[], width = WORLD.w, height = WORLD.h, clearance = CLEARANCE) {
    this.cols = Math.ceil(width / CELL);
    this.rows = Math.ceil(height / CELL);
    this.blocked = new Uint8Array(this.cols * this.rows);
    for (const r of obstacles) {
      const x0 = Math.max(0, Math.floor((r.x - clearance) / CELL));
      const x1 = Math.min(this.cols - 1, Math.floor((r.x + r.w + clearance) / CELL));
      const y0 = Math.max(0, Math.floor((r.y - clearance) / CELL));
      const y1 = Math.min(this.rows - 1, Math.floor((r.y + r.h + clearance) / CELL));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          // Cell centre must be clear of the inflated rect.
          const cx = (x + 0.5) * CELL;
          const cy = (y + 0.5) * CELL;
          if (cx > r.x - clearance && cx < r.x + r.w + clearance && cy > r.y - clearance && cy < r.y + r.h + clearance) {
            this.blocked[y * this.cols + x] = 1;
          }
        }
      }
    }
  }

  cellOf(p: Pt): [number, number] {
    return [Math.min(this.cols - 1, Math.max(0, Math.floor(p.x / CELL))), Math.min(this.rows - 1, Math.max(0, Math.floor(p.y / CELL)))];
  }

  walkable(cx: number, cy: number): boolean {
    return cx >= 0 && cy >= 0 && cx < this.cols && cy < this.rows && !this.blocked[cy * this.cols + cx];
  }

  walkablePt(p: Pt): boolean {
    const [cx, cy] = this.cellOf(p);
    return this.walkable(cx, cy);
  }

  /** Nearest walkable cell (spiral search), for points that sit inside an inflated obstacle. */
  nearestWalkable(p: Pt): [number, number] | null {
    const [sx, sy] = this.cellOf(p);
    if (this.walkable(sx, sy)) return [sx, sy];
    for (let r = 1; r < 12; r++) {
      let best: [number, number] | null = null;
      let bestD = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || !this.walkable(sx + dx, sy + dy)) continue;
          const d = dx * dx + dy * dy;
          if (d < bestD) {
            bestD = d;
            best = [sx + dx, sy + dy];
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  /** Straight segment stays on walkable cells (sampled at half-cell steps). */
  lineOfSight(a: Pt, b: Pt): boolean {
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(dist / (CELL / 2)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const [cx, cy] = this.cellOf({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      if (!this.walkable(cx, cy)) return false;
    }
    return true;
  }

  /** Waypoints from `from` to `to` (excluding `from`, ending exactly at `to`), or null if unreachable. */
  findPath(from: Pt, to: Pt): Pt[] | null {
    const start = this.nearestWalkable(from);
    const goal = this.nearestWalkable(to);
    if (!start || !goal) return null;
    const { cols } = this;
    const startIdx = start[1] * cols + start[0];
    const goalIdx = goal[1] * cols + goal[0];
    if (startIdx === goalIdx) return [to];

    const g = new Float32Array(this.blocked.length).fill(Infinity);
    const came = new Int32Array(this.blocked.length).fill(-1);
    const closed = new Uint8Array(this.blocked.length);
    const heap = new MinHeap();
    const h = (idx: number) => {
      const dx = Math.abs((idx % cols) - goal[0]);
      const dy = Math.abs(Math.floor(idx / cols) - goal[1]);
      return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
    };
    g[startIdx] = 0;
    heap.push(startIdx, h(startIdx));
    const dirs = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, Math.SQRT2],
      [1, -1, Math.SQRT2],
      [-1, 1, Math.SQRT2],
      [-1, -1, Math.SQRT2],
    ];
    let found = false;
    while (heap.size) {
      const cur = heap.pop();
      if (cur === goalIdx) {
        found = true;
        break;
      }
      if (closed[cur]) continue;
      closed[cur] = 1;
      const cx = cur % cols;
      const cy = Math.floor(cur / cols);
      for (const [dx, dy, cost] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.walkable(nx, ny)) continue;
        // No corner cutting through blocked cells.
        if (dx && dy && (!this.walkable(cx + dx, cy) || !this.walkable(cx, cy + dy))) continue;
        const ni = ny * cols + nx;
        const ng = g[cur] + cost;
        if (ng < g[ni]) {
          g[ni] = ng;
          came[ni] = cur;
          heap.push(ni, ng + h(ni));
        }
      }
    }
    if (!found) return null;

    const cells: Pt[] = [];
    for (let i = goalIdx; i !== -1; i = came[i]) cells.push({ x: ((i % cols) + 0.5) * CELL, y: (Math.floor(i / cols) + 0.5) * CELL });
    cells.reverse();
    cells[cells.length - 1] = { ...to };
    return this.smooth(from, cells);
  }

  /** String pulling: skip waypoints that are directly visible. */
  private smooth(from: Pt, cells: Pt[]): Pt[] {
    const out: Pt[] = [];
    let anchor = from;
    let i = 0;
    while (i < cells.length) {
      let j = cells.length - 1;
      while (j > i && !this.lineOfSight(anchor, cells[j])) j--;
      out.push(cells[j]);
      anchor = cells[j];
      i = j + 1;
    }
    return out;
  }
}

class MinHeap {
  private items: number[] = [];
  private keys: number[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: number, key: number): void {
    const { items, keys } = this;
    items.push(item);
    keys.push(key);
    let i = items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= keys[i]) break;
      [items[p], items[i]] = [items[i], items[p]];
      [keys[p], keys[i]] = [keys[i], keys[p]];
      i = p;
    }
  }

  pop(): number {
    const { items, keys } = this;
    const top = items[0];
    const lastItem = items.pop()!;
    const lastKey = keys.pop()!;
    if (items.length) {
      items[0] = lastItem;
      keys[0] = lastKey;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < items.length && keys[l] < keys[m]) m = l;
        if (r < items.length && keys[r] < keys[m]) m = r;
        if (m === i) break;
        [items[m], items[i]] = [items[i], items[m]];
        [keys[m], keys[i]] = [keys[i], keys[m]];
        i = m;
      }
    }
    return top;
  }
}

let shared: NavGrid | null = null;

/** The office grid: walls and solid furniture are obstacles. */
export function officeGrid(): NavGrid {
  shared ??= new NavGrid([...WALLS, ...FURNITURE.filter((f) => f.solid)]);
  return shared;
}
