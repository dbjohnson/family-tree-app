import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  FileText,
  Focus,
  Image as ImageIcon,
  Search,
  Unlink,
  UserPlus,
} from 'lucide-react';
import type { FamilyTreeData } from '../types/familyTree.ts';
import { extractYear, formatShortPlace } from '../lib/dates.ts';
import {
  buildGrandparentalLineIndex,
  computeTreeStats,
  describeRelationship,
  type GrandparentSlot,
} from '../lib/relationships.ts';
import { getAllMediaForPerson, getPrimaryPortrait } from '../lib/treeOps.ts';
import type { PeopleFilterKind, PeopleSortKey } from '../lib/urlState.ts';
import { GrandparentLineChips } from './GrandparentLineChip.tsx';
import { PersonAvatar } from './PersonAvatar.tsx';

interface PeopleDirectoryProps {
  data: FamilyTreeData;
  selectedPersonId: string | null;
  search?: string;
  filter?: PeopleFilterKind;
  surnameFilter?: string;
  lineFilter?: GrandparentSlot | '';
  sortKey?: PeopleSortKey;
  sortAsc?: boolean;
  onChangeSearch?: (value: string) => void;
  onChangeFilter?: (value: PeopleFilterKind) => void;
  onChangeSurnameFilter?: (value: string) => void;
  onChangeLineFilter?: (value: GrandparentSlot | '') => void;
  onChangeSort?: (key: PeopleSortKey, asc: boolean) => void;
  onSelectPerson: (personId: string) => void;
  onFocusInTree: (personId: string) => void;
  onAddNewPerson: () => void;
}

type FilterKind = PeopleFilterKind;
type SortKey = PeopleSortKey;

export const PeopleDirectory: React.FC<PeopleDirectoryProps> = ({
  data,
  selectedPersonId,
  search: controlledSearch,
  filter: controlledFilter,
  surnameFilter: controlledSurnameFilter,
  lineFilter: controlledLineFilter,
  sortKey: controlledSortKey,
  sortAsc: controlledSortAsc,
  onChangeSearch,
  onChangeFilter,
  onChangeSurnameFilter,
  onChangeLineFilter,
  onChangeSort,
  onSelectPerson,
  onFocusInTree,
  onAddNewPerson,
}) => {
  const [localSearch, setLocalSearch] = useState('');
  const [localFilter, setLocalFilter] = useState<FilterKind>('all');
  const [localSurnameFilter, setLocalSurnameFilter] = useState('');
  const [localLineFilter, setLocalLineFilter] = useState<GrandparentSlot | ''>('');
  const [localSortKey, setLocalSortKey] = useState<SortKey>('name');
  const [localSortAsc, setLocalSortAsc] = useState(true);

  const search = controlledSearch ?? localSearch;
  const setSearch = onChangeSearch ?? setLocalSearch;
  const filter = controlledFilter ?? localFilter;
  const setFilter = onChangeFilter ?? setLocalFilter;
  const surnameFilter = controlledSurnameFilter ?? localSurnameFilter;
  const setSurnameFilter = onChangeSurnameFilter ?? setLocalSurnameFilter;
  const lineFilter = controlledLineFilter ?? localLineFilter;
  const setLineFilter = onChangeLineFilter ?? setLocalLineFilter;
  const sortKey = controlledSortKey ?? localSortKey;
  const sortAsc = controlledSortAsc ?? localSortAsc;

  const stats = useMemo(() => computeTreeStats(data), [data]);
  const disconnectedIds = useMemo(
    () => new Set(stats.disconnectedPeople.map((p) => p.id)),
    [stats.disconnectedPeople],
  );

  const mediaCounts = useMemo(() => {
    const map = new Map<string, { photos: number; docs: number }>();
    for (const p of Object.values(data.people)) {
      const items = getAllMediaForPerson(data, p.id);
      let photos = 0;
      let docs = 0;
      for (const it of items) {
        if (it.media.format === 'htm' || it.media.type === 'DOCUMENT') docs++;
        else photos++;
      }
      map.set(p.id, { photos, docs });
    }
    return map;
  }, [data]);

  const relationshipMap = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const p of Object.values(data.people)) {
      map.set(p.id, describeRelationship(data, data.meta.rootPersonId, p.id));
    }
    return map;
  }, [data]);

  const grandparentIndex = useMemo(
    () => buildGrandparentalLineIndex(data, data.meta.rootPersonId),
    [data],
  );

  const surnames = useMemo(() => {
    const set = new Set<string>();
    for (const p of Object.values(data.people)) {
      if (p.surname) set.add(p.surname);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [data.people]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = Object.values(data.people).filter((p) => {
      if (filter === 'living' && p.death?.deceased) return false;
      if (filter === 'deceased' && !p.death?.deceased) return false;
      if (filter === 'disconnected' && !disconnectedIds.has(p.id)) return false;
      if (filter === 'has_media') {
        const mc = mediaCounts.get(p.id);
        if (!mc || mc.photos + mc.docs === 0) return false;
      }
      if (surnameFilter && p.surname !== surnameFilter) return false;
      if (lineFilter) {
        const pLines = grandparentIndex.personLines.get(p.id) || [];
        if (!pLines.some((l) => l.slot === lineFilter)) return false;
      }
      if (q) {
        const nickFull = p.nickname ? `${p.nickname} ${p.surname}` : '';
        const hay = `${p.fullName} ${p.nickname || ''} ${nickFull} ${p.id} ${p.birth?.date || ''} ${p.birth?.place || ''} ${p.death?.date || ''} ${p.death?.place || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'name') {
        cmp = a.surname.localeCompare(b.surname) || a.givenName.localeCompare(b.givenName);
      } else if (sortKey === 'birth') {
        cmp = (extractYear(a.birth?.date) ?? 9999) - (extractYear(b.birth?.date) ?? 9999);
      } else {
        cmp = (extractYear(a.death?.date) ?? 9999) - (extractYear(b.death?.date) ?? 9999);
      }
      return sortAsc ? cmp : -cmp;
    });

    return list;
  }, [
    data.people,
    search,
    filter,
    surnameFilter,
    lineFilter,
    grandparentIndex,
    sortKey,
    sortAsc,
    disconnectedIds,
    mediaCounts,
  ]);

  const toggleSort = (key: SortKey) => {
    const nextAsc = sortKey === key ? !sortAsc : true;
    if (onChangeSort) {
      onChangeSort(key, nextAsc);
    } else {
      setLocalSortKey(key);
      setLocalSortAsc(nextAsc);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#F6F2EA]">
      {/* Filter Bar */}
      <div className="border-b border-[#E2DACB] bg-[#FAF6EE] px-3.5 py-3 sm:px-6 sm:py-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div>
            <h1 className="font-display text-xl font-bold text-[#1E2420] sm:text-2xl">People Directory</h1>
            <p className="text-xs text-[#6B736D]">
              Showing {filtered.length} of {stats.totalPeople} individuals
            </p>
          </div>
          <button
            type="button"
            onClick={onAddNewPerson}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2C5B46] px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#224837] sm:px-3.5 sm:py-2"
          >
            <UserPlus className="h-4 w-4" />
            Add Person
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2 sm:mt-3 sm:gap-2.5">
          <div className="flex min-w-0 flex-1 basis-full items-center gap-2 rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5 sm:min-w-[240px] sm:basis-auto">
            <Search className="h-4 w-4 shrink-0 text-[#7D847E]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by name, place, or year..."
              className="w-full bg-transparent text-base outline-none sm:text-xs"
            />
          </div>

          <select
            value={surnameFilter}
            onChange={(e) => setSurnameFilter(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs text-[#37403A] outline-none focus:border-[#2C5B46] sm:flex-none"
          >
            <option value="">All surnames ({surnames.length})</option>
            {surnames.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          {grandparentIndex.lines.length > 0 && (
            <select
              value={lineFilter}
              onChange={(e) => setLineFilter(e.target.value as GrandparentSlot | '')}
              className="min-w-0 flex-1 rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs text-[#37403A] outline-none focus:border-[#2C5B46] sm:flex-none"
            >
              <option value="">All lines</option>
              {grandparentIndex.lines.map((line) => (
                <option key={line.slot} value={line.slot}>
                  {line.label}
                </option>
              ))}
            </select>
          )}

          <div className="no-scrollbar flex max-w-full flex-nowrap gap-1 overflow-x-auto rounded-lg border border-[#DDD5C7] bg-white p-0.5 sm:flex-wrap sm:overflow-visible">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'living', label: `Living (${stats.livingCount})` },
                { id: 'deceased', label: `Deceased (${stats.deceasedCount})` },
                { id: 'has_media', label: 'With Media' },
                {
                  id: 'disconnected',
                  label: `Unlinked (${stats.disconnectedPeople.length})`,
                },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                  filter === f.id
                    ? 'bg-[#2C5B46] text-white'
                    : 'text-[#5A635D] hover:bg-[#F3EEE4]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Mobile Card List + Desktop Table */}
      <div className="min-h-0 flex-1 overflow-auto px-3 py-3 sm:px-6 sm:py-4">
        {/* Mobile Sort Row + Cards */}
        <div className="space-y-2 md:hidden">
          <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-[#646D67]">
            <span>Sort by:</span>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'name', label: 'Name' },
                  { id: 'birth', label: 'Born' },
                  { id: 'death', label: 'Died' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => toggleSort(s.id)}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                    sortKey === s.id
                      ? 'bg-[#2C5B46]/15 text-[#2C5B46]'
                      : 'text-[#5A635D] hover:bg-[#EFE9DC]'
                  }`}
                >
                  {s.label}
                  <ArrowUpDown className="h-2.5 w-2.5" />
                </button>
              ))}
            </div>
          </div>

          {filtered.map((p) => {
            const mc = mediaCounts.get(p.id);
            const primary = getPrimaryPortrait(data, p.id);
            const isSelected = selectedPersonId === p.id;
            const isUnlinked = disconnectedIds.has(p.id);
            const rel = relationshipMap.get(p.id);
            const bornText = [p.birth?.date, formatShortPlace(p.birth?.place)].filter(Boolean).join(' · ');
            const diedText = p.death?.deceased
              ? [p.death.date, formatShortPlace(p.death.place)].filter(Boolean).join(' · ') || 'Deceased'
              : 'Living';
            return (
              <div
                key={p.id}
                onClick={() => onSelectPerson(p.id)}
                className={`flex cursor-pointer items-start justify-between gap-2.5 rounded-xl border p-3 shadow-2xs transition ${
                  isSelected
                    ? 'border-[#2C5B46] bg-[#2C5B46]/10'
                    : 'border-[#DFD7C8] bg-[#FFFDF9] active:bg-[#FAF6EE]'
                }`}
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  {primary ? (
                    <PersonAvatar
                      photo={primary.photo}
                      crop={primary.crop}
                      alt={p.fullName}
                      className="mt-0.5 h-9 w-9 shrink-0 border border-[#D4CBB9]"
                    />
                  ) : (
                    <span
                      className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${
                        p.sex === 'M'
                          ? 'bg-[#486B80]'
                          : p.sex === 'F'
                            ? 'bg-[#A65B53]'
                            : 'bg-[#8D867A]'
                      }`}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13px] font-semibold text-[#1E2420]">{p.fullName}</span>
                      {p.nickname && (
                        <span className="rounded bg-[#2C5B46]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#2C5B46]">
                          "{p.nickname}"
                        </span>
                      )}
                      {isUnlinked && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                          <Unlink className="h-2.5 w-2.5" /> Unlinked
                        </span>
                      )}
                    </div>
                    {(rel || (grandparentIndex.personLines.get(p.id)?.length || 0) > 0) && (
                      <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-[#5D6660]">
                        {rel && <span>{rel}</span>}
                        <GrandparentLineChips
                          lines={grandparentIndex.personLines.get(p.id) || []}
                          compact
                        />
                      </div>
                    )}
                    <div className="mt-1 space-y-0.5 text-[11px] text-[#6B736D]">
                      {bornText && <div className="truncate">b. {bornText}</div>}
                      <div className="truncate">{p.death?.deceased ? `d. ${diedText}` : diedText}</div>
                    </div>
                    {mc && (mc.photos > 0 || mc.docs > 0) && (
                      <div className="mt-1.5 flex items-center gap-1.5">
                        {mc.photos > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[#EFE9DC] px-1.5 py-0.5 text-[10px] font-medium text-[#4A534D]">
                            <ImageIcon className="h-3 w-3" /> {mc.photos}
                          </span>
                        )}
                        {mc.docs > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[#F5ECE4] px-1.5 py-0.5 text-[10px] font-medium text-[#8C4D2D]">
                            <FileText className="h-3 w-3" /> {mc.docs}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  title="View in tree"
                  aria-label={`Focus ${p.fullName} in tree`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onFocusInTree(p.id);
                  }}
                  className="shrink-0 rounded-lg border border-[#DDD5C7] bg-white p-2 text-[#4E5751] active:border-[#2C5B46] active:text-[#2C5B46]"
                >
                  <Focus className="h-4 w-4" />
                </button>
              </div>
            );
          })}
          {filtered.length === 0 && (
            <div className="rounded-xl border border-[#DFD7C8] bg-[#FFFDF9] py-12 text-center text-sm text-[#7D847E]">
              No people match your filters.
            </div>
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden overflow-hidden rounded-xl border border-[#DFD7C8] bg-[#FFFDF9] shadow-xs md:block">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E7E0D3] bg-[#FAF6EE] text-[11px] font-semibold tracking-wider text-[#646D67] uppercase">
                <th className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center gap-1 hover:text-[#1E2420]"
                  >
                    Name <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-2.5">Relation to Root</th>
                <th className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('birth')}
                    className="inline-flex items-center gap-1 hover:text-[#1E2420]"
                  >
                    Born <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('death')}
                    className="inline-flex items-center gap-1 hover:text-[#1E2420]"
                  >
                    Died <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-2.5">Media</th>
                <th className="px-4 py-2.5 text-right">Tree</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE9DD]">
              {filtered.map((p) => {
                const mc = mediaCounts.get(p.id);
                const primary = getPrimaryPortrait(data, p.id);
                const isSelected = selectedPersonId === p.id;
                const isUnlinked = disconnectedIds.has(p.id);
                const rel = relationshipMap.get(p.id);
                return (
                  <tr
                    key={p.id}
                    onClick={() => onSelectPerson(p.id)}
                    className={`cursor-pointer transition ${
                      isSelected ? 'bg-[#2C5B46]/10' : 'hover:bg-[#FAF6EE]'
                    }`}
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        {primary ? (
                          <PersonAvatar
                            photo={primary.photo}
                            crop={primary.crop}
                            alt={p.fullName}
                            className="h-6 w-6 shrink-0 border border-[#D4CBB9]"
                          />
                        ) : (
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              p.sex === 'M'
                                ? 'bg-[#486B80]'
                                : p.sex === 'F'
                                  ? 'bg-[#A65B53]'
                                  : 'bg-[#8D867A]'
                            }`}
                          />
                        )}
                        <span className="font-semibold text-[#1E2420]">{p.fullName}</span>
                        {p.nickname && (
                          <span className="rounded bg-[#2C5B46]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#2C5B46]">
                            "{p.nickname}"
                          </span>
                        )}
                        {isUnlinked && (
                          <span
                            title="Not connected to the main family tree"
                            className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                          >
                            <Unlink className="h-2.5 w-2.5" /> Unlinked
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-[#5D6660]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{rel || '—'}</span>
                        <GrandparentLineChips
                          lines={grandparentIndex.personLines.get(p.id) || []}
                          compact
                        />
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="text-[#1E2420]">{p.birth?.date || '—'}</div>
                      {p.birth?.place && (
                        <div className="max-w-[200px] truncate text-[11px] text-[#7D847E]">
                          {formatShortPlace(p.birth.place)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="text-[#1E2420]">
                        {p.death?.date || (p.death?.deceased ? 'Deceased' : 'Living')}
                      </div>
                      {p.death?.place && (
                        <div className="max-w-[200px] truncate text-[11px] text-[#7D847E]">
                          {formatShortPlace(p.death.place)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1.5">
                        {mc && mc.photos > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[#EFE9DC] px-1.5 py-0.5 text-[10px] font-medium text-[#4A534D]">
                            <ImageIcon className="h-3 w-3" /> {mc.photos}
                          </span>
                        )}
                        {mc && mc.docs > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[#F5ECE4] px-1.5 py-0.5 text-[10px] font-medium text-[#8C4D2D]">
                            <FileText className="h-3 w-3" /> {mc.docs}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        title="View in tree"
                        onClick={(e) => {
                          e.stopPropagation();
                          onFocusInTree(p.id);
                        }}
                        className="rounded-md border border-[#DDD5C7] bg-white p-1 text-[#4E5751] hover:border-[#2C5B46] hover:text-[#2C5B46]"
                      >
                        <Focus className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-sm text-[#7D847E]">
                    No people match your filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
