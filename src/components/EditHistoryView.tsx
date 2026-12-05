import React, { useMemo, useState } from 'react';
import { Clock, History, Loader2, Search, User } from 'lucide-react';
import type {
  ChangeActionKind,
  ChangeLogDetail,
  FamilyTreeData,
} from '../types/familyTree.ts';
import { summarizeContributors } from '../lib/changeLog.ts';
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

const SEED_CATEGORY_META: Record<SeedEditCategory, { label: string; badgeClass: string }> = {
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

const ACTION_META: Record<ChangeActionKind, { label: string; badgeClass: string }> = {
  added: {
    label: 'Added',
    badgeClass: 'bg-[#2C5B46] text-white',
  },
  edited: {
    label: 'Edited',
    badgeClass: 'bg-[#2C5B46]/12 text-[#2C5B46]',
  },
  uploaded: {
    label: 'Uploaded',
    badgeClass: 'bg-[#F5ECE4] text-[#8C4D2D]',
  },
  removed: {
    label: 'Removed',
    badgeClass: 'bg-[#EFE9DC] text-[#5B645E]',
  },
};

const ENTITY_LABEL: Record<string, string> = {
  person: 'Person',
  family: 'Family',
  media: 'Media',
  source: 'Source',
};

function formatChangeTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export const EditHistoryView: React.FC<EditHistoryViewProps> = ({
  data,
  seedBaseline,
  seedBaselineLoading = false,
  onSelectPerson,
  onFocusInTree,
}) => {
  const changeLog = useMemo(
    () => [...(data.changeLog || [])].sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
    [data.changeLog],
  );
  const contributors = useMemo(() => summarizeContributors(data.changeLog), [data.changeLog]);

  const seedEdits = useMemo(
    () => (seedBaseline ? computeSeedEdits(seedBaseline, data) : null),
    [seedBaseline, data],
  );

  const [viewMode, setViewMode] = useState<'activity' | 'seed'>(() =>
    (data.changeLog?.length || 0) > 0 ? 'activity' : 'seed',
  );
  const [selectedAuthor, setSelectedAuthor] = useState<string>('all');
  const [activityAction, setActivityAction] = useState<'all' | ChangeActionKind>('all');
  const [editCategory, setEditCategory] = useState<'all' | SeedEditCategory>('all');
  const [editQuery, setEditQuery] = useState('');

  // Map entity IDs to known contributor names for cross-referencing the seed diff view
  const contributorsByEntity = useMemo(() => {
    const map = new Map<string, string[]>();
    const add = (key: string, author?: string) => {
      if (!author) return;
      const list = map.get(key) || [];
      if (!list.includes(author)) {
        list.push(author);
        map.set(key, list);
      }
    };
    for (const p of Object.values(data.people)) {
      add(`person:${p.id}`, p.addedBy);
      add(`person:${p.id}`, p.changedBy);
    }
    for (const f of Object.values(data.families)) {
      add(`family:${f.id}`, f.changedBy);
    }
    for (const entry of data.changeLog || []) {
      add(`${entry.entityKind}:${entry.entityId}`, entry.author);
    }
    return map;
  }, [data.people, data.families, data.changeLog]);

  const actionCounts = useMemo(() => {
    const counts: Record<ChangeActionKind, number> = {
      added: 0,
      edited: 0,
      uploaded: 0,
      removed: 0,
    };
    for (const entry of changeLog) {
      if (selectedAuthor !== 'all' && entry.author !== selectedAuthor) continue;
      counts[entry.action] = (counts[entry.action] || 0) + 1;
    }
    return counts;
  }, [changeLog, selectedAuthor]);

  const filteredActivity = useMemo(() => {
    const q = editQuery.trim().toLowerCase();
    return changeLog.filter((entry) => {
      if (selectedAuthor !== 'all' && entry.author !== selectedAuthor) return false;
      if (activityAction !== 'all' && entry.action !== activityAction) return false;
      if (!q) return true;
      if (
        entry.author.toLowerCase().includes(q) ||
        entry.title.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q)
      ) {
        return true;
      }
      return Boolean(
        entry.changes?.some(
          (c) =>
            c.field.toLowerCase().includes(q) ||
            (c.before || '').toLowerCase().includes(q) ||
            (c.after || '').toLowerCase().includes(q),
        ),
      );
    });
  }, [changeLog, selectedAuthor, activityAction, editQuery]);

  const filteredSeedEdits = useMemo(() => {
    if (!seedEdits) return [];
    const q = editQuery.trim().toLowerCase();
    return seedEdits.entries.filter((entry) => {
      if (editCategory !== 'all' && entry.category !== editCategory) return false;
      if (!q) return true;
      if (entry.title.toLowerCase().includes(q)) return true;
      const entityKey =
        entry.entityKind === 'person' && entry.personId
          ? `person:${entry.personId}`
          : entry.familyId
            ? `family:${entry.familyId}`
            : '';
      const authors = entityKey ? contributorsByEntity.get(entityKey) || [] : [];
      if (authors.some((a) => a.toLowerCase().includes(q))) return true;
      return entry.changes.some(
        (c) =>
          c.field.toLowerCase().includes(q) ||
          (c.before || '').toLowerCase().includes(q) ||
          (c.after || '').toLowerCase().includes(q),
      );
    });
  }, [seedEdits, editCategory, editQuery, contributorsByEntity]);

  const effectiveView: 'activity' | 'seed' =
    viewMode === 'seed' && !seedBaselineLoading && !seedEdits ? 'activity' : viewMode;

  return (
    <div className="h-full overflow-y-auto bg-[#F6F2EA] p-6">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <History className="h-5 w-5 text-[#2C5B46]" />
              <h1 className="font-display text-3xl font-bold text-[#1E2420]">Edit History</h1>
            </div>
            <p className="mt-0.5 text-xs text-[#6B736D]">
              {effectiveView === 'activity'
                ? 'Tracked additions, edits, and media uploads credited by contributor.'
                : (
                  <>
                    Factual edits and additions compared against{' '}
                    <span className="font-mono-code">
                      {seedEdits?.sourceFile || data.meta.sourceFile}
                    </span>{' '}
                    (media excluded).
                  </>
                )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-[#DDD5C7] bg-[#FAF6EE] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('activity')}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                  effectiveView === 'activity'
                    ? 'bg-[#2C5B46] text-white shadow-2xs'
                    : 'text-[#4E5751] hover:text-[#1E2420]'
                }`}
              >
                Activity Log{' '}
                <span className={effectiveView === 'activity' ? 'opacity-80' : 'text-[#7D847E]'}>
                  ({changeLog.length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('seed')}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                  effectiveView === 'seed'
                    ? 'bg-[#2C5B46] text-white shadow-2xs'
                    : 'text-[#4E5751] hover:text-[#1E2420]'
                }`}
              >
                vs. Seed File
                {seedEdits ? (
                  <span className={effectiveView === 'seed' ? 'opacity-80' : 'text-[#7D847E]'}>
                    {' '}({seedEdits.totalCount})
                  </span>
                ) : null}
              </button>
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#7D847E]" />
              <input
                type="search"
                value={editQuery}
                onChange={(e) => setEditQuery(e.target.value)}
                placeholder="Filter edits or contributor..."
                className="h-8 w-full rounded-lg border border-[#DDD5C7] bg-[#FFFDF9] pr-2.5 pl-8 text-xs text-[#1E2420] placeholder:text-[#868D88] focus:border-[#2C5B46] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* ================= ACTIVITY LOG VIEW ================= */}
        {effectiveView === 'activity' && (
          <section className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
            {changeLog.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#6B736D]">
                No attributed edits recorded yet. When anyone adds a person, updates details, or
                uploads media, their name and changes will appear here.
              </div>
            ) : (
              <>
                {/* Contributor Credit Bar */}
                {contributors.length > 0 && (
                  <div className="mb-4 rounded-xl border border-[#EAE2D4] bg-[#FAF6EE]/70 p-3">
                    <div className="mb-2 text-[10px] font-semibold tracking-wider text-[#6B736D] uppercase">
                      Contributors ({contributors.length})
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedAuthor('all')}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                          selectedAuthor === 'all'
                            ? 'bg-[#2C5B46] text-white shadow-2xs'
                            : 'border border-[#DDD5C7] bg-[#FFFDF9] text-[#4A534D] hover:border-[#2C5B46] hover:text-[#2C5B46]'
                        }`}
                      >
                        All contributors
                        <span className={selectedAuthor === 'all' ? 'opacity-80' : 'text-[#7D847E]'}>
                          ({changeLog.length})
                        </span>
                      </button>
                      {contributors.map((c) => {
                        const active = selectedAuthor === c.author;
                        return (
                          <button
                            key={c.author}
                            type="button"
                            onClick={() =>
                              setSelectedAuthor((prev) => (prev === c.author ? 'all' : c.author))
                            }
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                              active
                                ? 'bg-[#2C5B46] text-white shadow-2xs'
                                : 'border border-[#DDD5C7] bg-[#FFFDF9] text-[#4A534D] hover:border-[#2C5B46] hover:text-[#2C5B46]'
                            }`}
                          >
                            <User className="h-3 w-3 shrink-0" />
                            <span>{c.author}</span>
                            <span className={active ? 'opacity-80' : 'text-[#7D847E]'}>
                              ({c.total})
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Action Category Filter */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      {
                        id: 'all',
                        label: 'All',
                        count:
                          selectedAuthor === 'all'
                            ? changeLog.length
                            : changeLog.filter((e) => e.author === selectedAuthor).length,
                      },
                      { id: 'added', label: 'Added', count: actionCounts.added },
                      { id: 'edited', label: 'Edited', count: actionCounts.edited },
                      { id: 'uploaded', label: 'Uploaded', count: actionCounts.uploaded },
                      { id: 'removed', label: 'Removed', count: actionCounts.removed },
                    ] as const
                  )
                    .filter((tab) => tab.id === 'all' || tab.count > 0)
                    .map((tab) => {
                      const active = activityAction === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setActivityAction(tab.id)}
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

                {filteredActivity.length === 0 ? (
                  <div className="mt-4 text-xs text-[#6B736D]">
                    No tracked edits match the current filter.
                  </div>
                ) : (
                  <div className="mt-4 space-y-2">
                    {filteredActivity.map((entry) => {
                      const badge = ACTION_META[entry.action];
                      const canJumpPerson = Boolean(
                        entry.personId && data.people[entry.personId],
                      );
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
                              {entry.entityKind !== 'person' && (
                                <span className="shrink-0 rounded border border-[#DDD5C7] bg-[#FFFDF9] px-1.5 py-0.5 text-[10px] font-medium text-[#5B645E]">
                                  {ENTITY_LABEL[entry.entityKind] || entry.entityKind}
                                </span>
                              )}
                              {canJumpPerson ? (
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
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedAuthor((prev) =>
                                    prev === entry.author ? 'all' : entry.author,
                                  )
                                }
                                title={`Filter edits by ${entry.author}`}
                                className="inline-flex items-center gap-1 rounded-full bg-[#2C5B46]/10 px-2 py-0.5 text-[10.5px] font-medium text-[#2C5B46] transition hover:bg-[#2C5B46]/20"
                              >
                                <User className="h-2.5 w-2.5 shrink-0" />
                                {entry.author}
                              </button>
                              <span className="inline-flex items-center gap-1 text-[10.5px] text-[#7A827C]">
                                <Clock className="h-2.5 w-2.5 shrink-0" />
                                {formatChangeTimestamp(entry.timestamp)}
                              </span>
                            </div>

                            {canJumpPerson && (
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

                          <div className="mt-1 text-[11px] text-[#5B645E]">{entry.summary}</div>

                          {entry.changes && entry.changes.length > 0 && (
                            <ul className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-[#4A534D]">
                              {entry.changes.map((ch, idx) => (
                                <EditChangeRow key={idx} change={ch} />
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* ================= SEED BASELINE DIFF VIEW ================= */}
        {effectiveView === 'seed' && (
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

                {filteredSeedEdits.length === 0 ? (
                  <div className="mt-4 text-xs text-[#6B736D]">
                    No edits match &quot;{editQuery.trim()}&quot;.
                  </div>
                ) : (
                  <div className="mt-4 space-y-2">
                    {filteredSeedEdits.map((entry) => {
                      const badge = SEED_CATEGORY_META[entry.category];
                      const entityKey =
                        entry.entityKind === 'person' && entry.personId
                          ? `person:${entry.personId}`
                          : entry.familyId
                            ? `family:${entry.familyId}`
                            : '';
                      const authors = entityKey ? contributorsByEntity.get(entityKey) || [] : [];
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
                              {authors.map((author) => (
                                <span
                                  key={author}
                                  className="inline-flex items-center gap-1 rounded-full bg-[#2C5B46]/10 px-2 py-0.5 text-[10.5px] font-medium text-[#2C5B46]"
                                >
                                  <User className="h-2.5 w-2.5 shrink-0" />
                                  {author}
                                </span>
                              ))}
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
        )}
      </div>
    </div>
  );
};

const EditChangeRow: React.FC<{ change: SeedFieldChange | ChangeLogDetail }> = ({ change }) => (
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
