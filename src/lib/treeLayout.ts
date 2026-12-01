import type { FamilyTreeData } from '../types/familyTree.ts';
import { extractYear } from './dates.ts';

export type TreeViewMode = 'vertical' | 'horizontal';

export interface PositionedNode {
  key: string;
  personId: string;
  x: number; // left edge
  y: number; // top edge
  width: number;
  height: number;
  generation: number; // 0 = focus, negative = ancestors, positive = descendants
  isFocus?: boolean;
  isSpouse?: boolean;
  isSibling?: boolean;
  hasMoreAncestors?: boolean;
  hasMoreDescendants?: boolean;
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

function getParents(data: FamilyTreeData, personId: string): { fatherId?: string; motherId?: string; familyId?: string } {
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

function getSpouseFamilies(data: FamilyTreeData, personId: string) {
  const p = data.people[personId];
  if (!p) return [];
  return p.familyAsSpouseIds
    .map((fid) => {
      const fam = data.families[fid];
      if (!fam) return null;
      const spouseId = fam.husbandId === personId ? fam.wifeId : fam.husbandId;
      const children = fam.childIds
        .filter((cid) => Boolean(data.people[cid]))
        .sort((a, b) => (extractYear(data.people[a]?.birth?.date) ?? 9999) - (extractYear(data.people[b]?.birth?.date) ?? 9999));
      return {
        familyId: fid,
        spouseId: spouseId && data.people[spouseId] ? spouseId : undefined,
        marriageYear: extractYear(fam.marriage?.date),
        children,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

// ============================================================================
// Ancestor Subtree (Upward)
// ============================================================================
interface AncBox {
  personId: string;
  width: number;
  father?: AncBox;
  mother?: AncBox;
  familyId?: string;
  marriageYear?: number;
  hasHiddenParents: boolean;
}

function measureAncestors(
  data: FamilyTreeData,
  personId: string,
  depth: number,
  maxDepth: number,
  visited: Set<string>,
): AncBox {
  const { fatherId, motherId, familyId } = getParents(data, personId);
  const fam = familyId ? data.families[familyId] : undefined;
  const marriageYear = extractYear(fam?.marriage?.date);

  if (depth >= maxDepth) {
    return {
      personId,
      width: CARD_W,
      familyId,
      marriageYear,
      hasHiddenParents: Boolean(fatherId || motherId),
    };
  }

  let father: AncBox | undefined;
  let mother: AncBox | undefined;

  if (fatherId && !visited.has(fatherId)) {
    const nextVisited = new Set(visited);
    nextVisited.add(fatherId);
    father = measureAncestors(data, fatherId, depth + 1, maxDepth, nextVisited);
  }
  if (motherId && !visited.has(motherId)) {
    const nextVisited = new Set(visited);
    nextVisited.add(motherId);
    mother = measureAncestors(data, motherId, depth + 1, maxDepth, nextVisited);
  }

  let parentsWidth = 0;
  if (father && mother) {
    const gap = father.father || father.mother || mother.father || mother.mother ? H_GAP : SPOUSE_GAP;
    parentsWidth = father.width + gap + mother.width;
  } else if (father) {
    parentsWidth = father.width;
  } else if (mother) {
    parentsWidth = mother.width;
  }

  return {
    personId,
    width: Math.max(CARD_W, parentsWidth),
    father,
    mother,
    familyId,
    marriageYear,
    hasHiddenParents: false,
  };
}

function placeAncestorsAbove(
  box: AncBox,
  childCenterX: number,
  childTopY: number,
  generation: number,
  nodes: PositionedNode[],
  edges: TreeEdge[],
  marriages: MarriageBadge[],
  skipSelf: boolean,
  keyPrefix: string,
): void {
  if (!skipSelf) {
    nodes.push({
      key: `${keyPrefix}-${box.personId}`,
      personId: box.personId,
      x: childCenterX - CARD_W / 2,
      y: childTopY,
      width: CARD_W,
      height: CARD_H,
      generation,
      hasMoreAncestors: box.hasHiddenParents,
    });
  }

  const parentY = childTopY - (CARD_H + V_GAP);
  if (box.father && box.mother) {
    const gap =
      box.father.father || box.father.mother || box.mother.father || box.mother.mother
        ? H_GAP
        : SPOUSE_GAP;
    const totalW = box.father.width + gap + box.mother.width;
    const leftEdge = childCenterX - totalW / 2;
    const fatherCenterX = leftEdge + box.father.width / 2;
    const motherCenterX = leftEdge + box.father.width + gap + box.mother.width / 2;

    placeAncestorsAbove(box.father, fatherCenterX, parentY, generation - 1, nodes, edges, marriages, false, `${keyPrefix}F`);
    placeAncestorsAbove(box.mother, motherCenterX, parentY, generation - 1, nodes, edges, marriages, false, `${keyPrefix}M`);

    // Spouse horizontal connector between father right and mother left
    const fatherRight = fatherCenterX + CARD_W / 2;
    const motherLeft = motherCenterX - CARD_W / 2;
    const midY = parentY + CARD_H / 2;
    const unionX = (fatherRight + motherLeft) / 2;

    edges.push({
      key: `anc-sp-${keyPrefix}`,
      kind: 'spouse',
      d: `M ${fatherRight} ${midY} L ${motherLeft} ${midY}`,
    });

    if (box.familyId && box.marriageYear) {
      // Place badge cleanly above the connector when cards are close together
      const badgeY = motherLeft - fatherRight < 52 ? parentY - 11 : midY;
      marriages.push({
        key: `anc-marr-${keyPrefix}`,
        familyId: box.familyId,
        x: unionX,
        y: badgeY,
        label: `m. ${box.marriageYear}`,
      });
    }

    // Orthogonal elbow from union point down to child top center
    const elbowY = childTopY - V_GAP / 2;
    edges.push({
      key: `anc-ch-${keyPrefix}`,
      kind: 'parent-child',
      d: `M ${unionX} ${midY} L ${unionX} ${elbowY} L ${childCenterX} ${elbowY} L ${childCenterX} ${childTopY}`,
    });
  } else if (box.father || box.mother) {
    const single = (box.father || box.mother)!;
    const parentCenterX = childCenterX;
    placeAncestorsAbove(single, parentCenterX, parentY, generation - 1, nodes, edges, marriages, false, `${keyPrefix}P`);
    edges.push({
      key: `anc-single-${keyPrefix}`,
      kind: 'parent-child',
      d: `M ${parentCenterX} ${parentY + CARD_H} L ${childCenterX} ${childTopY}`,
    });
  }
}

// ============================================================================
// Descendant Subtree (Downward)
// ============================================================================
interface DescFamilyBox {
  familyId: string;
  spouseId?: string;
  marriageYear?: number;
  children: DescBox[];
  childrenTotalWidth: number;
}

interface DescBox {
  personId: string;
  families: DescFamilyBox[];
  topRowWidth: number;
  width: number;
  hasHiddenDescendants: boolean;
}

function measureDescendants(
  data: FamilyTreeData,
  personId: string,
  depth: number,
  maxDepth: number,
  visited: Set<string>,
): DescBox {
  const spFams = getSpouseFamilies(data, personId);
  const hasChildren = spFams.some((f) => f.children.length > 0);

  if (depth >= maxDepth) {
    // Still show spouse(s) on the bottom leaf if depth === 0 (focus person), otherwise just the person
    const families: DescFamilyBox[] =
      depth === 0
        ? spFams.map((f) => ({
            familyId: f.familyId,
            spouseId: f.spouseId,
            marriageYear: f.marriageYear,
            children: [],
            childrenTotalWidth: 0,
          }))
        : [];
    const spouseCount = families.filter((f) => Boolean(f.spouseId)).length;
    const topRowWidth = CARD_W + spouseCount * (CARD_W + SPOUSE_GAP);
    return {
      personId,
      families,
      topRowWidth,
      width: topRowWidth,
      hasHiddenDescendants: hasChildren,
    };
  }

  const families: DescFamilyBox[] = [];
  let totalChildrenWidth = 0;

  for (const f of spFams) {
    const childBoxes: DescBox[] = [];
    for (const cid of f.children) {
      if (visited.has(cid)) continue;
      const nextVisited = new Set(visited);
      nextVisited.add(cid);
      childBoxes.push(measureDescendants(data, cid, depth + 1, maxDepth, nextVisited));
    }
    const childrenTotalWidth =
      childBoxes.length > 0
        ? childBoxes.reduce((sum, cb) => sum + cb.width, 0) + (childBoxes.length - 1) * H_GAP
        : 0;
    families.push({
      familyId: f.familyId,
      spouseId: f.spouseId,
      marriageYear: f.marriageYear,
      children: childBoxes,
      childrenTotalWidth,
    });
    if (childrenTotalWidth > 0) {
      totalChildrenWidth += (totalChildrenWidth > 0 ? H_GAP : 0) + childrenTotalWidth;
    }
  }

  const spouseCount = families.filter((f) => Boolean(f.spouseId)).length;
  const topRowWidth = CARD_W + spouseCount * (CARD_W + SPOUSE_GAP);

  return {
    personId,
    families,
    topRowWidth,
    width: Math.max(topRowWidth, totalChildrenWidth),
    hasHiddenDescendants: false,
  };
}

function placeDescendants(
  box: DescBox,
  centerX: number,
  topY: number,
  generation: number,
  nodes: PositionedNode[],
  edges: TreeEdge[],
  marriages: MarriageBadge[],
  keyPrefix: string,
  focusPersonId?: string,
  anchorPersonCenterX?: number,
): { personCenterX: number } {
  // Position primary person + spouses horizontally
  const spouses = box.families.filter((f) => Boolean(f.spouseId));
  let startX = centerX - box.topRowWidth / 2;
  if (anchorPersonCenterX !== undefined) {
    startX = anchorPersonCenterX - CARD_W / 2;
  }

  const personX = startX;
  const personCenterX = personX + CARD_W / 2;

  nodes.push({
    key: `${keyPrefix}-${box.personId}`,
    personId: box.personId,
    x: personX,
    y: topY,
    width: CARD_W,
    height: CARD_H,
    generation,
    isFocus: box.personId === focusPersonId && generation === 0,
    hasMoreDescendants: box.hasHiddenDescendants,
  });

  // Track union anchor x for each family
  const familyUnionX = new Map<string, { x: number; y: number }>();
  let curSpouseX = personX + CARD_W + SPOUSE_GAP;

  for (let i = 0; i < box.families.length; i++) {
    const fam = box.families[i];
    if (fam.spouseId) {
      nodes.push({
        key: `${keyPrefix}-sp-${i}-${fam.spouseId}`,
        personId: fam.spouseId,
        x: curSpouseX,
        y: topY,
        width: CARD_W,
        height: CARD_H,
        generation,
        isSpouse: true,
      });

      const leftEdge = i === 0 ? personX + CARD_W : curSpouseX - SPOUSE_GAP;
      const midY = topY + CARD_H / 2;
      const unionX = curSpouseX - SPOUSE_GAP / 2;

      if (i === 0) {
        edges.push({
          key: `desc-sp-${keyPrefix}-${i}`,
          kind: 'spouse',
          d: `M ${personX + CARD_W} ${midY} L ${curSpouseX} ${midY}`,
        });
      } else {
        // Subtle top bridge for 2nd+ marriage
        const bridgeY = topY - 12;
        edges.push({
          key: `desc-sp-${keyPrefix}-${i}`,
          kind: 'spouse',
          d: `M ${personCenterX} ${topY} L ${personCenterX} ${bridgeY} L ${curSpouseX + CARD_W / 2} ${bridgeY} L ${curSpouseX + CARD_W / 2} ${topY}`,
        });
      }

      if (fam.marriageYear) {
        marriages.push({
          key: `desc-marr-${keyPrefix}-${i}`,
          familyId: fam.familyId,
          x: i === 0 ? unionX : curSpouseX + CARD_W / 2,
          y: i === 0 ? topY - 11 : topY - 14,
          label: `m. ${fam.marriageYear}`,
        });
      }

      familyUnionX.set(fam.familyId, {
        x: i === 0 ? (leftEdge + curSpouseX) / 2 : curSpouseX + CARD_W / 2,
        y: i === 0 ? midY : topY + CARD_H,
      });

      curSpouseX += CARD_W + SPOUSE_GAP;
    } else {
      familyUnionX.set(fam.familyId, { x: personCenterX, y: topY + CARD_H });
    }
  }

  // Place children below
  const familiesWithChildren = box.families.filter((f) => f.children.length > 0);
  if (familiesWithChildren.length > 0) {
    const totalAllChildrenW =
      familiesWithChildren.reduce((s, f) => s + f.childrenTotalWidth, 0) +
      (familiesWithChildren.length - 1) * H_GAP;

    const anchorMidX =
      spouses.length === 1 && box.families[0]?.spouseId
        ? personX + CARD_W + SPOUSE_GAP / 2
        : personCenterX;

    let cursorX = anchorMidX - totalAllChildrenW / 2;
    const childY = topY + CARD_H + V_GAP;
    const busY = topY + CARD_H + V_GAP / 2;

    for (let fi = 0; fi < familiesWithChildren.length; fi++) {
      const fam = familiesWithChildren[fi];
      const union = familyUnionX.get(fam.familyId) || { x: personCenterX, y: topY + CARD_H };
      const childCenters: number[] = [];

      for (let ci = 0; ci < fam.children.length; ci++) {
        const cbox = fam.children[ci];
        const cCenterX = cursorX + cbox.width / 2;
        const placed = placeDescendants(
          cbox,
          cCenterX,
          childY,
          generation + 1,
          nodes,
          edges,
          marriages,
          `${keyPrefix}C${fi}_${ci}`,
        );
        childCenters.push(placed.personCenterX);
        cursorX += cbox.width + H_GAP;
      }

      // Draw crisp orthogonal bus connecting union to all children
      if (childCenters.length > 0) {
        const minC = Math.min(...childCenters);
        const maxC = Math.max(...childCenters);
        // Stem down from union to bus
        edges.push({
          key: `desc-stem-${keyPrefix}-${fi}`,
          kind: 'parent-child',
          d: `M ${union.x} ${union.y} L ${union.x} ${busY}`,
        });
        // Horizontal bus spanning union.x and all child centers
        const busLeft = Math.min(union.x, minC);
        const busRight = Math.max(union.x, maxC);
        if (busRight > busLeft) {
          edges.push({
            key: `desc-bus-${keyPrefix}-${fi}`,
            kind: 'parent-child',
            d: `M ${busLeft} ${busY} L ${busRight} ${busY}`,
          });
        }
        // Drops to each child
        childCenters.forEach((cx, ci) => {
          edges.push({
            key: `desc-drop-${keyPrefix}-${fi}-${ci}`,
            kind: 'parent-child',
            d: `M ${cx} ${busY} L ${cx} ${childY}`,
          });
        });
      }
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
  height: number;
  father?: HorizAncBox;
  mother?: HorizAncBox;
  hasHiddenParents: boolean;
}

function measureHorizAncestors(
  data: FamilyTreeData,
  personId: string | undefined,
  depth: number,
  maxDepth: number,
  visited: Set<string>,
  placeholderMeta?: { childId: string; role: 'father' | 'mother' },
): HorizAncBox | undefined {
  if (!personId || !data.people[personId]) {
    if (placeholderMeta && depth <= 3) {
      return {
        childId: placeholderMeta.childId,
        role: placeholderMeta.role,
        height: PED_H,
        hasHiddenParents: false,
      };
    }
    return undefined;
  }

  const { fatherId, motherId } = getParents(data, personId);
  if (depth >= maxDepth) {
    return {
      personId,
      height: PED_H,
      hasHiddenParents: Boolean(fatherId || motherId),
    };
  }

  const fatherVisited = new Set(visited);
  if (fatherId) fatherVisited.add(fatherId);
  const father =
    fatherId && visited.has(fatherId)
      ? undefined
      : measureHorizAncestors(data, fatherId, depth + 1, maxDepth, fatherVisited, {
          childId: personId,
          role: 'father',
        });

  const motherVisited = new Set(visited);
  if (motherId) motherVisited.add(motherId);
  const mother =
    motherId && visited.has(motherId)
      ? undefined
      : measureHorizAncestors(data, motherId, depth + 1, maxDepth, motherVisited, {
          childId: personId,
          role: 'mother',
        });

  const parentsHeight =
    father && mother
      ? father.height + PED_ROW_GAP + mother.height
      : father
        ? father.height
        : mother
          ? mother.height
          : 0;

  return {
    personId,
    height: Math.max(PED_H, parentsHeight),
    father,
    mother,
    hasHiddenParents: false,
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
  childAnchor?: { x: number; y: number },
): void {
  const x = gen * (PED_W + PED_COL_GAP);
  const y = centerY - PED_H / 2;

  if (!skipSelf) {
    if (box.personId) {
      nodes.push({
        key: `${keyPrefix}-${box.personId}`,
        personId: box.personId,
        x,
        y,
        width: PED_W,
        height: PED_H,
        generation: -gen,
        hasMoreAncestors: box.hasHiddenParents,
      });
      if (childAnchor) {
        const midX = (childAnchor.x + x) / 2;
        edges.push({
          key: `h-anc-e-${keyPrefix}`,
          kind: 'parent-child',
          d: `M ${childAnchor.x} ${childAnchor.y} L ${midX} ${childAnchor.y} L ${midX} ${centerY} L ${x} ${centerY}`,
        });
      }
    } else if (box.childId && box.role) {
      placeholders.push({
        key: `h-ph-${keyPrefix}-${box.childId}-${box.role}`,
        childId: box.childId,
        role: box.role,
        x,
        y,
        width: PED_W,
        height: PED_H,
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

  const nextAnchor = { x: x + PED_W, y: centerY };
  if (box.father && box.mother) {
    const totalH = box.father.height + PED_ROW_GAP + box.mother.height;
    const topEdge = centerY - totalH / 2;
    const fatherCenterY = topEdge + box.father.height / 2;
    const motherCenterY = topEdge + box.father.height + PED_ROW_GAP + box.mother.height / 2;
    placeHorizAncestorsRight(
      box.father,
      gen + 1,
      fatherCenterY,
      nodes,
      placeholders,
      edges,
      false,
      `${keyPrefix}F`,
      nextAnchor,
    );
    placeHorizAncestorsRight(
      box.mother,
      gen + 1,
      motherCenterY,
      nodes,
      placeholders,
      edges,
      false,
      `${keyPrefix}M`,
      nextAnchor,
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
      nextAnchor,
    );
  }
}

interface HorizDescFamilyBox {
  familyId: string;
  spouseId?: string;
  marriageYear?: number;
  children: HorizDescBox[];
  childrenTotalHeight: number;
}

interface HorizDescBox {
  personId: string;
  families: HorizDescFamilyBox[];
  unitHeight: number;
  height: number;
  hasHiddenDescendants: boolean;
}

function measureHorizDescendants(
  data: FamilyTreeData,
  personId: string,
  depth: number,
  maxDepth: number,
  visited: Set<string>,
): HorizDescBox {
  const spFams = getSpouseFamilies(data, personId);
  const hasChildren = spFams.some((f) => f.children.length > 0);

  if (depth >= maxDepth) {
    const families: HorizDescFamilyBox[] =
      depth === 0
        ? spFams.map((f) => ({
            familyId: f.familyId,
            spouseId: f.spouseId,
            marriageYear: f.marriageYear,
            children: [],
            childrenTotalHeight: 0,
          }))
        : [];
    const spouseCount = families.filter((f) => Boolean(f.spouseId)).length;
    const unitHeight = PED_H + spouseCount * (PED_H + PED_SPOUSE_GAP);
    return {
      personId,
      families,
      unitHeight,
      height: unitHeight,
      hasHiddenDescendants: hasChildren,
    };
  }

  const families: HorizDescFamilyBox[] = [];
  let totalChildrenHeight = 0;

  for (const f of spFams) {
    const childBoxes: HorizDescBox[] = [];
    for (const cid of f.children) {
      if (visited.has(cid)) continue;
      const nextVisited = new Set(visited);
      nextVisited.add(cid);
      childBoxes.push(measureHorizDescendants(data, cid, depth + 1, maxDepth, nextVisited));
    }
    const childrenTotalHeight =
      childBoxes.length > 0
        ? childBoxes.reduce((sum, cb) => sum + cb.height, 0) + (childBoxes.length - 1) * PED_ROW_GAP
        : 0;
    families.push({
      familyId: f.familyId,
      spouseId: f.spouseId,
      marriageYear: f.marriageYear,
      children: childBoxes,
      childrenTotalHeight,
    });
    if (childrenTotalHeight > 0) {
      totalChildrenHeight += (totalChildrenHeight > 0 ? PED_ROW_GAP : 0) + childrenTotalHeight;
    }
  }

  const spouseCount = families.filter((f) => Boolean(f.spouseId)).length;
  const unitHeight = PED_H + spouseCount * (PED_H + PED_SPOUSE_GAP);

  return {
    personId,
    families,
    unitHeight,
    height: Math.max(unitHeight, totalChildrenHeight),
    hasHiddenDescendants: false,
  };
}

function placeHorizDescendantsLeft(
  box: HorizDescBox,
  gen: number,
  centerY: number,
  nodes: PositionedNode[],
  edges: TreeEdge[],
  marriages: MarriageBadge[],
  keyPrefix: string,
  focusPersonId?: string,
  anchorPersonCenterY?: number,
): { personCenterY: number } {
  const x = -gen * (PED_W + PED_COL_GAP);
  const personY =
    anchorPersonCenterY !== undefined
      ? anchorPersonCenterY - PED_H / 2
      : centerY - box.unitHeight / 2;
  const personCenterY = personY + PED_H / 2;

  nodes.push({
    key: `${keyPrefix}-${box.personId}`,
    personId: box.personId,
    x,
    y: personY,
    width: PED_W,
    height: PED_H,
    generation: gen,
    isFocus: box.personId === focusPersonId && gen === 0,
    hasMoreDescendants: box.hasHiddenDescendants,
  });

  // Stack spouse(s) directly beneath the person in the same column
  const familyAnchors = new Map<string, { x: number; y: number }>();
  let curSpouseY = personY + PED_H + PED_SPOUSE_GAP;

  for (let i = 0; i < box.families.length; i++) {
    const fam = box.families[i];
    if (fam.spouseId) {
      const spouseY = curSpouseY;
      const spouseCenterY = spouseY + PED_H / 2;
      nodes.push({
        key: `${keyPrefix}-sp-${i}-${fam.spouseId}`,
        personId: fam.spouseId,
        x,
        y: spouseY,
        width: PED_W,
        height: PED_H,
        generation: gen,
        isSpouse: true,
      });

      const midX = x + PED_W / 2;
      if (i === 0) {
        edges.push({
          key: `h-sp-${keyPrefix}-${i}`,
          kind: 'spouse',
          d: `M ${midX} ${personY + PED_H} L ${midX} ${spouseY}`,
        });
      } else {
        const bridgeX = x + PED_W + 10;
        edges.push({
          key: `h-sp-${keyPrefix}-${i}`,
          kind: 'spouse',
          d: `M ${x + PED_W} ${personCenterY} L ${bridgeX} ${personCenterY} L ${bridgeX} ${spouseCenterY} L ${x + PED_W} ${spouseCenterY}`,
        });
      }

      if (fam.marriageYear) {
        marriages.push({
          key: `h-marr-${keyPrefix}-${i}`,
          familyId: fam.familyId,
          x: i === 0 ? midX : x + PED_W + 10,
          y: i === 0 ? personY + PED_H + PED_SPOUSE_GAP / 2 : (personCenterY + spouseCenterY) / 2,
          label: `m. ${fam.marriageYear}`,
        });
      }

      if (fam.children.length > 0 && i === 0) {
        // Left-edge bracket joining both parents before branching to children
        const bracketX = x - 14;
        const unionY = (personCenterY + spouseCenterY) / 2;
        edges.push({
          key: `h-brk-${keyPrefix}-${i}`,
          kind: 'parent-child',
          d: `M ${x} ${personCenterY} L ${bracketX} ${personCenterY} L ${bracketX} ${spouseCenterY} L ${x} ${spouseCenterY}`,
        });
        familyAnchors.set(fam.familyId, { x: bracketX, y: unionY });
      } else {
        familyAnchors.set(fam.familyId, { x, y: spouseCenterY });
      }

      curSpouseY += PED_H + PED_SPOUSE_GAP;
    } else {
      familyAnchors.set(fam.familyId, { x, y: personCenterY });
    }
  }

  // Place children to the left (column -(gen + 1))
  const familiesWithChildren = box.families.filter((f) => f.children.length > 0);
  if (familiesWithChildren.length > 0) {
    const totalAllChildrenH =
      familiesWithChildren.reduce((s, f) => s + f.childrenTotalHeight, 0) +
      (familiesWithChildren.length - 1) * PED_ROW_GAP;

    const spouses = box.families.filter((f) => Boolean(f.spouseId));
    const anchorMidY =
      spouses.length === 1 && box.families[0]?.spouseId
        ? personY + PED_H + PED_SPOUSE_GAP / 2
        : personCenterY;

    let cursorY = anchorMidY - totalAllChildrenH / 2;
    const childRightX = x - PED_COL_GAP;
    const busX = x - PED_COL_GAP / 2;

    for (let fi = 0; fi < familiesWithChildren.length; fi++) {
      const fam = familiesWithChildren[fi];
      const anchor = familyAnchors.get(fam.familyId) || { x, y: personCenterY };
      const childCenters: number[] = [];

      for (let ci = 0; ci < fam.children.length; ci++) {
        const cbox = fam.children[ci];
        const cCenterY = cursorY + cbox.height / 2;
        const placed = placeHorizDescendantsLeft(
          cbox,
          gen + 1,
          cCenterY,
          nodes,
          edges,
          marriages,
          `${keyPrefix}C${fi}_${ci}`,
        );
        childCenters.push(placed.personCenterY);
        cursorY += cbox.height + PED_ROW_GAP;
      }

      if (childCenters.length > 0) {
        const minY = Math.min(...childCenters);
        const maxY = Math.max(...childCenters);
        edges.push({
          key: `h-desc-stem-${keyPrefix}-${fi}`,
          kind: 'parent-child',
          d: `M ${anchor.x} ${anchor.y} L ${busX} ${anchor.y}`,
        });
        const busTop = Math.min(anchor.y, minY);
        const busBottom = Math.max(anchor.y, maxY);
        if (busBottom > busTop) {
          edges.push({
            key: `h-desc-bus-${keyPrefix}-${fi}`,
            kind: 'parent-child',
            d: `M ${busX} ${busTop} L ${busX} ${busBottom}`,
          });
        }
        childCenters.forEach((cy, ci) => {
          edges.push({
            key: `h-desc-drop-${keyPrefix}-${fi}-${ci}`,
            kind: 'parent-child',
            d: `M ${busX} ${cy} L ${childRightX} ${cy}`,
          });
        });
      }
    }
  }

  return { personCenterY };
}

function layoutHorizontal(
  data: FamilyTreeData,
  focusId: string,
  ancestorDepth: number,
  descendantDepth: number,
): TreeLayoutResult {
  const nodes: PositionedNode[] = [];
  const placeholders: PlaceholderNode[] = [];
  const edges: TreeEdge[] = [];
  const marriages: MarriageBadge[] = [];

  const clampedAnc = Math.max(0, Math.min(6, ancestorDepth));
  const clampedDesc = Math.max(0, Math.min(7, descendantDepth));

  const descBox = measureHorizDescendants(data, focusId, 0, clampedDesc, new Set([focusId]));
  const { personCenterY } = placeHorizDescendantsLeft(
    descBox,
    0,
    0,
    nodes,
    edges,
    marriages,
    'HD',
    focusId,
    0,
  );

  const ancBox = measureHorizAncestors(data, focusId, 0, clampedAnc, new Set([focusId]));
  if (ancBox) {
    placeHorizAncestorsRight(ancBox, 0, personCenterY, nodes, placeholders, edges, true, 'HA');
    const focusNode = nodes.find((n) => n.isFocus);
    if (focusNode) {
      focusNode.hasMoreAncestors = ancBox.hasHiddenParents;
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
    return layoutHorizontal(data, focusId, ancestorDepth, descendantDepth);
  }

  const nodes: PositionedNode[] = [];
  const placeholders: PlaceholderNode[] = [];
  const edges: TreeEdge[] = [];
  const marriages: MarriageBadge[] = [];

  // Vertical view: Descendants from focus downward + Ancestors from focus upward
  const clampedAnc = Math.max(0, Math.min(6, ancestorDepth));
  const clampedDesc = Math.max(0, Math.min(7, descendantDepth));
  const descBox = measureDescendants(data, focusId, 0, clampedDesc, new Set([focusId]));
  const { personCenterX } = placeDescendants(
    descBox,
    0,
    0,
    0,
    nodes,
    edges,
    marriages,
    'H',
    focusId,
    0,
  );

  const ancBox = measureAncestors(data, focusId, 0, clampedAnc, new Set([focusId]));
  placeAncestorsAbove(ancBox, personCenterX, 0, 0, nodes, edges, marriages, true, 'A');

  // Mark focus node if it has hidden ancestors
  const focusNode = nodes.find((n) => n.isFocus);
  if (focusNode) {
    focusNode.hasMoreAncestors = ancBox.hasHiddenParents;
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
