import type { FamilyTreeData, MediaItem, Person } from '../types/familyTree.ts';
import type { HistoryBranchFilter } from './ancestorHistory.ts';
import { decodeHtmlEntities } from './archivalHtml.ts';
import { extractYear, formatLifespan, isDocumentMedia } from './dates.ts';
import {
  buildGrandparentalLineIndex,
  describeRelationship,
  type GrandparentalLine,
  type GrandparentSlot,
} from './relationships.ts';
import { getMediaBacklinks } from './treeOps.ts';

const INLINE_STORY_FORMATS = new Set(['htm', 'html', 'txt', 'md']);
const REFERENCE_DOC_FORMATS = new Set(['doc', 'docx', 'rtf']);

export interface HistoryStoryPersonRef {
  person: Person;
  lifespan: string;
  relationship: string | null;
  generation?: number;
}

export interface HistoryStoryEntry {
  /** Clear appendix identifier such as "Story A.1" or "Ref A.1" */
  label: string;
  media: MediaItem;
  kind: 'story' | 'reference';
  /** True when full text is loaded from an extracted PDF/DOC/DOCX sidecar (`media.textFile`) */
  isExtractedDocument?: boolean;
  title: string;
  formatLabel: string;
  people: HistoryStoryPersonRef[];
  lines: GrandparentalLine[];
  earliestYear: number;
  minGen: number;
}

export interface HistoryStoryLineSection {
  key: string;
  letter: string;
  heading: string;
  lines: GrandparentalLine[];
  stories: HistoryStoryEntry[];
  references: HistoryStoryEntry[];
}

export interface HistoryStoriesAppendix {
  sections: HistoryStoryLineSection[];
  totalStories: number;
  totalReferences: number;
}

function getNormalizedFormat(item: Pick<MediaItem, 'format' | 'filename'>): string {
  const fmt = (item.format || '').replace(/^\./, '').trim().toLowerCase();
  if (fmt) return fmt;
  const dot = (item.filename || '').lastIndexOf('.');
  return dot >= 0 ? item.filename.slice(dot + 1).trim().toLowerCase() : '';
}

export function isInlineStoryMedia(item: Pick<MediaItem, 'format' | 'filename' | 'textFile'>): boolean {
  if (item.textFile && item.textFile.trim().length > 0) return true;
  return INLINE_STORY_FORMATS.has(getNormalizedFormat(item));
}

export function isReferenceDocumentMedia(item: Pick<MediaItem, 'type' | 'format' | 'filename' | 'textFile'>): boolean {
  if (item.textFile && item.textFile.trim().length > 0) return false;
  const fmt = getNormalizedFormat(item);
  if (INLINE_STORY_FORMATS.has(fmt) || fmt === 'pdf') return false;
  return REFERENCE_DOC_FORMATS.has(fmt) || isDocumentMedia(item);
}

/**
 * Identify full cemetery headstone transcriptions (e.g. "Bear Creek Cemetery, Decatur County, Tennessee (TNGenWeb)")
 * so they are excluded from the narrative Stories Appendix while preserving genuine stories about cemeteries
 * (e.g. "The Secret Cemetery in Pomfret", "Destruction of the Graves of Patience Morton and John Faunce").
 */
export function isCemeteryTranscription(item: Pick<MediaItem, 'title' | 'filename'>): boolean {
  const title = (item.title || '').trim();
  const filename = (item.filename || '').trim();
  const hay = `${title} ${filename}`;

  if (/\bcemetery\b[^.\n]*\b(?:transcription|tngenweb|interments|burials|headstones?|survey|roster|index|list)\b/i.test(hay)) {
    return true;
  }
  if (/\b(?:cemetery\s+transcription|tombstone\s+inscriptions|grave\s+listings?)\b/i.test(hay)) {
    return true;
  }
  // Standard cemetery survey naming: "<Name> Cemetery, <County/State>..."
  if (/^\s*[^–—:]+?\bcemetery\b\s*,/i.test(title)) {
    return true;
  }
  return false;
}

function cleanStoryTitle(item: MediaItem): string {
  const raw = (item.title || '').trim() || (item.filename || '').replace(/\.[^.]+$/, '').trim() || 'Untitled Story';
  return decodeHtmlEntities(raw).replace(/\s+/g, ' ').trim();
}

interface DirectAncestorMeta {
  minGen: number;
  sides: Set<'paternal' | 'maternal' | 'self'>;
}

function collectScopedDirectAncestors(
  data: FamilyTreeData,
  rootId: string,
  track: HistoryBranchFilter,
): Map<string, DirectAncestorMeta> {
  const map = new Map<string, DirectAncestorMeta>();
  const root = data.people[rootId];
  if (!root) return map;

  const queue: Array<{ id: string; gen: number; side: 'paternal' | 'maternal' | 'self' }> = [
    { id: rootId, gen: 0, side: 'self' },
  ];
  const MAX_GEN = 18;

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const person = data.people[cur.id];
    if (!person) continue;

    let entry = map.get(cur.id);
    if (!entry) {
      entry = { minGen: cur.gen, sides: new Set([cur.side]) };
      map.set(cur.id, entry);
    } else {
      const prevSize = entry.sides.size;
      const prevGen = entry.minGen;
      if (cur.gen < entry.minGen) entry.minGen = cur.gen;
      entry.sides.add(cur.side);
      if (entry.sides.size === prevSize && entry.minGen === prevGen) continue;
    }

    if (cur.gen >= MAX_GEN) continue;

    for (const famId of person.familyAsChildIds) {
      const fam = data.families[famId];
      if (!fam) continue;
      if (fam.husbandId && data.people[fam.husbandId]) {
        const nextSide: 'paternal' | 'maternal' =
          cur.gen === 0 ? 'paternal' : (cur.side as 'paternal' | 'maternal');
        if (track === 'all' || nextSide === track) {
          queue.push({ id: fam.husbandId, gen: cur.gen + 1, side: nextSide });
        }
      }
      if (fam.wifeId && data.people[fam.wifeId]) {
        const nextSide: 'paternal' | 'maternal' =
          cur.gen === 0 ? 'maternal' : (cur.side as 'paternal' | 'maternal');
        if (track === 'all' || nextSide === track) {
          queue.push({ id: fam.wifeId, gen: cur.gen + 1, side: nextSide });
        }
      }
    }
  }

  // On a single-side track, don't match stories attached solely to the root subject itself
  if (track !== 'all') {
    map.delete(rootId);
  }

  return map;
}

function sectionLetter(index: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (index < alphabet.length) return alphabet[index];
  return `A${index - alphabet.length + 1}`;
}

/**
 * Collect all available narrative stories (.htm, .html, .txt, .md, excluding full cemetery
 * transcriptions) and binary archival document references (.pdf, .doc, .docx, .rtf) across
 * `personId`'s ancestral tree, scoped by `track` and organized by family line.
 */
export function buildHistoryStoriesAppendix(
  data: FamilyTreeData,
  personId: string,
  options?: { track?: HistoryBranchFilter },
): HistoryStoriesAppendix {
  const track: HistoryBranchFilter = options?.track || 'all';
  if (!personId || !data.people[personId]) {
    return { sections: [], totalStories: 0, totalReferences: 0 };
  }

  const gpIndex = buildGrandparentalLineIndex(data, personId);
  const activeLines = gpIndex.lines.filter((ln) => track === 'all' || ln.side === track);
  const activeSlotSet = new Set<GrandparentSlot>(activeLines.map((ln) => ln.slot));
  const directAncestors = collectScopedDirectAncestors(data, personId, track);
  const backlinks = getMediaBacklinks(data);

  const getDirectLinesForPerson = (pid: string): GrandparentalLine[] => {
    const raw = gpIndex.personLines.get(pid) || [];
    return raw.filter((ln) => activeSlotSet.has(ln.slot));
  };

  const resolveScopeForPerson = (
    pid: string,
  ): {
    inScope: boolean;
    lines: GrandparentalLine[];
    sides: Set<'paternal' | 'maternal' | 'self'>;
    generation?: number;
  } => {
    const directMeta = directAncestors.get(pid);
    const directLines = getDirectLinesForPerson(pid);
    if (directLines.length > 0 || directMeta) {
      const sides = new Set<'paternal' | 'maternal' | 'self'>(directMeta?.sides || []);
      for (const ln of directLines) sides.add(ln.side);
      return {
        inScope: true,
        lines: directLines,
        sides,
        generation: directMeta?.minGen,
      };
    }

    // Single-hop spouse check so spouses of ancestors or blood collaterals on an active line
    // (e.g. a husband married into a maternal line) inherit that line cleanly.
    const person = data.people[pid];
    if (!person) return { inScope: false, lines: [], sides: new Set() };

    const inheritedSlots = new Set<GrandparentSlot>();
    const inheritedSides = new Set<'paternal' | 'maternal' | 'self'>();
    let inScope = false;

    for (const famId of person.familyAsSpouseIds) {
      const fam = data.families[famId];
      if (!fam) continue;
      const spouseId = fam.husbandId === pid ? fam.wifeId : fam.husbandId;
      if (!spouseId || spouseId === personId) continue;
      const spLines = getDirectLinesForPerson(spouseId);
      const spDirect = directAncestors.get(spouseId);
      if (spLines.length > 0) {
        inScope = true;
        for (const ln of spLines) {
          inheritedSlots.add(ln.slot);
          inheritedSides.add(ln.side);
        }
      } else if (spDirect && spDirect.minGen >= 1) {
        inScope = true;
        for (const s of spDirect.sides) inheritedSides.add(s);
      }
    }

    return {
      inScope,
      lines: activeLines.filter((ln) => inheritedSlots.has(ln.slot)),
      sides: inheritedSides,
    };
  };

  interface RawEntry {
    media: MediaItem;
    kind: 'story' | 'reference';
    isExtractedDocument: boolean;
    title: string;
    formatLabel: string;
    people: HistoryStoryPersonRef[];
    lines: GrandparentalLine[];
    bucketKey: string;
    earliestYear: number;
    minGen: number;
  }

  const rawEntries: RawEntry[] = [];

  for (const item of Object.values(data.media)) {
    if (!item || item.missing) continue;
    const isStory = isInlineStoryMedia(item);
    const isRef = !isStory && isReferenceDocumentMedia(item);
    if (!isStory && !isRef) continue;
    if (isCemeteryTranscription(item)) continue;

    const linked = backlinks.get(item.id) || [];
    if (linked.length === 0) continue;

    const scopedPeople: HistoryStoryPersonRef[] = [];
    const matchedSlots = new Set<GrandparentSlot>();
    const matchedSides = new Set<'paternal' | 'maternal' | 'self'>();
    let minGen = Infinity;
    let earliestYear = 9999;

    for (const p of linked) {
      const scope = resolveScopeForPerson(p.id);
      if (!scope.inScope) continue;

      for (const ln of scope.lines) matchedSlots.add(ln.slot);
      for (const s of scope.sides) matchedSides.add(s);

      if (scope.generation !== undefined && scope.generation < minGen) {
        minGen = scope.generation;
      }
      const birthYear = extractYear(p.birth?.date) ?? extractYear(p.death?.date);
      if (birthYear && birthYear < earliestYear) {
        earliestYear = birthYear;
      }

      scopedPeople.push({
        person: p,
        lifespan: formatLifespan(p.birth?.date, p.death?.date, p.death?.deceased),
        relationship: describeRelationship(data, personId, p.id),
        generation: scope.generation,
      });
    }

    if (scopedPeople.length === 0) continue;

    // Sort associated people: direct ancestors closest to subject first, then birth year, then name
    scopedPeople.sort((a, b) => {
      const ga = a.generation ?? 999;
      const gb = b.generation ?? 999;
      if (ga !== gb) return ga - gb;
      const ya = extractYear(a.person.birth?.date) ?? 9999;
      const yb = extractYear(b.person.birth?.date) ?? 9999;
      if (ya !== yb) return ya - yb;
      return a.person.fullName.localeCompare(b.person.fullName);
    });

    const lines = activeLines.filter((ln) => matchedSlots.has(ln.slot));
    let bucketKey: string;
    if (lines.length === 1) {
      bucketKey = `line:${lines[0].slot}`;
    } else if (lines.length > 1) {
      bucketKey = 'shared';
    } else if (matchedSides.has('paternal') && !matchedSides.has('maternal')) {
      bucketKey = 'side:paternal';
    } else if (matchedSides.has('maternal') && !matchedSides.has('paternal')) {
      bucketKey = 'side:maternal';
    } else {
      bucketKey = activeLines.length > 0 ? 'shared' : 'general';
    }

    const fmt = getNormalizedFormat(item).toUpperCase() || 'DOC';
    const isExtractedDocument = Boolean(
      isStory && item.textFile && item.textFile.trim().length > 0 && !INLINE_STORY_FORMATS.has(getNormalizedFormat(item)),
    );
    rawEntries.push({
      media: item,
      kind: isStory ? 'story' : 'reference',
      isExtractedDocument,
      title: cleanStoryTitle(item),
      formatLabel: fmt,
      people: scopedPeople,
      lines,
      bucketKey,
      earliestYear,
      minGen: Number.isFinite(minGen) ? minGen : 999,
    });
  }

  if (rawEntries.length === 0) {
    return { sections: [], totalStories: 0, totalReferences: 0 };
  }

  const byBucket = new Map<string, RawEntry[]>();
  for (const entry of rawEntries) {
    const arr = byBucket.get(entry.bucketKey);
    if (arr) arr.push(entry);
    else byBucket.set(entry.bucketKey, [entry]);
  }

  const sortEntries = (list: RawEntry[]) =>
    [...list].sort(
      (a, b) =>
        a.earliestYear - b.earliestYear ||
        b.minGen - a.minGen ||
        a.title.localeCompare(b.title),
    );

  // Build ordered bucket descriptors
  const orderedBuckets: Array<{
    key: string;
    heading: string;
    lines: GrandparentalLine[];
  }> = [];

  for (const ln of activeLines) {
    const key = `line:${ln.slot}`;
    if (byBucket.has(key)) {
      orderedBuckets.push({
        key,
        heading: `${ln.label} Line`,
        lines: [ln],
      });
    }
  }

  if (byBucket.has('side:paternal')) {
    orderedBuckets.push({
      key: 'side:paternal',
      heading: activeLines.some((l) => l.side === 'paternal')
        ? 'Paternal Line (General)'
        : 'Paternal Line',
      lines: activeLines.filter((l) => l.side === 'paternal'),
    });
  }
  if (byBucket.has('side:maternal')) {
    orderedBuckets.push({
      key: 'side:maternal',
      heading: activeLines.some((l) => l.side === 'maternal')
        ? 'Maternal Line (General)'
        : 'Maternal Line',
      lines: activeLines.filter((l) => l.side === 'maternal'),
    });
  }
  if (byBucket.has('shared')) {
    orderedBuckets.push({
      key: 'shared',
      heading: 'Shared Across Lines',
      lines: [],
    });
  }
  if (byBucket.has('general')) {
    orderedBuckets.push({
      key: 'general',
      heading: 'Ancestral Stories',
      lines: [],
    });
  }

  let totalStories = 0;
  let totalReferences = 0;
  const sections: HistoryStoryLineSection[] = [];

  orderedBuckets.forEach((bucket, idx) => {
    const items = byBucket.get(bucket.key) || [];
    if (items.length === 0) return;

    const letter = sectionLetter(idx);
    const storyItems = sortEntries(items.filter((e) => e.kind === 'story'));
    const refItems = sortEntries(items.filter((e) => e.kind === 'reference'));

    const stories: HistoryStoryEntry[] = storyItems.map((e, sIdx) => ({
      label: `Story ${letter}.${sIdx + 1}`,
      media: e.media,
      kind: 'story',
      ...(e.isExtractedDocument ? { isExtractedDocument: true } : {}),
      title: e.title,
      formatLabel: e.formatLabel,
      people: e.people,
      lines: e.lines,
      earliestYear: e.earliestYear,
      minGen: e.minGen,
    }));

    const references: HistoryStoryEntry[] = refItems.map((e, rIdx) => ({
      label: `Ref ${letter}.${rIdx + 1}`,
      media: e.media,
      kind: 'reference',
      title: e.title,
      formatLabel: e.formatLabel,
      people: e.people,
      lines: e.lines,
      earliestYear: e.earliestYear,
      minGen: e.minGen,
    }));

    totalStories += stories.length;
    totalReferences += references.length;

    sections.push({
      key: bucket.key,
      letter,
      heading: bucket.heading,
      lines: bucket.lines,
      stories,
      references,
    });
  });

  return { sections, totalStories, totalReferences };
}
