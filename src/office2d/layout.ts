/**
 * Floor plan of the 2D office, in world pixels (top-down, y grows downwards).
 * Pure data: rooms, walls with door gaps, furniture, and the stations agents walk to.
 */
import type { AgentId } from '../sim/agents';

export const WORLD = { w: 1800, h: 1120 };
export const WALL = 12;
const DOOR = 64;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Floor = 'carpet' | 'wood' | 'raised' | 'marble' | 'corridor' | 'epoxy' | 'rug' | 'checker';

export interface Room extends Rect {
  id: RoomId;
  name: string;
  floor: Floor;
}

export type RoomId =
  | 'server'
  | 'archive'
  | 'meeting'
  | 'library'
  | 'corridor'
  | 'lobby'
  | 'work'
  | 'ceo'
  | 'pantry'
  | 'qa'
  | 'lounge';

export interface Wall extends Rect {
  glass?: boolean;
  outer?: boolean;
}

export interface Door {
  x: number;
  y: number;
  /** Wall orientation the door sits in. */
  axis: 'h' | 'v';
  width: number;
}

export type FurnitureKind =
  | 'desk'
  | 'execDesk'
  | 'chair'
  | 'rack'
  | 'console'
  | 'cabinet'
  | 'shelf'
  | 'bookshelf'
  | 'table'
  | 'roundTable'
  | 'meetingTable'
  | 'whiteboard'
  | 'tv'
  | 'sofa'
  | 'coffeeTable'
  | 'plant'
  | 'reception'
  | 'counter'
  | 'coffeeMachine'
  | 'fridge'
  | 'bench'
  | 'rig'
  | 'pingpong'
  | 'arcade'
  | 'beanbag'
  | 'printer'
  | 'cooler'
  | 'logo'
  | 'rug'
  | 'kanban'
  | 'computerDesk';

export interface Furniture extends Rect {
  kind: FurnitureKind;
  /** Blocks walking. */
  solid: boolean;
  /** Which way the piece "faces" (for chairs, screens). Radians, 0 = +x. */
  face?: number;
  /** Agent that owns it (desks), for colouring. */
  owner?: AgentId;
}

export const UP = -Math.PI / 2;
export const DOWN = Math.PI / 2;
export const LEFT = Math.PI;
export const RIGHT = 0;

export interface Slot {
  x: number;
  y: number;
  face: number;
  pose: 'sit' | 'stand';
}

export type StationId =
  | 'server'
  | 'archive'
  | 'meeting'
  | 'library'
  | 'qa'
  | 'pantry'
  | 'lounge'
  | 'brief'
  | 'think'
  | 'claudeDesk'
  | 'reception'
  | 'entrance'
  | `desk:${AgentId}`;

export const ROOMS: Room[] = [
  { id: 'server', name: 'Phòng server', floor: 'raised', x: 40, y: 40, w: 340, h: 290 },
  { id: 'archive', name: 'Kho tài liệu', floor: 'wood', x: 380, y: 40, w: 420, h: 290 },
  { id: 'meeting', name: 'Phòng họp', floor: 'carpet', x: 800, y: 40, w: 460, h: 290 },
  { id: 'library', name: 'Thư viện · Web', floor: 'wood', x: 1260, y: 40, w: 500, h: 290 },
  { id: 'corridor', name: 'Hành lang', floor: 'corridor', x: 40, y: 330, w: 1720, h: 90 },
  { id: 'lobby', name: 'Sảnh · Lễ tân', floor: 'marble', x: 40, y: 420, w: 340, h: 440 },
  { id: 'work', name: 'Khu làm việc', floor: 'carpet', x: 380, y: 420, w: 1020, h: 440 },
  { id: 'ceo', name: 'Phòng Claude', floor: 'wood', x: 1400, y: 420, w: 360, h: 440 },
  { id: 'pantry', name: 'Pantry', floor: 'checker', x: 40, y: 860, w: 580, h: 220 },
  { id: 'qa', name: 'Phòng QA', floor: 'epoxy', x: 620, y: 860, w: 480, h: 220 },
  { id: 'lounge', name: 'Lounge', floor: 'rug', x: 1100, y: 860, w: 660, h: 220 },
];

export const DOORS: Door[] = [];

function hWall(y: number, x1: number, x2: number, doors: number[], opts: Partial<Wall> = {}, width = DOOR): Wall[] {
  const out: Wall[] = [];
  let x = x1;
  for (const d of [...doors].sort((a, b) => a - b)) {
    DOORS.push({ x: d, y, axis: 'h', width });
    out.push({ x, y: y - WALL / 2, w: d - width / 2 - x, h: WALL, ...opts });
    x = d + width / 2;
  }
  out.push({ x, y: y - WALL / 2, w: x2 - x, h: WALL, ...opts });
  return out.filter((w) => w.w > 0);
}

function vWall(x: number, y1: number, y2: number, doors: number[], opts: Partial<Wall> = {}, width = DOOR): Wall[] {
  const out: Wall[] = [];
  let y = y1;
  for (const d of [...doors].sort((a, b) => a - b)) {
    DOORS.push({ x, y: d, axis: 'v', width });
    out.push({ x: x - WALL / 2, y, w: WALL, h: d - width / 2 - y, ...opts });
    y = d + width / 2;
  }
  out.push({ x: x - WALL / 2, y, w: WALL, h: y2 - y, ...opts });
  return out.filter((w) => w.h > 0);
}

export const WALLS: Wall[] = [
  // Building shell; the entrance is on the west side of the lobby.
  ...hWall(40, 34, 1766, [], { outer: true }),
  ...hWall(1080, 34, 1766, [], { outer: true }),
  ...vWall(40, 40, 1080, [640], { outer: true }, 84),
  ...vWall(1760, 40, 1080, [], { outer: true }),
  // North rooms and the corridor.
  ...hWall(330, 40, 1760, [210, 600, 1100, 1560]),
  ...vWall(380, 40, 330, []),
  ...vWall(800, 40, 330, [], { glass: false }),
  ...vWall(1260, 40, 330, []),
  ...hWall(420, 40, 800, [210, 600]),
  ...hWall(420, 800, 1760, [1100, 1560]),
  // Lobby | open space | Claude's glass office.
  ...vWall(380, 420, 860, [640]),
  ...vWall(1400, 420, 860, [640], { glass: true }),
  // South rooms.
  ...hWall(860, 40, 1760, [520, 860, 1250]),
  ...vWall(620, 860, 1080, []),
  ...vWall(1100, 860, 1080, []),
];

/** Sub-agent desks in the open space: two rows of three, chairs facing north. */
const DESK_SPOTS: { id: AgentId; x: number; y: number }[] = [
  { id: 'explore', x: 470, y: 500 },
  { id: 'plan', x: 720, y: 500 },
  { id: 'general', x: 970, y: 500 },
  { id: 'review', x: 470, y: 700 },
  { id: 'test', x: 720, y: 700 },
  { id: 'guide', x: 970, y: 700 },
];
const DESK_W = 150;
const DESK_H = 60;

const f = (kind: FurnitureKind, x: number, y: number, w: number, h: number, solid = true, extra: Partial<Furniture> = {}): Furniture => ({
  kind,
  x,
  y,
  w,
  h,
  solid,
  ...extra,
});

export const FURNITURE: Furniture[] = [
  // Server room: two rows of racks and an operator console.
  ...[70, 120, 170, 220].flatMap((y) => [f('rack', 80, y, 44, 48), f('rack', 290, y, 44, 48)]),
  f('console', 170, 56, 80, 38),
  f('plant', 340, 290, 26, 26, false),

  // Archive: filing cabinets along the wall, two shelf islands, a reading table.
  ...[400, 462, 524, 586, 648, 710].map((x) => f('cabinet', x, 50, 56, 36)),
  f('shelf', 430, 150, 150, 30),
  f('shelf', 620, 150, 150, 30),
  f('table', 520, 240, 120, 46),
  f('plant', 760, 290, 26, 26, false),

  // Meeting room: whiteboard, big table with chairs, wall screen.
  f('whiteboard', 930, 46, 200, 10),
  f('meetingTable', 900, 140, 260, 90),
  ...[940, 1030, 1120].map((x) => f('chair', x - 14, 111, 28, 28, false, { face: DOWN })),
  ...[960, 1100].map((x) => f('chair', x - 14, 234, 28, 28, false, { face: UP })),
  f('chair', 866, 171, 28, 28, false, { face: RIGHT }),
  f('chair', 1166, 171, 28, 28, false, { face: LEFT }),
  f('tv', 806, 120, 8, 110),
  f('plant', 1222, 292, 26, 26, false),

  // Library: bookshelves and three web terminals.
  f('bookshelf', 1280, 48, 460, 32),
  ...[1300, 1450, 1600].map((x) => f('computerDesk', x, 150, 110, 40)),
  ...[1355, 1505, 1655].map((x) => f('chair', x - 14, 201, 28, 28, false, { face: UP })),
  f('beanbag', 1290, 270, 40, 40, false),
  f('beanbag', 1700, 270, 40, 40, false),

  // Corridor decor.
  f('plant', 360, 342, 24, 24, false),
  f('plant', 1240, 342, 24, 24, false),

  // Lobby: reception, waiting area, logo on the floor.
  f('logo', 170, 640, 120, 120, false),
  f('reception', 110, 500, 150, 40),
  f('sofa', 60, 800, 150, 44, false, { face: UP }),
  f('coffeeTable', 95, 748, 80, 30),
  f('plant', 52, 432, 28, 28),
  f('plant', 344, 432, 28, 28),
  f('plant', 344, 820, 28, 28),

  // Open space: six desks, printer, water cooler, kanban board.
  ...DESK_SPOTS.flatMap((d) => [
    f('desk', d.x, d.y, DESK_W, DESK_H, true, { owner: d.id }),
    f('chair', d.x + DESK_W / 2 - 15, d.y + DESK_H + 15, 30, 30, false, { face: UP, owner: d.id }),
  ]),
  f('kanban', 740, 424, 200, 8, false),
  f('printer', 1290, 448, 70, 40),
  f('cooler', 1350, 802, 30, 30),
  f('plant', 1196, 812, 36, 36),
  f('plant', 392, 812, 32, 32),

  // Claude's office: executive desk, bookshelf, whiteboard, sofa corner.
  f('rug', 1470, 520, 260, 200, false),
  f('execDesk', 1520, 560, 160, 70),
  f('chair', 1585, 508, 34, 34, false, { face: DOWN }),
  ...[1540, 1600, 1660].map((x) => f('chair', x - 14, 654, 28, 28, false, { face: UP })),
  f('bookshelf', 1610, 428, 135, 26),
  f('whiteboard', 1742, 480, 10, 160),
  f('sofa', 1430, 800, 150, 44, false, { face: UP }),
  f('coffeeTable', 1465, 748, 80, 30),
  f('plant', 1414, 432, 28, 28),
  f('plant', 1718, 818, 30, 30),

  // Pantry: counter with sink, coffee machine, fridge, two round tables.
  f('counter', 60, 1030, 300, 38),
  f('coffeeMachine', 370, 1030, 40, 38),
  f('fridge', 420, 1018, 50, 50),
  f('roundTable', 122, 912, 56, 56),
  f('roundTable', 272, 912, 56, 56),
  f('plant', 584, 1040, 26, 26, false),

  // QA lab: device benches along the wall, a test rig.
  f('bench', 650, 1024, 430, 44),
  f('rig', 920, 904, 140, 42),
  f('plant', 640, 878, 24, 24, false),

  // Lounge: sofa and TV, ping-pong, arcade cabinets, bean bags.
  f('tv', 1170, 1062, 140, 8),
  f('sofa', 1150, 960, 180, 44, false, { face: DOWN }),
  f('pingpong', 1440, 920, 160, 80),
  f('arcade', 1712, 896, 36, 44),
  f('arcade', 1712, 956, 36, 44),
  f('beanbag', 1650, 1022, 44, 44, false),
  f('plant', 1114, 874, 26, 26, false),
];

const slot = (x: number, y: number, face: number, pose: Slot['pose'] = 'stand'): Slot => ({ x, y, face, pose });

export const STATIONS: Record<StationId, Slot[]> = {
  server: [slot(146, 110, LEFT), slot(146, 196, LEFT), slot(268, 110, RIGHT), slot(268, 196, RIGHT), slot(210, 116, UP)],
  archive: [slot(430, 108, UP), slot(520, 108, UP), slot(610, 108, UP), slot(700, 108, UP), slot(470, 202, UP), slot(700, 202, UP)],
  meeting: [
    slot(985, 90, UP),
    slot(1075, 90, UP),
    slot(880, 185, RIGHT, 'sit'),
    slot(1180, 185, LEFT, 'sit'),
    slot(960, 248, UP, 'sit'),
    slot(1100, 248, UP, 'sit'),
    slot(940, 125, DOWN, 'sit'),
    slot(1030, 125, DOWN, 'sit'),
    slot(1120, 125, DOWN, 'sit'),
  ],
  library: [slot(1355, 215, UP, 'sit'), slot(1505, 215, UP, 'sit'), slot(1655, 215, UP, 'sit'), slot(1330, 104, UP), slot(1700, 104, UP)],
  qa: [slot(700, 1000, DOWN), slot(800, 1000, DOWN), slot(900, 1000, DOWN), slot(1000, 1000, DOWN), slot(990, 972, UP)],
  pantry: [slot(390, 1004, DOWN), slot(150, 893, DOWN, 'sit'), slot(300, 893, DOWN, 'sit'), slot(220, 1004, DOWN), slot(200, 940, LEFT, 'sit'), slot(350, 940, LEFT, 'sit')],
  lounge: [
    slot(1190, 982, DOWN, 'sit'),
    slot(1240, 982, DOWN, 'sit'),
    slot(1290, 982, DOWN, 'sit'),
    slot(1420, 960, RIGHT),
    slot(1620, 960, LEFT),
    slot(1690, 920, RIGHT),
    slot(1672, 1044, UP, 'sit'),
  ],
  brief: [slot(1540, 668, UP, 'sit'), slot(1600, 668, UP, 'sit'), slot(1660, 668, UP, 'sit'), slot(1480, 694, UP), slot(1720, 694, UP)],
  think: [slot(1714, 560, RIGHT)],
  claudeDesk: [slot(1602, 525, DOWN, 'sit')],
  reception: [slot(185, 566, UP), slot(140, 566, UP), slot(230, 566, UP)],
  entrance: [slot(10, 640, LEFT), slot(10, 616, LEFT), slot(10, 664, LEFT)],
  ...(Object.fromEntries(
    DESK_SPOTS.map((d) => [`desk:${d.id}`, [slot(d.x + DESK_W / 2, d.y + DESK_H + 30, UP, 'sit')]]),
  ) as Record<`desk:${AgentId}`, Slot[]>),
  'desk:claude': [slot(1602, 525, DOWN, 'sit')],
};

/** The receptionist never leaves the front desk. */
export const RECEPTIONIST: Slot = slot(185, 478, DOWN, 'sit');

export function roomAt(x: number, y: number): Room | undefined {
  return ROOMS.find((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
}
