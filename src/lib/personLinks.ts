import type { FamilyTreeData, Person } from '../types/familyTree.ts';
import { extractYear } from './dates.ts';

function slugifyName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const slugCache = new WeakMap<Record<string, Person>, { idToSlug: Map<string, string>; slugToId: Map<string, string> }>();

function getSlugIndex(people: Record<string, Person>) {
  const cached = slugCache.get(people);
  if (cached) return cached;

  const byBase = new Map<string, Person[]>();
  for (const p of Object.values(people)) {
    const base = slugifyName(p.fullName) || p.id.toLowerCase();
    const list = byBase.get(base) || [];
    list.push(p);
    byBase.set(base, list);
  }

  const idToSlug = new Map<string, string>();
  const slugToId = new Map<string, string>();

  for (const [base, group] of byBase.entries()) {
    if (group.length === 1) {
      const p = group[0];
      idToSlug.set(p.id, base);
      slugToId.set(base, p.id);
      continue;
    }

    const yearCounts = new Map<number, number>();
    for (const p of group) {
      const yr = extractYear(p.birth?.date);
      if (yr) yearCounts.set(yr, (yearCounts.get(yr) || 0) + 1);
    }

    for (const p of group) {
      const yr = extractYear(p.birth?.date);
      const slug =
        yr && yearCounts.get(yr) === 1
          ? `${base}-${yr}`
          : `${base}-${p.id.toLowerCase()}`;
      idToSlug.set(p.id, slug);
      slugToId.set(slug, p.id);
    }
  }

  const entry = { idToSlug, slugToId };
  slugCache.set(people, entry);
  return entry;
}

/**
 * Produces a stable, readable URL slug for a person (e.g. "jay-wolbert-johnson").
 * Disambiguates duplicate names with birth year or ID so every person maps uniquely.
 */
export function getPersonSlug(data: FamilyTreeData, personId: string): string {
  const index = getSlugIndex(data.people);
  return index.idToSlug.get(personId) || personId.toLowerCase();
}

/**
 * Resolves a `?root=` (or `?person=`) query value to a person ID.
 * Accepts readable slugs ("jay-wolbert-johnson"), full names ("Jay Wolbert Johnson"),
 * or person IDs ("I2" / "i2").
 */
export function resolvePersonFromParam(
  data: FamilyTreeData,
  rawParam: string | null | undefined,
): string | null {
  const raw = (rawParam || '').trim();
  if (!raw) return null;

  // 1. Direct ID match (case-insensitive)
  if (data.people[raw]) return raw;
  const upper = raw.toUpperCase();
  if (data.people[upper]) return upper;

  // 2. Exact generated slug match
  const normalized = slugifyName(raw);
  if (!normalized) return null;
  const index = getSlugIndex(data.people);
  const directSlug = index.slugToId.get(normalized);
  if (directSlug) return directSlug;

  // 3. Trailing "-i123" suffix match
  const trailingId = normalized.match(/-(i\d+)$/i);
  if (trailingId) {
    const candidate = trailingId[1].toUpperCase();
    if (data.people[candidate]) return candidate;
  }

  // 4. Plain name slug match (first match if ambiguous)
  for (const person of Object.values(data.people)) {
    if (slugifyName(person.fullName) === normalized) return person.id;
  }

  return null;
}

export function buildRootPersonUrl(
  data: FamilyTreeData,
  personId: string,
  baseHref: string,
): string {
  const url = new URL(baseHref);
  for (const key of [
    'person',
    'focus',
    'selected',
    'tab',
    'section',
    'dataTab',
    'history',
    'track',
    'historyTrack',
    'print',
    'printView',
    'printLayout',
    'media',
    'source',
    'q',
    'filter',
    'surname',
    'line',
    'sort',
    'dir',
    'kind',
    'center',
  ]) {
    url.searchParams.delete(key);
  }
  url.hash = '';
  url.searchParams.set('root', getPersonSlug(data, personId));
  return url.toString();
}
