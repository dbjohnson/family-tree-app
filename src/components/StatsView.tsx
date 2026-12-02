import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  History,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Search,
  Unlink,
  Users,
} from 'lucide-react';
import type { FamilyTreeData } from '../types/familyTree.ts';
import { computeTreeStats } from '../lib/relationships.ts';
import { validateTreeDates } from '../lib/normalize.ts';
import {
  computeSeedEdits,
  type SeedBaseline,
  type SeedEditCategory,
  type SeedFieldChange,
} from '../lib/seedDiff.ts';

interface StatsViewProps {
  data: FamilyTreeData;
  seedBaseline?: SeedBaseline | null;
  seedBaselineLoading?: boolean;
  onSelectPerson: (personId: string) => void;
  onFocusInTree: (personId: string) => void;
}

const INITIAL_EDITS_SHOWN = 15;

const CATEGORY_META: Record<
  SeedEditCategory,
  { label: string; badgeClass: string }
> = {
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

export const StatsView: React.FC<StatsViewProps> = ({
  data,
  seedBaseline,
  seedBaselineLoading = false,
  onSelectPerson,
  onFocusInTree,
}) => {
  const stats = useMemo(() => computeTreeStats(data), [data]);
  const dateIssues = useMemo(() => validateTreeDates(data), [data]);
  const seedEdits = useMemo(
    () => (seedBaseline ? computeSeedEdits(seedBaseline, data) : null),
    [seedBaseline, data],
  );
  const [editCategory, setEditCategory] = useState<'all' | SeedEditCategory>('all');
  const [editQuery, setEditQuery] = useState('');
  const [showAllEdits, setShowAllEdits] = useState(false);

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

  const visibleEdits =
    showAllEdits || editQuery.trim().length > 0 || editCategory !== 'all'
      ? filteredEdits
      : filteredEdits.slice(0, INITIAL_EDITS_SHOWN);

  const maxSurname = stats.topSurnames[0]?.count || 1;
  const maxPlace = stats.topPlaces[0]?.count || 1;

  return (
    <div className="h-full overflow-y-auto bg-[#F6F2EA] p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#1E2420]">Archive Overview</h1>
          <p className="mt-0.5 text-xs text-[#6B736D]">
            Unpacked from <span className="font-mono-code">{data.meta.sourceFile}</span> · Last saved{' '}
            {new Date(data.meta.updatedAt).toLocaleString()}
          </p>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard
            icon={Users}
            label="Individuals"
            value={String(stats.totalPeople)}
            sub={`${stats.livingCount} living · ${stats.deceasedCount} deceased`}
          />
          <StatCard
            icon={Calendar}
            label="Time Span"
            value={
              stats.earliestBirthYear && stats.latestBirthYear
                ? `${stats.earliestBirthYear}–${stats.latestBirthYear}`
                : '—'
            }
            sub={stats.earliestPerson ? `Earliest: ${stats.earliestPerson.fullName}` : ''}
          />
          <StatCard
            icon={ImageIcon}
            label="Media Files"
            value={String(stats.totalMedia)}
            sub={`${stats.photoCount} photos/scans · ${stats.documentCount} docs`}
          />
          <StatCard
            icon={BookOpen}
            label="Families & Sources"
            value={`${stats.totalFamilies} / ${stats.totalSources}`}
            sub="Families / Cited sources"
          />
        </div>

        {/* Edits from Seed */}
        <section className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-[#2C5B46]" />
                <h2 className="font-display text-xl font-bold text-[#1E2420]">
                  Edits{seedEdits ? ` (${seedEdits.totalCount})` : ''}
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-[#6B736D]">
                Factual edits and additions compared against{' '}
                <span className="font-mono-code">{seedEdits?.sourceFile || data.meta.sourceFile}</span>{' '}
                (media excluded).
              </p>
            </div>

            {seedEdits && seedEdits.totalCount > 0 && (
              <div className="relative w-full sm:w-56">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#7D847E]" />
                <input
                  type="search"
                  value={editQuery}
                  onChange={(e) => setEditQuery(e.target.value)}
                  placeholder="Filter edits..."
                  className="h-8 w-full rounded-lg border border-[#DDD5C7] bg-[#FAF6EE] pr-2.5 pl-8 text-xs text-[#1E2420] placeholder:text-[#868D88] focus:border-[#2C5B46] focus:outline-none"
                />
              </div>
            )}
          </div>

          {seedBaselineLoading ? (
            <div className="mt-3 flex items-center gap-2 text-xs text-[#6B736D]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2C5B46]" />
              <span>Comparing archive against seed file...</span>
            </div>
          ) : !seedEdits ? (
            <div className="mt-3 text-xs text-[#6B736D]">
              No seed GEDCOM baseline is available for this archive.
            </div>
          ) : seedEdits.totalCount === 0 ? (
            <div className="mt-3 text-xs font-medium text-[#2C5B46]">
              No factual edits or additions from the seed file yet.
            </div>
          ) : (
            <>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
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
                <div className="mt-3 text-xs text-[#6B736D]">
                  No edits match "{editQuery.trim()}".
                </div>
              ) : (
                <div className="mt-3 space-y-2">
                  {visibleEdits.map((entry) => {
                    const badge = CATEGORY_META[entry.category];
                    return (
                      <div
                        key={entry.id}
                        className="rounded-xl border border-[#EAE2D4] bg-[#FAF6EE]/60 px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span
                              className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${badge.badgeClass}`}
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

              {editCategory === 'all' &&
                editQuery.trim().length === 0 &&
                filteredEdits.length > INITIAL_EDITS_SHOWN && (
                  <div className="mt-3 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setShowAllEdits((v) => !v)}
                      className="rounded-lg border border-[#DDD5C7] bg-[#FAF6EE] px-3 py-1.5 text-xs font-medium text-[#2C5B46] transition hover:bg-[#EFE9DC]"
                    >
                      {showAllEdits
                        ? `Show first ${INITIAL_EDITS_SHOWN}`
                        : `Show all ${filteredEdits.length} edits`}
                    </button>
                  </div>
                )}
            </>
          )}
        </section>

        {/* Surnames + Places */}
        <div className="grid gap-5 md:grid-cols-2">
          <section className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
            <h2 className="font-display text-xl font-bold text-[#1E2420]">Top Surnames</h2>
            <div className="mt-3 space-y-2">
              {stats.topSurnames.map((row) => (
                <div key={row.surname} className="flex items-center gap-3 text-xs">
                  <span className="w-28 truncate font-medium text-[#2E3631]">{row.surname}</span>
                  <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-[#EFE9DC]">
                    <div
                      style={{ width: `${(row.count / maxSurname) * 100}%` }}
                      className="h-full rounded-full bg-[#2C5B46]"
                    />
                  </div>
                  <span className="w-8 text-right font-mono-code text-[#646D67]">{row.count}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-[#B36841]" />
              <h2 className="font-display text-xl font-bold text-[#1E2420]">Most Frequent Places</h2>
            </div>
            <div className="mt-3 space-y-2">
              {stats.topPlaces.map((row) => (
                <div key={row.place} className="flex items-center gap-3 text-xs">
                  <span className="w-44 truncate font-medium text-[#2E3631]" title={row.place}>
                    {row.place}
                  </span>
                  <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-[#EFE9DC]">
                    <div
                      style={{ width: `${(row.count / maxPlace) * 100}%` }}
                      className="h-full rounded-full bg-[#B36841]"
                    />
                  </div>
                  <span className="w-8 text-right font-mono-code text-[#646D67]">{row.count}</span>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Births by Century */}
        <section className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
          <h2 className="font-display text-xl font-bold text-[#1E2420]">Births by Century</h2>
          <div className="mt-3 flex flex-wrap gap-3">
            {stats.centuryCounts.map((c) => (
              <div
                key={c.label}
                className="min-w-[100px] flex-1 rounded-xl border border-[#EAE2D4] bg-[#FAF6EE] px-4 py-3 text-center"
              >
                <div className="font-mono-code text-xs font-semibold text-[#646D67]">{c.label}</div>
                <div className="mt-1 font-display text-2xl font-bold text-[#1E2420]">{c.count}</div>
              </div>
            ))}
          </div>
        </section>

        {/* Date & Chronology Validation */}
        <section className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-[#2C5B46]" />
            <h2 className="font-display text-xl font-bold text-[#1E2420]">
              Date &amp; Chronology Validation ({dateIssues.length})
            </h2>
          </div>
          {dateIssues.length === 0 ? (
            <div className="mt-2 text-xs font-medium text-[#2C5B46]">
              All dates follow GEDCOM 5.5.1 format with no chronological conflicts.
            </div>
          ) : (
            <div className="mt-3 space-y-2">
              {dateIssues.map((issue, idx) => (
                <div
                  key={idx}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                    issue.severity === 'error'
                      ? 'border-red-200 bg-red-50/70 text-red-950'
                      : 'border-amber-200 bg-amber-50/70 text-amber-950'
                  }`}
                >
                  <div>
                    <span className="font-semibold">{issue.subject}:</span>{' '}
                    <span>{issue.message}</span>
                  </div>
                  {issue.personId && (
                    <button
                      type="button"
                      onClick={() => onSelectPerson(issue.personId!)}
                      className="rounded-md border border-current/25 bg-white/80 px-2 py-0.5 text-[11px] font-medium hover:bg-white"
                    >
                      Inspect
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Data Health Checks: Disconnected Individuals */}
        <section className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <h2 className="font-display text-xl font-bold text-[#1E2420]">
              Unlinked Individuals ({stats.disconnectedPeople.length})
            </h2>
          </div>
          <p className="mt-1 text-xs text-[#6B736D]">
            These people are not yet connected by parent or spouse links to the main family tree. Click one to inspect and link them.
          </p>
          {stats.disconnectedPeople.length === 0 ? (
            <div className="mt-3 text-xs font-medium text-[#2C5B46]">
              Every individual in the archive is connected to the main tree.
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {stats.disconnectedPeople.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelectPerson(p.id);
                    onFocusInTree(p.id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-xs font-medium text-amber-950 transition hover:border-amber-400 hover:bg-amber-100"
                >
                  <Unlink className="h-3.5 w-3.5 text-amber-700" />
                  <span>{p.fullName}</span>
                </button>
              ))}
            </div>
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

const StatCard: React.FC<{
  icon: React.FC<{ className?: string }>;
  label: string;
  value: string;
  sub: string;
}> = ({ icon: Icon, label, value, sub }) => (
  <div className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-4 shadow-xs">
    <div className="flex items-center justify-between text-xs text-[#6B736D]">
      <span className="font-medium">{label}</span>
      <Icon className="h-4 w-4 text-[#2C5B46]" />
    </div>
    <div className="mt-1.5 font-display text-3xl font-bold text-[#1E2420]">{value}</div>
    {sub && <div className="mt-0.5 truncate text-[11px] text-[#7D847E]">{sub}</div>}
  </div>
);
