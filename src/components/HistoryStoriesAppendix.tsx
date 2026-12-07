import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, ExternalLink, FileText, Loader2 } from 'lucide-react';
import {
  decodeHtmlEntities,
  fetchArchivalDocumentRaw,
  getDocumentTextFormat,
  parseArchivalHtmlToBlocks,
  type StoryContentBlock,
  type StoryTextRun,
} from '../lib/archivalHtml.ts';
import type {
  HistoryStoriesAppendix,
  HistoryStoryEntry,
  HistoryStoryLineSection,
  HistoryStoryPersonRef,
} from '../lib/historyStories.ts';
import { GrandparentLineChips } from './GrandparentLineChip.tsx';
import type { PrintFlowUnit } from './PaginatedLetterView.tsx';

export interface LoadedStoriesState {
  blocksByMediaId: Record<string, StoryContentBlock[]>;
  errorByMediaId: Record<string, string>;
  loadedCount: number;
  totalCount: number;
  isLoading: boolean;
}

const parsedBlocksCache = new Map<string, StoryContentBlock[]>();

function cacheKeyForStory(entry: HistoryStoryEntry): string {
  return `${entry.media.id}:${entry.media.textFile || entry.media.filename}:${entry.media.format}`;
}

/**
 * Fetch and parse all inline narrative stories in `appendix` when `enabled` is true.
 * Results are cached across renders and track switches.
 */
export function useLoadedStoryBlocks(
  appendix: HistoryStoriesAppendix,
  enabled: boolean,
): LoadedStoriesState {
  const storyEntries = useMemo(() => {
    const out: HistoryStoryEntry[] = [];
    for (const sec of appendix.sections) {
      for (const s of sec.stories) out.push(s);
    }
    return out;
  }, [appendix]);

  const [blocksByMediaId, setBlocksByMediaId] = useState<Record<string, StoryContentBlock[]>>(() => {
    const init: Record<string, StoryContentBlock[]> = {};
    for (const s of storyEntries) {
      const cached = parsedBlocksCache.get(cacheKeyForStory(s));
      if (cached) init[s.media.id] = cached;
    }
    return init;
  });
  const [errorByMediaId, setErrorByMediaId] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!enabled || storyEntries.length === 0) return;

    // Seed any already-cached stories synchronously into state
    const cachedUpdates: Record<string, StoryContentBlock[]> = {};
    const pending: HistoryStoryEntry[] = [];
    for (const entry of storyEntries) {
      const key = cacheKeyForStory(entry);
      const cached = parsedBlocksCache.get(key);
      if (cached) {
        cachedUpdates[entry.media.id] = cached;
      } else {
        pending.push(entry);
      }
    }

    if (Object.keys(cachedUpdates).length > 0) {
      setBlocksByMediaId((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [id, blocks] of Object.entries(cachedUpdates)) {
          if (next[id] !== blocks) {
            next[id] = blocks;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }

    if (pending.length === 0) return;

    let cancelled = false;
    const CONCURRENCY = 6;
    let cursor = 0;

    const worker = async () => {
      while (!cancelled && cursor < pending.length) {
        const entry = pending[cursor++];
        try {
          const raw = await fetchArchivalDocumentRaw(entry.media);
          if (cancelled) return;
          const blocks = parseArchivalHtmlToBlocks(raw, getDocumentTextFormat(entry.media));
          parsedBlocksCache.set(cacheKeyForStory(entry), blocks);
          setBlocksByMediaId((prev) => ({ ...prev, [entry.media.id]: blocks }));
          setErrorByMediaId((prev) => {
            if (!(entry.media.id in prev)) return prev;
            const next = { ...prev };
            delete next[entry.media.id];
            return next;
          });
        } catch (err) {
          if (cancelled) return;
          const message = err instanceof Error ? err.message : 'Unable to load story';
          setErrorByMediaId((prev) => ({ ...prev, [entry.media.id]: message }));
        }
      }
    };

    const workers = Array.from({ length: Math.min(CONCURRENCY, pending.length) }, () => worker());
    void Promise.all(workers);

    return () => {
      cancelled = true;
    };
  }, [enabled, storyEntries]);

  const loadedCount = storyEntries.reduce(
    (count, s) =>
      count + (s.media.id in blocksByMediaId || s.media.id in errorByMediaId ? 1 : 0),
    0,
  );
  const totalCount = storyEntries.length;

  return {
    blocksByMediaId,
    errorByMediaId,
    loadedCount,
    totalCount,
    isLoading: enabled && totalCount > 0 && loadedCount < totalCount,
  };
}

function renderStoryRuns(runs: StoryTextRun[], printable: boolean): React.ReactNode {
  return runs.map((run, idx) => {
    let content: React.ReactNode = run.text;
    if (run.bold && run.italic) {
      content = (
        <strong className="font-semibold italic text-[#1E2420]">
          {run.text}
        </strong>
      );
    } else if (run.bold) {
      content = <strong className="font-semibold text-[#1E2420]">{run.text}</strong>;
    } else if (run.italic) {
      content = <em className="italic">{run.text}</em>;
    }

    if (run.href && !printable) {
      return (
        <a
          key={idx}
          href={run.href}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-baseline gap-0.5 break-words text-[#2C5B46] underline decoration-[#2C5B46]/45 underline-offset-2 hover:decoration-[#2C5B46]"
        >
          <span>{content}</span>
          <ExternalLink className="inline h-2.5 w-2.5 shrink-0 translate-y-[1px]" />
        </a>
      );
    }

    return <React.Fragment key={idx}>{content}</React.Fragment>;
  });
}

function formatStoryPeopleLabel(
  people: HistoryStoryPersonRef[],
  printable: boolean,
  onSelectPerson?: (personId: string) => void,
): React.ReactNode {
  const maxShown = 6;
  const shown = people.slice(0, maxShown);
  const extraCount = people.length - shown.length;

  return (
    <>
      {shown.map((ref, idx) => {
        const metaParts: string[] = [];
        if (ref.lifespan) metaParts.push(ref.lifespan);
        if (ref.relationship && ref.relationship !== 'Root person') {
          metaParts.push(ref.relationship.toLowerCase());
        }
        const suffix = metaParts.length > 0 ? ` (${metaParts.join(', ')})` : '';

        return (
          <React.Fragment key={ref.person.id}>
            {idx > 0 && <span className="text-[#8A918B]"> · </span>}
            {!printable && onSelectPerson ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPerson(ref.person.id);
                }}
                className="cursor-pointer font-medium text-[#2C5B46] underline decoration-[#2C5B46]/40 underline-offset-2 transition hover:text-[#1D4030] hover:decoration-[#2C5B46]"
              >
                {ref.person.fullName}
              </button>
            ) : (
              <span className="font-medium text-[#1E2420]">{ref.person.fullName}</span>
            )}
            {suffix && <span className="text-[#5C655F]">{suffix}</span>}
          </React.Fragment>
        );
      })}
      {extraCount > 0 && (
        <span className="text-[#6B736D]"> +{extraCount} more</span>
      )}
    </>
  );
}

function formatAppendixSummary(appendix: HistoryStoriesAppendix): string {
  const storyWord = appendix.totalStories === 1 ? 'narrative story' : 'narrative stories';
  const refWord = appendix.totalReferences === 1 ? 'document reference' : 'document references';
  const lineWord = appendix.sections.length === 1 ? 'family line' : 'family lines';

  if (appendix.totalStories > 0 && appendix.totalReferences > 0) {
    return `Includes ${appendix.totalStories} ${storyWord} and ${appendix.totalReferences} additional archival ${refWord} preserved in this ancestral tree, organized across ${appendix.sections.length} ${lineWord}.`;
  }
  if (appendix.totalStories > 0) {
    return `Includes ${appendix.totalStories} ${storyWord} preserved in this ancestral tree, organized across ${appendix.sections.length} ${lineWord}.`;
  }
  return `Includes ${appendix.totalReferences} archival ${refWord} preserved in this ancestral tree, organized across ${appendix.sections.length} ${lineWord}.`;
}

function formatSectionCountBadge(section: HistoryStoryLineSection): string {
  const parts: string[] = [];
  if (section.stories.length > 0) {
    parts.push(`${section.stories.length} ${section.stories.length === 1 ? 'story' : 'stories'}`);
  }
  if (section.references.length > 0) {
    parts.push(
      `${section.references.length} ${section.references.length === 1 ? 'reference' : 'references'}`,
    );
  }
  return parts.join(' · ');
}

function formatArchiveNote(raw: string | undefined, printable: boolean): string {
  if (!raw || !raw.trim()) return '';
  let text = decodeHtmlEntities(raw).replace(/\s+/g, ' ').trim();
  if (printable) {
    // Strip bare URLs and orphaned "uploaded from another site" / "From ... site" URL stubs in print
    text = text
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/\(\s*[,;:\s]*\)/g, '')
      .replace(/\s+([,.;:])/g, '$1')
      .replace(/\s+/g, ' ')
      .replace(/[,;:\-–—\s]+$/, '')
      .trim();
    if (/^(?:from|source|uploaded\s+from\s+another\s+site|url|link)\b[\s:.-]*$/i.test(text)) {
      return '';
    }
  }
  return text;
}

function StoryEntryHeaderCard({
  entry,
  printable,
  onSelectPerson,
  onOpenMediaById,
}: {
  entry: HistoryStoryEntry;
  printable: boolean;
  onSelectPerson?: (personId: string) => void;
  onOpenMediaById?: (mediaId: string) => void;
}) {
  const cleanNote = formatArchiveNote(entry.media.note, printable);
  return (
    <div
      className={
        printable
          ? 'history-print-story-header rounded-lg border border-[#D9D2C5] bg-[#FAF8F4] px-3.5 py-2.5'
          : 'rounded-xl border border-[#E5DDD0] bg-[#FAF6EE] px-4 py-3'
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={
                printable
                  ? 'rounded bg-[#2C5B46] px-1.5 py-0.5 font-mono-code text-[9.5px] font-semibold tracking-wide text-white uppercase'
                  : 'rounded bg-[#2C5B46] px-1.5 py-0.5 font-mono-code text-[10px] font-semibold tracking-wide text-white uppercase'
              }
            >
              {entry.label}
            </span>
            {entry.isExtractedDocument && (
              <span className="rounded border border-[#D4CBB9] bg-white px-1.5 py-0.5 font-mono-code text-[9.5px] font-semibold text-[#8B532B] uppercase">
                {entry.formatLabel}
              </span>
            )}
            {entry.lines.length > 0 && (
              <GrandparentLineChips lines={entry.lines} compact forceLight={printable} />
            )}
            {entry.media.date && (
              <span className="rounded bg-[#EFE9DC] px-1.5 py-0.5 font-mono-code text-[10px] text-[#4E5751]">
                {entry.media.date}
              </span>
            )}
          </div>
          <h4
            className={
              printable
                ? 'mt-1.5 font-display text-[15.5px] font-bold leading-snug text-[#1E2420]'
                : 'mt-1.5 font-display text-base font-bold leading-snug text-[#1E2420]'
            }
          >
            {entry.title}
          </h4>
        </div>
        {!printable && onOpenMediaById && (
          <button
            type="button"
            onClick={() => onOpenMediaById(entry.media.id)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
          >
            <FileText className="h-3 w-3" />
            Open original
          </button>
        )}
      </div>

      {entry.people.length > 0 && (
        <div className="mt-1.5 text-[11.5px] leading-snug text-[#4E5751]">
          <span className="font-semibold text-[#1E2420]">Associated with: </span>
          {formatStoryPeopleLabel(entry.people, printable, onSelectPerson)}
        </div>
      )}

      {cleanNote && (
        <div className="mt-1 text-[11px] leading-snug text-[#4E5751]">
          <span className="font-semibold text-[#1E2420]">Archive note: </span>
          {cleanNote}
        </div>
      )}
    </div>
  );
}

function ReferenceEntryRow({
  entry,
  printable,
  onSelectPerson,
  onOpenMediaById,
}: {
  entry: HistoryStoryEntry;
  printable: boolean;
  onSelectPerson?: (personId: string) => void;
  onOpenMediaById?: (mediaId: string) => void;
}) {
  return (
    <div
      className={
        printable
          ? 'history-print-story-ref rounded-lg border border-[#DDD5C7] bg-[#FCFBF8] px-3 py-2 text-[11.5px]'
          : 'rounded-lg border border-[#E5DDD0] bg-[#FCF9F3] px-3.5 py-2.5 text-xs'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="rounded bg-[#EFE9DC] px-1.5 py-0.5 font-mono-code text-[9.5px] font-semibold text-[#4A4338] uppercase">
            {entry.label}
          </span>
          <span className="rounded border border-[#D4CBB9] bg-white px-1.5 py-0.5 font-mono-code text-[9.5px] font-semibold text-[#8B532B] uppercase">
            {entry.formatLabel}
          </span>
          <span className="font-semibold text-[#1E2420]">{entry.title}</span>
          {entry.lines.length > 1 && (
            <GrandparentLineChips lines={entry.lines} compact forceLight={printable} />
          )}
        </div>
        {!printable && onOpenMediaById && (
          <button
            type="button"
            onClick={() => onOpenMediaById(entry.media.id)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-[#D8D0C2] bg-white px-2 py-0.5 text-[11px] font-medium text-[#2C5B46] transition hover:border-[#2C5B46]"
          >
            <FileText className="h-3 w-3" />
            Open file
          </button>
        )}
      </div>
      {entry.people.length > 0 && (
        <div className="mt-1 text-[11px] leading-snug text-[#4E5751]">
          <span className="font-semibold text-[#1E2420]">Associated with: </span>
          {formatStoryPeopleLabel(entry.people, printable, onSelectPerson)}
        </div>
      )}
      {formatArchiveNote(entry.media.note, printable) && (
        <div className="mt-0.5 text-[11px] text-[#4E5751]">
          {formatArchiveNote(entry.media.note, printable)}
        </div>
      )}
      {printable && (
        <div className="mt-0.5 font-mono-code text-[10px] text-[#6B736D]">
          Archive file: {entry.media.filename}
        </div>
      )}
    </div>
  );
}

function renderStoryBlockNode(
  block: StoryContentBlock,
  key: string,
  printable: boolean,
): React.ReactNode {
  switch (block.kind) {
    case 'hr':
      return <hr key={key} className="my-2 border-[#E5DDD0]" />;
    case 'heading': {
      const cls =
        block.level === 1
          ? 'font-display text-[15px] font-bold leading-snug text-[#1E2420] pt-1'
          : block.level === 2
            ? 'font-display text-[14px] font-bold leading-snug text-[#1E2420] pt-1'
            : 'font-display text-[13px] font-semibold leading-snug text-[#2C5B46] pt-0.5';
      return (
        <div key={key} className={cls}>
          {block.text}
        </div>
      );
    }
    case 'paragraph':
      return (
        <p key={key} className="break-words">
          {renderStoryRuns(block.runs, printable)}
        </p>
      );
    case 'quote':
      return (
        <blockquote
          key={key}
          className="border-l-2 border-[#D4CBB9] pl-3 text-[#383F3A]"
        >
          {renderStoryRuns(block.runs, printable)}
        </blockquote>
      );
    case 'ul':
      return (
        <ul key={key} className="list-disc space-y-1 pl-4">
          {block.items.map((item, i) => (
            <li key={i}>{renderStoryRuns(item, printable)}</li>
          ))}
        </ul>
      );
    case 'ol':
      return (
        <ol key={key} className="list-decimal space-y-1 pl-4">
          {block.items.map((item, i) => (
            <li key={i}>{renderStoryRuns(item, printable)}</li>
          ))}
        </ol>
      );
    case 'image':
      return (
        <figure key={key} className="my-2 flex flex-col items-center">
          <img
            src={block.src}
            alt={block.alt}
            className="max-h-72 max-w-full rounded-md border border-[#DDD5C7] object-contain"
          />
          {block.alt && block.alt !== 'Archival illustration' && (
            <figcaption className="mt-1 text-center text-[11px] italic text-[#5C655F]">
              {block.alt}
            </figcaption>
          )}
        </figure>
      );
    case 'table':
      return (
        <div
          key={key}
          className={
            printable
              ? 'history-print-table my-2 rounded-lg border border-[#D9D2C5] bg-white'
              : 'my-2 overflow-x-auto rounded-lg border border-[#E5DDD0] bg-[#FCF9F3]'
          }
        >
          <table className="w-full border-collapse text-left text-[11px]">
            <thead>
              <tr className="border-b border-[#E5DDD0] bg-[#F3EEE4]">
                {block.headers.map((h, i) => (
                  <th key={i} className="px-2.5 py-1.5 font-semibold text-[#2E3631]">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECE5D8]">
              {block.rows.map((row, rIdx) => (
                <tr key={rIdx} className="align-top">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-2.5 py-1.5 text-[#383F3A]">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export interface AppendixTocEntry {
  key: string;
  label: string;
  indent?: boolean;
}

export function getStoriesAppendixTocEntries(appendix: HistoryStoriesAppendix): AppendixTocEntry[] {
  if (appendix.sections.length === 0) return [];
  const entries: AppendixTocEntry[] = [
    { key: 'appendix-stories', label: 'Appendix: Family Stories and Archival Narratives' },
  ];
  for (const sec of appendix.sections) {
    entries.push({
      key: `appendix-section-${sec.key}`,
      label: `Appendix ${sec.letter}: ${sec.heading}`,
      indent: true,
    });
  }
  return entries;
}

/**
 * Emit fine-grained PrintFlowUnit[] for the Stories Appendix so PaginatedLetterView
 * can measure and break every story cleanly across 8.5 x 11 Letter sheets with exact TOC page numbers.
 */
export function buildStoriesAppendixPrintFlowUnits(
  appendix: HistoryStoriesAppendix,
  loaded: LoadedStoriesState,
): PrintFlowUnit[] {
  if (appendix.sections.length === 0) return [];

  const units: PrintFlowUnit[] = [];

  units.push({
    kind: 'node',
    id: 'appendix-divider',
    isDivider: true,
    gapBefore: 16,
    node: <hr className="border-t-2 border-[#D4CBB9]" />,
  });

  units.push({
    kind: 'node',
    id: 'appendix-main-heading',
    keepWithNext: true,
    tocKey: 'appendix-stories',
    gapBefore: 12,
    node: (
      <div className="history-print-heading">
        <div className="text-[10px] font-bold tracking-[0.16em] text-[#2C5B46] uppercase">
          Appendix
        </div>
        <div className="mt-0.5 font-display text-[20px] font-bold leading-snug tracking-tight text-[#1E2420]">
          Family Stories and Archival Narratives
        </div>
      </div>
    ),
  });

  units.push({
    kind: 'node',
    id: 'appendix-intro',
    gapBefore: 8,
    node: <p className="text-[12.5px] text-[#4E5751]">{formatAppendixSummary(appendix)}</p>,
  });

  for (const sec of appendix.sections) {
    units.push({
      kind: 'node',
      id: `appendix-sec-heading-${sec.key}`,
      keepWithNext: true,
      tocKey: `appendix-section-${sec.key}`,
      gapBefore: 16,
      node: (
        <div className="history-print-heading border-b border-[#DFD7C8] pb-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-display text-[17px] font-bold leading-snug text-[#1E2420]">
              Appendix {sec.letter}: {sec.heading}
            </span>
            {sec.lines.length > 0 && (
              <span className="inline-flex flex-wrap items-center gap-1 font-sans font-normal">
                <GrandparentLineChips lines={sec.lines} compact forceLight />
              </span>
            )}
            <span className="font-mono-code text-[10px] font-medium text-[#6B736D]">
              ({formatSectionCountBadge(sec)})
            </span>
          </div>
        </div>
      ),
    });

    for (const story of sec.stories) {
      const sid = `appendix-story-${sec.key}-${story.media.id}`;
      units.push({
        kind: 'node',
        id: `${sid}-header`,
        keepWithNext: true,
        gapBefore: 18,
        node: <StoryEntryHeaderCard entry={story} printable />,
      });

      const err = loaded.errorByMediaId[story.media.id];
      const blocks = loaded.blocksByMediaId[story.media.id];

      if (err) {
        units.push({
          kind: 'node',
          id: `${sid}-err`,
          gapBefore: 6,
          node: (
            <p className="text-[11.5px] italic text-[#8B532B]">
              Story text could not be loaded ({err}). Archive file: {story.media.filename}.
            </p>
          ),
        });
      } else if (!blocks) {
        units.push({
          kind: 'node',
          id: `${sid}-loading`,
          gapBefore: 6,
          node: <p className="text-[11.5px] italic text-[#6B736D]">Loading story text...</p>,
        });
      } else if (blocks.length === 0) {
        units.push({
          kind: 'node',
          id: `${sid}-empty`,
          gapBefore: 6,
          node: (
            <p className="text-[11.5px] italic text-[#6B736D]">
              No readable text was found in {story.media.filename}.
            </p>
          ),
        });
      } else {
        blocks.forEach((block, bIdx) => {
          const bid = `${sid}-b-${bIdx}`;
          if (block.kind === 'hr') {
            units.push({
              kind: 'node',
              id: bid,
              isDivider: true,
              gapBefore: 8,
              node: <hr className="border-[#E5DDD0]" />,
            });
          } else if (block.kind === 'heading') {
            units.push({
              kind: 'node',
              id: bid,
              keepWithNext: true,
              gapBefore: 10,
              node: renderStoryBlockNode(block, bid, true),
            });
          } else if (block.kind === 'ul' || block.kind === 'ol') {
            const listGroupId = `${bid}-${block.kind}`;
            block.items.forEach((item, iIdx) => {
              units.push({
                kind: 'list-item',
                id: `${listGroupId}-item-${iIdx}`,
                listGroupId,
                listKind: block.kind,
                itemIndex: iIdx,
                gapBefore: 7,
                node: renderStoryRuns(item, true),
              });
            });
          } else if (block.kind === 'table') {
            const tableGroupId = `${bid}-table`;
            const headers = block.headers.map((h) => h);
            block.rows.forEach((row, rIdx) => {
              units.push({
                kind: 'table-row',
                id: `${tableGroupId}-row-${rIdx}`,
                tableGroupId,
                headers,
                cells: row,
                gapBefore: 8,
              });
            });
          } else {
            units.push({
              kind: 'node',
              id: bid,
              gapBefore: 7,
              node: renderStoryBlockNode(block, bid, true),
            });
          }
        });
      }
    }

    if (sec.references.length > 0) {
      units.push({
        kind: 'node',
        id: `appendix-refs-heading-${sec.key}`,
        keepWithNext: true,
        gapBefore: 12,
        node: (
          <div className="history-print-heading text-[11px] font-bold tracking-[0.12em] text-[#59625C] uppercase">
            Archival Document References ({sec.heading})
          </div>
        ),
      });

      sec.references.forEach((ref) => {
        units.push({
          kind: 'node',
          id: `appendix-ref-${sec.key}-${ref.media.id}`,
          gapBefore: 6,
          node: <ReferenceEntryRow entry={ref} printable />,
        });
      });
    }
  }

  return units;
}

interface HistoryStoriesAppendixViewProps {
  appendix: HistoryStoriesAppendix;
  loaded: LoadedStoriesState;
  printable?: boolean;
  onSelectPerson?: (personId: string) => void;
  onOpenMediaById?: (mediaId: string) => void;
  registerAnchorRef?: (key: string, el: HTMLElement | null) => void;
  onNavigateAnchor?: (anchorId: string) => void;
}

export const HistoryStoriesAppendixView: React.FC<HistoryStoriesAppendixViewProps> = ({
  appendix,
  loaded,
  printable = false,
  onSelectPerson,
  onOpenMediaById,
  registerAnchorRef,
  onNavigateAnchor,
}) => {
  if (appendix.sections.length === 0) return null;

  const scrollToSection = (key: string) => {
    const anchorId = `appendix-section-${key}`;
    const target = document.getElementById(anchorId);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    onNavigateAnchor?.(anchorId);
  };

  return (
    <section
      aria-label="Appendix: Family Stories and Archival Narratives"
      className={printable ? 'mt-8 border-t-2 border-[#D4CBB9] pt-6' : 'mt-8 border-t-2 border-[#E2DACB] pt-6'}
    >
      <div
        id={!printable ? 'appendix-stories' : undefined}
        ref={(el) => registerAnchorRef?.('appendix-stories', el)}
        className="history-print-heading scroll-mt-3"
      >
        <div className="inline-flex items-center gap-1.5 text-[10px] font-bold tracking-[0.16em] text-[#2C5B46] uppercase">
          <BookOpen className="h-3.5 w-3.5" />
          <span>Appendix</span>
        </div>
        <h2
          className={
            printable
              ? 'mt-1 font-display text-[22px] font-bold leading-snug tracking-tight text-[#1E2420]'
              : 'mt-1 font-display text-xl font-bold leading-snug tracking-tight text-[#1E2420] sm:text-[22px]'
          }
        >
          Family Stories and Archival Narratives
        </h2>
      </div>

      <p className="mt-2 text-[13px] leading-relaxed text-[#4E5751]">
        {formatAppendixSummary(appendix)}
      </p>

      {!printable && appendix.sections.length > 1 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-[#E5DDD0] bg-[#FAF6EE] px-3.5 py-2.5">
          <span className="mr-1 text-[10px] font-bold tracking-[0.14em] text-[#5C655F] uppercase">
            Jump to line
          </span>
          {appendix.sections.map((sec) => (
            <button
              key={sec.key}
              type="button"
              onClick={() => scrollToSection(sec.key)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#D8D0C2] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
            >
              <span className="font-mono-code text-[10px] font-semibold text-[#2C5B46]">
                {sec.letter}
              </span>
              <span>{sec.heading}</span>
              <span className="text-[10px] text-[#6B736D]">
                ({sec.stories.length + sec.references.length})
              </span>
            </button>
          ))}
        </div>
      )}

      {loaded.isLoading && (
        <div className="mt-3 inline-flex items-center gap-2 rounded-lg border border-[#E5DDD0] bg-[#FAF6EE] px-3 py-1.5 text-xs text-[#59625C]">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2C5B46]" />
          <span>
            Loading stories ({loaded.loadedCount} of {loaded.totalCount})...
          </span>
        </div>
      )}

      <div className="mt-6 space-y-9">
        {appendix.sections.map((sec) => (
          <div key={sec.key} className="space-y-6">
            <div
              id={!printable ? `appendix-section-${sec.key}` : undefined}
              ref={(el) => registerAnchorRef?.(`appendix-section-${sec.key}`, el)}
              className="history-print-heading scroll-mt-3 border-b border-[#DFD7C8] pb-2"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 className="font-display text-lg font-bold leading-snug text-[#1E2420]">
                  Appendix {sec.letter}: {sec.heading}
                </h3>
                {sec.lines.length > 0 && (
                  <GrandparentLineChips lines={sec.lines} compact forceLight={printable} />
                )}
                <span className="font-mono-code text-[11px] text-[#6B736D]">
                  ({formatSectionCountBadge(sec)})
                </span>
              </div>
            </div>

            {sec.stories.map((story) => {
              const err = loaded.errorByMediaId[story.media.id];
              const blocks = loaded.blocksByMediaId[story.media.id];

              return (
                <article key={story.media.id} className="space-y-2.5">
                  <StoryEntryHeaderCard
                    entry={story}
                    printable={printable}
                    onSelectPerson={onSelectPerson}
                    onOpenMediaById={onOpenMediaById}
                  />

                  <div className="space-y-2.5 pl-0.5 text-[13.5px] leading-[1.7] text-[#383F3A]">
                    {err ? (
                      <p className="text-xs italic text-[#8B532B]">
                        Unable to load story text ({err}).
                      </p>
                    ) : !blocks ? (
                      <div className="flex items-center gap-1.5 text-xs italic text-[#6B736D]">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>Loading story text...</span>
                      </div>
                    ) : blocks.length === 0 ? (
                      <p className="text-xs italic text-[#6B736D]">
                        No readable text was found in {story.media.filename}.
                      </p>
                    ) : (
                      blocks.map((block, bIdx) =>
                        renderStoryBlockNode(block, `${story.media.id}-${bIdx}`, printable),
                      )
                    )}
                  </div>
                </article>
              );
            })}

            {sec.references.length > 0 && (
              <div className="space-y-2 pt-1">
                <h4 className="history-print-heading text-[11px] font-bold tracking-[0.12em] text-[#59625C] uppercase">
                  Archival Document References ({sec.heading})
                </h4>
                <div className="space-y-2">
                  {sec.references.map((ref) => (
                    <ReferenceEntryRow
                      key={ref.media.id}
                      entry={ref}
                      printable={printable}
                      onSelectPerson={onSelectPerson}
                      onOpenMediaById={onOpenMediaById}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
};
