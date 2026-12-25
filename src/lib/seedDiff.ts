import type {
  CustomEvent,
  EventDetail,
  FamilyTreeData,
  Person,
  PersonNote,
  ResidenceEvent,
} from '../types/familyTree.ts';
import { formatLifespan } from './dates.ts';
import { cleanupTreeData, normalizePlace } from './normalize.ts';
import { getNoteBody, getNoteTitle } from './noteFormat.ts';

export interface SeedFactEvent {
  date?: string;
  place?: string;
  description?: string;
  cause?: string;
}

export interface SeedTypedEvent extends SeedFactEvent {
  type: string;
}

export interface SeedNoteSnapshot {
  title?: string;
  body: string;
}

export interface SeedPersonSnapshot {
  id: string;
  givenName: string;
  surname: string;
  nickname?: string;
  fullName: string;
  sex: 'M' | 'F' | 'U';
  birth?: SeedFactEvent;
  death?: SeedFactEvent & { deceased?: boolean };
  burial?: SeedFactEvent;
  residences?: SeedFactEvent[];
  events?: SeedTypedEvent[];
  notes?: SeedNoteSnapshot[];
  familyAsSpouseIds?: string[];
  familyAsChildIds?: string[];
}

export interface SeedFamilySnapshot {
  id: string;
  husbandId?: string;
  wifeId?: string;
  childIds: string[];
  marriage?: SeedFactEvent;
  divorce?: SeedFactEvent;
}

export interface SeedBaseline {
  sourceFile: string;
  people: Record<string, SeedPersonSnapshot>;
  families: Record<string, SeedFamilySnapshot>;
}

export type SeedEditCategory = 'added' | 'edited' | 'family' | 'removed';

export interface SeedFieldChange {
  field: string;
  kind: 'added' | 'changed' | 'removed';
  before?: string;
  after?: string;
}

export interface SeedEditEntry {
  id: string;
  category: SeedEditCategory;
  entityKind: 'person' | 'family';
  personId?: string;
  familyId?: string;
  title: string;
  subtitle?: string;
  changes: SeedFieldChange[];
  distanceFromRoot: number;
}

export interface SeedEditsReport {
  sourceFile: string;
  totalCount: number;
  counts: {
    added: number;
    edited: number;
    family: number;
    removed: number;
  };
  entries: SeedEditEntry[];
}

function trimOrUndef(val?: string): string | undefined {
  const t = (val || '').trim();
  return t ? t : undefined;
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&apos;|&#0*39;|&#x0*27;/gi, "'")
    .replace(/&quot;|&#0*34;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function stripFactEvent(ev?: EventDetail | ResidenceEvent | CustomEvent): SeedFactEvent | undefined {
  if (!ev) return undefined;
  const date = trimOrUndef(ev.date);
  const place = trimOrUndef(ev.place);
  const description = 'description' in ev ? trimOrUndef(ev.description) : undefined;
  const cause = 'cause' in ev ? trimOrUndef(ev.cause) : undefined;
  if (!date && !place && !description && !cause) return undefined;
  return {
    ...(date ? { date } : {}),
    ...(place ? { place } : {}),
    ...(description ? { description } : {}),
    ...(cause ? { cause } : {}),
  };
}

function stripDeathEvent(ev?: Person['death']): (SeedFactEvent & { deceased?: boolean }) | undefined {
  if (!ev) return undefined;
  const base = stripFactEvent(ev);
  if (!base && !ev.deceased) return undefined;
  return {
    ...(base || {}),
    ...(ev.deceased ? { deceased: true } : {}),
  };
}

function extractFactualNotes(notes?: PersonNote[]): SeedNoteSnapshot[] {
  const out: SeedNoteSnapshot[] = [];
  for (const n of notes || []) {
    const title = trimOrUndef(getNoteTitle(n));
    if (title === 'Summary') continue;
    const body = getNoteBody(n).trim();
    if (!body) continue;
    out.push({ ...(title ? { title } : {}), body });
  }
  return out;
}

function normalizeResidences(residences: Person['residences']): SeedFactEvent[] {
  return (residences || [])
    .map((r) => stripFactEvent(r))
    .filter((r): r is SeedFactEvent => Boolean(r));
}

function normalizeEvents(events: Person['events']): SeedTypedEvent[] {
  return (events || []).map((e) => ({
    type: trimOrUndef(e.type) || 'Event',
    ...(stripFactEvent(e) || {}),
  }));
}

function pushCanonicalFieldDiff(
  changes: SeedFieldChange[],
  field: string,
  seedRaw: string | undefined,
  curRaw: string | undefined,
  canonicalize: (v?: string) => string,
): boolean {
  const before = trimOrUndef(seedRaw);
  const after = trimOrUndef(curRaw);
  if (canonicalize(before) === canonicalize(after)) return false;
  changes.push({
    field,
    kind: !before ? 'added' : !after ? 'removed' : 'changed',
    before,
    after,
  });
  return true;
}

/**
 * Build a compact, media-free factual baseline snapshot from an unpacked seed GEDCOM.
 * Runs `cleanupTreeData` first so automatic GEDCOM formatting normalization is excluded
 * from user-facing edit diffs.
 */
export function buildSeedBaseline(seedData: FamilyTreeData): SeedBaseline {
  const cleaned = cleanupTreeData(seedData).data;
  const people: Record<string, SeedPersonSnapshot> = {};

  for (const [id, p] of Object.entries(cleaned.people)) {
    const birth = stripFactEvent(p.birth);
    const death = stripDeathEvent(p.death);
    const burial = stripFactEvent(p.burial);
    const residences = normalizeResidences(p.residences);
    const events = normalizeEvents(p.events);
    const notes = extractFactualNotes(p.notes);

    people[id] = {
      id,
      givenName: (p.givenName || '').trim(),
      surname: (p.surname || '').trim(),
      ...(trimOrUndef(p.nickname) ? { nickname: trimOrUndef(p.nickname) } : {}),
      fullName: (p.fullName || '').trim(),
      sex: p.sex,
      ...(birth ? { birth } : {}),
      ...(death ? { death } : {}),
      ...(burial ? { burial } : {}),
      ...(residences.length > 0 ? { residences } : {}),
      ...(events.length > 0 ? { events } : {}),
      ...(notes.length > 0 ? { notes } : {}),
      ...(p.familyAsSpouseIds.length > 0 ? { familyAsSpouseIds: [...p.familyAsSpouseIds] } : {}),
      ...(p.familyAsChildIds.length > 0 ? { familyAsChildIds: [...p.familyAsChildIds] } : {}),
    };
  }

  const families: Record<string, SeedFamilySnapshot> = {};
  for (const [id, f] of Object.entries(cleaned.families)) {
    const marriage = stripFactEvent(f.marriage);
    const divorce = f.divorce ? stripFactEvent(f.divorce) || {} : undefined;
    families[id] = {
      id,
      ...(f.husbandId ? { husbandId: f.husbandId } : {}),
      ...(f.wifeId ? { wifeId: f.wifeId } : {}),
      childIds: [...f.childIds],
      ...(marriage ? { marriage } : {}),
      ...(divorce ? { divorce } : {}),
    };
  }

  return {
    sourceFile: cleaned.meta.sourceFile || 'seed.ged',
    people,
    families,
  };
}

/**
 * Canonical place key used to suppress pure formatting normalization noise
 * (e.g. "County" vs "Co.", "VA." vs "Virginia, USA", diacritics, trailing punctuation)
 * while still catching real geographic corrections.
 */
function canonicalPlaceKey(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  let s = normalizePlace(trimmed)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const abbrMap: Array<[RegExp, string]> = [
    [/\bunited states(?: of america)?\b/g, ''],
    [/\bu\.?\s*s\.?\s*a?\.?\b/g, ''],
    [/\bcounty\b/g, ''],
    [/\bco\.?\b/g, ''],
    [/\bva\.?(?=\s|$|,)/g, 'virginia'],
    [/\bpa\.?(?=\s|$|,)/g, 'pennsylvania'],
    [/\bpenn(?:'a)?\.?(?=\s|$|,)/g, 'pennsylvania'],
    [/\bct\.?(?=\s|$|,)/g, 'connecticut'],
    [/\bma\.?(?=\s|$|,)/g, 'massachusetts'],
    [/\bmi\.?(?=\s|$|,)/g, 'michigan'],
    [/\bny\.?(?=\s|$|,)/g, 'new york'],
    [/\bn\.?\s*s\.?(?=\s|$|,)/g, 'nova scotia'],
  ];
  for (const [re, rep] of abbrMap) {
    s = s.replace(re, rep);
  }
  return s.replace(/[^a-z0-9]+/g, ' ').trim();
}

function canonicalDateKey(raw?: string): string {
  return (raw || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

function canonicalTextKey(raw?: string): string {
  return decodeHtmlEntities(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function canonicalNoteBodyKey(raw: string): string {
  return decodeHtmlEntities(raw)
    .toLowerCase()
    .replace(/\s+/g, '');
}

function formatEventValue(ev: SeedFactEvent): string {
  return [ev.date, ev.place, ev.description].filter(Boolean).join(' · ');
}

function formatTypedEventValue(ev: SeedTypedEvent): string {
  const details = [ev.date, ev.place, ev.description].filter(Boolean).join(' · ');
  return details ? `${ev.type}: ${details}` : ev.type;
}

function formatNotePreview(note: SeedNoteSnapshot): string {
  const singleLine = note.body.replace(/\s+/g, ' ').trim();
  const snippet = singleLine.length > 90 ? `${singleLine.slice(0, 87)}...` : singleLine;
  return note.title ? `${note.title}: ${snippet}` : snippet;
}

function computeRootDistances(data: FamilyTreeData): Map<string, number> {
  const dist = new Map<string, number>();
  const rootId = data.meta.rootPersonId;
  if (!rootId || !data.people[rootId]) return dist;

  const queue: string[] = [rootId];
  dist.set(rootId, 0);

  for (let head = 0; head < queue.length; head++) {
    const pid = queue[head];
    const d = dist.get(pid)!;
    const p = data.people[pid];
    if (!p) continue;

    const neighbors: string[] = [];
    for (const fid of [...p.familyAsChildIds, ...p.familyAsSpouseIds]) {
      const fam = data.families[fid];
      if (!fam) continue;
      if (fam.husbandId) neighbors.push(fam.husbandId);
      if (fam.wifeId) neighbors.push(fam.wifeId);
      for (const cid of fam.childIds) neighbors.push(cid);
    }

    for (const nid of neighbors) {
      if (data.people[nid] && !dist.has(nid)) {
        dist.set(nid, d + 1);
        queue.push(nid);
      }
    }
  }
  return dist;
}

function diffResidences(
  seedRes: SeedFactEvent[],
  curRes: SeedFactEvent[],
): SeedFieldChange[] {
  const changes: SeedFieldChange[] = [];

  const dedupe = (list: SeedFactEvent[]) => {
    const map = new Map<string, SeedFactEvent>();
    for (const r of list) {
      const key = `${canonicalDateKey(r.date)}|${canonicalPlaceKey(r.place)}|${canonicalTextKey(r.description)}`;
      if (!map.has(key)) map.set(key, r);
    }
    return map;
  };

  const seedMap = dedupe(seedRes);
  const curMap = dedupe(curRes);

  const removed: SeedFactEvent[] = [];
  const added: SeedFactEvent[] = [];
  for (const [k, v] of seedMap) {
    if (!curMap.has(k)) removed.push(v);
  }
  for (const [k, v] of curMap) {
    if (!seedMap.has(k)) added.push(v);
  }

  // Pair up changes that share the same non-empty date (e.g. corrected place on a census year)
  const matchedRemoved = new Set<number>();
  const matchedAdded = new Set<number>();
  for (let ai = 0; ai < added.length; ai++) {
    const aDate = canonicalDateKey(added[ai].date);
    if (!aDate) continue;
    const ri = removed.findIndex((r, idx) => !matchedRemoved.has(idx) && canonicalDateKey(r.date) === aDate);
    if (ri >= 0) {
      matchedRemoved.add(ri);
      matchedAdded.add(ai);
      changes.push({
        field: `Residence (${added[ai].date})`,
        kind: 'changed',
        before: removed[ri].place || formatEventValue(removed[ri]),
        after: added[ai].place || formatEventValue(added[ai]),
      });
    }
  }

  // Pair up undated residence place expansions (e.g. "28050 Red River" -> "28050 Red River, Lathrup Village...")
  for (let ai = 0; ai < added.length; ai++) {
    if (matchedAdded.has(ai) || canonicalDateKey(added[ai].date)) continue;
    const aKey = canonicalPlaceKey(added[ai].place);
    if (!aKey) continue;
    const ri = removed.findIndex((r, idx) => {
      if (matchedRemoved.has(idx) || canonicalDateKey(r.date)) return false;
      const rKey = canonicalPlaceKey(r.place);
      return Boolean(rKey) && (aKey.startsWith(rKey) || rKey.startsWith(aKey));
    });
    if (ri >= 0) {
      matchedRemoved.add(ri);
      matchedAdded.add(ai);
      changes.push({
        field: 'Residence',
        kind: 'changed',
        before: removed[ri].place || formatEventValue(removed[ri]),
        after: added[ai].place || formatEventValue(added[ai]),
      });
    }
  }

  for (let ai = 0; ai < added.length; ai++) {
    if (matchedAdded.has(ai)) continue;
    changes.push({
      field: 'Residence',
      kind: 'added',
      after: formatEventValue(added[ai]),
    });
  }
  for (let ri = 0; ri < removed.length; ri++) {
    if (matchedRemoved.has(ri)) continue;
    changes.push({
      field: 'Residence',
      kind: 'removed',
      before: formatEventValue(removed[ri]),
    });
  }

  return changes;
}

function diffEvents(
  seedEvs: SeedTypedEvent[],
  curEvs: SeedTypedEvent[],
): SeedFieldChange[] {
  const changes: SeedFieldChange[] = [];

  const dedupe = (list: SeedTypedEvent[]) => {
    const map = new Map<string, SeedTypedEvent>();
    for (const e of list) {
      const key = [
        canonicalTextKey(e.type),
        canonicalDateKey(e.date),
        canonicalPlaceKey(e.place),
        canonicalTextKey(e.description),
      ].join('|');
      if (!map.has(key)) map.set(key, e);
    }
    return map;
  };

  const seedMap = dedupe(seedEvs);
  const curMap = dedupe(curEvs);

  const removed: SeedTypedEvent[] = [];
  const added: SeedTypedEvent[] = [];
  for (const [k, v] of seedMap) {
    if (!curMap.has(k)) removed.push(v);
  }
  for (const [k, v] of curMap) {
    if (!seedMap.has(k)) added.push(v);
  }

  const matchedRemoved = new Set<number>();
  const matchedAdded = new Set<number>();
  for (let ai = 0; ai < added.length; ai++) {
    const aType = canonicalTextKey(added[ai].type);
    const aDate = canonicalDateKey(added[ai].date);
    const ri = removed.findIndex(
      (r, idx) =>
        !matchedRemoved.has(idx) &&
        canonicalTextKey(r.type) === aType &&
        canonicalDateKey(r.date) === aDate,
    );
    if (ri >= 0) {
      matchedRemoved.add(ri);
      matchedAdded.add(ai);
      const label = added[ai].date ? `${added[ai].type} (${added[ai].date})` : added[ai].type;
      changes.push({
        field: label,
        kind: 'changed',
        before: formatEventValue(removed[ri]) || removed[ri].type,
        after: formatEventValue(added[ai]) || added[ai].type,
      });
    }
  }

  for (let ai = 0; ai < added.length; ai++) {
    if (matchedAdded.has(ai)) continue;
    changes.push({
      field: 'Event',
      kind: 'added',
      after: formatTypedEventValue(added[ai]),
    });
  }
  for (let ri = 0; ri < removed.length; ri++) {
    if (matchedRemoved.has(ri)) continue;
    changes.push({
      field: 'Event',
      kind: 'removed',
      before: formatTypedEventValue(removed[ri]),
    });
  }

  return changes;
}

function diffNotes(
  seedNotes: SeedNoteSnapshot[],
  curNotes: SeedNoteSnapshot[],
): SeedFieldChange[] {
  const changes: SeedFieldChange[] = [];
  const seedKeys = new Set(seedNotes.map((n) => canonicalNoteBodyKey(n.body)));
  const curKeys = new Set(curNotes.map((n) => canonicalNoteBodyKey(n.body)));

  for (const n of curNotes) {
    if (!seedKeys.has(canonicalNoteBodyKey(n.body))) {
      changes.push({
        field: 'Note',
        kind: 'added',
        after: formatNotePreview(n),
      });
    }
  }
  for (const n of seedNotes) {
    if (!curKeys.has(canonicalNoteBodyKey(n.body))) {
      changes.push({
        field: 'Note',
        kind: 'removed',
        before: formatNotePreview(n),
      });
    }
  }
  return changes;
}

function personDisplayName(
  id: string | undefined,
  current: FamilyTreeData,
  baseline: SeedBaseline,
): string {
  if (!id) return 'Unknown';
  return current.people[id]?.fullName || baseline.people[id]?.fullName || 'Unknown';
}

/**
 * Compute factual edits and additions between the seed GEDCOM baseline and the live tree.
 * Excludes media, citations, sources, portrait crops, generated Summary notes, and pure formatting normalization.
 */
export function computeSeedEdits(
  baseline: SeedBaseline,
  current: FamilyTreeData,
): SeedEditsReport {
  const distances = computeRootDistances(current);
  const entries: SeedEditEntry[] = [];

  const getDistance = (personId?: string): number =>
    personId && distances.has(personId) ? distances.get(personId)! : 999;

  // 1. Added and edited people
  for (const [id, cur] of Object.entries(current.people)) {
    const seed = baseline.people[id];

    if (!seed) {
      const changes: SeedFieldChange[] = [];
      const birthText = formatEventValue(stripFactEvent(cur.birth) || {});
      const deathText = formatEventValue(stripFactEvent(cur.death) || {});
      if (birthText) changes.push({ field: 'Birth', kind: 'added', after: birthText });
      if (deathText) changes.push({ field: 'Death', kind: 'added', after: deathText });
      if (trimOrUndef(cur.nickname)) {
        changes.push({ field: 'Nickname', kind: 'added', after: cur.nickname!.trim() });
      }
      if (changes.length === 0) {
        changes.push({ field: 'Person', kind: 'added', after: cur.fullName });
      }
      entries.push({
        id: `person-added:${id}`,
        category: 'added',
        entityKind: 'person',
        personId: id,
        title: cur.fullName,
        subtitle: formatLifespan(cur.birth?.date, cur.death?.date, cur.death?.deceased) || undefined,
        changes,
        distanceFromRoot: getDistance(id),
      });
      continue;
    }

    const changes: SeedFieldChange[] = [];

    // Name
    if (
      (seed.givenName || '') !== (cur.givenName || '').trim() ||
      (seed.surname || '') !== (cur.surname || '').trim()
    ) {
      changes.push({
        field: 'Name',
        kind: 'changed',
        before: seed.fullName,
        after: cur.fullName,
      });
    }

    // Nickname
    const seedNick = trimOrUndef(seed.nickname);
    const curNick = trimOrUndef(cur.nickname);
    if (seedNick !== curNick) {
      changes.push({
        field: 'Nickname',
        kind: !seedNick ? 'added' : !curNick ? 'removed' : 'changed',
        before: seedNick,
        after: curNick,
      });
    }

    // Sex
    if (seed.sex !== cur.sex) {
      changes.push({
        field: 'Sex',
        kind: 'changed',
        before: seed.sex,
        after: cur.sex,
      });
    }

    // Birth date & place
    pushCanonicalFieldDiff(changes, 'Birth date', seed.birth?.date, cur.birth?.date, canonicalDateKey);
    pushCanonicalFieldDiff(changes, 'Birth place', seed.birth?.place, cur.birth?.place, canonicalPlaceKey);

    // Death date, place, deceased status
    const deathDateChanged = pushCanonicalFieldDiff(
      changes,
      'Death date',
      seed.death?.date,
      cur.death?.date,
      canonicalDateKey,
    );
    const deathPlaceChanged = pushCanonicalFieldDiff(
      changes,
      'Death place',
      seed.death?.place,
      cur.death?.place,
      canonicalPlaceKey,
    );
    const seedDeceased = Boolean(seed.death?.deceased);
    const curDeceased = Boolean(cur.death?.deceased);
    if (seedDeceased !== curDeceased && !deathDateChanged && !deathPlaceChanged) {
      changes.push({
        field: 'Status',
        kind: 'changed',
        before: seedDeceased ? 'Deceased' : 'Living',
        after: curDeceased ? 'Deceased' : 'Living',
      });
    }
    pushCanonicalFieldDiff(changes, 'Cause of death', seed.death?.cause, cur.death?.cause, canonicalTextKey);

    // Burial date & place
    pushCanonicalFieldDiff(changes, 'Burial date', seed.burial?.date, cur.burial?.date, canonicalDateKey);
    pushCanonicalFieldDiff(changes, 'Burial place', seed.burial?.place, cur.burial?.place, canonicalPlaceKey);

    // Residences
    changes.push(...diffResidences(seed.residences || [], normalizeResidences(cur.residences)));

    // Events
    changes.push(...diffEvents(seed.events || [], normalizeEvents(cur.events)));

    // Non-Summary Notes
    changes.push(...diffNotes(seed.notes || [], extractFactualNotes(cur.notes)));

    if (changes.length > 0) {
      entries.push({
        id: `person:${id}`,
        category: 'edited',
        entityKind: 'person',
        personId: id,
        title: cur.fullName,
        subtitle: formatLifespan(cur.birth?.date, cur.death?.date, cur.death?.deceased) || undefined,
        changes,
        distanceFromRoot: getDistance(id),
      });
    }
  }

  // 2. Removed people
  for (const [id, seed] of Object.entries(baseline.people)) {
    if (current.people[id]) continue;
    entries.push({
      id: `person-removed:${id}`,
      category: 'removed',
      entityKind: 'person',
      title: seed.fullName,
      subtitle: formatLifespan(seed.birth?.date, seed.death?.date, seed.death?.deceased) || undefined,
      changes: [{ field: 'Person', kind: 'removed', before: 'Removed or merged from seed' }],
      distanceFromRoot: 1000,
    });
  }

  // 3. Added and edited families (marriages, divorces, parent/child links)
  for (const [fid, curFam] of Object.entries(current.families)) {
    const seedFam = baseline.families[fid];
    const hName = curFam.husbandId ? personDisplayName(curFam.husbandId, current, baseline) : undefined;
    const wName = curFam.wifeId ? personDisplayName(curFam.wifeId, current, baseline) : undefined;
    const title = [hName, wName].filter(Boolean).join(' & ') || 'Family unit';
    const primaryPersonId =
      (curFam.husbandId && current.people[curFam.husbandId] ? curFam.husbandId : undefined) ||
      (curFam.wifeId && current.people[curFam.wifeId] ? curFam.wifeId : undefined) ||
      curFam.childIds.find((cid) => Boolean(current.people[cid]));
    const familyDist = Math.min(
      getDistance(curFam.husbandId),
      getDistance(curFam.wifeId),
      ...curFam.childIds.map((cid) => getDistance(cid)),
    );

    if (!seedFam) {
      const changes: SeedFieldChange[] = [];
      const marText = formatEventValue(stripFactEvent(curFam.marriage) || {});
      if (marText) changes.push({ field: 'Marriage', kind: 'added', after: marText });
      if (curFam.childIds.length > 0) {
        changes.push({
          field: 'Children',
          kind: 'added',
          after: curFam.childIds.map((cid) => personDisplayName(cid, current, baseline)).join(', '),
        });
      }
      if (changes.length === 0) {
        changes.push({ field: 'Family', kind: 'added', after: title });
      }
      entries.push({
        id: `family-added:${fid}`,
        category: 'family',
        entityKind: 'family',
        personId: primaryPersonId,
        familyId: fid,
        title,
        subtitle: 'Added family link',
        changes,
        distanceFromRoot: familyDist,
      });
      continue;
    }

    const changes: SeedFieldChange[] = [];

    // Marriage date & place
    pushCanonicalFieldDiff(changes, 'Marriage date', seedFam.marriage?.date, curFam.marriage?.date, canonicalDateKey);
    pushCanonicalFieldDiff(changes, 'Marriage place', seedFam.marriage?.place, curFam.marriage?.place, canonicalPlaceKey);

    // Divorce status, date & place
    if (Boolean(seedFam.divorce) !== Boolean(curFam.divorce)) {
      changes.push({
        field: 'Divorce status',
        kind: curFam.divorce ? 'added' : 'removed',
        before: seedFam.divorce ? 'Divorced' : undefined,
        after: curFam.divorce ? 'Divorced' : undefined,
      });
    }
    const sDivDate = trimOrUndef(seedFam.divorce?.date);
    const cDivDate = trimOrUndef(curFam.divorce?.date);
    if (canonicalDateKey(sDivDate) !== canonicalDateKey(cDivDate)) {
      changes.push({
        field: 'Divorce date',
        kind: !sDivDate ? 'added' : !cDivDate ? 'removed' : 'changed',
        before: sDivDate,
        after: cDivDate,
      });
    }
    const sDivPlace = trimOrUndef(seedFam.divorce?.place);
    const cDivPlace = trimOrUndef(curFam.divorce?.place);
    if (canonicalPlaceKey(sDivPlace) !== canonicalPlaceKey(cDivPlace)) {
      changes.push({
        field: 'Divorce place',
        kind: !sDivPlace ? 'added' : !cDivPlace ? 'removed' : 'changed',
        before: sDivPlace,
        after: cDivPlace,
      });
    }

    // Spouse link changes
    if ((seedFam.husbandId || '') !== (curFam.husbandId || '')) {
      changes.push({
        field: 'Husband',
        kind: !seedFam.husbandId ? 'added' : !curFam.husbandId ? 'removed' : 'changed',
        before: seedFam.husbandId ? personDisplayName(seedFam.husbandId, current, baseline) : undefined,
        after: curFam.husbandId ? personDisplayName(curFam.husbandId, current, baseline) : undefined,
      });
    }
    if ((seedFam.wifeId || '') !== (curFam.wifeId || '')) {
      changes.push({
        field: 'Wife',
        kind: !seedFam.wifeId ? 'added' : !curFam.wifeId ? 'removed' : 'changed',
        before: seedFam.wifeId ? personDisplayName(seedFam.wifeId, current, baseline) : undefined,
        after: curFam.wifeId ? personDisplayName(curFam.wifeId, current, baseline) : undefined,
      });
    }

    // Child link changes
    const seedChildSet = new Set(seedFam.childIds);
    const curChildSet = new Set(curFam.childIds);
    const addedChildren = curFam.childIds.filter((cid) => !seedChildSet.has(cid));
    const removedChildren = seedFam.childIds.filter((cid) => !curChildSet.has(cid));
    if (addedChildren.length > 0) {
      changes.push({
        field: addedChildren.length === 1 ? 'Child' : 'Children',
        kind: 'added',
        after: addedChildren.map((cid) => personDisplayName(cid, current, baseline)).join(', '),
      });
    }
    if (removedChildren.length > 0) {
      changes.push({
        field: removedChildren.length === 1 ? 'Child' : 'Children',
        kind: 'removed',
        before: removedChildren.map((cid) => personDisplayName(cid, current, baseline)).join(', '),
      });
    }

    if (changes.length > 0) {
      entries.push({
        id: `family:${fid}`,
        category: 'family',
        entityKind: 'family',
        personId: primaryPersonId,
        familyId: fid,
        title,
        subtitle: curFam.marriage?.date ? `m. ${curFam.marriage.date}` : undefined,
        changes,
        distanceFromRoot: familyDist,
      });
    }
  }

  const categoryOrder: Record<SeedEditCategory, number> = {
    added: 0,
    edited: 1,
    family: 2,
    removed: 3,
  };

  entries.sort((a, b) => {
    if (categoryOrder[a.category] !== categoryOrder[b.category]) {
      return categoryOrder[a.category] - categoryOrder[b.category];
    }
    if (a.distanceFromRoot !== b.distanceFromRoot) {
      return a.distanceFromRoot - b.distanceFromRoot;
    }
    return a.title.localeCompare(b.title);
  });

  const counts = {
    added: entries.filter((e) => e.category === 'added').length,
    edited: entries.filter((e) => e.category === 'edited').length,
    family: entries.filter((e) => e.category === 'family').length,
    removed: entries.filter((e) => e.category === 'removed').length,
  };

  return {
    sourceFile: baseline.sourceFile,
    totalCount: entries.length,
    counts,
    entries,
  };
}
