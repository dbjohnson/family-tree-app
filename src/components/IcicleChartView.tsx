import React, { useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'lucide-react';
import type { FamilyTreeData, Person } from '../types/familyTree.ts';
import { formatLifespan, formatShortPlace } from '../lib/dates.ts';
import { formatDisplayName } from '../lib/gedcom.ts';
import {
  classifySpouses,
  formatAncestorRelation,
  formatDescendantRelation,
  getAncestorLineSlot,
  getGrandparentLegend,
  getGroupedSiblings,
  getParents,
  getSpouseFamilies,
  type AncestorLineSlot,
  type ClassifiedSpouse,
} from '../lib/treeLayout.ts';
import { getPrimaryPortrait, type PrimaryPortrait } from '../lib/treeOps.ts';
import { PersonAvatar } from './PersonAvatar.tsx';
import { PersonHoverCard, usePersonHoverCard } from './PersonHoverCard.tsx';

interface IcicleChartViewProps {
  data: FamilyTreeData;
  focusPersonId: string;
  selectedPersonId: string | null;
  ancestorDepth: number;
  descendantDepth: number;
  onSelectPerson: (personId: string) => void;
  onFocusPerson: (personId: string) => void;
}

interface AncCell {
  kind: 'ancestor';
  key: string;
  ahnen: number;
  gen: number;
  topPct: number;
  heightPct: number;
  personId: string;
  lineSlot: AncestorLineSlot;
}

interface DescCell {
  kind: 'descendant';
  key: string;
  pathKey: string;
  gen: number;
  topPct: number;
  heightPct: number;
  personId: string;
}

interface PackedAncNode {
  ahnen: number;
  gen: number;
  personId: string;
  father?: PackedAncNode;
  mother?: PackedAncNode;
  weight: number;
}

interface PackedDescNode {
  pathKey: string;
  gen: number;
  personId: string;
  children: PackedDescNode[];
  weight: number;
}

function buildPackedAncestors(
  data: FamilyTreeData,
  personId: string,
  ahnen: number,
  gen: number,
  maxDepth: number,
  visited: Set<string>,
): PackedAncNode {
  if (gen >= maxDepth) {
    return { ahnen, gen, personId, weight: 1 };
  }
  const { fatherId, motherId } = getParents(data, personId);
  let father: PackedAncNode | undefined;
  let mother: PackedAncNode | undefined;

  if (fatherId && !visited.has(fatherId) && data.people[fatherId]) {
    const next = new Set(visited);
    next.add(fatherId);
    father = buildPackedAncestors(data, fatherId, ahnen * 2, gen + 1, maxDepth, next);
  }
  if (motherId && !visited.has(motherId) && data.people[motherId]) {
    const next = new Set(visited);
    next.add(motherId);
    mother = buildPackedAncestors(data, motherId, ahnen * 2 + 1, gen + 1, maxDepth, next);
  }

  const weight = (father?.weight ?? 0) + (mother?.weight ?? 0) || 1;
  return { ahnen, gen, personId, father, mother, weight };
}

function flattenPackedAncestors(node: PackedAncNode, topPct: number, heightPct: number, out: AncCell[]): void {
  if (node.gen > 0) {
    out.push({
      kind: 'ancestor',
      key: `anc-${node.ahnen}`,
      ahnen: node.ahnen,
      gen: node.gen,
      topPct,
      heightPct,
      personId: node.personId,
      lineSlot: getAncestorLineSlot(node.ahnen),
    });
  }
  const parents = [node.father, node.mother].filter((x): x is PackedAncNode => Boolean(x));
  if (parents.length === 0) return;
  const totalWeight = parents.reduce((sum, p) => sum + p.weight, 0);
  let cursor = topPct;
  for (const parent of parents) {
    const slice = (heightPct * parent.weight) / totalWeight;
    flattenPackedAncestors(parent, cursor, slice, out);
    cursor += slice;
  }
}

function buildPackedDescendants(
  data: FamilyTreeData,
  personId: string,
  pathKey: string,
  gen: number,
  maxDepth: number,
  visited: Set<string>,
): PackedDescNode {
  if (gen >= maxDepth) {
    return { pathKey, gen, personId, children: [], weight: 1 };
  }
  const spFams = getSpouseFamilies(data, personId);
  const childIds: string[] = [];
  const seen = new Set<string>();
  for (const fam of spFams) {
    for (const cid of fam.children) {
      if (!visited.has(cid) && !seen.has(cid) && data.people[cid]) {
        seen.add(cid);
        childIds.push(cid);
      }
    }
  }
  const children: PackedDescNode[] = childIds.map((cid, idx) => {
    const next = new Set(visited);
    next.add(cid);
    return buildPackedDescendants(data, cid, `${pathKey}.${idx}`, gen + 1, maxDepth, next);
  });
  const weight = children.reduce((sum, c) => sum + c.weight, 0) || 1;
  return { pathKey, gen, personId, children, weight };
}

function flattenPackedDescendants(node: PackedDescNode, topPct: number, heightPct: number, out: DescCell[]): void {
  if (node.gen > 0) {
    out.push({
      kind: 'descendant',
      key: `desc-${node.pathKey}`,
      pathKey: node.pathKey,
      gen: node.gen,
      topPct,
      heightPct,
      personId: node.personId,
    });
  }
  if (node.children.length === 0) return;
  const totalWeight = node.children.reduce((sum, c) => sum + c.weight, 0);
  let cursor = topPct;
  for (const child of node.children) {
    const slice = (heightPct * child.weight) / totalWeight;
    flattenPackedDescendants(child, cursor, slice, out);
    cursor += slice;
  }
}

function getLineFillClasses(lineSlot: AncestorLineSlot | 'descendant'): string {
  switch (lineSlot) {
    case 'paternal-grandfather':
      return 'bg-[#E5F0EA] hover:bg-[#D1E5DA] dark:bg-[#1B3126] dark:hover:bg-[#244233]';
    case 'paternal-grandmother':
      return 'bg-[#E5EEF4] hover:bg-[#D0E2EE] dark:bg-[#1B2C38] dark:hover:bg-[#233A4A]';
    case 'maternal-grandfather':
      return 'bg-[#F5ECDD] hover:bg-[#EBDCBF] dark:bg-[#34291A] dark:hover:bg-[#453622]';
    case 'maternal-grandmother':
      return 'bg-[#F5E7E5] hover:bg-[#ECD5D1] dark:bg-[#37211F] dark:hover:bg-[#482B28]';
    case 'descendant':
      return 'bg-[#F2EFE8] hover:bg-[#E7E2D6] dark:bg-[#202623] dark:hover:bg-[#2A322E]';
    default:
      return 'bg-[#FFFDF9] hover:bg-[#F3EEE4] dark:bg-[#1F2622] dark:hover:bg-[#2A332E]';
  }
}

function initials(person: Person): string {
  const parts = [person.givenName.trim()[0], person.surname.trim()[0]].filter(Boolean);
  return (parts.join('') || '?').toUpperCase();
}

function ancHeader(gen: number): string {
  if (gen === 1) return 'Parents';
  if (gen === 2) return 'Grandparents';
  if (gen === 3) return 'Great-GP';
  return `${gen - 2}x Great-GP`;
}

function descHeader(gen: number): string {
  if (gen === 1) return 'Children';
  if (gen === 2) return 'Grandchildren';
  if (gen === 3) return 'Great-GC';
  return `${gen - 2}x Great-GC`;
}

export const IcicleChartView: React.FC<IcicleChartViewProps> = ({
  data,
  focusPersonId,
  selectedPersonId,
  ancestorDepth,
  descendantDepth,
  onSelectPerson,
  onFocusPerson,
}) => {
  const [hoveredAncAhnen, setHoveredAncAhnen] = useState<number | null>(null);
  const [hoveredDescPath, setHoveredDescPath] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [gridHeight, setGridHeight] = useState(560);

  const {
    hoverTarget,
    showHoverCard,
    scheduleHideHoverCard,
    cancelHideHoverCard,
    hideHoverCardNow,
  } = usePersonHoverCard();

  useEffect(() => {
    hideHoverCardNow();
  }, [focusPersonId, hideHoverCardNow]);

  useEffect(() => {
    const el = gridRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect.height;
      if (h && h > 0) setGridHeight(h);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const clampedAnc = Math.max(0, Math.min(7, ancestorDepth));
  const clampedDesc = Math.max(0, Math.min(7, descendantDepth));
  const focusPerson = data.people[focusPersonId];

  const { ancByGen, maxAncGen, descByGen, maxDescGen, totalShown } = useMemo(() => {
    const aMap = new Map<number, AncCell[]>();
    const dMap = new Map<number, DescCell[]>();
    if (!focusPerson) {
      return { ancByGen: aMap, maxAncGen: 0, descByGen: dMap, maxDescGen: 0, totalShown: 0 };
    }

    let maxA = 0;
    let maxD = 0;
    let shown = 1;

    if (clampedAnc > 0) {
      const ancRoot = buildPackedAncestors(
        data,
        focusPersonId,
        1,
        0,
        clampedAnc,
        new Set([focusPersonId]),
      );
      const ancCells: AncCell[] = [];
      flattenPackedAncestors(ancRoot, 0, 100, ancCells);
      for (const c of ancCells) {
        if (!aMap.has(c.gen)) aMap.set(c.gen, []);
        aMap.get(c.gen)!.push(c);
        if (c.gen > maxA) maxA = c.gen;
        shown++;
      }
    }

    if (clampedDesc > 0) {
      const descRoot = buildPackedDescendants(
        data,
        focusPersonId,
        '0',
        0,
        clampedDesc,
        new Set([focusPersonId]),
      );
      const descCells: DescCell[] = [];
      flattenPackedDescendants(descRoot, 0, 100, descCells);
      for (const c of descCells) {
        if (!dMap.has(c.gen)) dMap.set(c.gen, []);
        dMap.get(c.gen)!.push(c);
        if (c.gen > maxD) maxD = c.gen;
        shown++;
      }
    }

    return { ancByGen: aMap, maxAncGen: maxA, descByGen: dMap, maxDescGen: maxD, totalShown: shown };
  }, [data, focusPerson, focusPersonId, clampedAnc, clampedDesc]);

  const hoverAncPathSet = useMemo(() => {
    const set = new Set<number>();
    if (hoveredAncAhnen === null) return set;
    let cur = hoveredAncAhnen;
    while (cur >= 1) {
      set.add(cur);
      cur = Math.floor(cur / 2);
    }
    return set;
  }, [hoveredAncAhnen]);

  const hoverDescPathSet = useMemo(() => {
    const set = new Set<string>();
    if (!hoveredDescPath) return set;
    const parts = hoveredDescPath.split('.');
    for (let i = 1; i <= parts.length; i++) {
      set.add(parts.slice(0, i).join('.'));
    }
    return set;
  }, [hoveredDescPath]);

  const { currentSpouse, previousSpouses, fullSiblings, halfSiblings } = useMemo(() => {
    if (!focusPerson) {
      return {
        currentSpouse: null as ClassifiedSpouse | null,
        previousSpouses: [] as ClassifiedSpouse[],
        fullSiblings: [] as Person[],
        halfSiblings: [] as Person[],
      };
    }
    const { currentSpouse: curSp, previousSpouses: prevSp } = classifySpouses(data, focusPersonId);
    const spouseIds = new Set<string>();
    if (curSp) spouseIds.add(curSp.person.id);
    for (const sp of prevSp) spouseIds.add(sp.person.id);
    const fullList: Person[] = [];
    const halfList: Person[] = [];
    const grouped = getGroupedSiblings(data, focusPersonId, spouseIds);
    for (const sid of grouped.full) {
      if (data.people[sid]) fullList.push(data.people[sid]);
    }
    for (const sid of [...grouped.paternalHalf, ...grouped.maternalHalf]) {
      if (data.people[sid]) halfList.push(data.people[sid]);
    }
    return {
      currentSpouse: curSp,
      previousSpouses: prevSp,
      fullSiblings: fullList,
      halfSiblings: halfList,
    };
  }, [data, focusPerson, focusPersonId]);

  const portraitMap = useMemo(() => {
    const map = new Map<string, PrimaryPortrait>();
    const ids = new Set<string>([focusPersonId]);
    for (const cells of ancByGen.values()) {
      for (const c of cells) ids.add(c.personId);
    }
    for (const cells of descByGen.values()) {
      for (const c of cells) ids.add(c.personId);
    }
    if (currentSpouse) ids.add(currentSpouse.person.id);
    for (const sp of previousSpouses) ids.add(sp.person.id);
    for (const sib of fullSiblings) ids.add(sib.id);
    for (const sib of halfSiblings) ids.add(sib.id);

    for (const id of ids) {
      const p = getPrimaryPortrait(data, id);
      if (p) map.set(id, p);
    }
    return map;
  }, [data, focusPersonId, ancByGen, descByGen, currentSpouse, previousSpouses, fullSiblings, halfSiblings]);

  const lineLegend = useMemo(() => getGrandparentLegend(data, focusPersonId), [data, focusPersonId]);

  if (!focusPerson) return null;

  // Symmetric around Focus: deepest descendants on left -> Focus in center -> deepest ancestors on right
  const descGenIndices = Array.from({ length: maxDescGen }, (_, i) => maxDescGen - i);
  const ancGenIndices = Array.from({ length: maxAncGen }, (_, i) => i + 1);
  const hasHoverHighlight = hoveredAncAhnen !== null || hoveredDescPath !== null;

  const renderStripCell = (
    cell: AncCell | DescCell,
    person: Person,
    isInPath: boolean,
    relation: string,
    fillSlot: AncestorLineSlot | 'descendant',
    onEnter: (el: HTMLElement) => void,
    onLeave: () => void,
  ) => {
    const pxH = (cell.heightPct / 100) * gridHeight;
    const isSelected = selectedPersonId === person.id;
    const isDimmed = hasHoverHighlight && !isInPath;
    const displayName = formatDisplayName(person);
    const lifespan = formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased);
    const shortPlace = formatShortPlace(person.birth?.place);
    const portrait = portraitMap.get(person.id);
    const gapPx = pxH >= 24 ? 2 : pxH >= 10 ? 1 : 0.5;
    const stackPortrait = Boolean(portrait && pxH >= 155);

    return (
      <div
        key={cell.key}
        onMouseEnter={(e) => onEnter(e.currentTarget)}
        onMouseLeave={onLeave}
        onClick={() => {
          hideHoverCardNow();
          onFocusPerson(person.id);
        }}
        style={{
          top: `calc(${cell.topPct}% + ${gapPx / 2}px)`,
          height: `calc(${cell.heightPct}% - ${gapPx}px)`,
        }}
        className={`group absolute right-0 left-0 flex cursor-pointer overflow-hidden rounded-md border px-2.5 transition-all duration-100 ${
          stackPortrait ? 'flex-col items-start justify-center gap-1.5' : 'items-center gap-2'
        } ${getLineFillClasses(fillSlot)} ${
          isSelected
            ? 'z-10 border-[#2C5B46] ring-2 ring-[#2C5B46] ring-inset dark:border-[#6FC29A] dark:ring-[#6FC29A]'
            : isInPath
              ? 'z-10 border-[#2C5B46]/80 shadow-xs dark:border-[#6FC29A]/80'
              : 'border-[#DDD5C7] dark:border-[#2C3631]'
        } ${isDimmed ? 'opacity-45' : 'opacity-100'}`}
      >
        {portrait && pxH >= 28 && (
          <PersonAvatar
            photo={portrait.photo}
            crop={portrait.crop}
            alt={displayName}
            className={`shrink-0 border border-[#DED6C8]/90 shadow-2xs ${
              stackPortrait
                ? 'h-14 w-14'
                : pxH >= 92
                  ? 'h-10 w-10'
                  : pxH >= 50
                    ? 'h-8 w-8'
                    : 'h-5 w-5'
            }`}
          />
        )}

        {pxH >= 50 ? (
          <div className={`min-w-0 py-1.5 ${stackPortrait ? 'w-full' : 'flex-1'}`}>
            <div
              className={`whitespace-normal break-normal text-xs font-semibold leading-snug text-[#1E2420] ${
                pxH >= 110 ? 'line-clamp-4' : pxH >= 74 ? 'line-clamp-3' : 'line-clamp-2'
              }`}
            >
              {displayName}
            </div>
            {lifespan && (
              <div className="mt-0.5 whitespace-normal break-normal text-[10.5px] font-medium leading-snug text-[#5B645E]">
                {lifespan}
              </div>
            )}
            {shortPlace && pxH >= 74 && (
              <div
                className={`mt-0.5 whitespace-normal break-normal text-[10px] leading-snug text-[#7D847E] ${
                  pxH >= 110 ? 'line-clamp-3' : 'line-clamp-2'
                }`}
              >
                {shortPlace}
              </div>
            )}
          </div>
        ) : pxH >= 36 ? (
          <div className="min-w-0 flex-1 py-0.5">
            <div
              className={`text-[11px] font-semibold leading-tight text-[#1E2420] ${
                lifespan ? 'truncate' : 'whitespace-normal break-normal line-clamp-2'
              }`}
            >
              {displayName}
            </div>
            {lifespan && (
              <div className="truncate text-[9.5px] font-medium leading-tight text-[#5B645E]">{lifespan}</div>
            )}
          </div>
        ) : pxH >= 24 ? (
          <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
            <span className="truncate text-[11px] font-semibold text-[#1E2420]">{displayName}</span>
            {lifespan && <span className="shrink-0 text-[10px] text-[#5B645E]">{lifespan}</span>}
          </div>
        ) : pxH >= 13 ? (
          <span className="truncate text-[9.5px] font-medium leading-none text-[#1E2420]">
            {displayName}
          </span>
        ) : null}

        {pxH >= 26 && (
          <button
            type="button"
            title={`Open profile for ${displayName} (${relation})`}
            onClick={(e) => {
              e.stopPropagation();
              hideHoverCardNow();
              onSelectPerson(person.id);
            }}
            className={`rounded bg-[#FFFDF9]/90 p-0.5 text-[#555E58] opacity-0 ring-1 ring-[#DDD5C7] transition group-hover:opacity-100 hover:bg-[#2C5B46] hover:text-white ${
              pxH >= 50 ? 'absolute top-1.5 right-1.5' : 'ml-1 shrink-0'
            }`}
          >
            <User className="h-3 w-3" />
          </button>
        )}
      </div>
    );
  };

  const renderFocusCard = (
    person: Person,
    options: {
      isFocus: boolean;
      eyebrow: string;
      hoverRelation: string;
    },
  ) => {
    const portrait = portraitMap.get(person.id);
    const displayName = formatDisplayName(person);
    const lifespan = formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased);
    const shortPlace = formatShortPlace(person.birth?.place);
    const isSelected = selectedPersonId === person.id;

    return (
      <div
        key={options.isFocus ? `focus-${person.id}` : `spouse-${person.id}`}
        role={options.isFocus ? undefined : 'button'}
        tabIndex={options.isFocus ? undefined : 0}
        onMouseEnter={(e) => showHoverCard(person.id, e.currentTarget, options.hoverRelation)}
        onMouseLeave={scheduleHideHoverCard}
        onClick={
          options.isFocus
            ? undefined
            : () => {
                hideHoverCardNow();
                onFocusPerson(person.id);
              }
        }
        onKeyDown={
          options.isFocus
            ? undefined
            : (e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  hideHoverCardNow();
                  onFocusPerson(person.id);
                }
              }
        }
        className={`group relative flex flex-[1_0_0%] flex-col justify-center rounded-xl border bg-[#FFFDF9] p-3 text-left shadow-xs transition ${
          options.isFocus ? '' : 'cursor-pointer'
        } ${
          isSelected
            ? 'border-[#2C5B46] ring-2 ring-[#2C5B46]/25 ring-inset'
            : options.isFocus
              ? 'border-[#2C5B46]/55'
              : 'border-[#2C5B46]/55 hover:border-[#2C5B46]'
        }`}
      >
        <div
          className={`mb-1.5 text-[10px] font-semibold tracking-wider uppercase ${
            options.isFocus ? 'text-[#2C5B46]' : 'text-[#8E4A28]'
          }`}
        >
          {options.eyebrow}
        </div>
        <div className="flex items-center gap-2.5">
          {portrait ? (
            <PersonAvatar
              photo={portrait.photo}
              crop={portrait.crop}
              alt={displayName}
              className="h-11 w-11 shrink-0 border border-[#DED6C8]"
            />
          ) : (
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#EAF2ED] font-display text-sm font-bold text-[#2C5B46]">
              {initials(person)}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold leading-tight text-[#1E2420]">
              {displayName}
            </div>
            {lifespan && <div className="mt-0.5 text-[11px] text-[#5B645E]">{lifespan}</div>}
          </div>
        </div>
        {shortPlace && <div className="mt-2 text-[11px] text-[#7D847E]">b. {shortPlace}</div>}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            hideHoverCardNow();
            onSelectPerson(person.id);
          }}
          className="mt-2.5 flex w-full items-center justify-center gap-1 rounded-lg border border-[#DDD5C7] bg-[#F5F0E6] py-1 text-[11px] font-medium text-[#1E2420] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
        >
          <User className="h-3 w-3" />
          Open profile
        </button>
      </div>
    );
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden pt-14 pb-12">
      {/* Column Headers */}
      <div className="mx-14 mb-1.5 flex gap-1 text-[10px] font-semibold tracking-wider text-[#6B736D] uppercase">
        {descGenIndices.map((g) => {
          const count = descByGen.get(g)?.length ?? 0;
          return (
            <div key={`dh-${g}`} className="flex min-w-[116px] flex-1 items-center justify-between px-1.5">
              <span className="truncate">{descHeader(g)}</span>
              <span className="font-mono-code text-[10px] font-normal opacity-75">{count}</span>
            </div>
          );
        })}

        <div className="w-52 shrink-0 px-2 text-center text-[#2C5B46]">Focus Generation</div>

        {ancGenIndices.map((g) => {
          const count = ancByGen.get(g)?.length ?? 0;
          return (
            <div key={`ah-${g}`} className="flex min-w-[116px] flex-1 items-center justify-between px-1.5">
              <span className="truncate">{ancHeader(g)}</span>
              <span className="font-mono-code text-[10px] font-normal opacity-75">
                {count}/{1 << g}
              </span>
            </div>
          );
        })}
      </div>

      {/* Symmetric Packed Partition Grid */}
      <div ref={gridRef} className="mx-14 flex min-h-0 flex-1 gap-1 overflow-x-auto pb-1">
        {/* Descendant Columns (Left of Focus) */}
        {descGenIndices.map((g) => {
          const cells = descByGen.get(g) ?? [];
          return (
            <div key={`dc-${g}`} className="relative min-w-[116px] flex-1">
              {cells.map((cell) => {
                const person = data.people[cell.personId];
                if (!person) return null;
                const relation = formatDescendantRelation(cell.gen, person.sex);
                const isInPath = hoverDescPathSet.has(cell.pathKey);
                return renderStripCell(
                  cell,
                  person,
                  isInPath,
                  relation,
                  'descendant',
                  (el) => {
                    setHoveredAncAhnen(null);
                    setHoveredDescPath(cell.pathKey);
                    showHoverCard(person.id, el, relation);
                  },
                  () => {
                    setHoveredDescPath((cur) => (cur === cell.pathKey ? null : cur));
                    scheduleHideHoverCard();
                  },
                );
              })}
            </div>
          );
        })}

        {/* Center Focus Column */}
        <div className="flex w-52 shrink-0 flex-col gap-2 overflow-y-auto">
          {renderFocusCard(focusPerson, {
            isFocus: true,
            eyebrow: 'Focus',
            hoverRelation: 'Focus',
          })}

          {currentSpouse &&
            renderFocusCard(currentSpouse.person, {
              isFocus: false,
              eyebrow: currentSpouse.marriageYear ? `Spouse · m. ${currentSpouse.marriageYear}` : 'Spouse',
              hoverRelation: currentSpouse.marriageYear ? `Spouse (m. ${currentSpouse.marriageYear})` : 'Spouse',
            })}

          {/* Previous Spouses, Siblings & Half-Siblings in the Focus Generation */}
          {(previousSpouses.length > 0 || fullSiblings.length > 0 || halfSiblings.length > 0) && (
            <div className="max-h-[40%] shrink-0 space-y-2.5 overflow-y-auto rounded-xl border border-[#DDD5C7] bg-[#FFFDF9] p-3 text-[11px] shadow-xs">
              {previousSpouses.length > 0 && (
                <div>
                  <div className="mb-1 text-[10px] font-semibold tracking-wider text-[#8E4A28] uppercase">
                    Previous Spouse{previousSpouses.length > 1 ? 's' : ''}
                  </div>
                  <div className="flex flex-col gap-1">
                    {previousSpouses.map(({ person, marriageYear, divorceYear }) => {
                      const spPortrait = portraitMap.get(person.id);
                      const displayName = formatDisplayName(person);
                      const detailParts = [
                        marriageYear ? `m. ${marriageYear}` : null,
                        divorceYear ? `div. ${divorceYear}` : null,
                      ].filter(Boolean);
                      return (
                        <button
                          key={person.id}
                          type="button"
                          onMouseEnter={(e) =>
                            showHoverCard(
                              person.id,
                              e.currentTarget,
                              detailParts.length > 0
                                ? `Previous spouse (${detailParts.join(', ')})`
                                : 'Previous spouse',
                            )
                          }
                          onMouseLeave={scheduleHideHoverCard}
                          onClick={() => {
                            hideHoverCardNow();
                            onFocusPerson(person.id);
                          }}
                          className="flex items-center gap-1.5 rounded-md border border-[#E5D7C8] bg-[#FAF4EC] px-2 py-1 text-left font-medium text-[#1E2420] transition hover:border-[#2C5B46] dark:bg-[#2F251E]"
                        >
                          {spPortrait && (
                            <PersonAvatar
                              photo={spPortrait.photo}
                              crop={spPortrait.crop}
                              alt={displayName}
                              className="h-5 w-5 shrink-0 border border-[#DED6C8]"
                            />
                          )}
                          <span className="truncate">{displayName}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {fullSiblings.length > 0 && (
                <div>
                  <div className="mb-1 text-[10px] font-semibold tracking-wider text-[#6B736D] uppercase">
                    Siblings ({fullSiblings.length})
                  </div>
                  <div className="flex flex-col gap-1">
                    {fullSiblings.map((p) => {
                      const sibPortrait = portraitMap.get(p.id);
                      const displayName = formatDisplayName(p);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onMouseEnter={(e) => showHoverCard(p.id, e.currentTarget, 'Sibling')}
                          onMouseLeave={scheduleHideHoverCard}
                          onClick={() => {
                            hideHoverCardNow();
                            onFocusPerson(p.id);
                          }}
                          className="flex items-center gap-1.5 rounded-md border border-[#DED6C8] bg-[#F7F3EB] px-2 py-1 text-left font-medium text-[#1E2420] transition hover:border-[#2C5B46] dark:bg-[#222825]"
                        >
                          {sibPortrait && (
                            <PersonAvatar
                              photo={sibPortrait.photo}
                              crop={sibPortrait.crop}
                              alt={displayName}
                              className="h-5 w-5 shrink-0 border border-[#DED6C8]"
                            />
                          )}
                          <span className="truncate">{displayName}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {halfSiblings.length > 0 && (
                <div>
                  <div className="mb-1 text-[10px] font-semibold tracking-wider text-[#6B736D] uppercase">
                    Half-Siblings ({halfSiblings.length})
                  </div>
                  <div className="flex flex-col gap-1">
                    {halfSiblings.map((p) => {
                      const sibPortrait = portraitMap.get(p.id);
                      const displayName = formatDisplayName(p);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onMouseEnter={(e) => showHoverCard(p.id, e.currentTarget, 'Half-sibling')}
                          onMouseLeave={scheduleHideHoverCard}
                          onClick={() => {
                            hideHoverCardNow();
                            onFocusPerson(p.id);
                          }}
                          className="flex items-center gap-1.5 rounded-md border border-dashed border-[#CFC7B8] bg-[#F7F3EB]/80 px-2 py-1 text-left font-medium text-[#1E2420] transition hover:border-[#2C5B46] dark:bg-[#222825]/80"
                        >
                          {sibPortrait && (
                            <PersonAvatar
                              photo={sibPortrait.photo}
                              crop={sibPortrait.crop}
                              alt={displayName}
                              className="h-5 w-5 shrink-0 border border-[#DED6C8]"
                            />
                          )}
                          <span className="truncate">{displayName}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Ancestor Columns (Right of Focus) */}
        {ancGenIndices.map((g) => {
          const cells = ancByGen.get(g) ?? [];
          return (
            <div key={`ac-${g}`} className="relative min-w-[116px] flex-1">
              {cells.map((cell) => {
                const person = data.people[cell.personId];
                if (!person) return null;
                const relation = formatAncestorRelation(cell.gen, cell.ahnen, person.sex);
                const isInPath = hoverAncPathSet.has(cell.ahnen);
                return renderStripCell(
                  cell,
                  person,
                  isInPath,
                  relation,
                  cell.lineSlot,
                  (el) => {
                    setHoveredDescPath(null);
                    setHoveredAncAhnen(cell.ahnen);
                    showHoverCard(person.id, el, relation);
                  },
                  () => {
                    setHoveredAncAhnen((cur) => (cur === cell.ahnen ? null : cur));
                    scheduleHideHoverCard();
                  },
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Bottom Status Bar */}
      <div
        data-canvas-ui="true"
        className="pointer-events-none absolute right-3 bottom-3 left-3 z-20 flex items-center justify-between gap-2"
      >
        <div className="pointer-events-auto flex h-8 max-w-full items-center gap-2.5 overflow-hidden rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/94 px-3 text-[11px] text-[#666E68] shadow-xs backdrop-blur-md">
          <span className="tabular-nums">
            Showing <strong className="font-semibold text-[#1E2420]">{totalShown}</strong> people
            {maxDescGen > 0 ? ` (${maxDescGen} desc · ${maxAncGen} anc)` : ` (${maxAncGen} anc)`}
          </span>
          {maxAncGen >= 2 && lineLegend.length > 0 && (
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
