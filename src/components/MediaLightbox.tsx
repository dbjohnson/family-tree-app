import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Film,
  Fullscreen,
  Highlighter,
  Link2,
  Play,
  RotateCcw,
  RotateCw,
  Search,
  Tag,
  Trash2,
  User,
  UserPlus,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { MediaHighlight, MediaItem, MediaPersonTag, Person } from '../types/familyTree.ts';
import type { MediaPersonTagInput } from '../lib/treeOps.ts';
import {
  formatBytes,
  formatLifespan,
  getMediaAssetUrl,
  isDocumentMedia,
  isVideoMedia,
} from '../lib/dates.ts';
import {
  fetchArchivalDocumentRaw,
  getDocumentTextFormat,
  plainTextToSafeHtml,
  sanitizeArchivalHtml,
} from '../lib/archivalHtml.ts';
import { NoteContent } from './NoteContent.tsx';

export interface LightboxMediaEntry {
  item: MediaItem;
  contextNote?: string;
}

interface MediaLightboxProps {
  item: MediaItem;
  linkedPeople?: Person[];
  allPeople?: Person[];
  activePersonId?: string | null;
  contextNote?: string;
  positionLabel?: string;
  hasOverlayOpen?: boolean;
  onRequireContributor?: (action: (author: string) => void) => void;
  onPrev?: () => void;
  onNext?: () => void;
  onClose: () => void;
  onCopyLink?: () => void;
  onSelectPerson?: (personId: string) => void;
  onUpdateHighlights?: (mediaId: string, highlights: MediaHighlight[]) => void;
  onUpsertTag?: (mediaId: string, tag: MediaPersonTagInput) => void;
  onRemoveTag?: (mediaId: string, tagId: string) => void;
}

export const MediaLightbox: React.FC<MediaLightboxProps> = ({
  item,
  linkedPeople = [],
  allPeople = [],
  activePersonId,
  contextNote,
  positionLabel,
  hasOverlayOpen = false,
  onRequireContributor,
  onPrev,
  onNext,
  onClose,
  onCopyLink,
  onSelectPerson,
  onUpdateHighlights,
  onUpsertTag,
  onRemoveTag,
}) => {
  const isDoc = isDocumentMedia(item);
  const isVideo = isVideoMedia(item);
  const isImage = !isDoc && !isVideo;
  const docFormat = (item.format || '').replace(/^\./, '').toLowerCase();
  const isNativePdfEmbed = isDoc && docFormat === 'pdf' && !item.textFile;
  const isBinaryDownloadOnly =
    isDoc && !item.textFile && !['htm', 'html', 'txt', 'md', 'pdf'].includes(docFormat);
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const zoom = view.zoom;
  const pan = { x: view.x, y: view.y };
  const [rotation, setRotation] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);
  const [showHighlights, setShowHighlights] = useState(true);
  const [showTags, setShowTags] = useState(false);
  const [markingRow, setMarkingRow] = useState(false);
  const [markDraft, setMarkDraft] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [taggingPerson, setTaggingPerson] = useState(false);
  const [pendingTag, setPendingTag] = useState<{
    xPct: number;
    yPct: number;
    anchorX: number;
    anchorY: number;
  } | null>(null);
  const [tagQuery, setTagQuery] = useState('');
  const [tagHighlightIdx, setTagHighlightIdx] = useState(0);
  const [hoveredTagId, setHoveredTagId] = useState<string | null>(null);
  const [hoveredPersonId, setHoveredPersonId] = useState<string | null>(null);
  const [draggingTag, setDraggingTag] = useState<{
    tag: MediaPersonTag;
    xPct: number;
    yPct: number;
  } | null>(null);
  const [vpSize, setVpSize] = useState<{ w: number; h: number } | null>(null);
  const [docHtml, setDocHtml] = useState<string | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [videoAutoplayBlocked, setVideoAutoplayBlocked] = useState(false);
  const [fullscreenUnavailable, setFullscreenUnavailable] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const imageWrapRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const videoRef = useRef<HTMLVideoElement & { webkitEnterFullscreen?: () => void }>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null);
  const tagClickRef = useRef<{ pointerId: number; startX: number; startY: number; moved: boolean } | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ startDist: number; startZoom: number; startPanX: number; startPanY: number; midX: number; midY: number } | null>(null);
  const wheelTimerRef = useRef<number | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  // Use cached proxy endpoint (or static cached folder) for remote census scans, or direct media path for local files
  const mediaUrl = getMediaAssetUrl(item);

  const highlights = item.highlights || [];
  const tags = item.tags || [];

  const allPeopleById = useMemo(() => {
    const map = new Map<string, Person>();
    for (const p of allPeople) map.set(p.id, p);
    for (const p of linkedPeople) {
      if (!map.has(p.id)) map.set(p.id, p);
    }
    return map;
  }, [allPeople, linkedPeople]);

  const taggedPersonIds = useMemo(
    () => new Set(tags.map((t) => t.personId).filter((id): id is string => Boolean(id))),
    [tags],
  );

  const linkedPersonIdSet = useMemo(
    () => new Set(linkedPeople.map((p) => p.id)),
    [linkedPeople],
  );

  const tagCandidates = useMemo(() => {
    const pool = allPeople.length > 0 ? allPeople : linkedPeople;
    const q = tagQuery.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

    if (tokens.length === 0) {
      // Prioritize people already linked to this photo who haven't been tagged yet, then active person, then alphabetical
      return [...pool]
        .sort((a, b) => {
          const aScore =
            (linkedPersonIdSet.has(a.id) && !taggedPersonIds.has(a.id) ? 0 : 10) +
            (a.id === activePersonId ? -2 : 0) +
            (linkedPersonIdSet.has(a.id) ? 0 : 5);
          const bScore =
            (linkedPersonIdSet.has(b.id) && !taggedPersonIds.has(b.id) ? 0 : 10) +
            (b.id === activePersonId ? -2 : 0) +
            (linkedPersonIdSet.has(b.id) ? 0 : 5);
          if (aScore !== bScore) return aScore - bScore;
          return a.surname.localeCompare(b.surname) || a.givenName.localeCompare(b.givenName);
        })
        .slice(0, 40);
    }

    const scored: Array<{ person: Person; score: number }> = [];
    for (const p of pool) {
      const hay = [
        p.fullName,
        p.nickname || '',
        p.givenName,
        p.surname,
        p.birth?.date || '',
        p.death?.date || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!tokens.every((tok) => hay.includes(tok))) continue;
      let score = 20;
      const fn = p.fullName.toLowerCase();
      const gn = p.givenName.toLowerCase();
      const nn = (p.nickname || '').toLowerCase();
      if (fn.startsWith(q) || gn.startsWith(q) || (nn && nn.startsWith(q))) score -= 12;
      if (linkedPersonIdSet.has(p.id) && !taggedPersonIds.has(p.id)) score -= 5;
      if (p.id === activePersonId) score -= 2;
      scored.push({ person: p, score });
    }
    scored.sort(
      (a, b) =>
        a.score - b.score ||
        a.person.surname.localeCompare(b.person.surname) ||
        a.person.givenName.localeCompare(b.person.givenName),
    );
    return scored.slice(0, 30).map((s) => s.person);
  }, [allPeople, linkedPeople, tagQuery, linkedPersonIdSet, taggedPersonIds, activePersonId]);

  const showCustomNameOption = useMemo(() => {
    const trimmed = tagQuery.trim();
    if (!trimmed) return false;
    return !tagCandidates.some((p) => p.fullName.toLowerCase() === trimmed.toLowerCase());
  }, [tagQuery, tagCandidates]);

  const commitPendingTag = useCallback(
    (person: Person | null, customLabel?: string) => {
      if (!pendingTag || !onUpsertTag) return;
      const label = person ? person.fullName : (customLabel || '').trim();
      if (!label) return;
      onUpsertTag(item.id, {
        xPct: pendingTag.xPct,
        yPct: pendingTag.yPct,
        ...(person ? { personId: person.id } : {}),
        label,
      });
      setPendingTag(null);
      setTagQuery('');
      setTagHighlightIdx(0);
      setShowTags(true);
    },
    [pendingTag, onUpsertTag, item.id],
  );

  const matchesPerson = useCallback((h: MediaHighlight, pid: string | null | undefined) => {
    if (!pid) return false;
    return h.personId === pid || Boolean(h.personIds?.includes(pid));
  }, []);

  // Prioritize highlights matching the currently inspected person
  const activeHighlights = useMemo(() => {
    if (!activePersonId) return highlights;
    const exact = highlights.filter((h) => matchesPerson(h, activePersonId));
    return exact.length > 0 ? exact : highlights;
  }, [highlights, activePersonId, matchesPerson]);

  const resetView = useCallback(() => {
    setView({ zoom: 1, x: 0, y: 0 });
    setRotation(0);
  }, []);

  const focusHighlight = useCallback((h: MediaHighlight) => {
    const vp = viewportRef.current;
    const imgEl = imgRef.current || imageWrapRef.current;
    if (!vp || !imgEl) return;
    const targetZoom = 2.2;
    const midY = (h.yStartPct + h.yEndPct) / 2;
    const midX = ((h.xStartPct ?? 2) + (h.xEndPct ?? 98)) / 2;
    // Shift so the highlighted row sits near the center of the viewport
    const imgW = imgEl.offsetWidth || vp.clientWidth * 0.7;
    const imgH = imgEl.offsetHeight || vp.clientHeight * 0.7;
    const offsetX = (0.5 - midX / 100) * imgW * targetZoom;
    const offsetY = (0.5 - midY / 100) * imgH * targetZoom;
    setRotation(0);
    setView({ zoom: targetZoom, x: offsetX, y: offsetY });
  }, []);

  // Measure the viewport so <img> fits strictly inside it and imageWrapRef matches <img> 1:1
  useEffect(() => {
    if (!isImage) return;
    const vp = viewportRef.current;
    if (!vp) return;
    const update = () => {
      const w = Math.max(120, vp.clientWidth - 32);
      const h = Math.max(120, vp.clientHeight - 32);
      setVpSize((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(vp);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [isImage]);

  // Reset pan/zoom and interactive modes when switching items
  useEffect(() => {
    setView({ zoom: 1, x: 0, y: 0 });
    setRotation(0);
    setMarkingRow(false);
    setMarkDraft(null);
    setPendingTag(null);
    setTagQuery('');
    setTagHighlightIdx(0);
    setDraggingTag(null);
  }, [item.id]);

  // Auto-focus tag search input when clicking a face on the photo
  useEffect(() => {
    if (!pendingTag) return;
    setTagHighlightIdx(0);
    const id = window.requestAnimationFrame(() => {
      tagInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [pendingTag]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (hasOverlayOpen) return;
      if (e.key === 'Escape') {
        if (isVideo && document.fullscreenElement) return;
        if (pendingTag) {
          setPendingTag(null);
          setTagQuery('');
        } else if (taggingPerson) {
          setTaggingPerson(false);
        } else if (markingRow) {
          setMarkingRow(false);
          setMarkDraft(null);
        } else {
          onClose();
        }
        return;
      }
      if (markingRow || taggingPerson || pendingTag || isVideo) return;
      const targetTag = (e.target as HTMLElement | null)?.tagName;
      if (targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT') return;
      if (e.key === 'ArrowLeft' && onPrev) {
        e.preventDefault();
        onPrev();
      } else if (e.key === 'ArrowRight' && onNext) {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasOverlayOpen, onClose, onPrev, onNext, markingRow, taggingPerson, pendingTag, isVideo]);

  // Auto-start videos with sound when the lightbox opens. If browser autoplay
  // policy blocks unmuted playback (e.g. on a direct ?media= link), keep sound
  // enabled and let the user start playback instead of muting.
  useEffect(() => {
    setFullscreenUnavailable(false);
    if (!isVideo) {
      setVideoAutoplayBlocked(false);
      return;
    }
    const el = videoRef.current;
    if (!el) return;
    let active = true;
    setVideoAutoplayBlocked(false);
    el.muted = false;
    el.currentTime = 0;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((err: unknown) => {
        if (!active) return;
        const name =
          typeof err === 'object' && err !== null && 'name' in err
            ? String((err as { name?: unknown }).name)
            : '';
        if (name === 'AbortError') return;
        el.muted = false;
        setVideoAutoplayBlocked(true);
      });
    }
    return () => {
      active = false;
    };
  }, [isVideo, mediaUrl]);

  const enterVideoFullscreen = async () => {
    const video = videoRef.current;
    if (!video) return;
    setFullscreenUnavailable(false);
    try {
      if (video.requestFullscreen && document.fullscreenEnabled) {
        await video.requestFullscreen();
      } else if (video.webkitEnterFullscreen) {
        video.webkitEnterFullscreen();
      } else {
        setFullscreenUnavailable(true);
      }
    } catch {
      if (videoRef.current === video) setFullscreenUnavailable(true);
    }
  };

  useEffect(() => {
    if (!isDoc || isNativePdfEmbed || isBinaryDownloadOnly) return;
    let active = true;
    setDocHtml(null);
    setDocError(null);

    const textFmt = getDocumentTextFormat(item);
    fetchArchivalDocumentRaw(item)
      .then((rawText) => {
        if (!active) return;
        setDocHtml(
          textFmt === 'txt' || textFmt === 'md'
            ? plainTextToSafeHtml(rawText)
            : sanitizeArchivalHtml(rawText),
        );
      })
      .catch((err) => {
        if (active) setDocError(err instanceof Error ? err.message : 'Failed to load document');
      });
    return () => {
      active = false;
    };
  }, [isDoc, isNativePdfEmbed, isBinaryDownloadOnly, item.filename, item.file, item.textFile, item.format]);

  // Non-passive wheel listener so cursor-centered zooming and trackpad pinch stay smooth and never scroll the page
  useEffect(() => {
    if (!isImage) return;
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.deltaY === 0) return;
      const rect = vp.getBoundingClientRect();
      const cx = e.clientX - (rect.left + rect.width / 2);
      const cy = e.clientY - (rect.top + rect.height / 2);

      // Normalize deltaMode (pixels vs. lines vs. pages) and scale proportionally to gesture delta
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 16;
      else if (e.deltaMode === 2) dy *= 400;

      // Trackpad pinch gestures set ctrlKey=true and emit frequent small deltas; regular wheel clicks send ~100px
      const clampedDy = e.ctrlKey
        ? Math.max(-40, Math.min(40, dy))
        : Math.max(-120, Math.min(120, dy));
      const sensitivity = e.ctrlKey ? 0.008 : 0.0016;
      const factor = Math.exp(-clampedDy * sensitivity);

      setIsInteracting(true);
      if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = window.setTimeout(() => {
        setIsInteracting(false);
        wheelTimerRef.current = null;
      }, 140);

      setView((prev) => {
        const nextZoom = Math.min(5, Math.max(0.5, prev.zoom * factor));
        if (nextZoom <= 1.005 && factor < 1) {
          return { zoom: nextZoom < 1 ? nextZoom : 1, x: 0, y: 0 };
        }
        if (nextZoom <= 1) {
          return { zoom: nextZoom, x: 0, y: 0 };
        }
        const ratio = nextZoom / prev.zoom;
        return {
          zoom: nextZoom,
          x: cx - (cx - prev.x) * ratio,
          y: cy - (cy - prev.y) * ratio,
        };
      });
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      vp.removeEventListener('wheel', onWheel);
      if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current);
    };
  }, [isImage]);

  // Map client pointer coordinates into exact image-local percentages (accounts for zoom, pan, and rotation)
  const clientToImagePct = useCallback(
    (clientX: number, clientY: number): { xPct: number; yPct: number; inside: boolean } | null => {
      const target = imgRef.current || imageWrapRef.current;
      if (!target) return null;
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const normRot = ((rotation % 360) + 360) % 360;
      const rad = (-normRot * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const localX = dx * cos - dy * sin;
      const localY = dx * sin + dy * cos;
      const swapped = normRot === 90 || normRot === 270;
      const unrotatedW = swapped ? rect.height : rect.width;
      const unrotatedH = swapped ? rect.width : rect.height;
      const rawXPct = (localX / unrotatedW + 0.5) * 100;
      const rawYPct = (localY / unrotatedH + 0.5) * 100;
      const inside = rawXPct >= 0 && rawXPct <= 100 && rawYPct >= 0 && rawYPct <= 100;
      const xPct = Math.max(0, Math.min(100, rawXPct));
      const yPct = Math.max(0, Math.min(100, rawYPct));
      return { xPct, yPct, inside };
    },
    [rotation],
  );

  // Single geometry calculation shared by both live drag preview and saved highlight
  const resolveDraftBox = useCallback(
    (draft: { x1: number; y1: number; x2: number; y2: number }, finalize: boolean) => {
      const rawYStart = Math.min(draft.y1, draft.y2);
      const rawYEnd = Math.max(draft.y1, draft.y2);
      const ySpan = rawYEnd - rawYStart;
      const yStartPct =
        finalize && ySpan < 0.5 ? Math.max(0, rawYStart - 0.8) : rawYStart;
      const yEndPct =
        finalize && ySpan < 0.5
          ? Math.min(100, yStartPct + 1.6)
          : Math.min(100, Math.max(rawYEnd, rawYStart + (finalize ? 0.5 : 0.4)));

      const xSpan = Math.abs(draft.x2 - draft.x1);
      // Mostly vertical drag highlights full row width; horizontal/diagonal drag preserves exact box width
      const useCustomX = xSpan >= 6;
      const xStartPct = useCustomX ? Math.min(draft.x1, draft.x2) : 2;
      const xEndPct = useCustomX ? Math.max(draft.x1, draft.x2) : 98;

      return {
        yStartPct: Number(yStartPct.toFixed(2)),
        yEndPct: Number(yEndPct.toFixed(2)),
        xStartPct: Number(xStartPct.toFixed(2)),
        xEndPct: Number(xEndPct.toFixed(2)),
        useCustomX,
      };
    },
    [],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isImage) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    // Row-marking mode: drag vertically (full row) or diagonally (exact box) over the image
    if (markingRow) {
      const pt = clientToImagePct(e.clientX, e.clientY);
      if (pt) {
        setMarkDraft({ x1: pt.xPct, y1: pt.yPct, x2: pt.xPct, y2: pt.yPct });
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      return;
    }

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);

    // Two-finger touchscreen pinch-to-zoom (1:1 finger distance scaling around midpoint)
    if (pointersRef.current.size === 2) {
      tagClickRef.current = null;
      const [p1, p2] = [...pointersRef.current.values()];
      const startDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const vp = viewportRef.current;
      const rect = vp?.getBoundingClientRect();
      if (startDist > 0 && rect) {
        dragRef.current = null;
        setIsDragging(false);
        setIsInteracting(true);
        const cur = viewRef.current;
        pinchRef.current = {
          startDist,
          startZoom: cur.zoom,
          startPanX: cur.x,
          startPanY: cur.y,
          midX: (p1.x + p2.x) / 2 - (rect.left + rect.width / 2),
          midY: (p1.y + p2.y) / 2 - (rect.top + rect.height / 2),
        };
      }
      return;
    }

    // Track potential click-to-tag when in Tag People mode (still allows panning if zoomed and dragged)
    if (taggingPerson && onUpsertTag) {
      tagClickRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
      };
    } else {
      tagClickRef.current = null;
    }

    if (viewRef.current.zoom <= 1) return;
    setIsDragging(true);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      panX: viewRef.current.x,
      panY: viewRef.current.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingTag) {
      const pt = clientToImagePct(e.clientX, e.clientY);
      if (pt) {
        setDraggingTag((prev) => (prev ? { ...prev, xPct: pt.xPct, yPct: pt.yPct } : null));
      }
      return;
    }

    if (markingRow && markDraft) {
      const pt = clientToImagePct(e.clientX, e.clientY);
      if (pt) {
        setMarkDraft((prev) => (prev ? { ...prev, x2: pt.xPct, y2: pt.yPct } : null));
      }
      return;
    }

    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (tagClickRef.current && tagClickRef.current.pointerId === e.pointerId) {
      const dist = Math.hypot(
        e.clientX - tagClickRef.current.startX,
        e.clientY - tagClickRef.current.startY,
      );
      if (dist >= 6) {
        tagClickRef.current.moved = true;
      }
    }

    const pinch = pinchRef.current;
    if (pinch && pointersRef.current.size >= 2) {
      const [p1, p2] = [...pointersRef.current.values()];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const vp = viewportRef.current;
      const rect = vp?.getBoundingClientRect();
      if (dist > 0 && rect) {
        const curMidX = (p1.x + p2.x) / 2 - (rect.left + rect.width / 2);
        const curMidY = (p1.y + p2.y) / 2 - (rect.top + rect.height / 2);
        const nextZoom = Math.min(5, Math.max(0.5, pinch.startZoom * (dist / pinch.startDist)));
        if (nextZoom <= 1) {
          setView({ zoom: nextZoom, x: 0, y: 0 });
        } else {
          const ratio = nextZoom / pinch.startZoom;
          setView({
            zoom: nextZoom,
            x: curMidX - (pinch.midX - pinch.startPanX) * ratio,
            y: curMidY - (pinch.midY - pinch.startPanY) * ratio,
          });
        }
      }
      return;
    }

    const d = dragRef.current;
    if (!d) return;
    setView((prev) => ({
      zoom: prev.zoom,
      x: d.panX + (e.clientX - d.startX),
      y: d.panY + (e.clientY - d.startY),
    }));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2 && pinchRef.current) {
      pinchRef.current = null;
      setIsInteracting(false);
    }

    if (draggingTag && onUpsertTag) {
      onUpsertTag(item.id, {
        id: draggingTag.tag.id,
        xPct: draggingTag.xPct,
        yPct: draggingTag.yPct,
        ...(draggingTag.tag.personId ? { personId: draggingTag.tag.personId } : {}),
        label: draggingTag.tag.label,
      });
      setDraggingTag(null);
      return;
    }

    if (markingRow && markDraft && onUpdateHighlights) {
      const box = resolveDraftBox(markDraft, true);
      const activePerson = linkedPeople.find((p) => p.id === activePersonId);
      const label = activePerson?.fullName || linkedPeople[0]?.fullName || 'Highlighted row';
      const nextHighlight: MediaHighlight = {
        ...(activePersonId ? { personId: activePersonId } : {}),
        label,
        yStartPct: box.yStartPct,
        yEndPct: box.yEndPct,
        ...(box.useCustomX ? { xStartPct: box.xStartPct, xEndPct: box.xEndPct } : {}),
      };
      onUpdateHighlights(item.id, [...highlights, nextHighlight]);
      setMarkDraft(null);
      setMarkingRow(false);
      setShowHighlights(true);
      return;
    }

    const tc = tagClickRef.current;
    tagClickRef.current = null;
    if (taggingPerson && onUpsertTag && tc && tc.pointerId === e.pointerId && !tc.moved) {
      const pt = clientToImagePct(e.clientX, e.clientY);
      const vpRect = viewportRef.current?.getBoundingClientRect();
      if (pt && pt.inside && vpRect) {
        setPendingTag({
          xPct: Number(pt.xPct.toFixed(2)),
          yPct: Number(pt.yPct.toFixed(2)),
          anchorX: e.clientX - vpRect.left,
          anchorY: e.clientY - vpRect.top,
        });
        setTagQuery('');
        setTagHighlightIdx(0);
        setShowTags(true);
      } else {
        setPendingTag(null);
      }
    }

    setIsDragging(false);
    dragRef.current = null;
  };

  const handleDoubleClick = () => {
    if (!isImage || markingRow || taggingPerson) return;
    if (zoom > 1.05) {
      setView({ zoom: 1, x: 0, y: 0 });
    } else {
      setView({ zoom: 2.25, x: 0, y: 0 });
    }
  };

  const adjustZoom = (delta: number) => {
    setView((prev) => {
      const next = Math.min(5, Math.max(0.5, Number((prev.zoom + delta).toFixed(2))));
      if (next <= 1) return { zoom: next, x: 0, y: 0 };
      return { zoom: next, x: prev.x, y: prev.y };
    });
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#181C19]/80 p-0 backdrop-blur-xs sm:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-dvh w-full max-w-6xl flex-col overflow-hidden rounded-none border-0 border-[#DDD5C7] bg-[#FFFDF9] shadow-2xl sm:h-[92vh] sm:rounded-2xl sm:border"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E0D3] bg-[#FAF6EE] px-3 py-2.5 sm:gap-3 sm:px-5 sm:py-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              {isDoc && <FileText className="h-4 w-4 shrink-0 text-[#8C4D2D]" />}
              {isVideo && <Film className="h-4 w-4 shrink-0 text-[#2C5B46]" />}
              <h3 className="truncate font-display text-lg font-bold text-[#1E2420] sm:text-xl">
                {item.title}
              </h3>
              {positionLabel && (
                <span className="shrink-0 rounded-full bg-[#EFE9DC] px-2 py-0.5 font-mono-code text-[11px] font-medium text-[#4A534D] tabular-nums">
                  {positionLabel}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#6B736D]">
              {item.sourceUrl ? (
                <a
                  href={item.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => videoRef.current?.pause()}
                  className="inline-flex items-center gap-1 font-medium text-[#2C5B46] hover:underline"
                >
                  <ExternalLink className="h-3 w-3" />
                  {item.sourceLabel || 'View public source roll'}
                </a>
              ) : (
                <span className="font-mono-code text-[11px]">{item.file}</span>
              )}
              {item.sizeBytes && <span>({formatBytes(item.sizeBytes)})</span>}
              {isVideo && fullscreenUnavailable && (
                <span role="status">Fullscreen is unavailable in this browser.</span>
              )}
              {item.date && <span>Dated {item.date}</span>}
              {contextNote && <span className="text-[#5C655F]">· {contextNote}</span>}
            </div>
          </div>

          <div className="no-scrollbar flex max-w-full shrink-0 items-center gap-1 overflow-x-auto">
            {isImage && (
              <>
                {highlights.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowHighlights((v) => !v)}
                      title={showHighlights ? 'Hide row highlights' : 'Show row highlights'}
                      className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium transition ${
                        showHighlights
                          ? 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                          : 'text-[#4A534D] hover:bg-[#ECE5D8]'
                      }`}
                    >
                      {showHighlights ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                      <span className="hidden sm:inline">Rows ({activeHighlights.length})</span>
                    </button>
                    {activeHighlights[0] && (
                      <button
                        type="button"
                        onClick={() => focusHighlight(activeHighlights[0])}
                        title={`Zoom to ${activeHighlights[0].label}`}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#D8D0C2] bg-white px-2 text-xs font-medium text-[#2C5B46] transition hover:border-[#2C5B46]"
                      >
                        <Crosshair className="h-3.5 w-3.5" />
                        <span className="hidden md:inline">Focus row</span>
                      </button>
                    )}
                  </>
                )}

                {(onUpsertTag || tags.length > 0) && (
                  <button
                    type="button"
                    disabled={tags.length === 0}
                    onClick={() => setShowTags((v) => !v)}
                    title={
                      tags.length === 0
                        ? 'No person tags on this photo yet'
                        : showTags
                          ? 'Hide person tags'
                          : 'Show person tags'
                    }
                    className={`inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium tabular-nums transition disabled:pointer-events-none disabled:opacity-35 sm:min-w-[74px] ${
                      tags.length > 0 && showTags
                        ? 'bg-[#2C5B46]/15 text-[#2C5B46] hover:bg-[#2C5B46]/25'
                        : 'text-[#4A534D] hover:bg-[#ECE5D8]'
                    }`}
                  >
                    {showTags ? <Tag className="h-3.5 w-3.5 shrink-0" /> : <EyeOff className="h-3.5 w-3.5 shrink-0" />}
                    <span className="hidden sm:inline">Tags ({tags.length})</span>
                  </button>
                )}

                {onUpsertTag && (
                  <button
                    type="button"
                    onClick={() => {
                      const toggle = () => {
                        const entering = !taggingPerson;
                        setTaggingPerson(entering);
                        setPendingTag(null);
                        setTagQuery('');
                        setMarkingRow(false);
                        setMarkDraft(null);
                        if (entering) setShowTags(true);
                      };
                      if (!taggingPerson && onRequireContributor) {
                        onRequireContributor(() => toggle());
                      } else {
                        toggle();
                      }
                    }}
                    title={
                      taggingPerson
                        ? 'Click people in the photo to tag them (click again to exit)'
                        : 'Click directly on people in this photo to tag them'
                    }
                    className={`inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap transition ${
                      taggingPerson
                        ? 'bg-[#2C5B46] text-white'
                        : 'text-[#4A534D] hover:bg-[#ECE5D8]'
                    }`}
                  >
                    <UserPlus className="h-3.5 w-3.5 shrink-0" />
                    <span className="hidden sm:inline">Tag people</span>
                  </button>
                )}

                {onUpdateHighlights && (
                  <button
                    type="button"
                    onClick={() => {
                      const toggle = () => {
                        setMarkingRow((v) => !v);
                        setMarkDraft(null);
                        setTaggingPerson(false);
                        setPendingTag(null);
                      };
                      if (!markingRow && onRequireContributor) {
                        onRequireContributor(() => toggle());
                      } else {
                        toggle();
                      }
                    }}
                    title="Drag across image to highlight a row"
                    className={`inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap transition ${
                      markingRow
                        ? 'bg-[#2C5B46] text-white'
                        : 'text-[#4A534D] hover:bg-[#ECE5D8]'
                    }`}
                  >
                    <Highlighter className="h-3.5 w-3.5 shrink-0" />
                    <span className="hidden lg:inline">Mark row</span>
                  </button>
                )}

                <div className="mx-1 h-4 w-px shrink-0 bg-[#DFD7C8]" />

                <button
                  type="button"
                  onClick={() => adjustZoom(-0.35)}
                  title="Zoom out"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#4A534D] hover:bg-[#ECE5D8]"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <span className="w-12 shrink-0 text-center font-mono-code text-xs text-[#4A534D] tabular-nums">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => adjustZoom(0.35)}
                  title="Zoom in"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#4A534D] hover:bg-[#ECE5D8]"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  title="Rotate 90 degrees"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#4A534D] hover:bg-[#ECE5D8]"
                >
                  <RotateCw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={zoom === 1 && pan.x === 0 && pan.y === 0 && rotation === 0}
                  onClick={resetView}
                  title="Reset zoom and pan"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#4A534D] transition hover:bg-[#ECE5D8] disabled:pointer-events-none disabled:opacity-30"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </>
            )}

            {onCopyLink && (
              <button
                type="button"
                onClick={() => {
                  onCopyLink();
                  setLinkCopied(true);
                  window.setTimeout(() => setLinkCopied(false), 1800);
                }}
                title={linkCopied ? 'Copied direct link' : 'Copy direct link to this item'}
                aria-label="Copy direct link to this item"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#4A534D] transition hover:bg-[#ECE5D8]"
              >
                {linkCopied ? (
                  <Check className="h-4 w-4 text-[#2C5B46]" />
                ) : (
                  <Link2 className="h-4 w-4" />
                )}
              </button>
            )}
            {isVideo ? (
              <button
                type="button"
                onClick={enterVideoFullscreen}
                title="Enter fullscreen"
                aria-label="Enter fullscreen"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#4A534D] hover:bg-[#ECE5D8]"
              >
                <Fullscreen className="h-4 w-4" />
              </button>
            ) : (
              <a
                href={item.sourceUrl || mediaUrl}
                target="_blank"
                rel="noreferrer"
                title={item.sourceUrl ? 'Open source archive in new tab' : 'Open raw file in new tab'}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#4A534D] hover:bg-[#ECE5D8]"
              >
                <ExternalLink className="h-4 w-4" />
              </a>
            )}
            <a
              href={mediaUrl}
              download={item.filename}
              title={isVideo ? 'Download video' : 'Download cached image'}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#4A534D] hover:bg-[#ECE5D8]"
            >
              <Download className="h-4 w-4" />
            </a>
            <button
              type="button"
              onClick={onClose}
              title="Close (Esc)"
              className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg text-[#4A534D] hover:bg-[#ECE5D8]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Viewer Area */}
        <div
          ref={viewportRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={handleDoubleClick}
          className={`relative min-h-0 flex-1 ${
            isDoc
              ? 'overflow-y-auto bg-[#F1ECE2] select-text'
              : isVideo
                ? 'flex items-center justify-center overflow-hidden bg-[#1D211E] p-4 select-none'
                : `touch-none overflow-hidden bg-[#1D211E] select-none ${
                    markingRow || taggingPerson
                      ? 'cursor-crosshair'
                      : zoom > 1
                        ? isDragging
                          ? 'cursor-grabbing'
                          : 'cursor-grab'
                        : 'cursor-zoom-in'
                  }`
          }`}
        >
          {isDoc ? (
            isNativePdfEmbed ? (
              <div className="flex h-full min-h-[75vh] w-full flex-col bg-[#1D211E]">
                <iframe
                  src={mediaUrl}
                  title={item.title || item.filename}
                  className="h-full min-h-[75vh] w-full flex-1 border-0 bg-white"
                />
              </div>
            ) : isBinaryDownloadOnly ? (
              <div className="mx-auto max-w-xl bg-[#FFFDF9] px-8 py-12 text-center shadow-xs sm:my-8 sm:rounded-xl sm:border sm:border-[#E6DFD2]">
                <FileText className="mx-auto mb-3 h-10 w-10 text-[#8B532B]" />
                <div className="font-display text-lg font-bold text-[#1E2420]">
                  {item.title || item.filename}
                </div>
                <p className="mt-1.5 text-xs text-[#59625C]">
                  This {docFormat.toUpperCase()} archive file cannot be previewed inline.
                </p>
                <a
                  href={mediaUrl}
                  download={item.filename}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#2C5B46] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#224837]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download {item.filename}
                </a>
              </div>
            ) : (
              <div className="mx-auto max-w-3xl bg-[#FFFDF9] px-8 py-8 shadow-xs sm:my-6 sm:rounded-xl sm:border sm:border-[#E6DFD2]">
                {docError ? (
                  <div className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{docError}</div>
                ) : docHtml === null ? (
                  <div className="py-12 text-center text-sm text-[#6B736D]">Loading archival document...</div>
                ) : (
                  <div
                    className="archival-doc text-[15px] text-[#282E2A]"
                    dangerouslySetInnerHTML={{ __html: docHtml }}
                  />
                )}
              </div>
            )
          ) : isVideo ? (
            <div className="relative flex max-h-[78vh] max-w-full items-center justify-center">
              <video
                ref={videoRef}
                src={mediaUrl}
                controls
                playsInline
                preload="metadata"
                onPlay={() => setVideoAutoplayBlocked(false)}
                className="max-h-[78vh] max-w-full rounded bg-black shadow-2xl"
              />
              {videoAutoplayBlocked && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      const el = videoRef.current;
                      if (!el) return;
                      el.muted = false;
                      setVideoAutoplayBlocked(false);
                      void el.play().catch(() => {
                        setVideoAutoplayBlocked(true);
                      });
                    }}
                    aria-label="Play video with sound"
                    className="pointer-events-auto flex items-center gap-2 rounded-full border border-white/25 bg-black/75 px-5 py-3 text-sm font-semibold text-white shadow-xl backdrop-blur-xs transition hover:scale-105 hover:bg-black/90"
                  >
                    <Play className="h-5 w-5 fill-current" />
                    Play video
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-full w-full items-center justify-center p-4">
              {onPrev && !markingRow && !taggingPerson && (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onPrev();
                  }}
                  title="Previous image (Left Arrow)"
                  aria-label="Previous image"
                  className="absolute top-1/2 left-3 z-20 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white shadow-lg backdrop-blur-xs transition hover:bg-black/80"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              )}
              {onNext && !markingRow && !taggingPerson && (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onNext();
                  }}
                  title="Next image (Right Arrow)"
                  aria-label="Next image"
                  className="absolute top-1/2 right-3 z-20 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white shadow-lg backdrop-blur-xs transition hover:bg-black/80"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              )}
              <div
                ref={imageWrapRef}
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
                  transition: isDragging || isInteracting || markingRow ? 'none' : 'transform 120ms ease-out',
                }}
                className="relative inline-block leading-none will-change-transform"
              >
                <img
                  ref={imgRef}
                  src={mediaUrl}
                  alt={item.title}
                  draggable={false}
                  style={
                    vpSize
                      ? { maxWidth: `${vpSize.w}px`, maxHeight: `${vpSize.h}px` }
                      : { maxWidth: '100%', maxHeight: '70vh' }
                  }
                  className="block rounded shadow-2xl"
                />

                {/* Saved Row Highlights */}
                {showHighlights &&
                  highlights.map((h, idx) => {
                    const isPrimary = !activePersonId || matchesPerson(h, activePersonId);
                    const hasExactMatch = Boolean(activePersonId && highlights.some((x) => matchesPerson(x, activePersonId)));
                    // When viewing a specific person who has an exact highlight, keep non-matching rows subtle without colliding label pills
                    const showLabel = isPrimary || !hasExactMatch;
                    const left = h.xStartPct ?? 2;
                    const width = Math.max(0.5, (h.xEndPct ?? 98) - left);
                    return (
                      <div
                        key={idx}
                        style={{
                          top: `${h.yStartPct}%`,
                          height: `${Math.max(0.4, h.yEndPct - h.yStartPct)}%`,
                          left: `${left}%`,
                          width: `${width}%`,
                        }}
                        className={`pointer-events-none absolute rounded-xs transition ${
                          isPrimary
                            ? 'border-2 border-amber-400 bg-amber-300/28 shadow-[0_0_0_1px_rgba(245,158,11,0.35)]'
                            : 'border border-emerald-400/50 bg-emerald-300/10'
                        }`}
                      >
                        {showLabel && (
                          <span
                            className={`absolute -top-4 left-0 rounded px-1.5 py-0.5 text-[9px] leading-none font-semibold whitespace-nowrap shadow-xs ${
                              isPrimary
                                ? 'bg-amber-400 text-[#1E2420]'
                                : 'bg-emerald-700/90 text-white'
                            }`}
                          >
                            {h.label}
                            {h.lineStart ? ` (Line ${h.lineStart}${h.lineEnd && h.lineEnd !== h.lineStart ? `-${h.lineEnd}` : ''})` : ''}
                          </span>
                        )}
                      </div>
                    );
                  })}

                {/* Active Drag Preview while Marking a Row */}
                {markDraft && (() => {
                  const box = resolveDraftBox(markDraft, false);
                  return (
                    <div
                      style={{
                        top: `${box.yStartPct}%`,
                        height: `${Math.max(0.4, box.yEndPct - box.yStartPct)}%`,
                        left: `${box.xStartPct}%`,
                        width: `${Math.max(0.5, box.xEndPct - box.xStartPct)}%`,
                      }}
                      className="pointer-events-none absolute rounded-xs border-2 border-dashed border-amber-300 bg-amber-300/35"
                    />
                  );
                })()}

                {/* Saved Photo Person Tags (inverse-scaled so pins & pills stay crisp at any zoom/rotation) */}
                {showTags &&
                  tags.map((tag) => {
                    const isBeingDragged = draggingTag?.tag.id === tag.id;
                    const xPct = isBeingDragged ? draggingTag.xPct : tag.xPct;
                    const yPct = isBeingDragged ? draggingTag.yPct : tag.yPct;
                    const resolvedPerson = tag.personId ? allPeopleById.get(tag.personId) : undefined;
                    const displayLabel = resolvedPerson?.fullName || tag.label;
                    const isHighlighted =
                      hoveredTagId === tag.id ||
                      (Boolean(tag.personId) &&
                        (hoveredPersonId === tag.personId || activePersonId === tag.personId));
                    const placeAbove = yPct > 84;
                    const canNavigate = !taggingPerson && Boolean(tag.personId && onSelectPerson);

                    return (
                      <div
                        key={tag.id}
                        style={{
                          left: `${xPct}%`,
                          top: `${yPct}%`,
                          zIndex: isHighlighted || isBeingDragged ? 30 : 20,
                        }}
                        className="absolute"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          if (taggingPerson && onUpsertTag) {
                            setPendingTag(null);
                            setDraggingTag({ tag, xPct: tag.xPct, yPct: tag.yPct });
                            viewportRef.current?.setPointerCapture(e.pointerId);
                          }
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onMouseEnter={() => {
                          setHoveredTagId(tag.id);
                          if (tag.personId) setHoveredPersonId(tag.personId);
                        }}
                        onMouseLeave={() => {
                          setHoveredTagId(null);
                          setHoveredPersonId(null);
                        }}
                      >
                        <div
                          style={{
                            transform: `scale(${1 / zoom}) rotate(${-rotation}deg)`,
                            transformOrigin: '0 0',
                          }}
                          className="relative"
                        >
                          {/* Pin dot centered on the person */}
                          <div
                            title={
                              taggingPerson
                                ? `Drag to reposition ${displayLabel}`
                                : canNavigate
                                  ? `View ${displayLabel}`
                                  : displayLabel
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              if (canNavigate && tag.personId) {
                                onSelectPerson?.(tag.personId);
                                onClose();
                              }
                            }}
                            className={`h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-md transition ${
                              taggingPerson
                                ? 'cursor-move border-white bg-[#2C5B46] ring-2 ring-[#2C5B46]/50'
                                : isHighlighted
                                  ? 'cursor-pointer border-white bg-amber-400 ring-4 ring-amber-400/40'
                                  : 'cursor-pointer border-white/95 bg-[#2C5B46]/90 hover:scale-110 hover:bg-amber-400'
                            }`}
                          />

                          {/* Crisp name pill anchored below (or above near bottom edge) */}
                          <div
                            className={`group/tag absolute left-0 -translate-x-1/2 flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-tight font-semibold whitespace-nowrap shadow-lg backdrop-blur-xs transition ${
                              placeAbove ? 'bottom-3' : 'top-3'
                            } ${
                              isHighlighted
                                ? 'border-amber-300 bg-[#18211C]/95 text-amber-100'
                                : 'border-white/25 bg-[#151D18]/85 text-white/95 hover:border-white/50 hover:bg-[#151D18]/95'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (canNavigate && tag.personId) {
                                  onSelectPerson?.(tag.personId);
                                  onClose();
                                }
                              }}
                              className={canNavigate ? 'cursor-pointer hover:underline' : 'cursor-default'}
                            >
                              {displayLabel}
                            </button>
                            {onRemoveTag && (
                              <button
                                type="button"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (onRequireContributor) {
                                    onRequireContributor(() => onRemoveTag(item.id, tag.id));
                                  } else {
                                    onRemoveTag(item.id, tag.id);
                                  }
                                }}
                                title={`Remove tag for ${displayLabel}`}
                                aria-label={`Remove tag for ${displayLabel}`}
                                className={`ml-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full text-white/70 transition hover:bg-red-500/80 hover:text-white ${
                                  taggingPerson ? 'opacity-100' : 'opacity-0 group-hover/tag:opacity-100'
                                }`}
                              >
                                <X className="h-2.5 w-2.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}

                {/* Pulsing Draft Pin while Picking a Person to Tag */}
                {pendingTag && (
                  <div
                    style={{
                      left: `${pendingTag.xPct}%`,
                      top: `${pendingTag.yPct}%`,
                      zIndex: 35,
                    }}
                    className="pointer-events-none absolute"
                  >
                    <div
                      style={{
                        transform: `scale(${1 / zoom}) rotate(${-rotation}deg)`,
                        transformOrigin: '0 0',
                      }}
                    >
                      <div className="h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-amber-400 shadow-lg ring-4 ring-amber-300/45" />
                    </div>
                  </div>
                )}
              </div>

              {/* Floating Person Picker Popover for Pending Photo Tag */}
              {pendingTag && onUpsertTag && (() => {
                const vpW = viewportRef.current?.clientWidth || 800;
                const vpH = viewportRef.current?.clientHeight || 540;
                const popW = 280;
                const popH = 290;
                const left = Math.max(
                  12,
                  Math.min(
                    vpW - popW - 12,
                    pendingTag.anchorX > vpW - popW - 24
                      ? pendingTag.anchorX - popW - 14
                      : pendingTag.anchorX + 14,
                  ),
                );
                const top = Math.max(
                  12,
                  Math.min(
                    vpH - popH - 12,
                    pendingTag.anchorY > vpH - popH - 20
                      ? pendingTag.anchorY - popH - 10
                      : pendingTag.anchorY + 14,
                  ),
                );
                const totalOptions = tagCandidates.length + (showCustomNameOption ? 1 : 0);

                return (
                  <div
                    style={{ left: `${left}px`, top: `${top}px`, width: `${popW}px` }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    className="absolute z-40 overflow-hidden rounded-xl border border-[#DDD5C7] bg-[#FFFDF9] text-[#1E2420] shadow-2xl"
                  >
                    <div className="flex items-center gap-2 border-b border-[#EAE2D4] bg-[#FAF6EE] px-2.5 py-2">
                      <Search className="h-3.5 w-3.5 shrink-0 text-[#6B736D]" />
                      <input
                        ref={tagInputRef}
                        type="text"
                        value={tagQuery}
                        onChange={(e) => {
                          setTagQuery(e.target.value);
                          setTagHighlightIdx(0);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            if (totalOptions > 0) {
                              setTagHighlightIdx((i) => (i + 1) % totalOptions);
                            }
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            if (totalOptions > 0) {
                              setTagHighlightIdx((i) => (i - 1 + totalOptions) % totalOptions);
                            }
                          } else if (e.key === 'Enter') {
                            e.preventDefault();
                            if (tagHighlightIdx < tagCandidates.length) {
                              const picked = tagCandidates[tagHighlightIdx];
                              if (picked) commitPendingTag(picked);
                            } else if (showCustomNameOption) {
                              commitPendingTag(null, tagQuery);
                            }
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            setPendingTag(null);
                            setTagQuery('');
                          }
                        }}
                        placeholder="Who is this? Search or type name..."
                        className="w-full bg-transparent text-xs text-[#1E2420] placeholder-[#8A918C] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setPendingTag(null);
                          setTagQuery('');
                        }}
                        title="Cancel tag"
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#6B736D] hover:bg-[#ECE5D8] hover:text-[#1E2420]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="max-h-56 overflow-y-auto p-1">
                      {tagCandidates.map((p, idx) => {
                        const alreadyTagged = taggedPersonIds.has(p.id);
                        const linkedUntagged = linkedPersonIdSet.has(p.id) && !alreadyTagged;
                        const span = formatLifespan(p.birth?.date, p.death?.date, p.death?.deceased);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onMouseEnter={() => setTagHighlightIdx(idx)}
                            onClick={() => commitPendingTag(p)}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition ${
                              tagHighlightIdx === idx
                                ? 'bg-[#2C5B46]/12 text-[#1E2420]'
                                : 'text-[#282E2A] hover:bg-[#F5F0E6]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold">
                                {p.fullName}
                                {p.nickname && (
                                  <span className="ml-1 font-normal text-[#6B736D]">
                                    "{p.nickname}"
                                  </span>
                                )}
                              </div>
                              {span && (
                                <div className="truncate text-[10px] text-[#7D847E]">{span}</div>
                              )}
                            </div>
                            {alreadyTagged ? (
                              <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                                Move pin
                              </span>
                            ) : linkedUntagged ? (
                              <span className="shrink-0 rounded bg-[#2C5B46]/12 px-1.5 py-0.5 text-[10px] font-medium text-[#2C5B46]">
                                Linked
                              </span>
                            ) : null}
                          </button>
                        );
                      })}

                      {showCustomNameOption && (
                        <button
                          type="button"
                          onMouseEnter={() => setTagHighlightIdx(tagCandidates.length)}
                          onClick={() => commitPendingTag(null, tagQuery)}
                          className={`mt-0.5 flex w-full items-center gap-1.5 rounded-lg border-t border-[#EFE9DC] px-2.5 py-1.5 text-left text-xs font-medium text-[#2C5B46] transition ${
                            tagHighlightIdx === tagCandidates.length
                              ? 'bg-[#2C5B46]/12'
                              : 'hover:bg-[#F5F0E6]'
                          }`}
                        >
                          <UserPlus className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">Tag as "{tagQuery.trim()}"</span>
                        </button>
                      )}

                      {totalOptions === 0 && (
                        <div className="px-2.5 py-3 text-center text-[11px] text-[#7D847E]">
                          Type a name to search or add a custom tag
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Subtle Pan/Zoom Hint Pill */}
              <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-[11px] text-white/85 backdrop-blur-xs">
                {markingRow
                  ? 'Drag vertically for a full row or diagonally for an exact box (Esc to cancel)'
                  : taggingPerson
                    ? 'Click on a person in the photo to tag them · Drag pins to reposition (Esc to finish)'
                    : zoom > 1
                      ? 'Drag to pan · Scroll to zoom · Double-click to reset'
                      : 'Scroll or double-click to zoom in and pan'}
              </div>
            </div>
          )}
        </div>

        {/* Footer Notes, Highlights List, Tags & Linked People */}
        {(item.note || item.uploadedBy || linkedPeople.length > 0 || highlights.length > 0 || tags.length > 0) && (
          <div className="border-t border-[#E7E0D3] bg-[#FAF6EE] px-5 py-2.5 text-xs">
            {item.note && (
              <div className="mb-1.5">
                <NoteContent text={item.note} />
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {(linkedPeople.length > 0 || tags.some((t) => !t.personId)) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-[#6B736D]">People:</span>
                  {linkedPeople.map((p) => {
                    const personHighlight = highlights.find((h) => matchesPerson(h, p.id));
                    const personTag = tags.find((t) => t.personId === p.id);
                    const isHovered = hoveredPersonId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onMouseEnter={() => setHoveredPersonId(p.id)}
                        onMouseLeave={() => setHoveredPersonId(null)}
                        onClick={() => {
                          if (personHighlight && isImage) {
                            focusHighlight(personHighlight);
                          } else {
                            onSelectPerson?.(p.id);
                            onClose();
                          }
                        }}
                        title={
                          personHighlight
                            ? `Jump to ${p.fullName}'s highlighted row`
                            : personTag
                              ? `Tagged in photo · Click to inspect ${p.fullName}`
                              : `Inspect ${p.fullName}`
                        }
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                          p.id === activePersonId || isHovered
                            ? 'border-amber-400 bg-amber-100 text-amber-950'
                            : 'border-[#D9D0C1] bg-[#FFFDF9] text-[#1E2420] hover:border-[#2C5B46] hover:text-[#2C5B46]'
                        }`}
                      >
                        {personTag ? (
                          <Tag className="h-3 w-3 text-[#2C5B46]" />
                        ) : (
                          <User className="h-3 w-3 text-[#6B736D]" />
                        )}
                        {p.fullName}
                      </button>
                    );
                  })}
                  {tags
                    .filter((t) => !t.personId)
                    .map((t) => (
                      <span
                        key={t.id}
                        onMouseEnter={() => setHoveredTagId(t.id)}
                        onMouseLeave={() => setHoveredTagId(null)}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                          hoveredTagId === t.id
                            ? 'border-amber-400 bg-amber-100 text-amber-950'
                            : 'border-[#D9D0C1] bg-[#FFFDF9] text-[#4A534D]'
                        }`}
                      >
                        <Tag className="h-3 w-3 text-[#6B736D]" />
                        {t.label}
                      </span>
                    ))}
                </div>
              )}

              {item.uploadedBy && (
                <div className="inline-flex items-center gap-1 text-[11px] text-[#6B736D]">
                  <User className="h-3 w-3 shrink-0" />
                  <span>
                    Uploaded by <span className="font-medium text-[#37403A]">{item.uploadedBy}</span>
                  </span>
                </div>
              )}

              {isImage && highlights.length > 0 && onUpdateHighlights && (
                <div className="flex items-center gap-1.5">
                  {highlights.map((h, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        const remove = () =>
                          onUpdateHighlights(item.id, highlights.filter((_, idx) => idx !== i));
                        if (onRequireContributor) {
                          onRequireContributor(() => remove());
                        } else {
                          remove();
                        }
                      }}
                      title={`Remove highlight for ${h.label}`}
                      className="inline-flex items-center gap-1 rounded border border-[#DDD5C7] bg-white px-1.5 py-0.5 text-[10px] text-[#7D847E] hover:border-red-300 hover:text-red-600"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                      {h.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
