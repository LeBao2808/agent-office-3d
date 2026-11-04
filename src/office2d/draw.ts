/** Canvas 2D drawing for the office floor plan: floors, walls, furniture and people. */
import { DOORS, type Floor, type Furniture, ROOMS, type Room, WALLS, WORLD } from './layout';
import type { Walker } from './sim';

type Ctx = CanvasRenderingContext2D;

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

function fillRR(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string, lw = 1.5): void {
  rr(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

function circle(ctx: Ctx, x: number, y: number, r: number, fill: string, stroke?: string, lw = 1.5): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

/** A soft drop shadow under furniture (offset south-east, like light from the north-west windows). */
function shadow(ctx: Ctx, x: number, y: number, w: number, h: number, r = 6): void {
  fillRR(ctx, x + 4, y + 5, w, h, r, 'rgba(0,0,0,0.28)');
}

// ------------------------------------------------------------------ floors

function tile(size: number, paint: (c: Ctx, s: number) => void): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  paint(c.getContext('2d')!, size);
  return c;
}

const FLOOR_TILES: Record<Floor, () => HTMLCanvasElement> = {
  carpet: () =>
    tile(40, (c, s) => {
      c.fillStyle = '#26314a';
      c.fillRect(0, 0, s, s);
      c.fillStyle = '#2a3652';
      c.fillRect(0, 0, s / 2, s / 2);
      c.fillRect(s / 2, s / 2, s / 2, s / 2);
      c.strokeStyle = 'rgba(0,0,0,0.18)';
      c.strokeRect(0.5, 0.5, s - 1, s - 1);
    }),
  wood: () =>
    tile(96, (c, s) => {
      const tones = ['#4a3a30', '#45362d', '#4f3e33', '#423329'];
      for (let row = 0; row < 6; row++) {
        const y = row * 16;
        const off = (row % 2) * 40;
        for (let x = -off; x < s; x += 80) {
          c.fillStyle = tones[(row + Math.floor((x + off) / 80)) % tones.length];
          c.fillRect(x, y, 80, 16);
          c.fillStyle = 'rgba(0,0,0,0.25)';
          c.fillRect(x, y, 1, 16);
        }
        c.fillStyle = 'rgba(0,0,0,0.3)';
        c.fillRect(0, y + 15, s, 1);
      }
    }),
  raised: () =>
    tile(30, (c, s) => {
      c.fillStyle = '#1e2834';
      c.fillRect(0, 0, s, s);
      c.strokeStyle = '#2c394a';
      c.lineWidth = 2;
      c.strokeRect(1, 1, s - 2, s - 2);
      c.fillStyle = '#2a3646';
      for (let i = 7; i < s; i += 8) for (let j = 7; j < s; j += 8) c.fillRect(i, j, 2, 2);
    }),
  marble: () =>
    tile(120, (c, s) => {
      c.fillStyle = '#343a47';
      c.fillRect(0, 0, s, s);
      c.strokeStyle = 'rgba(255,255,255,0.06)';
      c.lineWidth = 1.2;
      for (let i = 0; i < 5; i++) {
        c.beginPath();
        c.moveTo(i * 30 - 20, 0);
        c.bezierCurveTo(i * 30 + 10, s * 0.3, i * 30 - 15, s * 0.7, i * 30 + 25, s);
        c.stroke();
      }
      c.strokeStyle = 'rgba(0,0,0,0.25)';
      c.strokeRect(0.5, 0.5, s / 2, s / 2);
      c.strokeRect(s / 2 + 0.5, s / 2 + 0.5, s / 2, s / 2);
    }),
  corridor: () =>
    tile(60, (c, s) => {
      c.fillStyle = '#2b3140';
      c.fillRect(0, 0, s, s);
      c.fillStyle = 'rgba(255,255,255,0.03)';
      c.fillRect(0, 0, s, s / 2);
      c.strokeStyle = 'rgba(0,0,0,0.25)';
      c.strokeRect(0.5, 0.5, s - 1, s - 1);
    }),
  epoxy: () =>
    tile(64, (c, s) => {
      c.fillStyle = '#1d3135';
      c.fillRect(0, 0, s, s);
      let seed = 11;
      for (let i = 0; i < 60; i++) {
        seed = (seed * 16807) % 2147483647;
        const x = seed % s;
        seed = (seed * 16807) % 2147483647;
        const y = seed % s;
        c.fillStyle = i % 2 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.15)';
        c.fillRect(x, y, 2, 2);
      }
    }),
  rug: () =>
    tile(48, (c, s) => {
      c.fillStyle = '#382a3c';
      c.fillRect(0, 0, s, s);
      c.strokeStyle = 'rgba(255,190,120,0.08)';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(s / 2, 4);
      c.lineTo(s - 4, s / 2);
      c.lineTo(s / 2, s - 4);
      c.lineTo(4, s / 2);
      c.closePath();
      c.stroke();
    }),
  checker: () =>
    tile(40, (c, s) => {
      c.fillStyle = '#3a3c43';
      c.fillRect(0, 0, s, s);
      c.fillStyle = '#2c2e34';
      c.fillRect(0, 0, s / 2, s / 2);
      c.fillRect(s / 2, s / 2, s / 2, s / 2);
    }),
};

export class Painter {
  private patterns = new Map<Floor, CanvasPattern>();

  constructor(private readonly ctx: Ctx) {}

  private pattern(floor: Floor): CanvasPattern {
    let p = this.patterns.get(floor);
    if (!p) {
      p = this.ctx.createPattern(FLOOR_TILES[floor](), 'repeat')!;
      this.patterns.set(floor, p);
    }
    return p;
  }

  /** Grounds outside, floors, room names. */
  floors(): void {
    const { ctx } = this;
    ctx.fillStyle = '#0a0e18';
    ctx.fillRect(-2000, -2000, WORLD.w + 4000, WORLD.h + 4000);
    // Pavement and the street in front of the entrance.
    ctx.fillStyle = '#151a26';
    ctx.fillRect(-140, 20, 170, WORLD.h - 40);
    ctx.fillStyle = '#1c2230';
    ctx.fillRect(-200, 590, 240, 100);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.setLineDash([14, 14]);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-170, 20);
    ctx.lineTo(-170, WORLD.h - 20);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const room of ROOMS) {
      ctx.fillStyle = this.pattern(room.floor);
      ctx.fillRect(room.x, room.y, room.w, room.h);
    }
    // Entrance mat.
    fillRR(ctx, 46, 606, 34, 68, 4, '#202634', 'rgba(255,255,255,0.08)');
  }

  roomLabels(): void {
    const { ctx } = this;
    ctx.font = '700 17px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'top';
    for (const room of ROOMS) {
      if (room.id === 'corridor') continue;
      const pos = labelPos(room);
      ctx.fillStyle = 'rgba(230,235,245,0.55)';
      ctx.fillText(room.name.toUpperCase(), pos.x, pos.y);
    }
  }

  walls(): void {
    const { ctx } = this;
    for (const w of WALLS) {
      if (w.glass) {
        ctx.fillStyle = 'rgba(140,200,255,0.28)';
        ctx.fillRect(w.x + 3, w.y, w.w - 6 > 0 ? w.w - 6 : w.w, w.h);
        ctx.strokeStyle = 'rgba(180,220,255,0.7)';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(w.x + 3.5, w.y + 0.5, Math.max(1, w.w - 7), w.h - 1);
      } else {
        ctx.fillStyle = w.outer ? '#9aa6bb' : '#c3cbd9';
        ctx.fillRect(w.x, w.y, w.w, w.h);
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        if (w.w > w.h) ctx.fillRect(w.x, w.y, w.w, 2);
        else ctx.fillRect(w.x, w.y, 2, w.h);
      }
    }
    // Windows on the outer north and east walls.
    ctx.fillStyle = 'rgba(120,190,255,0.55)';
    for (let x = 80; x < 1740; x += 120) if (x < 360 || x > 400) ctx.fillRect(x, 37, 70, 6);
    for (let y = 80; y < 1060; y += 120) ctx.fillRect(1757, y, 6, 70);
    // Door swings.
    ctx.strokeStyle = 'rgba(200,210,230,0.35)';
    ctx.lineWidth = 1.2;
    for (const d of DOORS) {
      const half = d.width / 2;
      ctx.beginPath();
      if (d.axis === 'h') {
        ctx.moveTo(d.x - half, d.y);
        ctx.arc(d.x - half, d.y, d.width * 0.9, 0, Math.PI * 0.28);
      } else {
        ctx.moveTo(d.x, d.y - half);
        ctx.arc(d.x, d.y - half, d.width * 0.9, Math.PI * 0.5, Math.PI * 0.22, true);
      }
      ctx.stroke();
    }
  }

  // ---------------------------------------------------------------- furniture

  furniture(items: Furniture[], t: number, busyDesks: Set<string>, colors: Map<string, number>): void {
    for (const f of items) this.piece(f, t, busyDesks, colors);
  }

  private piece(f: Furniture, t: number, busy: Set<string>, colors: Map<string, number>): void {
    const { ctx } = this;
    const { x, y, w, h } = f;
    switch (f.kind) {
      case 'desk': {
        const color = hex(colors.get(f.owner ?? '') ?? 0x8899aa);
        const on = busy.has(f.owner ?? '');
        shadow(ctx, x, y, w, h);
        fillRR(ctx, x, y, w, h, 6, '#c9b59a', '#a8957b');
        // Owner colour strip, monitor, keyboard, mouse, mug, papers.
        ctx.fillStyle = color;
        ctx.fillRect(x + 6, y + h - 5, w - 12, 3);
        const mx = x + w / 2;
        fillRR(ctx, mx - 34, y + 8, 68, 9, 3, '#1b1f2a');
        fillRR(ctx, mx - 30, y + 10, 60, 5, 2, on ? color : '#2b3345');
        if (on) {
          ctx.fillStyle = 'rgba(255,255,255,0.7)';
          for (let i = 0; i < 4; i++) {
            const len = 8 + ((Math.sin(t * 3 + i * 1.7) + 1) * 8) | 0;
            ctx.fillRect(mx - 26 + i * 13, y + 11.5, Math.min(11, len * 0.5), 1.4);
          }
          // Screen glow on the desk.
          ctx.fillStyle = `rgba(${(colors.get(f.owner ?? '') ?? 0) >> 16},${((colors.get(f.owner ?? '') ?? 0) >> 8) & 255},${(colors.get(f.owner ?? '') ?? 0) & 255},0.16)`;
          ctx.beginPath();
          ctx.ellipse(mx, y + 26, 46, 18, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        fillRR(ctx, mx - 12, y + 18, 24, 4, 1, '#3a3f4b');
        fillRR(ctx, mx - 22, y + 33, 44, 12, 2, '#e9edf3', '#9aa3b2', 1);
        circle(ctx, mx + 32, y + 40, 4, '#e9edf3', '#9aa3b2', 1);
        circle(ctx, x + 16, y + 18, 6, '#f4f1ea', '#8b8070', 1.2);
        circle(ctx, x + 16, y + 18, 3.5, '#5a3b2a');
        ctx.save();
        ctx.translate(x + w - 26, y + 18);
        ctx.rotate(0.18);
        fillRR(ctx, -9, -11, 18, 23, 1, '#f7f7f2', 'rgba(0,0,0,0.25)', 0.8);
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        for (let i = 0; i < 4; i++) ctx.fillRect(-6, -7 + i * 5, 12, 1);
        ctx.restore();
        break;
      }
      case 'computerDesk': {
        shadow(ctx, x, y, w, h);
        fillRR(ctx, x, y, w, h, 5, '#c9b59a', '#a8957b');
        const mx = x + w / 2;
        fillRR(ctx, mx - 26, y + 6, 52, 8, 2, '#1b1f2a');
        fillRR(ctx, mx - 23, y + 8, 46, 4, 1, busy.has(`web@${f.x}`) ? '#80cbc4' : '#2b3345');
        fillRR(ctx, mx - 16, y + 22, 32, 9, 2, '#e9edf3', '#9aa3b2', 1);
        break;
      }
      case 'execDesk': {
        shadow(ctx, x, y, w, h, 10);
        fillRR(ctx, x, y, w, h, 10, '#5b3f2e', '#3f2b20', 2);
        fillRR(ctx, x + 6, y + 6, w - 12, h - 12, 7, '#6a4936');
        const mx = x + w / 2;
        fillRR(ctx, mx - 40, y + h - 20, 36, 8, 2, '#1b1f2a');
        fillRR(ctx, mx - 37, y + h - 18, 30, 4, 1, busy.has('claude') ? '#d97757' : '#2b3345');
        fillRR(ctx, mx + 6, y + h - 20, 36, 8, 2, '#1b1f2a');
        fillRR(ctx, mx + 9, y + h - 18, 30, 4, 1, busy.has('claude') ? '#ffb38a' : '#2b3345');
        // Desk lamp, nameplate, documents tray.
        circle(ctx, x + 18, y + 18, 8, '#e8c66a', '#9c7d2e', 1.2);
        circle(ctx, x + 18, y + 18, 3, '#fff6d6');
        fillRR(ctx, mx - 22, y + 10, 44, 10, 2, '#d8b56a');
        ctx.fillStyle = '#3f2b20';
        ctx.font = '700 7px Inter, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        ctx.fillText('CLAUDE', mx, y + 15.5);
        ctx.textAlign = 'left';
        fillRR(ctx, x + w - 34, y + 10, 24, 18, 2, '#2a1d16');
        fillRR(ctx, x + w - 31, y + 12, 18, 13, 1, '#f7f7f2');
        break;
      }
      case 'chair': {
        const face = f.face ?? 0;
        const cx = x + w / 2;
        const cy = y + h / 2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(face + Math.PI / 2);
        fillRR(ctx, -w / 2 + 2, -h / 2 + 4, w - 4, h - 6, 6, '#323a4c', '#1d2230', 1.2);
        fillRR(ctx, -w / 2 + 1, h / 2 - 7, w - 2, 7, 3, '#20263380');
        ctx.restore();
        break;
      }
      case 'rack': {
        shadow(ctx, x, y, w, h, 3);
        fillRR(ctx, x, y, w, h, 3, '#151b26', '#3a4558', 1.5);
        for (let i = 0; i < 5; i++) {
          const ly = y + 6 + i * 8.5;
          ctx.fillStyle = '#232c3b';
          ctx.fillRect(x + 4, ly, w - 8, 6);
          const blink = Math.sin(t * (3 + i) + x * 0.1 + y) > 0.2;
          circle(ctx, x + w - 8, ly + 3, 1.6, blink ? '#69f0ae' : '#1d4a35');
          circle(ctx, x + w - 13, ly + 3, 1.6, Math.sin(t * 7 + i + y) > 0.7 ? '#ffd54f' : '#4a3f1d');
        }
        break;
      }
      case 'console': {
        shadow(ctx, x, y, w, h);
        fillRR(ctx, x, y, w, h, 4, '#2a3142', '#4a556b');
        fillRR(ctx, x + 8, y + 5, w - 16, 12, 2, '#0d1a12');
        ctx.fillStyle = '#69f0ae';
        for (let i = 0; i < 3; i++) ctx.fillRect(x + 11, y + 7 + i * 3.5, 8 + ((Math.sin(t * 2 + i) + 1) * 20) | 0, 1.5);
        fillRR(ctx, x + 18, y + 22, w - 36, 10, 2, '#3c4559');
        break;
      }
      case 'cabinet': {
        shadow(ctx, x, y, w, h, 3);
        fillRR(ctx, x, y, w - 3, h, 3, '#7d8797', '#5b6473', 1.2);
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = '#5b6473';
          ctx.fillRect(x + 4, y + 4 + i * 11, w - 11, 1);
          fillRR(ctx, x + (w - 3) / 2 - 6, y + 7 + i * 11, 12, 3, 1, '#c8ced8');
        }
        break;
      }
      case 'shelf':
      case 'bookshelf': {
        shadow(ctx, x, y, w, h, 3);
        fillRR(ctx, x, y, w, h, 3, '#5a4434', '#3e2e23', 1.5);
        const spines = ['#d97757', '#4fc3f7', '#69f0ae', '#ffd54f', '#b388ff', '#ff5c8a', '#80cbc4', '#e6ebf5'];
        let bx = x + 4;
        let k = Math.floor(x + y);
        while (bx < x + w - 6) {
          const bw = 4 + (k % 4);
          ctx.fillStyle = spines[k % spines.length];
          ctx.globalAlpha = 0.75;
          ctx.fillRect(bx, y + 4, bw, h - 8);
          ctx.globalAlpha = 1;
          bx += bw + 1;
          k = (k * 7 + 3) % 97;
          if (k % 11 === 0) bx += 6;
        }
        break;
      }
      case 'table': {
        shadow(ctx, x, y, w, h);
        fillRR(ctx, x, y, w, h, 6, '#a88e72', '#86705a');
        fillRR(ctx, x + 14, y + 10, 30, 22, 2, '#f7f7f2', 'rgba(0,0,0,0.2)', 0.8);
        fillRR(ctx, x + 50, y + 14, 26, 18, 2, '#e9e2d0', 'rgba(0,0,0,0.2)', 0.8);
        circle(ctx, x + w - 20, y + h / 2, 6, '#e8c66a');
        break;
      }
      case 'roundTable': {
        const cx = x + w / 2;
        const cy = y + h / 2;
        circle(ctx, cx + 4, cy + 5, w / 2, 'rgba(0,0,0,0.28)');
        circle(ctx, cx, cy, w / 2, '#d9d4c7', '#a49d8c', 1.5);
        circle(ctx, cx - 8, cy - 4, 5, '#f4f1ea', '#8b8070', 1);
        circle(ctx, cx + 9, cy + 6, 4, '#ff8a65');
        break;
      }
      case 'meetingTable': {
        shadow(ctx, x, y, w, h, h / 2);
        fillRR(ctx, x, y, w, h, h / 2, '#6a4c3a', '#4a3428', 2);
        fillRR(ctx, x + 10, y + 10, w - 20, h - 20, (h - 20) / 2, '#755443');
        // Laptops and notepads around the table; a speakerphone in the middle.
        circle(ctx, x + w / 2, y + h / 2, 10, '#1b1f2a', '#3a4558', 1.5);
        for (const [lx, ly] of [
          [x + 40, y + 16],
          [x + 130, y + 16],
          [x + 200, y + 56],
          [x + 70, y + 56],
        ]) {
          fillRR(ctx, lx, ly, 24, 16, 2, '#aab3c2', '#6b7486', 1);
        }
        break;
      }
      case 'whiteboard': {
        fillRR(ctx, x, y, w, h, 2, '#f3f5f8', '#8e98a8', 1.5);
        break;
      }
      case 'tv': {
        fillRR(ctx, x, y, w, h, 2, '#0e121a', '#3a4558', 1.5);
        const g = ctx.createLinearGradient(x, y, x + w, y + h);
        g.addColorStop(0, 'rgba(91,140,255,0.6)');
        g.addColorStop(1, 'rgba(217,119,87,0.6)');
        ctx.fillStyle = g;
        if (w > h) ctx.fillRect(x + 3, y + 2, w - 6, h - 4);
        else ctx.fillRect(x + 2, y + 3, w - 4, h - 6);
        break;
      }
      case 'sofa': {
        const up = (f.face ?? -1) < 0;
        shadow(ctx, x, y, w, h, 10);
        fillRR(ctx, x, y, w, h, 10, '#4a5a7a', '#33405a', 1.5);
        // Backrest on the side away from where it faces.
        fillRR(ctx, x + 4, up ? y + h - 14 : y + 2, w - 8, 12, 6, '#3b4864');
        for (let i = 0; i < 3; i++) fillRR(ctx, x + 8 + i * ((w - 16) / 3), up ? y + 6 : y + 16, (w - 16) / 3 - 4, h - 22, 5, '#56688c');
        break;
      }
      case 'coffeeTable': {
        shadow(ctx, x, y, w, h);
        fillRR(ctx, x, y, w, h, 6, 'rgba(170,210,240,0.35)', 'rgba(200,230,255,0.6)');
        fillRR(ctx, x + 10, y + 8, 22, 14, 2, '#e6ebf5');
        circle(ctx, x + w - 16, y + h / 2, 5, '#f4f1ea', '#8b8070', 1);
        break;
      }
      case 'plant': {
        const cx = x + w / 2;
        const cy = y + h / 2;
        const r = w / 2;
        circle(ctx, cx + 3, cy + 4, r, 'rgba(0,0,0,0.3)');
        circle(ctx, cx, cy, r * 0.7, '#7a5236', '#5a3b26', 1.2);
        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * Math.PI * 2 + Math.sin(t * 0.8 + x) * 0.05;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(a);
          ctx.beginPath();
          ctx.ellipse(r * 0.55, 0, r * 0.62, r * 0.26, 0, 0, Math.PI * 2);
          ctx.fillStyle = i % 2 ? '#3f9b5f' : '#4fb872';
          ctx.fill();
          ctx.restore();
        }
        circle(ctx, cx, cy, r * 0.25, '#2f7a49');
        break;
      }
      case 'reception': {
        shadow(ctx, x, y, w, h, 14);
        fillRR(ctx, x, y, w, h, 14, '#e4e8ef', '#9aa6bb', 2);
        fillRR(ctx, x + 6, y + 6, w - 12, 10, 5, '#d97757');
        fillRR(ctx, x + w / 2 - 20, y + 20, 40, 10, 2, '#1b1f2a');
        circle(ctx, x + 20, y + 26, 5, '#4fb872');
        break;
      }
      case 'logo': {
        const cx = x + w / 2;
        const cy = y + h / 2;
        ctx.save();
        ctx.globalAlpha = 0.22;
        circle(ctx, cx, cy, w / 2, 'transparent', '#d97757', 3);
        circle(ctx, cx, cy, w / 3, '#d97757');
        circle(ctx, cx, cy, w / 7, '#343a47');
        ctx.restore();
        break;
      }
      case 'rug': {
        fillRR(ctx, x, y, w, h, 10, 'rgba(120,70,50,0.35)', 'rgba(217,119,87,0.35)', 2);
        ctx.strokeStyle = 'rgba(217,119,87,0.18)';
        ctx.lineWidth = 1.5;
        rr(ctx, x + 12, y + 12, w - 24, h - 24, 6);
        ctx.stroke();
        break;
      }
      case 'counter': {
        shadow(ctx, x, y, w, h, 3);
        fillRR(ctx, x, y, w, h, 3, '#d3d7de', '#9aa3b2', 1.5);
        // Sink, kettle, fruit bowl.
        fillRR(ctx, x + 130, y + 7, 50, 24, 6, '#9aa6bb', '#6b7486', 1.2);
        circle(ctx, x + 155, y + 12, 2.5, '#e6ebf5');
        circle(ctx, x + 40, y + 19, 9, '#2a3142', '#4a556b', 1.2);
        circle(ctx, x + 240, y + 19, 11, '#f4f1ea', '#a49d8c', 1);
        circle(ctx, x + 236, y + 16, 4, '#ff8a65');
        circle(ctx, x + 244, y + 21, 4, '#ffd54f');
        circle(ctx, x + 240, y + 24, 3.5, '#69f0ae');
        break;
      }
      case 'coffeeMachine': {
        shadow(ctx, x, y, w, h, 4);
        fillRR(ctx, x, y, w, h, 4, '#2a2f3a', '#545e72', 1.5);
        circle(ctx, x + w / 2, y + 12, 6, '#5a3b2a', '#8b6a52', 1);
        circle(ctx, x + 10, y + h - 9, 2.2, busy.has('pantry') ? '#69f0ae' : '#d97757');
        if (busy.has('pantry')) {
          ctx.strokeStyle = 'rgba(255,255,255,0.35)';
          ctx.lineWidth = 2;
          for (let i = 0; i < 2; i++) {
            const phase = (t * 0.8 + i * 0.5) % 1;
            ctx.globalAlpha = 1 - phase;
            ctx.beginPath();
            ctx.moveTo(x + w / 2 - 3 + i * 6, y + 6 - phase * 16);
            ctx.quadraticCurveTo(x + w / 2 + 4 - i * 6, y - phase * 16, x + w / 2 - 2 + i * 5, y - 6 - phase * 16);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
        break;
      }
      case 'fridge': {
        shadow(ctx, x, y, w, h, 4);
        fillRR(ctx, x, y, w, h, 4, '#e6ebf5', '#9aa6bb', 1.5);
        ctx.fillStyle = '#9aa6bb';
        ctx.fillRect(x + 4, y + h * 0.38, w - 8, 1.5);
        fillRR(ctx, x + w - 10, y + 8, 3, 10, 1, '#6b7486');
        break;
      }
      case 'bench': {
        shadow(ctx, x, y, w, h, 3);
        fillRR(ctx, x, y, w, h, 3, '#cfd6e0', '#8e98a8', 1.5);
        // Devices under test: phones, a tablet, a laptop, an oscilloscope.
        const lit = busy.has('qa');
        for (let i = 0; i < 6; i++) {
          const dx = x + 20 + i * 68;
          fillRR(ctx, dx, y + 8, i % 3 === 2 ? 34 : 14, i % 3 === 2 ? 24 : 26, 3, '#1b1f2a', '#3a4558', 1);
          fillRR(ctx, dx + 2, y + 10, i % 3 === 2 ? 30 : 10, i % 3 === 2 ? 20 : 22, 2, lit && Math.sin(t * 4 + i) > -0.3 ? (i % 2 ? '#69f0ae' : '#ff5c8a') : '#2b3345');
        }
        break;
      }
      case 'rig': {
        shadow(ctx, x, y, w, h, 6);
        fillRR(ctx, x, y, w, h, 6, '#2a3142', '#ff5c8a', 1.5);
        for (let i = 0; i < 4; i++) {
          const on = busy.has('qa') && Math.sin(t * 5 + i * 1.3) > 0;
          circle(ctx, x + 22 + i * 32, y + h / 2, 8, on ? '#69f0ae' : '#3a2230', '#ff5c8a80', 1);
        }
        break;
      }
      case 'pingpong': {
        shadow(ctx, x, y, w, h, 4);
        fillRR(ctx, x, y, w, h, 4, '#1f6e4c', '#e6ebf5', 2);
        ctx.fillStyle = '#e6ebf5';
        ctx.fillRect(x + w / 2 - 1.5, y - 4, 3, h + 8);
        ctx.fillRect(x + 2, y + h / 2 - 0.5, w - 4, 1);
        const bx = x + w / 2 + Math.sin(t * 2.2) * (w / 2 - 14);
        circle(ctx, bx, y + h / 2 + Math.cos(t * 4.4) * 18, 3, busy.has('pingpong') ? '#fff' : 'transparent');
        break;
      }
      case 'arcade': {
        shadow(ctx, x, y, w, h, 4);
        fillRR(ctx, x, y, w, h, 4, '#3b2a6a', '#b388ff', 1.5);
        fillRR(ctx, x + 4, y + 6, w - 16, h - 12, 2, `hsl(${(t * 60 + y) % 360} 70% 55%)`);
        circle(ctx, x + w - 7, y + h / 2, 3, '#ff5c8a');
        break;
      }
      case 'beanbag': {
        circle(ctx, x + w / 2 + 3, y + h / 2 + 4, w / 2, 'rgba(0,0,0,0.28)');
        circle(ctx, x + w / 2, y + h / 2, w / 2, '#d97757', '#a5573e', 1.5);
        circle(ctx, x + w / 2 - 4, y + h / 2 - 4, w / 4, '#e48a6a');
        break;
      }
      case 'printer': {
        shadow(ctx, x, y, w, h, 4);
        fillRR(ctx, x, y, w, h, 4, '#dfe4ec', '#8e98a8', 1.5);
        fillRR(ctx, x + 10, y + 6, w - 20, 8, 2, '#2a3142');
        fillRR(ctx, x + 14, y + h - 14, w - 28, 10, 1, '#f7f7f2', 'rgba(0,0,0,0.2)', 0.8);
        circle(ctx, x + w - 9, y + 10, 2.5, '#69f0ae');
        break;
      }
      case 'cooler': {
        circle(ctx, x + w / 2 + 3, y + h / 2 + 4, w / 2, 'rgba(0,0,0,0.28)');
        fillRR(ctx, x, y, w, h, 5, '#e6ebf5', '#9aa6bb', 1.5);
        circle(ctx, x + w / 2, y + h / 2, w / 2 - 5, 'rgba(79,195,247,0.6)', '#4fc3f7', 1);
        break;
      }
      case 'kanban': {
        fillRR(ctx, x, y, w, h + 10, 2, '#e9edf3', '#8e98a8', 1);
        const notes = ['#ffd54f', '#69f0ae', '#ff8a65', '#4fc3f7', '#b388ff'];
        for (let i = 0; i < 12; i++) {
          ctx.fillStyle = notes[i % notes.length];
          ctx.fillRect(x + 6 + i * 16, y + 3 + (i % 2) * 6, 10, 6);
        }
        break;
      }
    }
  }

  /** Scribbles on a whiteboard, growing while someone is at it. */
  whiteboardInk(f: Furniture, amount: number, t: number): void {
    const { ctx } = this;
    const lines = Math.floor(amount * 6);
    ctx.lineWidth = 1.6;
    const colors = ['#d97757', '#5b8cff', '#2f7a49'];
    for (let i = 0; i < lines; i++) {
      ctx.strokeStyle = colors[i % colors.length];
      ctx.beginPath();
      if (f.w > f.h) {
        const x0 = f.x + 12 + i * 30;
        ctx.moveTo(x0, f.y + 3);
        for (let k = 0; k < 5; k++) ctx.lineTo(x0 + k * 4, f.y + 3 + ((k + i) % 2) * 4);
      } else {
        const y0 = f.y + 10 + i * 24;
        ctx.moveTo(f.x + 2, y0);
        for (let k = 0; k < 5; k++) ctx.lineTo(f.x + 2 + ((k + i) % 2) * 5, y0 + k * 3.5 + Math.sin(t + i) * 0.3);
      }
      ctx.stroke();
    }
  }

  // ---------------------------------------------------------------- people

  person(w: Walker, color: number, t: number, opts: { highlight: boolean; scale?: number; human?: boolean }): void {
    const { ctx } = this;
    const s = opts.scale ?? 1;
    const c = hex(color);
    const walking = w.activity === 'walk';
    const sitting = w.activity === 'sit';
    const busy = w.status === 'working' || w.status === 'thinking';
    ctx.save();
    ctx.translate(w.x, w.y);

    // Status ring on the floor.
    if (opts.highlight || busy || w.status === 'assigned') {
      const pulse = busy ? 0.5 + 0.5 * Math.sin(t * 5 + w.seed) : 0.6;
      ctx.beginPath();
      ctx.arc(0, 0, 21 * s, 0, Math.PI * 2);
      ctx.strokeStyle = opts.highlight ? '#ffffff' : c;
      ctx.globalAlpha = opts.highlight ? 0.9 : 0.35 + pulse * 0.4;
      ctx.lineWidth = opts.highlight ? 2.5 : 2;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    circle(ctx, 3, 4, 15 * s, 'rgba(0,0,0,0.32)');

    ctx.rotate(w.face + Math.PI / 2); // local -y = facing direction
    const phase = w.stride * 0.09;
    const swing = walking ? Math.sin(phase) : 0;

    // Feet (hidden when sitting).
    if (!sitting) {
      fillRR(ctx, -8 * s, (-4 + swing * 7) * s, 6 * s, 10 * s, 3 * s, '#1b1f2a');
      fillRR(ctx, 2 * s, (-4 - swing * 7) * s, 6 * s, 10 * s, 3 * s, '#1b1f2a');
    }
    // Shoulders / body.
    ctx.beginPath();
    ctx.ellipse(0, 1 * s, 15 * s, 9.5 * s, 0, 0, Math.PI * 2);
    ctx.fillStyle = opts.human ? '#41506e' : '#b9c3d6';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // Accent belt / collar in the agent colour.
    ctx.beginPath();
    ctx.ellipse(0, 1 * s, 15 * s, 9.5 * s, 0, Math.PI * 0.15, Math.PI * 0.85);
    ctx.strokeStyle = c;
    ctx.lineWidth = 3 * s;
    ctx.stroke();
    // Arms: swing while walking, type while working seated.
    const typing = sitting && w.status === 'working' ? Math.sin(t * 22 + w.seed) * 2.5 : 0;
    const armY = walking ? swing * 5 : sitting ? -7 : 0;
    circle(ctx, -15 * s, (armY - typing) * s, 4 * s, opts.human ? '#41506e' : '#9aa6bb', 'rgba(0,0,0,0.35)', 1);
    circle(ctx, 15 * s, (-armY + typing) * s, 4 * s, opts.human ? '#41506e' : '#9aa6bb', 'rgba(0,0,0,0.35)', 1);
    // Carried document.
    if (w.carrying) {
      fillRR(ctx, -7 * s, -19 * s, 14 * s, 10 * s, 1.5, '#fdfcf7', c, 1.5);
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(-4 * s, -16 * s, 8 * s, 1);
      ctx.fillRect(-4 * s, -13 * s, 6 * s, 1);
    }
    // Head.
    if (opts.human) {
      circle(ctx, 0, 0, 8.5 * s, '#e0ac69', 'rgba(0,0,0,0.35)', 1.2);
      ctx.beginPath();
      ctx.arc(0, 1.5 * s, 8.5 * s, Math.PI * 0.1, Math.PI * 0.9);
      ctx.fillStyle = '#3a2a1f';
      ctx.fill();
    } else {
      circle(ctx, 0, 0, 9 * s, '#dfe5ef', 'rgba(0,0,0,0.4)', 1.2);
      // Visor facing forward.
      fillRR(ctx, -6.5 * s, -8 * s, 13 * s, 5 * s, 2.5 * s, '#0b0f1a');
      ctx.fillStyle = c;
      ctx.globalAlpha = 0.6 + 0.4 * (busy ? Math.abs(Math.sin(t * 6 + w.seed)) : 1);
      ctx.fillRect(-4.5 * s, -6.8 * s, 3 * s, 2.4 * s);
      ctx.fillRect(1.5 * s, -6.8 * s, 3 * s, 2.4 * s);
      ctx.globalAlpha = 1;
      circle(ctx, 0, 2 * s, 2.2 * s, c);
    }
    ctx.restore();
  }

  /** Delegation line from Claude to a busy agent, with a packet moving along it. */
  link(ax: number, ay: number, bx: number, by: number, color: number, t: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = hex(color);
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 8]);
    ctx.lineDashOffset = -t * 30;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.restore();
  }

  packet(x: number, y: number, color: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.shadowColor = hex(color);
    ctx.shadowBlur = 16;
    circle(ctx, x, y, 6, hex(color));
    ctx.restore();
    circle(ctx, x, y, 2.5, '#ffffff');
  }

  thoughtDots(x: number, y: number, t: number): void {
    const { ctx } = this;
    for (let i = 0; i < 3; i++) {
      const a = Math.max(0, Math.sin(t * 4 - i * 0.7));
      circle(ctx, x + 14 + i * 7, y - 18 - i * 6, 2.5 + i, `rgba(255,255,255,${0.25 + a * 0.6})`);
    }
  }
}

function labelPos(room: Room): { x: number; y: number } {
  // Keep the label clear of furniture along the top wall.
  const top: Partial<Record<Room['id'], { x: number; y: number }>> = {
    archive: { x: room.x + 16, y: room.y + room.h - 26 },
    library: { x: room.x + 16, y: room.y + room.h - 26 },
    meeting: { x: room.x + 16, y: room.y + room.h - 26 },
    server: { x: room.x + 16, y: room.y + room.h - 26 },
    pantry: { x: room.x + 16, y: room.y + 14 },
    qa: { x: room.x + 16, y: room.y + 14 },
    lounge: { x: room.x + 40, y: room.y + 14 },
    work: { x: room.x + 16, y: room.y + 16 },
    lobby: { x: room.x + 50, y: room.y + 16 },
    ceo: { x: room.x + 48, y: room.y + 16 },
  };
  return top[room.id] ?? { x: room.x + 16, y: room.y + 14 };
}
