export const LETTER_WIDTH_IN = 8.5;
export const LETTER_HEIGHT_IN = 11;
export const LETTER_MARGIN_TOP_IN = 0.6;
export const LETTER_MARGIN_BOTTOM_IN = 0.55;
export const LETTER_MARGIN_X_IN = 0.65;
export const BOOK_BLEED_IN = 0.125;
export const LETTER_BOOK_INNER_MARGIN_IN = 0.75;
export const LETTER_BOOK_OUTER_MARGIN_IN = 0.55;
export const LETTER_CONTENT_WIDTH_IN = LETTER_WIDTH_IN - LETTER_MARGIN_X_IN * 2;
export const CSS_PX_PER_IN = 96;

export interface LetterSheetOptions {
  includeBleed?: boolean;
  mirrorFacingPages?: boolean;
}

export interface LetterSheetMetrics {
  pageWidthIn: number;
  pageHeightIn: number;
  printHeightIn: number;
  bleedIn: number;
  padTopIn: number;
  padRightIn: number;
  padBottomIn: number;
  padLeftIn: number;
  isRecto: boolean;
}

/**
 * Compute exact physical sheet dimensions and margins for 8.5 x 11 Letter pages,
 * supporting optional 0.125 in print bleed (8.75 x 11.25 in) and mirrored facing-page
 * binding gutters (0.75 in inner, 0.55 in outer) without altering the 7.20 in content width.
 */
export function getLetterSheetMetrics(
  pageNum: number,
  options?: LetterSheetOptions,
): LetterSheetMetrics {
  const bleedIn = options?.includeBleed ? BOOK_BLEED_IN : 0;
  const isRecto = pageNum % 2 === 1;
  const marginLeftIn = options?.mirrorFacingPages
    ? isRecto
      ? LETTER_BOOK_INNER_MARGIN_IN
      : LETTER_BOOK_OUTER_MARGIN_IN
    : LETTER_MARGIN_X_IN;
  const marginRightIn = options?.mirrorFacingPages
    ? isRecto
      ? LETTER_BOOK_OUTER_MARGIN_IN
      : LETTER_BOOK_INNER_MARGIN_IN
    : LETTER_MARGIN_X_IN;
  const pageWidthIn = Number((LETTER_WIDTH_IN + bleedIn * 2).toFixed(4));
  const pageHeightIn = Number((LETTER_HEIGHT_IN + bleedIn * 2).toFixed(4));

  return {
    pageWidthIn,
    pageHeightIn,
    printHeightIn: Number((pageHeightIn - 0.02).toFixed(4)),
    bleedIn,
    padTopIn: Number((LETTER_MARGIN_TOP_IN + bleedIn).toFixed(4)),
    padRightIn: Number((marginRightIn + bleedIn).toFixed(4)),
    padBottomIn: Number((LETTER_MARGIN_BOTTOM_IN + bleedIn).toFixed(4)),
    padLeftIn: Number((marginLeftIn + bleedIn).toFixed(4)),
    isRecto,
  };
}

export interface PaginatableItem {
  id: string;
  /** Measured vertical height in CSS pixels */
  height: number;
  /** Vertical gap before this item when it is not the first item on a page */
  gapBefore?: number;
  /** Keep this item (e.g. a heading) together with the next item on the same page */
  keepWithNext?: boolean;
  /** Force a page break immediately after placing this item */
  pageBreakAfter?: boolean;
  /** Omit horizontal dividers at the very top or very bottom of a page */
  isDivider?: boolean;
  /** Table of contents target key whose 1-based page number should be recorded */
  tocKey?: string;
  /** Group ID for splittable tables so continuation pages account for a repeated <thead> */
  tableGroupId?: string;
  /** Height of the table's <thead> + border frame when a table starts or continues on a page */
  tableHeaderHeight?: number;
}

export interface PaginateOptions {
  /** Available body height on page 1 (after title header and footer) in CSS pixels */
  firstPageBodyHeight: number;
  /** Available body height on pages 2+ (after running header and footer) in CSS pixels */
  otherPageBodyHeight: number;
  /** Default vertical gap between consecutive items on the same page in CSS pixels */
  defaultGap?: number;
}

export interface PaginatedResult {
  /** Ordered pages, each containing the ordered item IDs placed on that page */
  pages: string[][];
  /** 1-based page number for every item with a `tocKey` */
  pageByTocKey: Record<string, number>;
}

/**
 * Pack measured flow items into fixed-height 8.5 x 11 pages.
 * Keeps headings attached to their following content, omits stray dividers at page boundaries,
 * accounts for repeated table headers across page breaks, and records exact 1-based TOC page numbers.
 */
export function paginateFlowItems(
  items: PaginatableItem[],
  options: PaginateOptions,
): PaginatedResult {
  const firstCap = Math.max(100, options.firstPageBodyHeight);
  const otherCap = Math.max(100, options.otherPageBodyHeight);
  const defaultGap = options.defaultGap ?? 0;

  const pages: string[][] = [];
  const pageByTocKey: Record<string, number> = {};

  interface PlacedEntry {
    id: string;
    isDivider?: boolean;
    tableGroupId?: string;
    tocKey?: string;
  }

  let currentPage: PlacedEntry[] = [];
  let usedHeight = 0;

  const pageCapacity = (pageIdx: number): number => (pageIdx === 0 ? firstCap : otherCap);

  const flushCurrentPage = () => {
    while (currentPage.length > 0 && currentPage[currentPage.length - 1].isDivider) {
      currentPage.pop();
    }
    if (currentPage.length > 0) {
      const pageNum = pages.length + 1;
      for (const entry of currentPage) {
        if (entry.tocKey) {
          pageByTocKey[entry.tocKey] = pageNum;
        }
      }
      pages.push(currentPage.map((e) => e.id));
    }
    currentPage = [];
    usedHeight = 0;
  };

  const itemCostOnPage = (
    item: PaginatableItem,
    prevEntry: PlacedEntry | undefined,
  ): number => {
    const gap = prevEntry ? (item.gapBefore ?? defaultGap) : 0;
    const needsTableHeader =
      Boolean(item.tableGroupId) && prevEntry?.tableGroupId !== item.tableGroupId;
    const headerCost = needsTableHeader ? (item.tableHeaderHeight ?? 0) : 0;
    return gap + headerCost + Math.max(0, item.height);
  };

  const computeKeepChainHeight = (
    startIdx: number,
    prevEntry: PlacedEntry | undefined,
  ): number => {
    let total = 0;
    let prev = prevEntry;
    let idx = startIdx;
    while (idx < items.length) {
      const cur = items[idx];
      total += itemCostOnPage(cur, prev);
      prev = {
        id: cur.id,
        isDivider: cur.isDivider,
        tableGroupId: cur.tableGroupId,
        tocKey: cur.tocKey,
      };
      if (!cur.keepWithNext) break;
      idx++;
    }
    return total;
  };

  for (let i = 0; i < items.length; i++) {
    const item = items[i];

    // Never begin a page with a horizontal rule
    if (item.isDivider && currentPage.length === 0) {
      continue;
    }

    const capacity = pageCapacity(pages.length);
    const prevEntry = currentPage[currentPage.length - 1];

    // Prevent orphaned headings by checking whether the heading + its next item fit
    if (item.keepWithNext && currentPage.length > 0 && i + 1 < items.length) {
      const chainCostCurrent = computeKeepChainHeight(i, prevEntry);
      const chainCostFresh = computeKeepChainHeight(i, undefined);
      if (usedHeight + chainCostCurrent > capacity && chainCostFresh <= otherCap) {
        flushCurrentPage();
      }
    }

    let freshPrev: PlacedEntry | undefined = currentPage[currentPage.length - 1];
    let cost = itemCostOnPage(item, freshPrev);

    if (currentPage.length > 0 && usedHeight + cost > pageCapacity(pages.length)) {
      flushCurrentPage();
      if (item.isDivider) {
        continue;
      }
      freshPrev = undefined;
      cost = itemCostOnPage(item, freshPrev);
    }

    currentPage.push({
      id: item.id,
      isDivider: item.isDivider,
      tableGroupId: item.tableGroupId,
      tocKey: item.tocKey,
    });
    usedHeight += cost;

    if (item.pageBreakAfter) {
      flushCurrentPage();
    }
  }

  flushCurrentPage();

  if (pages.length === 0) {
    pages.push([]);
  }

  return { pages, pageByTocKey };
}
