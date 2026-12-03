import { describe, expect, it } from 'vitest';
import type { AgentProfile } from '../../src/types';
import { assignSeats, PLAN_H, PLAN_W, ROOMS } from '../../src/components/agents/office/officePlan';
import {
  BUBBLE_GAP,
  BUBBLE_MAX_W,
  buildAgentObstacles,
  computeLeaderLine,
  computePillMaxWidths,
  estimateBubbleSize,
  layoutOfficeBubbles,
  type BubbleInput,
  type PlacedBubble,
} from '../../src/components/agents/office/bubbleLayout';

function overlaps(a: PlacedBubble, b: PlacedBubble, gap = 0): boolean {
  return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}

function makeAgent(id: string, name: string, roomLocation: AgentProfile['roomLocation']): AgentProfile {
  return {
    id,
    name,
    title: name,
    role: 'backend',
    roomLocation,
    model: 'anthropic:cli:claude-sonnet-4',
    modelLocked: false,
    status: 'working',
    accentColor: '#3b82f6',
    systemPrompt: '',
    tools: [],
  };
}

function assertAllSeparatedAndBounded(placed: Map<string, PlacedBubble>, minGap = BUBBLE_GAP): void {
  const list = [...placed.values()];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.y).toBeGreaterThanOrEqual(0);
    expect(a.x + a.w).toBeLessThanOrEqual(PLAN_W);
    expect(a.y + a.h).toBeLessThanOrEqual(PLAN_H);
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      expect(overlaps(a, b, minGap - 0.01), `Overlap between ${a.id} and ${b.id}`).toBe(false);
    }
  }
}

describe('office speech bubble & name pill layout', () => {
  it('separates two adjacent side-by-side agents in Dev Bay cleanly with >= 10px gap', () => {
    const devRect = ROOMS.find((r) => r.id === 'Dev Bay')!.rect;
    const inputs: BubbleInput[] = [
      { id: 'pulse', x: 122, y: 548, facing: 'up', w: 164, h: 56, roomRect: devRect },
      { id: 'titan', x: 218, y: 548, facing: 'up', w: 164, h: 56, roomRect: devRect },
    ];
    const placed = layoutOfficeBubbles(inputs, { planW: PLAN_W, planH: PLAN_H });
    assertAllSeparatedAndBounded(placed);
    expect(placed.get('pulse')!.x).toBeLessThan(placed.get('titan')!.x);
  });

  it('separates three adjacent agents in QA Vault without clipping borders', () => {
    const qaRect = ROOMS.find((r) => r.id === 'QA Vault')!.rect;
    const inputs: BubbleInput[] = [
      { id: 'sentinel', x: 806, y: 140, facing: 'up', w: 164, h: 56, roomRect: qaRect },
      { id: 'qa-2', x: 906, y: 140, facing: 'up', w: 164, h: 56, roomRect: qaRect },
      { id: 'qa-3', x: 1006, y: 140, facing: 'up', w: 164, h: 56, roomRect: qaRect },
    ];
    const placed = layoutOfficeBubbles(inputs, { planW: PLAN_W, planH: PLAN_H });
    assertAllSeparatedAndBounded(placed);
  });

  it('keeps all 8 Incubator Pod seats separated and avoids Row 1 avatars when Row 2 talks', () => {
    const pod = ROOMS.find((r) => r.id === 'Incubator Pod')!;
    const inputs: BubbleInput[] = pod.slots.map((slot, i) => ({
      id: `intern-${i + 1}`,
      x: slot.x,
      y: slot.y,
      facing: slot.facing,
      w: 156,
      h: 54,
      roomRect: pod.rect,
    }));
    const seats = new Map(pod.slots.map((slot, i) => [`intern-${i + 1}`, { slot, room: 'Incubator Pod' as const }]));
    const pillWidths = computePillMaxWidths(seats);
    const placed = layoutOfficeBubbles(inputs, {
      planW: PLAN_W,
      planH: PLAN_H,
      agentObstacles: buildAgentObstacles(seats, pillWidths),
    });
    assertAllSeparatedAndBounded(placed);

    // Every Row 2 bubble should stay clear of Row 1 avatar circles
    const row1Avatars = pod.slots.slice(0, 4).map((s) => ({ x: s.x - 15, y: s.y - 15, w: 30, h: 30 }));
    for (let i = 4; i < 8; i++) {
      const b = placed.get(`intern-${i + 1}`)!;
      for (const av of row1Avatars) {
        const hit = b.x < av.x + av.w && b.x + b.w > av.x && b.y < av.y + av.h && b.y + b.h > av.y;
        expect(hit).toBe(false);
      }
    }
  });

  it('guarantees zero pairwise overlap under 18-agent full-capacity crowd stress with max bubble widths', () => {
    const agents: AgentProfile[] = [
      makeAgent('mgr', 'Sovereign', 'Executive Suite'),
      makeAgent('arch1', 'Aegis', 'Architecture Lab'),
      makeAgent('arch2', 'Apollo', 'Architecture Lab'),
      makeAgent('qa1', 'Sentinel', 'QA Vault'),
      makeAgent('qa2', 'Auditor', 'QA Vault'),
      makeAgent('qa3', 'Verifier', 'QA Vault'),
      ...Array.from({ length: 8 }, (_, i) => makeAgent(`dev-${i}`, `DevLongAgentName-${i}`, 'Dev Bay')),
      ...Array.from({ length: 4 }, (_, i) => makeAgent(`jr-${i}`, `JuniorAgent-${i}`, 'Incubator Pod')),
    ];
    const seats = assignSeats(agents);
    const pillWidths = computePillMaxWidths(seats);
    const inputs: BubbleInput[] = agents.map((a) => {
      const seat = seats.get(a.id)!;
      const roomRect = ROOMS.find((r) => r.id === seat.room)?.rect;
      return {
        id: a.id,
        x: seat.slot.x,
        y: seat.slot.y,
        facing: seat.slot.facing,
        w: BUBBLE_MAX_W,
        h: 64,
        roomRect,
      };
    });
    const placed = layoutOfficeBubbles(inputs, {
      planW: PLAN_W,
      planH: PLAN_H,
      agentObstacles: buildAgentObstacles(seats, pillWidths),
      signObstacles: ROOMS.map((r) => ({ x: r.sign.x, y: r.sign.y, w: 150, h: 24 })),
    });
    expect(placed.size).toBe(18);
    assertAllSeparatedAndBounded(placed);
  });

  it('lets a selected priority agent keep its home slot while its neighbor moves aside', () => {
    const devRect = ROOMS.find((r) => r.id === 'Dev Bay')!.rect;
    const placed = layoutOfficeBubbles(
      [
        { id: 'a', x: 122, y: 548, facing: 'up', w: 164, h: 56, roomRect: devRect, priority: false },
        { id: 'b', x: 218, y: 548, facing: 'up', w: 164, h: 56, roomRect: devRect, priority: true },
      ],
      { planW: PLAN_W, planH: PLAN_H },
    );
    const b = placed.get('b')!;
    const a = placed.get('a')!;
    expect(b.displaced).toBe(false);
    expect(Math.abs((b.x + b.w / 2) - 218)).toBeLessThanOrEqual(40);
    expect(overlaps(a, b, BUBBLE_GAP - 0.01)).toBe(false);

    const leader = computeLeaderLine(a);
    expect(typeof leader.visible).toBe('boolean');
  });

  it('caps same-row pill max widths below desk spacing and bounds bubble size estimates', () => {
    const seats = new Map([
      ['dev1', { slot: { x: 122, y: 548, facing: 'up' as const }, room: 'Dev Bay' as const }],
      ['dev2', { slot: { x: 218, y: 548, facing: 'up' as const }, room: 'Dev Bay' as const }],
      ['qa1', { slot: { x: 806, y: 140, facing: 'up' as const }, room: 'QA Vault' as const }],
      ['qa2', { slot: { x: 906, y: 140, facing: 'up' as const }, room: 'QA Vault' as const }],
      ['corridor1', { slot: { x: 120, y: 298, facing: 'up' as const }, room: 'Dev Bay' as const }],
      ['corridor2', { slot: { x: 200, y: 298, facing: 'up' as const }, room: 'Dev Bay' as const }],
      ['solo', { slot: { x: 140, y: 92, facing: 'down' as const }, room: 'Executive Suite' as const }],
    ]);
    const caps = computePillMaxWidths(seats);
    expect(caps.get('dev1')).toBeLessThanOrEqual(86);
    expect(caps.get('dev2')).toBeLessThanOrEqual(86);
    expect(caps.get('qa1')).toBeLessThanOrEqual(90);
    expect(caps.get('corridor1')).toBeLessThanOrEqual(70);
    expect(caps.get('solo')).toBe(112);

    const est = estimateBubbleSize('Implementing checkout API routes and tests');
    expect(est.w).toBeLessThanOrEqual(BUBBLE_MAX_W);
    expect(est.h).toBeGreaterThan(24);
  });
});
