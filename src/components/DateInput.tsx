import React from 'react';
import { normalizeDate } from '../lib/normalize.ts';

interface DateInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  compact?: boolean;
}

export function isDateFieldValid(raw?: string): boolean {
  if (!raw || !raw.trim()) return true;
  return normalizeDate(raw).valid;
}

export const DateInput: React.FC<DateInputProps> = ({
  value,
  onChange,
  placeholder = 'e.g. 15 MAR 1974 or ABT 1850',
  className = '',
  compact = false,
}) => {
  const trimmed = value.trim();
  const check = trimmed ? normalizeDate(trimmed) : { value: '', valid: true };
  const hasError = Boolean(trimmed && !check.valid);
  const willNormalize = Boolean(trimmed && check.valid && check.value !== trimmed);

  return (
    <div className={className}>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => {
          if (willNormalize) {
            onChange(check.value);
          }
        }}
        placeholder={placeholder}
        aria-invalid={hasError}
        className={`w-full rounded-lg border bg-white outline-none transition ${
          compact ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5 text-xs'
        } ${
          hasError
            ? 'border-red-400 bg-red-50/40 text-red-900 focus:border-red-500'
            : 'border-[#D8D0C2] text-[#1E2420] focus:border-[#2C5B46]'
        }`}
      />
      {hasError && (
        <div className="mt-1 text-[10px] font-medium text-red-600">
          {check.error || 'Use a valid date (e.g. 15 MAR 1974, ABT 1850, 1974-03-15, or BET 1850 AND 1860)'}
        </div>
      )}
      {willNormalize && (
        <div className="mt-0.5 text-[10px] text-[#2C5B46]">
          Saves as <span className="font-mono-code font-semibold">{check.value}</span>
        </div>
      )}
    </div>
  );
};
