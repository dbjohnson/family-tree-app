import React, { useEffect, useState } from 'react';
import { UserCheck, X } from 'lucide-react';
import { normalizeContributorName } from '../lib/contributor.ts';

interface ContributorNameModalProps {
  initialName?: string;
  mode: 'first-edit' | 'change';
  onSubmit: (name: string) => void;
  onCancel: () => void;
}

export const ContributorNameModal: React.FC<ContributorNameModalProps> = ({
  initialName = '',
  mode,
  onSubmit,
  onCancel,
}) => {
  const [value, setValue] = useState(initialName);
  const cleaned = normalizeContributorName(value);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onCancel]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cleaned) return;
    onSubmit(cleaned);
  };

  return (
    <div
      onClick={onCancel}
      className="fixed inset-0 z-[65] flex items-center justify-center bg-[#181C19]/55 p-4 backdrop-blur-xs"
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="contributor-modal-title"
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-2xl border border-[#DDD5C7] bg-[#FFFDF9] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E7E0D3] bg-[#FAF6EE] px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#2C5B46] text-white shadow-2xs">
              <UserCheck className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="contributor-modal-title"
                className="font-display text-xl font-bold leading-tight text-[#1E2420]"
              >
                {mode === 'change' ? 'Change your name' : 'Enter your name before editing'}
              </h2>
              <p className="mt-0.5 text-xs text-[#6B736D]">
                {mode === 'change'
                  ? 'Future additions and edits from this browser will be credited to this name.'
                  : 'We use your name to track and credit your additions and edits in the tree.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="shrink-0 rounded-lg p-1 text-[#6B736D] transition hover:bg-[#ECE5D8] hover:text-[#1E2420]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div>
            <label
              htmlFor="contributor-name-input"
              className="block text-xs font-semibold text-[#4E5751]"
            >
              Your name
            </label>
            <input
              id="contributor-name-input"
              type="text"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="e.g. Jane Smith"
              autoComplete="name"
              autoFocus
              maxLength={80}
              className="mt-1.5 w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-2 text-sm text-[#1E2420] outline-none focus:border-[#2C5B46]"
            />
            <p className="mt-1.5 text-[11px] text-[#7A827C]">
              Saved in this browser so you only need to enter it once. You can change it anytime from the top bar.
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-[#D8D0C2] bg-white px-3.5 py-1.5 text-xs font-medium text-[#4E5751] transition hover:bg-[#F5F0E6]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!cleaned}
              className="rounded-lg bg-[#2C5B46] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[#224837] disabled:opacity-45"
            >
              {mode === 'change' ? 'Save Name' : 'Continue'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
