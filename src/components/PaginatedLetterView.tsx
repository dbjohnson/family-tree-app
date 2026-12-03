import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  getLetterSheetMetrics,
  LETTER_CONTENT_WIDTH_IN,
  LETTER_HEIGHT_IN,
  LETTER_MARGIN_BOTTOM_IN,
  LETTER_MARGIN_TOP_IN,
  paginateFlowItems,
  type PaginatableItem,
  type PaginatedResult,
} from '../lib/printPagination.ts';
import { resampleContainerImagesForPrint } from '../lib/printImageResample.ts';

export interface TocEntry {
  key: string;
  label: string;
  indent?: boolean;
}

export type PrintFlowUnit =
  | {
      kind: 'cover';
      id: string;
      title: React.ReactNode;
      intro?: React.ReactNode;
    }
  | {
      kind: 'node';
      id: string;
      node: React.ReactNode;
      keepWithNext?: boolean;
      pageBreakAfter?: boolean;
      isDivider?: boolean;
      tocKey?: string;
      gapBefore?: number;
    }
  | {
      kind: 'toc-heading';
      id: string;
      title: string;
    }
  | {
      kind: 'toc-entry';
      id: string;
      entry: TocEntry;
      sectionGroupBreak?: boolean;
      pageBreakAfter?: boolean;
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
  footerLabel: string;
  coverTitle?: string;
  showPageNumbers: boolean;
  includeBleed?: boolean;
  mirrorFacingPages?: boolean;
  onPageCountChange?: (count: number) => void;
}

interface PaginatedLetterViewProps {
  units: PrintFlowUnit[];
  config: LetterPaginationConfig;
  bodyClassName?: string;
}

const DEFAULT_BLOCK_GAP = 10;
const TOC_LIST_GAP = 16;
const LIST_ITEM_GAP = 4;
const TABLE_FRAME_BUFFER = 10;
const PAGE_SAFETY_BUFFER = 14;

const NUMBERED_TOC_LABEL_RE = /^(\d+\.)\s+(.+)$/;

function splitNumberedTocLabel(label: string): { number: string | null; title: string } {
  const match = label.match(NUMBERED_TOC_LABEL_RE);
  if (!match) return { number: null, title: label };
  return { number: match[1], title: match[2] };
}

type MeasurementBlock =
  | { kind: 'unit'; unit: Extract<PrintFlowUnit, { kind: 'node' | 'toc-heading' }> }
  | {
      kind: 'toc-list';
      items: Array<Extract<PrintFlowUnit, { kind: 'toc-entry' }>>;
    }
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
    if (unit.kind === 'cover') {
      continue;
    }
    if (unit.kind === 'toc-entry') {
      const prev = grouped[grouped.length - 1];
      if (prev && prev.kind === 'toc-list') {
        prev.items.push(unit);
      } else {
        grouped.push({
          kind: 'toc-list',
          items: [unit],
        });
      }
    } else if (unit.kind === 'list-item') {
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
  const stackRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const [printImagesState, setPrintImagesState] = useState<{
    ready: boolean;
    resampled: number;
  }>({ ready: false, resampled: 0 });

  const unitById = useMemo(() => {
    const map = new Map<string, PrintFlowUnit>();
    for (const u of units) map.set(u.id, u);
    return map;
  }, [units]);

  const measureBlocks = useMemo(() => groupUnitsForRendering(units), [units]);

  const hasNumberedTocEntries = useMemo(
    () =>
      units.some(
        (u) =>
          u.kind === 'toc-entry' &&
          !u.entry.indent &&
          splitNumberedTocLabel(u.entry.label).number !== null,
      ),
    [units],
  );

  const [pagination, setPagination] = useState<PaginatedResult>(() => ({
    pages: [units.map((u) => u.id)],
    pageByTocKey: {},
  }));

  const recomputePagination = useCallback(() => {
    const root = measureRef.current;
    if (!root) return;

    const pageRuler = root.querySelector<HTMLElement>('[data-measure-role="page-inner"]');
    const footerEl = root.querySelector<HTMLElement>('[data-measure-role="footer"]');

    const innerPageHeight = pageRuler?.getBoundingClientRect().height || 945;
    const footerH = config.showPageNumbers ? footerEl?.getBoundingClientRect().height || 0 : 0;

    const pageBodyHeight = Math.max(180, innerPageHeight - footerH - PAGE_SAFETY_BUFFER);
    const firstPageBodyHeight = pageBodyHeight;
    const otherPageBodyHeight = pageBodyHeight;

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

      if (unit.kind === 'cover') {
        return {
          id: unit.id,
          height: 1,
          gapBefore: 0,
          pageBreakAfter: true,
        };
      }

      const height = measuredHeights.get(unit.id) ?? 20;

      if (unit.kind === 'toc-heading') {
        return {
          id: unit.id,
          height,
          gapBefore: 0,
          keepWithNext: true,
        };
      }

      if (unit.kind === 'toc-entry') {
        const sameToc = prev?.kind === 'toc-entry';
        return {
          id: unit.id,
          height,
          gapBefore: sameToc ? 0 : (unit.gapBefore ?? TOC_LIST_GAP),
          pageBreakAfter: unit.pageBreakAfter,
        };
      }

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

      return {
        id: unit.id,
        height,
        gapBefore: unit.gapBefore ?? DEFAULT_BLOCK_GAP,
        keepWithNext: unit.keepWithNext,
        pageBreakAfter: unit.pageBreakAfter,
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
  }, [recomputePagination, config.footerLabel]);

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

  const padEvenVerso = Boolean(config.includeBleed) && pagination.pages.length % 2 === 1;
  const renderedPages = padEvenVerso ? [...pagination.pages, []] : pagination.pages;
  const totalPages = renderedPages.length;

  const { onPageCountChange } = config;
  useEffect(() => {
    onPageCountChange?.(totalPages);
  }, [totalPages, onPageCountChange]);

  // Upsample any low-resolution raster images inside rendered sheets to >= 300 ppi
  // at their physical print size so browser print and CLI PDF exports pass printer preflight.
  useEffect(() => {
    const stack = stackRef.current;
    if (!stack) return;
    let cancelled = false;
    setPrintImagesState((prev) => (prev.ready ? { ...prev, ready: false } : prev));
    void resampleContainerImagesForPrint(stack, {
      isCancelled: () => cancelled,
    }).then((result) => {
      if (!cancelled) {
        setPrintImagesState({ ready: true, resampled: result.resampled });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    pagination.pages,
    config.includeBleed,
    config.mirrorFacingPages,
    config.showPageNumbers,
  ]);

  const renderFooter = (pageNum: number, totalPages: number) => {
    const mirrorEven = Boolean(config.mirrorFacingPages) && pageNum % 2 === 0;
    return (
      <footer
        className={`mt-auto flex items-baseline justify-between gap-4 border-t border-[#DFD7C8] pt-2 text-[10px] text-[#5C655F] ${
          mirrorEven ? 'flex-row-reverse' : ''
        }`}
      >
        <span className="truncate">{config.footerLabel}</span>
        <span className="shrink-0 font-mono-code font-medium tabular-nums text-[#4A4338]">
          Page {pageNum} of {totalPages}
        </span>
      </footer>
    );
  };

  const renderGroupedPageBlocks = (
    blocks: MeasurementBlock[],
    isMeasuring: boolean,
  ): React.ReactNode =>
    blocks.map((block, bIdx) => {
      const topGapPx =
        bIdx === 0
          ? 0
          : block.kind === 'unit'
            ? block.unit.kind === 'toc-heading'
              ? 0
              : (block.unit.gapBefore ?? DEFAULT_BLOCK_GAP)
            : block.kind === 'toc-list'
              ? (block.items[0].gapBefore ?? TOC_LIST_GAP)
              : block.kind === 'list'
                ? (block.items[0].gapBefore ?? DEFAULT_BLOCK_GAP)
                : (block.rows[0].gapBefore ?? DEFAULT_BLOCK_GAP);
      const wrapStyle = topGapPx > 0 ? { marginTop: `${topGapPx}px` } : undefined;

      if (block.kind === 'unit') {
        const u = block.unit;
        if (u.kind === 'toc-heading') {
          return (
            <div
              key={u.id}
              data-measure-id={isMeasuring ? u.id : undefined}
              className="history-print-toc-heading flow-root border-b border-[#D8D0C2] pt-4 pb-3"
              style={wrapStyle}
            >
              <h2 className="font-display text-[28px] font-bold leading-tight tracking-tight text-[#1E2420]">
                {u.title}
              </h2>
            </div>
          );
        }
        return (
          <div
            key={u.id}
            data-measure-id={isMeasuring ? u.id : undefined}
            className="flow-root"
            style={wrapStyle}
          >
            {u.node}
          </div>
        );
      }

      if (block.kind === 'toc-list') {
        return (
          <nav
            key={`toc-list-${block.items[0].id}`}
            aria-label="Table of contents"
            className="history-print-toc"
            style={wrapStyle}
          >
            <ol className="list-none p-0 m-0">
              {block.items.map((item) => {
                const { entry } = item;
                const parsed = entry.indent
                  ? { number: null, title: entry.label }
                  : splitNumberedTocLabel(entry.label);
                const pageLabel = isMeasuring
                  ? '88'
                  : pagination.pageByTocKey[entry.key] !== undefined
                    ? String(pagination.pageByTocKey[entry.key])
                    : '';
                const rowPad = entry.indent
                  ? 'py-1'
                  : item.sectionGroupBreak
                    ? 'pt-4 pb-1.5'
                    : 'py-1.5';
                const indentClass = entry.indent
                  ? hasNumberedTocEntries
                    ? 'pl-8'
                    : 'pl-5'
                  : '';

                return (
                  <li
                    key={item.id}
                    data-measure-id={isMeasuring ? item.id : undefined}
                    className={`flex items-baseline leading-snug ${rowPad} ${indentClass}`}
                  >
                    {entry.indent ? (
                      <span className="min-w-0 shrink text-[12px] text-[#4E5751]">
                        {entry.label}
                      </span>
                    ) : parsed.number ? (
                      <>
                        <span className="w-8 shrink-0 pr-2.5 text-right font-display text-[15px] font-semibold tabular-nums text-[#59625C]">
                          {parsed.number}
                        </span>
                        <span className="min-w-0 shrink text-[13.5px] font-medium text-[#1E2420]">
                          {parsed.title}
                        </span>
                      </>
                    ) : (
                      <span className="min-w-0 shrink text-[13.5px] font-semibold text-[#1E2420]">
                        {entry.label}
                      </span>
                    )}
                    <span
                      aria-hidden="true"
                      className="mx-2.5 min-w-[20px] flex-1 border-b border-dotted border-[#BDB4A3]"
                    />
                    <span
                      className={`shrink-0 tabular-nums ${
                        entry.indent
                          ? 'text-[12px] text-[#59625C]'
                          : 'text-[13px] font-medium text-[#383F3A]'
                      }`}
                    >
                      {pageLabel}
                    </span>
                  </li>
                );
              })}
            </ol>
          </nav>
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

  const pageSizeCss = config.includeBleed ? '8.75in 11.25in' : 'letter';

  return (
    <>
      {/* Override @page size and margin only while paginated Letter sheets are active */}
      <style>{`@media print { @page { size: ${pageSizeCss}; margin: 0; background: #ffffff; } }`}</style>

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
        <div data-measure-role="footer" className="flow-root pt-2">
          {renderFooter(88, 88)}
        </div>
        <div className={`text-[#383F3A] ${bodyClassName}`}>
          {renderGroupedPageBlocks(measureBlocks, true)}
        </div>
      </div>

      {/* Rendered 8.5 x 11 paper sheets */}
      <div
        ref={stackRef}
        data-print-images-ready={printImagesState.ready ? 'true' : 'false'}
        data-print-images-resampled={String(printImagesState.resampled)}
        className="history-print-letter-stack flex flex-col items-center gap-6"
      >
        {renderedPages.map((pageUnitIds, pageIdx) => {
          const pageUnits = pageUnitIds
            .map((id) => unitById.get(id))
            .filter((u): u is PrintFlowUnit => Boolean(u));
          const pageNum = pageIdx + 1;
          const metrics = getLetterSheetMetrics(pageNum, {
            includeBleed: config.includeBleed,
            mirrorFacingPages: config.mirrorFacingPages,
          });
          const sheetStyle = {
            width: `${metrics.pageWidthIn}in`,
            height: `${metrics.pageHeightIn}in`,
            padding: `${metrics.padTopIn}in ${metrics.padRightIn}in ${metrics.padBottomIn}in ${metrics.padLeftIn}in`,
            boxSizing: 'border-box',
            '--sheet-w': `${metrics.pageWidthIn}in`,
            '--sheet-h': `${metrics.pageHeightIn}in`,
            '--sheet-print-h': `${metrics.printHeightIn}in`,
            '--sheet-pad-top': `${metrics.padTopIn}in`,
            '--sheet-pad-right': `${metrics.padRightIn}in`,
            '--sheet-pad-bottom': `${metrics.padBottomIn}in`,
            '--sheet-pad-left': `${metrics.padLeftIn}in`,
          } as React.CSSProperties;
          if (padEvenVerso && pageIdx === renderedPages.length - 1 && pageUnits.length === 0) {
            return (
              <article
                key={pageNum}
                data-page-number={pageNum}
                data-page-role="blank-verso"
                data-bleed={config.includeBleed ? 'true' : 'false'}
                data-side={metrics.isRecto ? 'right' : 'left'}
                aria-label="Blank verso page"
                className="history-print-document history-print-letter-sheet relative flex flex-col overflow-hidden rounded-sm border border-[#D8D0C2] bg-white shadow-lg"
                style={sheetStyle}
              >
                <div className="min-h-0 flex-1" aria-hidden="true">
                  &nbsp;
                </div>
              </article>
            );
          }
          const coverUnit =
            pageUnits.length === 1 && pageUnits[0].kind === 'cover' ? pageUnits[0] : null;

          if (coverUnit) {
            return (
              <article
                key={pageNum}
                data-page-number={pageNum}
                data-page-role="cover"
                data-bleed={config.includeBleed ? 'true' : 'false'}
                data-side={metrics.isRecto ? 'right' : 'left'}
                className="history-print-document history-print-letter-sheet relative flex flex-col overflow-hidden rounded-sm border border-[#D8D0C2] bg-white shadow-lg"
                style={sheetStyle}
              >
                <div className="history-print-cover flex min-h-0 flex-1 flex-col items-center justify-center px-6 pb-[0.9in] text-center">
                  <h1 className="max-w-[6in] font-display text-[36px] font-bold leading-[1.18] tracking-tight text-[#1E2420] text-balance">
                    {coverUnit.title}
                  </h1>
                  {coverUnit.intro && (
                    <>
                      <div
                        aria-hidden="true"
                        className="my-7 w-20 border-t border-[#C7BEB0]"
                      />
                      <div className="max-w-[5.3in] font-display text-[17px] font-medium leading-[1.68] text-[#4E5650]">
                        {coverUnit.intro}
                      </div>
                    </>
                  )}
                </div>
              </article>
            );
          }

          const pageBlocks = groupUnitsForRendering(pageUnits);

          return (
            <article
              key={pageNum}
              data-page-number={pageNum}
              data-bleed={config.includeBleed ? 'true' : 'false'}
              data-side={metrics.isRecto ? 'right' : 'left'}
              className="history-print-document history-print-letter-sheet relative flex flex-col overflow-hidden rounded-sm border border-[#D8D0C2] bg-white shadow-lg"
              style={sheetStyle}
            >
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
