import type { FamilyTreeData, Person } from '../types/familyTree.ts';
import { extractYear } from './dates.ts';

export interface RelativeSummary {
  parents: { father?: Person; mother?: Person; familyId?: string };
  spouses: {
    person?: Person;
    familyId: string;
    marriageDate?: string;
    marriagePlace?: string;
    divorced: boolean;
    divorceDate?: string;
    divorcePlace?: string;
    children: Person[];
  }[];
  siblings: Person[];
  halfSiblings: Person[];
}

export function getImmediateRelatives(data: FamilyTreeData, personId: string): RelativeSummary {
  const person = data.people[personId];
  if (!person) {
    return { parents: {}, spouses: [], siblings: [], halfSiblings: [] };
  }

  let father: Person | undefined;
  let mother: Person | undefined;
  let parentFamilyId: string | undefined;
  const siblingIds = new Set<string>();
  const ownChildFams = new Set(person.familyAsChildIds);

  for (const famId of person.familyAsChildIds) {
    const fam = data.families[famId];
    if (!fam) continue;
    if (!parentFamilyId) {
      parentFamilyId = famId;
      if (fam.husbandId && data.people[fam.husbandId]) father = data.people[fam.husbandId];
      if (fam.wifeId && data.people[fam.wifeId]) mother = data.people[fam.wifeId];
    }
    for (const cid of fam.childIds) {
      if (cid !== personId && data.people[cid]) siblingIds.add(cid);
    }
  }

  const halfSiblingIds = new Set<string>();
  for (const parent of [father, mother]) {
    if (!parent) continue;
    for (const famId of parent.familyAsSpouseIds) {
      if (ownChildFams.has(famId)) continue;
      const fam = data.families[famId];
      if (!fam) continue;
      if (father && mother && fam.husbandId === father.id && fam.wifeId === mother.id) continue;
      for (const cid of fam.childIds) {
        if (cid !== personId && !siblingIds.has(cid) && data.people[cid]) {
          halfSiblingIds.add(cid);
        }
      }
    }
  }

  const spouses = person.familyAsSpouseIds
    .map((famId) => {
      const fam = data.families[famId];
      if (!fam) return null;
      const spouseId = fam.husbandId === personId ? fam.wifeId : fam.husbandId;
      const spousePerson = spouseId ? data.people[spouseId] : undefined;
      const children = fam.childIds
        .map((cid) => data.people[cid])
        .filter((p): p is Person => Boolean(p))
        .sort((a, b) => (extractYear(a.birth?.date) ?? 9999) - (extractYear(b.birth?.date) ?? 9999));

      return {
        person: spousePerson,
        familyId: famId,
        marriageDate: fam.marriage?.date,
        marriagePlace: fam.marriage?.place,
        divorced: Boolean(fam.divorce),
        divorceDate: fam.divorce?.date,
        divorcePlace: fam.divorce?.place,
        children,
      };
    })
    .filter((s): s is NonNullable<typeof s> => s !== null);

  const siblings = [...siblingIds]
    .map((id) => data.people[id])
    .filter((p): p is Person => Boolean(p))
    .sort((a, b) => (extractYear(a.birth?.date) ?? 9999) - (extractYear(b.birth?.date) ?? 9999));

  const halfSiblings = [...halfSiblingIds]
    .map((id) => data.people[id])
    .filter((p): p is Person => Boolean(p))
    .sort((a, b) => (extractYear(a.birth?.date) ?? 9999) - (extractYear(b.birth?.date) ?? 9999));

  return {
    parents: { father, mother, familyId: parentFamilyId },
    spouses,
    siblings,
    halfSiblings,
  };
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/**
 * Compute human-readable kinship label from `fromId` (e.g. root person) to `toId`.
 */
export function describeRelationship(
  data: FamilyTreeData,
  fromId: string,
  toId: string,
  allowSpouseHop = true,
): string | null {
  if (!fromId || !toId || !data.people[fromId] || !data.people[toId]) return null;
  if (fromId === toId) return 'Root person';

  const target = data.people[toId];
  const isM = target.sex === 'M';
  const isF = target.sex === 'F';

  // Direct spouse check
  for (const famId of data.people[fromId].familyAsSpouseIds) {
    const fam = data.families[famId];
    if (fam && (fam.husbandId === toId || fam.wifeId === toId)) {
      return isM ? 'Husband' : isF ? 'Wife' : 'Spouse';
    }
  }

  // BFS ancestors of fromId -> map of ancestorId -> generations up
  const getAncestors = (startId: string): Map<string, number> => {
    const dist = new Map<string, number>([[startId, 0]]);
    const queue = [startId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const d = dist.get(cur)!;
      const p = data.people[cur];
      if (!p) continue;
      for (const famId of p.familyAsChildIds) {
        const fam = data.families[famId];
        if (!fam) continue;
        for (const pid of [fam.husbandId, fam.wifeId]) {
          if (pid && data.people[pid] && !dist.has(pid)) {
            dist.set(pid, d + 1);
            queue.push(pid);
          }
        }
      }
    }
    return dist;
  };

  const ancFrom = getAncestors(fromId);
  const ancTo = getAncestors(toId);

  // Find lowest common ancestor (smallest up + down)
  let bestUp = Infinity;
  let bestDown = Infinity;
  for (const [aid, up] of ancFrom.entries()) {
    const down = ancTo.get(aid);
    if (down !== undefined && up + down < bestUp + bestDown) {
      bestUp = up;
      bestDown = down;
    }
  }

  if (bestUp !== Infinity) {
    // Direct ancestor
    if (bestDown === 0) {
      if (bestUp === 1) return isM ? 'Father' : isF ? 'Mother' : 'Parent';
      if (bestUp === 2) return isM ? 'Grandfather' : isF ? 'Grandmother' : 'Grandparent';
      if (bestUp === 3) return isM ? 'Great-grandfather' : isF ? 'Great-grandmother' : 'Great-grandparent';
      return `${ordinal(bestUp - 2)} great-${isM ? 'grandfather' : isF ? 'grandmother' : 'grandparent'}`;
    }
    // Direct descendant
    if (bestUp === 0) {
      if (bestDown === 1) return isM ? 'Son' : isF ? 'Daughter' : 'Child';
      if (bestDown === 2) return isM ? 'Grandson' : isF ? 'Granddaughter' : 'Grandchild';
      if (bestDown === 3) return isM ? 'Great-grandson' : isF ? 'Great-granddaughter' : 'Great-grandchild';
      return `${ordinal(bestDown - 2)} great-${isM ? 'grandson' : isF ? 'granddaughter' : 'grandchild'}`;
    }
    // Sibling (distinguish half-siblings who only share one parent)
    if (bestUp === 1 && bestDown === 1) {
      const fromChildFams = new Set(data.people[fromId].familyAsChildIds);
      const sharesFamily = target.familyAsChildIds.some((fid) => fromChildFams.has(fid));
      if (!sharesFamily) {
        return isM ? 'Half-brother' : isF ? 'Half-sister' : 'Half-sibling';
      }
      return isM ? 'Brother' : isF ? 'Sister' : 'Sibling';
    }
    // Aunt / Uncle
    if (bestDown === 1 && bestUp >= 2) {
      const base = isM ? 'uncle' : isF ? 'aunt' : 'aunt/uncle';
      if (bestUp === 2) return base[0].toUpperCase() + base.slice(1);
      if (bestUp === 3) return `Great-${base}`;
      return `${ordinal(bestUp - 2)} great-${base}`;
    }
    // Niece / Nephew
    if (bestUp === 1 && bestDown >= 2) {
      const base = isM ? 'nephew' : isF ? 'niece' : 'niece/nephew';
      if (bestDown === 2) return base[0].toUpperCase() + base.slice(1);
      if (bestDown === 3) return `Great-${base}`;
      return `${ordinal(bestDown - 2)} great-${base}`;
    }
    // Cousins
    const degree = Math.min(bestUp, bestDown) - 1;
    const removed = Math.abs(bestUp - bestDown);
    const base = `${ordinal(degree)} cousin`;
    if (removed === 0) return base;
    if (removed === 1) return `${base} once removed`;
    if (removed === 2) return `${base} twice removed`;
    return `${base} ${removed}x removed`;
  }

  // Check if target is a spouse of a blood relative (single hop only — prevents cycles)
  if (allowSpouseHop) {
    for (const famId of target.familyAsSpouseIds) {
      const fam = data.families[famId];
      if (!fam) continue;
      const spouseId = fam.husbandId === toId ? fam.wifeId : fam.husbandId;
      if (spouseId && spouseId !== fromId) {
        const rel = describeRelationship(data, fromId, spouseId, false);
        if (rel && !rel.startsWith('Spouse of')) {
          return `Spouse of ${rel.toLowerCase()}`;
        }
      }
    }
  }

  return null;
}

export interface TreeStats {
  totalPeople: number;
  livingCount: number;
  deceasedCount: number;
  maleCount: number;
  femaleCount: number;
  unknownSexCount: number;
  totalFamilies: number;
  totalSources: number;
  totalMedia: number;
  photoCount: number;
  documentCount: number;
  earliestBirthYear?: number;
  earliestPerson?: Person;
  latestBirthYear?: number;
  disconnectedPeople: Person[];
  missingBirthDate: Person[];
  topSurnames: { surname: string; count: number }[];
  topPlaces: { place: string; count: number }[];
  centuryCounts: { label: string; count: number }[];
}

export function computeTreeStats(data: FamilyTreeData): TreeStats {
  const people = Object.values(data.people);
  let livingCount = 0;
  let deceasedCount = 0;
  let maleCount = 0;
  let femaleCount = 0;
  let unknownSexCount = 0;
  let earliestBirthYear: number | undefined;
  let earliestPerson: Person | undefined;
  let latestBirthYear: number | undefined;

  const surnameMap = new Map<string, number>();
  const placeMap = new Map<string, number>();
  const centuryMap = new Map<number, number>();
  const missingBirthDate: Person[] = [];

  for (const p of people) {
    if (p.death?.deceased) deceasedCount++;
    else livingCount++;

    if (p.sex === 'M') maleCount++;
    else if (p.sex === 'F') femaleCount++;
    else unknownSexCount++;

    if (p.surname) {
      surnameMap.set(p.surname, (surnameMap.get(p.surname) || 0) + 1);
    }

    const by = extractYear(p.birth?.date);
    if (by) {
      if (earliestBirthYear === undefined || by < earliestBirthYear) {
        earliestBirthYear = by;
        earliestPerson = p;
      }
      if (latestBirthYear === undefined || by > latestBirthYear) {
        latestBirthYear = by;
      }
      const century = Math.floor(by / 100) * 100;
      centuryMap.set(century, (centuryMap.get(century) || 0) + 1);
    } else {
      missingBirthDate.push(p);
    }

    for (const pl of [p.birth?.place, p.death?.place, ...p.residences.map((r) => r.place)]) {
      if (!pl) continue;
      const parts = pl.split(',').map((s) => s.trim()).filter(Boolean);
      // Group by State/Region (usually 2nd to last if ending in USA)
      let key = pl;
      if (parts.length >= 2) {
        const last = parts[parts.length - 1].toLowerCase();
        if (last === 'usa' || last === 'united states') {
          key = parts.length >= 3 ? `${parts[parts.length - 3]}, ${parts[parts.length - 2]}` : parts[parts.length - 2];
        } else {
          key = parts.slice(-2).join(', ');
        }
      }
      placeMap.set(key, (placeMap.get(key) || 0) + 1);
    }
  }

  // Find connected component of rootPersonId
  const rootId = data.meta.rootPersonId;
  const connected = new Set<string>();
  if (rootId && data.people[rootId]) {
    const q = [rootId];
    connected.add(rootId);
    while (q.length > 0) {
      const cur = q.shift()!;
      const p = data.people[cur];
      if (!p) continue;
      for (const famId of [...p.familyAsChildIds, ...p.familyAsSpouseIds]) {
        const fam = data.families[famId];
        if (!fam) continue;
        for (const memberId of [fam.husbandId, fam.wifeId, ...fam.childIds]) {
          if (memberId && data.people[memberId] && !connected.has(memberId)) {
            connected.add(memberId);
            q.push(memberId);
          }
        }
      }
    }
  }
  const disconnectedPeople = people.filter((p) => !connected.has(p.id));

  const mediaList = Object.values(data.media);
  const photoCount = mediaList.filter((m) => m.type === 'PHOTO' || ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(m.format)).length;
  const documentCount = mediaList.length - photoCount;

  const topSurnames = [...surnameMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([surname, count]) => ({ surname, count }));

  const topPlaces = [...placeMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([place, count]) => ({ place, count }));

  const centuryCounts = [...centuryMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([c, count]) => ({ label: `${c}s`, count }));

  return {
    totalPeople: people.length,
    livingCount,
    deceasedCount,
    maleCount,
    femaleCount,
    unknownSexCount,
    totalFamilies: Object.keys(data.families).length,
    totalSources: Object.keys(data.sources).length,
    totalMedia: mediaList.length,
    photoCount,
    documentCount,
    earliestBirthYear,
    earliestPerson,
    latestBirthYear,
    disconnectedPeople,
    missingBirthDate,
    topSurnames,
    topPlaces,
    centuryCounts,
  };
}

export type GrandparentSlot =
  | 'paternal-grandfather'
  | 'paternal-grandmother'
  | 'maternal-grandfather'
  | 'maternal-grandmother';

export interface GrandparentalLine {
  slot: GrandparentSlot;
  side: 'paternal' | 'maternal';
  grandparentId: string;
  surname: string;
  label: string;
}

export interface GrandparentalLineIndex {
  lines: GrandparentalLine[];
  personLines: Map<string, GrandparentalLine[]>;
}

const grandparentIndexCache = new WeakMap<FamilyTreeData, Map<string, GrandparentalLineIndex>>();

function collectDirectAncestors(data: FamilyTreeData, startId: string): Set<string> {
  const visited = new Set<string>([startId]);
  const queue = [startId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const p = data.people[cur];
    if (!p) continue;
    for (const famId of p.familyAsChildIds) {
      const fam = data.families[famId];
      if (!fam) continue;
      for (const pid of [fam.husbandId, fam.wifeId]) {
        if (pid && data.people[pid] && !visited.has(pid)) {
          visited.add(pid);
          queue.push(pid);
        }
      }
    }
  }
  return visited;
}

function collectDescendants(data: FamilyTreeData, startIds: string[]): Set<string> {
  const visited = new Set<string>(startIds);
  const queue = [...startIds];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const p = data.people[cur];
    if (!p) continue;
    for (const famId of p.familyAsSpouseIds) {
      const fam = data.families[famId];
      if (!fam) continue;
      for (const cid of fam.childIds) {
        if (data.people[cid] && !visited.has(cid)) {
          visited.add(cid);
          queue.push(cid);
        }
      }
    }
  }
  return visited;
}

/**
 * Compute up to four grandparental lines relative to `rootId` (e.g.
 * "Paternal Johnson", "Paternal Evans", "Maternal Goodwin", "Maternal Young")
 * and index every ancestor and blood collateral relative belonging to each line.
 */
export function buildGrandparentalLineIndex(
  data: FamilyTreeData,
  rootId: string,
): GrandparentalLineIndex {
  let byRoot = grandparentIndexCache.get(data);
  if (!byRoot) {
    byRoot = new Map();
    grandparentIndexCache.set(data, byRoot);
  }
  const cached = byRoot.get(rootId);
  if (cached) return cached;

  const lines: GrandparentalLine[] = [];
  const personLines = new Map<string, GrandparentalLine[]>();

  if (!rootId || !data.people[rootId]) {
    const empty = { lines, personLines };
    byRoot.set(rootId, empty);
    return empty;
  }

  const rootRel = getImmediateRelatives(data, rootId);
  const father = rootRel.parents.father;
  const mother = rootRel.parents.mother;

  const paternalRel = father ? getImmediateRelatives(data, father.id) : null;
  const maternalRel = mother ? getImmediateRelatives(data, mother.id) : null;

  const rawSlots: Array<{
    slot: GrandparentSlot;
    side: 'paternal' | 'maternal';
    gp?: Person;
  }> = [
    { slot: 'paternal-grandfather', side: 'paternal', gp: paternalRel?.parents.father },
    { slot: 'paternal-grandmother', side: 'paternal', gp: paternalRel?.parents.mother },
    { slot: 'maternal-grandfather', side: 'maternal', gp: maternalRel?.parents.father },
    { slot: 'maternal-grandmother', side: 'maternal', gp: maternalRel?.parents.mother },
  ];

  for (const entry of rawSlots) {
    if (!entry.gp) continue;
    const surname = (entry.gp.surname || entry.gp.givenName || '').trim();
    if (!surname) continue;
    const sideWord = entry.side === 'paternal' ? 'Paternal' : 'Maternal';
    lines.push({
      slot: entry.slot,
      side: entry.side,
      grandparentId: entry.gp.id,
      surname,
      label: `${sideWord} ${surname}`,
    });
  }

  if (lines.length === 0) {
    const empty = { lines, personLines };
    byRoot.set(rootId, empty);
    return empty;
  }

  // Exclude root, root's spouses, root's parents, root's siblings, and all their descendants
  const rootSeed: string[] = [rootId];
  if (father) rootSeed.push(father.id);
  if (mother) rootSeed.push(mother.id);
  for (const sib of rootRel.siblings) rootSeed.push(sib.id);
  const excludedIds = collectDescendants(data, rootSeed);
  for (const sp of rootRel.spouses) {
    if (sp.person) excludedIds.add(sp.person.id);
  }

  // Families formed by the grandparent couples themselves (whose children belong equally to both
  // grandparents on that side, e.g. root's aunts/uncles from the same grandparent pair)
  const grandparentCoupleFamilyIds = new Set<string>();
  const patGF = paternalRel?.parents.father?.id;
  const patGM = paternalRel?.parents.mother?.id;
  const matGF = maternalRel?.parents.father?.id;
  const matGM = maternalRel?.parents.mother?.id;
  for (const fam of Object.values(data.families)) {
    if (patGF && patGM && ((fam.husbandId === patGF && fam.wifeId === patGM) || (fam.husbandId === patGM && fam.wifeId === patGF))) {
      grandparentCoupleFamilyIds.add(fam.id);
    }
    if (matGF && matGM && ((fam.husbandId === matGF && fam.wifeId === matGM) || (fam.husbandId === matGM && fam.wifeId === matGF))) {
      grandparentCoupleFamilyIds.add(fam.id);
    }
  }
  const grandparentCoupleChildren = new Set<string>();
  for (const famId of grandparentCoupleFamilyIds) {
    const fam = data.families[famId];
    if (!fam) continue;
    for (const cid of fam.childIds) {
      if (!excludedIds.has(cid)) grandparentCoupleChildren.add(cid);
    }
  }
  const sharedSideDescendants = collectDescendants(data, [...grandparentCoupleChildren]);

  const addLine = (pid: string, line: GrandparentalLine) => {
    const arr = personLines.get(pid);
    if (!arr) {
      personLines.set(pid, [line]);
    } else if (!arr.some((l) => l.slot === line.slot)) {
      arr.push(line);
    }
  };

  for (const line of lines) {
    const ancestors = collectDirectAncestors(data, line.grandparentId);
    // Tag all direct ancestors of this grandparent (including the grandparent themselves)
    for (const aid of ancestors) {
      if (!excludedIds.has(aid)) {
        addLine(aid, line);
      }
    }

    // Tag blood collateral descendants branching off any ancestor of this grandparent,
    // without crossing through root's parents or the grandparent couple's shared children
    const queue = [...ancestors];
    const visitedDown = new Set<string>(ancestors);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const p = data.people[cur];
      if (!p) continue;
      for (const famId of p.familyAsSpouseIds) {
        if (grandparentCoupleFamilyIds.has(famId)) continue;
        const fam = data.families[famId];
        if (!fam) continue;
        for (const cid of fam.childIds) {
          if (!data.people[cid] || excludedIds.has(cid) || sharedSideDescendants.has(cid)) continue;
          if (!visitedDown.has(cid)) {
            visitedDown.add(cid);
            addLine(cid, line);
            queue.push(cid);
          }
        }
      }
    }
  }

  const index = { lines, personLines };
  byRoot.set(rootId, index);
  return index;
}

export function getGrandparentalLinesForPerson(
  data: FamilyTreeData,
  rootId: string,
  personId: string,
): GrandparentalLine[] {
  return buildGrandparentalLineIndex(data, rootId).personLines.get(personId) || [];
}
