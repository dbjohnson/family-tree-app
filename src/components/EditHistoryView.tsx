import React, { useMemo, useState } from 'react';
import { History, Loader2, Search } from 'lucide-react';
import type { FamilyTreeData } from '../types/familyTree.ts';
import {
  computeSeedEdits,
  type SeedBaseline,
  type SeedEditCategory,
  type SeedFieldChange,
} from '../lib/seedDiff.ts';

interface EditHistoryViewProps {
  data: FamilyTreeData;
  seedBaseline?: SeedBaseline | null;
  seedBaselineLoading?: boolean;
  onSelectPerson: (personId: string) => void;
  onFocusInTree: (personId: string) => void;
}

const CATEGORY_META: Record<SeedEditCategory, { label: string; badgeClass: string }> = {
  added: {
    label: 'Added',
    badgeClass: 'bg-[#2C5B46] text-white',
  },
  edited: {
    label: 'Edited',
    badgeClass: 'bg-[#2C5B46]/12 text-[#2C5B46]',
  },
  family: {
    label: 'Family',
    badgeClass: 'bg-[#F5ECE4] text-[#8C4D2D]',
  },
  removed: {
    label: 'Removed',
    badgeClass: 'bg-[#EFE9DC] text-[#5B645E]',
  },
};

export const EditHistoryView: React.FC<EditHistoryViewProps> = ({
  data,
  seedBaseline,
  seedBaselineLoading = false,
  onSelectPerson,
  onFocusInTree,
}) => {
  const seedEdits = useMemo(
    () => (seedBaseline ? computeSeedEdits(seedBaseline, data) : null),
    [seedBaseline, data],
  );
  const [editCategory, setEditCategory] = useState<'all' | SeedEditCategory>('all');
  const [editQuery, setEditQuery] = useState('');

  const filteredEdits = useMemo(() => {
    if (!seedEdits) return [];
    const q = editQuery.trim().toLowerCase();
    return seedEdits.entries.filter((entry) => {
      if (editCategory !== 'all' && entry.category !== editCategory) return false;
      if (!q) return true;
      if (entry.title.toLowerCase().includes(q)) return true;
      return entry.changes.some(
        (c) =>
          c.field.toLowerCase().includes(q) ||
          (c.before || '').toLowerCase().includes(q) ||
          (c.after || '').toLowerCase().includes(q),
      );
    });
  }, [seedEdits, editCategory, editQuery]);

  return (
    <div className="h-full overflow-y-auto bg-[#F6F2EA] p-6">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <History className="h-5 w-5 text-[#2C5B46]" />
              <h1 className="font-display text-3xl font-bold text-[#1E2420]">
                Edit History{seedEdits ? ` (${seedEdits.totalCount})` : ''}
              </h1>
            </div>
            <p className="mt-0.5 text-xs text-[#6B736D]">
              Factual edits and additions compared against{' '}
              <span className="font-mono-code">
                {seedEdits?.sourceFile || data.meta.sourceFile}
              </span>{' '}
              (media excluded).
            </p>
          </div>

          {seedEdits && seedEdits.totalCount > 0 && (
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#7D847E]" />
              <input
                type="search"
                value={editQuery}
                onChange={(e) => setEditQuery(e.target.value)}
                placeholder="Filter edits..."
                className="h-8 w-full rounded-lg border border-[#DDD5C7] bg-[#FFFDF9] pr-2.5 pl-8 text-xs text-[#1E2420] placeholder:text-[#868D88] focus:border-[#2C5B46] focus:outline-none"
              />
            </div>
          )}
        </div>

        <section className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
          {seedBaselineLoading ? (
            <div className="flex items-center gap-2 text-xs text-[#6B736D]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2C5B46]" />
              <span>Comparing archive against seed file...</span>
            </div>
          ) : !seedEdits ? (
            <div className="text-xs text-[#6B736D]">
              No seed GEDCOM baseline is available for this archive.
            </div>
          ) : seedEdits.totalCount === 0 ? (
            <div className="text-xs font-medium text-[#2C5B46]">
              No factual edits or additions from the seed file yet.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'All', count: seedEdits.totalCount },
                    { id: 'added', label: 'Added', count: seedEdits.counts.added },
                    { id: 'edited', label: 'People', count: seedEdits.counts.edited },
                    { id: 'family', label: 'Families', count: seedEdits.counts.family },
                    { id: 'removed', label: 'Removed', count: seedEdits.counts.removed },
                  ] as const
                )
                  .filter((tab) => tab.id === 'all' || tab.count > 0)
                  .map((tab) => {
                    const active = editCategory === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setEditCategory(tab.id)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                          active
                            ? 'bg-[#2C5B46] text-white shadow-2xs'
                            : 'bg-[#F3EEE4] text-[#4A534D] hover:bg-[#EFE9DC] hover:text-[#1E2420]'
                        }`}
                      >
                        {tab.label}{' '}
                        <span className={active ? 'opacity-80' : 'text-[#7D847E]'}>
                          ({tab.count})
                        </span>
                      </button>
                    );
                  })}
              </div>

              {filteredEdits.length === 0 ? (
                <div className="mt-4 text-xs text-[#6B736D]">
                  No edits match &quot;{editQuery.trim()}&quot;.
                </div>
              ) : (
                <div className="mt-4 space-y-2">
                  {filteredEdits.map((entry) => {
                    const badge = CATEGORY_META[entry.category];
                    return (
                      <div
                        key={entry.id}
                        className="rounded-xl border border-[#EAE2D4] bg-[#FAF6EE]/60 px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span
                              className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase ${badge.badgeClass}`}
                            >
                              {badge.label}
                            </span>
                            {entry.personId ? (
                              <button
                                type="button"
                                onClick={() => onSelectPerson(entry.personId!)}
                                className="truncate font-semibold text-[#1E2420] hover:text-[#2C5B46] hover:underline"
                              >
                                {entry.title}
                              </button>
                            ) : (
                              <span className="truncate font-semibold text-[#1E2420]">
                                {entry.title}
                              </span>
                            )}
                            {entry.subtitle && (
                              <span className="text-[11px] text-[#6B736D]">{entry.subtitle}</span>
                            )}
                          </div>

                          {entry.personId && (
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onSelectPerson(entry.personId!)}
                                className="rounded-md border border-[#DDD5C7] bg-[#FFFDF9] px-2 py-0.5 text-[11px] font-medium text-[#4A534D] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
                              >
                                Inspect
                              </button>
                              <button
                                type="button"
                                onClick={() => onFocusInTree(entry.personId!)}
                                className="rounded-md border border-[#DDD5C7] bg-[#FFFDF9] px-2 py-0.5 text-[11px] font-medium text-[#4A534D] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
                              >
                                Tree
                              </button>
                            </div>
                          )}
                        </div>

                        <ul className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-[#4A534D]">
                          {entry.changes.map((ch, idx) => (
                            <EditChangeRow key={idx} change={ch} />
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
};

const EditChangeRow: React.FC<{ change: SeedFieldChange }> = ({ change }) => (
  <li className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
    <span className="font-medium text-[#2E3631]">{change.field}:</span>
    {change.kind === 'added' && (
      <span className="font-medium text-[#2C5B46]">+ {change.after}</span>
    )}
    {change.kind === 'removed' && (
      <span className="text-[#7D847E] line-through">{change.before}</span>
    )}
    {change.kind === 'changed' && (
      <>
        <span className="text-[#7D847E] line-through">{change.before}</span>
        <span className="text-[#868D88]">to</span>
        <span className="font-medium text-[#1E2420]">{change.after}</span>
      </>
    )}
  </li>
);
