import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Calendar, Check, ExternalLink, FileText, Film, Globe, Link2, List, MapPin } from 'lucide-react';
import type { FamilyTreeData, MediaItem, Person } from '../types/familyTree.ts';
import { formatLifespan, formatShortPlace, isVideoMedia } from '../lib/dates.ts';
import {
  applySectionNumberToTokens,
  buildHeadingAnchorMap,
  collectSectionPersonIdsByHeadingIdx,
  extractCoverIntro,
  formatNumberedSectionLabel,
  getNoteBody,
  organizeLeadIntroIntoSections,
  parseNoteBlocks,
  sanitizeBlocksForPrint,
  type InlineToken,
} from '../lib/noteFormat.ts';
import {
  buildGrandparentalLineIndex,
  describeRelationship,
  getGrandparentalLinesForPerson,
  type GrandparentalLine,
  type GrandparentalLineIndex,
  type GrandparentSlot,
} from '../lib/relationships.ts';
import { getPrimaryPortrait } from '../lib/treeOps.ts';
import {
  fetchWikipediaSummary,
  getCachedWikiSummary,
  getLocalWikiFallback,
  parseWikipediaSlug,
  type WikiSummaryData,
} from '../lib/wikiLinks.ts';
import { GrandparentLineChips } from './GrandparentLineChip.tsx';
import { PersonAvatar } from './PersonAvatar.tsx';
import { HistoryInsetMap } from './HistoryInsetMap.tsx';
import {
  getHistoryInsetMaps,
  matchHistoryInsetMapId,
  matchInsetMapLegendLines,
} from '../lib/historyInsetMaps.ts';
import { HistoryDocumentPlate } from './HistoryDocumentPlate.tsx';
import {
  PaginatedLetterView,
  type LetterPaginationConfig,
  type PrintFlowUnit,
  type TocEntry,
} from './PaginatedLetterView.tsx';
import {
  extractReferencedEntityIds,
  getHistoryDocumentPlates,
  matchHistoryDocumentPlateIds,
  type HistoryDocumentPlateSpec,
} from '../lib/historyDocuments.ts';
import type { HistoryStoriesAppendix } from '../lib/historyStories.ts';
import {
  buildStoriesAppendixPrintFlowUnits,
  getStoriesAppendixTocEntries,
  HistoryStoriesAppendixView,
  type LoadedStoriesState,
} from './HistoryStoriesAppendix.tsx';

interface NoteContentProps {
  text: string;
  className?: string;
  treeData?: FamilyTreeData;
  showToc?: boolean;
  showInsetMaps?: boolean;
  showLineChips?: boolean;
  showDocuments?: boolean;
  lineRootPersonId?: string;
  printable?: boolean;
  letterPagination?: LetterPaginationConfig;
  numberSections?: boolean;
  bottomSlot?: React.ReactNode | ((sectionNumber?: number) => React.ReactNode);
  bottomLabel?: string;
  storiesAppendix?: HistoryStoriesAppendix;
  loadedStories?: LoadedStoriesState;
  onSelectPerson?: (personId: string) => void;
  onOpenMediaById?: (mediaId: string) => void;
  onNavigateAnchor?: (anchorId: string) => void;
  onCopyAnchorLink?: (anchorId: string) => void;
  peopleById?: Record<string, Person>;
  mediaById?: Record<string, MediaItem>;
}

interface AnchorRect {
  left: number;
  top: number;
  bottom: number;
  width: number;
}

type HoverCardState =
  | { kind: 'person'; personId: string; rect: AnchorRect }
  | { kind: 'wiki'; slug: string; fallbackLabel: string; rect: AnchorRect };

function extractPlainSummary(person: Person): string {
  const firstNote = person.notes.find((n) => getNoteBody(n).trim().length > 0);
  if (!firstNote) return '';
  let text = getNoteBody(firstNote)
    .replace(/^\s*\*\*Summary\.\*\*\s*/i, '')
    .replace(/\*\*\[([^\]]+)\]\([^)]+\)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > 240) {
    const cut = text.slice(0, 240);
    const lastPeriod = cut.lastIndexOf('. ');
    text = lastPeriod > 90 ? cut.slice(0, lastPeriod + 1) : `${cut.replace(/\s+\S*$/, '')}...`;
  }
  return text;
}

function computePopoverPosition(rect: AnchorRect, cardWidth: number): React.CSSProperties {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const idealLeft = rect.left + rect.width / 2 - cardWidth / 2;
  const left = Math.max(12, Math.min(vw - cardWidth - 12, idealLeft));
  const preferAbove = rect.top > 250 || vh - rect.bottom < 220;
  const top = preferAbove ? undefined : Math.min(vh - 20, rect.bottom + 8);
  const bottom = preferAbove ? Math.max(20, vh - rect.top + 8) : undefined;
  return { position: 'fixed', left, top, bottom, width: cardWidth };
}

const PersonHoverCard: React.FC<{
  personId: string;
  rect: AnchorRect;
  treeData?: FamilyTreeData;
  peopleById?: Record<string, Person>;
}> = ({ personId, rect, treeData, peopleById }) => {
  const person = treeData?.people[personId] || peopleById?.[personId];
  if (!person || typeof document === 'undefined') return null;

  const lifespan = formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased);
  const relationship =
    treeData && treeData.meta.rootPersonId
      ? describeRelationship(treeData, treeData.meta.rootPersonId, person.id)
      : null;
  const grandparentalLines =
    treeData && treeData.meta.rootPersonId
      ? getGrandparentalLinesForPerson(treeData, treeData.meta.rootPersonId, person.id)
      : [];
  const portrait = treeData ? getPrimaryPortrait(treeData, person.id) : undefined;
  const summary = extractPlainSummary(person);

  const birthLine = [person.birth?.date, formatShortPlace(person.birth?.place)].filter(Boolean).join(' · ');
  const deathLine = person.death?.deceased
    ? [person.death.date, formatShortPlace(person.death.place)].filter(Boolean).join(' · ')
    : '';
  const militaryEvent = person.events.find((e) => /military/i.test(e.type));

  return createPortal(
    <div
      role="tooltip"
      style={computePopoverPosition(rect, 316)}
      className="pointer-events-none z-[80] overflow-hidden rounded-xl border border-[#DDD5C7] bg-[#FFFDF9] p-3.5 text-left shadow-xl"
    >
      <div className="flex items-start gap-2.5">
        {portrait ? (
          <div className="h-11 w-11 shrink-0 overflow-hidden rounded-full border border-[#D4CBB9] bg-[#FAF6EE]">
            <PersonAvatar
              photo={portrait.photo}
              crop={portrait.crop}
              alt={person.fullName}
              className="h-full w-full"
            />
          </div>
        ) : (
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-display text-base font-bold ${
              person.sex === 'M'
                ? 'bg-[#E8F0F4] text-[#35566B]'
                : person.sex === 'F'
                  ? 'bg-[#F6E9E7] text-[#8E4740]'
                  : 'bg-[#ECEAE4] text-[#5D5850]'
            }`}
          >
            {(person.givenName[0] || '') + (person.surname[0] || '') || '?'}
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-base font-bold leading-tight text-[#1E2420]">
            {person.fullName}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#646D67]">
            {lifespan && <span className="font-medium text-[#37403A]">{lifespan}</span>}
            {relationship && (
              <span className="rounded-full bg-[#2C5B46]/12 px-1.5 py-0.2 text-[10px] font-medium text-[#2C5B46]">
                {relationship}
              </span>
            )}
            <GrandparentLineChips lines={grandparentalLines} compact />
          </div>
        </div>
      </div>

      {(birthLine || deathLine || militaryEvent) && (
        <div className="mt-2.5 space-y-1 border-t border-[#ECE5D8] pt-2 text-[11px] text-[#59625C]">
          {birthLine && (
            <div className="flex items-start gap-1.5">
              <Calendar className="mt-0.5 h-3 w-3 shrink-0 text-[#2C5B46]" />
              <span className="line-clamp-1">
                <span className="font-semibold text-[#3C453F]">Born:</span> {birthLine}
              </span>
            </div>
          )}
          {deathLine && (
            <div className="flex items-start gap-1.5">
              <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-[#9B4D38]" />
              <span className="line-clamp-1">
                <span className="font-semibold text-[#3C453F]">Died:</span> {deathLine}
              </span>
            </div>
          )}
          {militaryEvent && (
            <div className="line-clamp-1 text-[10.5px] font-medium text-[#2C5B46]">
              Military: {militaryEvent.description || militaryEvent.place || militaryEvent.date}
            </div>
          )}
        </div>
      )}

      {summary && (
        <p className="mt-2 line-clamp-4 border-t border-[#ECE5D8] pt-2 text-[11px] leading-relaxed text-[#4E5751]">
          {summary}
        </p>
      )}
    </div>,
    document.body,
  );
};

const WikiHoverCard: React.FC<{
  slug: string;
  fallbackLabel: string;
  rect: AnchorRect;
}> = ({ slug, fallbackLabel, rect }) => {
  const local = getLocalWikiFallback(slug);
  const [live, setLive] = useState<WikiSummaryData | null>(() => getCachedWikiSummary(slug) || null);

  useEffect(() => {
    let active = true;
    const cached = getCachedWikiSummary(slug);
    if (cached) {
      setLive(cached);
      return;
    }
    setLive(null);
    void fetchWikipediaSummary(slug).then((res) => {
      if (active && res) setLive(res);
    });
    return () => {
      active = false;
    };
  }, [slug]);

  if (typeof document === 'undefined') return null;

  const title = live?.title || local?.title || fallbackLabel;
  const kind = live?.kind || local?.kind;
  const subtitle = local?.subtitle || live?.description;
  const summary = live?.extract || local?.summary || 'Loading Wikipedia summary...';
  const thumbnailUrl = live?.thumbnailUrl;

  const badgeLabel =
    kind === 'location'
      ? 'Location'
      : kind === 'event'
        ? 'Historical event'
        : kind === 'figure'
          ? 'Historical figure'
          : 'Wikipedia';

  return createPortal(
    <div
      role="tooltip"
      style={computePopoverPosition(rect, 326)}
      className="pointer-events-none z-[80] overflow-hidden rounded-xl border border-[#C9D7E2] bg-[#FFFDF9] p-3.5 text-left shadow-xl dark:border-[#344957]"
    >
      <div className="flex items-start gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-[#C4D7E4] bg-[#E8F0F5] px-1.5 py-0.2 text-[10px] font-medium text-[#2C5269] dark:border-[#345368] dark:bg-[#1D303D] dark:text-[#92C6E4]">
              {kind === 'location' ? (
                <MapPin className="h-2.5 w-2.5" />
              ) : (
                <BookOpen className="h-2.5 w-2.5" />
              )}
              {badgeLabel}
            </span>
            <span className="inline-flex items-center gap-0.5 text-[10px] text-[#7D847E]">
              <Globe className="h-2.5 w-2.5" />
              Wikipedia
            </span>
          </div>
          <div className="mt-1 font-display text-base font-bold leading-tight text-[#1E2420]">
            {title}
          </div>
          {subtitle && (
            <div className="mt-0.5 line-clamp-1 text-[11px] font-medium text-[#5C655F]">
              {subtitle}
            </div>
          )}
        </div>

        {thumbnailUrl && (
          <img
            src={thumbnailUrl}
            alt={title}
            className="h-14 w-14 shrink-0 rounded-lg border border-[#DDD5C7] object-cover"
          />
        )}
      </div>

      <p className="mt-2 line-clamp-4 border-t border-[#ECE5D8] pt-2 text-[11px] leading-relaxed text-[#4E5751]">
        {summary}
      </p>
    </div>,
    document.body,
  );
};

function renderTokens(
  tokens: InlineToken[],
  opts: {
    onSelectPerson?: (personId: string) => void;
    onOpenMediaById?: (mediaId: string) => void;
    peopleById?: Record<string, Person>;
    mediaById?: Record<string, MediaItem>;
    onHoverPerson: (personId: string, el: HTMLElement) => void;
    onHoverWiki: (slug: string, label: string, el: HTMLElement) => void;
    onLeaveHover: () => void;
    printable?: boolean;
    printBoldMode?: 'all' | 'lead-in' | 'none';
  },
): React.ReactNode {
  return tokens.map((tok, idx) => {
    const allowPrintBold =
      !opts.printable ||
      opts.printBoldMode === undefined ||
      opts.printBoldMode === 'all' ||
      (opts.printBoldMode === 'lead-in' && idx === 0);

    switch (tok.kind) {
      case 'link': {
        if (opts.printable) {
          return allowPrintBold && tok.bold ? (
            <strong key={idx} className="font-semibold text-[#1A1F1C]">
              {tok.label}
            </strong>
          ) : (
            <span key={idx} className="text-[#1A1F1C]">
              {tok.label}
            </span>
          );
        }
        if (tok.url.startsWith('person:')) {
          const targetId = tok.url.slice('person:'.length);
          const targetPerson = opts.peopleById?.[targetId];
          if (opts.onSelectPerson) {
            return (
              <button
                key={idx}
                type="button"
                onMouseEnter={(e) => {
                  if (targetPerson) opts.onHoverPerson(targetId, e.currentTarget);
                }}
                onMouseLeave={opts.onLeaveHover}
                onFocus={(e) => {
                  if (targetPerson) opts.onHoverPerson(targetId, e.currentTarget);
                }}
                onBlur={opts.onLeaveHover}
                onClick={(e) => {
                  e.stopPropagation();
                  opts.onLeaveHover();
                  opts.onSelectPerson?.(targetId);
                }}
                className={`inline cursor-pointer text-left text-[#2C5B46] underline decoration-[#2C5B46]/40 underline-offset-2 transition hover:text-[#1D4030] hover:decoration-[#2C5B46] ${
                  tok.bold ? 'font-semibold' : 'font-medium'
                }`}
              >
                {tok.label}
              </button>
            );
          }
          return tok.bold ? (
            <strong key={idx} className="font-semibold text-[#1E2420]">
              {tok.label}
            </strong>
          ) : (
            <span key={idx} className="font-medium text-[#2C5B46]">
              {tok.label}
            </span>
          );
        }

        if (tok.url.startsWith('media:')) {
          const mediaId = tok.url.slice('media:'.length);
          const targetMedia = opts.mediaById?.[mediaId];
          const isVideo = Boolean(targetMedia && isVideoMedia(targetMedia));
          const title = targetMedia
            ? `${isVideo ? 'Play video' : 'View archive record'}: ${targetMedia.title || targetMedia.filename}`
            : `View record: ${tok.label}`;
          if (opts.onOpenMediaById) {
            return (
              <button
                key={idx}
                type="button"
                title={title}
                onClick={(e) => {
                  e.stopPropagation();
                  opts.onOpenMediaById?.(mediaId);
                }}
                className={`inline-flex cursor-pointer items-baseline gap-1 text-left ${
                  isVideo
                    ? 'text-[#2C5B46] underline decoration-[#2C5B46]/45 underline-offset-2 transition hover:text-[#1F4232] hover:decoration-[#2C5B46]'
                    : 'text-[#8B532B] underline decoration-[#8B532B]/40 underline-offset-2 transition hover:text-[#6B3D1B] hover:decoration-[#8B532B]'
                } ${tok.bold ? 'font-semibold' : 'font-medium'}`}
              >
                {isVideo ? (
                  <Film className="inline h-3 w-3 shrink-0 translate-y-[1.5px]" />
                ) : (
                  <FileText className="inline h-3 w-3 shrink-0 translate-y-[1.5px]" />
                )}
                <span>{tok.label}</span>
              </button>
            );
          }
          return (
            <span key={idx} className="font-medium text-[#8B532B]">
              {tok.label}
            </span>
          );
        }

        const wikiSlug = parseWikipediaSlug(tok.url);
        if (wikiSlug) {
          return (
            <a
              key={idx}
              href={tok.url}
              target="_blank"
              rel="noreferrer"
              onMouseEnter={(e) => opts.onHoverWiki(wikiSlug, tok.label, e.currentTarget)}
              onMouseLeave={opts.onLeaveHover}
              onFocus={(e) => opts.onHoverWiki(wikiSlug, tok.label, e.currentTarget)}
              onBlur={opts.onLeaveHover}
              onClick={(e) => {
                e.stopPropagation();
                opts.onLeaveHover();
              }}
              className={`inline-flex items-baseline gap-0.5 text-[#2C5269] underline decoration-[#2C5269]/40 decoration-dotted underline-offset-2 transition hover:text-[#1D3B4D] hover:decoration-solid dark:text-[#86BCE0] dark:decoration-[#86BCE0]/45 dark:hover:text-[#A9D3EE] ${
                tok.bold ? 'font-semibold' : 'font-medium'
              }`}
            >
              <span>{tok.label}</span>
              <ExternalLink className="inline h-2.5 w-2.5 shrink-0 translate-y-[1px] opacity-65" />
            </a>
          );
        }

        return (
          <a
            key={idx}
            href={tok.url}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={`inline-flex items-baseline gap-0.5 break-all text-[#2C5B46] underline decoration-[#2C5B46]/45 underline-offset-2 hover:decoration-[#2C5B46] ${
              tok.bold ? 'font-semibold' : 'font-medium'
            }`}
          >
            <span>{tok.label}</span>
            <ExternalLink className="inline h-2.5 w-2.5 shrink-0 translate-y-[1px]" />
          </a>
        );
      }
      case 'bold':
        if (opts.printable && !allowPrintBold) {
          return (
            <React.Fragment key={idx}>
              {tok.tokens
                ? renderTokens(tok.tokens, { ...opts, printBoldMode: 'none' })
                : tok.text}
            </React.Fragment>
          );
        }
        return (
          <strong key={idx} className="font-semibold text-[#1E2420]">
            {tok.tokens
              ? renderTokens(tok.tokens, opts.printable ? { ...opts, printBoldMode: 'all' } : opts)
              : tok.text}
          </strong>
        );
      case 'italic':
        return (
          <em key={idx} className="italic">
            {tok.tokens
              ? renderTokens(
                  tok.tokens,
                  opts.printable && !allowPrintBold ? { ...opts, printBoldMode: 'none' } : opts,
                )
              : tok.text}
          </em>
        );
      case 'code':
        return (
          <code
            key={idx}
            className="rounded bg-[#EFE9DC] px-1 py-0.5 font-mono-code text-[11px] text-[#2E3631]"
          >
            {tok.text}
          </code>
        );
      default:
        return <React.Fragment key={idx}>{tok.text}</React.Fragment>;
    }
  });
}

function tokensToPlainText(tokens: InlineToken[]): string {
  return tokens
    .map((t) => {
      if (t.kind === 'link') return t.label;
      if ((t.kind === 'bold' || t.kind === 'italic') && t.tokens) return tokensToPlainText(t.tokens);
      return t.text;
    })
    .join('');
}

function collectLinesForPersonIds(
  personIds: string[],
  lineIndex: GrandparentalLineIndex | null,
): GrandparentalLine[] {
  if (!lineIndex || lineIndex.lines.length === 0 || personIds.length === 0) {
    return [];
  }
  const uniqueIds = new Set(personIds);
  const foundSlots = new Set<GrandparentSlot>();
  for (const pid of uniqueIds) {
    const pLines = lineIndex.personLines.get(pid);
    if (!pLines || pLines.length === 0) continue;
    for (const l of pLines) foundSlots.add(l.slot);
  }
  return lineIndex.lines.filter((l) => foundSlots.has(l.slot));
}

export const NoteContent: React.FC<NoteContentProps> = ({
  text,
  className = '',
  treeData,
  showToc = false,
  showInsetMaps = false,
  showLineChips = false,
  showDocuments = false,
  lineRootPersonId,
  printable = false,
  letterPagination,
  numberSections = false,
  bottomSlot,
  bottomLabel,
  storiesAppendix,
  loadedStories,
  onSelectPerson,
  onOpenMediaById,
  onNavigateAnchor,
  onCopyAnchorLink,
  peopleById,
  mediaById,
}) => {
  const [hoverState, setHoverState] = useState<HoverCardState | null>(null);
  const [copiedAnchorId, setCopiedAnchorId] = useState<string | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const headingRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const bottomSlotRef = useRef<HTMLDivElement | null>(null);
  const appendixAnchorRefs = useRef<Record<string, HTMLElement | null>>({});

  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  const toRect = (el: HTMLElement): AnchorRect => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, bottom: r.bottom, width: r.width };
  };

  const handleHoverPerson = (personId: string, el: HTMLElement) => {
    clearHoverTimer();
    const rect = toRect(el);
    hoverTimerRef.current = window.setTimeout(() => {
      setHoverState({ kind: 'person', personId, rect });
    }, 110);
  };

  const handleHoverWiki = (slug: string, fallbackLabel: string, el: HTMLElement) => {
    clearHoverTimer();
    const rect = toRect(el);
    hoverTimerRef.current = window.setTimeout(() => {
      setHoverState({ kind: 'wiki', slug, fallbackLabel, rect });
    }, 110);
  };

  const handleLeaveHover = () => {
    clearHoverTimer();
    setHoverState(null);
  };

  useEffect(() => {
    if (!hoverState) return;
    const dismiss = () => setHoverState(null);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [hoverState]);

  useEffect(() => () => clearHoverTimer(), []);

  const resolvedPeople = treeData?.people || peopleById;
  const resolvedMedia = treeData?.media || mediaById;

  const isPaginatedLetter = printable && Boolean(letterPagination);

  const { blocks, coverIntro } = useMemo(() => {
    const parsed = parseNoteBlocks(text);
    const cleaned = printable ? sanitizeBlocksForPrint(parsed, resolvedMedia) : parsed;
    if (isPaginatedLetter) {
      const extracted = extractCoverIntro(cleaned);
      const organized = numberSections
        ? organizeLeadIntroIntoSections(extracted.remainingBlocks)
        : extracted.remainingBlocks;
      return {
        blocks: organized,
        coverIntro: {
          titleBlock: extracted.titleBlock,
          introParagraph: extracted.introParagraph,
        },
      };
    }
    return {
      blocks: numberSections ? organizeLeadIntroIntoSections(cleaned) : cleaned,
      coverIntro: null,
    };
  }, [text, printable, isPaginatedLetter, resolvedMedia, numberSections]);
  const sectionNumberByBlockIdx = useMemo(() => {
    const map = new Map<number, number>();
    if (!numberSections) return map;
    let nextNum = 1;
    blocks.forEach((block, idx) => {
      if (block.kind === 'heading' && block.level === 2) {
        map.set(idx, nextNum++);
      }
    });
    return map;
  }, [blocks, numberSections]);

  const bottomSectionNumber =
    numberSections && bottomSlot && bottomLabel ? sectionNumberByBlockIdx.size + 1 : undefined;

  const resolvedBottomSlot = useMemo(
    () => (typeof bottomSlot === 'function' ? bottomSlot(bottomSectionNumber) : bottomSlot),
    [bottomSlot, bottomSectionNumber],
  );

  const resolvedBottomLabel =
    bottomLabel && bottomSectionNumber !== undefined
      ? formatNumberedSectionLabel(bottomLabel, bottomSectionNumber)
      : bottomLabel;

  const headingAnchorByBlockIdx = useMemo(
    () => (showToc ? buildHeadingAnchorMap(blocks) : new Map<number, string>()),
    [blocks, showToc],
  );

  const tocItems = useMemo(() => {
    if (!showToc) return [];
    return blocks
      .map((block, idx) => {
        if (block.kind !== 'heading' || block.level !== 2) return null;
        const rawLabel = tokensToPlainText(block.tokens);
        const num = sectionNumberByBlockIdx.get(idx);
        return {
          blockIdx: idx,
          anchorId: headingAnchorByBlockIdx.get(idx),
          label: num !== undefined ? formatNumberedSectionLabel(rawLabel, num) : rawLabel,
        };
      })
      .filter((x): x is { blockIdx: number; anchorId: string | undefined; label: string } => x !== null);
  }, [blocks, showToc, sectionNumberByBlockIdx, headingAnchorByBlockIdx]);

  const appendixTocEntries = useMemo(
    () => (storiesAppendix ? getStoriesAppendixTocEntries(storiesAppendix) : []),
    [storiesAppendix],
  );

  const hasVisibleToc =
    showToc &&
    tocItems.length +
      (resolvedBottomSlot && resolvedBottomLabel ? 1 : 0) +
      (appendixTocEntries.length > 0 ? 1 : 0) >=
      2;

  const lineIndex = useMemo<GrandparentalLineIndex | null>(() => {
    if (!treeData || (!showLineChips && !showDocuments)) return null;
    if (lineRootPersonId) {
      const preferred = buildGrandparentalLineIndex(treeData, lineRootPersonId);
      if (preferred.lines.length > 0) return preferred;
    }
    if (treeData.meta.rootPersonId) {
      const fallback = buildGrandparentalLineIndex(treeData, treeData.meta.rootPersonId);
      if (fallback.lines.length > 0) return fallback;
    }
    return null;
  }, [treeData, showLineChips, showDocuments, lineRootPersonId]);

  const matchedInsetMapByBlockIdx = useMemo(() => {
    const insetMaps = getHistoryInsetMaps();
    const map = new Map<number, string>();
    const used = new Set<string>();
    blocks.forEach((block, idx) => {
      if (block.kind !== 'heading' || block.level === 1) return;
      const mapId = matchHistoryInsetMapId(tokensToPlainText(block.tokens));
      if (mapId && !used.has(mapId) && insetMaps[mapId]) {
        used.add(mapId);
        map.set(idx, mapId);
      }
    });
    return map;
  }, [blocks]);

  const insetMapByBlockIdx = useMemo(
    () => (showInsetMaps ? matchedInsetMapByBlockIdx : new Map<number, string>()),
    [showInsetMaps, matchedInsetMapByBlockIdx],
  );

  const sectionLinesByHeadingIdx = useMemo(() => {
    const headingMap = new Map<number, GrandparentalLine[]>();
    if (!showLineChips || !lineIndex || lineIndex.lines.length === 0) {
      return headingMap;
    }
    const idsByHeadingIdx = collectSectionPersonIdsByHeadingIdx(blocks);
    const insetMaps = getHistoryInsetMaps();

    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.kind !== 'heading' || b.level === 1) continue;

      const foundSlots = new Set<GrandparentSlot>();
      for (const l of collectLinesForPersonIds(idsByHeadingIdx.get(i) || [], lineIndex)) {
        foundSlots.add(l.slot);
      }

      for (let j = i; j < blocks.length; j++) {
        const cur = blocks[j];
        if (j > i && cur.kind === 'heading' && cur.level <= b.level) break;
        if (cur.kind !== 'heading') continue;
        const mapId = matchedInsetMapByBlockIdx.get(j);
        const spec = mapId ? insetMaps[mapId] : undefined;
        if (!spec?.legendLines) continue;
        for (const l of matchInsetMapLegendLines(spec.legendLines, lineIndex.lines)) {
          foundSlots.add(l.slot);
        }
      }

      if (foundSlots.size > 0) {
        headingMap.set(
          i,
          lineIndex.lines.filter((l) => foundSlots.has(l.slot)),
        );
      }
    }
    return headingMap;
  }, [blocks, showLineChips, lineIndex, matchedInsetMapByBlockIdx]);

  const documentPlatesAfterBlockIdx = useMemo(() => {
    const platesMap = new Map<number, HistoryDocumentPlateSpec[]>();
    if (!showDocuments || !treeData) return platesMap;

    const documentPlates = getHistoryDocumentPlates();
    const referencedIds = extractReferencedEntityIds(text);
    const placed = new Set<string>();

    const placeForLevel = (targetLevel: 2 | 3) => {
      blocks.forEach((block, idx) => {
        if (block.kind !== 'heading' || block.level !== targetLevel) return;
        const candidateIds = matchHistoryDocumentPlateIds(tokensToPlainText(block.tokens));
        const eligible: HistoryDocumentPlateSpec[] = [];
        for (const plateId of candidateIds) {
          if (placed.has(plateId)) continue;
          const spec = documentPlates[plateId];
          if (!spec) continue;
          if (!spec.requiredAnyIds.some((id) => referencedIds.has(id))) continue;
          placed.add(plateId);
          eligible.push(spec);
        }
        if (eligible.length === 0) return;

        // Place right after the last content block of this heading's section (stopping before hr dividers)
        let endIdx = idx;
        for (let j = idx + 1; j < blocks.length; j++) {
          const next = blocks[j];
          if (next.kind === 'hr') break;
          if (next.kind === 'heading' && next.level <= targetLevel) break;
          if (next.kind === 'heading' && targetLevel === 2) break;
          endIdx = j;
        }
        const existing = platesMap.get(endIdx) || [];
        platesMap.set(endIdx, [...existing, ...eligible]);
      });
    };

    // Match specific ### subsections first, then ## sections for any remaining plates
    placeForLevel(3);
    placeForLevel(2);

    return platesMap;
  }, [blocks, showDocuments, treeData, text]);

  const letterFlowUnits = useMemo<PrintFlowUnit[]>(() => {
    if (
      !isPaginatedLetter ||
      !letterPagination ||
      (blocks.length === 0 && !coverIntro?.titleBlock && !coverIntro?.introParagraph)
    ) {
      return [];
    }

    const printTokenOpts = {
      peopleById: resolvedPeople,
      mediaById: resolvedMedia,
      onHoverPerson: () => {},
      onHoverWiki: () => {},
      onLeaveHover: () => {},
      printable: true,
      printBoldMode: 'all' as const,
    };
    const printProseOpts = { ...printTokenOpts, printBoldMode: 'none' as const };
    const printListOpts = { ...printTokenOpts, printBoldMode: 'lead-in' as const };

    const units: PrintFlowUnit[] = [];
    const insetMaps = showInsetMaps ? getHistoryInsetMaps() : {};

    const coverTitleNode = coverIntro?.titleBlock
      ? renderTokens(coverIntro.titleBlock.tokens, printTokenOpts)
      : letterPagination.coverTitle || letterPagination.footerLabel;
    const coverIntroNode = coverIntro?.introParagraph ? (
      <p className="break-words">
        {coverIntro.introParagraph.lines.map((line, j) => (
          <React.Fragment key={j}>
            {j > 0 && <br />}
            {renderTokens(line, printProseOpts)}
          </React.Fragment>
        ))}
      </p>
    ) : undefined;

    if (coverTitleNode || coverIntroNode) {
      units.push({
        kind: 'cover',
        id: 'cover-page',
        title: coverTitleNode,
        intro: coverIntroNode,
      });
    }

    if (hasVisibleToc) {
      const entries: TocEntry[] = tocItems.map((item) => ({
        key: `block-${item.blockIdx}`,
        label: item.label,
      }));
      if (resolvedBottomSlot && resolvedBottomLabel) {
        entries.push({ key: 'bottom', label: resolvedBottomLabel });
      }
      const appendixStartIdx = entries.length;
      for (const aEntry of appendixTocEntries) {
        entries.push(aEntry);
      }
      if (entries.length > 0) {
        units.push({
          kind: 'toc-heading',
          id: 'table-of-contents-heading',
          title: 'Contents',
        });
        entries.forEach((entry, eIdx) => {
          units.push({
            kind: 'toc-entry',
            id: `toc-entry-${entry.key}`,
            entry,
            sectionGroupBreak: eIdx === appendixStartIdx && appendixStartIdx > 0,
            pageBreakAfter: eIdx === entries.length - 1,
          });
        });
      }
    }

    const pushPlatesAfter = (blockIdx: number) => {
      const plates = documentPlatesAfterBlockIdx.get(blockIdx);
      if (!plates || plates.length === 0) return;
      for (const spec of plates) {
        const lines = collectLinesForPersonIds(spec.subjectPersonIds, lineIndex);
        units.push({
          kind: 'node',
          id: `plate-${blockIdx}-${spec.id}`,
          gapBefore: 10,
          node: (
            <HistoryDocumentPlate
              spec={spec}
              lines={lines}
              totalLineCount={lineIndex?.lines.length}
              printable
            />
          ),
        });
      }
    };

    blocks.forEach((block, idx) => {
      switch (block.kind) {
        case 'hr':
          units.push({
            kind: 'node',
            id: `hr-${idx}`,
            isDivider: true,
            gapBefore: 10,
            node: <hr className="border-[#E5DDD0]" />,
          });
          break;
        case 'heading': {
          const sizeClass =
            block.level === 1
              ? 'history-print-heading font-display text-[24px] font-bold leading-tight tracking-tight text-[#1E2420]'
              : block.level === 2
                ? 'history-print-heading font-display text-[20px] font-bold leading-snug tracking-tight text-[#1E2420]'
                : 'history-print-heading font-display text-[16px] font-semibold leading-snug text-[#2C5B46]';
          const headingLines = sectionLinesByHeadingIdx.get(idx) || [];
          const totalLines = lineIndex?.lines.length ?? 0;
          const showHeadingChips =
            headingLines.length > 0 && !(totalLines >= 2 && headingLines.length >= totalLines);
          const sectionNum = block.level === 2 ? sectionNumberByBlockIdx.get(idx) : undefined;
          const headingTokens =
            sectionNum !== undefined
              ? applySectionNumberToTokens(block.tokens, sectionNum)
              : block.tokens;
          units.push({
            kind: 'node',
            id: `heading-${idx}`,
            keepWithNext: true,
            tocKey: block.level === 2 ? `block-${idx}` : undefined,
            gapBefore: block.level === 1 ? 0 : block.level === 2 ? 14 : 12,
            node: (
              <div
                className={`${sizeClass} ${showHeadingChips ? 'flex flex-wrap items-center gap-x-2 gap-y-1' : ''}`}
              >
                <span>{renderTokens(headingTokens, printTokenOpts)}</span>
                {showHeadingChips && (
                  <span className="inline-flex flex-wrap items-center gap-1 font-sans font-normal tracking-normal">
                    <GrandparentLineChips
                      lines={headingLines}
                      compact
                      forceLight
                      omitWhenAllCount={totalLines}
                    />
                  </span>
                )}
              </div>
            ),
          });
          const mapId = insetMapByBlockIdx.get(idx);
          if (mapId && insetMaps[mapId]) {
            units.push({
              kind: 'node',
              id: `inset-map-${idx}-${mapId}`,
              gapBefore: 8,
              node: <HistoryInsetMap spec={insetMaps[mapId]} />,
            });
          }
          pushPlatesAfter(idx);
          break;
        }
        case 'table': {
          const tableGroupId = `table-${idx}`;
          const headers = block.headers.map((header) => renderTokens(header, printTokenOpts));
          block.rows.forEach((row, rIdx) => {
            units.push({
              kind: 'table-row',
              id: `table-${idx}-row-${rIdx}`,
              tableGroupId,
              headers,
              cells: row.map((cell, cIdx) =>
                renderTokens(cell, cIdx === 0 ? printListOpts : printProseOpts),
              ),
              gapBefore: 10,
            });
          });
          pushPlatesAfter(idx);
          break;
        }
        case 'ul':
        case 'ol': {
          const listGroupId = `${block.kind}-${idx}`;
          block.items.forEach((item, itemIdx) => {
            units.push({
              kind: 'list-item',
              id: `${listGroupId}-item-${itemIdx}`,
              listGroupId,
              listKind: block.kind,
              itemIndex: itemIdx,
              gapBefore: 8,
              node: renderTokens(item, printListOpts),
            });
          });
          pushPlatesAfter(idx);
          break;
        }
        case 'quote': {
          units.push({
            kind: 'node',
            id: `quote-${idx}`,
            gapBefore: 8,
            node: (
              <blockquote className="border-l-2 border-[#C7BEB0] pl-2.5 italic text-[#59625C]">
                {block.lines.map((line, j) => (
                  <div key={j}>{renderTokens(line, printProseOpts)}</div>
                ))}
              </blockquote>
            ),
          });
          pushPlatesAfter(idx);
          break;
        }
        case 'paragraph': {
          units.push({
            kind: 'node',
            id: `para-${idx}`,
            gapBefore: 8,
            node: (
              <p className="break-words">
                {block.lines.map((line, j) => (
                  <React.Fragment key={j}>
                    {j > 0 && <br />}
                    {renderTokens(line, printProseOpts)}
                  </React.Fragment>
                ))}
              </p>
            ),
          });
          pushPlatesAfter(idx);
          break;
        }
      }
    });

    if (resolvedBottomSlot) {
      units.push({
        kind: 'node',
        id: 'bottom-slot',
        tocKey: resolvedBottomLabel ? 'bottom' : undefined,
        gapBefore: 12,
        node: resolvedBottomSlot,
      });
    }

    if (storiesAppendix && storiesAppendix.sections.length > 0 && loadedStories) {
      units.push(...buildStoriesAppendixPrintFlowUnits(storiesAppendix, loadedStories));
    }

    return units;
  }, [
    isPaginatedLetter,
    letterPagination,
    blocks,
    coverIntro,
    resolvedPeople,
    resolvedMedia,
    showInsetMaps,
    showLineChips,
    lineIndex,
    hasVisibleToc,
    tocItems,
    sectionNumberByBlockIdx,
    appendixTocEntries,
    resolvedBottomSlot,
    resolvedBottomLabel,
    storiesAppendix,
    loadedStories,
    documentPlatesAfterBlockIdx,
    sectionLinesByHeadingIdx,
    insetMapByBlockIdx,
  ]);

  if (blocks.length === 0 && !coverIntro?.titleBlock && !coverIntro?.introParagraph) return null;

  if (isPaginatedLetter && letterPagination) {
    return (
      <PaginatedLetterView
        units={letterFlowUnits}
        config={letterPagination}
        bodyClassName="text-[13px] leading-[1.62]"
      />
    );
  }

  const firstH1Index = blocks.findIndex((b) => b.kind === 'heading' && b.level === 1);
  const lineLegendNode =
    showLineChips && lineIndex && lineIndex.lines.length > 0 ? (
      <div
        aria-label="Family line color key"
        className={
          printable
            ? 'history-print-legend my-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-[#D9D2C5] bg-[#FAF8F4] px-3.5 py-2'
            : 'my-2.5 flex flex-wrap items-center gap-1.5 rounded-xl border border-[#E5DDD0] bg-[#FAF6EE] px-3.5 py-2.5'
        }
      >
        <span className="mr-1 text-[10px] font-bold tracking-[0.14em] text-[#4E5650] uppercase">
          Family lines
        </span>
        <GrandparentLineChips lines={lineIndex.lines} compact={printable} forceLight={printable} />
      </div>
    ) : null;

  const tocNode =
    hasVisibleToc ? (
      printable ? (
        <nav
          aria-label="Table of contents"
          className="history-print-toc my-4 rounded-lg border border-[#D9D2C5] bg-[#FAF8F4] px-4 py-3"
        >
          <div className="mb-2 text-[10px] font-bold tracking-[0.14em] text-[#4E5650] uppercase">
            Table of Contents
          </div>
          <ul className="space-y-1 text-[11.5px] leading-snug text-[#2A312C]">
            {tocItems.map((item) => (
              <li key={item.blockIdx} className="break-inside-avoid">
                <span>{item.label}</span>
              </li>
            ))}
            {resolvedBottomSlot && resolvedBottomLabel && (
              <li className="break-inside-avoid">
                <span>{resolvedBottomLabel}</span>
              </li>
            )}
            {appendixTocEntries.map((entry) => (
              <li
                key={entry.key}
                className={`break-inside-avoid ${entry.indent ? 'pl-4 text-[11px] text-[#4A534D]' : ''}`}
              >
                <span>{entry.label}</span>
              </li>
            ))}
          </ul>
        </nav>
      ) : (
        <nav
          aria-label="Table of contents"
          className="my-2.5 rounded-xl border border-[#E5DDD0] bg-[#FAF6EE] px-3.5 py-3"
        >
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[#5C655F] uppercase">
            <List className="h-3.5 w-3.5 text-[#2C5B46]" />
            <span>Contents</span>
          </div>
          <ul className="space-y-1">
            {tocItems.map((item) => (
              <li key={item.blockIdx}>
                <a
                  href={item.anchorId ? `#${item.anchorId}` : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    headingRefs.current[item.blockIdx]?.scrollIntoView({
                      behavior: 'smooth',
                      block: 'start',
                    });
                    if (item.anchorId) onNavigateAnchor?.(item.anchorId);
                  }}
                  className="inline-block cursor-pointer text-left text-xs font-medium text-[#2C5B46] underline decoration-[#2C5B46]/35 underline-offset-2 transition hover:text-[#1D4030] hover:decoration-[#2C5B46]"
                >
                  {item.label}
                </a>
              </li>
            ))}
            {resolvedBottomSlot && resolvedBottomLabel && (
              <li>
                <a
                  href="#migration-map"
                  onClick={(e) => {
                    e.preventDefault();
                    bottomSlotRef.current?.scrollIntoView({
                      behavior: 'smooth',
                      block: 'start',
                    });
                    onNavigateAnchor?.('migration-map');
                  }}
                  className="inline-block cursor-pointer text-left text-xs font-medium text-[#2C5B46] underline decoration-[#2C5B46]/35 underline-offset-2 transition hover:text-[#1D4030] hover:decoration-[#2C5B46]"
                >
                  {resolvedBottomLabel}
                </a>
              </li>
            )}
            {appendixTocEntries.map((entry) => (
              <li key={entry.key} className={entry.indent ? 'pl-4' : ''}>
                <a
                  href={`#${entry.key}`}
                  onClick={(e) => {
                    e.preventDefault();
                    appendixAnchorRefs.current[entry.key]?.scrollIntoView({
                      behavior: 'smooth',
                      block: 'start',
                    });
                    onNavigateAnchor?.(entry.key);
                  }}
                  className={`inline-block cursor-pointer text-left underline decoration-[#2C5B46]/35 underline-offset-2 transition hover:text-[#1D4030] hover:decoration-[#2C5B46] ${
                    entry.indent
                      ? 'text-[11.5px] font-normal text-[#3C5E4D]'
                      : 'text-xs font-medium text-[#2C5B46]'
                  }`}
                >
                  {entry.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )
    ) : null;

  const bottomNode = resolvedBottomSlot ? (
    <div id={!printable && showToc ? 'migration-map' : undefined} ref={bottomSlotRef} className="scroll-mt-3 pt-4">
      {resolvedBottomSlot}
    </div>
  ) : null;

  const baseTokenOpts = {
    onSelectPerson,
    onOpenMediaById,
    peopleById: resolvedPeople,
    mediaById: resolvedMedia,
    onHoverPerson: handleHoverPerson,
    onHoverWiki: handleHoverWiki,
    onLeaveHover: handleLeaveHover,
    printable,
    printBoldMode: 'all' as const,
  };
  const proseTokenOpts = printable ? { ...baseTokenOpts, printBoldMode: 'none' as const } : baseTokenOpts;
  const listTokenOpts = printable ? { ...baseTokenOpts, printBoldMode: 'lead-in' as const } : baseTokenOpts;

  const renderPlatesAfter = (blockIdx: number): React.ReactNode => {
    const plates = documentPlatesAfterBlockIdx.get(blockIdx);
    if (!plates || plates.length === 0) return null;
    return plates.map((spec) => {
      const lines = collectLinesForPersonIds(spec.subjectPersonIds, lineIndex);
      return (
        <HistoryDocumentPlate
          key={spec.id}
          spec={spec}
          lines={lines}
          totalLineCount={lineIndex?.lines.length}
          printable={printable}
          onOpenMediaById={onOpenMediaById}
        />
      );
    });
  };

  const renderListItems = (items: InlineToken[][]) =>
    items.map((item, j) => <li key={j}>{renderTokens(item, listTokenOpts)}</li>);

  return (
    <>
      <div className={`space-y-2 text-xs leading-relaxed text-[#383F3A] ${className}`}>
        {firstH1Index === -1 && (
          <>
            {lineLegendNode}
            {tocNode}
          </>
        )}
        {blocks.map((block, idx) => {
          switch (block.kind) {
            case 'hr':
              return <hr key={idx} className="my-3 border-[#E5DDD0]" />;
            case 'heading': {
              const sizeClass =
                block.level === 1
                  ? 'history-print-heading font-display text-2xl sm:text-[26px] font-bold leading-tight tracking-tight text-[#1E2420] pt-1 scroll-mt-3'
                  : block.level === 2
                    ? 'history-print-heading font-display text-xl sm:text-[22px] font-bold leading-snug tracking-tight text-[#1E2420] pt-3 scroll-mt-3'
                    : 'history-print-heading font-display text-base sm:text-[17px] font-semibold leading-snug text-[#2C5B46] pt-2 scroll-mt-3';
              const headingLines = sectionLinesByHeadingIdx.get(idx) || [];
              const totalLines = lineIndex?.lines.length ?? 0;
              const showHeadingChips =
                headingLines.length > 0 && !(totalLines >= 2 && headingLines.length >= totalLines);
              const sectionNum = block.level === 2 ? sectionNumberByBlockIdx.get(idx) : undefined;
              const headingTokens =
                sectionNum !== undefined
                  ? applySectionNumberToTokens(block.tokens, sectionNum)
                  : block.tokens;
              const headingAnchorId = !printable && showToc ? headingAnchorByBlockIdx.get(idx) : undefined;
              return (
                <React.Fragment key={idx}>
                  <div
                    id={headingAnchorId}
                    ref={(el) => {
                      if (block.level === 2) headingRefs.current[idx] = el;
                    }}
                    className={`group ${sizeClass} ${showHeadingChips || headingAnchorId ? 'flex flex-wrap items-center gap-x-2 gap-y-1' : ''}`}
                  >
                    <span>{renderTokens(headingTokens, baseTokenOpts)}</span>
                    {headingAnchorId && (
                      <a
                        href={`#${headingAnchorId}`}
                        onClick={(e) => {
                          e.preventDefault();
                          onNavigateAnchor?.(headingAnchorId);
                          onCopyAnchorLink?.(headingAnchorId);
                          setCopiedAnchorId(headingAnchorId);
                          window.setTimeout(() => {
                            setCopiedAnchorId((cur) => (cur === headingAnchorId ? null : cur));
                          }, 1800);
                        }}
                        title="Copy link to this section"
                        aria-label="Copy link to this section"
                        className={`inline-flex h-5 w-5 items-center justify-center rounded font-sans text-[#6B736D] transition hover:bg-[#ECE5D8] hover:text-[#2C5B46] ${
                          copiedAnchorId === headingAnchorId
                            ? 'text-[#2C5B46] opacity-100'
                            : 'opacity-0 focus:opacity-100 group-hover:opacity-100'
                        }`}
                      >
                        {copiedAnchorId === headingAnchorId ? (
                          <Check className="h-3.5 w-3.5 text-[#2C5B46]" />
                        ) : (
                          <Link2 className="h-3.5 w-3.5" />
                        )}
                      </a>
                    )}
                    {showHeadingChips && (
                      <span className="inline-flex flex-wrap items-center gap-1 font-sans font-normal tracking-normal">
                        <GrandparentLineChips
                          lines={headingLines}
                          compact
                          forceLight={printable}
                          omitWhenAllCount={totalLines}
                        />
                      </span>
                    )}
                  </div>
                  {idx === firstH1Index && (
                    <>
                      {lineLegendNode}
                      {tocNode}
                    </>
                  )}
                  {insetMapByBlockIdx.has(idx) && getHistoryInsetMaps()[insetMapByBlockIdx.get(idx)!] && (
                    <HistoryInsetMap spec={getHistoryInsetMaps()[insetMapByBlockIdx.get(idx)!]} />
                  )}
                  {renderPlatesAfter(idx)}
                </React.Fragment>
              );
            }
            case 'table':
              return (
                <React.Fragment key={idx}>
                  <div
                    className={
                      printable
                        ? 'history-print-table my-3 rounded-lg border border-[#D9D2C5] bg-white'
                        : 'my-2 overflow-x-auto rounded-lg border border-[#E5DDD0] bg-[#FCF9F3]'
                    }
                  >
                    <table className="w-full border-collapse text-left text-[11px]">
                      <thead>
                        <tr className="border-b border-[#E5DDD0] bg-[#F3EEE4]">
                          {block.headers.map((header, hIdx) => (
                            <th
                              key={hIdx}
                              className="px-2.5 py-1.5 font-semibold text-[#2E3631]"
                            >
                              {renderTokens(header, baseTokenOpts)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ECE5D8]">
                        {block.rows.map((row, rIdx) => (
                          <tr key={rIdx} className="align-top">
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} className="px-2.5 py-1.5 text-[#383F3A]">
                                {renderTokens(cell, cIdx === 0 ? listTokenOpts : proseTokenOpts)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {renderPlatesAfter(idx)}
                </React.Fragment>
              );
            case 'ul':
              return (
                <React.Fragment key={idx}>
                  <ul className="list-disc space-y-1 pl-4">
                    {renderListItems(block.items)}
                  </ul>
                  {renderPlatesAfter(idx)}
                </React.Fragment>
              );
            case 'ol':
              return (
                <React.Fragment key={idx}>
                  <ol className="list-decimal space-y-1 pl-4">
                    {renderListItems(block.items)}
                  </ol>
                  {renderPlatesAfter(idx)}
                </React.Fragment>
              );
            case 'quote':
              return (
                <React.Fragment key={idx}>
                  <blockquote className="border-l-2 border-[#C7BEB0] pl-2.5 italic text-[#59625C]">
                    {block.lines.map((line, j) => (
                      <div key={j}>{renderTokens(line, proseTokenOpts)}</div>
                    ))}
                  </blockquote>
                  {renderPlatesAfter(idx)}
                </React.Fragment>
              );
            case 'paragraph':
              return (
                <React.Fragment key={idx}>
                  <p className="break-words">
                    {block.lines.map((line, j) => (
                      <React.Fragment key={j}>
                        {j > 0 && <br />}
                        {renderTokens(line, proseTokenOpts)}
                      </React.Fragment>
                    ))}
                  </p>
                  {renderPlatesAfter(idx)}
                </React.Fragment>
              );
          }
        })}
        {bottomNode}
        {storiesAppendix && storiesAppendix.sections.length > 0 && loadedStories && (
          <HistoryStoriesAppendixView
            appendix={storiesAppendix}
            loaded={loadedStories}
            printable={printable}
            onSelectPerson={onSelectPerson}
            onOpenMediaById={onOpenMediaById}
            registerAnchorRef={(key, el) => {
              appendixAnchorRefs.current[key] = el;
            }}
            onNavigateAnchor={onNavigateAnchor}
          />
        )}
      </div>

      {hoverState?.kind === 'person' && (
        <PersonHoverCard
          personId={hoverState.personId}
          rect={hoverState.rect}
          treeData={treeData}
          peopleById={resolvedPeople}
        />
      )}

      {hoverState?.kind === 'wiki' && (
        <WikiHoverCard
          slug={hoverState.slug}
          fallbackLabel={hoverState.fallbackLabel}
          rect={hoverState.rect}
        />
      )}
    </>
  );
};
