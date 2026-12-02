import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { GrandparentalLine } from '../lib/relationships.ts';
import {
  LETTER_CONTENT_WIDTH_IN,
  LETTER_HEIGHT_IN,
  LETTER_MARGIN_BOTTOM_IN,
  LETTER_MARGIN_TOP_IN,
  LETTER_MARGIN_X_IN,
  LETTER_WIDTH_IN,
  paginateFlowItems,
  type PaginatableItem,
  type PaginatedResult,
} from '../lib/printPagination.ts';
import { GrandparentLineChips } from './GrandparentLineChip.tsx';

export type PrintFlowUnit =
  | {
      kind: 'node';
      id: string;
      node: React.ReactNode;
      keepWithNext?: boolean;
      isDivider?: boolean;
      tocKey?: string;
      gapBefore?: number;
    }
  | {
      kind: 'toc';
      id: string;
      entries: Array<{ key: string; label: string }>;
      gapBefore?: number;
    }
  | {
      kind: 'list-item';
      id: string;
      listGroupId: string;
      listKind: 'ul' | 'ol';
      itemIndex: number;
      node: React.ReactNode;
      gapBefore?: number;
    }
  | {
      kind: 'table-row';
      id: string;
      tableGroupId: string;
      headers: React.ReactNode[];
      cells: React.ReactNode[];
      gapBefore?: number;
    };

export interface LetterPaginationConfig {
  title: string;
  headerSubtitle: string;
  dateLabel: string;
  headerLines?: GrandparentalLine[];
  showPageNumbers: boolean;
  onPageCountChange?: (count: number) => void;
}

interface PaginatedLetterViewProps {
  units: PrintFlowUnit[];
  config: LetterPaginationConfig;
  bodyClassName?: string;
}

const DEFAULT_BLOCK_GAP = 10;
const LIST_ITEM_GAP = 4;
const TABLE_FRAME_BUFFER = 10;
const PAGE_SAFETY_BUFFER = 14;

function renderLetterToc(
  entries: Array<{ key: string; label: string }>,
  pageByTocKey: Record<string, number>,
  showPageNumbers: boolean,
  isMeasuring: boolean,
): React.ReactNode {
  if (showPageNumbers) {
    return (
      <nav
        aria-label="Table of contents"
        className="history-print-toc rounded-lg border border-[#D9D2C5] bg-[#FAF8F4] px-4 py-3"
      >
        <div className="mb-2 text-[10px] font-bold tracking-[0.14em] text-[#4E5650] uppercase">
          Table of Contents
        </div>
        <ol className="space-y-1 text-[11.5px] leading-snug text-[#2A312C]">
          {entries.map((entry) => {
            const pageLabel = isMeasuring
              ? '88'
              : pageByTocKey[entry.key] !== undefined
                ? String(pageByTocKey[entry.key])
                : '';
            return (
              <li key={entry.key} className="flex items-baseline gap-1.5">
                <span className="min-w-0 shrink text-[#1A1F1C]">{entry.label}</span>
                <span
                  aria-hidden="true"
                  className="min-w-[16px] flex-1 border-b border-dotted border-[#BDB4A3]"
                />
                <span className="shrink-0 font-mono-code text-[11px] font-medium tabular-nums text-[#4A4338]">
                  {pageLabel}
                </span>
              </li>
            );
          })}
        </ol>
      </nav>
    );
  }

  return (
    <nav
      aria-label="Table of contents"
      className="history-print-toc rounded-lg border border-[#D9D2C5] bg-[#FAF8F4] px-4 py-3"
    >
      <div className="mb-2 text-[10px] font-bold tracking-[0.14em] text-[#4E5650] uppercase">
        Table of Contents
      </div>
      <ol className="columns-1 gap-x-8 space-y-1 text-[11.5px] leading-snug text-[#2A312C] sm:columns-2">
        {entries.map((entry, idx) => (
          <li key={entry.key} className="break-inside-avoid">
            <span className="mr-1.5 font-mono-code text-[10px] text-[#6B736D]">
              {String(idx + 1).padStart(2, '0')}.
            </span>
            <span>{entry.label}</span>
          </li>
        ))}
      </ol>
    </nav>
  );
}

type MeasurementBlock =
  | { kind: 'unit'; unit: Extract<PrintFlowUnit, { kind: 'node' | 'toc' }> }
  | {
      kind: 'list';
      listGroupId: string;
      listKind: 'ul' | 'ol';
      items: Array<Extract<PrintFlowUnit, { kind: 'list-item' }>>;
    }
  | {
      kind: 'table';
      tableGroupId: string;
      headers: React.ReactNode[];
      rows: Array<Extract<PrintFlowUnit, { kind: 'table-row' }>>;
    };

function groupUnitsForRendering(units: PrintFlowUnit[]): MeasurementBlock[] {
  const grouped: MeasurementBlock[] = [];

  for (const unit of units) {
    if (unit.kind === 'list-item') {
      const prev = grouped[grouped.length - 1];
      if (prev && prev.kind === 'list' && prev.listGroupId === unit.listGroupId) {
        prev.items.push(unit);
      } else {
        grouped.push({
          kind: 'list',
          listGroupId: unit.listGroupId,
          listKind: unit.listKind,
          items: [unit],
        });
      }
    } else if (unit.kind === 'table-row') {
      const prev = grouped[grouped.length - 1];
      if (prev && prev.kind === 'table' && prev.tableGroupId === unit.tableGroupId) {
        prev.rows.push(unit);
      } else {
        grouped.push({
          kind: 'table',
          tableGroupId: unit.tableGroupId,
          headers: unit.headers,
          rows: [unit],
        });
      }
    } else {
      grouped.push({ kind: 'unit', unit });
    }
  }

  return grouped;
}

export const PaginatedLetterView: React.FC<PaginatedLetterViewProps> = ({
  units,
  config,
  bodyClassName = 'text-[13px] leading-[1.62]',
}) => {
  const measureRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const unitById = useMemo(() => {
    const map = new Map<string, PrintFlowUnit>();
    for (const u of units) map.set(u.id, u);
    return map;
  }, [units]);

  const measureBlocks = useMemo(() => groupUnitsForRendering(units), [units]);

  const [pagination, setPagination] = useState<PaginatedResult>(() => ({
    pages: [units.map((u) => u.id)],
    pageByTocKey: {},
  }));

  const recomputePagination = useCallback(() => {
    const root = measureRef.current;
    if (!root) return;

    const pageRuler = root.querySelector<HTMLElement>('[data-measure-role="page-inner"]');
    const firstHeaderEl = root.querySelector<HTMLElement>('[data-measure-role="first-header"]');
    const runningHeaderEl = root.querySelector<HTMLElement>('[data-measure-role="running-header"]');
    const footerEl = root.querySelector<HTMLElement>('[data-measure-role="footer"]');

    const innerPageHeight = pageRuler?.getBoundingClientRect().height || 945;
    const firstHeaderH = firstHeaderEl?.getBoundingClientRect().height || 0;
    const runningHeaderH = runningHeaderEl?.getBoundingClientRect().height || 0;
    const footerH = config.showPageNumbers ? footerEl?.getBoundingClientRect().height || 0 : 0;

    const firstPageBodyHeight = Math.max(
      180,
      innerPageHeight - firstHeaderH - footerH - PAGE_SAFETY_BUFFER,
    );
    const otherPageBodyHeight = Math.max(
      180,
      innerPageHeight - runningHeaderH - footerH - PAGE_SAFETY_BUFFER,
    );

    const tableHeadHeights = new Map<string, number>();
    root.querySelectorAll<HTMLElement>('[data-measure-table-head]').forEach((el) => {
      const gid = el.dataset.measureTableHead;
      if (gid) {
        tableHeadHeights.set(gid, el.getBoundingClientRect().height + TABLE_FRAME_BUFFER);
      }
    });

    const measuredHeights = new Map<string, number>();
    root.querySelectorAll<HTMLElement>('[data-measure-id]').forEach((el) => {
      const id = el.dataset.measureId;
      if (id) {
        measuredHeights.set(id, el.getBoundingClientRect().height);
      }
    });

    const items: PaginatableItem[] = units.map((unit, idx) => {
      const prev = idx > 0 ? units[idx - 1] : undefined;
      const height = measuredHeights.get(unit.id) ?? 20;

      if (unit.kind === 'list-item') {
        const sameList = prev?.kind === 'list-item' && prev.listGroupId === unit.listGroupId;
        return {
          id: unit.id,
          height,
          gapBefore: sameList ? LIST_ITEM_GAP : (unit.gapBefore ?? DEFAULT_BLOCK_GAP),
        };
      }

      if (unit.kind === 'table-row') {
        const sameTable = prev?.kind === 'table-row' && prev.tableGroupId === unit.tableGroupId;
        return {
          id: unit.id,
          height,
          gapBefore: sameTable ? 0 : (unit.gapBefore ?? DEFAULT_BLOCK_GAP),
          tableGroupId: unit.tableGroupId,
          tableHeaderHeight: tableHeadHeights.get(unit.tableGroupId) ?? 32,
        };
      }

      if (unit.kind === 'toc') {
        return {
          id: unit.id,
          height,
          gapBefore: unit.gapBefore ?? DEFAULT_BLOCK_GAP,
        };
      }

      return {
        id: unit.id,
        height,
        gapBefore: unit.gapBefore ?? DEFAULT_BLOCK_GAP,
        keepWithNext: unit.keepWithNext,
        isDivider: unit.isDivider,
        tocKey: unit.tocKey,
      };
    });

    const next = paginateFlowItems(items, {
      firstPageBodyHeight,
      otherPageBodyHeight,
      defaultGap: DEFAULT_BLOCK_GAP,
    });

    setPagination((prev) => {
      const samePages =
        prev.pages.length === next.pages.length &&
        prev.pages.every(
          (p, i) => p.length === next.pages[i].length && p.every((id, j) => id === next.pages[i][j]),
        );
      if (samePages) {
        const prevKeys = Object.keys(prev.pageByTocKey);
        const nextKeys = Object.keys(next.pageByTocKey);
        if (
          prevKeys.length === nextKeys.length &&
          nextKeys.every((k) => prev.pageByTocKey[k] === next.pageByTocKey[k])
        ) {
          return prev;
        }
      }
      return next;
    });
  }, [units, config.showPageNumbers]);

  const scheduleRecompute = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      recomputePagination();
    });
  }, [recomputePagination]);

  useLayoutEffect(() => {
    recomputePagination();
  }, [recomputePagination, config.title, config.headerSubtitle]);

  useEffect(() => {
    const root = measureRef.current;
    if (!root) return;

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        scheduleRecompute();
      });
      ro.observe(root);
    }

    // Re-measure when any archival plate image loads inside the measurement stage
    const imgs = Array.from(root.querySelectorAll('img'));
    for (const img of imgs) {
      if (!img.complete) {
        img.addEventListener('load', scheduleRecompute);
        img.addEventListener('error', scheduleRecompute);
      }
    }

    let fontsActive = true;
    if (typeof document !== 'undefined' && 'fonts' in document) {
      void document.fonts.ready.then(() => {
        if (fontsActive) scheduleRecompute();
      });
    }

    return () => {
      fontsActive = false;
      ro?.disconnect();
      for (const img of imgs) {
        img.removeEventListener('load', scheduleRecompute);
        img.removeEventListener('error', scheduleRecompute);
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [units, scheduleRecompute]);

  const { onPageCountChange } = config;
  useEffect(() => {
    onPageCountChange?.(pagination.pages.length);
  }, [pagination.pages.length, onPageCountChange]);

  const renderFirstHeader = () => (
    <header className="mb-4 border-b-2 border-[#D8D0C2] pb-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[10px] font-bold tracking-[0.18em] text-[#234B39] uppercase">
          Family Archive · Ancestor History
        </span>
        <span className="text-[10.5px] text-[#5C655F]">{config.dateLabel}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#4A4338]">
        <span>{config.headerSubtitle}</span>
        {config.headerLines && config.headerLines.length > 0 && (
          <GrandparentLineChips lines={config.headerLines} compact forceLight />
        )}
      </div>
    </header>
  );

  const renderRunningHeader = () => (
    <header className="mb-3 flex items-baseline justify-between gap-4 border-b border-[#DFD7C8] pb-1.5 text-[10px] text-[#5C655F]">
      <span className="truncate font-medium text-[#4A4338]">{config.title}</span>
      <span className="shrink-0 tracking-[0.12em] uppercase">Family Archive</span>
    </header>
  );

  const renderFooter = (pageNum: number, totalPages: number) => (
    <footer className="mt-auto flex items-baseline justify-between gap-4 border-t border-[#DFD7C8] pt-2 text-[10px] text-[#5C655F]">
      <span className="truncate">{config.headerSubtitle}</span>
      <span className="shrink-0 font-mono-code font-medium tabular-nums text-[#4A4338]">
        Page {pageNum} of {totalPages}
      </span>
    </footer>
  );

  const renderGroupedPageBlocks = (
    blocks: MeasurementBlock[],
    isMeasuring: boolean,
  ): React.ReactNode =>
    blocks.map((block, bIdx) => {
      const topGapPx =
        bIdx === 0
          ? 0
          : block.kind === 'unit'
            ? (block.unit.gapBefore ?? DEFAULT_BLOCK_GAP)
            : block.kind === 'list'
              ? (block.items[0].gapBefore ?? DEFAULT_BLOCK_GAP)
              : (block.rows[0].gapBefore ?? DEFAULT_BLOCK_GAP);
      const wrapStyle = topGapPx > 0 ? { marginTop: `${topGapPx}px` } : undefined;

      if (block.kind === 'unit') {
        const u = block.unit;
        return (
          <div
            key={u.id}
            data-measure-id={isMeasuring ? u.id : undefined}
            className="flow-root"
            style={wrapStyle}
          >
            {u.kind === 'toc'
              ? renderLetterToc(
                  u.entries,
                  pagination.pageByTocKey,
                  config.showPageNumbers,
                  isMeasuring,
                )
              : u.node}
          </div>
        );
      }

      if (block.kind === 'list') {
        const ListTag = block.listKind;
        const startNum = block.listKind === 'ol' ? block.items[0].itemIndex + 1 : undefined;
        return (
          <ListTag
            key={`${block.listGroupId}-${block.items[0].id}`}
            start={startNum}
            style={wrapStyle}
            className={
              block.listKind === 'ul'
                ? 'list-disc space-y-1 pl-4'
                : 'list-decimal space-y-1 pl-4'
            }
          >
            {block.items.map((item) => (
              <li key={item.id} data-measure-id={isMeasuring ? item.id : undefined}>
                {item.node}
              </li>
            ))}
          </ListTag>
        );
      }

      return (
        <div
          key={`${block.tableGroupId}-${block.rows[0].id}`}
          style={wrapStyle}
          className="history-print-table rounded-lg border border-[#D9D2C5] bg-white"
        >
          <table className="w-full border-collapse text-left text-[11px]">
            <thead data-measure-table-head={isMeasuring ? block.tableGroupId : undefined}>
              <tr className="border-b border-[#E5DDD0] bg-[#F3EEE4]">
                {block.headers.map((header, hIdx) => (
                  <th key={hIdx} className="px-2.5 py-1.5 font-semibold text-[#2E3631]">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECE5D8]">
              {block.rows.map((row) => (
                <tr
                  key={row.id}
                  data-measure-id={isMeasuring ? row.id : undefined}
                  className="align-top"
                >
                  {row.cells.map((cell, cIdx) => (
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
    });

  const totalPages = pagination.pages.length;

  return (
    <>
      {/* Override @page margin to 0 only while 8.5 x 11 paginated sheets are active */}
      <style>{`@media print { @page { size: letter; margin: 0; background: #ffffff; } }`}</style>

      {/* Hidden exact-width measurement stage */}
      <div
        ref={measureRef}
        aria-hidden="true"
        className="history-print-document history-print-letter-measure pointer-events-none fixed top-0 left-[-99999px] opacity-0"
        style={{ width: `${LETTER_CONTENT_WIDTH_IN}in` }}
      >
        <div
          data-measure-role="page-inner"
          style={{
            height: `${LETTER_HEIGHT_IN - LETTER_MARGIN_TOP_IN - LETTER_MARGIN_BOTTOM_IN}in`,
          }}
        />
        <div data-measure-role="first-header" className="flow-root">
          {renderFirstHeader()}
        </div>
        <div data-measure-role="running-header" className="flow-root">
          {renderRunningHeader()}
        </div>
        <div data-measure-role="footer" className="flow-root pt-2">
          {renderFooter(88, 88)}
        </div>
        <div className={`text-[#383F3A] ${bodyClassName}`}>
          {renderGroupedPageBlocks(measureBlocks, true)}
        </div>
      </div>

      {/* Rendered 8.5 x 11 paper sheets */}
      <div className="history-print-letter-stack flex flex-col items-center gap-6">
        {pagination.pages.map((pageUnitIds, pageIdx) => {
          const pageUnits = pageUnitIds
            .map((id) => unitById.get(id))
            .filter((u): u is PrintFlowUnit => Boolean(u));
          const pageBlocks = groupUnitsForRendering(pageUnits);
          const pageNum = pageIdx + 1;

          return (
            <article
              key={pageNum}
              data-page-number={pageNum}
              className="history-print-document history-print-letter-sheet relative flex flex-col overflow-hidden rounded-sm border border-[#D8D0C2] bg-white shadow-lg"
              style={{
                width: `${LETTER_WIDTH_IN}in`,
                height: `${LETTER_HEIGHT_IN}in`,
                padding: `${LETTER_MARGIN_TOP_IN}in ${LETTER_MARGIN_X_IN}in ${LETTER_MARGIN_BOTTOM_IN}in ${LETTER_MARGIN_X_IN}in`,
                boxSizing: 'border-box',
              }}
            >
              {pageIdx === 0 ? renderFirstHeader() : renderRunningHeader()}

              <div className={`min-h-0 flex-1 overflow-hidden text-[#383F3A] ${bodyClassName}`}>
                {renderGroupedPageBlocks(pageBlocks, false)}
              </div>

              {config.showPageNumbers && renderFooter(pageNum, totalPages)}
            </article>
          );
        })}
      </div>
    </>
  );
};
