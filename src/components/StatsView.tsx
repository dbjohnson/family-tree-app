import React, { useMemo } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  Image as ImageIcon,
  MapPin,
  Unlink,
  Users,
} from 'lucide-react';
import type { FamilyTreeData } from '../types/familyTree.ts';
import { computeTreeStats } from '../lib/relationships.ts';
import { validateTreeDates } from '../lib/normalize.ts';

interface StatsViewProps {
  data: FamilyTreeData;
  onSelectPerson: (personId: string) => void;
  onFocusInTree: (personId: string) => void;
}

export const StatsView: React.FC<StatsViewProps> = ({
  data,
  onSelectPerson,
  onFocusInTree,
}) => {
  const stats = useMemo(() => computeTreeStats(data), [data]);
  const dateIssues = useMemo(() => validateTreeDates(data), [data]);

  const maxSurname = stats.topSurnames[0]?.count || 1;
  const maxPlace = stats.topPlaces[0]?.count || 1;

  return (
    <div className="h-full overflow-y-auto bg-[#F6F2EA] p-3.5 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-5 sm:space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#1E2420] sm:text-3xl">Archive Overview</h1>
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
                  <span className="w-28 shrink-0 truncate font-medium text-[#2E3631] sm:w-44" title={row.place}>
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
