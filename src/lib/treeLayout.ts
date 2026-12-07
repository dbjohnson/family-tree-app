import type { FamilyTreeData, Person } from '../types/familyTree.ts';
import { extractYear } from './dates.ts';

export type TreeViewMode = 'vertical' | 'horizontal' | 'icicle' | 'outline';
export type CardDensity = 'full' | 'compact' | 'micro';
export type AncestorLineSlot =
  | 'focus'
  | 'paternal'
  | 'maternal'
  | 'paternal-grandfather'
  | 'paternal-grandmother'
  | 'maternal-grandfather'
  | 'maternal-grandmother';

export interface TreeLayoutOptions {
  /** Shrink outer generations (gen 3-4 compact rows, gen 5+ slim chips) */
  generationScaledCards?: boolean;
  /** Reingold-Tilford contour packing so shallow branches nestle next to deeper ones */
  contourPacking?: boolean;
  /** Hide full-size missing-parent placeholders and show inline +Father/+Mother edge buttons */
  inlineParentTriggers?: boolean;
  /** Person IDs whose ancestors are expanded beyond the global ancestorDepth */
  expandedAncestors?: ReadonlySet<string>;
  /** Person IDs whose ancestors are collapsed even within the global ancestorDepth */
  collapsedAncestors?: ReadonlySet<string>;
  /** Person IDs whose descendants are expanded beyond the global descendantDepth */
  expandedDescendants?: ReadonlySet<string>;
  /** Person IDs whose descendants are collapsed even within the global descendantDepth */
  collapsedDescendants?: ReadonlySet<string>;
}

export interface PositionedNode {
  key: string;
  personId: string;
  x: number; // left edge
  y: number; // top edge
  width: number;
  height: number;
  generation: number; // 0 = focus, negative = ancestors, positive = descendants
  density?: CardDensity;
  ahnen?: number;
  lineSlot?: AncestorLineSlot;
  parentNodeKey?: string;
  edgeFromParentD?: string;
  isFocus?: boolean;
  isSpouse?: boolean;
  isSibling?: boolean;
  isHalfSibling?: boolean;
  hasMoreAncestors?: boolean;
  hasMoreDescendants?: boolean;
  canCollapseAncestors?: boolean;
  canCollapseDescendants?: boolean;
  missingFather?: boolean;
  missingMother?: boolean;
}

export interface PlaceholderNode {
  key: string;
  childId: string;
  role: 'father' | 'mother';
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MarriageBadge {
  key: string;
  familyId: string;
  x: number; // center x
  y: number; // center y
  label: string;
  relatedNodeKeys?: string[];
}

export interface TreeEdge {
  key: string;
  d: string;
  kind: 'parent-child' | 'spouse' | 'placeholder';
}

export interface TreeLayoutResult {
  nodes: PositionedNode[];
  placeholders: PlaceholderNode[];
  edges: TreeEdge[];
  marriages: MarriageBadge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
  focusCenter: { x: number; y: number };
}

export const CARD_W = 196;
export const CARD_H = 76;
const SPOUSE_GAP = 18;
const H_GAP = 26;
const V_GAP = 58;

// Horizontal layout sizing
const PED_W = 212;
const PED_H = 70;
const PED_COL_GAP = 56;
const PED_ROW_GAP = 14;
const PED_SPOUSE_GAP = 14;

const MAX_BRANCH_EXPAND_DEPTH = 10;

// ============================================================================
// Shared Family Traversal & Labeling Helpers
// ============================================================================
export function getParents(
  data: FamilyTreeData,
  personId: string,
): { fatherId?: string; motherId?: string; familyId?: string } {
  const p = data.people[personId];
  if (!p) return {};
  for (const fid of p.familyAsChildIds) {
    const fam = data.families[fid];
    if (fam) {
      return {
        fatherId: fam.husbandId && data.people[fam.husbandId] ? fam.husbandId : undefined,
        motherId: fam.wifeId && data.people[fam.wifeId] ? fam.wifeId : undefined,
        familyId: fid,
      };
    }
  }
  return {};
}

export interface SpouseFamilyInfo {
  familyId: string;
  spouseId?: string;
  marriageYear?: number;
  children: string[];
}

export function getSpouseFamilies(data: FamilyTreeData, personId: string): SpouseFamilyInfo[] {
  const p = data.people[personId];
  if (!p) return [];
  return p.familyAsSpouseIds
    .map((fid) => {
      const fam = data.families[fid];
      if (!fam) return null;
      const spouseId = fam.husbandId === personId ? fam.wifeId : fam.husbandId;
      const children = fam.childIds
        .filter((cid) => Boolean(data.people[cid]))
        .sort(
          (a, b) =>
            (extractYear(data.people[a]?.birth?.date) ?? 9999) -
            (extractYear(data.people[b]?.birth?.date) ?? 9999),
        );
      return {
        familyId: fid,
        spouseId: spouseId && data.people[spouseId] ? spouseId : undefined,
        marriageYear: extractYear(fam.marriage?.date),
        children,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

export interface ClassifiedSpouse {
  familyId: string;
  person: Person;
  marriageYear?: number;
  divorceYear?: number;
}

export interface ClassifiedSpouses {
  currentSpouse: ClassifiedSpouse | null;
  previousSpouses: ClassifiedSpouse[];
}

interface SpouseCandidate extends ClassifiedSpouse {
  divorced: boolean;
  earliestChildYear?: number;
  latestChildYear?: number;
  activityYear?: number;
  spouseBirthYear?: number;
  spouseDeathYear?: number;
  spouseDeceased: boolean;
  orderIndex: number;
}

function buildSpouseCandidates(data: FamilyTreeData, personId: string): SpouseCandidate[] {
  const spFams = getSpouseFamilies(data, personId);
  const seen = new Set<string>();
  const out: SpouseCandidate[] = [];
  for (let idx = 0; idx < spFams.length; idx++) {
    const f = spFams[idx];
    if (!f.spouseId || seen.has(f.spouseId)) continue;
    const spouse = data.people[f.spouseId];
    if (!spouse) continue;
    seen.add(f.spouseId);

    const fam = data.families[f.familyId];
    const childYears = f.children
      .map((cid) => extractYear(data.people[cid]?.birth?.date))
      .filter((y): y is number => y !== undefined);
    const earliestChildYear = childYears.length > 0 ? Math.min(...childYears) : undefined;
    const latestChildYear = childYears.length > 0 ? Math.max(...childYears) : undefined;
    const activityYear =
      f.marriageYear !== undefined || latestChildYear !== undefined
        ? Math.max(f.marriageYear ?? -Infinity, latestChildYear ?? -Infinity)
        : undefined;

    out.push({
      familyId: f.familyId,
      person: spouse,
      marriageYear: f.marriageYear,
      divorceYear: extractYear(fam?.divorce?.date),
      divorced: Boolean(fam?.divorce),
      earliestChildYear,
      latestChildYear,
      activityYear,
      spouseBirthYear: extractYear(spouse.birth?.date),
      spouseDeathYear: extractYear(spouse.death?.date),
      spouseDeceased: Boolean(spouse.death?.deceased),
      orderIndex: idx,
    });
  }
  return out;
}

function compareSpouseRecency(
  a: SpouseCandidate,
  b: SpouseCandidate,
  focus: Person,
  focusDeathYear: number | undefined,
): number {
  const aStart = a.marriageYear ?? a.earliestChildYear;
  const bStart = b.marriageYear ?? b.earliestChildYear;

  if (a.spouseDeathYear !== undefined && bStart !== undefined && a.spouseDeathYear <= bStart) return -1;
  if (b.spouseDeathYear !== undefined && aStart !== undefined && b.spouseDeathYear <= aStart) return 1;
  if (a.spouseDeathYear !== undefined && b.latestChildYear !== undefined && a.spouseDeathYear < b.latestChildYear) {
    return -1;
  }
  if (b.spouseDeathYear !== undefined && a.latestChildYear !== undefined && b.spouseDeathYear < a.latestChildYear) {
    return 1;
  }

  if (a.spouseBirthYear !== undefined && b.marriageYear !== undefined && a.spouseBirthYear >= b.marriageYear) {
    return 1;
  }
  if (b.spouseBirthYear !== undefined && a.marriageYear !== undefined && b.spouseBirthYear >= a.marriageYear) {
    return -1;
  }

  if (a.marriageYear !== undefined && b.marriageYear !== undefined && a.marriageYear !== b.marriageYear) {
    return a.marriageYear - b.marriageYear;
  }

  if (a.activityYear !== undefined && b.activityYear !== undefined && a.activityYear !== b.activityYear) {
    return a.activityYear - b.activityYear;
  }

  if (focusDeathYear !== undefined) {
    const aOutlived = a.spouseDeathYear !== undefined && a.spouseDeathYear >= focusDeathYear;
    const bOutlived = b.spouseDeathYear !== undefined && b.spouseDeathYear >= focusDeathYear;
    if (aOutlived !== bOutlived) return aOutlived ? 1 : -1;
  }

  if (a.spouseDeathYear !== undefined && b.spouseDeathYear !== undefined && a.spouseDeathYear !== b.spouseDeathYear) {
    return a.spouseDeathYear - b.spouseDeathYear;
  }

  if (!focus.death?.deceased && a.spouseDeceased !== b.spouseDeceased) {
    return a.spouseDeceased ? -1 : 1;
  }

  if (a.divorced !== b.divorced) {
    return a.divorced ? -1 : 1;
  }

  return a.orderIndex - b.orderIndex;
}

function pickLatestSpouse(focus: Person, candidates: SpouseCandidate[]): SpouseCandidate | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const focusDeathYear = extractYear(focus.death?.date);
  let best = candidates[0];
  for (let i = 1; i < candidates.length; i++) {
    if (compareSpouseRecency(candidates[i], best, focus, focusDeathYear) > 0) {
      best = candidates[i];
    }
  }
  return best;
}

function isLikelyLivingForRemarriageCheck(
  focus: Person,
  candidate: SpouseCandidate,
  spouseLatest: SpouseCandidate,
): boolean {
  if (focus.death?.deceased || focus.death?.date) return false;
  const cutoffYear = new Date().getFullYear() - 115;
  const focusBirthYear = extractYear(focus.birth?.date);
  if (focusBirthYear !== undefined) return focusBirthYear >= cutoffYear;

  const contextYears = [
    candidate.marriageYear,
    candidate.earliestChildYear,
    candidate.latestChildYear,
    candidate.spouseBirthYear,
    candidate.spouseDeathYear,
    spouseLatest.marriageYear,
    spouseLatest.earliestChildYear,
    spouseLatest.latestChildYear,
    spouseLatest.spouseBirthYear,
    spouseLatest.spouseDeathYear,
  ].filter((y): y is number => y !== undefined);

  if (contextYears.length === 0) return false;
  return Math.min(...contextYears) >= cutoffYear;
}

/**
 * Splits a person's spouses into their single current (or final) spouse and
 * any previous spouses (earlier marriages, divorced unions, or marriages where
 * the spouse remarried while this person was still alive).
 */
export function classifySpouses(data: FamilyTreeData, personId: string): ClassifiedSpouses {
  const focus = data.people[personId];
  if (!focus) return { currentSpouse: null, previousSpouses: [] };

  const candidates = buildSpouseCandidates(data, personId);
  if (candidates.length === 0) return { currentSpouse: null, previousSpouses: [] };

  const latest = pickLatestSpouse(focus, candidates);
  let current = latest && !latest.divorced ? latest : null;

  if (current) {
    const spouseCandidates = buildSpouseCandidates(data, current.person.id);
    const spouseLatest = pickLatestSpouse(current.person, spouseCandidates);
    if (spouseLatest && spouseLatest.familyId !== current.familyId) {
      const focusDeathYear = extractYear(focus.death?.date);
      const remarriedBeforeFocusDeath =
        focusDeathYear !== undefined &&
        spouseLatest.marriageYear !== undefined &&
        spouseLatest.marriageYear < focusDeathYear;
      if (remarriedBeforeFocusDeath || isLikelyLivingForRemarriageCheck(focus, current, spouseLatest)) {
        current = null;
      }
    }
  }

  const toEntry = (c: SpouseCandidate): ClassifiedSpouse => ({
    familyId: c.familyId,
    person: c.person,
    marriageYear: c.marriageYear,
    divorceYear: c.divorceYear,
  });

  return {
    currentSpouse: current ? toEntry(current) : null,
    previousSpouses: candidates.filter((c) => c !== current).map(toEntry),
  };
}

export interface GroupedSiblings {
  full: string[];
  paternalHalf: string[];
  maternalHalf: string[];
}

export function getGroupedSiblings(
  data: FamilyTreeData,
  personId: string,
  excludeIds: Set<string>,
): GroupedSiblings {
  const p = data.people[personId];
  if (!p) return { full: [], paternalHalf: [], maternalHalf: [] };

  const sortByBirth = (ids: Iterable<string>) =>
    [...ids].sort(
      (a, b) =>
        (extractYear(data.people[a]?.birth?.date) ?? 9999) -
        (extractYear(data.people[b]?.birth?.date) ?? 9999),
    );

  const ownChildFams = new Set(p.familyAsChildIds);
  const { fatherId, motherId } = getParents(data, personId);

  const fullSet = new Set<string>();
  for (const fid of p.familyAsChildIds) {
    const fam = data.families[fid];
    if (!fam) continue;
    for (const cid of fam.childIds) {
      if (cid !== personId && !excludeIds.has(cid) && data.people[cid]) {
        fullSet.add(cid);
      }
    }
  }

  const paternalHalfSet = new Set<string>();
  if (fatherId && data.people[fatherId]) {
    for (const fid of data.people[fatherId].familyAsSpouseIds) {
      if (ownChildFams.has(fid)) continue;
      const fam = data.families[fid];
      if (!fam) continue;
      if (motherId && fam.wifeId === motherId) continue;
      for (const cid of fam.childIds) {
        if (cid !== personId && !excludeIds.has(cid) && !fullSet.has(cid) && data.people[cid]) {
          paternalHalfSet.add(cid);
        }
      }
    }
  }

  const maternalHalfSet = new Set<string>();
  if (motherId && data.people[motherId]) {
    for (const fid of data.people[motherId].familyAsSpouseIds) {
      if (ownChildFams.has(fid)) continue;
      const fam = data.families[fid];
      if (!fam) continue;
      if (fatherId && fam.husbandId === fatherId) continue;
      for (const cid of fam.childIds) {
        if (
          cid !== personId &&
          !excludeIds.has(cid) &&
          !fullSet.has(cid) &&
          !paternalHalfSet.has(cid) &&
          data.people[cid]
        ) {
          maternalHalfSet.add(cid);
        }
      }
    }
  }

  return {
    full: sortByBirth(fullSet),
    paternalHalf: sortByBirth(paternalHalfSet),
    maternalHalf: sortByBirth(maternalHalfSet),
  };
}

/**
 * Determine which grandparental branch an Ahnentafel index belongs to.
 * 1 = focus, 2 = father, 3 = mother,
 * 4/8/9/... = paternal grandfather, 5/10/11/... = paternal grandmother,
 * 6/12/13/... = maternal grandfather, 7/14/15/... = maternal grandmother.
 */
export function getAncestorLineSlot(ahnen: number): AncestorLineSlot {
  if (ahnen <= 1) return 'focus';
  if (ahnen === 2) return 'paternal';
  if (ahnen === 3) return 'maternal';
  let k = ahnen;
  while (k >= 8) {
    k = Math.floor(k / 2);
  }
  if (k === 4) return 'paternal-grandfather';
  if (k === 5) return 'paternal-grandmother';
  if (k === 6) return 'maternal-grandfather';
  return 'maternal-grandmother';
}

export interface GrandparentLegendEntry {
  slot: 'paternal-grandfather' | 'paternal-grandmother' | 'maternal-grandfather' | 'maternal-grandmother';
  label: string;
  colorVar: string;
}

export function getGrandparentLegend(data: FamilyTreeData, focusPersonId: string): GrandparentLegendEntry[] {
  const { fatherId, motherId } = getParents(data, focusPersonId);
  const pat = fatherId ? getParents(data, fatherId) : {};
  const mat = motherId ? getParents(data, motherId) : {};

  const specs: {
    slot: GrandparentLegendEntry['slot'];
    personId?: string;
    fallback: string;
    colorVar: string;
  }[] = [
    {
      slot: 'paternal-grandfather',
      personId: pat.fatherId,
      fallback: 'Paternal GF',
      colorVar: 'var(--mig-line-pat-gf)',
    },
    {
      slot: 'paternal-grandmother',
      personId: pat.motherId,
      fallback: 'Paternal GM',
      colorVar: 'var(--mig-line-pat-gm)',
    },
    {
      slot: 'maternal-grandfather',
      personId: mat.fatherId,
      fallback: 'Maternal GF',
      colorVar: 'var(--mig-line-mat-gf)',
    },
    {
      slot: 'maternal-grandmother',
      personId: mat.motherId,
      fallback: 'Maternal GM',
      colorVar: 'var(--mig-line-mat-gm)',
    },
  ];

  const entries: GrandparentLegendEntry[] = [];
  for (const s of specs) {
    if (!s.personId) continue;
    const p = data.people[s.personId];
    if (!p) continue;
    const raw = (p.surname || p.givenName || '').trim();
    const label = raw && !/^unk/i.test(raw) ? raw : s.fallback;
    entries.push({ slot: s.slot, label, colorVar: s.colorVar });
  }
  return entries;
}

export function formatAncestorRelation(gen: number, ahnen: number, sex?: 'M' | 'F' | 'U'): string {
  if (gen === 0) return 'Focus';
  const isMale = sex === 'M' || (sex !== 'F' && ahnen % 2 === 0);
  const isFemale = sex === 'F' || (sex !== 'M' && ahnen % 2 === 1);
  const parentWord = isMale ? 'Father' : isFemale ? 'Mother' : 'Parent';
  const grandWord = isMale ? 'Grandfather' : isFemale ? 'Grandmother' : 'Grandparent';
  if (gen === 1) return parentWord;
  if (gen === 2) {
    const side = ahnen <= 5 ? 'Paternal' : 'Maternal';
    return `${side} ${grandWord}`;
  }
  if (gen === 3) return `Great-${grandWord}`;
  return `${gen - 2}x Great-${grandWord}`;
}

export function formatDescendantRelation(gen: number, sex?: 'M' | 'F' | 'U'): string {
  if (gen === 0) return 'Focus';
  const childWord = sex === 'M' ? 'Son' : sex === 'F' ? 'Daughter' : 'Child';
  const grandWord = sex === 'M' ? 'Grandson' : sex === 'F' ? 'Granddaughter' : 'Grandchild';
  if (gen === 1) return childWord;
  if (gen === 2) return grandWord;
  if (gen === 3) return `Great-${grandWord}`;
  return `${gen - 2}x Great-${grandWord}`;
}

// ============================================================================
// Sizing Metrics (Classic vs Generation-Scaled)
// ============================================================================
interface VertMetrics {
  w: number;
  h: number;
  hGap: number;
  spouseGap: number;
  vGap: number;
  density: CardDensity;
}

function getVertMetrics(absGen: number, scaled: boolean): VertMetrics {
  if (!scaled || absGen <= 2) {
    return { w: CARD_W, h: CARD_H, hGap: H_GAP, spouseGap: SPOUSE_GAP, vGap: V_GAP, density: 'full' };
  }
  if (absGen <= 4) {
    return { w: 146, h: 40, hGap: 14, spouseGap: 12, vGap: 40, density: 'compact' };
  }
  return { w: 114, h: 28, hGap: 8, spouseGap: 8, vGap: 30, density: 'micro' };
}

interface HorizMetrics {
  w: number;
  h: number;
  rowGap: number;
  spouseGap: number;
  colGap: number;
  density: CardDensity;
}

function getHorizMetrics(absGen: number, scaled: boolean): HorizMetrics {
  if (!scaled || absGen <= 2) {
    return {
      w: PED_W,
      h: PED_H,
      rowGap: PED_ROW_GAP,
      spouseGap: PED_SPOUSE_GAP,
      colGap: PED_COL_GAP,
      density: 'full',
    };
  }
  if (absGen <= 4) {
    return { w: 184, h: 32, rowGap: 6, spouseGap: 8, colGap: 40, density: 'compact' };
  }
  return { w: 152, h: 22, rowGap: 4, spouseGap: 6, colGap: 30, density: 'micro' };
}

/** Cumulative left-edge X for horizontal ancestor column `gen` (gen >= 0). */
function getHorizAncColX(gen: number, scaled: boolean): number {
  let x = 0;
  for (let g = 0; g < gen; g++) {
    const m = getHorizMetrics(g, scaled);
    const nextM = getHorizMetrics(g + 1, scaled);
    x += m.w + nextM.colGap;
  }
  return x;
}

/** Cumulative left-edge X for horizontal descendant column `gen` (gen >= 0, goes left). */
function getHorizDescColX(gen: number, scaled: boolean): number {
  let x = 0;
  for (let g = 1; g <= gen; g++) {
    const m = getHorizMetrics(g, scaled);
    x -= m.w + m.colGap;
  }
  return x;
}

/** Cumulative top-edge Y for vertical ancestor row `gen` (gen >= 0, goes up). */
function getVertAncRowTopY(gen: number, scaled: boolean): number {
  let y = 0;
  for (let g = 1; g <= gen; g++) {
    const m = getVertMetrics(g, scaled);
    y -= m.h + m.vGap;
  }
  return y;
}

/** Cumulative top-edge Y for vertical descendant row `gen` (gen >= 0, goes down). */
function getVertDescRowTopY(gen: number, scaled: boolean): number {
  let y = 0;
  for (let g = 0; g < gen; g++) {
    const m = getVertMetrics(g, scaled);
    const nextM = getVertMetrics(g + 1, scaled);
    y += m.h + nextM.vGap;
  }
  return y;
}

// ============================================================================
// Ancestor Subtree (Vertical - Upward)
// ============================================================================
interface AncBox {
  personId: string;
  depth: number;
  ahnen: number;
  cardW: number;
  cardH: number;
  density: CardDensity;
  father?: AncBox;
  mother?: AncBox;
  fatherOffsetX: number;
  motherOffsetX: number;
  leftContour: number[];
  rightContour: number[];
  familyId?: string;
  marriageYear?: number;
  hasHiddenParents: boolean;
  canCollapseAncestors: boolean;
  missingFather: boolean;
  missingMother: boolean;
}

function measureAncestors(
  data: FamilyTreeData,
  personId: string,
  depth: number,
  maxDepth: number,
  visited: Set<string>,
  opts: TreeLayoutOptions,
  ahnen = 1,
): AncBox {
  const scaled = Boolean(opts.generationScaledCards);
  const contour = Boolean(opts.contourPacking);
  const m = getVertMetrics(depth, scaled);
  const { fatherId, motherId, familyId } = getParents(data, personId);
  const fam = familyId ? data.families[familyId] : undefined;
  const marriageYear = extractYear(fam?.marriage?.date);

  const isCollapsed = Boolean(opts.collapsedAncestors?.has(personId));
  const isExpanded = Boolean(opts.expandedAncestors?.has(personId));
  const shouldRecurse = !isCollapsed && (depth < maxDepth || (isExpanded && depth < MAX_BRANCH_EXPAND_DEPTH));

  if (!shouldRecurse) {
    return {
      personId,
      depth,
      ahnen,
      cardW: m.w,
      cardH: m.h,
      density: m.density,
      fatherOffsetX: 0,
      motherOffsetX: 0,
      leftContour: [-m.w / 2],
      rightContour: [m.w / 2],
      familyId,
      marriageYear,
      hasHiddenParents: Boolean(fatherId || motherId),
      canCollapseAncestors: false,
      missingFather: !fatherId,
      missingMother: !motherId,
    };
  }

  let father: AncBox | undefined;
  let mother: AncBox | undefined;

  if (fatherId && !visited.has(fatherId)) {
    const nextVisited = new Set(visited);
    nextVisited.add(fatherId);
    father = measureAncestors(data, fatherId, depth + 1, maxDepth, nextVisited, opts, ahnen * 2);
  }
  if (motherId && !visited.has(motherId)) {
    const nextVisited = new Set(visited);
    nextVisited.add(motherId);
    mother = measureAncestors(data, motherId, depth + 1, maxDepth, nextVisited, opts, ahnen * 2 + 1);
  }

  let fatherOffsetX = 0;
  let motherOffsetX = 0;
  const leftContour: number[] = [-m.w / 2];
  const rightContour: number[] = [m.w / 2];

  if (father && mother) {
    const nextM = getVertMetrics(depth + 1, scaled);
    const hasGrandparents = Boolean(father.father || father.mother || mother.father || mother.mother);
    const level0Gap = hasGrandparents ? nextM.hGap : nextM.spouseGap;

    let sep = father.cardW / 2 + mother.cardW / 2 + level0Gap;
    if (contour) {
      const shared = Math.min(father.rightContour.length, mother.leftContour.length);
      for (let lvl = 0; lvl < shared; lvl++) {
        const gap = lvl === 0 ? level0Gap : getVertMetrics(depth + 1 + lvl, scaled).hGap;
        sep = Math.max(sep, father.rightContour[lvl] - mother.leftContour[lvl] + gap);
      }
    } else {
      const fMax = Math.max(...father.rightContour);
      const mMin = Math.min(...mother.leftContour);
      sep = Math.max(sep, fMax - mMin + level0Gap);
    }

    fatherOffsetX = -sep / 2;
    motherOffsetX = sep / 2;

    const maxLen = Math.max(father.leftContour.length, mother.leftContour.length);
    for (let lvl = 0; lvl < maxLen; lvl++) {
      const fL = lvl < father.leftContour.length ? father.leftContour[lvl] + fatherOffsetX : Infinity;
      const mL = lvl < mother.leftContour.length ? mother.leftContour[lvl] + motherOffsetX : Infinity;
      const fR = lvl < father.rightContour.length ? father.rightContour[lvl] + fatherOffsetX : -Infinity;
      const mR = lvl < mother.rightContour.length ? mother.rightContour[lvl] + motherOffsetX : -Infinity;
      leftContour.push(Math.min(fL, mL));
      rightContour.push(Math.max(fR, mR));
    }
  } else if (father || mother) {
    const single = (father || mother)!;
    for (let lvl = 0; lvl < single.leftContour.length; lvl++) {
      leftContour.push(single.leftContour[lvl]);
      rightContour.push(single.rightContour[lvl]);
    }
  }

  return {
    personId,
    depth,
    ahnen,
    cardW: m.w,
    cardH: m.h,
    density: m.density,
    father,
    mother,
    fatherOffsetX,
    motherOffsetX,
    leftContour,
    rightContour,
    familyId,
    marriageYear,
    hasHiddenParents: false,
    canCollapseAncestors: Boolean(father || mother),
    missingFather: !fatherId,
    missingMother: !motherId,
  };
}

function placeAncestorsAbove(
  box: AncBox,
  childCenterX: number,
  generation: number,
  nodes: PositionedNode[],
  edges: TreeEdge[],
  marriages: MarriageBadge[],
  skipSelf: boolean,
  keyPrefix: string,
  scaled: boolean,
  parentNodeKey?: string,
  edgeFromParentD?: string,
): void {
  const childTopY = getVertAncRowTopY(box.depth, scaled);
  const selfKey = skipSelf ? parentNodeKey : `${keyPrefix}-${box.personId}`;

  if (!skipSelf) {
    nodes.push({
      key: `${keyPrefix}-${box.personId}`,
      personId: box.personId,
      x: childCenterX - box.cardW / 2,
      y: childTopY,
      width: box.cardW,
      height: box.cardH,
      generation,
      density: box.density,
      ahnen: box.ahnen,
      lineSlot: getAncestorLineSlot(box.ahnen),
      parentNodeKey,
      edgeFromParentD,
      hasMoreAncestors: box.hasHiddenParents,
      canCollapseAncestors: box.canCollapseAncestors,
      missingFather: box.missingFather,
      missingMother: box.missingMother,
    });
  }

  const nextDepth = box.depth + 1;
  const parentTopY = getVertAncRowTopY(nextDepth, scaled);
  const nextM = getVertMetrics(nextDepth, scaled);

  if (box.father && box.mother) {
    const fatherCenterX = childCenterX + box.fatherOffsetX;
    const motherCenterX = childCenterX + box.motherOffsetX;

    const fatherRight = fatherCenterX + box.father.cardW / 2;
    const motherLeft = motherCenterX - box.mother.cardW / 2;
    const midY = parentTopY + box.father.cardH / 2;
    const unionX = (fatherRight + motherLeft) / 2;
    const elbowY = childTopY - nextM.vGap / 2;

    const fatherEdgeD = `M ${childCenterX} ${childTopY} L ${childCenterX} ${elbowY} L ${unionX} ${elbowY} L ${unionX} ${midY} L ${fatherRight} ${midY}`;
    const motherEdgeD = `M ${childCenterX} ${childTopY} L ${childCenterX} ${elbowY} L ${unionX} ${elbowY} L ${unionX} ${midY} L ${motherLeft} ${midY}`;

    placeAncestorsAbove(
      box.father,
      fatherCenterX,
      generation - 1,
      nodes,
      edges,
      marriages,
      false,
      `${keyPrefix}F`,
      scaled,
      selfKey,
      fatherEdgeD,
    );
    placeAncestorsAbove(
      box.mother,
      motherCenterX,
      generation - 1,
      nodes,
      edges,
      marriages,
      false,
      `${keyPrefix}M`,
      scaled,
      selfKey,
      motherEdgeD,
    );

    edges.push({
      key: `anc-sp-${keyPrefix}`,
      kind: 'spouse',
      d: `M ${fatherRight} ${midY} L ${motherLeft} ${midY}`,
    });

    if (box.familyId && box.marriageYear && box.father.density !== 'micro') {
      const badgeY = motherLeft - fatherRight < 52 ? parentTopY - 11 : midY;
      marriages.push({
        key: `anc-marr-${keyPrefix}`,
        familyId: box.familyId,
        x: unionX,
        y: badgeY,
        label: `m. ${box.marriageYear}`,
        relatedNodeKeys: [
          `${keyPrefix}F-${box.father.personId}`,
          `${keyPrefix}M-${box.mother.personId}`,
        ],
      });
    }

    edges.push({
      key: `anc-ch-${keyPrefix}`,
      kind: 'parent-child',
      d: `M ${unionX} ${midY} L ${unionX} ${elbowY} L ${childCenterX} ${elbowY} L ${childCenterX} ${childTopY}`,
    });
  } else if (box.father || box.mother) {
    const single = (box.father || box.mother)!;
    const parentCenterX = childCenterX;
    const singleEdgeD = `M ${childCenterX} ${childTopY} L ${parentCenterX} ${parentTopY + single.cardH}`;
    placeAncestorsAbove(
      single,
      parentCenterX,
      generation - 1,
      nodes,
      edges,
      marriages,
      false,
      `${keyPrefix}P`,
      scaled,
      selfKey,
      singleEdgeD,
    );
    edges.push({
      key: `anc-single-${keyPrefix}`,
      kind: 'parent-child',
      d: `M ${parentCenterX} ${parentTopY + single.cardH} L ${childCenterX} ${childTopY}`,
    });
  }
}

// ============================================================================
// Descendant Subtree (Vertical - Downward)
// ============================================================================
interface DescFamilyBox {
  familyId: string;
  spouseId?: string;
  marriageYear?: number;
  children: DescBox[];
}

interface DescBox {
  personId: string;
  depth: number;
  cardW: number;
  cardH: number;
  spouseGap: number;
  density: CardDensity;
  families: DescFamilyBox[];
  topRowWidth: number;
  childOffsetsX: number[][]; // per family, offset from this person's centerX
  leftContour: number[]; // relative to this person's centerX = 0
  rightContour: number[];
  hasHiddenDescendants: boolean;
  canCollapseDescendants: boolean;
}

function measureDescendants(
  data: FamilyTreeData,
  personId: string,
  depth: number,
  maxDepth: number,
  visited: Set<string>,
  opts: TreeLayoutOptions,
): DescBox {
  const scaled = Boolean(opts.generationScaledCards);
  const contour = Boolean(opts.contourPacking);
  const m = getVertMetrics(depth, scaled);
  const spFams = getSpouseFamilies(data, personId);
  const hasChildren = spFams.some((f) => f.children.length > 0);

  const isCollapsed = Boolean(opts.collapsedDescendants?.has(personId));
  const isExpanded = Boolean(opts.expandedDescendants?.has(personId));
  const shouldRecurse = !isCollapsed && (depth < maxDepth || (isExpanded && depth < MAX_BRANCH_EXPAND_DEPTH));

  if (!shouldRecurse) {
    const families: DescFamilyBox[] =
      depth === 0
        ? spFams.map((f) => ({
            familyId: f.familyId,
            spouseId: f.spouseId,
            marriageYear: f.marriageYear,
            children: [],
          }))
        : [];
    const spouseCount = families.filter((f) => Boolean(f.spouseId)).length;
    const topRowWidth = m.w + spouseCount * (m.w + m.spouseGap);
    return {
      personId,
      depth,
      cardW: m.w,
      cardH: m.h,
      spouseGap: m.spouseGap,
      density: m.density,
      families,
      topRowWidth,
      childOffsetsX: families.map(() => []),
      leftContour: [-m.w / 2],
      rightContour: [topRowWidth - m.w / 2],
      hasHiddenDescendants: hasChildren,
      canCollapseDescendants: false,
    };
  }

  const families: DescFamilyBox[] = [];
  for (const f of spFams) {
    const childBoxes: DescBox[] = [];
    for (const cid of f.children) {
      if (visited.has(cid)) continue;
      const nextVisited = new Set(visited);
      nextVisited.add(cid);
      childBoxes.push(measureDescendants(data, cid, depth + 1, maxDepth, nextVisited, opts));
    }
    families.push({
      familyId: f.familyId,
      spouseId: f.spouseId,
      marriageYear: f.marriageYear,
      children: childBoxes,
    });
  }

  const spouseCount = families.filter((f) => Boolean(f.spouseId)).length;
  const topRowWidth = m.w + spouseCount * (m.w + m.spouseGap);

  // Flatten all children across families for sequential left-to-right packing
  const flatChildren: { fi: number; ci: number; box: DescBox }[] = [];
  families.forEach((f, fi) => {
    f.children.forEach((box, ci) => {
      flatChildren.push({ fi, ci, box });
    });
  });

  const leftContour: number[] = [-m.w / 2];
  const rightContour: number[] = [topRowWidth - m.w / 2];
  const childOffsetsX: number[][] = families.map((f) => new Array<number>(f.children.length).fill(0));

  if (flatChildren.length > 0) {
    const rawOffsets: number[] = [];
    let accLeft: number[] = [];
    let accRight: number[] = [];

    const familyGroupGap = Math.round(getVertMetrics(depth + 1, scaled).hGap * 0.75);
    for (let idx = 0; idx < flatChildren.length; idx++) {
      const { fi, box } = flatChildren[idx];
      let offset = 0;
      if (idx > 0) {
        const extraGroupGap = fi !== flatChildren[idx - 1].fi ? familyGroupGap : 0;
        if (contour) {
          const shared = Math.min(accRight.length, box.leftContour.length);
          offset = -Infinity;
          for (let lvl = 0; lvl < shared; lvl++) {
            const gap = getVertMetrics(depth + 1 + lvl, scaled).hGap + (lvl === 0 ? extraGroupGap : 0);
            offset = Math.max(offset, accRight[lvl] - box.leftContour[lvl] + gap);
          }
          if (!Number.isFinite(offset)) {
            offset =
              accRight[0] - box.leftContour[0] + getVertMetrics(depth + 1, scaled).hGap + extraGroupGap;
          }
        } else {
          const gap = getVertMetrics(depth + 1, scaled).hGap + extraGroupGap;
          const prevMax = Math.max(...accRight);
          const curMin = Math.min(...box.leftContour);
          offset = prevMax - curMin + gap;
        }
      }
      rawOffsets.push(offset);

      const newLen = Math.max(accLeft.length, box.leftContour.length);
      const nextLeft: number[] = [];
      const nextRight: number[] = [];
      for (let lvl = 0; lvl < newLen; lvl++) {
        const aL = lvl < accLeft.length ? accLeft[lvl] : Infinity;
        const bL = lvl < box.leftContour.length ? box.leftContour[lvl] + offset : Infinity;
        const aR = lvl < accRight.length ? accRight[lvl] : -Infinity;
        const bR = lvl < box.rightContour.length ? box.rightContour[lvl] + offset : -Infinity;
        nextLeft.push(Math.min(aL, bL));
        nextRight.push(Math.max(aR, bR));
      }
      accLeft = nextLeft;
      accRight = nextRight;
    }

    // Center child block under the midpoint of the active family union anchors
    const activeAnchorXs: number[] = [];
    let spouseIdx = 0;
    let curSpouseLeft = m.w / 2 + m.spouseGap;
    for (const f of families) {
      let anchorX = 0;
      if (f.spouseId) {
        anchorX = spouseIdx === 0 ? m.w / 2 + m.spouseGap / 2 : curSpouseLeft + m.w / 2;
        curSpouseLeft += m.w + m.spouseGap;
        spouseIdx++;
      }
      if (f.children.length > 0) {
        activeAnchorXs.push(anchorX);
      }
    }
    const anchorMidX =
      activeAnchorXs.length > 0 ? (Math.min(...activeAnchorXs) + Math.max(...activeAnchorXs)) / 2 : 0;
    const spanCenter = (rawOffsets[0] + rawOffsets[rawOffsets.length - 1]) / 2;
    const shift = anchorMidX - spanCenter;

    flatChildren.forEach(({ fi, ci }, idx) => {
      childOffsetsX[fi][ci] = rawOffsets[idx] + shift;
    });

    for (let lvl = 0; lvl < accLeft.length; lvl++) {
      leftContour.push(accLeft[lvl] + shift);
      rightContour.push(accRight[lvl] + shift);
    }
  }

  return {
    personId,
    depth,
    cardW: m.w,
    cardH: m.h,
    spouseGap: m.spouseGap,
    density: m.density,
    families,
    topRowWidth,
    childOffsetsX,
    leftContour,
    rightContour,
    hasHiddenDescendants: false,
    canCollapseDescendants: flatChildren.length > 0,
  };
}

function placeDescendants(
  box: DescBox,
  personCenterX: number,
  generation: number,
  nodes: PositionedNode[],
  edges: TreeEdge[],
  marriages: MarriageBadge[],
  keyPrefix: string,
  scaled: boolean,
  focusPersonId?: string,
  parentNodeKey?: string,
  edgeFromParentD?: string,
): { personCenterX: number } {
  const topY = getVertDescRowTopY(box.depth, scaled);
  const personX = personCenterX - box.cardW / 2;
  const selfKey = `${keyPrefix}-${box.personId}`;

  nodes.push({
    key: selfKey,
    personId: box.personId,
    x: personX,
    y: topY,
    width: box.cardW,
    height: box.cardH,
    generation,
    density: box.density,
    parentNodeKey,
    edgeFromParentD,
    isFocus: box.personId === focusPersonId && generation === 0,
    hasMoreDescendants: box.hasHiddenDescendants,
    canCollapseDescendants: box.canCollapseDescendants,
  });

  const nextDepth = box.depth + 1;
  const childY = getVertDescRowTopY(nextDepth, scaled);
  const nextM = getVertMetrics(nextDepth, scaled);
  const defaultBusY = topY + box.cardH + nextM.vGap / 2;

  const activeFamilyIds = box.families.filter((f) => f.children.length > 0).map((f) => f.familyId);
  const familyBusY = new Map<string, number>();
  if (activeFamilyIds.length <= 1) {
    for (const fid of activeFamilyIds) {
      familyBusY.set(fid, defaultBusY);
    }
  } else {
    const pad = Math.max(8, Math.round(nextM.vGap * 0.26));
    const laneTopY = topY + box.cardH + pad;
    const laneBotY = childY - pad;
    activeFamilyIds.forEach((fid, rank) => {
      const y =
        laneBotY >= laneTopY
          ? laneTopY + (rank / (activeFamilyIds.length - 1)) * (laneBotY - laneTopY)
          : defaultBusY;
      familyBusY.set(fid, y);
    });
  }

  const familyUnionX = new Map<string, { x: number; y: number }>();
  const familyChildPathBase = new Map<string, { parentKey: string; prefixD: string }>();
  const familyMarriageBadge = new Map<string, MarriageBadge>();
  let curSpouseX = personX + box.cardW + box.spouseGap;
  let spouseIdx = 0;

  for (let i = 0; i < box.families.length; i++) {
    const fam = box.families[i];
    const famBusY = familyBusY.get(fam.familyId) ?? defaultBusY;
    if (fam.spouseId) {
      const isPrimarySpouse = spouseIdx === 0;
      const spouseKey = `${keyPrefix}-sp-${i}-${fam.spouseId}`;
      const leftEdge = isPrimarySpouse ? personX + box.cardW : curSpouseX - box.spouseGap;
      const midY = topY + box.cardH / 2;
      const unionX = curSpouseX - box.spouseGap / 2;
      const bridgeY = topY - 12 - Math.max(0, spouseIdx - 1) * 10;
      const spouseEdgeD = isPrimarySpouse
        ? `M ${personX + box.cardW} ${midY} L ${curSpouseX} ${midY}`
        : `M ${personCenterX} ${topY} L ${personCenterX} ${bridgeY} L ${curSpouseX + box.cardW / 2} ${bridgeY} L ${curSpouseX + box.cardW / 2} ${topY}`;

      nodes.push({
        key: spouseKey,
        personId: fam.spouseId,
        x: curSpouseX,
        y: topY,
        width: box.cardW,
        height: box.cardH,
        generation,
        density: box.density,
        parentNodeKey: selfKey,
        edgeFromParentD: spouseEdgeD,
        isSpouse: true,
      });

      edges.push({
        key: `desc-sp-${keyPrefix}-${i}`,
        kind: 'spouse',
        d: spouseEdgeD,
      });

      if (fam.marriageYear && box.density !== 'micro') {
        const badge: MarriageBadge = {
          key: `desc-marr-${keyPrefix}-${i}`,
          familyId: fam.familyId,
          x: isPrimarySpouse ? unionX : curSpouseX + box.cardW / 2,
          y: isPrimarySpouse ? topY - 11 : bridgeY - 2,
          label: `m. ${fam.marriageYear}`,
          relatedNodeKeys: [spouseKey],
        };
        marriages.push(badge);
        familyMarriageBadge.set(fam.familyId, badge);
      }

      const union = {
        x: isPrimarySpouse ? (leftEdge + curSpouseX) / 2 : curSpouseX + box.cardW / 2,
        y: isPrimarySpouse ? midY : topY + box.cardH,
      };
      familyUnionX.set(fam.familyId, union);

      if (isPrimarySpouse) {
        familyChildPathBase.set(fam.familyId, {
          parentKey: selfKey,
          prefixD: `M ${personX + box.cardW} ${midY} L ${union.x} ${midY} L ${union.x} ${famBusY}`,
        });
      } else {
        familyChildPathBase.set(fam.familyId, {
          parentKey: spouseKey,
          prefixD: `M ${union.x} ${union.y} L ${union.x} ${famBusY}`,
        });
      }

      curSpouseX += box.cardW + box.spouseGap;
      spouseIdx++;
    } else {
      familyUnionX.set(fam.familyId, { x: personCenterX, y: topY + box.cardH });
      familyChildPathBase.set(fam.familyId, {
        parentKey: selfKey,
        prefixD: `M ${personCenterX} ${topY + box.cardH} L ${personCenterX} ${famBusY}`,
      });
    }
  }

  for (let fi = 0; fi < box.families.length; fi++) {
    const fam = box.families[fi];
    if (fam.children.length === 0) continue;
    const famBusY = familyBusY.get(fam.familyId) ?? defaultBusY;
    const union = familyUnionX.get(fam.familyId) || { x: personCenterX, y: topY + box.cardH };
    const pathBase = familyChildPathBase.get(fam.familyId) || {
      parentKey: selfKey,
      prefixD: `M ${union.x} ${union.y} L ${union.x} ${famBusY}`,
    };
    const marriageBadge = familyMarriageBadge.get(fam.familyId);
    const childCenters: number[] = [];

    for (let ci = 0; ci < fam.children.length; ci++) {
      const cbox = fam.children[ci];
      const cCenterX = personCenterX + box.childOffsetsX[fi][ci];
      const childKeyPrefix = `${keyPrefix}C${fi}_${ci}`;
      const childEdgeD = `${pathBase.prefixD} L ${cCenterX} ${famBusY} L ${cCenterX} ${childY}`;
      if (marriageBadge) {
        marriageBadge.relatedNodeKeys?.push(`${childKeyPrefix}-${cbox.personId}`);
      }
      const placed = placeDescendants(
        cbox,
        cCenterX,
        generation + 1,
        nodes,
        edges,
        marriages,
        childKeyPrefix,
        scaled,
        undefined,
        pathBase.parentKey,
        childEdgeD,
      );
      childCenters.push(placed.personCenterX);
    }

    if (childCenters.length > 0) {
      const minC = Math.min(...childCenters);
      const maxC = Math.max(...childCenters);
      edges.push({
        key: `desc-stem-${keyPrefix}-${fi}`,
        kind: 'parent-child',
        d: `M ${union.x} ${union.y} L ${union.x} ${famBusY}`,
      });
      const busLeft = Math.min(union.x, minC);
      const busRight = Math.max(union.x, maxC);
      if (busRight > busLeft) {
        edges.push({
          key: `desc-bus-${keyPrefix}-${fi}`,
          kind: 'parent-child',
          d: `M ${busLeft} ${famBusY} L ${busRight} ${famBusY}`,
        });
      }
      childCenters.forEach((cx, ci) => {
        edges.push({
          key: `desc-drop-${keyPrefix}-${fi}-${ci}`,
          kind: 'parent-child',
          d: `M ${cx} ${famBusY} L ${cx} ${childY}`,
        });
      });
    }
  }

  return { personCenterX };
}

// ============================================================================
// Horizontal Layout (Descendants Left <- Focus -> Ancestors Right)
// ============================================================================
interface HorizAncBox {
  personId?: string;
  childId?: string;
  role?: 'father' | 'mother';
  depth: number;
  ahnen: number;
  cardW: number;
  cardH: number;
  density: CardDensity;
  father?: HorizAncBox;
  mother?: HorizAncBox;
  fatherOffsetY: number;
  motherOffsetY: number;
  topContour: number[];
  bottomContour: number[];
  hasHiddenParents: boolean;
  canCollapseAncestors: boolean;
  missingFather: boolean;
  missingMother: boolean;
}

function measureHorizAncestors(
  data: FamilyTreeData,
  personId: string | undefined,
  depth: number,
  maxDepth: number,
  visited: Set<string>,
  opts: TreeLayoutOptions,
  placeholderMeta?: { childId: string; role: 'father' | 'mother' },
  ahnen = 1,
): HorizAncBox | undefined {
  const scaled = Boolean(opts.generationScaledCards);
  const contour = Boolean(opts.contourPacking);
  const inlineTriggers = Boolean(opts.inlineParentTriggers);
  const m = getHorizMetrics(depth, scaled);

  if (!personId || !data.people[personId]) {
    if (!inlineTriggers && placeholderMeta && depth <= 3) {
      return {
        childId: placeholderMeta.childId,
        role: placeholderMeta.role,
        depth,
        ahnen,
        cardW: m.w,
        cardH: m.h,
        density: m.density,
        fatherOffsetY: 0,
        motherOffsetY: 0,
        topContour: [-m.h / 2],
        bottomContour: [m.h / 2],
        hasHiddenParents: false,
        canCollapseAncestors: false,
        missingFather: false,
        missingMother: false,
      };
    }
    return undefined;
  }

  const { fatherId, motherId } = getParents(data, personId);
  const isCollapsed = Boolean(opts.collapsedAncestors?.has(personId));
  const isExpanded = Boolean(opts.expandedAncestors?.has(personId));
  const shouldRecurse = !isCollapsed && (depth < maxDepth || (isExpanded && depth < MAX_BRANCH_EXPAND_DEPTH));

  if (!shouldRecurse) {
    return {
      personId,
      depth,
      ahnen,
      cardW: m.w,
      cardH: m.h,
      density: m.density,
      fatherOffsetY: 0,
      motherOffsetY: 0,
      topContour: [-m.h / 2],
      bottomContour: [m.h / 2],
      hasHiddenParents: Boolean(fatherId || motherId),
      canCollapseAncestors: false,
      missingFather: !fatherId,
      missingMother: !motherId,
    };
  }

  const fatherVisited = new Set(visited);
  if (fatherId) fatherVisited.add(fatherId);
  const father =
    fatherId && visited.has(fatherId)
      ? undefined
      : measureHorizAncestors(
          data,
          fatherId,
          depth + 1,
          maxDepth,
          fatherVisited,
          opts,
          {
            childId: personId,
            role: 'father',
          },
          ahnen * 2,
        );

  const motherVisited = new Set(visited);
  if (motherId) motherVisited.add(motherId);
  const mother =
    motherId && visited.has(motherId)
      ? undefined
      : measureHorizAncestors(
          data,
          motherId,
          depth + 1,
          maxDepth,
          motherVisited,
          opts,
          {
            childId: personId,
            role: 'mother',
          },
          ahnen * 2 + 1,
        );

  let fatherOffsetY = 0;
  let motherOffsetY = 0;
  const topContour: number[] = [-m.h / 2];
  const bottomContour: number[] = [m.h / 2];

  if (father && mother) {
    const nextM = getHorizMetrics(depth + 1, scaled);
    let sep = father.cardH / 2 + mother.cardH / 2 + nextM.rowGap;

    if (contour) {
      const shared = Math.min(father.bottomContour.length, mother.topContour.length);
      for (let lvl = 0; lvl < shared; lvl++) {
        const gap = getHorizMetrics(depth + 1 + lvl, scaled).rowGap;
        sep = Math.max(sep, father.bottomContour[lvl] - mother.topContour[lvl] + gap);
      }
    } else {
      const fMax = Math.max(...father.bottomContour);
      const mMin = Math.min(...mother.topContour);
      sep = Math.max(sep, fMax - mMin + nextM.rowGap);
    }

    fatherOffsetY = -sep / 2;
    motherOffsetY = sep / 2;

    const maxLen = Math.max(father.topContour.length, mother.topContour.length);
    for (let lvl = 0; lvl < maxLen; lvl++) {
      const fT = lvl < father.topContour.length ? father.topContour[lvl] + fatherOffsetY : Infinity;
      const mT = lvl < mother.topContour.length ? mother.topContour[lvl] + motherOffsetY : Infinity;
      const fB = lvl < father.bottomContour.length ? father.bottomContour[lvl] + fatherOffsetY : -Infinity;
      const mB = lvl < mother.bottomContour.length ? mother.bottomContour[lvl] + motherOffsetY : -Infinity;
      topContour.push(Math.min(fT, mT));
      bottomContour.push(Math.max(fB, mB));
    }
  } else if (father || mother) {
    const single = (father || mother)!;
    for (let lvl = 0; lvl < single.topContour.length; lvl++) {
      topContour.push(single.topContour[lvl]);
      bottomContour.push(single.bottomContour[lvl]);
    }
  }

  return {
    personId,
    depth,
    ahnen,
    cardW: m.w,
    cardH: m.h,
    density: m.density,
    father,
    mother,
    fatherOffsetY,
    motherOffsetY,
    topContour,
    bottomContour,
    hasHiddenParents: false,
    canCollapseAncestors: Boolean(father?.personId || mother?.personId),
    missingFather: !fatherId,
    missingMother: !motherId,
  };
}

function placeHorizAncestorsRight(
  box: HorizAncBox,
  gen: number,
  centerY: number,
  nodes: PositionedNode[],
  placeholders: PlaceholderNode[],
  edges: TreeEdge[],
  skipSelf: boolean,
  keyPrefix: string,
  scaled: boolean,
  childAnchor?: { x: number; y: number },
  parentNodeKey?: string,
): void {
  const x = getHorizAncColX(gen, scaled);
  const y = centerY - box.cardH / 2;
  const selfKey = skipSelf ? parentNodeKey : box.personId ? `${keyPrefix}-${box.personId}` : undefined;

  if (!skipSelf) {
    if (box.personId) {
      let edgeD: string | undefined;
      if (childAnchor) {
        const midX = (childAnchor.x + x) / 2;
        edgeD = `M ${childAnchor.x} ${childAnchor.y} L ${midX} ${childAnchor.y} L ${midX} ${centerY} L ${x} ${centerY}`;
        edges.push({
          key: `h-anc-e-${keyPrefix}`,
          kind: 'parent-child',
          d: edgeD,
        });
      }
      nodes.push({
        key: `${keyPrefix}-${box.personId}`,
        personId: box.personId,
        x,
        y,
        width: box.cardW,
        height: box.cardH,
        generation: -gen,
        density: box.density,
        ahnen: box.ahnen,
        lineSlot: getAncestorLineSlot(box.ahnen),
        parentNodeKey,
        edgeFromParentD: edgeD,
        hasMoreAncestors: box.hasHiddenParents,
        canCollapseAncestors: box.canCollapseAncestors,
        missingFather: box.missingFather,
        missingMother: box.missingMother,
      });
    } else if (box.childId && box.role) {
      placeholders.push({
        key: `h-ph-${keyPrefix}-${box.childId}-${box.role}`,
        childId: box.childId,
        role: box.role,
        x,
        y,
        width: box.cardW,
        height: box.cardH,
      });
      if (childAnchor) {
        const midX = (childAnchor.x + x) / 2;
        edges.push({
          key: `h-ph-e-${keyPrefix}`,
          kind: 'placeholder',
          d: `M ${childAnchor.x} ${childAnchor.y} L ${midX} ${childAnchor.y} L ${midX} ${centerY} L ${x} ${centerY}`,
        });
      }
      return;
    }
  }

  const nextAnchor = { x: x + box.cardW, y: centerY };
  if (box.father && box.mother) {
    placeHorizAncestorsRight(
      box.father,
      gen + 1,
      centerY + box.fatherOffsetY,
      nodes,
      placeholders,
      edges,
      false,
      `${keyPrefix}F`,
      scaled,
      nextAnchor,
      selfKey,
    );
    placeHorizAncestorsRight(
      box.mother,
      gen + 1,
      centerY + box.motherOffsetY,
      nodes,
      placeholders,
      edges,
      false,
      `${keyPrefix}M`,
      scaled,
      nextAnchor,
      selfKey,
    );
  } else if (box.father || box.mother) {
    const single = (box.father || box.mother)!;
    placeHorizAncestorsRight(
      single,
      gen + 1,
      centerY,
      nodes,
      placeholders,
      edges,
      false,
      `${keyPrefix}P`,
      scaled,
      nextAnchor,
      selfKey,
    );
  }
}

interface HorizDescFamilyBox {
  familyId: string;
  spouseId?: string;
  marriageYear?: number;
  children: HorizDescBox[];
}

interface HorizDescBox {
  personId: string;
  depth: number;
  cardW: number;
  cardH: number;
  spouseGap: number;
  density: CardDensity;
  families: HorizDescFamilyBox[];
  unitHeight: number;
  childOffsetsY: number[][];
  topContour: number[]; // relative to personCenterY = 0
  bottomContour: number[];
  hasHiddenDescendants: boolean;
  canCollapseDescendants: boolean;
}

function measureHorizDescendants(
  data: FamilyTreeData,
  personId: string,
  depth: number,
  maxDepth: number,
  visited: Set<string>,
  opts: TreeLayoutOptions,
): HorizDescBox {
  const scaled = Boolean(opts.generationScaledCards);
  const contour = Boolean(opts.contourPacking);
  const m = getHorizMetrics(depth, scaled);
  const spFams = getSpouseFamilies(data, personId);
  const hasChildren = spFams.some((f) => f.children.length > 0);

  const isCollapsed = Boolean(opts.collapsedDescendants?.has(personId));
  const isExpanded = Boolean(opts.expandedDescendants?.has(personId));
  const shouldRecurse = !isCollapsed && (depth < maxDepth || (isExpanded && depth < MAX_BRANCH_EXPAND_DEPTH));

  if (!shouldRecurse) {
    const families: HorizDescFamilyBox[] =
      depth === 0
        ? spFams.map((f) => ({
            familyId: f.familyId,
            spouseId: f.spouseId,
            marriageYear: f.marriageYear,
            children: [],
          }))
        : [];
    const spouseCount = families.filter((f) => Boolean(f.spouseId)).length;
    const unitHeight = m.h + spouseCount * (m.h + m.spouseGap);
    return {
      personId,
      depth,
      cardW: m.w,
      cardH: m.h,
      spouseGap: m.spouseGap,
      density: m.density,
      families,
      unitHeight,
      childOffsetsY: families.map(() => []),
      topContour: [-m.h / 2],
      bottomContour: [unitHeight - m.h / 2],
      hasHiddenDescendants: hasChildren,
      canCollapseDescendants: false,
    };
  }

  const families: HorizDescFamilyBox[] = [];
  for (const f of spFams) {
    const childBoxes: HorizDescBox[] = [];
    for (const cid of f.children) {
      if (visited.has(cid)) continue;
      const nextVisited = new Set(visited);
      nextVisited.add(cid);
      childBoxes.push(measureHorizDescendants(data, cid, depth + 1, maxDepth, nextVisited, opts));
    }
    families.push({
      familyId: f.familyId,
      spouseId: f.spouseId,
      marriageYear: f.marriageYear,
      children: childBoxes,
    });
  }

  const spouseCount = families.filter((f) => Boolean(f.spouseId)).length;
  const unitHeight = m.h + spouseCount * (m.h + m.spouseGap);

  const flatChildren: { fi: number; ci: number; box: HorizDescBox }[] = [];
  families.forEach((f, fi) => {
    f.children.forEach((box, ci) => {
      flatChildren.push({ fi, ci, box });
    });
  });

  const topContour: number[] = [-m.h / 2];
  const bottomContour: number[] = [unitHeight - m.h / 2];
  const childOffsetsY: number[][] = families.map((f) => new Array<number>(f.children.length).fill(0));

  if (flatChildren.length > 0) {
    const rawOffsets: number[] = [];
    let accTop: number[] = [];
    let accBot: number[] = [];

    const familyGroupGap = Math.round(getHorizMetrics(depth + 1, scaled).rowGap * 1.15);
    for (let idx = 0; idx < flatChildren.length; idx++) {
      const { fi, box } = flatChildren[idx];
      let offset = 0;
      if (idx > 0) {
        const extraGroupGap = fi !== flatChildren[idx - 1].fi ? familyGroupGap : 0;
        if (contour) {
          const shared = Math.min(accBot.length, box.topContour.length);
          offset = -Infinity;
          for (let lvl = 0; lvl < shared; lvl++) {
            const gap = getHorizMetrics(depth + 1 + lvl, scaled).rowGap + (lvl === 0 ? extraGroupGap : 0);
            offset = Math.max(offset, accBot[lvl] - box.topContour[lvl] + gap);
          }
          if (!Number.isFinite(offset)) {
            offset =
              accBot[0] - box.topContour[0] + getHorizMetrics(depth + 1, scaled).rowGap + extraGroupGap;
          }
        } else {
          const gap = getHorizMetrics(depth + 1, scaled).rowGap + extraGroupGap;
          const prevMax = Math.max(...accBot);
          const curMin = Math.min(...box.topContour);
          offset = prevMax - curMin + gap;
        }
      }
      rawOffsets.push(offset);

      const newLen = Math.max(accTop.length, box.topContour.length);
      const nextTop: number[] = [];
      const nextBot: number[] = [];
      for (let lvl = 0; lvl < newLen; lvl++) {
        const aT = lvl < accTop.length ? accTop[lvl] : Infinity;
        const bT = lvl < box.topContour.length ? box.topContour[lvl] + offset : Infinity;
        const aB = lvl < accBot.length ? accBot[lvl] : -Infinity;
        const bB = lvl < box.bottomContour.length ? box.bottomContour[lvl] + offset : -Infinity;
        nextTop.push(Math.min(aT, bT));
        nextBot.push(Math.max(aB, bB));
      }
      accTop = nextTop;
      accBot = nextBot;
    }

    const activeAnchorYs: number[] = [];
    let spouseIdx = 0;
    let curSpouseTop = m.h / 2 + m.spouseGap;
    for (const f of families) {
      let anchorY = 0;
      if (f.spouseId) {
        anchorY = spouseIdx === 0 ? m.h / 2 + m.spouseGap / 2 : curSpouseTop + m.h / 2;
        curSpouseTop += m.h + m.spouseGap;
        spouseIdx++;
      }
      if (f.children.length > 0) {
        activeAnchorYs.push(anchorY);
      }
    }
    const anchorMidY =
      activeAnchorYs.length > 0 ? (Math.min(...activeAnchorYs) + Math.max(...activeAnchorYs)) / 2 : 0;
    const spanCenter = (rawOffsets[0] + rawOffsets[rawOffsets.length - 1]) / 2;
    const shift = anchorMidY - spanCenter;

    flatChildren.forEach(({ fi, ci }, idx) => {
      childOffsetsY[fi][ci] = rawOffsets[idx] + shift;
    });

    for (let lvl = 0; lvl < accTop.length; lvl++) {
      topContour.push(accTop[lvl] + shift);
      bottomContour.push(accBot[lvl] + shift);
    }
  }

  return {
    personId,
    depth,
    cardW: m.w,
    cardH: m.h,
    spouseGap: m.spouseGap,
    density: m.density,
    families,
    unitHeight,
    childOffsetsY,
    topContour,
    bottomContour,
    hasHiddenDescendants: false,
    canCollapseDescendants: flatChildren.length > 0,
  };
}

function placeHorizDescendantsLeft(
  box: HorizDescBox,
  gen: number,
  personCenterY: number,
  nodes: PositionedNode[],
  edges: TreeEdge[],
  marriages: MarriageBadge[],
  keyPrefix: string,
  scaled: boolean,
  focusPersonId?: string,
  parentNodeKey?: string,
  edgeFromParentD?: string,
): { personCenterY: number } {
  const x = getHorizDescColX(gen, scaled);
  const personY = personCenterY - box.cardH / 2;
  const selfKey = `${keyPrefix}-${box.personId}`;

  nodes.push({
    key: selfKey,
    personId: box.personId,
    x,
    y: personY,
    width: box.cardW,
    height: box.cardH,
    generation: gen,
    density: box.density,
    parentNodeKey,
    edgeFromParentD,
    isFocus: box.personId === focusPersonId && gen === 0,
    hasMoreDescendants: box.hasHiddenDescendants,
    canCollapseDescendants: box.canCollapseDescendants,
  });

  const nextDepth = gen + 1;
  const nextM = getHorizMetrics(nextDepth, scaled);
  const childRightX = getHorizDescColX(nextDepth, scaled) + nextM.w;
  const defaultBusX = (x + childRightX) / 2;
  const bracketOffset = Math.min(14, Math.max(8, Math.floor(nextM.colGap * 0.25)));
  const bracketX = x - bracketOffset;

  const activeFamilyIds = box.families.filter((f) => f.children.length > 0).map((f) => f.familyId);
  const firstSpouseFamily = box.families.find((f) => Boolean(f.spouseId));
  const hasPrimaryCoupleBracket = Boolean(firstSpouseFamily && firstSpouseFamily.children.length > 0);
  const familyBusX = new Map<string, number>();
  if (activeFamilyIds.length <= 1) {
    for (const fid of activeFamilyIds) {
      familyBusX.set(fid, defaultBusX);
    }
  } else {
    const rightLimit = (hasPrimaryCoupleBracket ? bracketX : x) - Math.min(10, Math.max(6, Math.floor(nextM.colGap * 0.18)));
    const leftLimit = childRightX + Math.min(14, Math.max(6, Math.floor(nextM.colGap * 0.25)));
    activeFamilyIds.forEach((fid, rank) => {
      const bx =
        rightLimit >= leftLimit
          ? rightLimit - (rank / (activeFamilyIds.length - 1)) * (rightLimit - leftLimit)
          : defaultBusX;
      familyBusX.set(fid, bx);
    });
  }

  const familyAnchors = new Map<string, { x: number; y: number }>();
  const familyChildPathBase = new Map<string, { parentKey: string; prefixD: string }>();
  const familyMarriageBadge = new Map<string, MarriageBadge>();
  let curSpouseY = personY + box.cardH + box.spouseGap;
  let spouseIdx = 0;

  for (let i = 0; i < box.families.length; i++) {
    const fam = box.families[i];
    const famBusX = familyBusX.get(fam.familyId) ?? defaultBusX;
    if (fam.spouseId) {
      const isPrimarySpouse = spouseIdx === 0;
      const spouseKey = `${keyPrefix}-sp-${i}-${fam.spouseId}`;
      const spouseY = curSpouseY;
      const spouseCenterY = spouseY + box.cardH / 2;
      const midX = x + box.cardW / 2;
      const bridgeX = x + box.cardW + 14 + Math.max(0, spouseIdx - 1) * 8;
      const spouseEdgeD = isPrimarySpouse
        ? `M ${midX} ${personY + box.cardH} L ${midX} ${spouseY}`
        : `M ${x + box.cardW} ${personCenterY} L ${bridgeX} ${personCenterY} L ${bridgeX} ${spouseCenterY} L ${x + box.cardW} ${spouseCenterY}`;

      nodes.push({
        key: spouseKey,
        personId: fam.spouseId,
        x,
        y: spouseY,
        width: box.cardW,
        height: box.cardH,
        generation: gen,
        density: box.density,
        parentNodeKey: selfKey,
        edgeFromParentD: spouseEdgeD,
        isSpouse: true,
      });

      edges.push({
        key: `h-sp-${keyPrefix}-${i}`,
        kind: 'spouse',
        d: spouseEdgeD,
      });

      if (fam.marriageYear && box.density !== 'micro') {
        const badge: MarriageBadge = {
          key: `h-marr-${keyPrefix}-${i}`,
          familyId: fam.familyId,
          x: isPrimarySpouse ? midX : bridgeX,
          y: isPrimarySpouse ? personY + box.cardH + box.spouseGap / 2 : spouseY - box.spouseGap / 2,
          label: `m. ${fam.marriageYear}`,
          relatedNodeKeys: [spouseKey],
        };
        marriages.push(badge);
        familyMarriageBadge.set(fam.familyId, badge);
      }

      if (fam.children.length > 0 && isPrimarySpouse) {
        const unionY = (personCenterY + spouseCenterY) / 2;
        edges.push({
          key: `h-brk-${keyPrefix}-${i}`,
          kind: 'parent-child',
          d: `M ${x} ${personCenterY} L ${bracketX} ${personCenterY} L ${bracketX} ${spouseCenterY} L ${x} ${spouseCenterY}`,
        });
        familyAnchors.set(fam.familyId, { x: bracketX, y: unionY });
        familyChildPathBase.set(fam.familyId, {
          parentKey: selfKey,
          prefixD: `M ${x} ${personCenterY} L ${bracketX} ${personCenterY} L ${bracketX} ${unionY} L ${famBusX} ${unionY}`,
        });
      } else {
        familyAnchors.set(fam.familyId, { x, y: spouseCenterY });
        familyChildPathBase.set(fam.familyId, {
          parentKey: spouseKey,
          prefixD: `M ${x} ${spouseCenterY} L ${famBusX} ${spouseCenterY}`,
        });
      }

      curSpouseY += box.cardH + box.spouseGap;
      spouseIdx++;
    } else {
      familyAnchors.set(fam.familyId, { x, y: personCenterY });
      familyChildPathBase.set(fam.familyId, {
        parentKey: selfKey,
        prefixD: `M ${x} ${personCenterY} L ${famBusX} ${personCenterY}`,
      });
    }
  }

  for (let fi = 0; fi < box.families.length; fi++) {
    const fam = box.families[fi];
    if (fam.children.length === 0) continue;
    const famBusX = familyBusX.get(fam.familyId) ?? defaultBusX;
    const anchor = familyAnchors.get(fam.familyId) || { x, y: personCenterY };
    const pathBase = familyChildPathBase.get(fam.familyId) || {
      parentKey: selfKey,
      prefixD: `M ${anchor.x} ${anchor.y} L ${famBusX} ${anchor.y}`,
    };
    const marriageBadge = familyMarriageBadge.get(fam.familyId);
    const childCenters: number[] = [];

    for (let ci = 0; ci < fam.children.length; ci++) {
      const cbox = fam.children[ci];
      const cCenterY = personCenterY + box.childOffsetsY[fi][ci];
      const childKeyPrefix = `${keyPrefix}C${fi}_${ci}`;
      const childEdgeD = `${pathBase.prefixD} L ${famBusX} ${cCenterY} L ${childRightX} ${cCenterY}`;
      if (marriageBadge) {
        marriageBadge.relatedNodeKeys?.push(`${childKeyPrefix}-${cbox.personId}`);
      }
      const placed = placeHorizDescendantsLeft(
        cbox,
        nextDepth,
        cCenterY,
        nodes,
        edges,
        marriages,
        childKeyPrefix,
        scaled,
        undefined,
        pathBase.parentKey,
        childEdgeD,
      );
      childCenters.push(placed.personCenterY);
    }

    if (childCenters.length > 0) {
      const minY = Math.min(...childCenters);
      const maxY = Math.max(...childCenters);
      edges.push({
        key: `h-desc-stem-${keyPrefix}-${fi}`,
        kind: 'parent-child',
        d: `M ${anchor.x} ${anchor.y} L ${famBusX} ${anchor.y}`,
      });
      const busTop = Math.min(anchor.y, minY);
      const busBottom = Math.max(anchor.y, maxY);
      if (busBottom > busTop) {
        edges.push({
          key: `h-desc-bus-${keyPrefix}-${fi}`,
          kind: 'parent-child',
          d: `M ${famBusX} ${busTop} L ${famBusX} ${busBottom}`,
        });
      }
      childCenters.forEach((cy, ci) => {
        edges.push({
          key: `h-desc-drop-${keyPrefix}-${fi}-${ci}`,
          kind: 'parent-child',
          d: `M ${famBusX} ${cy} L ${childRightX} ${cy}`,
        });
      });
    }
  }

  return { personCenterY };
}

function layoutHorizontal(
  data: FamilyTreeData,
  focusId: string,
  ancestorDepth: number,
  descendantDepth: number,
  showSiblings = false,
  opts: TreeLayoutOptions = {},
): TreeLayoutResult {
  const nodes: PositionedNode[] = [];
  const placeholders: PlaceholderNode[] = [];
  const edges: TreeEdge[] = [];
  const marriages: MarriageBadge[] = [];

  const scaled = Boolean(opts.generationScaledCards);
  const clampedAnc = Math.max(0, Math.min(7, ancestorDepth));
  const clampedDesc = Math.max(0, Math.min(7, descendantDepth));

  const descBox = measureHorizDescendants(data, focusId, 0, clampedDesc, new Set([focusId]), opts);
  const { personCenterY } = placeHorizDescendantsLeft(
    descBox,
    0,
    0,
    nodes,
    edges,
    marriages,
    'HD',
    scaled,
    focusId,
  );

  const focusNode = nodes.find((n) => n.isFocus);
  const ancBox = measureHorizAncestors(data, focusId, 0, clampedAnc, new Set([focusId]), opts);
  if (ancBox) {
    placeHorizAncestorsRight(
      ancBox,
      0,
      personCenterY,
      nodes,
      placeholders,
      edges,
      true,
      'HA',
      scaled,
      undefined,
      focusNode?.key,
    );
    if (focusNode) {
      focusNode.hasMoreAncestors = ancBox.hasHiddenParents;
      focusNode.canCollapseAncestors = ancBox.canCollapseAncestors;
      focusNode.missingFather = ancBox.missingFather;
      focusNode.missingMother = ancBox.missingMother;
    }
  }

  if (showSiblings) {
    const spouseIds = new Set(
      descBox.families.map((f) => f.spouseId).filter((id): id is string => Boolean(id)),
    );
    const { full, paternalHalf, maternalHalf } = getGroupedSiblings(data, focusId, spouseIds);
    const { fatherId, motherId } = getParents(data, focusId);
    const fatherNode = fatherId
      ? nodes.find((n) => n.generation === -1 && n.personId === fatherId)
      : undefined;
    const motherNode = motherId
      ? nodes.find((n) => n.generation === -1 && n.personId === motherId)
      : undefined;

    let col0Top = personCenterY - PED_H / 2;
    const col0Bottom = Math.max(
      personCenterY + PED_H / 2,
      ...nodes.filter((n) => n.generation === 0).map((n) => n.y + n.height),
    );

    if (full.length > 0) {
      const focusTopY = col0Top;
      const fullBusX = PED_W + 12;
      const topSibCenterY = focusTopY - full.length * (PED_H + PED_ROW_GAP) + PED_H / 2;

      for (let i = 0; i < full.length; i++) {
        const sibId = full[i];
        const stepsUp = full.length - i;
        const sibY = focusTopY - stepsUp * (PED_H + PED_ROW_GAP);
        const sibCenterY = sibY + PED_H / 2;
        const hasDesc = getSpouseFamilies(data, sibId).some((f) => f.children.length > 0);
        nodes.push({
          key: `HS-${i}-${sibId}`,
          personId: sibId,
          x: 0,
          y: sibY,
          width: PED_W,
          height: PED_H,
          generation: 0,
          density: 'full',
          parentNodeKey: focusNode?.key,
          edgeFromParentD: `M ${PED_W} ${personCenterY} L ${fullBusX} ${personCenterY} L ${fullBusX} ${sibCenterY} L ${PED_W} ${sibCenterY}`,
          isSibling: true,
          hasMoreDescendants: hasDesc,
        });
        edges.push({
          key: `h-sib-tick-${i}`,
          kind: 'parent-child',
          d: `M ${PED_W} ${sibCenterY} L ${fullBusX} ${sibCenterY}`,
        });
      }

      col0Top = focusTopY - full.length * (PED_H + PED_ROW_GAP);

      edges.push({
        key: 'h-sib-bus',
        kind: 'parent-child',
        d: `M ${fullBusX} ${topSibCenterY} L ${fullBusX} ${personCenterY}`,
      });
      edges.push({
        key: 'h-sib-focus-tick',
        kind: 'parent-child',
        d: `M ${PED_W} ${personCenterY} L ${fullBusX} ${personCenterY}`,
      });
    }

    if (paternalHalf.length > 0 && fatherNode) {
      const totalH = paternalHalf.length * PED_H + (paternalHalf.length - 1) * PED_ROW_GAP;
      const fatherCenterY = fatherNode.y + fatherNode.height / 2;
      const fatherEntryY = fatherCenterY - 14;
      const maxTop = col0Top - (PED_ROW_GAP + 14) - totalH;
      const startY = Math.min(fatherCenterY - totalH / 2, maxTop);
      const halfBusX = PED_W + 20;
      const centers: number[] = [];

      for (let i = 0; i < paternalHalf.length; i++) {
        const sibId = paternalHalf[i];
        const sibY = startY + i * (PED_H + PED_ROW_GAP);
        const sibCenterY = sibY + PED_H / 2;
        centers.push(sibCenterY);
        const hasDesc = getSpouseFamilies(data, sibId).some((f) => f.children.length > 0);
        nodes.push({
          key: `HS-pat-${i}-${sibId}`,
          personId: sibId,
          x: 0,
          y: sibY,
          width: PED_W,
          height: PED_H,
          generation: 0,
          density: 'full',
          parentNodeKey: fatherNode.key,
          edgeFromParentD: `M ${fatherNode.x} ${fatherEntryY} L ${halfBusX} ${fatherEntryY} L ${halfBusX} ${sibCenterY} L ${PED_W} ${sibCenterY}`,
          isSibling: true,
          isHalfSibling: true,
          hasMoreDescendants: hasDesc,
        });
        edges.push({
          key: `h-psib-tick-${i}`,
          kind: 'parent-child',
          d: `M ${PED_W} ${sibCenterY} L ${halfBusX} ${sibCenterY}`,
        });
      }

      const busTop = Math.min(fatherEntryY, ...centers);
      const busBottom = Math.max(fatherEntryY, ...centers);
      if (busBottom > busTop) {
        edges.push({
          key: 'h-psib-bus',
          kind: 'parent-child',
          d: `M ${halfBusX} ${busTop} L ${halfBusX} ${busBottom}`,
        });
      }
      edges.push({
        key: 'h-psib-parent',
        kind: 'parent-child',
        d: `M ${halfBusX} ${fatherEntryY} L ${fatherNode.x} ${fatherEntryY}`,
      });
    }

    if (maternalHalf.length > 0 && motherNode) {
      const totalH = maternalHalf.length * PED_H + (maternalHalf.length - 1) * PED_ROW_GAP;
      const motherCenterY = motherNode.y + motherNode.height / 2;
      const motherEntryY = motherCenterY + 14;
      const minTop = col0Bottom + (PED_ROW_GAP + 14);
      const startY = Math.max(motherCenterY - totalH / 2, minTop);
      const halfBusX = PED_W + 20;
      const centers: number[] = [];

      for (let i = 0; i < maternalHalf.length; i++) {
        const sibId = maternalHalf[i];
        const sibY = startY + i * (PED_H + PED_ROW_GAP);
        const sibCenterY = sibY + PED_H / 2;
        centers.push(sibCenterY);
        const hasDesc = getSpouseFamilies(data, sibId).some((f) => f.children.length > 0);
        nodes.push({
          key: `HS-mat-${i}-${sibId}`,
          personId: sibId,
          x: 0,
          y: sibY,
          width: PED_W,
          height: PED_H,
          generation: 0,
          density: 'full',
          parentNodeKey: motherNode.key,
          edgeFromParentD: `M ${motherNode.x} ${motherEntryY} L ${halfBusX} ${motherEntryY} L ${halfBusX} ${sibCenterY} L ${PED_W} ${sibCenterY}`,
          isSibling: true,
          isHalfSibling: true,
          hasMoreDescendants: hasDesc,
        });
        edges.push({
          key: `h-msib-tick-${i}`,
          kind: 'parent-child',
          d: `M ${PED_W} ${sibCenterY} L ${halfBusX} ${sibCenterY}`,
        });
      }

      const busTop = Math.min(motherEntryY, ...centers);
      const busBottom = Math.max(motherEntryY, ...centers);
      if (busBottom > busTop) {
        edges.push({
          key: 'h-msib-bus',
          kind: 'parent-child',
          d: `M ${halfBusX} ${busTop} L ${halfBusX} ${busBottom}`,
        });
      }
      edges.push({
        key: 'h-msib-parent',
        kind: 'parent-child',
        d: `M ${halfBusX} ${motherEntryY} L ${motherNode.x} ${motherEntryY}`,
      });
    }
  }

  return finalizeLayout(nodes, placeholders, edges, marriages, {
    x: PED_W / 2,
    y: personCenterY,
  });
}

// ============================================================================
// Main Layout Entrypoint
// ============================================================================
export function computeTreeLayout(
  data: FamilyTreeData,
  focusId: string,
  mode: TreeViewMode,
  ancestorDepth: number,
  descendantDepth: number,
  showSiblings = false,
  options: TreeLayoutOptions = {},
): TreeLayoutResult {
  if (!focusId || !data.people[focusId]) {
    return {
      nodes: [],
      placeholders: [],
      edges: [],
      marriages: [],
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
      focusCenter: { x: 0, y: 0 },
    };
  }

  if (mode === 'horizontal') {
    return layoutHorizontal(data, focusId, ancestorDepth, descendantDepth, showSiblings, options);
  }

  const nodes: PositionedNode[] = [];
  const placeholders: PlaceholderNode[] = [];
  const edges: TreeEdge[] = [];
  const marriages: MarriageBadge[] = [];

  const scaled = Boolean(options.generationScaledCards);
  const clampedAnc = Math.max(0, Math.min(7, ancestorDepth));
  const clampedDesc = Math.max(0, Math.min(7, descendantDepth));

  const descBox = measureDescendants(data, focusId, 0, clampedDesc, new Set([focusId]), options);
  const { personCenterX } = placeDescendants(
    descBox,
    0,
    0,
    nodes,
    edges,
    marriages,
    'H',
    scaled,
    focusId,
  );

  const focusNode = nodes.find((n) => n.isFocus);
  const ancBox = measureAncestors(data, focusId, 0, clampedAnc, new Set([focusId]), options);
  placeAncestorsAbove(ancBox, personCenterX, 0, nodes, edges, marriages, true, 'A', scaled, focusNode?.key);

  if (focusNode) {
    focusNode.hasMoreAncestors = ancBox.hasHiddenParents;
    focusNode.canCollapseAncestors = ancBox.canCollapseAncestors;
    focusNode.missingFather = ancBox.missingFather;
    focusNode.missingMother = ancBox.missingMother;
  }

  if (showSiblings) {
    const spouseIds = new Set(
      descBox.families.map((f) => f.spouseId).filter((id): id is string => Boolean(id)),
    );
    const { full, paternalHalf, maternalHalf } = getGroupedSiblings(data, focusId, spouseIds);
    const { fatherId, motherId } = getParents(data, focusId);
    const fatherNode = fatherId
      ? nodes.find((n) => n.generation === -1 && n.personId === fatherId)
      : undefined;
    const motherNode = motherId
      ? nodes.find((n) => n.generation === -1 && n.personId === motherId)
      : undefined;

    const personX = personCenterX - CARD_W / 2;
    let row0Left = personX;
    const row0Right = Math.max(
      personX + CARD_W,
      ...nodes.filter((n) => n.generation === 0).map((n) => n.x + n.width),
    );
    const elbowY = -V_GAP / 2;
    const halfElbowY = -V_GAP / 2 - 9;

    if (full.length > 0) {
      const minSibCenterX = personX - full.length * (CARD_W + H_GAP) + CARD_W / 2;

      for (let i = 0; i < full.length; i++) {
        const sibId = full[i];
        const stepsLeft = full.length - i;
        const sibX = personX - stepsLeft * (CARD_W + H_GAP);
        const sibCenterX = sibX + CARD_W / 2;
        const hasDesc = getSpouseFamilies(data, sibId).some((f) => f.children.length > 0);
        nodes.push({
          key: `S-${i}-${sibId}`,
          personId: sibId,
          x: sibX,
          y: 0,
          width: CARD_W,
          height: CARD_H,
          generation: 0,
          density: 'full',
          parentNodeKey: focusNode?.key,
          edgeFromParentD: `M ${personCenterX} 0 L ${personCenterX} ${elbowY} L ${sibCenterX} ${elbowY} L ${sibCenterX} 0`,
          isSibling: true,
          hasMoreDescendants: hasDesc,
        });
        edges.push({
          key: `v-sib-drop-${i}`,
          kind: 'parent-child',
          d: `M ${sibCenterX} ${elbowY} L ${sibCenterX} 0`,
        });
      }

      row0Left = personX - full.length * (CARD_W + H_GAP);

      edges.push({
        key: 'v-sib-bus',
        kind: 'parent-child',
        d: `M ${minSibCenterX} ${elbowY} L ${personCenterX} ${elbowY}`,
      });
      if (!ancBox.father && !ancBox.mother) {
        edges.push({
          key: 'v-sib-focus-drop',
          kind: 'parent-child',
          d: `M ${personCenterX} ${elbowY} L ${personCenterX} 0`,
        });
      }
    }

    if (paternalHalf.length > 0 && fatherNode) {
      const totalW = paternalHalf.length * CARD_W + (paternalHalf.length - 1) * H_GAP;
      const fatherCenterX = fatherNode.x + fatherNode.width / 2;
      const fatherBottomY = fatherNode.y + fatherNode.height;
      const maxLeft = row0Left - (H_GAP + 14) - totalW;
      const startX = Math.min(fatherCenterX - totalW / 2, maxLeft);
      const centers: number[] = [];

      for (let i = 0; i < paternalHalf.length; i++) {
        const sibId = paternalHalf[i];
        const sibX = startX + i * (CARD_W + H_GAP);
        const sibCenterX = sibX + CARD_W / 2;
        centers.push(sibCenterX);
        const hasDesc = getSpouseFamilies(data, sibId).some((f) => f.children.length > 0);
        nodes.push({
          key: `S-pat-${i}-${sibId}`,
          personId: sibId,
          x: sibX,
          y: 0,
          width: CARD_W,
          height: CARD_H,
          generation: 0,
          density: 'full',
          parentNodeKey: fatherNode.key,
          edgeFromParentD: `M ${fatherCenterX} ${fatherBottomY} L ${fatherCenterX} ${halfElbowY} L ${sibCenterX} ${halfElbowY} L ${sibCenterX} 0`,
          isSibling: true,
          isHalfSibling: true,
          hasMoreDescendants: hasDesc,
        });
        edges.push({
          key: `v-psib-drop-${i}`,
          kind: 'parent-child',
          d: `M ${sibCenterX} ${halfElbowY} L ${sibCenterX} 0`,
        });
      }

      const busLeft = Math.min(fatherCenterX, ...centers);
      const busRight = Math.max(fatherCenterX, ...centers);
      edges.push({
        key: 'v-psib-stem',
        kind: 'parent-child',
        d: `M ${fatherCenterX} ${fatherBottomY} L ${fatherCenterX} ${halfElbowY}`,
      });
      if (busRight > busLeft) {
        edges.push({
          key: 'v-psib-bus',
          kind: 'parent-child',
          d: `M ${busLeft} ${halfElbowY} L ${busRight} ${halfElbowY}`,
        });
      }
    }

    if (maternalHalf.length > 0 && motherNode) {
      const totalW = maternalHalf.length * CARD_W + (maternalHalf.length - 1) * H_GAP;
      const motherCenterX = motherNode.x + motherNode.width / 2;
      const motherBottomY = motherNode.y + motherNode.height;
      const minLeft = row0Right + (H_GAP + 14);
      const startX = Math.max(motherCenterX - totalW / 2, minLeft);
      const centers: number[] = [];

      for (let i = 0; i < maternalHalf.length; i++) {
        const sibId = maternalHalf[i];
        const sibX = startX + i * (CARD_W + H_GAP);
        const sibCenterX = sibX + CARD_W / 2;
        centers.push(sibCenterX);
        const hasDesc = getSpouseFamilies(data, sibId).some((f) => f.children.length > 0);
        nodes.push({
          key: `S-mat-${i}-${sibId}`,
          personId: sibId,
          x: sibX,
          y: 0,
          width: CARD_W,
          height: CARD_H,
          generation: 0,
          density: 'full',
          parentNodeKey: motherNode.key,
          edgeFromParentD: `M ${motherCenterX} ${motherBottomY} L ${motherCenterX} ${halfElbowY} L ${sibCenterX} ${halfElbowY} L ${sibCenterX} 0`,
          isSibling: true,
          isHalfSibling: true,
          hasMoreDescendants: hasDesc,
        });
        edges.push({
          key: `v-msib-drop-${i}`,
          kind: 'parent-child',
          d: `M ${sibCenterX} ${halfElbowY} L ${sibCenterX} 0`,
        });
      }

      const busLeft = Math.min(motherCenterX, ...centers);
      const busRight = Math.max(motherCenterX, ...centers);
      edges.push({
        key: 'v-msib-stem',
        kind: 'parent-child',
        d: `M ${motherCenterX} ${motherBottomY} L ${motherCenterX} ${halfElbowY}`,
      });
      if (busRight > busLeft) {
        edges.push({
          key: 'v-msib-bus',
          kind: 'parent-child',
          d: `M ${busLeft} ${halfElbowY} L ${busRight} ${halfElbowY}`,
        });
      }
    }
  }

  return finalizeLayout(nodes, placeholders, edges, marriages, {
    x: personCenterX,
    y: CARD_H / 2,
  });
}

function finalizeLayout(
  nodes: PositionedNode[],
  placeholders: PlaceholderNode[],
  edges: TreeEdge[],
  marriages: MarriageBadge[],
  focusCenter: { x: number; y: number },
): TreeLayoutResult {
  const allBoxes = [
    ...nodes.map((n) => ({ x: n.x, y: n.y, w: n.width, h: n.height })),
    ...placeholders.map((p) => ({ x: p.x, y: p.y, w: p.width, h: p.height })),
  ];
  if (allBoxes.length === 0) {
    return {
      nodes,
      placeholders,
      edges,
      marriages,
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
      focusCenter,
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of allBoxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }

  return {
    nodes,
    placeholders,
    edges,
    marriages,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    },
    focusCenter,
  };
}

export interface FocusPathHighlight {
  nodeKeys: Set<string>;
  edgePaths: { key: string; d: string }[];
}

/**
 * Trace the path from the focus node to a target node in the current tree layout.
 * Returns empty collections when hovering the focus node itself or when the target
 * is not present, matching the icicle chart's hover path behavior.
 */
export function collectFocusPath(
  nodes: readonly PositionedNode[],
  targetNodeKey: string | null,
): FocusPathHighlight {
  const nodeKeys = new Set<string>();
  const edgePaths: { key: string; d: string }[] = [];
  if (!targetNodeKey) return { nodeKeys, edgePaths };

  const byKey = new Map<string, PositionedNode>();
  for (const n of nodes) {
    byKey.set(n.key, n);
  }

  let cur = byKey.get(targetNodeKey);
  if (!cur || cur.isFocus) return { nodeKeys, edgePaths };

  while (cur && !nodeKeys.has(cur.key)) {
    nodeKeys.add(cur.key);
    if (cur.edgeFromParentD) {
      edgePaths.push({ key: cur.key, d: cur.edgeFromParentD });
    }
    if (!cur.parentNodeKey) break;
    cur = byKey.get(cur.parentNodeKey);
  }

  return { nodeKeys, edgePaths };
}
