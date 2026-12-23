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
  LayoutGrid,
  Link2,
  ListTree,
  Maximize2,
  Minus,
  Network,
  Plus,
  RotateCcw,
  UserPlus,
  Users,
} from 'lucide-react';
import type { FamilyTreeData, Person } from '../types/familyTree.ts';
import { formatLifespan, formatShortPlace } from '../lib/dates.ts';
import { formatDisplayName } from '../lib/gedcom.ts';
import {
  collectFocusPath,
  computeTreeLayout,
  formatAncestorRelation,
  formatDescendantRelation,
  getGrandparentLegend,
  type AncestorLineSlot,
  type PositionedNode,
  type TreeLayoutOptions,
  type TreeViewMode,
} from '../lib/treeLayout.ts';
import { getAllMediaForPerson, getPrimaryPortrait, type PrimaryPortrait } from '../lib/treeOps.ts';
import type { CanvasViewportState } from '../lib/urlState.ts';
import { PersonAvatar } from './PersonAvatar.tsx';
import { IcicleChartView } from './IcicleChartView.tsx';
import { OutlineTreeView } from './OutlineTreeView.tsx';
import { PersonHoverCard, usePersonHoverCard } from './PersonHoverCard.tsx';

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

function getCardLineFill(lineSlot?: AncestorLineSlot): string {
  switch (lineSlot) {
    case 'paternal-grandfather':
      return 'bg-[#E5F0EA] dark:bg-[#1B3126]';
    case 'paternal-grandmother':
      return 'bg-[#E5EEF4] dark:bg-[#1B2C38]';
    case 'maternal-grandfather':
      return 'bg-[#F5ECDD] dark:bg-[#34291A]';
    case 'maternal-grandmother':
      return 'bg-[#F5E7E5] dark:bg-[#37211F]';
    default:
      return 'bg-[#FFFDF9] dark:bg-[#1C221F]';
  }
}

function getNodeRelationLabel(node: PositionedNode, person: Person): string {
  if (node.isFocus) return 'Focus';
  if (node.isSpouse) return 'Spouse';
  if (node.isHalfSibling) return 'Half-sibling';
  if (node.isSibling) return 'Sibling';
  if (node.generation < 0 && node.ahnen) {
    return formatAncestorRelation(-node.generation, node.ahnen, person.sex);
  }
  if (node.generation > 0) {
    return formatDescendantRelation(node.generation, person.sex);
  }
  return '';
}

const VIEW_MODES: { id: TreeViewMode; label: string; shortLabel: string }[] = [
  { id: 'horizontal', label: 'Horizontal tree', shortLabel: 'Horiz' },
  { id: 'vertical', label: 'Vertical tree', shortLabel: 'Vert' },
  { id: 'icicle', label: 'Icicle partition chart', shortLabel: 'Icicle' },
  { id: 'outline', label: 'Indented outline', shortLabel: 'Outline' },
];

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
  const [hoveredNodeKey, setHoveredNodeKey] = useState<string | null>(null);

  // Per-branch expand/collapse overrides
  const [expandedAncestors, setExpandedAncestors] = useState<Set<string>>(() => new Set());
  const [collapsedAncestors, setCollapsedAncestors] = useState<Set<string>>(() => new Set());
  const [expandedDescendants, setExpandedDescendants] = useState<Set<string>>(() => new Set());
  const [collapsedDescendants, setCollapsedDescendants] = useState<Set<string>>(() => new Set());

  const {
    hoverTarget,
    showHoverCard,
    scheduleHideHoverCard,
    cancelHideHoverCard,
    hideHoverCardNow,
  } = usePersonHoverCard();

  const autoFitRef = useRef(true);
  const hasFramedRef = useRef(false);
  const appliedCommandIdRef = useRef<number>(0);
  const pendingCommandRef = useRef<ViewportCommand | null>(null);
  const transformRef = useRef(transform);
  transformRef.current = transform;
  const panStartRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    tx: number;
    ty: number;
    moved: boolean;
  } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    dist: number;
    scale: number;
    worldMidX: number;
    worldMidY: number;
  } | null>(null);
  const lastGestureMovedAtRef = useRef(0);

  const isNodeLinkMode = viewMode === 'horizontal' || viewMode === 'vertical';

  useEffect(() => {
    setExpandedAncestors(new Set());
    setCollapsedAncestors(new Set());
    setExpandedDescendants(new Set());
    setCollapsedDescendants(new Set());
    setHoveredNodeKey(null);
    hideHoverCardNow();
  }, [focusPersonId, ancestorDepth, descendantDepth, viewMode, hideHoverCardNow]);

  const setAutoFitMode = useCallback((enabled: boolean) => {
    autoFitRef.current = enabled;
    setAutoFit(enabled);
  }, []);

  const layoutOptions: TreeLayoutOptions = useMemo(
    () => ({
      generationScaledCards: true,
      contourPacking: true,
      inlineParentTriggers: true,
      expandedAncestors,
      collapsedAncestors,
      expandedDescendants,
      collapsedDescendants,
    }),
    [expandedAncestors, collapsedAncestors, expandedDescendants, collapsedDescendants],
  );

  const layout = useMemo(
    () =>
      isNodeLinkMode
        ? computeTreeLayout(
            data,
            focusPersonId,
            viewMode,
            ancestorDepth,
            descendantDepth,
            showSiblings,
            layoutOptions,
          )
        : {
            nodes: [],
            placeholders: [],
            edges: [],
            marriages: [],
            bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
            focusCenter: { x: 0, y: 0 },
          },
    [data, focusPersonId, viewMode, ancestorDepth, descendantDepth, showSiblings, layoutOptions, isNodeLinkMode],
  );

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

  const hoverPath = useMemo(
    () => collectFocusPath(layout.nodes, hoveredNodeKey),
    [layout.nodes, hoveredNodeKey],
  );
  const hasHoverHighlight = hoverPath.nodeKeys.size > 0;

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
      const padX = viewMode === 'horizontal' ? 56 : 24;
      const padTop = viewMode === 'vertical' ? 72 : 64;
      const padBottom = viewMode === 'vertical' ? 64 : 56;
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
    [layout.bounds, viewMode],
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

  useEffect(() => {
    if (!autoFit || !isNodeLinkMode) return;
    const timer = requestAnimationFrame(() => {
      fitToView();
    });
    return () => cancelAnimationFrame(timer);
  }, [autoFit, fitToView, isNodeLinkMode]);

  useEffect(() => {
    if (!isNodeLinkMode) return;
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
  }, [focusPersonId, viewMode, viewportCommand?.id, isNodeLinkMode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!onViewportChange || !hasFramedRef.current || pendingCommandRef.current || !isNodeLinkMode) return;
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
  }, [transform, autoFit, onViewportChange, layout.focusCenter.x, layout.focusCenter.y, isNodeLinkMode]);

  // Native non-passive wheel listener so trackpad pinch-to-zoom (ctrlKey) scales smoothly
  // by deltaY magnitude and prevents browser page zoom
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !isNodeLinkMode) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      hideHoverCardNow();
      setAutoFitMode(false);
      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;

      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 16;
      else if (e.deltaMode === 2) dy *= 100;
      const clampedDy = Math.max(-80, Math.min(80, dy));
      const sensitivity = e.ctrlKey ? 0.0055 : 0.0012;
      const factor = Math.exp(-clampedDy * sensitivity);

      setTransform((prev) => {
        const nextScale = Math.min(2.2, Math.max(0.18, prev.scale * factor));
        const ratio = nextScale / prev.scale;
        return {
          scale: nextScale,
          x: cursorX - (cursorX - prev.x) * ratio,
          y: cursorY - (cursorY - prev.y) * ratio,
        };
      });
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [isNodeLinkMode, setAutoFitMode, hideHoverCardNow]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isNodeLinkMode) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-canvas-ui="true"]')) return;

    const pointers = activePointersRef.current;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 2) {
      const [p1, p2] = [...pointers.values()];
      const el = containerRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const midX = (p1.x + p2.x) / 2 - rect.left;
        const midY = (p1.y + p2.y) / 2 - rect.top;
        const cur = transformRef.current;
        const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        if (dist > 4) {
          pinchStartRef.current = {
            dist,
            scale: cur.scale,
            worldMidX: (midX - cur.x) / cur.scale,
            worldMidY: (midY - cur.y) / cur.scale,
          };
          panStartRef.current = null;
          setIsPanning(true);
          setAutoFitMode(false);
          setHoveredNodeKey(null);
          hideHoverCardNow();
          lastGestureMovedAtRef.current = Date.now();
        }
      }
      return;
    }

    if (pointers.size === 1) {
      const cur = transformRef.current;
      setIsPanning(true);
      panStartRef.current = {
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        tx: cur.x,
        ty: cur.y,
        moved: false,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isNodeLinkMode) return;
    const pointers = activePointersRef.current;
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size >= 2 && pinchStartRef.current) {
      const [p1, p2] = [...pointers.values()];
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const midX = (p1.x + p2.x) / 2 - rect.left;
      const midY = (p1.y + p2.y) / 2 - rect.top;
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const start = pinchStartRef.current;
      if (dist > 4) {
        const nextScale = Math.min(2.2, Math.max(0.18, start.scale * (dist / start.dist)));
        setTransform({
          scale: nextScale,
          x: midX - start.worldMidX * nextScale,
          y: midY - start.worldMidY * nextScale,
        });
        lastGestureMovedAtRef.current = Date.now();
      }
      return;
    }

    const start = panStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const moveThreshold = e.pointerType === 'touch' ? 6 : 4;
    if (!start.moved && (Math.abs(dx) > moveThreshold || Math.abs(dy) > moveThreshold)) {
      start.moved = true;
      setAutoFitMode(false);
      setHoveredNodeKey(null);
      hideHoverCardNow();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore pointer capture errors
      }
    }
    if (start.moved) {
      lastGestureMovedAtRef.current = Date.now();
      setTransform((prev) => ({
        ...prev,
        x: start.tx + dx,
        y: start.ty + dy,
      }));
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const pointers = activePointersRef.current;
    pointers.delete(e.pointerId);
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
    }

    if (pointers.size < 2) {
      pinchStartRef.current = null;
    }

    if (pointers.size === 1) {
      const [[remainingId, pt]] = [...pointers.entries()];
      const cur = transformRef.current;
      panStartRef.current = {
        pointerId: remainingId,
        x: pt.x,
        y: pt.y,
        tx: cur.x,
        ty: cur.y,
        moved: true,
      };
      return;
    }

    setIsPanning(false);
    panStartRef.current = null;
  };

  const zoomBy = (factor: number) => {
    hideHoverCardNow();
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

  const expandAncestorBranch = (personId: string) => {
    setCollapsedAncestors((prev) => {
      if (!prev.has(personId)) return prev;
      const next = new Set(prev);
      next.delete(personId);
      return next;
    });
    setExpandedAncestors((prev) => new Set(prev).add(personId));
  };

  const collapseAncestorBranch = (personId: string) => {
    setExpandedAncestors((prev) => {
      if (!prev.has(personId)) return prev;
      const next = new Set(prev);
      next.delete(personId);
      return next;
    });
    setCollapsedAncestors((prev) => new Set(prev).add(personId));
  };

  const expandDescendantBranch = (personId: string) => {
    setCollapsedDescendants((prev) => {
      if (!prev.has(personId)) return prev;
      const next = new Set(prev);
      next.delete(personId);
      return next;
    });
    setExpandedDescendants((prev) => new Set(prev).add(personId));
  };

  const collapseDescendantBranch = (personId: string) => {
    setExpandedDescendants((prev) => {
      if (!prev.has(personId)) return prev;
      const next = new Set(prev);
      next.delete(personId);
      return next;
    });
    setCollapsedDescendants((prev) => new Set(prev).add(personId));
  };

  const resetBranches = () => {
    setExpandedAncestors(new Set());
    setCollapsedAncestors(new Set());
    setExpandedDescendants(new Set());
    setCollapsedDescendants(new Set());
  };

  const hasCustomBranches =
    expandedAncestors.size > 0 ||
    collapsedAncestors.size > 0 ||
    expandedDescendants.size > 0 ||
    collapsedDescendants.size > 0;

  const focusPerson = data.people[focusPersonId];
  const rootPerson = data.people[data.meta.rootPersonId];
  const lineLegend = useMemo(() => getGrandparentLegend(data, focusPersonId), [data, focusPersonId]);

  const svgPad = 400;
  const svgMinX = layout.bounds.minX - svgPad;
  const svgMinY = layout.bounds.minY - svgPad;
  const svgW = Math.max(1000, layout.bounds.width + svgPad * 2);
  const svgH = Math.max(800, layout.bounds.height + svgPad * 2);

  const renderViewIcon = (id: TreeViewMode) => {
    switch (id) {
      case 'horizontal':
        return <Network className="h-3.5 w-3.5 shrink-0 -rotate-90" />;
      case 'vertical':
        return <Network className="h-3.5 w-3.5 shrink-0 -scale-y-100" />;
      case 'icicle':
        return <LayoutGrid className="h-3.5 w-3.5 shrink-0" />;
      case 'outline':
        return <ListTree className="h-3.5 w-3.5 shrink-0" />;
    }
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUpOrCancel}
      onPointerCancel={handlePointerUpOrCancel}
      className={`relative h-full w-full overflow-hidden tree-canvas-bg ${
        isNodeLinkMode
          ? isPanning
            ? 'touch-none cursor-grabbing select-none'
            : 'touch-none cursor-grab select-none'
          : ''
      }`}
    >
      {/* Top Floating Canvas Bar (Shared Across All 5 Views) */}
      <div
        data-canvas-ui="true"
        className="pointer-events-none absolute top-2 right-2 left-2 z-30 flex flex-wrap items-center justify-between gap-1.5 sm:top-3 sm:right-3 sm:left-3 sm:gap-2"
      >
        {/* Left Capsule: History + Focus Person + Open Profile */}
        <div className="pointer-events-auto flex h-9 max-w-full items-center gap-0.5 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/95 px-1 shadow-sm backdrop-blur-md sm:gap-1 sm:px-1.5">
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
          <button
            type="button"
            onClick={() => focusPerson && onSelectPerson(focusPerson.id)}
            title={focusPerson ? `Open profile for ${formatDisplayName(focusPerson)}` : undefined}
            className="flex h-7 items-center gap-1.5 rounded-lg px-1.5 transition hover:bg-[#EFE9DC]"
          >
            <Focus className="h-3.5 w-3.5 shrink-0 text-[#2C5B46]" />
            <span className="max-w-[115px] truncate text-xs font-semibold text-[#1E2420] sm:max-w-[165px]">
              {focusPerson ? formatDisplayName(focusPerson) : 'None'}
            </span>
          </button>
          {rootPerson && focusPersonId !== rootPerson.id && (
            <button
              type="button"
              onClick={() => {
                onFocusPerson(rootPerson.id);
              }}
              title={`Return to root (${formatDisplayName(rootPerson)})`}
              className="flex h-7 items-center gap-1 rounded-lg bg-[#2C5B46]/10 px-2 text-xs font-medium whitespace-nowrap text-[#2C5B46] transition hover:bg-[#2C5B46]/20"
            >
              <Home className="h-3.5 w-3.5" />
              Root
            </button>
          )}
        </div>

        {/* Right Capsule: 4 View Modes + Siblings */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/95 p-1 shadow-sm backdrop-blur-md">
          <div className="flex h-7 items-center gap-0.5 rounded-lg bg-[#F3EEE4] p-0.5">
            {VIEW_MODES.map(({ id, label, shortLabel }) => {
              const active = viewMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChangeViewMode(id)}
                  title={label}
                  aria-label={label}
                  aria-pressed={active}
                  className={`flex h-full items-center justify-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition ${
                    active
                      ? 'bg-[#2C5B46] text-white shadow-2xs'
                      : 'text-[#555E58] hover:text-[#1E2420]'
                  }`}
                >
                  {renderViewIcon(id)}
                  <span className={active ? 'inline' : 'hidden xl:inline'}>{shortLabel}</span>
                </button>
              );
            })}
          </div>

          {isNodeLinkMode && (
            <>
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
                <span className="hidden lg:inline">Siblings</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Directional Ancestor & Descendant Level Controls */}
      {(viewMode === 'horizontal' || viewMode === 'icicle') && (
        <>
          {/* Left Edge: Descendant Generations */}
          <div
            data-canvas-ui="true"
            className="absolute top-1/2 left-1.5 z-30 flex -translate-y-1/2 flex-col items-center gap-0.5 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/95 px-1 py-1.5 text-[#4A534D] shadow-sm backdrop-blur-md sm:left-2.5"
          >
            <span className="px-0.5 text-[9px] font-semibold tracking-wider text-[#6B736D] uppercase">
              Desc
            </span>
            <button
              type="button"
              onClick={() => onChangeDescendantDepth(Math.min(7, descendantDepth + 1))}
              disabled={descendantDepth >= 7}
              title="More descendant generations"
              aria-label="More descendant generations"
              className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-[#EFE9DC] disabled:opacity-30"
            >
              <Plus className="h-3 w-3" />
            </button>
            <span className="font-mono-code text-xs font-semibold text-[#1E2420] tabular-nums">
              {descendantDepth}
            </span>
            <button
              type="button"
              onClick={() => onChangeDescendantDepth(Math.max(0, descendantDepth - 1))}
              disabled={descendantDepth <= 0}
              title="Fewer descendant generations"
              aria-label="Fewer descendant generations"
              className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-[#EFE9DC] disabled:opacity-30"
            >
              <Minus className="h-3 w-3" />
            </button>
          </div>

          {/* Right Edge: Ancestor Generations */}
          <div
            data-canvas-ui="true"
            className="absolute top-1/2 right-1.5 z-30 flex -translate-y-1/2 flex-col items-center gap-0.5 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/95 px-1 py-1.5 text-[#4A534D] shadow-sm backdrop-blur-md sm:right-2.5"
          >
            <span className="px-0.5 text-[9px] font-semibold tracking-wider text-[#6B736D] uppercase">
              Anc
            </span>
            <button
              type="button"
              onClick={() => onChangeAncestorDepth(Math.min(7, ancestorDepth + 1))}
              disabled={ancestorDepth >= 7}
              title="More ancestor generations"
              aria-label="More ancestor generations"
              className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-[#EFE9DC] disabled:opacity-30"
            >
              <Plus className="h-3 w-3" />
            </button>
            <span className="font-mono-code text-xs font-semibold text-[#1E2420] tabular-nums">
              {ancestorDepth}
            </span>
            <button
              type="button"
              onClick={() => onChangeAncestorDepth(Math.max(0, ancestorDepth - 1))}
              disabled={ancestorDepth <= 0}
              title="Fewer ancestor generations"
              aria-label="Fewer ancestor generations"
              className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-[#EFE9DC] disabled:opacity-30"
            >
              <Minus className="h-3 w-3" />
            </button>
          </div>
        </>
      )}

      {viewMode === 'vertical' && (
        <>
          {/* Top Center: Ancestor Generations */}
          <div
            data-canvas-ui="true"
            className="absolute top-24 left-1/2 z-30 flex h-8 -translate-x-1/2 items-center gap-1 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/95 px-2 text-xs text-[#4A534D] shadow-sm backdrop-blur-md sm:top-14 sm:h-9 sm:px-2.5 md:top-3"
          >
            <span className="mr-0.5 text-[11px] font-medium text-[#6B736D]">
              <span className="sm:hidden">Anc</span>
              <span className="hidden sm:inline">Ancestors</span>
            </span>
            <button
              type="button"
              onClick={() => onChangeAncestorDepth(Math.max(0, ancestorDepth - 1))}
              disabled={ancestorDepth <= 0}
              title="Fewer ancestor generations"
              aria-label="Fewer ancestor generations"
              className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-[#EFE9DC] disabled:opacity-30"
            >
              <Minus className="h-3 w-3" />
            </button>
            <span className="w-4 text-center font-mono-code text-xs font-semibold text-[#1E2420] tabular-nums">
              {ancestorDepth}
            </span>
            <button
              type="button"
              onClick={() => onChangeAncestorDepth(Math.min(7, ancestorDepth + 1))}
              disabled={ancestorDepth >= 7}
              title="More ancestor generations"
              aria-label="More ancestor generations"
              className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-[#EFE9DC] disabled:opacity-30"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>

          {/* Bottom Center (left-aligned on mobile so it never collides with Zoom capsule): Descendant Generations */}
          <div
            data-canvas-ui="true"
            className="absolute bottom-[max(0.5rem,env(safe-area-inset-bottom))] left-2 z-30 flex h-9 items-center gap-0.5 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/95 px-2 text-xs text-[#4A534D] shadow-sm backdrop-blur-md sm:bottom-3 sm:left-1/2 sm:-translate-x-1/2 sm:gap-1 sm:px-2.5"
          >
            <span className="mr-0.5 text-[11px] font-medium text-[#6B736D]">
              <span className="sm:hidden">Desc</span>
              <span className="hidden sm:inline">Descendants</span>
            </span>
            <button
              type="button"
              onClick={() => onChangeDescendantDepth(Math.max(0, descendantDepth - 1))}
              disabled={descendantDepth <= 0}
              title="Fewer descendant generations"
              aria-label="Fewer descendant generations"
              className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-[#EFE9DC] disabled:opacity-30"
            >
              <Minus className="h-3 w-3" />
            </button>
            <span className="w-4 text-center font-mono-code text-xs font-semibold text-[#1E2420] tabular-nums">
              {descendantDepth}
            </span>
            <button
              type="button"
              onClick={() => onChangeDescendantDepth(Math.min(7, descendantDepth + 1))}
              disabled={descendantDepth >= 7}
              title="More descendant generations"
              aria-label="More descendant generations"
              className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-[#EFE9DC] disabled:opacity-30"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>
        </>
      )}

      {/* Alternative View Renderers */}
      {viewMode === 'icicle' && (
        <IcicleChartView
          data={data}
          focusPersonId={focusPersonId}
          selectedPersonId={selectedPersonId}
          ancestorDepth={ancestorDepth}
          descendantDepth={descendantDepth}
          onSelectPerson={onSelectPerson}
          onFocusPerson={onFocusPerson}
        />
      )}

      {viewMode === 'outline' && (
        <OutlineTreeView
          data={data}
          focusPersonId={focusPersonId}
          selectedPersonId={selectedPersonId}
          ancestorDepth={ancestorDepth}
          descendantDepth={descendantDepth}
          onSelectPerson={onSelectPerson}
          onFocusPerson={onFocusPerson}
          onAddMissingParent={onAddMissingParent}
        />
      )}

      {/* Node-Link Views (Horizontal & Vertical) */}
      {isNodeLinkMode && (
        <>
          {/* Bottom Floating Canvas Bar */}
          <div
            data-canvas-ui="true"
            className="pointer-events-none absolute right-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] left-2 z-20 flex items-center justify-between gap-2 sm:right-3 sm:bottom-3 sm:left-3"
          >
            {/* Bottom-Left Count & Hint */}
            <div className="pointer-events-auto hidden h-8 items-center gap-2.5 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/92 px-3 text-[11px] text-[#666E68] shadow-xs backdrop-blur-md sm:flex">
              <span className="tabular-nums">
                Showing <strong className="font-semibold text-[#1E2420]">{layout.nodes.length}</strong> of{' '}
                {Object.keys(data.people).length}
              </span>
              <span className="h-3 w-px bg-[#DFD7C8]" />
              <span className="font-mono-code text-[10px] text-[#6B736D] tabular-nums">
                {Math.round(layout.bounds.width)}×{Math.round(layout.bounds.height)}px
              </span>
              {hasCustomBranches ? (
                <>
                  <span className="h-3 w-px bg-[#DFD7C8]" />
                  <button
                    type="button"
                    onClick={resetBranches}
                    className="flex items-center gap-1 font-medium text-[#2C5B46] hover:underline"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset branches
                  </button>
                </>
              ) : ancestorDepth >= 2 && lineLegend.length > 0 ? (
                <>
                  <span className="hidden h-3 w-px bg-[#DFD7C8] lg:block" />
                  <div
                    className="hidden items-center gap-2 lg:flex"
                    title="Grandparental lines (colors start at grandparents)"
                  >
                    {lineLegend.map((entry) => (
                      <span key={entry.slot} className="flex items-center gap-1 text-[10.5px] text-[#555E58]">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: entry.colorVar }}
                        />
                        {entry.label}
                      </span>
                    ))}
                  </div>
                </>
              ) : null}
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
              <span className="hidden w-11 text-center font-mono-code text-xs font-medium text-[#4A534D] tabular-nums sm:inline-block">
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
              <g
                className="transition-opacity duration-150"
                style={{ opacity: hasHoverHighlight ? 0.3 : 1 }}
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
              </g>
              {hasHoverHighlight && (
                <g>
                  {hoverPath.edgePaths.map((seg) => (
                    <path
                      key={`hl-${seg.key}`}
                      d={seg.d}
                      fill="none"
                      stroke="var(--tree-edge-highlight)"
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ))}
                </g>
              )}
            </svg>

            {/* Marriage Year Pills */}
            {layout.marriages.map((m) => {
              const isMarriageOnPath =
                !hasHoverHighlight ||
                Boolean(m.relatedNodeKeys?.some((k) => hoverPath.nodeKeys.has(k)));
              return (
                <div
                  key={m.key}
                  style={{ left: m.x, top: m.y }}
                  className={`pointer-events-none absolute z-[5] -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#DFC4B3] bg-[#FFF8F2] px-2 py-0.5 text-[10px] font-medium whitespace-nowrap text-[#8E4A28] shadow-2xs transition-opacity duration-150 ${
                    isMarriageOnPath ? 'opacity-100' : 'opacity-40'
                  }`}
                >
                  {m.label}
                </div>
              );
            })}

            {/* Missing Parent Placeholders (Pedigree view when inlineParentTriggers is off) */}
            {layout.placeholders.map((ph) => (
              <button
                key={ph.key}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  hideHoverCardNow();
                  onAddMissingParent(ph.childId, ph.role);
                }}
                style={{ left: ph.x, top: ph.y, width: ph.width, height: ph.height }}
                className={`group absolute flex items-center justify-center gap-2 rounded-xl border border-dashed border-[#C7BEB0] bg-[#FAF7F0]/80 px-3 text-xs font-medium text-[#756F65] transition duration-150 hover:border-[#2C5B46] hover:bg-[#FFFDF9] hover:text-[#2C5B46] ${
                  hasHoverHighlight ? 'opacity-45' : 'opacity-100'
                }`}
              >
                <UserPlus className="h-3.5 w-3.5 opacity-70 transition group-hover:opacity-100" />
                <span className="truncate">Add {ph.role}</span>
              </button>
            ))}

            {/* Person Cards */}
            {layout.nodes.map((node) => {
              const person = data.people[node.personId];
              if (!person) return null;
              const decor = personDecor.get(person.id);
              const isSelected = selectedPersonId === person.id;
              const isFocus = node.isFocus;
              const isInPath = hoverPath.nodeKeys.has(node.key);
              const isDimmed = hasHoverHighlight && !isInPath;
              const density = node.density ?? 'full';
              const displayName = formatDisplayName(person);
              const lifespan = formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased);
              const shortPlace = formatShortPlace(person.birth?.place || person.death?.place);
              const relationLabel = getNodeRelationLabel(node, person);

              const avatarBg =
                person.sex === 'M'
                  ? 'bg-[#E8F0F4] text-[#35566B]'
                  : person.sex === 'F'
                    ? 'bg-[#F6E9E7] text-[#8E4740]'
                    : 'bg-[#ECEAE4] text-[#5D5850]';

              const showInlineAdd =
                node.generation <= 0 &&
                !node.isSpouse &&
                !node.isSibling &&
                (node.missingFather || node.missingMother);

              return (
                <div
                  key={node.key}
                  style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
                  onMouseEnter={(e) => {
                    if (!isFocus) setHoveredNodeKey(node.key);
                    showHoverCard(person.id, e.currentTarget, relationLabel);
                  }}
                  onMouseLeave={() => {
                    setHoveredNodeKey((cur) => (cur === node.key ? null : cur));
                    scheduleHideHoverCard();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (panStartRef.current?.moved || Date.now() - lastGestureMovedAtRef.current < 120) return;
                    setHoveredNodeKey(null);
                    hideHoverCardNow();
                    onSelectPerson(person.id);
                  }}
                  className={`group absolute flex cursor-pointer items-center overflow-visible border text-left transition-all duration-150 ${getCardLineFill(
                    node.lineSlot,
                  )} ${
                    density === 'micro'
                      ? 'gap-1 rounded-md px-2 py-0.5'
                      : density === 'compact'
                        ? 'gap-1.5 rounded-lg px-2 py-1'
                        : 'gap-2 rounded-xl px-2.5 py-1.5'
                  } ${
                    isSelected
                      ? 'z-10 border-[#2C5B46] ring-2 ring-[#2C5B46]/25 shadow-md'
                      : isInPath
                        ? 'z-10 border-[#2C5B46]/80 shadow-sm hover:border-[#2C5B46] hover:shadow-md'
                        : isFocus
                          ? 'border-[#2C5B46]/70 shadow-sm hover:border-[#2C5B46] hover:shadow-md'
                          : 'border-[#DED6C8] shadow-xs hover:border-[#B9AF9E] hover:shadow-md'
                  } ${isDimmed ? 'opacity-45' : 'opacity-100'}`}
                >
                  {density === 'micro' ? (
                    <div className="flex min-w-0 flex-1 items-baseline justify-between gap-1">
                      <span
                        title={displayName}
                        className="truncate text-[10.5px] font-semibold leading-none text-[#1E2420]"
                      >
                        {displayName}
                      </span>
                      {lifespan && (
                        <span className="shrink-0 text-[9px] text-[#6B736D]">{lifespan}</span>
                      )}
                    </div>
                  ) : density === 'compact' ? (
                    <>
                      {decor?.primaryPortrait ? (
                        <PersonAvatar
                          photo={decor.primaryPortrait.photo}
                          crop={decor.primaryPortrait.crop}
                          alt={displayName}
                          className="h-5 w-5 shrink-0 border border-[#DED6C8]"
                        />
                      ) : (
                        <div
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-display text-[9px] font-bold ${avatarBg}`}
                        >
                          {initials(person)}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div
                          title={displayName}
                          className="truncate text-[11.5px] font-semibold leading-tight text-[#1E2420]"
                        >
                          {displayName}
                        </div>
                        {lifespan && (
                          <div className="truncate text-[9.5px] leading-tight text-[#5B645E]">{lifespan}</div>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      {decor?.primaryPortrait ? (
                        <PersonAvatar
                          photo={decor.primaryPortrait.photo}
                          crop={decor.primaryPortrait.crop}
                          alt={displayName}
                          className="h-10 w-10 shrink-0 border border-[#DED6C8]"
                        />
                      ) : (
                        <div
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-display text-sm font-bold ${avatarBg}`}
                        >
                          {initials(person)}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <div
                            title={displayName}
                            className="line-clamp-2 text-[13px] font-semibold leading-[1.18] text-[#1E2420]"
                          >
                            {displayName}
                          </div>
                        </div>
                        {lifespan && (
                          <div className="mt-0.5 truncate text-[11px] font-medium leading-tight text-[#5B645E]">
                            {lifespan}
                          </div>
                        )}
                        {shortPlace && (
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <span className="truncate text-[10px] leading-tight text-[#7D847E]">
                              {shortPlace}
                            </span>
                          </div>
                        )}
                      </div>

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
                    </>
                  )}

                  {/* Hover Center Tree Button (since clicking card opens profile) */}
                  {!isFocus && (
                    <button
                      type="button"
                      title={`Center tree on ${displayName}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        hideHoverCardNow();
                        onFocusPerson(person.id);
                      }}
                      className={`absolute rounded-md bg-[#FFFDF9]/92 p-1 text-[#6C756F] opacity-0 shadow-2xs ring-1 ring-[#DDD5C7] transition group-hover:opacity-100 hover:bg-[#2C5B46] hover:text-white ${
                        density === 'micro' ? '-top-2 right-1' : 'top-1.5 right-1.5'
                      }`}
                    >
                      <Focus className="h-3 w-3" />
                    </button>
                  )}

                  {/* Inline Missing Parent Edge Buttons */}
                  {showInlineAdd && (
                    <div
                      className={`absolute z-20 flex gap-0.5 opacity-0 transition group-hover:opacity-100 ${
                        viewMode === 'horizontal'
                          ? 'top-1/2 -right-12 -translate-y-1/2 flex-col'
                          : '-top-6 left-1/2 -translate-x-1/2 flex-row'
                      }`}
                    >
                      {node.missingFather && (
                        <button
                          type="button"
                          title={`Add father of ${displayName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            hideHoverCardNow();
                            onAddMissingParent(person.id, 'father');
                          }}
                          className="rounded border border-dashed border-[#C7BEB0] bg-[#FFFDF9] px-1.5 py-0.5 text-[9px] font-semibold whitespace-nowrap text-[#555E58] shadow-2xs hover:border-[#2C5B46] hover:bg-[#2C5B46] hover:text-white"
                        >
                          +Father
                        </button>
                      )}
                      {node.missingMother && (
                        <button
                          type="button"
                          title={`Add mother of ${displayName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            hideHoverCardNow();
                            onAddMissingParent(person.id, 'mother');
                          }}
                          className="rounded border border-dashed border-[#C7BEB0] bg-[#FFFDF9] px-1.5 py-0.5 text-[9px] font-semibold whitespace-nowrap text-[#555E58] shadow-2xs hover:border-[#2C5B46] hover:bg-[#2C5B46] hover:text-white"
                        >
                          +Mother
                        </button>
                      )}
                    </div>
                  )}

                  {/* Per-Branch Expand Hidden Ancestors Pill */}
                  {node.hasMoreAncestors && (
                    <button
                      type="button"
                      title="Expand this ancestor branch in place"
                      onClick={(e) => {
                        e.stopPropagation();
                        hideHoverCardNow();
                        expandAncestorBranch(person.id);
                      }}
                      className={`absolute z-10 flex items-center justify-center rounded-full border border-[#C9C1B2] bg-[#FFFDF9] text-[#2C5B46] shadow-xs transition hover:border-[#2C5B46] hover:bg-[#2C5B46] hover:text-white ${
                        viewMode === 'horizontal'
                          ? 'top-1/2 -right-3 h-5 w-5 -translate-y-1/2'
                          : '-top-3 left-1/2 h-5 w-7 -translate-x-1/2'
                      }`}
                    >
                      <ChevronUp className={`h-3 w-3 ${viewMode === 'horizontal' ? 'rotate-90' : ''}`} />
                    </button>
                  )}

                  {/* Per-Branch Collapse Visible Ancestors Pill */}
                  {!node.hasMoreAncestors && node.canCollapseAncestors && (
                    <button
                      type="button"
                      title="Collapse this ancestor branch"
                      onClick={(e) => {
                        e.stopPropagation();
                        hideHoverCardNow();
                        collapseAncestorBranch(person.id);
                      }}
                      className={`absolute z-10 flex items-center justify-center rounded-full border border-[#C9C1B2] bg-[#FFFDF9] text-[#555E58] opacity-0 shadow-xs transition group-hover:opacity-100 hover:border-[#2C5B46] hover:bg-[#2C5B46] hover:text-white ${
                        viewMode === 'horizontal'
                          ? 'top-1/2 -right-3 h-5 w-5 -translate-y-1/2'
                          : '-top-3 left-1/2 h-5 w-7 -translate-x-1/2'
                      }`}
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                  )}

                  {/* Per-Branch Expand Hidden Descendants Pill */}
                  {node.hasMoreDescendants && (
                    <button
                      type="button"
                      title={
                        node.isSibling
                          ? `Center on ${displayName} to view descendants`
                          : 'Expand this descendant branch in place'
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        hideHoverCardNow();
                        if (node.isSibling) {
                          onFocusPerson(person.id);
                        } else {
                          expandDescendantBranch(person.id);
                        }
                      }}
                      className={`absolute z-10 flex items-center justify-center rounded-full border border-[#C9C1B2] bg-[#FFFDF9] text-[#2C5B46] shadow-xs transition hover:border-[#2C5B46] hover:bg-[#2C5B46] hover:text-white ${
                        viewMode === 'horizontal'
                          ? 'top-1/2 -left-3 h-5 w-5 -translate-y-1/2'
                          : '-bottom-3 left-1/2 h-5 w-7 -translate-x-1/2'
                      }`}
                    >
                      <ChevronDown className={`h-3 w-3 ${viewMode === 'horizontal' ? 'rotate-90' : ''}`} />
                    </button>
                  )}

                  {/* Per-Branch Collapse Visible Descendants Pill */}
                  {!node.hasMoreDescendants && node.canCollapseDescendants && (
                    <button
                      type="button"
                      title="Collapse this descendant branch"
                      onClick={(e) => {
                        e.stopPropagation();
                        hideHoverCardNow();
                        collapseDescendantBranch(person.id);
                      }}
                      className={`absolute z-10 flex items-center justify-center rounded-full border border-[#C9C1B2] bg-[#FFFDF9] text-[#555E58] opacity-0 shadow-xs transition group-hover:opacity-100 hover:border-[#2C5B46] hover:bg-[#2C5B46] hover:text-white ${
                        viewMode === 'horizontal'
                          ? 'top-1/2 -left-3 h-5 w-5 -translate-y-1/2'
                          : '-bottom-3 left-1/2 h-5 w-7 -translate-x-1/2'
                      }`}
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <PersonHoverCard
            data={data}
            target={hoverTarget}
            focusPersonId={focusPersonId}
            onMouseEnter={cancelHideHoverCard}
            onMouseLeave={scheduleHideHoverCard}
            onOpenProfile={(id) => {
              hideHoverCardNow();
              onSelectPerson(id);
            }}
            onFocusPerson={(id) => {
              hideHoverCardNow();
              onFocusPerson(id);
            }}
          />
        </>
      )}
    </div>
  );
};
