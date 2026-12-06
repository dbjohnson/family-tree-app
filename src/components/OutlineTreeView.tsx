import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Focus,
  Image as ImageIcon,
  Search,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import type { FamilyTreeData, Person } from '../types/familyTree.ts';
import { formatLifespan, formatShortPlace } from '../lib/dates.ts';
import { formatDisplayName } from '../lib/gedcom.ts';
import {
  formatAncestorRelation,
  formatDescendantRelation,
  getAncestorLineSlot,
  getGrandparentLegend,
  getParents,
  getSpouseFamilies,
  type AncestorLineSlot,
} from '../lib/treeLayout.ts';
import { getAllMediaForPerson, getPrimaryPortrait, type PrimaryPortrait } from '../lib/treeOps.ts';
import { PersonAvatar } from './PersonAvatar.tsx';
import { PersonHoverCard, usePersonHoverCard } from './PersonHoverCard.tsx';

interface OutlineTreeViewProps {
  data: FamilyTreeData;
  focusPersonId: string;
  selectedPersonId: string | null;
  ancestorDepth: number;
  descendantDepth: number;
  onSelectPerson: (personId: string) => void;
  onFocusPerson: (personId: string) => void;
  onAddMissingParent: (childId: string, role: 'father' | 'mother') => void;
}

type OutlineMode = 'ancestors' | 'descendants';

interface OutlineRow {
  rowKey: string;
  personId: string;
  depth: number;
  kind: 'ancestor' | 'descendant';
  relation: string;
  ahnen?: number;
  lineSlot?: AncestorLineSlot;
  spouseNames?: string[];
  hasChildren: boolean;
  isExpanded: boolean;
  missingFather?: boolean;
  missingMother?: boolean;
  matchesFilter: boolean;
}

const LINE_DOT: Partial<Record<AncestorLineSlot, string>> = {
  'paternal-grandfather': 'bg-[var(--mig-line-pat-gf)]',
  'paternal-grandmother': 'bg-[var(--mig-line-pat-gm)]',
  'maternal-grandfather': 'bg-[var(--mig-line-mat-gf)]',
  'maternal-grandmother': 'bg-[var(--mig-line-mat-gm)]',
};

const LINE_ROW_TINT: Record<AncestorLineSlot, string> = {
  focus: 'bg-[#FFFDF9] hover:bg-[#F5F0E6]/85 dark:bg-[#1C221F] dark:hover:bg-[#242D28]',
  paternal: 'bg-[#FFFDF9] hover:bg-[#F5F0E6]/85 dark:bg-[#1C221F] dark:hover:bg-[#242D28]',
  maternal: 'bg-[#FFFDF9] hover:bg-[#F5F0E6]/85 dark:bg-[#1C221F] dark:hover:bg-[#242D28]',
  'paternal-grandfather': 'bg-[#E5F0EA] hover:bg-[#D5E7DD] dark:bg-[#1B3126] dark:hover:bg-[#244233]',
  'paternal-grandmother': 'bg-[#E5EEF4] hover:bg-[#D4E4EE] dark:bg-[#1B2C38] dark:hover:bg-[#233A4A]',
  'maternal-grandfather': 'bg-[#F5ECDD] hover:bg-[#ECDEC5] dark:bg-[#34291A] dark:hover:bg-[#453622]',
  'maternal-grandmother': 'bg-[#F5E7E5] hover:bg-[#EDD8D4] dark:bg-[#37211F] dark:hover:bg-[#482B28]',
};

function initials(person: Person): string {
  const parts = [person.givenName.trim()[0], person.surname.trim()[0]].filter(Boolean);
  return (parts.join('') || '?').toUpperCase();
}

export const OutlineTreeView: React.FC<OutlineTreeViewProps> = ({
  data,
  focusPersonId,
  selectedPersonId,
  ancestorDepth,
  descendantDepth,
  onSelectPerson,
  onFocusPerson,
  onAddMissingParent,
}) => {
  const [mode, setMode] = useState<OutlineMode>('ancestors');
  const [query, setQuery] = useState('');
  const [allCollapsed, setAllCollapsed] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set());

  const {
    hoverTarget,
    showHoverCard,
    scheduleHideHoverCard,
    cancelHideHoverCard,
    hideHoverCardNow,
  } = usePersonHoverCard();

  useEffect(() => {
    setAllCollapsed(false);
    setExpandedKeys(new Set());
    setCollapsedKeys(new Set());
    hideHoverCardNow();
  }, [focusPersonId, ancestorDepth, descendantDepth, mode, hideHoverCardNow]);

  const normalizedQuery = query.trim().toLowerCase();

  const matchesPerson = (p: Person): boolean => {
    if (!normalizedQuery) return false;
    const hay = [
      p.fullName,
      formatDisplayName(p),
      p.nickname,
      p.nickname ? `${p.nickname} ${p.surname}` : undefined,
      p.birth?.place,
      p.death?.place,
      p.birth?.date,
      p.death?.date,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(normalizedQuery);
  };

  const { rows, totalMatchCount } = useMemo(() => {
    let matchCount = 0;
    if (!data.people[focusPersonId]) {
      return { rows: [] as OutlineRow[], totalMatchCount: 0 };
    }

    const walkAnc = (
      personId: string,
      depth: number,
      ahnen: number,
      visited: Set<string>,
    ): { rows: OutlineRow[]; hasMatch: boolean } => {
      const p = data.people[personId];
      if (!p) return { rows: [], hasMatch: false };
      const rowKey = `anc-${ahnen}-${personId}`;
      const { fatherId, motherId } = getParents(data, personId);
      const validFather = fatherId && !visited.has(fatherId) && data.people[fatherId] ? fatherId : undefined;
      const validMother = motherId && !visited.has(motherId) && data.people[motherId] ? motherId : undefined;
      const hasParents = Boolean(validFather || validMother);

      const defaultOpen = !allCollapsed && depth < ancestorDepth;
      const isExpanded =
        Boolean(normalizedQuery) ||
        (expandedKeys.has(rowKey) ? true : collapsedKeys.has(rowKey) ? false : defaultOpen);

      const selfMatch = matchesPerson(p);
      if (selfMatch) matchCount++;

      const childRows: OutlineRow[] = [];
      let childMatch = false;

      if (hasParents && (isExpanded || Boolean(normalizedQuery)) && depth < 12) {
        if (validFather) {
          const nextVisited = new Set(visited);
          nextVisited.add(validFather);
          const res = walkAnc(validFather, depth + 1, ahnen * 2, nextVisited);
          if (res.hasMatch) childMatch = true;
          childRows.push(...res.rows);
        }
        if (validMother) {
          const nextVisited = new Set(visited);
          nextVisited.add(validMother);
          const res = walkAnc(validMother, depth + 1, ahnen * 2 + 1, nextVisited);
          if (res.hasMatch) childMatch = true;
          childRows.push(...res.rows);
        }
      }

      if (normalizedQuery && !selfMatch && !childMatch) {
        return { rows: [], hasMatch: false };
      }

      const row: OutlineRow = {
        rowKey,
        personId,
        depth,
        kind: 'ancestor',
        relation: formatAncestorRelation(depth, ahnen, p.sex),
        ahnen,
        lineSlot: getAncestorLineSlot(ahnen),
        hasChildren: hasParents,
        isExpanded: hasParents && isExpanded,
        missingFather: !fatherId,
        missingMother: !motherId,
        matchesFilter: selfMatch,
      };

      return {
        rows: [row, ...(isExpanded ? childRows : [])],
        hasMatch: selfMatch || childMatch,
      };
    };

    const walkDesc = (
      personId: string,
      depth: number,
      pathKey: string,
      visited: Set<string>,
    ): { rows: OutlineRow[]; hasMatch: boolean } => {
      const p = data.people[personId];
      if (!p) return { rows: [], hasMatch: false };
      const rowKey = `desc-${pathKey}-${personId}`;
      const spFams = getSpouseFamilies(data, personId);
      const spouseNames = spFams
        .map((f) => {
          const sp = f.spouseId ? data.people[f.spouseId] : undefined;
          return sp ? formatDisplayName(sp) : undefined;
        })
        .filter((n): n is string => Boolean(n));

      const allKids: string[] = [];
      for (const f of spFams) {
        for (const cid of f.children) {
          if (!visited.has(cid) && data.people[cid]) {
            allKids.push(cid);
          }
        }
      }

      const hasKids = allKids.length > 0;
      const defaultOpen = !allCollapsed && depth < Math.max(1, descendantDepth);
      const isExpanded =
        Boolean(normalizedQuery) ||
        (expandedKeys.has(rowKey) ? true : collapsedKeys.has(rowKey) ? false : defaultOpen);

      const selfMatch = matchesPerson(p);
      if (selfMatch) matchCount++;

      const childRows: OutlineRow[] = [];
      let childMatch = false;

      if (hasKids && (isExpanded || Boolean(normalizedQuery)) && depth < 12) {
        allKids.forEach((cid, idx) => {
          const nextVisited = new Set(visited);
          nextVisited.add(cid);
          const res = walkDesc(cid, depth + 1, `${pathKey}.${idx}`, nextVisited);
          if (res.hasMatch) childMatch = true;
          childRows.push(...res.rows);
        });
      }

      if (normalizedQuery && !selfMatch && !childMatch) {
        return { rows: [], hasMatch: false };
      }

      const row: OutlineRow = {
        rowKey,
        personId,
        depth,
        kind: 'descendant',
        relation: formatDescendantRelation(depth, p.sex),
        spouseNames,
        hasChildren: hasKids,
        isExpanded: hasKids && isExpanded,
        matchesFilter: selfMatch,
      };

      return {
        rows: [row, ...(isExpanded ? childRows : [])],
        hasMatch: selfMatch || childMatch,
      };
    };

    const result =
      mode === 'ancestors'
        ? walkAnc(focusPersonId, 0, 1, new Set([focusPersonId])).rows
        : walkDesc(focusPersonId, 0, '0', new Set([focusPersonId])).rows;

    return { rows: result, totalMatchCount: matchCount };
  }, [data, focusPersonId, mode, ancestorDepth, descendantDepth, allCollapsed, expandedKeys, collapsedKeys, normalizedQuery]);

  const lineLegend = useMemo(() => getGrandparentLegend(data, focusPersonId), [data, focusPersonId]);

  const decorMap = useMemo(() => {
    const map = new Map<string, { portrait?: PrimaryPortrait; photos: number; docs: number }>();
    const ids = new Set<string>(rows.map((r) => r.personId));
    for (const id of ids) {
      const portrait = getPrimaryPortrait(data, id);
      const media = getAllMediaForPerson(data, id);
      let photos = 0;
      let docs = 0;
      for (const m of media) {
        if (m.media.format === 'htm' || m.media.format === 'html' || m.media.type === 'DOCUMENT') {
          docs++;
        } else {
          photos++;
        }
      }
      map.set(id, { portrait, photos, docs });
    }
    return map;
  }, [data, rows]);

  const toggleRow = (row: OutlineRow) => {
    if (!row.hasChildren) return;
    if (row.isExpanded) {
      setExpandedKeys((prev) => {
        const next = new Set(prev);
        next.delete(row.rowKey);
        return next;
      });
      setCollapsedKeys((prev) => new Set(prev).add(row.rowKey));
    } else {
      setCollapsedKeys((prev) => {
        const next = new Set(prev);
        next.delete(row.rowKey);
        return next;
      });
      setExpandedKeys((prev) => new Set(prev).add(row.rowKey));
    }
  };

  const expandAllVisible = () => {
    const next = new Set(expandedKeys);
    for (const r of rows) {
      if (r.hasChildren) next.add(r.rowKey);
    }
    setCollapsedKeys(new Set());
    setExpandedKeys(next);
  };

  const collapseAll = () => {
    setAllCollapsed(true);
    setExpandedKeys(new Set());
    setCollapsedKeys(new Set());
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden pt-14 pb-12">
      {/* Sub-bar: Ancestors / Descendants + Expand/Collapse + Filter */}
      <div
        data-canvas-ui="true"
        className="mx-3 mb-2 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/94 px-2 py-1 text-xs shadow-xs backdrop-blur-md">
          <div className="flex items-center gap-0.5 rounded-lg bg-[#F3EEE4] p-0.5">
            {(
              [
                { id: 'ancestors', label: 'Ancestors' },
                { id: 'descendants', label: 'Descendants' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`rounded-md px-2.5 py-0.5 text-[11px] font-medium transition ${
                  mode === opt.id
                    ? 'bg-[#2C5B46] text-white shadow-2xs'
                    : 'text-[#555E58] hover:text-[#1E2420]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="mx-0.5 h-3.5 w-px bg-[#E3DCCF]" />

          <button
            type="button"
            onClick={expandAllVisible}
            className="rounded-md px-2 py-0.5 text-[11px] font-medium text-[#4A534D] transition hover:bg-[#EFE9DC] hover:text-[#1E2420]"
          >
            Expand +1
          </button>
          <button
            type="button"
            onClick={collapseAll}
            className="rounded-md px-2 py-0.5 text-[11px] font-medium text-[#4A534D] transition hover:bg-[#EFE9DC] hover:text-[#1E2420]"
          >
            Collapse all
          </button>
        </div>

        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#7D847E]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter outline by name or place..."
            className="h-8 w-56 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/95 pr-7 pl-8 text-xs text-[#1E2420] placeholder-[#8A918B] shadow-xs outline-none focus:border-[#2C5B46] sm:w-64"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear filter"
              className="absolute right-2 rounded p-0.5 text-[#7D847E] hover:text-[#1E2420]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Archival Outline */}
      <div
        onScroll={hideHoverCardNow}
        className="mx-3 min-h-0 flex-1 overflow-y-auto rounded-xl border border-[#DED6C8] bg-[#FFFDF9] shadow-xs"
      >
        {rows.length > 0 ? (
          rows.map((row) => {
            const person = data.people[row.personId];
            if (!person) return null;
            const decor = decorMap.get(person.id);
            const isSelected = selectedPersonId === person.id;
            const displayName = formatDisplayName(person);
            const lifespan = formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased);
            const shortPlace = formatShortPlace(person.birth?.place || person.death?.place);
            const avatarBg =
              person.sex === 'M'
                ? 'bg-[#E8F0F4] text-[#35566B]'
                : person.sex === 'F'
                  ? 'bg-[#F6E9E7] text-[#8E4740]'
                  : 'bg-[#ECEAE4] text-[#5D5850]';

            const rowBg = isSelected
              ? 'bg-[#2C5B46]/12'
              : row.matchesFilter
                ? 'bg-[#FBF3E2]'
                : row.lineSlot
                  ? LINE_ROW_TINT[row.lineSlot]
                  : 'bg-[#FFFDF9] hover:bg-[#F5F0E6]/80';

            return (
              <div
                key={row.rowKey}
                onMouseEnter={(e) => showHoverCard(person.id, e.currentTarget, row.relation)}
                onMouseLeave={scheduleHideHoverCard}
                onClick={() => {
                  if (row.hasChildren) {
                    toggleRow(row);
                  } else if (person.id !== focusPersonId) {
                    hideHoverCardNow();
                    onFocusPerson(person.id);
                  }
                }}
                onDoubleClick={() => {
                  hideHoverCardNow();
                  onFocusPerson(person.id);
                }}
                style={{ paddingLeft: `${12 + row.depth * 24}px` }}
                className={`group relative flex cursor-pointer items-center gap-2.5 border-b border-[#EAE3D5]/80 py-2 pr-3 transition ${rowBg}`}
              >
                {/* Indentation vertical guide lines */}
                {row.depth > 0 &&
                  Array.from({ length: row.depth }, (_, lvl) => (
                    <span
                      key={lvl}
                      style={{ left: `${22 + lvl * 24}px` }}
                      className="pointer-events-none absolute top-0 bottom-0 w-px bg-[#E3DCCF]"
                    />
                  ))}

                {/* Expand/collapse chevron */}
                <button
                  type="button"
                  disabled={!row.hasChildren}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleRow(row);
                  }}
                  aria-label={row.isExpanded ? 'Collapse branch' : 'Expand branch'}
                  className={`relative z-10 flex h-5 w-5 shrink-0 items-center justify-center rounded-md transition ${
                    row.hasChildren
                      ? 'text-[#555E58] hover:bg-[#E7E0D2] hover:text-[#1E2420]'
                      : 'cursor-default opacity-25'
                  }`}
                >
                  {row.hasChildren ? (
                    row.isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-[#B5ADA0]" />
                  )}
                </button>

                {/* Generation Pill */}
                <span
                  title={`Generation ${row.depth}`}
                  className="flex shrink-0 items-center gap-1 rounded-md border border-[#DED6C8] bg-[#FFFDF9] px-1.5 py-0.5 font-mono-code text-[10px] font-medium text-[#5B645E]"
                >
                  {row.lineSlot && LINE_DOT[row.lineSlot] && (
                    <span className={`h-1.5 w-1.5 rounded-full ${LINE_DOT[row.lineSlot]}`} />
                  )}
                  G{row.depth}
                </span>

                {/* Avatar */}
                {decor?.portrait ? (
                  <PersonAvatar
                    photo={decor.portrait.photo}
                    crop={decor.portrait.crop}
                    alt={displayName}
                    className="h-7 w-7 shrink-0 border border-[#DED6C8]"
                  />
                ) : (
                  <div
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-display text-[11px] font-bold ${avatarBg}`}
                  >
                    {initials(person)}
                  </div>
                )}

                {/* Person Details */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="truncate text-[13px] font-semibold text-[#1E2420]">
                      {displayName}
                    </span>
                    <span className="text-[11px] font-medium text-[#2C5B46]">{row.relation}</span>
                    {lifespan && <span className="text-[11px] text-[#5B645E]">{lifespan}</span>}
                    {shortPlace && (
                      <span className="hidden truncate text-[11px] text-[#7D847E] md:inline">
                        · {shortPlace}
                      </span>
                    )}
                  </div>
                  {row.spouseNames && row.spouseNames.length > 0 && (
                    <div className="mt-0.5 truncate text-[11px] text-[#8E4A28]">
                      m. {row.spouseNames.join(' · ')}
                    </div>
                  )}
                </div>

                {/* Media Badges */}
                {decor && (decor.photos > 0 || decor.docs > 0) && (
                  <div className="hidden items-center gap-1 sm:flex">
                    {decor.photos > 0 && (
                      <span className="flex items-center gap-0.5 rounded bg-[#F1ECE2] px-1.5 py-0.5 text-[10px] font-medium text-[#5A635D]">
                        <ImageIcon className="h-2.5 w-2.5" />
                        {decor.photos}
                      </span>
                    )}
                    {decor.docs > 0 && (
                      <span className="flex items-center gap-0.5 rounded bg-[#F5ECE4] px-1.5 py-0.5 text-[10px] font-medium text-[#8C4D2D]">
                        <FileText className="h-2.5 w-2.5" />
                        {decor.docs}
                      </span>
                    )}
                  </div>
                )}

                {/* Inline Missing Parent Buttons (ancestor mode) */}
                {row.kind === 'ancestor' && (row.missingFather || row.missingMother) && (
                  <div className="hidden items-center gap-1 opacity-0 transition group-hover:opacity-100 md:flex">
                    {row.missingFather && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          hideHoverCardNow();
                          onAddMissingParent(person.id, 'father');
                        }}
                        className="flex items-center gap-0.5 rounded-md border border-dashed border-[#C7BEB0] bg-[#FFFDF9] px-1.5 py-0.5 text-[10px] font-medium text-[#555E58] hover:border-[#2C5B46] hover:text-[#2C5B46]"
                      >
                        <UserPlus className="h-2.5 w-2.5" />
                        Father
                      </button>
                    )}
                    {row.missingMother && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          hideHoverCardNow();
                          onAddMissingParent(person.id, 'mother');
                        }}
                        className="flex items-center gap-0.5 rounded-md border border-dashed border-[#C7BEB0] bg-[#FFFDF9] px-1.5 py-0.5 text-[10px] font-medium text-[#555E58] hover:border-[#2C5B46] hover:text-[#2C5B46]"
                      >
                        <UserPlus className="h-2.5 w-2.5" />
                        Mother
                      </button>
                    )}
                  </div>
                )}

                {/* Row Quick Actions: Profile + Center */}
                <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                  <button
                    type="button"
                    title={`Open profile for ${displayName}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      hideHoverCardNow();
                      onSelectPerson(person.id);
                    }}
                    className="rounded-md bg-[#FFFDF9] p-1 text-[#6C756F] ring-1 ring-[#DDD5C7] transition hover:bg-[#2C5B46] hover:text-white"
                  >
                    <User className="h-3.5 w-3.5" />
                  </button>
                  {person.id !== focusPersonId && (
                    <button
                      type="button"
                      title={`Center tree on ${displayName}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        hideHoverCardNow();
                        onFocusPerson(person.id);
                      }}
                      className="rounded-md bg-[#FFFDF9] p-1 text-[#6C756F] ring-1 ring-[#DDD5C7] transition hover:bg-[#2C5B46] hover:text-white"
                    >
                      <Focus className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        ) : (
          <div className="px-4 py-8 text-center text-xs text-[#7D847E]">
            No matching {mode} in this outline.
          </div>
        )}
      </div>

      {/* Bottom Floating Status Bar */}
      <div
        data-canvas-ui="true"
        className="pointer-events-none absolute right-3 bottom-3 left-3 z-20 flex items-center justify-between gap-2"
      >
        <div className="pointer-events-auto flex h-8 items-center gap-2.5 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/94 px-3 text-[11px] text-[#666E68] shadow-xs backdrop-blur-md">
          <span className="tabular-nums">
            Showing <strong className="font-semibold text-[#1E2420]">{rows.length}</strong> row
            {rows.length === 1 ? '' : 's'}
            {normalizedQuery ? ` (${totalMatchCount} match${totalMatchCount === 1 ? '' : 'es'})` : ''}
          </span>
          {mode === 'ancestors' && lineLegend.length > 0 && (
            <>
              <span className="hidden h-3 w-px bg-[#DFD7C8] sm:block" />
              <div
                className="hidden items-center gap-2.5 sm:flex"
                title="Grandparental lines (colors start at grandparents)"
              >
                {lineLegend.map((entry) => (
                  <span key={entry.slot} className="flex items-center gap-1 text-[10.5px] text-[#555E58]">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: entry.colorVar }}
                    />
                    {entry.label}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <PersonHoverCard
        data={data}
        target={hoverTarget}
        focusPersonId={focusPersonId}
        onMouseEnter={cancelHideHoverCard}
        onMouseLeave={scheduleHideHoverCard}
        onOpenProfile={(id) => {
          hideHoverCardNow();
          onSelectPerson(id);
        }}
        onFocusPerson={(id) => {
          hideHoverCardNow();
          onFocusPerson(id);
        }}
      />
    </div>
  );
};
