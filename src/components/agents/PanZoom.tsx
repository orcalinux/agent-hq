import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { LayoutGrid, Maximize, Minus, Plus } from 'lucide-react';
import { IconButton } from '@/components/ui/primitives';
import { cn } from '@/utils/cn';

export interface View {
  zoom: number;
  x: number;
  y: number;
}

export interface FocusTarget {
  x: number;
  y: number;
  zoom?: number;
  seq: number;
}

const MIN_ZOOM = 0.3;
const MAX_ZOOM = 2.5;
const clamp = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export function computeFitView(
  containerWidth: number,
  containerHeight: number,
  contentWidth: number,
  contentHeight: number,
  maxFitZoom = 1,
): View {
  if (containerWidth <= 0 || containerHeight <= 0 || contentWidth <= 0 || contentHeight <= 0) {
    return { zoom: 1, x: 0, y: 0 };
  }
  const zoom = clamp(Math.min((containerWidth - 16) / contentWidth, (containerHeight - 16) / contentHeight, maxFitZoom));
  return {
    zoom,
    x: (containerWidth - contentWidth * zoom) / 2,
    y: (containerHeight - contentHeight * zoom) / 2,
  };
}

/** Computes a centered pan/zoom view around a target content coordinate. */
export function computeFocusView(
  containerWidth: number,
  containerHeight: number,
  targetX: number,
  targetY: number,
  targetZoom: number | undefined,
  currentZoom: number,
): View {
  const zoom = clamp(targetZoom ?? Math.max(currentZoom, 0.95));
  if (containerWidth <= 0 || containerHeight <= 0) {
    return { zoom, x: 0, y: 0 };
  }
  return {
    zoom,
    x: containerWidth / 2 - targetX * zoom,
    y: containerHeight / 2 - targetY * zoom,
  };
}

/** Pannable, zoomable surface. Drag empty space to pan, wheel to zoom around the cursor. Elements with data-no-pan handle their own pointer events. */
export function PanZoom({
  children,
  contentWidth,
  contentHeight,
  onResetLayout,
  resetLayoutLabel = 'Reset layout',
  className,
  autoFit = false,
  maxFitZoom = 1,
  focusTarget = null,
}: {
  children: (view: View) => ReactNode;
  contentWidth: number;
  contentHeight: number;
  onResetLayout?: () => void;
  resetLayoutLabel?: string;
  className?: string;
  autoFit?: boolean;
  maxFitZoom?: number;
  focusTarget?: FocusTarget | null;
}) {
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number } | null>(null);
  const [panning, setPanning] = useState(false);
  const [animatingFocus, setAnimatingFocus] = useState(false);
  const touched = useRef(false);
  const lastFocusSeq = useRef<number | null>(null);
  const focusTimer = useRef<number | null>(null);

  const stopFocusAnimation = useCallback(() => {
    if (focusTimer.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(focusTimer.current);
      focusTimer.current = null;
    }
    setAnimatingFocus(false);
  }, []);

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    stopFocusAnimation();
    setView((v) => {
      const rect = ref.current?.getBoundingClientRect();
      const px = cx ?? (rect ? rect.width / 2 : 0);
      const py = cy ?? (rect ? rect.height / 2 : 0);
      const zoom = clamp(v.zoom * factor);
      const k = zoom / v.zoom;
      return { zoom, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
    });
  }, [stopFocusAnimation]);

  const fit = useCallback(() => {
    const el = ref.current;
    const rect = el?.getBoundingClientRect();
    const width = rect && rect.width > 0 ? rect.width : (el?.clientWidth ?? 0);
    const height = rect && rect.height > 0 ? rect.height : (el?.clientHeight ?? 0);
    const next = computeFitView(width, height, contentWidth, contentHeight, maxFitZoom);
    setView((prev) => (prev.zoom === next.zoom && prev.x === next.x && prev.y === next.y ? prev : next));
  }, [contentWidth, contentHeight, maxFitZoom]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (autoFit && el && !touched.current && el.clientWidth > 0 && el.clientHeight > 0) {
      fit();
    }
  }, [autoFit, fit]);

  useEffect(() => {
    const el = ref.current;
    if (!autoFit || !el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => {
      if (!touched.current && el.clientWidth > 0 && el.clientHeight > 0) fit();
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [autoFit, fit]);

  useEffect(() => {
    if (!focusTarget || lastFocusSeq.current === focusTarget.seq) return undefined;
    const el = ref.current;
    if (!el) return undefined;
    const rect = el.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : el.clientWidth;
    const height = rect.height > 0 ? rect.height : el.clientHeight;
    if (width <= 0 || height <= 0) return undefined;

    lastFocusSeq.current = focusTarget.seq;
    touched.current = true;
    if (focusTimer.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(focusTimer.current);
      focusTimer.current = null;
    }
    setAnimatingFocus(true);
    setView((prev) => computeFocusView(width, height, focusTarget.x, focusTarget.y, focusTarget.zoom, prev.zoom));

    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      focusTimer.current = window.setTimeout(() => {
        focusTimer.current = null;
        setAnimatingFocus(false);
      }, 320);
    }
    return undefined;
  }, [focusTarget]);

  useEffect(() => () => {
    if (focusTimer.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(focusTimer.current);
      focusTimer.current = null;
    }
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      touched.current = true;
      stopFocusAnimation();
      const rect = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - rect.left, e.clientY - rect.top);
      } else {
        setView((v) => ({ ...v, x: v.x - e.deltaX }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, [zoomAt, stopFocusAnimation]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement) !== e.currentTarget) return;
    const step = 40;
    if (e.key === '+' || e.key === '=') zoomAt(1.2);
    else if (e.key === '-') zoomAt(1 / 1.2);
    else if (e.key === '0') {
      stopFocusAnimation();
      setView({ zoom: 1, x: 0, y: 0 });
    } else if (e.key === 'ArrowLeft') {
      stopFocusAnimation();
      setView((v) => ({ ...v, x: v.x + step }));
    } else if (e.key === 'ArrowRight') {
      stopFocusAnimation();
      setView((v) => ({ ...v, x: v.x - step }));
    } else if (e.key === 'ArrowUp') {
      stopFocusAnimation();
      setView((v) => ({ ...v, y: v.y + step }));
    } else if (e.key === 'ArrowDown') {
      stopFocusAnimation();
      setView((v) => ({ ...v, y: v.y - step }));
    } else return;
    touched.current = true;
    e.preventDefault();
  };

  return (
    <div
      ref={ref}
      tabIndex={0}
      aria-label="Canvas. Drag to pan, scroll to zoom, plus and minus keys zoom, 0 resets."
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest('[data-no-pan]')) return;
        touched.current = true;
        stopFocusAnimation();
        drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        setPanning(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        setView((v) => ({ ...v, x: d.ox + e.clientX - d.sx, y: d.oy + e.clientY - d.sy }));
      }}
      onPointerUp={(e) => {
        if (drag.current?.id === e.pointerId) drag.current = null;
        setPanning(false);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setPanning(false);
      }}
      className={cn('relative h-full w-full touch-none overflow-hidden bg-canvas outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40', panning ? 'cursor-grabbing' : 'cursor-grab', className)}
      style={{ backgroundImage: 'radial-gradient(var(--line) 1px, transparent 1px)', backgroundSize: `${22 * view.zoom}px ${22 * view.zoom}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
    >
      <div
        className={cn('absolute left-0 top-0 origin-top-left', animatingFocus && !panning && 'transition-transform duration-300 ease-out')}
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`, width: contentWidth, height: contentHeight }}
      >
        {children(view)}
      </div>
      <div data-no-pan className="absolute bottom-3 left-3 flex items-center gap-0.5 rounded-lg border border-line-strong bg-surface p-0.5 shadow-md">
        <IconButton icon={Minus} label="Zoom out (-)" size="sm" onClick={() => zoomAt(1 / 1.2)} disabled={view.zoom <= MIN_ZOOM} />
        <button type="button" onClick={() => { stopFocusAnimation(); setView({ zoom: 1, x: 0, y: 0 }); }} title="Reset zoom to 100% (0)" className="h-6 min-w-12 rounded px-1 font-mono text-[11px] text-fg-muted hover:bg-surface-2 hover:text-fg">
          {Math.round(view.zoom * 100)}%
        </button>
        <IconButton icon={Plus} label="Zoom in (+)" size="sm" onClick={() => zoomAt(1.2)} disabled={view.zoom >= MAX_ZOOM} />
        <span className="mx-0.5 h-4 w-px bg-line" />
        <IconButton
          icon={Maximize}
          label="Fit to screen"
          size="sm"
          onClick={() => {
            touched.current = false;
            stopFocusAnimation();
            fit();
          }}
        />
        {onResetLayout ? <IconButton icon={LayoutGrid} label={resetLayoutLabel} size="sm" onClick={onResetLayout} /> : null}
      </div>
    </div>
  );
}
