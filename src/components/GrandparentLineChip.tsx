import React from 'react';
import type { GrandparentalLine, GrandparentSlot } from '../lib/relationships.ts';

const LIGHT_SLOT_STYLES: Record<GrandparentSlot, string> = {
  'paternal-grandfather': 'border-[#C4DACD] bg-[#E8F1EC] text-[#23523D]',
  'paternal-grandmother': 'border-[#C4D7E4] bg-[#E8F0F5] text-[#2C5269]',
  'maternal-grandfather': 'border-[#E3CFAF] bg-[#F6EEE0] text-[#7A5120]',
  'maternal-grandmother': 'border-[#E4C7C3] bg-[#F6E9E7] text-[#844139]',
};

const SLOT_STYLES: Record<GrandparentSlot, string> = {
  'paternal-grandfather':
    'border-[#C4DACD] bg-[#E8F1EC] text-[#23523D] dark:border-[#345947] dark:bg-[#1E352A] dark:text-[#8FD1AE]',
  'paternal-grandmother':
    'border-[#C4D7E4] bg-[#E8F0F5] text-[#2C5269] dark:border-[#345368] dark:bg-[#1D303D] dark:text-[#92C6E4]',
  'maternal-grandfather':
    'border-[#E3CFAF] bg-[#F6EEE0] text-[#7A5120] dark:border-[#634C2C] dark:bg-[#382B1B] dark:text-[#E6C08A]',
  'maternal-grandmother':
    'border-[#E4C7C3] bg-[#F6E9E7] text-[#844139] dark:border-[#663A35] dark:bg-[#392220] dark:text-[#E5A59E]',
};

export const GrandparentLineChip: React.FC<{
  line: GrandparentalLine;
  compact?: boolean;
  forceLight?: boolean;
}> = ({ line, compact = false, forceLight = false }) => {
  return (
    <span
      title={`${line.label} grandparental line`}
      data-line-slot={line.slot}
      className={`grandparent-line-chip inline-flex items-center rounded-full border font-medium whitespace-nowrap ${
        forceLight ? LIGHT_SLOT_STYLES[line.slot] : SLOT_STYLES[line.slot]
      } ${compact ? 'px-1.5 py-0.2 text-[10px] leading-tight' : 'px-2 py-0.5 text-[11px] leading-tight'}`}
    >
      {line.label}
    </span>
  );
};

export const GrandparentLineChips: React.FC<{
  lines: GrandparentalLine[];
  compact?: boolean;
  forceLight?: boolean;
  omitWhenAllCount?: number;
}> = ({ lines, compact = false, forceLight = false, omitWhenAllCount }) => {
  if (lines.length === 0) return null;
  if (omitWhenAllCount && omitWhenAllCount >= 2 && lines.length >= omitWhenAllCount) {
    return null;
  }
  return (
    <>
      {lines.map((line) => (
        <GrandparentLineChip key={line.slot} line={line} compact={compact} forceLight={forceLight} />
      ))}
    </>
  );
};
