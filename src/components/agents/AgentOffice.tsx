import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Moon, Search, Sun, SunMoon, Users, X } from 'lucide-react';
import { useAgentStore } from '@/store/useAgentStore';
import type { AgentProfile } from '@/types';
import { isBusy, statusTone, type Tone } from '@/components/ui/helpers';
import { Select } from '@/components/ui/primitives';
import { cn } from '@/utils/cn';
import { FlowLayer } from './FlowLayer';
import { PanZoom, type FocusTarget } from './PanZoom';
import { useAgentFlows, useRecentAgentMessages, useReducedMotion } from './flows';
import { AgentAvatar, VizSidebar } from './vizShared';
import {
  INNER,
  ROOMS,
  buildOfficeLayout,
  lightsFor,
  type OfficeLayout,
  type RoomId,
  type Slot,
} from './office/officePlan';
import {
  BUBBLE_MAX_W,
  MAX_EXPANDED_BUBBLES,
  buildAgentObstacles,
  computeLeaderLine,
  computePillMaxWidths,
  estimateBubbleSize,
  layoutOfficeBubbles,
  partitionSpeakingBubbles,
} from './office/bubbleLayout';
import {
  AnnexCorridorDecor,
  BeanBag,
  Bookshelf,
  BreakRoomFixtures,
  Camera,
  Chair,
  ConferenceTable,
  Desk,
  DoorSwing,
  DraftingTable,
  Extinguisher,
  Laptop,
  OfficeDefs,
  Plant,
  Printer,
  RoundTable,
  Rug,
  ServerRack,
  Sofa,
  StandingDesk,
  Stairs,
  TestBench,
  Whiteboard,
  WindowPane,
  WingBayDecor,
  deskDepth,
} from './office/officeArt';

const WALL = '#3b4048';
const MINI_MAX_W = 168;
const MINI_MAX_H = 140;
const STATUS_DOT: Record<Tone, string> = { accent: '#5b9bff', success: '#22c55e', warning: '#f59e0b', danger: '#ef4444', neutral: '#9ca3af' };
type LightMode = 'auto' | 'day' | 'night';
type StatusFilter = 'all' | 'working' | 'idle';

const Scenery = memo(function Scenery({ night, layout }: { night: boolean; layout: OfficeLayout }) {
  const { planW, planH, rooms, doors, windows, glass, annexCorridors } = layout;
  const innerH = planH - 64;
  const wingRooms = rooms.slice(ROOMS.length);

  return (
    <g>
      <rect width={planW} height={planH} rx={16} fill={night ? '#141920' : '#c4c7bf'} />
      <rect x={0} y={282} width={24} height={32} fill={night ? '#232934' : '#dbd8d0'} />
      <rect x={INNER.x} y={INNER.y} width={INNER.w} height={innerH} fill="url(#ahq-f-tile)" />
      {rooms.map((r) => <rect key={r.id} x={r.rect.x} y={r.rect.y} width={r.rect.w} height={r.rect.h} fill={`url(#${r.floor})`} />)}
      <rect x={INNER.x} y={INNER.y} width={INNER.w} height={innerH} filter="url(#ahq-grain)" opacity={0.5} style={{ mixBlendMode: 'multiply' }} />
      {night ? null : (
        <g>
          <rect x={INNER.x} y={INNER.y} width={INNER.w} height={120} fill="url(#ahq-sun-down)" />
          <rect x={INNER.x} y={INNER.y} width={110} height={innerH} fill="url(#ahq-sun-right)" />
          <rect x={INNER.x} y={planH - 132} width={INNER.w} height={100} fill="url(#ahq-sun-up)" />
        </g>
      )}

      <Rug x={70} y={287} w={1010} h={22} fill="#5a4a3d" border="#8a7358" />
      <rect x={34} y={282} width={22} height={32} rx={2} fill="#2f2f2f" />
      <Stairs x={1100} y={266} w={66} h={64} />
      <Plant x={1084} y={277} s={0.75} />
      <Plant x={1084} y={319} s={0.75} />

      <Bookshelf x={44} y={36} w={192} />
      <Rug x={48} y={180} w={184} h={74} fill="#6b2f2f" border="#c9a26b" />
      <Sofa x={52} y={222} w={150} rot={180} frame="#3a2e2a" back="#4a3a34" seat="#5a4840" />
      <g filter="url(#ahq-sh)">
        <rect x={96} y={186} width={56} height={24} rx={3} fill="url(#ahq-walnut)" />
      </g>
      <Plant x={110} y={198} s={0.42} />
      <ConferenceTable cx={312} cy={122} rx={58} ry={30} />
      <rect x={402} y={94} width={5} height={56} rx={1} fill="#111" />
      <Plant x={392} y={52} />
      <Plant x={390} y={240} s={0.9} />

      <Bookshelf x={430} y={36} w={100} />
      <Whiteboard x={540} y={38} len={96} />
      <DraftingTable x={648} y={50} />
      <BeanBag x={696} y={198} color="#7c5cbf" />
      <BeanBag x={662} y={216} color="#c2683b" />
      <Plant x={726} y={244} s={0.9} />
      <Plant x={430} y={244} s={0.8} />

      {[44, 82, 120, 158, 196].map((y, i) => <ServerRack key={y} x={1104} y={y} seed={i} />)}
      <TestBench x={862} y={210} w={190} h={40} />
      <Camera x={752} y={42} rot={45} />
      <Extinguisher x={1090} y={250} />
      <Plant x={762} y={246} s={0.8} />

      <Printer x={600} y={348} />
      <StandingDesk x={556} y={450} />
      <Whiteboard x={652} y={410} len={110} vertical />
      <Rug x={48} y={624} w={250} h={92} fill="#2f4858" border="#9fb7c4" />
      <Sofa x={60} y={688} w={160} rot={180} />
      <Sofa x={236} y={640} w={44} h={40} rot={90} frame="#5b4636" back="#6e5643" seat="#86694f" pillow="#e2e8f0" />
      <g filter="url(#ahq-sh)">
        <rect x={100} y={646} width={70} height={26} rx={13} fill="url(#ahq-oak)" />
      </g>
      <Laptop x={124} y={659} rot={6} />
      <Plant x={52} y={352} s={0.9} />
      <Plant x={290} y={352} s={0.8} />
      <Plant x={650} y={712} s={0.9} />

      <Bookshelf x={1162} y={380} w={150} rot={90} />
      <BreakRoomFixtures night={night} />

      {annexCorridors.map((rect, idx) => <AnnexCorridorDecor key={idx} rect={rect} />)}
      {wingRooms.map((r, idx) => <WingBayDecor key={r.id} rect={r.rect} index={idx} />)}

      {rooms.map((r) => <rect key={r.id} x={r.rect.x} y={r.rect.y} width={r.rect.w} height={r.rect.h} fill="none" stroke={WALL} strokeWidth={8} />)}
      <rect x={26} y={26} width={planW - 52} height={planH - 52} rx={4} fill="none" stroke={WALL} strokeWidth={12} />
      {glass.map(([x1, y1, x2, y2]) => (
        <g key={`${x1}-${y1}`}>
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={night ? '#3c5a70' : '#d3ecf8'} strokeWidth={4.5} />
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#59606a" strokeWidth={4.5} strokeDasharray="2 46" />
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#7fb6d6" strokeWidth={0.8} />
        </g>
      ))}
      {windows.map((w) => <WindowPane key={`${w.x}-${w.y}`} r={w} night={night} />)}
      {doors.map((d) => <DoorSwing key={`${d.x}-${d.y}-${d.orient}`} door={d} />)}
    </g>
  );
});

function OptionalDecor({ devRow, incubatorRow }: { devRow: boolean; incubatorRow: boolean }) {
  return (
    <g>
      {devRow ? null : (
        <g>
          {[392, 452, 512, 566].map((x) => <Chair key={'t' + x} x={x} y={640} rot={180} color="#6b7280" back="#4b5563" />)}
          {[392, 452, 512, 566].map((x) => <Chair key={'b' + x} x={x} y={694} color="#6b7280" back="#4b5563" />)}
          <g filter="url(#ahq-sh)">
            <rect x={364} y={654} width={232} height={28} rx={3} fill="url(#ahq-oak)" />
          </g>
          <Laptop x={420} y={668} rot={4} />
          <Laptop x={530} y={668} rot={176} />
        </g>
      )}
      {incubatorRow ? null : (
        <g>
          <BeanBag x={760} y={512} color="#e0784f" />
          <BeanBag x={802} y={524} color="#5b8def" />
          <RoundTable x={960} y={508} r={14} chairs={3} />
          <Plant x={1110} y={524} />
        </g>
      )}
    </g>
  );
}

interface OfficeHudProps {
  totalCount: number;
  workingCount: number;
  idleCount: number;
  wingCount: number;
  lightMode: LightMode;
  onLightMode: (mode: LightMode) => void;
  statusFilter: StatusFilter;
  onStatusFilter: (filter: StatusFilter) => void;
  roomFilter: string;
  onRoomFilter: (roomId: string) => void;
  rooms: OfficeLayout['rooms'];
  roomStats: Map<RoomId, { members: number; working: number }>;
  searchQuery: string;
  onSearchQuery: (q: string) => void;
  rosterOpen: boolean;
  onToggleRoster: () => void;
  matchedAgents: AgentProfile[];
  selectedId: string | null;
  seats: OfficeLayout['seats'];
  isFiltered: boolean;
  onJumpToAgent: (agentId: string) => void;
  onResetFilters: () => void;
}

function OfficeHud({
  totalCount,
  workingCount,
  idleCount,
  wingCount,
  lightMode,
  onLightMode,
  statusFilter,
  onStatusFilter,
  roomFilter,
  onRoomFilter,
  rooms,
  roomStats,
  searchQuery,
  onSearchQuery,
  rosterOpen,
  onToggleRoster,
  matchedAgents,
  selectedId,
  seats,
  isFiltered,
  onJumpToAgent,
  onResetFilters,
}: OfficeHudProps) {
  const showChips = isFiltered || rosterOpen;

  return (
    <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="ahq-glass pointer-events-auto flex items-center gap-2.5 rounded-xl px-3 py-1.5" aria-live="polite">
          <span className="relative flex h-2 w-2">
            <span className={cn('absolute inline-flex h-full w-full rounded-full bg-success opacity-60', workingCount > 0 && 'animate-ping')} />
            <span className={cn('relative inline-flex h-2 w-2 rounded-full', workingCount > 0 ? 'bg-success' : 'bg-fg-subtle')} />
          </span>
          <div className="leading-tight">
            <div className="text-[12px] font-semibold text-fg">
              Live office
              {wingCount > 0 ? <span className="ml-1.5 font-normal text-fg-muted">· {wingCount} {wingCount === 1 ? 'wing' : 'wings'}</span> : null}
            </div>
            <div className="text-[11px] text-fg-muted">
              {workingCount > 0 ? `${workingCount} of ${totalCount} ${totalCount === 1 ? 'agent' : 'agents'} working` : `${totalCount} ${totalCount === 1 ? 'agent' : 'agents'} standing by`}
            </div>
          </div>
        </div>

        <div className="flex max-w-full flex-wrap items-center justify-end gap-1.5">
          <div data-no-pan className="ahq-glass pointer-events-auto flex max-w-full flex-wrap items-center gap-1 rounded-xl p-1">
            <div className="flex items-center gap-0.5 rounded-lg bg-surface-2/60 p-0.5" role="group" aria-label="Filter agents by status">
              {(
                [
                  ['all', 'All', totalCount],
                  ['working', 'Working', workingCount],
                  ['idle', 'Idle', idleCount],
                ] as const
              ).map(([id, label, count]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={statusFilter === id}
                  onClick={() => onStatusFilter(id)}
                  className={cn(
                    'flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 text-[11px] transition-colors',
                    statusFilter === id ? 'bg-surface-3 font-medium text-fg shadow-sm' : 'text-fg-muted hover:text-fg',
                  )}
                >
                  <span>{label}</span>
                  <span className="font-mono text-[10px] opacity-70">{count}</span>
                </button>
              ))}
            </div>

            <Select
              aria-label="Filter by room or wing"
              value={roomFilter}
              onChange={(e) => onRoomFilter(e.target.value)}
              className="h-6 w-auto min-w-[118px] max-w-[164px] rounded-lg bg-surface/80 pl-2 pr-1.5 text-[11px]"
            >
              <option value="all">All rooms ({rooms.length})</option>
              {rooms.map((r) => {
                const count = roomStats.get(r.id)?.members ?? 0;
                return (
                  <option key={r.id} value={r.id}>
                    {r.id}{count > 0 ? ` (${count})` : ''}
                  </option>
                );
              })}
            </Select>

            <div className="relative flex min-w-0 items-center">
              <Search aria-hidden className="pointer-events-none absolute left-2 h-3 w-3 text-fg-subtle" />
              <input
                type="text"
                aria-label="Search office agents"
                placeholder="Find agent…"
                value={searchQuery}
                onChange={(e) => onSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && matchedAgents[0]) {
                    e.preventDefault();
                    onJumpToAgent(matchedAgents[0].id);
                  } else if (e.key === 'Escape' && searchQuery) {
                    e.preventDefault();
                    onSearchQuery('');
                  }
                }}
                className="h-6 w-28 rounded-lg border border-line bg-surface/80 pl-6 pr-5 text-[11px] text-fg placeholder:text-fg-subtle focus:border-accent focus:outline-none sm:w-36"
              />
              {searchQuery ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => onSearchQuery('')}
                  className="absolute right-1 rounded p-0.5 text-fg-subtle hover:text-fg"
                >
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>

            <button
              type="button"
              aria-expanded={showChips}
              onClick={onToggleRoster}
              title="Toggle quick-jump agent roster"
              className={cn(
                'flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[11px] transition-colors',
                showChips ? 'bg-accent-soft font-medium text-accent' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
              )}
            >
              <Users className="h-3 w-3" />
              <span>Jump</span>
            </button>
          </div>

          <div data-no-pan className="ahq-glass pointer-events-auto flex items-center gap-0.5 rounded-xl p-0.5" role="radiogroup" aria-label="Lighting">
            {(
              [
                ['auto', SunMoon, 'Follow theme'],
                ['day', Sun, 'Day'],
                ['night', Moon, 'Night'],
              ] as const
            ).map(([mode, Icon, label]) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={lightMode === mode}
                title={label}
                onClick={() => onLightMode(mode)}
                className={cn(
                  'flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[11px] transition-colors duration-200',
                  lightMode === mode ? 'bg-surface-3 text-fg shadow-sm' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {label === 'Follow theme' ? 'Auto' : label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {showChips ? (
        <div
          data-no-pan
          role="region"
          aria-label="Agent quick jump"
          className="ahq-glass ahq-scroll pointer-events-auto flex max-h-32 flex-wrap items-center gap-1.5 overflow-y-auto rounded-xl px-2.5 py-2"
        >
          {matchedAgents.length === 0 ? (
            <div className="flex w-full items-center justify-between gap-2 text-[11.5px] text-fg-muted">
              <span>No agents match the active filter.</span>
              <button type="button" onClick={onResetFilters} className="rounded-md bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-fg hover:bg-surface-3">
                Reset filters
              </button>
            </div>
          ) : (
            matchedAgents.map((agent) => {
              const seat = seats.get(agent.id);
              const active = selectedId === agent.id;
              const label = agent.specialty || agent.internship?.specialty || seat?.room;
              return (
                <button
                  key={agent.id}
                  type="button"
                  onClick={() => onJumpToAgent(agent.id)}
                  title={`${agent.name} · ${agent.title}${seat ? ` (${seat.room})` : ''}`}
                  className={cn(
                    'inline-flex max-w-[200px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] transition-colors',
                    active
                      ? 'border-accent bg-accent-soft font-medium text-fg'
                      : 'border-line bg-surface/75 text-fg-muted hover:border-line-strong hover:text-fg',
                  )}
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: STATUS_DOT[statusTone(agent.status)] }} />
                  <span className="truncate font-medium text-fg">{agent.name}</span>
                  {label ? <span className="truncate text-[10px] text-fg-subtle">{label}</span> : null}
                </button>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}

export function AgentOffice() {
  const agents = useAgentStore((s) => s.agents);
  const activity = useAgentStore((s) => s.activity);
  const selectedId = useAgentStore((s) => s.selectedAgentId);
  const select = useAgentStore((s) => s.selectAgent);
  const theme = useAgentStore((s) => s.themeMode);
  const uiFontSize = useAgentStore((s) => s.typography.uiFontSize);
  const flows = useAgentFlows();
  const messages = useRecentAgentMessages();
  const reduced = useReducedMotion();
  const [lightMode, setLightMode] = useState<LightMode>('auto');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [roomFilter, setRoomFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [rosterOpen, setRosterOpen] = useState(false);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const focusSeq = useRef(0);
  const night = lightMode === 'auto' ? theme === 'dark' : lightMode === 'night';
  const bubbleRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [measuredSizes, setMeasuredSizes] = useState<Record<string, { w: number; h: number }>>({});

  const list = useMemo(() => Object.values(agents), [agents]);
  const layout = useMemo(() => buildOfficeLayout(list), [list]);
  const { planW, planH, rooms: layoutRooms, corridor, annexCorridors, seats, wingCount } = layout;

  const pillMaxWidths = useMemo(() => computePillMaxWidths(seats), [seats]);
  const roomRects = useMemo(() => new Map(layoutRooms.map((r) => [r.id, r.rect])), [layoutRooms]);
  const agentObstacles = useMemo(() => buildAgentObstacles(seats, pillMaxWidths), [seats, pillMaxWidths]);
  const signObstacles = useMemo(
    () => layoutRooms.map((r) => ({ x: r.sign.x, y: r.sign.y, w: 168, h: 24 })),
    [layoutRooms],
  );

  const lastSpokeAt = useMemo(() => {
    const out: Record<string, number> = {};
    for (const a of list) {
      if (a.speechBubble?.timestamp) out[a.id] = a.speechBubble.timestamp;
    }
    for (let i = activity.length - 1; i >= 0; i -= 1) {
      const ev = activity[i];
      if (ev.agentId && (!out[ev.agentId] || ev.timestamp > out[ev.agentId])) {
        out[ev.agentId] = ev.timestamp;
      }
    }
    return out;
  }, [list, activity]);

  const allSpeakingAgents = useMemo(
    () => list.filter((a) => Boolean(messages[a.id]) && seats.has(a.id)),
    [list, messages, seats],
  );

  const { expanded: expandedSpeaking, overflow: overflowSpeaking } = useMemo(() => {
    const candidates = allSpeakingAgents.map((agent, order) => ({
      agent,
      id: agent.id,
      selected: selectedId === agent.id,
      busy: isBusy(agent.status),
      timestamp: lastSpokeAt[agent.id] ?? 0,
      order,
    }));
    const res = partitionSpeakingBubbles(candidates, MAX_EXPANDED_BUBBLES);
    return {
      expanded: res.expanded.map((c) => c.agent),
      overflow: res.overflow.map((c) => c.agent),
    };
  }, [allSpeakingAgents, selectedId, lastSpokeAt]);

  const speakingKey = useMemo(
    () => expandedSpeaking.map((a) => `${a.id}:${messages[a.id] ?? ''}`).join('|'),
    [expandedSpeaking, messages],
  );

  useLayoutEffect(() => {
    const syncSizes = () => {
      const activeIds = new Set(expandedSpeaking.map((a) => a.id));
      setMeasuredSizes((prev) => {
        let changed = Object.keys(prev).some((id) => !activeIds.has(id));
        const next: Record<string, { w: number; h: number }> = {};
        for (const id of activeIds) {
          const el = bubbleRefs.current.get(id);
          if (el) {
            const w = el.offsetWidth;
            const h = el.offsetHeight;
            if (w > 0 && h > 0) {
              next[id] = { w, h };
              if (!prev[id] || Math.abs(prev[id].w - w) >= 1 || Math.abs(prev[id].h - h) >= 1) {
                changed = true;
              }
              continue;
            }
          }
          if (prev[id]) next[id] = prev[id];
        }
        return changed ? next : prev;
      });
    };

    syncSizes();
    if (typeof ResizeObserver === 'undefined' || expandedSpeaking.length === 0) return undefined;
    const ro = new ResizeObserver(() => syncSizes());
    for (const a of expandedSpeaking) {
      const el = bubbleRefs.current.get(a.id);
      if (el) ro.observe(el);
    }
    return () => ro.disconnect();
  }, [speakingKey, uiFontSize]);

  const fontScale = uiFontSize / 13;
  const placedBubbles = useMemo(() => {
    const inputs = expandedSpeaking.map((agent) => {
      const seat = seats.get(agent.id)!;
      const text = messages[agent.id] ?? '';
      const measured = measuredSizes[agent.id];
      const est = estimateBubbleSize(text, fontScale);
      return {
        id: agent.id,
        x: seat.slot.x,
        y: seat.slot.y,
        facing: seat.slot.facing,
        w: measured?.w ?? est.w,
        h: measured?.h ?? est.h,
        roomRect: roomRects.get(seat.room),
        priority: selectedId === agent.id,
      };
    });
    return layoutOfficeBubbles(inputs, {
      planW,
      planH,
      agentObstacles,
      signObstacles,
    });
  }, [expandedSpeaking, seats, messages, measuredSizes, fontScale, roomRects, planW, planH, agentObstacles, signObstacles, selectedId]);

  const bySlot = useMemo(() => {
    const m = new Map<Slot, AgentProfile>();
    list.forEach((a) => {
      const s = seats.get(a.id);
      if (s) m.set(s.slot, a);
    });
    return m;
  }, [list, seats]);

  const rooms = useMemo(() => {
    const m = new Map<RoomId, { members: number; working: number }>();
    list.forEach((a) => {
      const s = seats.get(a.id);
      if (!s) return;
      const cur = m.get(s.room) ?? { members: 0, working: 0 };
      m.set(s.room, { members: cur.members + 1, working: cur.working + (isBusy(a.status) ? 1 : 0) });
    });
    return m;
  }, [list, seats]);

  const effectiveRoomFilter = layoutRooms.some((r) => r.id === roomFilter) ? roomFilter : 'all';
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase();
  const isFiltered = statusFilter !== 'all' || effectiveRoomFilter !== 'all' || normalizedQuery.length > 0;

  const matchedAgents = useMemo(() => {
    return list.filter((agent) => {
      const busy = isBusy(agent.status);
      if (statusFilter === 'working' && !busy) return false;
      if (statusFilter === 'idle' && busy) return false;
      const seat = seats.get(agent.id);
      if (effectiveRoomFilter !== 'all' && seat?.room !== effectiveRoomFilter) return false;
      if (normalizedQuery) {
        const hay = [agent.name, agent.title, agent.role, agent.specialty, agent.focus, agent.internship?.specialty, seat?.room];
        if (!hay.some((v) => v?.toLocaleLowerCase().includes(normalizedQuery))) return false;
      }
      return true;
    });
  }, [list, statusFilter, effectiveRoomFilter, normalizedQuery, seats]);

  const matchedIds = useMemo(() => new Set(matchedAgents.map((a) => a.id)), [matchedAgents]);

  const focusPoint = (x: number, y: number, zoom?: number) => {
    focusSeq.current += 1;
    setFocusTarget({ x, y, zoom, seq: focusSeq.current });
  };

  const jumpToAgent = (agentId: string) => {
    const seat = seats.get(agentId);
    if (seat) focusPoint(seat.slot.x, seat.slot.y);
    select(agentId);
  };

  const handleRoomFilter = (next: string) => {
    setRoomFilter(next);
    if (next !== 'all') {
      const target = layoutRooms.find((r) => r.id === next);
      if (target) focusPoint(target.rect.x + target.rect.w / 2, target.rect.y + target.rect.h / 2, 0.9);
    }
  };

  const resetFilters = () => {
    setStatusFilter('all');
    setRoomFilter('all');
    setSearchQuery('');
    setRosterOpen(false);
  };

  const pointOf = (id: string) => {
    const s = seats.get(id)?.slot;
    return s ? { x: s.x, y: s.y } : undefined;
  };

  const working = list.filter((a) => isBusy(a.status)).length;
  const idle = list.length - working;
  const devRow = layoutRooms.find((r) => r.id === 'Dev Bay')?.slots.some((s) => s.optional && bySlot.has(s)) ?? false;
  const incubatorRow = layoutRooms.find((r) => r.id === 'Incubator Pod')?.slots.some((s) => s.optional && bySlot.has(s)) ?? false;

  let deskIndex = 0;
  const desks = layoutRooms.flatMap((room) =>
    room.slots
      .filter((s) => !s.optional || bySlot.has(s))
      .map((s) => {
        const a = bySlot.get(s);
        return <Desk key={`${room.id}-${s.x}-${s.y}`} x={s.x} y={s.y} facing={s.facing} size={s.size} occupied={!!a} busy={!!a && isBusy(a.status)} accent={a?.accentColor} index={deskIndex++} />;
      }),
  );

  const glows = list
    .filter((a) => isBusy(a.status))
    .map((a) => {
      const s = seats.get(a.id)?.slot;
      if (!s) return null;
      const off = -24 - deskDepth(s.size ?? 'std') + 16;
      return <ellipse key={a.id} cx={s.x} cy={s.facing === 'up' ? s.y + off : s.y - off} rx={36} ry={20} fill="url(#ahq-screen)" />;
    });

  const lamps = [
    ...layoutRooms.map((r) => ({ id: r.id as string, rect: r.rect, corridor: false })),
    { id: 'corridor', rect: corridor, corridor: true },
    ...annexCorridors.map((rect, idx) => ({ id: `annex-corridor-${idx}`, rect, corridor: true })),
  ].flatMap(({ id, rect, corridor: isHall }) => {
    const st = rooms.get(id as RoomId);
    const opacity = st?.working ? (night ? 0.85 : 0.2) : night ? (st?.members || isHall ? 0.4 : 0.14) : 0;
    if (!opacity) return [];
    return lightsFor(rect).map((p) => <circle key={`${id}-${p.x}-${p.y}`} cx={p.x} cy={p.y} r={isHall ? 46 : 84} fill="url(#ahq-lamp)" opacity={opacity} />);
  });

  const miniScale = Math.min(MINI_MAX_W / planW, MINI_MAX_H / planH);
  const miniW = Math.max(84, Math.round(planW * miniScale));
  const miniH = Math.max(60, Math.round(planH * miniScale));

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row">
      <div className="relative min-h-[260px] min-w-0 flex-1 bg-canvas lg:min-h-[420px]">
        <PanZoom contentWidth={planW} contentHeight={planH} autoFit maxFitZoom={1.6} focusTarget={focusTarget}>
          {() => (
            <div className="relative" style={{ width: planW, height: planH }}>
              <svg width={planW} height={planH} className="absolute inset-0" role="img" aria-label="Office floor plan">
                <OfficeDefs />
                <Scenery night={night} layout={layout} />
                <OptionalDecor devRow={devRow} incubatorRow={incubatorRow} />
                {desks}
                <rect width={planW} height={planH} rx={16} fill="#050913" style={{ opacity: night ? 0.55 : 0, transition: 'opacity 900ms ease' }} />
                <g style={{ mixBlendMode: 'screen' }}>
                  {lamps}
                  {glows}
                </g>
              </svg>

              <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl transition-opacity duration-1000" style={{ opacity: night ? 0 : 1 }}>
                <div className="ahq-beam absolute -top-10 left-[8%] h-[130%] w-24 bg-gradient-to-b from-amber-100/40 to-transparent blur-xl" />
                <div className="ahq-beam absolute -top-10 left-[38%] h-[130%] w-16 bg-gradient-to-b from-amber-100/30 to-transparent blur-xl" style={{ animationDelay: '-5s' }} />
                <div className="ahq-beam absolute -top-10 left-[72%] h-[130%] w-28 bg-gradient-to-b from-amber-100/35 to-transparent blur-xl" style={{ animationDelay: '-9s' }} />
              </div>
              <div aria-hidden className="pointer-events-none absolute inset-0 rounded-2xl" style={{ boxShadow: 'inset 0 0 120px 10px rgba(0,0,0,0.28)' }} />

              {layoutRooms.map((r) => {
                const st = rooms.get(r.id);
                return (
                  <div
                    key={r.id}
                    title={r.purpose}
                    className={cn(
                      'pointer-events-none absolute flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[10.5px] font-semibold shadow-lg backdrop-blur-md transition-colors duration-700',
                      night ? 'border-white/10 bg-[#11151c]/70 text-white/90' : 'border-black/10 bg-white/70 text-neutral-800',
                    )}
                    style={{ left: r.sign.x, top: r.sign.y }}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ background: r.color, boxShadow: '0 0 8px ' + r.color }} />
                    {r.id}
                    {st?.members ? <span className={cn('font-normal', st.working ? 'text-emerald-500' : 'opacity-60')}>{st.working ? '· ' + st.working + ' working' : '· ' + st.members}</span> : null}
                  </div>
                );
              })}

              <svg width={planW} height={planH} className="pointer-events-none absolute inset-0" aria-hidden>
                <FlowLayer flows={flows} pointOf={pointOf} reducedMotion={reduced} />
              </svg>

              {list.map((agent) => {
                const seat = seats.get(agent.id);
                if (!seat) return null;
                const { x, y, facing } = seat.slot;
                const up = facing === 'up';
                const selected = selectedId === agent.id;
                const dimmed = isFiltered && !matchedIds.has(agent.id);
                return (
                  <div
                    key={agent.id}
                    data-no-pan
                    className={cn('absolute transition-opacity duration-200', dimmed && 'opacity-25')}
                    style={{ left: x, top: y }}
                  >
                    <button
                      type="button"
                      onClick={() => select(selected ? null : agent.id)}
                      aria-pressed={selected}
                      aria-label={agent.name + ', ' + agent.title + ', ' + agent.status}
                      title={agent.name + ' · ' + agent.title + (agent.currentTask ? '\n' + agent.currentTask : '')}
                      className={cn('absolute left-0 top-0 flex -translate-x-1/2 -translate-y-1/2 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent', selected && 'ring-2 ring-accent')}
                    >
                      {isBusy(agent.status) ? <span aria-hidden className="ahq-halo absolute -inset-2 rounded-full blur-md" style={{ background: agent.accentColor }} /> : null}
                      <span className={cn('relative flex', !isBusy(agent.status) && 'ahq-breathe')} style={{ animationDelay: (agent.name.length % 5) * -0.7 + 's' }}>
                        <AgentAvatar agent={agent} size={30} />
                      </span>
                    </button>
                    <span
                      data-agent-pill={agent.id}
                      className="pointer-events-none absolute left-0 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-white/10 bg-black/55 px-2 py-px text-[10px] font-medium leading-tight text-white shadow-lg backdrop-blur-md"
                      style={{ ...(up ? { top: 19 } : { bottom: 19 }), maxWidth: pillMaxWidths.get(agent.id) ?? 96 }}
                    >
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: STATUS_DOT[statusTone(agent.status)] }} />
                      <span className="truncate">{agent.name}</span>
                    </span>
                  </div>
                );
              })}

              <svg width={planW} height={planH} className="pointer-events-none absolute inset-0 z-10" aria-hidden>
                {expandedSpeaking.map((agent) => {
                  const placed = placedBubbles.get(agent.id);
                  if (!placed) return null;
                  const leader = computeLeaderLine(placed);
                  if (!leader.visible) return null;
                  return (
                    <g key={agent.id}>
                      <line
                        x1={leader.x1}
                        y1={leader.y1}
                        x2={leader.x2}
                        y2={leader.y2}
                        stroke={agent.accentColor}
                        strokeWidth={1.5}
                        strokeOpacity={0.65}
                        strokeLinecap="round"
                      />
                      <circle cx={leader.x2} cy={leader.y2} r={2.5} fill={agent.accentColor} fillOpacity={0.85} />
                    </g>
                  );
                })}
              </svg>

              <div className="pointer-events-none absolute inset-0 z-20">
                {expandedSpeaking.map((agent) => {
                  const placed = placedBubbles.get(agent.id);
                  const bubble = messages[agent.id];
                  if (!placed || !bubble) return null;
                  return (
                    <div
                      key={agent.id}
                      ref={(el) => {
                        if (el) bubbleRefs.current.set(agent.id, el);
                        else bubbleRefs.current.delete(agent.id);
                      }}
                      role="status"
                      data-office-bubble={agent.id}
                      title={`${agent.name}: ${bubble}`}
                      className="ahq-bubble ahq-glass pointer-events-none absolute w-max rounded-xl px-2.5 py-1.5 text-[11px] leading-snug text-fg transition-[left,top] duration-200 ease-out"
                      style={{ left: placed.x, top: placed.y, maxWidth: BUBBLE_MAX_W }}
                    >
                      <span dir="auto" className="line-clamp-2 break-words">{bubble}</span>
                      <span className="mt-0.5 flex items-center gap-1.5" aria-hidden>
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: agent.accentColor }} />
                        {placed.displaced ? <span className="truncate text-[9.5px] font-medium text-fg-muted">{agent.name}</span> : null}
                        <span className="ahq-typing text-fg-subtle"><i /><i /><i /></span>
                      </span>
                    </div>
                  );
                })}
                {overflowSpeaking.map((agent) => {
                  const seat = seats.get(agent.id);
                  const bubble = messages[agent.id];
                  if (!seat || !bubble) return null;
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      data-no-pan
                      data-office-speaking-dot={agent.id}
                      onClick={() => jumpToAgent(agent.id)}
                      title={`${agent.name}: ${bubble}`}
                      aria-label={`${agent.name} speaking: ${bubble}`}
                      className="pointer-events-auto absolute flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/25 bg-surface/90 shadow-md transition-transform hover:scale-125"
                      style={{ left: seat.slot.x + 14, top: seat.slot.y - 14 }}
                    >
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-50" style={{ background: agent.accentColor }} />
                      <span className="relative h-2 w-2 rounded-full" style={{ background: agent.accentColor }} />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </PanZoom>

        <OfficeHud
          totalCount={list.length}
          workingCount={working}
          idleCount={idle}
          wingCount={wingCount}
          lightMode={lightMode}
          onLightMode={setLightMode}
          statusFilter={statusFilter}
          onStatusFilter={setStatusFilter}
          roomFilter={effectiveRoomFilter}
          onRoomFilter={handleRoomFilter}
          rooms={layoutRooms}
          roomStats={rooms}
          searchQuery={searchQuery}
          onSearchQuery={setSearchQuery}
          rosterOpen={rosterOpen}
          onToggleRoster={() => setRosterOpen((v) => !v)}
          matchedAgents={matchedAgents}
          selectedId={selectedId}
          seats={seats}
          isFiltered={isFiltered}
          onJumpToAgent={jumpToAgent}
          onResetFilters={resetFilters}
        />

        <div data-no-pan className="ahq-glass absolute bottom-3 right-3 hidden overflow-hidden rounded-xl p-1.5 sm:block" aria-label="Minimap" role="group">
          <svg width={miniW} height={miniH} viewBox={`0 0 ${planW} ${planH}`}>
            {layoutRooms.map((r) => (
              <rect
                key={r.id}
                x={r.rect.x}
                y={r.rect.y}
                width={r.rect.w}
                height={r.rect.h}
                rx={8}
                fill={r.color}
                fillOpacity={effectiveRoomFilter === r.id ? 0.38 : 0.22}
                stroke={r.color}
                strokeOpacity={effectiveRoomFilter === r.id ? 0.9 : 0.6}
                strokeWidth={5}
              />
            ))}
            {list.map((a) => {
              const p = pointOf(a.id);
              if (!p) return null;
              const busy = isBusy(a.status);
              const dimmed = isFiltered && !matchedIds.has(a.id);
              return (
                <g
                  key={a.id}
                  onClick={() => (selectedId === a.id ? select(null) : jumpToAgent(a.id))}
                  style={{ cursor: 'pointer', opacity: dimmed ? 0.25 : 1 }}
                >
                  {busy ? <circle cx={p.x} cy={p.y} r={26} fill={a.accentColor} opacity={0.35} className="ahq-halo" style={{ transformOrigin: p.x + 'px ' + p.y + 'px' }} /> : null}
                  <circle cx={p.x} cy={p.y} r={selectedId === a.id ? 20 : 14} fill={a.accentColor} stroke="#fff" strokeWidth={selectedId === a.id ? 6 : 0} />
                  <title>{a.name}</title>
                </g>
              );
            })}
          </svg>
        </div>
      </div>
      {selectedId ? null : <VizSidebar flows={flows} onSelectAgent={jumpToAgent} />}
    </div>
  );
}
