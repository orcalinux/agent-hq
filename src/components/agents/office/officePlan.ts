import type { AgentProfile, RoomLocation } from '@/types';

export const PLAN_W = 1200;
export const PLAN_H = 760;
export const INNER = { x: 32, y: 32, w: 1136, h: 696 };

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Facing = 'up' | 'down';
export type DeskSize = 'exec' | 'std' | 'small';

export interface Slot {
  x: number;
  y: number;
  facing: Facing;
  size?: DeskSize;
  optional?: boolean;
}

export type RoomId = RoomLocation | 'Break Room' | (string & {});

export interface RoomPlan {
  id: RoomId;
  purpose: string;
  color: string;
  floor: string;
  rect: Rect;
  sign: { x: number; y: number };
  slots: Slot[];
}

const row = (xs: number[], y: number, facing: Facing, optional = false): Slot[] => xs.map((x) => ({ x, y, facing, optional }));

export const ROOMS: RoomPlan[] = [
  {
    id: 'Executive Suite',
    purpose: 'Planning & delegation',
    color: '#D97706',
    floor: 'ahq-f-parquet',
    rect: { x: 32, y: 32, w: 380, h: 230 },
    sign: { x: 238, y: 186 },
    slots: [{ x: 140, y: 92, facing: 'down', size: 'exec' }],
  },
  {
    id: 'Architecture Lab',
    purpose: 'Design & contracts',
    color: '#7C3AED',
    floor: 'ahq-f-concrete',
    rect: { x: 412, y: 32, w: 330, h: 230 },
    sign: { x: 424, y: 186 },
    slots: row([480, 586], 140, 'up'),
  },
  {
    id: 'QA Vault',
    purpose: 'Review, tests & security',
    color: '#059669',
    floor: 'ahq-f-raised',
    rect: { x: 742, y: 32, w: 426, h: 230 },
    sign: { x: 756, y: 172 },
    slots: row([806, 906, 1006], 140, 'up'),
  },
  {
    id: 'Dev Bay',
    purpose: 'Implementation',
    color: '#2563EB',
    floor: 'ahq-f-carpet',
    rect: { x: 32, y: 334, w: 640, h: 394 },
    sign: { x: 44, y: 590 },
    slots: [...row([122, 218, 362, 458], 548, 'up'), ...row([122, 218, 362, 458], 420, 'down'), ...row([380, 476, 572], 700, 'up', true)],
  },
  {
    id: 'Incubator Pod',
    purpose: 'Juniors with N+1 mentors',
    color: '#DB2777',
    floor: 'ahq-f-soft',
    rect: { x: 672, y: 334, w: 496, h: 220 },
    sign: { x: 760, y: 342 },
    slots: [...row([790, 886, 982, 1078], 440, 'up'), ...row([790, 886, 982, 1078], 527, 'up', true)],
  },
  {
    id: 'Break Room',
    purpose: 'Coffee & quick syncs',
    color: '#64748B',
    floor: 'ahq-f-vinyl',
    rect: { x: 672, y: 554, w: 496, h: 174 },
    sign: { x: 690, y: 566 },
    slots: [],
  },
];

export const AGENT_ROOMS = ROOMS.filter((r) => r.slots.length > 0);

export interface Door {
  x: number;
  y: number;
  len: number;
  orient: 'h' | 'v';
  dir: 1 | -1;
  double?: boolean;
  outer?: boolean;
}

export const DOORS: Door[] = [
  { x: 300, y: 262, len: 40, orient: 'h', dir: -1 },
  { x: 560, y: 262, len: 40, orient: 'h', dir: -1 },
  { x: 800, y: 262, len: 40, orient: 'h', dir: -1 },
  { x: 100, y: 334, len: 40, orient: 'h', dir: 1 },
  { x: 540, y: 334, len: 40, orient: 'h', dir: 1 },
  { x: 700, y: 334, len: 40, orient: 'h', dir: 1 },
  { x: 672, y: 600, len: 40, orient: 'v', dir: -1 },
  { x: 1040, y: 554, len: 36, orient: 'h', dir: 1 },
  { x: 26, y: 276, len: 44, orient: 'v', dir: 1, double: true, outer: true },
];

export const WINDOWS: Rect[] = [
  { x: 52, y: 21, w: 340, h: 10 },
  { x: 432, y: 21, w: 290, h: 10 },
  { x: 762, y: 21, w: 386, h: 10 },
  { x: 21, y: 52, w: 10, h: 190 },
  { x: 21, y: 354, w: 10, h: 354 },
  { x: 1169, y: 350, w: 10, h: 190 },
  { x: 1169, y: 570, w: 10, h: 140 },
  { x: 60, y: 729, w: 580, h: 10 },
  { x: 692, y: 729, w: 456, h: 10 },
];

export const GLASS: Array<[number, number, number, number]> = [
  [420, 262, 556, 262],
  [604, 262, 736, 262],
  [748, 262, 796, 262],
  [844, 262, 1162, 262],
];

export function lightsFor(r: Rect): Array<{ x: number; y: number }> {
  const nx = Math.max(1, Math.round(r.w / 160));
  const ny = Math.max(1, Math.round(r.h / 140));
  const out: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) out.push({ x: r.x + (r.w * (i + 0.5)) / nx, y: r.y + (r.h * (j + 0.5)) / ny });
  return out;
}

export const BASE_CORRIDOR: Rect = { x: 32, y: 262, w: 1136, h: 72 };
export const WING_CORRIDOR_H = 54;
export const WING_BAY_H = 300;
export const WING_ROW_H = WING_CORRIDOR_H + WING_BAY_H;
export const SLOTS_PER_WING_BAY = 8;
export const SLOTS_PER_WING_ROW = SLOTS_PER_WING_BAY * 2;

export interface Seat {
  slot: Slot;
  room: RoomId;
}

export interface OfficeLayout {
  planW: number;
  planH: number;
  rooms: RoomPlan[];
  doors: Door[];
  windows: Rect[];
  glass: Array<[number, number, number, number]>;
  corridor: Rect;
  annexCorridors: Rect[];
  seats: Map<string, Seat>;
  wingCount: number;
  overflowCount: number;
}

const SPILL_ORDER: RoomId[] = ['Dev Bay', 'Incubator Pod', 'QA Vault', 'Architecture Lab', 'Executive Suite'];
const DEPT_ORDER: RoomLocation[] = ['Dev Bay', 'QA Vault', 'Incubator Pod', 'Architecture Lab', 'Executive Suite'];

const ANNEX_META: Record<RoomLocation, { label: string; color: string; floor: string; purpose: string }> = {
  'Dev Bay': { label: 'Engineering Annex', color: '#2563EB', floor: 'ahq-f-carpet', purpose: 'Overflow implementation bay' },
  'QA Vault': { label: 'QA Annex', color: '#059669', floor: 'ahq-f-raised', purpose: 'Overflow review, tests & security' },
  'Incubator Pod': { label: 'Incubator Annex', color: '#DB2777', floor: 'ahq-f-soft', purpose: 'Overflow junior pod' },
  'Architecture Lab': { label: 'Architecture Annex', color: '#7C3AED', floor: 'ahq-f-concrete', purpose: 'Overflow design & contracts' },
  'Executive Suite': { label: 'Command Annex', color: '#D97706', floor: 'ahq-f-parquet', purpose: 'Overflow planning & coordination' },
};

function pickAnnexTheme(bayAgents: AgentProfile[], bayNumber: number): { id: RoomId; color: string; floor: string; purpose: string } {
  if (bayAgents.length === 0) {
    return {
      id: `Reserve Annex ${bayNumber}`,
      color: '#64748B',
      floor: 'ahq-f-carpet',
      purpose: 'Reserve expansion workspace',
    };
  }
  const counts = new Map<RoomLocation, number>();
  for (const agent of bayAgents) {
    const loc = AGENT_ROOMS.some((r) => r.id === agent.roomLocation) ? agent.roomLocation : 'Dev Bay';
    counts.set(loc, (counts.get(loc) ?? 0) + 1);
  }
  let topLoc: RoomLocation = 'Dev Bay';
  let topCount = -1;
  for (const [loc, count] of counts.entries()) {
    if (count > topCount) {
      topLoc = loc;
      topCount = count;
    }
  }
  const meta = ANNEX_META[topLoc];
  return { id: `${meta.label} ${bayNumber}`, color: meta.color, floor: meta.floor, purpose: meta.purpose };
}

function createWingBay(bayAgents: AgentProfile[], bx: number, bayY: number, bayNumber: number): RoomPlan {
  const theme = pickAnnexTheme(bayAgents, bayNumber);
  const xs = [bx + 96, bx + 212, bx + 328, bx + 444];
  return {
    id: theme.id,
    purpose: theme.purpose,
    color: theme.color,
    floor: theme.floor,
    rect: { x: bx, y: bayY, w: 568, h: WING_BAY_H },
    sign: { x: bx + 16, y: bayY + 10 },
    slots: [...row(xs, bayY + 86, 'down'), ...row(xs, bayY + 228, 'up')],
  };
}

/**
 * Builds the full floor plan, expanding dynamically with structured annex wing rows
 * below y = 760 whenever agents overflow the 25 base room desk slots.
 */
export function buildOfficeLayout(agents: AgentProfile[]): OfficeLayout {
  const free = new Map<RoomId, Slot[]>(AGENT_ROOMS.map((r) => [r.id, [...r.slots]]));
  const seats = new Map<string, Seat>();
  const spill: AgentProfile[] = [];

  for (const a of agents) {
    const room: RoomId = AGENT_ROOMS.some((r) => r.id === a.roomLocation) ? a.roomLocation : 'Dev Bay';
    const slot = free.get(room)?.shift();
    if (slot) seats.set(a.id, { slot, room });
    else spill.push(a);
  }

  const overflow: AgentProfile[] = [];
  for (const a of spill) {
    let seated = false;
    for (const id of SPILL_ORDER) {
      const slot = free.get(id)?.shift();
      if (slot) {
        seats.set(a.id, { slot, room: id });
        seated = true;
        break;
      }
    }
    if (!seated) overflow.push(a);
  }

  if (overflow.length === 0) {
    return {
      planW: PLAN_W,
      planH: PLAN_H,
      rooms: ROOMS,
      doors: DOORS,
      windows: WINDOWS,
      glass: GLASS,
      corridor: BASE_CORRIDOR,
      annexCorridors: [],
      seats,
      wingCount: 0,
      overflowCount: 0,
    };
  }

  const orderedOverflow = [...overflow].sort((a, b) => {
    const ia = DEPT_ORDER.indexOf(a.roomLocation);
    const ib = DEPT_ORDER.indexOf(b.roomLocation);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  const wingCount = Math.ceil(orderedOverflow.length / SLOTS_PER_WING_ROW);
  const planH = PLAN_H + wingCount * WING_ROW_H;
  const rooms: RoomPlan[] = [...ROOMS];
  const doors: Door[] = [...DOORS, { x: 300, y: 728, len: 44, orient: 'h', dir: 1 }, { x: 860, y: 728, len: 44, orient: 'h', dir: 1 }];
  // Base bottom wall becomes interior when expansion wings exist; move bottom windows to final wing wall.
  const windows: Rect[] = WINDOWS.filter((w) => w.y < 729);
  const glass: Array<[number, number, number, number]> = [...GLASS];
  const annexCorridors: Rect[] = [];

  for (let rowIdx = 0; rowIdx < wingCount; rowIdx += 1) {
    const rowTop = 728 + rowIdx * WING_ROW_H;
    annexCorridors.push({ x: 32, y: rowTop, w: 1136, h: WING_CORRIDOR_H });
    const bayY = rowTop + WING_CORRIDOR_H;

    if (rowIdx > 0) {
      doors.push(
        { x: 300, y: rowTop, len: 44, orient: 'h', dir: 1 },
        { x: 860, y: rowTop, len: 44, orient: 'h', dir: 1 },
      );
    }

    for (let side = 0; side < 2; side += 1) {
      const bayIdx = rowIdx * 2 + side;
      const bx = side === 0 ? 32 : 600;
      const bayAgents = orderedOverflow.slice(bayIdx * SLOTS_PER_WING_BAY, (bayIdx + 1) * SLOTS_PER_WING_BAY);
      const bayRoom = createWingBay(bayAgents, bx, bayY, bayIdx + 1);
      rooms.push(bayRoom);
      doors.push({ x: bx + 128, y: bayY, len: 40, orient: 'h', dir: 1 });
      glass.push([bx + 16, bayY, bx + 122, bayY], [bx + 174, bayY, bx + 552, bayY]);
      bayAgents.forEach((agent, idx) => {
        seats.set(agent.id, { slot: bayRoom.slots[idx], room: bayRoom.id });
      });
    }

    windows.push(
      { x: 21, y: bayY + 28, w: 10, h: 244 },
      { x: 1169, y: bayY + 28, w: 10, h: 244 },
    );
  }

  windows.push(
    { x: 60, y: planH - 31, w: 480, h: 10 },
    { x: 660, y: planH - 31, w: 480, h: 10 },
  );

  return {
    planW: PLAN_W,
    planH,
    rooms,
    doors,
    windows,
    glass,
    corridor: BASE_CORRIDOR,
    annexCorridors,
    seats,
    wingCount,
    overflowCount: orderedOverflow.length,
  };
}

/** Seats every agent at a non-overlapping desk in base rooms or dynamic expansion wings. */
export function assignSeats(agents: AgentProfile[]): Map<string, Seat> {
  return buildOfficeLayout(agents).seats;
}
