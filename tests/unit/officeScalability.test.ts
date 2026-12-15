import { describe, expect, it } from 'vitest';
import type { AgentProfile, RoomLocation } from '../../src/types';
import {
  PLAN_H,
  PLAN_W,
  ROOMS,
  SLOTS_PER_WING_BAY,
  assignSeats,
  buildOfficeLayout,
  type OfficeLayout,
} from '../../src/components/agents/office/officePlan';
import {
  BUBBLE_GAP,
  BUBBLE_MAX_W,
  MAX_EXPANDED_BUBBLES,
  buildAgentObstacles,
  computePillMaxWidths,
  estimateBubbleSize,
  layoutOfficeBubbles,
  partitionSpeakingBubbles,
  type BubbleInput,
  type PlacedBubble,
} from '../../src/components/agents/office/bubbleLayout';
import { computeFocusView } from '../../src/components/agents/PanZoom';

const ALL_ROOMS: RoomLocation[] = [
  'Executive Suite',
  'Architecture Lab',
  'QA Vault',
  'Dev Bay',
  'Incubator Pod',
];

function makeAgent(
  id: string,
  roomLocation: RoomLocation,
  status: AgentProfile['status'] = 'coding',
): AgentProfile {
  return {
    id,
    name: `Agent ${id}`,
    role: 'backend',
    title: `Specialist ${id}`,
    description: '',
    avatar: id.slice(0, 2).toUpperCase(),
    accentColor: '#3b82f6',
    department: 'Engineering',
    systemPrompt: '',
    model: 'anthropic:cli:claude-sonnet-4',
    modelLocked: false,
    capabilities: [],
    reviewResponsibilities: '',
    taskHistory: [],
    autonomyLevel: 'Semi-Autonomous',
    status,
    roomLocation,
    taskProgress: 0,
    thoughtStream: [],
    velocityMetrics: { tasksCompleted: 0, tasksFailed: 0, totalDurationMs: 0 },
    tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCostUSD: 0, unpricedTokens: 0, calls: 0 },
    canvasPosition: { x: 0, y: 0 },
  };
}

function makeMultiDeptAgents(count: number): AgentProfile[] {
  return Array.from({ length: count }, (_, i) => makeAgent(`multi-${i}`, ALL_ROOMS[i % ALL_ROOMS.length]));
}

function makeSingleRoomAgents(count: number, room: RoomLocation = 'Dev Bay'): AgentProfile[] {
  return Array.from({ length: count }, (_, i) => makeAgent(`single-${i}`, room));
}

function assertValidLayout(layout: OfficeLayout, agents: AgentProfile[]) {
  expect(layout.seats.size).toBe(agents.length);
  const coords = new Set<string>();
  const roomIds = new Set<string>();
  const roomById = new Map(layout.rooms.map((r) => [r.id, r]));

  for (const r of layout.rooms) {
    expect(roomIds.has(r.id)).toBe(false);
    roomIds.add(r.id);
    expect(r.rect.x).toBeGreaterThanOrEqual(0);
    expect(r.rect.y).toBeGreaterThanOrEqual(0);
    expect(r.rect.x + r.rect.w).toBeLessThanOrEqual(layout.planW);
    expect(r.rect.y + r.rect.h).toBeLessThanOrEqual(layout.planH);
  }

  for (const agent of agents) {
    const seat = layout.seats.get(agent.id);
    expect(seat).toBeDefined();
    const { x, y } = seat!.slot;
    const key = `${x},${y}`;
    expect(coords.has(key), `Duplicate seat coordinate ${key} for ${agent.id}`).toBe(false);
    coords.add(key);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThanOrEqual(layout.planW);
    expect(y).toBeLessThanOrEqual(layout.planH);

    const room = roomById.get(seat!.room);
    expect(room).toBeDefined();
    expect(x).toBeGreaterThanOrEqual(room!.rect.x);
    expect(x).toBeLessThanOrEqual(room!.rect.x + room!.rect.w);
    expect(y).toBeGreaterThanOrEqual(room!.rect.y);
    expect(y).toBeLessThanOrEqual(room!.rect.y + room!.rect.h);
  }

  // assignSeats must produce the same zero-overlap seat coordinates
  const assigned = assignSeats(agents);
  expect(assigned.size).toBe(agents.length);
  const assignedCoords = new Set([...assigned.values()].map((s) => `${s.slot.x},${s.slot.y}`));
  expect(assignedCoords.size).toBe(agents.length);
}

function bubblesOverlap(a: PlacedBubble, b: PlacedBubble, gap = 0): boolean {
  return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}

describe('office floorplan scalability & expansion wings', () => {
  it.each([1, 12, 24])('keeps %i multi-department and single-room agents inside base 1200x760 floorplan without collisions', (count) => {
    for (const agents of [makeMultiDeptAgents(count), makeSingleRoomAgents(count, 'Dev Bay')]) {
      const layout = buildOfficeLayout(agents);
      expect(layout.planW).toBe(PLAN_W);
      expect(layout.planH).toBe(PLAN_H);
      expect(layout.wingCount).toBe(0);
      expect(layout.overflowCount).toBe(0);
      expect(layout.rooms).toHaveLength(ROOMS.length);
      assertValidLayout(layout, agents);
    }
  });

  it.each([36, 64, 100])('expands into structured annex wings with zero seat overlap for %i multi-department agents', (count) => {
    const agents = makeMultiDeptAgents(count);
    const layout = buildOfficeLayout(agents);
    expect(layout.planW).toBe(PLAN_W);
    expect(layout.planH).toBeGreaterThan(PLAN_H);
    expect(layout.wingCount).toBeGreaterThanOrEqual(1);
    expect(layout.overflowCount).toBe(count - 25);
    expect(layout.annexCorridors).toHaveLength(layout.wingCount);
    expect(layout.rooms).toHaveLength(ROOMS.length + layout.wingCount * 2);

    for (const wingRoom of layout.rooms.slice(ROOMS.length)) {
      expect(wingRoom.slots.length).toBeGreaterThanOrEqual(SLOTS_PER_WING_BAY);
      expect(wingRoom.rect.y).toBeGreaterThanOrEqual(PLAN_H);
    }
    assertValidLayout(layout, agents);
  });

  it.each([36, 64])('handles heavy single-room overflow (%i agents in Dev Bay) with clean wing expansion', (count) => {
    const agents = makeSingleRoomAgents(count, 'Dev Bay');
    const layout = buildOfficeLayout(agents);
    expect(layout.wingCount).toBeGreaterThanOrEqual(1);
    expect(layout.overflowCount).toBe(count - 25);
    assertValidLayout(layout, agents);

    const pills = computePillMaxWidths(layout.seats);
    for (const w of pills.values()) {
      expect(w).toBeGreaterThanOrEqual(66);
    }
  });

  it('places >20 simultaneous speech bubbles on an expanded floorplan with zero pairwise overlaps', () => {
    const agents = makeMultiDeptAgents(48);
    const layout = buildOfficeLayout(agents);
    const pillWidths = computePillMaxWidths(layout.seats);
    const roomRects = new Map(layout.rooms.map((r) => [r.id, r.rect]));
    const speakers = agents.slice(0, 26);
    const inputs: BubbleInput[] = speakers.map((a, idx) => {
      const seat = layout.seats.get(a.id)!;
      const est = estimateBubbleSize(`Implementing parallel worker module #${idx} and verifying contracts`);
      return {
        id: a.id,
        x: seat.slot.x,
        y: seat.slot.y,
        facing: seat.slot.facing,
        w: Math.min(BUBBLE_MAX_W, est.w),
        h: est.h,
        roomRect: roomRects.get(seat.room),
        priority: idx < 3,
      };
    });

    const placed = layoutOfficeBubbles(inputs, {
      planW: layout.planW,
      planH: layout.planH,
      agentObstacles: buildAgentObstacles(layout.seats, pillWidths),
      signObstacles: layout.rooms.map((r) => ({ x: r.sign.x, y: r.sign.y, w: 168, h: 24 })),
    });

    expect(placed.size).toBe(26);
    const list = [...placed.values()];
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i];
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.y).toBeGreaterThanOrEqual(0);
      expect(a.x + a.w).toBeLessThanOrEqual(layout.planW);
      expect(a.y + a.h).toBeLessThanOrEqual(layout.planH);
      for (let j = i + 1; j < list.length; j += 1) {
        expect(bubblesOverlap(a, list[j], BUBBLE_GAP - 0.01)).toBe(false);
      }
    }
  });

  it('caps expanded speech bubbles at 12 and prioritizes selected, busy, and most recent speakers', () => {
    const underCap = Array.from({ length: 10 }, (_, i) => ({ id: `a-${i}`, busy: true, timestamp: i }));
    const small = partitionSpeakingBubbles(underCap);
    expect(small.expanded).toHaveLength(10);
    expect(small.overflow).toHaveLength(0);

    const candidates = [
      ...Array.from({ length: 15 }, (_, i) => ({ id: `idle-${i}`, selected: false, busy: false, timestamp: 100 + i })),
      ...Array.from({ length: 10 }, (_, i) => ({ id: `busy-${i}`, selected: false, busy: true, timestamp: 200 + i })),
      { id: 'selected-idle', selected: true, busy: false, timestamp: 1 },
    ];
    const { expanded, overflow } = partitionSpeakingBubbles(candidates);
    expect(expanded).toHaveLength(MAX_EXPANDED_BUBBLES);
    expect(overflow).toHaveLength(candidates.length - MAX_EXPANDED_BUBBLES);
    expect(expanded[0].id).toBe('selected-idle');
    expect(expanded.slice(1, 11).every((c) => c.busy)).toBe(true);
    expect(expanded[11].id).toBe('idle-14');
  });

  it('computes centered, zoom-clamped PanZoom focus transforms', () => {
    const focused = computeFocusView(1000, 700, 928, 950, undefined, 0.45);
    expect(focused.zoom).toBe(0.95);
    expect(focused.x).toBeCloseTo(500 - 928 * 0.95, 5);
    expect(focused.y).toBeCloseTo(350 - 950 * 0.95, 5);

    const explicit = computeFocusView(800, 600, 400, 300, 5, 1);
    expect(explicit.zoom).toBe(2.5);
    expect(explicit.x).toBe(800 / 2 - 400 * 2.5);
    expect(explicit.y).toBe(600 / 2 - 300 * 2.5);
  });
});
