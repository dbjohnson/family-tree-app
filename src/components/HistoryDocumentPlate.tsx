import React from 'react';
import { ZoomIn } from 'lucide-react';
import type { HistoryDocumentItem, HistoryDocumentPlateSpec } from '../lib/historyDocuments.ts';
import type { GrandparentalLine } from '../lib/relationships.ts';
import { formatMediaUrl } from '../lib/dates.ts';
import { GrandparentLineChips } from './GrandparentLineChip.tsx';

interface HistoryDocumentPlateProps {
  spec: HistoryDocumentPlateSpec;
  lines?: GrandparentalLine[];
  totalLineCount?: number;
  printable?: boolean;
  onOpenMediaById?: (mediaId: string) => void;
}

function getSingleWidthClass(layout?: HistoryDocumentItem['layout']): string {
  if (layout === 'portrait') return 'mx-auto max-w-[420px]';
  if (layout === 'medium') return 'mx-auto max-w-[600px]';
  return 'w-full';
}

export const HistoryDocumentPlate: React.FC<HistoryDocumentPlateProps> = ({
  spec,
  lines = [],
  totalLineCount,
  printable = false,
  onOpenMediaById,
}) => {
  const canInspect = !printable && Boolean(onOpenMediaById);
  const isMulti = spec.items.length > 1;
  const isPair = isMulti && spec.multiLayout === 'pair';

  const renderItem = (item: HistoryDocumentItem) => {
    const src = formatMediaUrl(item.file);
    const widthClass = isMulti ? 'w-full' : getSingleWidthClass(item.layout);

    const imgEl = (
      <img
        src={src}
        alt={item.alt}
        loading={printable ? 'eager' : 'lazy'}
        decoding={printable ? 'sync' : 'async'}
        className={`block h-auto w-full rounded border border-[#D8D0C2] bg-white object-contain shadow-2xs ${
          isPair ? 'max-h-[300px]' : ''
        }`}
      />
    );

    return (
      <div key={`${spec.id}-${item.mediaId}-${item.file}`} className={widthClass}>
        {isMulti && (
          <div className="mb-1 text-[10.5px] font-semibold text-[#4A4338] dark:text-[#C4BCB0]">
            {item.label}
          </div>
        )}
        {canInspect ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenMediaById?.(item.mediaId);
            }}
            title={`Open full archival scan: ${item.label}`}
            className="group relative block w-full cursor-pointer overflow-hidden rounded text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2C5B46]"
          >
            {imgEl}
            <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-[var(--plate-header-bg)]/90 px-2 py-1 text-[10px] font-medium text-[#FAF6EE] opacity-0 shadow-sm transition group-hover:opacity-100">
              <ZoomIn className="h-3 w-3" />
              Inspect scan
            </span>
          </button>
        ) : (
          imgEl
        )}
      </div>
    );
  };

  const showLineChips =
    lines.length > 0 && !(totalLineCount && totalLineCount >= 2 && lines.length >= totalLineCount);

  return (
    <figure className="history-print-doc my-3.5 overflow-hidden rounded-xl border border-[#D8D0C2] bg-[#FAF6EE] shadow-sm dark:border-[#343C37] dark:bg-[#19201C]">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--plate-header-bg)] px-3.5 py-2">
        <span className="text-[10px] font-bold tracking-[0.14em] text-[var(--plate-header-accent)] uppercase">
          {spec.tag}
        </span>
        {(showLineChips || canInspect) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {showLineChips && (
              <GrandparentLineChips
                lines={lines}
                compact
                forceLight={printable}
                omitWhenAllCount={totalLineCount}
              />
            )}
            {canInspect && (
              <span className="text-[10px] text-[#C5C0B6]">Click scan to inspect</span>
            )}
          </div>
        )}
      </div>

      <div className="history-print-doc-mat bg-[#F2ECE0] p-2.5 sm:p-3 dark:bg-[#232A26]">
        {isPair ? (
          <div className="grid grid-cols-1 items-start gap-2.5 sm:grid-cols-2">
            {spec.items.map(renderItem)}
          </div>
        ) : isMulti ? (
          <div className="space-y-3">{spec.items.map(renderItem)}</div>
        ) : (
          renderItem(spec.items[0])
        )}
      </div>

      <figcaption className="border-t border-[#DFD7C8] bg-[#FAF8F4] px-3.5 py-2.5 dark:border-[#2F3934] dark:bg-[#1B221E]">
        <div className="font-display text-[14px] font-bold leading-snug text-[#1E2420]">
          {spec.title}
        </div>
        <p className="mt-0.5 text-[11.5px] leading-relaxed text-[#4E5751]">{spec.caption}</p>
      </figcaption>
    </figure>
  );
};
