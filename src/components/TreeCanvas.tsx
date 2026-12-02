import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Crosshair,
  FileText,
  Focus,
  Home,
  Image as ImageIcon,
  Link2,
  Maximize2,
  Minus,
  Network,
  Plus,
  UserPlus,
  Users,
} from 'lucide-react';
import type { FamilyTreeData, Person } from '../types/familyTree.ts';
import { formatLifespan, formatShortPlace } from '../lib/dates.ts';
import { computeTreeLayout, type TreeViewMode } from '../lib/treeLayout.ts';
import { getAllMediaForPerson, getPrimaryPortrait, type PrimaryPortrait } from '../lib/treeOps.ts';
import type { CanvasViewportState } from '../lib/urlState.ts';
import { PersonAvatar } from './PersonAvatar.tsx';

export interface ViewportCommand extends CanvasViewportState {
  id: number;
}

interface TreeCanvasProps {
  data: FamilyTreeData;
  focusPersonId: string;
  selectedPersonId: string | null;
  viewMode: TreeViewMode;
  ancestorDepth: number;
  descendantDepth: number;
  showSiblings: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  viewportCommand?: ViewportCommand | null;
  onViewportChange?: (viewport: CanvasViewportState) => void;
  onCopyViewLink?: () => void;
  onSelectPerson: (personId: string) => void;
  onFocusPerson: (personId: string) => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onChangeViewMode: (mode: TreeViewMode) => void;
  onChangeAncestorDepth: (d: number) => void;
  onChangeDescendantDepth: (d: number) => void;
  onToggleShowSiblings: (show: boolean) => void;
  onAddMissingParent: (childId: string, role: 'father' | 'mother') => void;
  onEditFamilyMarriage?: (familyId: string) => void;
}

function initials(person: Person): string {
  const parts = [person.givenName.trim()[0], person.surname.trim()[0]].filter(Boolean);
  return (parts.join('') || '?').toUpperCase();
}

export const TreeCanvas: React.FC<TreeCanvasProps> = ({
  data,
  focusPersonId,
  selectedPersonId,
  viewMode,
  ancestorDepth,
  descendantDepth,
  showSiblings,
  canGoBack,
  canGoForward,
  viewportCommand,
  onViewportChange,
  onCopyViewLink,
  onSelectPerson,
  onFocusPerson,
  onGoBack,
  onGoForward,
  onChangeViewMode,
  onChangeAncestorDepth,
  onChangeDescendantDepth,
  onToggleShowSiblings,
  onAddMissingParent,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
  const [isPanning, setIsPanning] = useState(false);
  const [autoFit, setAutoFit] = useState(true);
  const [linkCopied, setLinkCopied] = useState(false);
  const autoFitRef = useRef(true);
  const hasFramedRef = useRef(false);
  const appliedCommandIdRef = useRef<number>(0);
  const pendingCommandRef = useRef<ViewportCommand | null>(null);
  const panStartRef = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean } | null>(null);

  const setAutoFitMode = useCallback((enabled: boolean) => {
    autoFitRef.current = enabled;
    setAutoFit(enabled);
  }, []);

  const layout = useMemo(
    () => computeTreeLayout(data, focusPersonId, viewMode, ancestorDepth, descendantDepth, showSiblings),
    [data, focusPersonId, viewMode, ancestorDepth, descendantDepth, showSiblings],
  );

  // Precompute media counts & primary portrait per rendered person
  const personDecor = useMemo(() => {
    const map = new Map<string, { primaryPortrait?: PrimaryPortrait; photoCount: number; docCount: number }>();
    const ids = new Set(layout.nodes.map((n) => n.personId));
    for (const id of ids) {
      const primaryPortrait = getPrimaryPortrait(data, id);
      const all = getAllMediaForPerson(data, id);
      let photoCount = 0;
      let docCount = 0;
      for (const entry of all) {
        if (entry.media.format === 'htm' || entry.media.format === 'html' || entry.media.type === 'DOCUMENT') {
          docCount++;
        } else {
          photoCount++;
        }
      }
      map.set(id, {
        primaryPortrait,
        photoCount,
        docCount,
      });
    }
    return map;
  }, [data, layout.nodes]);

  const centerOnFocus = useCallback(
    (desiredScale?: number) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const scale = desiredScale ?? 0.92;
      const x = rect.width / 2 - layout.focusCenter.x * scale;
      const y = rect.height / 2 - layout.focusCenter.y * scale;
      setTransform({ x, y, scale });
    },
    [layout.focusCenter.x, layout.focusCenter.y],
  );

  const fitToView = useCallback(
    (minScale = 0.25) => {
      const el = containerRef.current;
      if (!el || layout.bounds.width === 0 || layout.bounds.height === 0) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const padX = 24;
      const padTop = 64;
      const padBottom = 56;
      const availW = Math.max(200, rect.width - padX * 2);
      const availH = Math.max(200, rect.height - padTop - padBottom);
      const fitScale = Math.min(availW / layout.bounds.width, availH / layout.bounds.height);
      const scale = Math.min(1.15, Math.max(minScale, fitScale));
      const midX = (layout.bounds.minX + layout.bounds.maxX) / 2;
      const midY = (layout.bounds.minY + layout.bounds.maxY) / 2;
      const centerY = padTop + availH / 2;
      setTransform({
        scale,
        x: rect.width / 2 - midX * scale,
        y: centerY - midY * scale,
      });
    },
    [layout.bounds],
  );

  const fitToViewRef = useRef(fitToView);
  fitToViewRef.current = fitToView;

  const applyViewportCommand = useCallback(
    (cmd: ViewportCommand): boolean => {
      const el = containerRef.current;
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;

      if (cmd.zoom === 'fit') {
        setAutoFitMode(true);
        fitToView();
        hasFramedRef.current = true;
        return true;
      }

      if (typeof cmd.zoom === 'number') {
        setAutoFitMode(false);
        const scale = Math.min(2.2, Math.max(0.18, cmd.zoom));
        const target = cmd.center ?? layout.focusCenter;
        setTransform({
          scale,
          x: rect.width / 2 - target.x * scale,
          y: rect.height / 2 - target.y * scale,
        });
        hasFramedRef.current = true;
        return true;
      }

      return false;
    },
    [fitToView, layout.focusCenter, setAutoFitMode],
  );

  const applyViewportCommandRef = useRef(applyViewportCommand);
  applyViewportCommandRef.current = applyViewportCommand;

  // Automatically re-fit whenever the canvas container resizes (e.g. opening/closing the person drawer)
  // or apply a pending URL viewport command once the canvas becomes visible
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let rafId = 0;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || entry.contentRect.width === 0 || entry.contentRect.height === 0) return;
      if (pendingCommandRef.current) {
        const pending = pendingCommandRef.current;
        cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          if (applyViewportCommandRef.current(pending)) {
            appliedCommandIdRef.current = pending.id;
            pendingCommandRef.current = null;
          }
        });
        return;
      }
      if (!autoFitRef.current) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        if (autoFitRef.current) {
          fitToViewRef.current();
        }
      });
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  // Automatically re-fit when tree bounds change (depth, edits, mode, focus) while auto-fit is active
  useEffect(() => {
    if (!autoFit) return;
    const timer = requestAnimationFrame(() => {
      fitToView();
    });
    return () => cancelAnimationFrame(timer);
  }, [autoFit, fitToView]);

  // Apply explicit viewport commands (from initial URL or Back/Forward) or recenter on focus/viewMode change
  useEffect(() => {
    const timer = requestAnimationFrame(() => {
      if (viewportCommand && viewportCommand.id !== appliedCommandIdRef.current) {
        if (viewportCommand.zoom !== undefined) {
          if (applyViewportCommand(viewportCommand)) {
            appliedCommandIdRef.current = viewportCommand.id;
            pendingCommandRef.current = null;
          } else {
            pendingCommandRef.current = viewportCommand;
          }
          return;
        }
        appliedCommandIdRef.current = viewportCommand.id;
      }

      if (autoFitRef.current) {
        fitToView();
        hasFramedRef.current = true;
        return;
      }
      const el = containerRef.current;
      if (!el || layout.bounds.width === 0) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const availW = Math.max(200, rect.width - 48);
      const availH = Math.max(200, rect.height - 120);
      const fitScale = Math.min(availW / layout.bounds.width, availH / layout.bounds.height);
      if (fitScale >= 0.55) {
        fitToView(0.55);
      } else {
        centerOnFocus(0.78);
      }
      hasFramedRef.current = true;
    });
    return () => cancelAnimationFrame(timer);
  }, [focusPersonId, viewMode, viewportCommand?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Report current viewport (zoom + world-space center, or 'fit') back to App for URL syncing
  useEffect(() => {
    if (!onViewportChange || !hasFramedRef.current || pendingCommandRef.current) return;
    const timer = window.setTimeout(() => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      if (autoFit) {
        onViewportChange({ zoom: 'fit' });
        return;
      }

      const cx = (rect.width / 2 - transform.x) / transform.scale;
      const cy = (rect.height / 2 - transform.y) / transform.scale;
      const nearFocus =
        Math.abs(cx - layout.focusCenter.x) <= 8 && Math.abs(cy - layout.focusCenter.y) <= 8;
      onViewportChange({
        zoom: Number(transform.scale.toFixed(2)),
        ...(nearFocus ? {} : { center: { x: Math.round(cx), y: Math.round(cy) } }),
      });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [transform, autoFit, onViewportChange, layout.focusCenter.x, layout.focusCenter.y]);

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      e.preventDefault();
      setAutoFitMode(false);
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;

      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      setTransform((prev) => {
        const nextScale = Math.min(2.2, Math.max(0.18, prev.scale * factor));
        const ratio = nextScale / prev.scale;
        return {
          scale: nextScale,
          x: cursorX - (cursorX - prev.x) * ratio,
          y: cursorY - (cursorY - prev.y) * ratio,
        };
      });
    },
    [setAutoFitMode],
  );

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Ignore drags starting on buttons/inputs inside controls
    if ((e.target as HTMLElement).closest('[data-canvas-ui="true"]')) return;
    setIsPanning(true);
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      tx: transform.x,
      ty: transform.y,
      moved: false,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const start = panStartRef.current;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      start.moved = true;
    }
    setTransform((prev) => ({
      ...prev,
      x: start.tx + dx,
      y: start.ty + dy,
    }));
  };

  const handleMouseUp = () => {
    setIsPanning(false);
    panStartRef.current = null;
  };

  const zoomBy = (factor: number) => {
    setAutoFitMode(false);
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    setTransform((prev) => {
      const nextScale = Math.min(2.2, Math.max(0.18, prev.scale * factor));
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      };
    });
  };

  const focusPerson = data.people[focusPersonId];
  const rootPerson = data.people[data.meta.rootPersonId];

  // SVG bounding viewbox with generous padding so paths never clip
  const svgPad = 400;
  const svgMinX = layout.bounds.minX - svgPad;
  const svgMinY = layout.bounds.minY - svgPad;
  const svgW = Math.max(1000, layout.bounds.width + svgPad * 2);
  const svgH = Math.max(800, layout.bounds.height + svgPad * 2);

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      className={`relative h-full w-full overflow-hidden tree-canvas-bg select-none ${
        isPanning ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      {/* Top Floating Canvas Bar */}
      <div
        data-canvas-ui="true"
        className="pointer-events-none absolute top-3 right-3 left-3 z-20 flex flex-wrap items-center justify-between gap-2"
      >
        {/* Left Capsule: History + Focus Person */}
        <div className="pointer-events-auto flex h-9 items-center gap-1 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/95 px-1.5 shadow-sm backdrop-blur-md">
          <button
            type="button"
            onClick={onGoBack}
            disabled={!canGoBack}
            title="Previous focus person"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#4A534D] transition hover:bg-[#EFE9DC] disabled:opacity-30"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onGoForward}
            disabled={!canGoForward}
            title="Next focus person"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#4A534D] transition hover:bg-[#EFE9DC] disabled:opacity-30"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <div className="mx-1 h-4 w-px bg-[#E3DCCF]" />
          <div className="flex items-center gap-1.5 pr-1.5 pl-1">
            <Focus className="h-3.5 w-3.5 shrink-0 text-[#2C5B46]" />
            <span className="max-w-[175px] truncate text-xs font-semibold text-[#1E2420]">
              {focusPerson?.fullName || 'None'}
            </span>
          </div>
          {rootPerson && focusPersonId !== rootPerson.id && (
            <button
              type="button"
              onClick={() => {
                onFocusPerson(rootPerson.id);
                onSelectPerson(rootPerson.id);
              }}
              title={`Return to root (${rootPerson.fullName})`}
              className="flex h-7 items-center gap-1 rounded-lg bg-[#2C5B46]/10 px-2 text-xs font-medium whitespace-nowrap text-[#2C5B46] transition hover:bg-[#2C5B46]/20"
            >
              <Home className="h-3.5 w-3.5" />
              Root
            </button>
          )}
        </div>

        {/* Right Capsule: View Mode + Siblings + Generation Depth */}
        <div className="pointer-events-auto flex h-9 items-center gap-2 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/95 px-1.5 shadow-sm backdrop-blur-md">
          <div className="flex h-7 items-center gap-0.5 rounded-lg bg-[#F3EEE4] p-0.5">
            {(
              [
                { id: 'vertical', label: 'Vertical', rotateIcon: false },
                { id: 'horizontal', label: 'Horizontal', rotateIcon: true },
              ] as const
            ).map(({ id, label, rotateIcon }) => {
              const active = viewMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChangeViewMode(id)}
                  title={`${label} layout`}
                  aria-label={`${label} layout`}
                  aria-pressed={active}
                  className={`flex h-full w-7 items-center justify-center rounded-md transition ${
                    active
                      ? 'bg-[#2C5B46] text-white shadow-2xs'
                      : 'text-[#555E58] hover:text-[#1E2420]'
                  }`}
                >
                  <Network className={`h-3.5 w-3.5 shrink-0 ${rotateIcon ? '-rotate-90' : ''}`} />
                </button>
              );
            })}
          </div>

          <div className="h-4 w-px bg-[#E3DCCF]" />

          <button
            type="button"
            onClick={() => onToggleShowSiblings(!showSiblings)}
            title={showSiblings ? 'Hide siblings of center person' : 'Show siblings of center person'}
            aria-pressed={showSiblings}
            className={`flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap transition ${
              showSiblings
                ? 'bg-[#2C5B46] text-white shadow-2xs'
                : 'text-[#555E58] hover:bg-[#EFE9DC] hover:text-[#1E2420]'
            }`}
          >
            <Users className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">Siblings</span>
          </button>

          <div className="h-4 w-px bg-[#E3DCCF]" />

          <div className="flex items-center gap-2.5 pr-1 text-xs text-[#4A534D]">
            <div className="flex items-center gap-1">
              <span className="text-[11px] font-medium text-[#6B736D]">Anc</span>
              <button
                type="button"
                onClick={() => onChangeAncestorDepth(Math.max(0, ancestorDepth - 1))}
                className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-[#EFE9DC]"
                title="Fewer ancestor generations"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="w-4 text-center font-mono-code text-xs font-semibold text-[#1E2420] tabular-nums">
                {ancestorDepth}
              </span>
              <button
                type="button"
                onClick={() => onChangeAncestorDepth(Math.min(6, ancestorDepth + 1))}
                className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-[#EFE9DC]"
                title="More ancestor generations"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
            <div className="h-3.5 w-px bg-[#E3DCCF]" />
            <div className="flex items-center gap-1">
              <span className="text-[11px] font-medium text-[#6B736D]">Desc</span>
              <button
                type="button"
                onClick={() => onChangeDescendantDepth(Math.max(0, descendantDepth - 1))}
                className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-[#EFE9DC]"
                title="Fewer descendant generations"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="w-4 text-center font-mono-code text-xs font-semibold text-[#1E2420] tabular-nums">
                {descendantDepth}
              </span>
              <button
                type="button"
                onClick={() => onChangeDescendantDepth(Math.min(7, descendantDepth + 1))}
                className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-[#EFE9DC]"
                title="More descendant generations"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Floating Canvas Bar */}
      <div
        data-canvas-ui="true"
        className="pointer-events-none absolute right-3 bottom-3 left-3 z-20 flex items-center justify-between gap-2"
      >
        {/* Bottom-Left Count & Hint */}
        <div className="pointer-events-auto hidden h-8 items-center gap-2.5 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/92 px-3 text-[11px] text-[#666E68] shadow-xs backdrop-blur-md sm:flex">
          <span className="tabular-nums">
            Showing <strong className="font-semibold text-[#1E2420]">{layout.nodes.length}</strong> of{' '}
            {Object.keys(data.people).length}
          </span>
          <span className="h-3 w-px bg-[#DFD7C8]" />
          <span>Click to inspect · Double-click to center</span>
        </div>

        {/* Bottom-Right Zoom & Fit Capsule */}
        <div className="pointer-events-auto ml-auto flex h-9 items-center gap-0.5 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/95 px-1.5 shadow-sm backdrop-blur-md">
          <button
            type="button"
            onClick={() => zoomBy(0.84)}
            title="Zoom out"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#4A534D] transition hover:bg-[#EFE9DC]"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="w-11 text-center font-mono-code text-xs font-medium text-[#4A534D] tabular-nums">
            {Math.round(transform.scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => zoomBy(1.18)}
            title="Zoom in"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#4A534D] transition hover:bg-[#EFE9DC]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <div className="mx-1 h-4 w-px bg-[#E3DCCF]" />
          <button
            type="button"
            onClick={() => {
              setAutoFitMode(false);
              centerOnFocus(0.95);
            }}
            title="Center on focus person"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#4A534D] transition hover:bg-[#EFE9DC]"
          >
            <Crosshair className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setAutoFitMode(true);
              fitToView();
            }}
            title={
              autoFit
                ? 'Auto-fit active (re-fits automatically on view changes)'
                : 'Fit chart to view'
            }
            aria-pressed={autoFit}
            className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
              autoFit
                ? 'bg-[#2C5B46]/15 text-[#2C5B46]'
                : 'text-[#4A534D] hover:bg-[#EFE9DC]'
            }`}
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          {onCopyViewLink && (
            <>
              <div className="mx-1 h-4 w-px bg-[#E3DCCF]" />
              <button
                type="button"
                onClick={() => {
                  onCopyViewLink();
                  setLinkCopied(true);
                  window.setTimeout(() => setLinkCopied(false), 1800);
                }}
                title="Copy link to current view, layout, and zoom"
                aria-label="Copy link to current view"
                className="flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-[#4A534D] transition hover:bg-[#EFE9DC]"
              >
                {linkCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#2C5B46]" />
                    <span className="hidden text-[#2C5B46] sm:inline">Copied</span>
                  </>
                ) : (
                  <>
                    <Link2 className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Share</span>
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>

      {/* World Transform Layer */}
      <div
        style={{
          transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
          transformOrigin: '0 0',
        }}
        className="absolute top-0 left-0 will-change-transform"
      >
        {/* SVG Edges Layer */}
        <svg
          width={svgW}
          height={svgH}
          viewBox={`${svgMinX} ${svgMinY} ${svgW} ${svgH}`}
          style={{ left: svgMinX, top: svgMinY }}
          className="pointer-events-none absolute overflow-visible"
        >
          {layout.edges.map((edge) => (
            <path
              key={edge.key}
              d={edge.d}
              fill="none"
              stroke={
                edge.kind === 'spouse'
                  ? 'var(--tree-edge-spouse)'
                  : edge.kind === 'placeholder'
                    ? 'var(--tree-edge-placeholder)'
                    : 'var(--tree-edge-line)'
              }
              strokeWidth={edge.kind === 'spouse' ? 2.2 : 1.75}
              strokeDasharray={edge.kind === 'placeholder' ? '5 5' : undefined}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </svg>

        {/* Marriage Year Pills */}
        {layout.marriages.map((m) => (
          <div
            key={m.key}
            style={{ left: m.x, top: m.y }}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#DFC4B3] bg-[#FFF8F2] px-2 py-0.5 text-[10px] font-medium whitespace-nowrap text-[#8E4A28] shadow-2xs"
          >
            {m.label}
          </div>
        ))}

        {/* Missing Parent Placeholders (Pedigree view) */}
        {layout.placeholders.map((ph) => (
          <button
            key={ph.key}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onAddMissingParent(ph.childId, ph.role);
            }}
            style={{ left: ph.x, top: ph.y, width: ph.width, height: ph.height }}
            className="group absolute flex items-center justify-center gap-2 rounded-xl border border-dashed border-[#C7BEB0] bg-[#FAF7F0]/80 px-3 text-xs font-medium text-[#756F65] transition hover:border-[#2C5B46] hover:bg-[#FFFDF9] hover:text-[#2C5B46]"
          >
            <UserPlus className="h-4 w-4 opacity-70 transition group-hover:opacity-100" />
            <span>Add {ph.role}</span>
          </button>
        ))}

        {/* Person Cards */}
        {layout.nodes.map((node) => {
          const person = data.people[node.personId];
          if (!person) return null;
          const decor = personDecor.get(person.id);
          const isSelected = selectedPersonId === person.id;
          const isFocus = node.isFocus;
          const lifespan = formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased);
          const shortPlace = formatShortPlace(person.birth?.place || person.death?.place);

          const accentColor =
            person.sex === 'M'
              ? 'bg-[#486B80]'
              : person.sex === 'F'
                ? 'bg-[#A65B53]'
                : 'bg-[#8D867A]';

          const avatarBg =
            person.sex === 'M'
              ? 'bg-[#E8F0F4] text-[#35566B]'
              : person.sex === 'F'
                ? 'bg-[#F6E9E7] text-[#8E4740]'
                : 'bg-[#ECEAE4] text-[#5D5850]';

          return (
            <div
              key={node.key}
              style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
              onClick={(e) => {
                e.stopPropagation();
                if (panStartRef.current?.moved) return;
                onSelectPerson(person.id);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onFocusPerson(person.id);
                onSelectPerson(person.id);
              }}
              className={`group absolute flex cursor-pointer items-center gap-2 overflow-visible rounded-xl border bg-[#FFFDF9] px-2.5 ${
                person.nickname ? 'py-1.5' : 'py-2'
              } text-left transition-all ${
                isSelected
                  ? 'z-10 border-[#2C5B46] ring-2 ring-[#2C5B46]/25 shadow-md'
                  : isFocus
                    ? 'border-[#2C5B46]/70 shadow-sm hover:border-[#2C5B46] hover:shadow-md'
                    : 'border-[#DED6C8] shadow-xs hover:border-[#B9AF9E] hover:shadow-md'
              }`}
            >
              {/* Left Gender Accent Strip */}
              <div className={`absolute top-2 bottom-2 left-0 w-1 rounded-r-full ${accentColor}`} />

              {/* Avatar / Portrait */}
              {decor?.primaryPortrait ? (
                <PersonAvatar
                  photo={decor.primaryPortrait.photo}
                  crop={decor.primaryPortrait.crop}
                  alt={person.fullName}
                  className="h-10 w-10 shrink-0 border border-[#DED6C8]"
                />
              ) : (
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-display text-sm font-bold ${avatarBg}`}
                >
                  {initials(person)}
                </div>
              )}

              {/* Name & Vitals */}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <div className="truncate text-[13px] font-semibold leading-tight text-[#1E2420]">
                    {person.fullName}
                  </div>
                </div>
                {person.nickname && (
                  <div
                    title={`Known as "${person.nickname}"`}
                    className="truncate text-[10px] font-medium leading-tight text-[#2C5B46]"
                  >
                    Known as "{person.nickname}"
                  </div>
                )}
                {lifespan && (
                  <div className="mt-0.5 truncate text-[11px] font-medium leading-tight text-[#5B645E]">
                    {lifespan}
                  </div>
                )}
                {shortPlace && (
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span className="truncate text-[10px] leading-tight text-[#7D847E]">{shortPlace}</span>
                  </div>
                )}
              </div>

              {/* Media Badges */}
              {decor && (decor.photoCount > 0 || decor.docCount > 0) && (
                <div className="absolute right-2 bottom-1.5 flex items-center gap-1 opacity-75">
                  {decor.photoCount > 0 && (
                    <span
                      title={`${decor.photoCount} photo/record scan(s)`}
                      className="flex items-center gap-0.5 rounded bg-[#F1ECE2] px-1 py-0.5 text-[9px] font-medium text-[#5A635D]"
                    >
                      <ImageIcon className="h-2.5 w-2.5" />
                      {decor.photoCount}
                    </span>
                  )}
                  {decor.docCount > 0 && (
                    <span
                      title={`${decor.docCount} historical document(s)`}
                      className="flex items-center gap-0.5 rounded bg-[#F5ECE4] px-1 py-0.5 text-[9px] font-medium text-[#8C4D2D]"
                    >
                      <FileText className="h-2.5 w-2.5" />
                      {decor.docCount}
                    </span>
                  )}
                </div>
              )}

              {/* Hover Focus Button */}
              {!isFocus && (
                <button
                  type="button"
                  title={`Center tree on ${person.fullName}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onFocusPerson(person.id);
                    onSelectPerson(person.id);
                  }}
                  className="absolute top-1.5 right-1.5 rounded-md bg-[#FFFDF9]/90 p-1 text-[#6C756F] opacity-0 shadow-2xs ring-1 ring-[#DDD5C7] transition group-hover:opacity-100 hover:bg-[#2C5B46] hover:text-white"
                >
                  <Focus className="h-3 w-3" />
                </button>
              )}

              {/* Expand Hidden Ancestors Pill */}
              {node.hasMoreAncestors && (
                <button
                  type="button"
                  title="Expand ancestors from this person"
                  onClick={(e) => {
                    e.stopPropagation();
                    onFocusPerson(person.id);
                    onSelectPerson(person.id);
                  }}
                  className={`absolute flex items-center justify-center rounded-full border border-[#C9C1B2] bg-[#FFFDF9] text-[#2C5B46] shadow-xs transition hover:border-[#2C5B46] hover:bg-[#2C5B46] hover:text-white ${
                    viewMode === 'horizontal'
                      ? 'top-1/2 -right-3 h-6 w-6 -translate-y-1/2'
                      : '-top-3 left-1/2 h-5 w-8 -translate-x-1/2'
                  }`}
                >
                  <ChevronUp className={`h-3.5 w-3.5 ${viewMode === 'horizontal' ? 'rotate-90' : ''}`} />
                </button>
              )}

              {/* Expand Hidden Descendants Pill */}
              {node.hasMoreDescendants && (
                <button
                  type="button"
                  title="Expand descendants from this person"
                  onClick={(e) => {
                    e.stopPropagation();
                    onFocusPerson(person.id);
                    onSelectPerson(person.id);
                  }}
                  className={`absolute flex items-center justify-center rounded-full border border-[#C9C1B2] bg-[#FFFDF9] text-[#2C5B46] shadow-xs transition hover:border-[#2C5B46] hover:bg-[#2C5B46] hover:text-white ${
                    viewMode === 'horizontal'
                      ? 'top-1/2 -left-3 h-6 w-6 -translate-y-1/2'
                      : '-bottom-3 left-1/2 h-5 w-8 -translate-x-1/2'
                  }`}
                >
                  <ChevronDown className={`h-3.5 w-3.5 ${viewMode === 'horizontal' ? 'rotate-90' : ''}`} />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
