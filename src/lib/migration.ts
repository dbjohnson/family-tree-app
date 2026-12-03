import type { FamilyTreeData, Person } from '../types/familyTree.ts';
import type {
  MigrationConfig,
  MigrationHubSpec,
  MigrationPlaceRule,
  MigrationRegion,
  MigrationRegionSpec,
} from '../types/familyContent.ts';
import { extractYear, formatLifespan } from './dates.ts';
import { DEFAULT_ERA_BUCKETS, getActiveFamilyContent } from './familyContent.ts';
import {
  buildGrandparentalLineIndex,
  describeRelationship,
  type GrandparentalLine,
  type GrandparentSlot,
} from './relationships.ts';

export type { MigrationConfig, MigrationHubSpec, MigrationRegion, MigrationRegionSpec };
export { US_STATES_GEO, type UsStateFeature } from './usStatesGeo.ts';

export type MigrationScope = 'ancestors' | 'all';
export type MigrationLineKey = GrandparentSlot | 'combined';

export interface HubPersonRecord {
  personId: string;
  fullName: string;
  lifespan: string;
  relationship: string | null;
  earliestYear: number | null;
  birthYear: number | null;
  roles: Array<'born' | 'lived' | 'died'>;
  rawPlaces: string[];
  lineSlots: GrandparentSlot[];
  isDirectAncestor: boolean;
}

export interface MigrationHubNode {
  spec: MigrationHubSpec;
  earliestYear: number;
  latestYear: number;
  people: HubPersonRecord[];
  lineSlots: GrandparentSlot[];
  countyCounts: Array<{ label: string; count: number }>;
  isMajorHub: boolean;
}

export interface RouteMoveRecord {
  personId: string;
  fullName: string;
  lifespan: string;
  relationship: string | null;
  year: number;
  kind: 'lifetime' | 'generational';
  summary: string;
}

export interface MigrationRoute {
  id: string;
  fromHubId: string;
  toHubId: string;
  lineKey: MigrationLineKey;
  lineSlots: GrandparentSlot[];
  earliestYear: number;
  latestYear: number;
  dashed: boolean;
  curve: number;
  moves: RouteMoveRecord[];
}

export interface EraBirthplaceRow {
  era: string;
  minYear: number;
  maxYear: number;
  total: number;
  segments: Array<{
    region: MigrationRegion;
    label: string;
    count: number;
  }>;
}

export interface MigrationDataset {
  rootPersonId: string;
  rootPersonName: string;
  scope: MigrationScope;
  minYear: number;
  maxYear: number;
  lines: GrandparentalLine[];
  linePersonCounts: Record<GrandparentSlot, number>;
  regions: MigrationRegionSpec[];
  riverOverlay: Array<[number, number]>;
  hubs: MigrationHubNode[];
  hubById: Record<string, MigrationHubNode>;
  routes: MigrationRoute[];
  eraBirthplaces: EraBirthplaceRow[];
  datedLocatedBirthCount: number;
  totalScopePeople: number;
  unlocatedPeopleCount: number;
}

export interface StatePolygon {
  abbr: string;
  label: [number, number];
  pts: Array<[number, number]>;
}

const DEG = Math.PI / 180;
const DEFAULT_PROJECTION = {
  phi1: 33,
  phi2: 41,
  lon0: -83.5,
  lat0: 37.0,
  scale: 1850,
  ox: 355,
  oy: 212,
};

export function projectLonLat(lon: number, lat: number): [number, number] {
  const proj = getActiveFamilyContent().migration.projection || DEFAULT_PROJECTION;
  const phi1 = proj.phi1 * DEG;
  const phi2 = proj.phi2 * DEG;
  const lon0 = proj.lon0 * DEG;
  const lat0 = proj.lat0 * DEG;
  const n = 0.5 * (Math.sin(phi1) + Math.sin(phi2));
  const c = Math.cos(phi1) ** 2 + 2 * n * Math.sin(phi1);
  const rho0 = Math.sqrt(Math.max(0, c - 2 * n * Math.sin(lat0))) / n;
  const theta = n * (lon * DEG - lon0);
  const rho = Math.sqrt(Math.max(0, c - 2 * n * Math.sin(lat * DEG))) / n;
  const rx = rho * Math.sin(theta);
  const ry = rho0 - rho * Math.cos(theta);
  const x = proj.ox + rx * proj.scale;
  const y = proj.oy - ry * proj.scale;
  return [Number(x.toFixed(1)), Number(y.toFixed(1))];
}

export function getMigrationHubSpecs(): Record<string, MigrationHubSpec> {
  return getActiveFamilyContent().migration.hubs;
}

export function getMigrationRegions(): MigrationRegionSpec[] {
  return getActiveFamilyContent().migration.regions;
}

export const DEFAULT_ERA_PRESETS = [1662, 1775, 1818, 1865, 1974];
export const DEFAULT_FEATURED_HUB_ID = 'westtn';

export function getMigrationEraPresets(): number[] {
  const configured = getActiveFamilyContent().migration.eraPresets;
  return configured && configured.length > 0 ? configured : DEFAULT_ERA_PRESETS;
}

export function getMigrationDefaultHubId(): string {
  return getActiveFamilyContent().migration.defaultHubId || DEFAULT_FEATURED_HUB_ID;
}

export function getMigrationRiverOverlay(): Array<[number, number]> {
  return getActiveFamilyContent().migration.riverOverlay || [];
}

function matchesPlaceRule(
  lowerPlace: string,
  rule: MigrationPlaceRule,
  eventYear?: number | null,
): boolean {
  if (rule.beforeYear !== undefined) {
    if (eventYear === null || eventYear === undefined || eventYear >= rule.beforeYear) {
      return false;
    }
  }
  if (rule.afterYear !== undefined) {
    if (eventYear === null || eventYear === undefined || eventYear < rule.afterYear) {
      return false;
    }
  }
  if (rule.excludePattern) {
    try {
      if (new RegExp(rule.excludePattern, 'i').test(lowerPlace)) return false;
    } catch {
      // Ignore invalid regex
    }
  }
  if (rule.keywords && rule.keywords.length > 0) {
    if (rule.keywords.some((kw) => lowerPlace.includes(kw.toLowerCase()))) {
      return true;
    }
  }
  if (rule.pattern) {
    try {
      if (new RegExp(rule.pattern, 'i').test(lowerPlace)) return true;
    } catch {
      // Ignore invalid regex
    }
  }
  return false;
}

export function classifyPlaceRegion(place?: string): MigrationRegion | null {
  if (!place) return null;
  const p = place.toLowerCase().trim();
  if (!p) return null;

  const cfg = getActiveFamilyContent().migration;
  if (cfg.regionRules && cfg.regionRules.length > 0) {
    for (const rule of cfg.regionRules) {
      if (rule.excludePattern) {
        try {
          if (new RegExp(rule.excludePattern, 'i').test(p)) continue;
        } catch {
          // Ignore invalid regex
        }
      }
      if (rule.keywords && rule.keywords.some((kw) => p.includes(kw.toLowerCase()))) {
        return rule.region;
      }
      if (rule.pattern) {
        try {
          if (new RegExp(rule.pattern, 'i').test(p)) return rule.region;
        } catch {
          // Ignore invalid regex
        }
      }
    }
  }

  const resolved = resolveRawPlace(place);
  if (resolved) {
    return cfg.hubs[resolved.hubId]?.region || null;
  }
  return null;
}

/**
 * Resolve a raw place string to a hub ID using the active family's migration config.
 */
export function resolveRawPlace(
  place?: string,
  eventYear?: number | null,
): { hubId: string; isStateOnly: boolean; stateCode?: string } | null {
  if (!place) return null;
  const p = place.toLowerCase().trim();
  if (!p) return null;

  const cfg = getActiveFamilyContent().migration;
  for (const rule of cfg.placeRules) {
    if (!matchesPlaceRule(p, rule, eventYear)) continue;
    const hub = cfg.hubs[rule.hubId];
    if (!hub) continue;
    return {
      hubId: rule.hubId,
      isStateOnly: Boolean(rule.isStateOnly),
      stateCode: rule.stateCode ?? hub.stateCode,
    };
  }
  return null;
}

function collectDirectAncestors(data: FamilyTreeData, rootId: string): Set<string> {
  const visited = new Set<string>();
  if (!rootId || !data.people[rootId]) return visited;
  visited.add(rootId);
  const q = [rootId];
  while (q.length > 0) {
    const cur = q.shift()!;
    const p = data.people[cur];
    if (!p) continue;
    for (const famId of p.familyAsChildIds) {
      const fam = data.families[famId];
      if (!fam) continue;
      for (const pid of [fam.husbandId, fam.wifeId]) {
        if (pid && data.people[pid] && !visited.has(pid)) {
          visited.add(pid);
          q.push(pid);
        }
      }
    }
  }
  return visited;
}

interface PersonTimedStop {
  hubId: string;
  year: number | null;
  role: 'born' | 'lived' | 'died';
  rawPlace: string;
  isStateOnly: boolean;
  stateCode?: string;
}

function extractPersonStops(person: Person, data?: FamilyTreeData): PersonTimedStop[] {
  const raw: PersonTimedStop[] = [];
  const birthYear = extractYear(person.birth?.date) ?? null;
  const deathYear = extractYear(person.death?.date) ?? null;

  if (person.birth?.place) {
    const res = resolveRawPlace(person.birth.place, birthYear);
    if (res) {
      raw.push({
        hubId: res.hubId,
        year: birthYear,
        role: 'born',
        rawPlace: person.birth.place,
        isStateOnly: res.isStateOnly,
        stateCode: res.stateCode,
      });
    }
  }

  const livedCandidates: Array<{ place: string; year: number | null }> = person.residences
    .map((r) => ({ place: r.place, year: extractYear(r.date) ?? null }))
    .filter((r): r is { place: string; year: number | null } => Boolean(r.place));

  for (const ev of person.events || []) {
    if (!ev.place) continue;
    if (!/arrival|immigration|emigration|naturalization/i.test(ev.type || '')) continue;
    const eYear = extractYear(ev.date) ?? null;
    if (eYear !== null) {
      livedCandidates.push({ place: ev.place, year: eYear });
    }
  }

  if (data) {
    for (const famId of person.familyAsSpouseIds) {
      const fam = data.families[famId];
      if (!fam?.marriage?.place) continue;
      const mYear = extractYear(fam.marriage.date) ?? null;
      if (mYear !== null) {
        livedCandidates.push({ place: fam.marriage.place, year: mYear });
      }
    }
  }

  const sortedRes = livedCandidates.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));

  for (const resItem of sortedRes) {
    const resolved = resolveRawPlace(resItem.place, resItem.year ?? birthYear);
    if (resolved) {
      raw.push({
        hubId: resolved.hubId,
        year: resItem.year,
        role: 'lived',
        rawPlace: resItem.place,
        isStateOnly: resolved.isStateOnly,
        stateCode: resolved.stateCode,
      });
    }
  }

  const deathPlace = person.death?.place || person.burial?.place;
  if (deathPlace) {
    const resolved = resolveRawPlace(deathPlace, deathYear ?? birthYear);
    if (resolved) {
      raw.push({
        hubId: resolved.hubId,
        year: deathYear,
        role: 'died',
        rawPlace: deathPlace,
        isStateOnly: resolved.isStateOnly,
        stateCode: resolved.stateCode,
      });
    }
  }

  const specificByState = new Map<string, string>();
  for (const stop of raw) {
    if (!stop.isStateOnly && stop.stateCode && !specificByState.has(stop.stateCode)) {
      specificByState.set(stop.stateCode, stop.hubId);
    }
  }

  const guards = getActiveFamilyContent().migration.preYearStateGuards || [];

  return raw.map((stop) => {
    if (stop.isStateOnly && stop.stateCode) {
      const specific = specificByState.get(stop.stateCode);
      if (specific) {
        const blocked = guards.some(
          (g) =>
            g.stateCode === stop.stateCode &&
            g.avoidHubId === specific &&
            stop.year !== null &&
            stop.year < g.beforeYear,
        );
        if (!blocked) {
          return { ...stop, hubId: specific, isStateOnly: false };
        }
      }
    }
    return stop;
  });
}

function summarizeCountyLabel(rawPlace: string): string {
  const parts = rawPlace.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return rawPlace;
  const countyPart = parts.find((part) => /county/i.test(part));
  if (countyPart) {
    const statePart = parts.length >= 2 ? parts[parts.length - 2] : '';
    if (statePart && !/county/i.test(statePart) && statePart.toLowerCase() !== 'usa') {
      return `${countyPart}, ${statePart}`;
    }
    return countyPart;
  }
  const filtered = parts.filter((part) => part.toLowerCase() !== 'usa' && part.toLowerCase() !== 'united states');
  return filtered.slice(-2).join(', ') || rawPlace;
}

export function describeMigrationEra(year: number, maxYear: number): string {
  if (year >= maxYear) return `All documented eras (through ${maxYear})`;
  const custom = getActiveFamilyContent().migration.eraDescriptions || [];
  for (const entry of custom) {
    if (year <= entry.maxYear) return entry.label;
  }
  const decade = Math.floor(year / 10) * 10;
  return `Documented settlements through the ${decade}s`;
}

export function buildMigrationData(
  data: FamilyTreeData,
  rootPersonId: string,
  scope: MigrationScope = 'ancestors',
): MigrationDataset {
  const cfg = getActiveFamilyContent().migration;
  const hubSpecs = cfg.hubs;
  const regions = cfg.regions;
  const eraBuckets = cfg.eraBuckets && cfg.eraBuckets.length > 0 ? cfg.eraBuckets : DEFAULT_ERA_BUCKETS;
  const dashedFrom = new Set(cfg.dashedFromHubs || []);
  const dashedTo = new Set(cfg.dashedToHubs || []);
  const routeCurves = cfg.routeCurves || {};
  const guards = cfg.preYearStateGuards || [];

  const effectiveRootId = data.people[rootPersonId]
    ? rootPersonId
    : data.meta.rootPersonId || Object.keys(data.people)[0] || '';
  const rootPerson = data.people[effectiveRootId];

  const directAncestors = collectDirectAncestors(data, effectiveRootId);
  const scopePeople: Person[] =
    scope === 'ancestors'
      ? [...directAncestors].map((id) => data.people[id]).filter((p): p is Person => Boolean(p))
      : Object.values(data.people);

  const gpIndex = buildGrandparentalLineIndex(data, effectiveRootId);
  const allLineSlots = gpIndex.lines.map((l) => l.slot);
  const paternalSlots = gpIndex.lines.filter((l) => l.side === 'paternal').map((l) => l.slot);
  const maternalSlots = gpIndex.lines.filter((l) => l.side === 'maternal').map((l) => l.slot);

  // Resolve effective grandparental slots for people excluded from single-line badges
  // (root's parents, grandparent-couple children like aunts/uncles, spouses, and root/descendants)
  // so filtering to paternal or maternal lines never leaks opposite-side hubs or routes.
  const effectiveSlotsCache = new Map<string, GrandparentSlot[]>();
  const resolveEffectiveSlots = (pid: string, depth = 0): GrandparentSlot[] => {
    const cached = effectiveSlotsCache.get(pid);
    if (cached) return cached;

    const direct = gpIndex.personLines.get(pid);
    if (direct && direct.length > 0) {
      const slots = direct.map((l) => l.slot);
      effectiveSlotsCache.set(pid, slots);
      return slots;
    }

    if (depth >= 2) return [];
    const person = data.people[pid];
    if (!person) return [];

    // Check parents first (handles root's father -> paternalSlots, mother -> maternalSlots,
    // aunts/uncles from grandparent couples -> their side's slots, and root/siblings -> allLineSlots)
    const fromParents = new Set<GrandparentSlot>();
    for (const famId of person.familyAsChildIds) {
      const fam = data.families[famId];
      if (!fam) continue;
      for (const parId of [fam.husbandId, fam.wifeId]) {
        if (!parId || parId === pid) continue;
        for (const s of resolveEffectiveSlots(parId, depth + 1)) fromParents.add(s);
      }
    }
    if (fromParents.size > 0) {
      const slots = allLineSlots.filter((s) => fromParents.has(s));
      effectiveSlotsCache.set(pid, slots);
      return slots;
    }

    // Otherwise check spouses (handles in-laws in "all" scope so maternal spouses stay maternal)
    const fromSpouses = new Set<GrandparentSlot>();
    for (const famId of person.familyAsSpouseIds) {
      const fam = data.families[famId];
      if (!fam) continue;
      const spId = fam.husbandId === pid ? fam.wifeId : fam.husbandId;
      if (!spId || spId === pid) continue;
      for (const s of resolveEffectiveSlots(spId, depth + 1)) fromSpouses.add(s);
    }
    if (fromSpouses.size > 0) {
      const slots = allLineSlots.filter((s) => fromSpouses.has(s));
      effectiveSlotsCache.set(pid, slots);
      return slots;
    }

    // Fallback for root if parents are missing
    if (pid === effectiveRootId) {
      effectiveSlotsCache.set(pid, allLineSlots);
      return allLineSlots;
    }

    void paternalSlots;
    void maternalSlots;
    effectiveSlotsCache.set(pid, []);
    return [];
  };

  const linePersonCounts: Record<GrandparentSlot, number> = {
    'paternal-grandfather': 0,
    'paternal-grandmother': 0,
    'maternal-grandfather': 0,
    'maternal-grandmother': 0,
  };

  for (const p of scopePeople) {
    const pLines = gpIndex.personLines.get(p.id) || [];
    for (const ln of pLines) {
      linePersonCounts[ln.slot] += 1;
    }
  }

  const stopsByPerson = new Map<string, PersonTimedStop[]>();
  for (const person of scopePeople) {
    stopsByPerson.set(person.id, extractPersonStops(person, data));
  }

  // Refine remaining state-only stops using parent/child specific county hubs in the same state
  for (const person of scopePeople) {
    const stops = stopsByPerson.get(person.id);
    if (!stops || !stops.some((s) => s.isStateOnly)) continue;
    const relativeSpecificByState = new Map<string, string>();
    const relativeIds: string[] = [];
    for (const famId of person.familyAsChildIds) {
      const fam = data.families[famId];
      if (!fam) continue;
      if (fam.husbandId) relativeIds.push(fam.husbandId);
      if (fam.wifeId) relativeIds.push(fam.wifeId);
    }
    for (const famId of person.familyAsSpouseIds) {
      const fam = data.families[famId];
      if (!fam) continue;
      for (const cid of fam.childIds) relativeIds.push(cid);
    }
    for (const rid of relativeIds) {
      const rStops = stopsByPerson.get(rid) || [];
      for (const rs of rStops) {
        if (!rs.isStateOnly && rs.stateCode && !relativeSpecificByState.has(rs.stateCode)) {
          relativeSpecificByState.set(rs.stateCode, rs.hubId);
        }
      }
    }
    stopsByPerson.set(
      person.id,
      stops.map((s) => {
        if (s.isStateOnly && s.stateCode) {
          const specific = relativeSpecificByState.get(s.stateCode);
          if (specific) {
            const blocked = guards.some(
              (g) =>
                g.stateCode === s.stateCode &&
                g.avoidHubId === specific &&
                s.year !== null &&
                s.year < g.beforeYear,
            );
            if (!blocked) {
              return { ...s, hubId: specific, isStateOnly: false };
            }
          }
        }
        return s;
      }),
    );
  }

  const hubAccum = new Map<
    string,
    {
      earliestYear: number;
      latestYear: number;
      peopleMap: Map<string, HubPersonRecord>;
      lineSlotSet: Set<GrandparentSlot>;
      countyMap: Map<string, number>;
    }
  >();

  let globalMinYear = Infinity;
  let globalMaxYear = -Infinity;
  let unlocatedPeopleCount = 0;

  for (const person of scopePeople) {
    const stops = stopsByPerson.get(person.id) || [];
    if (stops.length === 0) {
      unlocatedPeopleCount += 1;
      continue;
    }

    const lineSlots = resolveEffectiveSlots(person.id);
    const lifespan = formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased);
    const relationship = describeRelationship(data, effectiveRootId, person.id);
    const birthYear = extractYear(person.birth?.date) ?? null;
    const isDirect = directAncestors.has(person.id);

    for (const stop of stops) {
      if (!hubSpecs[stop.hubId]) continue;
      let acc = hubAccum.get(stop.hubId);
      if (!acc) {
        acc = {
          earliestYear: Infinity,
          latestYear: -Infinity,
          peopleMap: new Map(),
          lineSlotSet: new Set(),
          countyMap: new Map(),
        };
        hubAccum.set(stop.hubId, acc);
      }

      const effectiveYear = stop.year ?? birthYear;
      if (effectiveYear !== null) {
        if (effectiveYear < acc.earliestYear) acc.earliestYear = effectiveYear;
        if (effectiveYear > acc.latestYear) acc.latestYear = effectiveYear;
        if (effectiveYear < globalMinYear) globalMinYear = effectiveYear;
        if (effectiveYear > globalMaxYear) globalMaxYear = effectiveYear;
      }

      for (const slot of lineSlots) acc.lineSlotSet.add(slot);

      const countyLbl = summarizeCountyLabel(stop.rawPlace);
      acc.countyMap.set(countyLbl, (acc.countyMap.get(countyLbl) || 0) + 1);

      const existing = acc.peopleMap.get(person.id);
      if (!existing) {
        acc.peopleMap.set(person.id, {
          personId: person.id,
          fullName: person.fullName,
          lifespan,
          relationship,
          earliestYear: effectiveYear,
          birthYear,
          roles: [stop.role],
          rawPlaces: [stop.rawPlace],
          lineSlots,
          isDirectAncestor: isDirect,
        });
      } else {
        if (effectiveYear !== null && (existing.earliestYear === null || effectiveYear < existing.earliestYear)) {
          existing.earliestYear = effectiveYear;
        }
        if (!existing.roles.includes(stop.role)) existing.roles.push(stop.role);
        if (!existing.rawPlaces.includes(stop.rawPlace)) existing.rawPlaces.push(stop.rawPlace);
      }
    }
  }

  // Derive live migration routes (lifetime transitions + parent-to-child transitions)
  const routeAccum = new Map<
    string,
    {
      fromHubId: string;
      toHubId: string;
      lineKey: MigrationLineKey;
      lineSlotSet: Set<GrandparentSlot>;
      earliestYear: number;
      latestYear: number;
      dashed: boolean;
      movesByPerson: Map<string, RouteMoveRecord>;
    }
  >();

  const recordMove = (
    fromHubId: string,
    toHubId: string,
    year: number,
    person: Person,
    kind: 'lifetime' | 'generational',
    summary: string,
  ) => {
    if (fromHubId === toHubId) return;
    const fromSpec = hubSpecs[fromHubId];
    const toSpec = hubSpecs[toHubId];
    if (!fromSpec || !toSpec) return;
    if (
      fromSpec.stateCode &&
      fromSpec.stateCode === toSpec.stateCode &&
      (fromHubId.endsWith('_general') || toHubId.endsWith('_general'))
    ) {
      return;
    }

    const pSlots = resolveEffectiveSlots(person.id);
    const hasPat = pSlots.some((s) => s.startsWith('paternal-'));
    const hasMat = pSlots.some((s) => s.startsWith('maternal-'));
    const lineKey: MigrationLineKey =
      pSlots.length === 1
        ? pSlots[0]
        : hasPat && !hasMat
          ? 'paternal-grandfather'
          : hasMat && !hasPat
            ? 'maternal-grandfather'
            : 'combined';
    const dashed = dashedFrom.has(fromHubId) || dashedTo.has(toHubId);

    const routeId = `${fromHubId}->${toHubId}:${lineKey}`;
    let route = routeAccum.get(routeId);
    if (!route) {
      route = {
        fromHubId,
        toHubId,
        lineKey,
        lineSlotSet: new Set(pSlots),
        earliestYear: year,
        latestYear: year,
        dashed,
        movesByPerson: new Map(),
      };
      routeAccum.set(routeId, route);
    } else {
      for (const s of pSlots) route.lineSlotSet.add(s);
      if (year < route.earliestYear) route.earliestYear = year;
      if (year > route.latestYear) route.latestYear = year;
    }

    const existing = route.movesByPerson.get(person.id);
    if (!existing || year < existing.year) {
      route.movesByPerson.set(person.id, {
        personId: person.id,
        fullName: person.fullName,
        lifespan: formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased),
        relationship: describeRelationship(data, effectiveRootId, person.id),
        year,
        kind,
        summary,
      });
    }
  };

  const personLifetimePairs = new Map<string, Set<string>>();

  for (const person of scopePeople) {
    const stops = stopsByPerson.get(person.id) || [];
    if (stops.length < 2) continue;

    const orderedStops = stops.filter((s) => s.role !== 'lived' || s.year !== null);
    const seq: PersonTimedStop[] = [];
    for (const s of orderedStops) {
      if (seq.length === 0 || seq[seq.length - 1].hubId !== s.hubId) {
        seq.push(s);
      }
    }

    const birthYear = extractYear(person.birth?.date) ?? null;
    const deathYear = extractYear(person.death?.date) ?? null;

    for (let i = 0; i < seq.length - 1; i++) {
      const a = seq[i];
      const b = seq[i + 1];
      const moveYear =
        b.year ??
        (b.role === 'died' ? deathYear ?? (birthYear !== null ? birthYear + 55 : null) : null) ??
        (a.year !== null ? a.year + 25 : null);
      if (moveYear === null) continue;

      const fromShort = hubSpecs[a.hubId]?.shortLabel || a.hubId;
      const toShort = hubSpecs[b.hubId]?.shortLabel || b.hubId;
      const actionVerb = b.role === 'died' ? 'died in' : 'moved to';
      recordMove(
        a.hubId,
        b.hubId,
        moveYear,
        person,
        'lifetime',
        `${person.fullName} ${actionVerb} ${toShort} from ${fromShort}`,
      );
      let pairSet = personLifetimePairs.get(person.id);
      if (!pairSet) {
        pairSet = new Set();
        personLifetimePairs.set(person.id, pairSet);
      }
      pairSet.add(`${a.hubId}->${b.hubId}`);
    }
  }

  for (const child of scopePeople) {
    const childStops = stopsByPerson.get(child.id) || [];
    const childBirthStop = childStops.find((s) => s.role === 'born') || childStops[0];
    if (!childBirthStop) continue;
    const childYear = childBirthStop.year ?? extractYear(child.birth?.date) ?? null;
    if (childYear === null) continue;

    for (const famId of child.familyAsChildIds) {
      const fam = data.families[famId];
      if (!fam) continue;
      const famParents = [fam.husbandId, fam.wifeId].filter((pid): pid is string => Boolean(pid));

      const parentAlreadyAtHub = (pid: string): boolean => {
        const pStops = (stopsByPerson.get(pid) || []).filter((s) => s.role !== 'died');
        if (pStops.length === 0) return false;
        return pStops.some(
          (s) => s.hubId === childBirthStop.hubId && (s.year === null || s.year <= childYear),
        );
      };
      const anyParentAlreadyAtHub = famParents.some(parentAlreadyAtHub);

      for (const parentId of famParents) {
        const parent = data.people[parentId];
        if (!parent) continue;
        const parentStops = stopsByPerson.get(parentId) || [];
        if (parentStops.length === 0) continue;

        if (parentAlreadyAtHub(parentId)) continue;

        const parentLines = gpIndex.personLines.get(parentId) || [];
        if (parentLines.length === 0 && anyParentAlreadyAtHub) continue;

        const nonDeathParentStops = parentStops.filter((s) => s.role !== 'died');
        if (nonDeathParentStops.length === 0) continue;
        const priorStop =
          [...nonDeathParentStops]
            .reverse()
            .find((s) => s.year !== null && s.year < childYear) ||
          nonDeathParentStops.find((s) => s.role === 'born') ||
          nonDeathParentStops[0];
        if (!priorStop || priorStop.hubId === childBirthStop.hubId) continue;

        const alreadyTracked = personLifetimePairs
          .get(parentId)
          ?.has(`${priorStop.hubId}->${childBirthStop.hubId}`);
        if (alreadyTracked) continue;

        const fromShort = hubSpecs[priorStop.hubId]?.shortLabel || priorStop.hubId;
        const toShort = hubSpecs[childBirthStop.hubId]?.shortLabel || childBirthStop.hubId;
        recordMove(
          priorStop.hubId,
          childBirthStop.hubId,
          childYear,
          parent,
          'generational',
          `Family moved from ${fromShort} to ${toShort} by birth of ${child.fullName}`,
        );
      }
    }
  }

  const pairGroups = new Map<string, string[]>();
  for (const r of routeAccum.values()) {
    const pairKey = [r.fromHubId, r.toHubId].sort().join('--');
    const list = pairGroups.get(pairKey) || [];
    list.push(`${r.fromHubId}->${r.toHubId}:${r.lineKey}`);
    pairGroups.set(pairKey, list);
  }

  const routes: MigrationRoute[] = [...routeAccum.values()]
    .map((r) => {
      const routeId = `${r.fromHubId}->${r.toHubId}:${r.lineKey}`;
      const pairKey = [r.fromHubId, r.toHubId].sort().join('--');
      const siblings = pairGroups.get(pairKey) || [routeId];
      const idx = siblings.indexOf(routeId);
      const centered = idx - (siblings.length - 1) / 2;
      const baseCurve = routeCurves[`${r.fromHubId}->${r.toHubId}`] ?? -18;
      const curve = siblings.length === 1 ? baseCurve : baseCurve + centered * 18;
      const moves = [...r.movesByPerson.values()].sort((a, b) => a.year - b.year);
      return {
        id: routeId,
        fromHubId: r.fromHubId,
        toHubId: r.toHubId,
        lineKey: r.lineKey,
        lineSlots: [...r.lineSlotSet],
        earliestYear: r.earliestYear,
        latestYear: r.latestYear,
        dashed: r.dashed,
        curve,
        moves,
      };
    })
    .sort((a, b) => a.earliestYear - b.earliestYear);

  const safeMinYear = Number.isFinite(globalMinYear) ? globalMinYear : 1620;
  const safeMaxYear = Number.isFinite(globalMaxYear) ? globalMaxYear : new Date().getFullYear();

  const hubs: MigrationHubNode[] = [...hubAccum.entries()]
    .map(([hubId, acc]) => {
      const spec = hubSpecs[hubId];
      const people = [...acc.peopleMap.values()].sort(
        (a, b) => (a.earliestYear ?? 9999) - (b.earliestYear ?? 9999) || a.fullName.localeCompare(b.fullName),
      );
      const countyCounts = [...acc.countyMap.entries()]
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 8);
      return {
        spec,
        earliestYear: Number.isFinite(acc.earliestYear) ? acc.earliestYear : safeMinYear,
        latestYear: Number.isFinite(acc.latestYear) ? acc.latestYear : safeMaxYear,
        people,
        lineSlots: [...acc.lineSlotSet],
        countyCounts,
        isMajorHub: people.length >= 8 || Boolean(spec.major),
      };
    })
    .sort((a, b) => a.earliestYear - b.earliestYear);

  const hubById: Record<string, MigrationHubNode> = Object.fromEntries(
    hubs.map((h) => [h.spec.id, h]),
  );

  let datedLocatedBirthCount = 0;
  const eraBirthplaces: EraBirthplaceRow[] = eraBuckets
    .map((bucket) => {
      const counts: Record<string, number> = {};
      for (const r of regions) counts[r.id] = 0;
      let total = 0;
      for (const person of scopePeople) {
        const by = extractYear(person.birth?.date);
        if (!by || by < bucket.minYear || by > bucket.maxYear) continue;
        const region = classifyPlaceRegion(person.birth?.place);
        if (!region) continue;
        counts[region] = (counts[region] || 0) + 1;
        total += 1;
        datedLocatedBirthCount += 1;
      }
      const segments = regions
        .filter((r) => (counts[r.id] || 0) > 0)
        .map((r) => ({ region: r.id, label: r.shortLabel, count: counts[r.id] }));
      return {
        era: bucket.era,
        minYear: bucket.minYear,
        maxYear: bucket.maxYear,
        total,
        segments,
      };
    })
    .filter((row) => row.total > 0);

  return {
    rootPersonId: effectiveRootId,
    rootPersonName: rootPerson?.fullName || 'Root person',
    scope,
    minYear: safeMinYear,
    maxYear: safeMaxYear,
    lines: gpIndex.lines,
    linePersonCounts,
    regions,
    riverOverlay: cfg.riverOverlay || [],
    hubs,
    hubById,
    routes,
    eraBirthplaces,
    datedLocatedBirthCount,
    totalScopePeople: scopePeople.length,
    unlocatedPeopleCount,
  };
}

export interface MapLabelInput {
  id: string;
  x: number;
  y: number;
  r: number;
  label: string;
  preferredOffset: [number, number, 'start' | 'middle' | 'end'];
  priority: number;
}

export interface ResolvedMapLabel {
  id: string;
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
  box: { left: number; top: number; right: number; bottom: number };
  leader?: { x1: number; y1: number; x2: number; y2: number };
}

/**
 * Resolve SVG hub label coordinates so labels never overlap each other or hub dots
 * in dense geographic clusters (such as New England and NY/PA), adding a subtle leader
 * line whenever a label shifts well away from its dot.
 */
export function resolveMapLabelPositions(
  inputs: MapLabelInput[],
  options?: { width?: number; height?: number; fontSize?: number; pad?: number },
): Record<string, ResolvedMapLabel> {
  const width = options?.width ?? 700;
  const height = options?.height ?? 410;
  const fontSize = options?.fontSize ?? 9.5;
  const pad = options?.pad ?? 6;
  const charWidth = fontSize * 0.58;
  const boxHeight = fontSize * 1.24;

  const makeBox = (lx: number, ly: number, anchor: 'start' | 'middle' | 'end', label: string) => {
    const w = Math.max(20, label.length * charWidth + 4);
    const left = anchor === 'start' ? lx - 2 : anchor === 'end' ? lx - w + 2 : lx - w / 2;
    const top = ly - fontSize * 0.92;
    return { left, top, right: left + w, bottom: top + boxHeight };
  };

  const overlapsBox = (
    a: { left: number; top: number; right: number; bottom: number },
    b: { left: number; top: number; right: number; bottom: number },
    margin = 2.5,
  ) =>
    !(
      a.right + margin <= b.left ||
      a.left - margin >= b.right ||
      a.bottom + margin <= b.top ||
      a.top - margin >= b.bottom
    );

  const boxOverlapArea = (
    a: { left: number; top: number; right: number; bottom: number },
    b: { left: number; top: number; right: number; bottom: number },
    margin = 2,
  ) => {
    const ox = Math.max(0, Math.min(a.right + margin, b.right + margin) - Math.max(a.left - margin, b.left - margin));
    const oy = Math.max(0, Math.min(a.bottom + margin, b.bottom + margin) - Math.max(a.top - margin, b.top - margin));
    return ox * oy;
  };

  const ordered = [...inputs].sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  const placedBoxes: Array<{ id: string; box: { left: number; top: number; right: number; bottom: number } }> = [];
  const results: Record<string, ResolvedMapLabel> = {};

  for (const item of ordered) {
    const [prefOx, prefOy, prefAnchor] = item.preferredOffset;
    const candidates: Array<[number, number, 'start' | 'middle' | 'end']> = [
      [prefOx, prefOy, prefAnchor],
    ];

    const radii = [11, 18, 28, 40, 54, 70];
    const dirs: Array<[number, number, 'start' | 'middle' | 'end']> = [
      [0, -1, 'middle'],
      [1, -0.45, 'start'],
      [-1, -0.45, 'end'],
      [1, 0.35, 'start'],
      [-1, 0.35, 'end'],
      [0, 1.15, 'middle'],
      [0.85, -1.0, 'start'],
      [-0.85, -1.0, 'end'],
      [0.85, 1.0, 'start'],
      [-0.85, 1.0, 'end'],
      [1.3, 0, 'start'],
      [-1.3, 0, 'end'],
    ];
    for (const rad of radii) {
      for (const [dx, dy, anc] of dirs) {
        candidates.push([Math.round(dx * rad), Math.round(dy * rad), anc]);
      }
    }

    let best: {
      lx: number;
      ly: number;
      anchor: 'start' | 'middle' | 'end';
      box: { left: number; top: number; right: number; bottom: number };
      score: number;
    } | null = null;

    for (let idx = 0; idx < candidates.length; idx++) {
      const [ox, oy, anchor] = candidates[idx];
      const lx = item.x + ox;
      const ly = item.y + oy;
      const box = makeBox(lx, ly, anchor, item.label);

      let penalty = idx === 0 ? 0 : Math.hypot(ox - prefOx, oy - prefOy) * 0.45 + Math.hypot(ox, oy) * 0.6;

      // Keep inside viewport bounds
      if (box.left < pad) penalty += (pad - box.left) * 80 + 500;
      if (box.right > width - pad) penalty += (box.right - (width - pad)) * 80 + 500;
      if (box.top < pad) penalty += (pad - box.top) * 80 + 500;
      if (box.bottom > height - pad) penalty += (box.bottom - (height - pad)) * 80 + 500;

      // Penalize overlap with already-placed labels heavily
      let collides = false;
      for (const pb of placedBoxes) {
        if (overlapsBox(box, pb.box, 2.5)) {
          collides = true;
          penalty += 5000 + boxOverlapArea(box, pb.box, 2.5) * 40;
        }
      }

      // Penalize covering any hub dot
      for (const dot of ordered) {
        const dotBox = {
          left: dot.x - dot.r - 1.5,
          top: dot.y - dot.r - 1.5,
          right: dot.x + dot.r + 1.5,
          bottom: dot.y + dot.r + 1.5,
        };
        if (overlapsBox(box, dotBox, 1)) {
          penalty += (dot.id === item.id ? 2000 : 1200) + boxOverlapArea(box, dotBox, 1) * 20;
        }
      }

      if (!best || penalty < best.score) {
        best = { lx, ly, anchor, box, score: penalty };
        if (idx === 0 && !collides && penalty < 10) {
          break;
        }
      }
    }

    const chosen = best!;
    placedBoxes.push({ id: item.id, box: chosen.box });

    // Add subtle leader line when the label moved noticeably far from its hub dot
    const nearestX = Math.max(chosen.box.left, Math.min(item.x, chosen.box.right));
    const nearestY = Math.max(chosen.box.top, Math.min(item.y, chosen.box.bottom));
    const dist = Math.hypot(nearestX - item.x, nearestY - item.y);
    let leader: ResolvedMapLabel['leader'];
    if (dist > item.r + 10) {
      const ux = (nearestX - item.x) / dist;
      const uy = (nearestY - item.y) / dist;
      leader = {
        x1: item.x + ux * (item.r + 2),
        y1: item.y + uy * (item.r + 2),
        x2: nearestX - ux * 2,
        y2: nearestY - uy * 2,
      };
    }

    results[item.id] = {
      id: item.id,
      x: chosen.lx,
      y: chosen.ly,
      anchor: chosen.anchor,
      box: chosen.box,
      leader,
    };
  }

  return results;
}
