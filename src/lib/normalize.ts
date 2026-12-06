import type { EventDetail, FamilyTreeData } from '../types/familyTree.ts';

const US_STATES: Record<string, string> = {
  al: 'Alabama',
  alabama: 'Alabama',
  ak: 'Alaska',
  alaska: 'Alaska',
  az: 'Arizona',
  arizona: 'Arizona',
  ar: 'Arkansas',
  arkansas: 'Arkansas',
  ca: 'California',
  california: 'California',
  co: 'Colorado',
  colorado: 'Colorado',
  ct: 'Connecticut',
  connecticut: 'Connecticut',
  de: 'Delaware',
  delaware: 'Delaware',
  fl: 'Florida',
  florida: 'Florida',
  ga: 'Georgia',
  georgia: 'Georgia',
  hi: 'Hawaii',
  hawaii: 'Hawaii',
  id: 'Idaho',
  idaho: 'Idaho',
  il: 'Illinois',
  illinois: 'Illinois',
  in: 'Indiana',
  indiana: 'Indiana',
  ia: 'Iowa',
  iowa: 'Iowa',
  ks: 'Kansas',
  kansas: 'Kansas',
  ky: 'Kentucky',
  kentucky: 'Kentucky',
  la: 'Louisiana',
  louisiana: 'Louisiana',
  me: 'Maine',
  maine: 'Maine',
  md: 'Maryland',
  maryland: 'Maryland',
  ma: 'Massachusetts',
  massachusetts: 'Massachusetts',
  mi: 'Michigan',
  michigan: 'Michigan',
  mn: 'Minnesota',
  minnesota: 'Minnesota',
  ms: 'Mississippi',
  mississippi: 'Mississippi',
  mo: 'Missouri',
  missouri: 'Missouri',
  mt: 'Montana',
  montana: 'Montana',
  ne: 'Nebraska',
  nebraska: 'Nebraska',
  nv: 'Nevada',
  nevada: 'Nevada',
  nh: 'New Hampshire',
  'new hampshire': 'New Hampshire',
  nj: 'New Jersey',
  'new jersey': 'New Jersey',
  nm: 'New Mexico',
  'new mexico': 'New Mexico',
  ny: 'New York',
  'new york': 'New York',
  nc: 'North Carolina',
  'north carolina': 'North Carolina',
  nd: 'North Dakota',
  'north dakota': 'North Dakota',
  oh: 'Ohio',
  ohio: 'Ohio',
  ok: 'Oklahoma',
  oklahoma: 'Oklahoma',
  or: 'Oregon',
  oregon: 'Oregon',
  pa: 'Pennsylvania',
  pennsylvania: 'Pennsylvania',
  ri: 'Rhode Island',
  'rhode island': 'Rhode Island',
  sc: 'South Carolina',
  'south carolina': 'South Carolina',
  sd: 'South Dakota',
  'south dakota': 'South Dakota',
  tn: 'Tennessee',
  tennessee: 'Tennessee',
  yn: 'Tennessee', // Known typo in dataset ("Decatur Co., YN")
  tx: 'Texas',
  texas: 'Texas',
  ut: 'Utah',
  utah: 'Utah',
  vt: 'Vermont',
  vermont: 'Vermont',
  va: 'Virginia',
  virginia: 'Virginia',
  virgina: 'Virginia', // Known typo in dataset ("Halifax County, Virgina")
  wa: 'Washington',
  washington: 'Washington',
  wv: 'West Virginia',
  'west virginia': 'West Virginia',
  wi: 'Wisconsin',
  wisconsin: 'Wisconsin',
  wy: 'Wyoming',
  wyoming: 'Wyoming',
  dc: 'District of Columbia',
  'district of columbia': 'District of Columbia',
};

const KNOWN_COUNTIES = new Set([
  'anne arundel',
  'anson',
  'bedford',
  'benton',
  'caroline',
  'carroll',
  'champaign',
  'chester',
  'decatur',
  'duplin',
  'fairfax',
  'gibson',
  'guilford',
  'halifax',
  'henderson',
  'lawrence',
  'madison',
  'mcnairy',
  'onslow',
  'perry',
  'pittsylvania',
  "prince george's",
  'randolph',
  'roane',
  'rockingham',
  'sumter',
  'wayne',
  'wilson',
]);

const BARE_TN_COUNTIES: Record<string, string> = {
  chester: 'Chester County, Tennessee, USA',
  decatur: 'Decatur County, Tennessee, USA',
  gibson: 'Gibson County, Tennessee, USA',
  henderson: 'Henderson County, Tennessee, USA',
  roane: 'Roane County, Tennessee, USA',
};

const EXACT_PLACE_OVERRIDES: Record<string, string> = {
  'jonesboro, ak': 'Jonesboro, Arkansas, USA',
  'buried chester co., tn': 'Chester County, Tennessee, USA',
  'burial in brashear cemetery, sugar grove valley, roane co., tn':
    'Brashear Cemetery, Sugar Grove Valley, Roane County, Tennessee, USA',
  'settled in sugar grove valley': 'Sugar Grove Valley, Roane County, Tennessee, USA',
  'chester county memorial gardens':
    'Chester County Memorial Gardens, Chester County, Tennessee, USA',
  "duke's chapel cemetery henderson tn":
    "Duke's Chapel Cemetery, Henderson County, Tennessee, USA",
  'perry county (now decatur co.)': 'Perry County (now Decatur County), Tennessee, USA',
  'sp, decatur, tennessee': 'Decatur County, Tennessee, USA',
  'sh, chester, tennessee': 'Chester County, Tennessee, USA',
  'rural, mcnairy, tennessee': 'McNairy County, Tennessee, USA',
  'mississippi or south carolina': 'Mississippi or South Carolina, USA',
  'united states': 'USA',
};

const MONTH_ALIASES: Record<string, string> = {
  jan: 'JAN',
  january: 'JAN',
  feb: 'FEB',
  february: 'FEB',
  mar: 'MAR',
  march: 'MAR',
  apr: 'APR',
  april: 'APR',
  may: 'MAY',
  jun: 'JUN',
  june: 'JUN',
  jul: 'JUL',
  july: 'JUL',
  aug: 'AUG',
  august: 'AUG',
  sep: 'SEP',
  sept: 'SEP',
  september: 'SEP',
  oct: 'OCT',
  october: 'OCT',
  nov: 'NOV',
  november: 'NOV',
  dec: 'DEC',
  december: 'DEC',
};

const MONTH_NUM: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

const QUALIFIER_ALIASES: Record<string, string> = {
  abt: 'ABT',
  'abt.': 'ABT',
  about: 'ABT',
  ca: 'ABT',
  'ca.': 'ABT',
  circa: 'ABT',
  bef: 'BEF',
  'bef.': 'BEF',
  before: 'BEF',
  aft: 'AFT',
  'aft.': 'AFT',
  after: 'AFT',
  est: 'EST',
  'est.': 'EST',
  cal: 'CAL',
  'cal.': 'CAL',
};

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(month: number, year: number): number {
  const table = [0, 31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return table[month] ?? 31;
}

function formatSimpleDateParts(day?: number, month?: string, year?: number): string {
  const parts: string[] = [];
  if (day !== undefined) parts.push(String(day));
  if (month) parts.push(month);
  if (year !== undefined) parts.push(String(year));
  return parts.join(' ');
}

function parseSingleDateChunk(chunk: string): { normalized: string; valid: boolean; error?: string } | null {
  const s = chunk.trim().replace(/\s+/g, ' ');
  if (!s) return null;

  // ISO YYYY-MM-DD
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    const year = Number(iso[1]);
    const monNum = Number(iso[2]);
    const day = Number(iso[3]);
    const monEntry = Object.entries(MONTH_NUM).find(([, n]) => n === monNum);
    if (!monEntry) return { normalized: s, valid: false, error: `Invalid month ${monNum}` };
    const valid = day >= 1 && day <= daysInMonth(monNum, year);
    return {
      normalized: formatSimpleDateParts(day, monEntry[0], year),
      valid,
      ...(valid ? {} : { error: `Invalid calendar day ${day} in ${monEntry[0]} ${year}` }),
    };
  }

  // US numeric MM/DD/YYYY
  const usNum = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (usNum) {
    const monNum = Number(usNum[1]);
    const day = Number(usNum[2]);
    const year = Number(usNum[3]);
    const monEntry = Object.entries(MONTH_NUM).find(([, n]) => n === monNum);
    if (!monEntry) return { normalized: s, valid: false, error: `Invalid month ${monNum}` };
    const valid = day >= 1 && day <= daysInMonth(monNum, year);
    return {
      normalized: formatSimpleDateParts(day, monEntry[0], year),
      valid,
      ...(valid ? {} : { error: `Invalid calendar day ${day} in ${monEntry[0]} ${year}` }),
    };
  }

  // "Month DD, YYYY" or "Month YYYY"
  const mdy = s.match(/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (mdy) {
    const mon = MONTH_ALIASES[mdy[1].toLowerCase()];
    if (mon) {
      const day = Number(mdy[2]);
      const year = Number(mdy[3]);
      const valid = day >= 1 && day <= daysInMonth(MONTH_NUM[mon], year);
      return {
        normalized: formatSimpleDateParts(day, mon, year),
        valid,
        ...(valid ? {} : { error: `Invalid calendar day ${day} in ${mon} ${year}` }),
      };
    }
  }

  // "DD Month YYYY"
  const dmy = s.match(/^(\d{1,2})\s+([A-Za-z]+)\.?,?\s+(\d{4})$/);
  if (dmy) {
    const mon = MONTH_ALIASES[dmy[2].toLowerCase()];
    if (mon) {
      const day = Number(dmy[1]);
      const year = Number(dmy[3]);
      const valid = day >= 1 && day <= daysInMonth(MONTH_NUM[mon], year);
      return {
        normalized: formatSimpleDateParts(day, mon, year),
        valid,
        ...(valid ? {} : { error: `Invalid calendar day ${day} in ${mon} ${year}` }),
      };
    }
  }

  // "Month YYYY"
  const my = s.match(/^([A-Za-z]+)\.?,?\s+(\d{4})$/);
  if (my) {
    const mon = MONTH_ALIASES[my[1].toLowerCase()];
    if (mon) {
      return { normalized: `${mon} ${Number(my[2])}`, valid: true };
    }
  }

  // Bare 4-digit year
  const yOnly = s.match(/^(\d{4})$/);
  if (yOnly) {
    const year = Number(yOnly[1]);
    return {
      normalized: String(year),
      valid: year >= 1000 && year <= 2100,
      ...(year < 1000 || year > 2100 ? { error: `Suspicious year ${year}` } : {}),
    };
  }

  return null;
}

export interface NormalizedDateResult {
  value: string;
  valid: boolean;
  error?: string;
}

/**
 * Normalize a genealogy date string into standard GEDCOM 5.5.1 format (e.g. "6 JAN 2022",
 * "ABT 1850", "BET 1782 AND 1785") and validate calendar day/month/leap-year validity.
 */
export function normalizeDate(raw?: string): NormalizedDateResult {
  if (!raw || !raw.trim()) return { value: '', valid: true };
  const trimmed = raw.trim().replace(/\s+/g, ' ');

  // Decade like "1770s" / "1770S" -> "BET 1770 AND 1779"
  const decade = trimmed.match(/^(\d{3}0)s$/i);
  if (decade) {
    const start = Number(decade[1]);
    return { value: `BET ${start} AND ${start + 9}`, valid: true };
  }

  // Range with hyphen or en-dash: "1782–1785" or "1782 - 1785"
  const dashRange = trimmed.match(/^(.+?)\s*[–—-]\s*(.+)$/);
  if (dashRange && !/^\d{4}-\d{1,2}-\d{1,2}$/.test(trimmed)) {
    const a = parseSingleDateChunk(dashRange[1]);
    const b = parseSingleDateChunk(dashRange[2]);
    if (a && b) {
      return {
        value: `BET ${a.normalized} AND ${b.normalized}`,
        valid: a.valid && b.valid,
        ...(a.error || b.error ? { error: a.error || b.error } : {}),
      };
    }
  }

  // GEDCOM "BET <date1> AND <date2>"
  const betMatch = trimmed.match(/^BET\.?\s+(.+?)\s+AND\s+(.+)$/i);
  if (betMatch) {
    const a = parseSingleDateChunk(betMatch[1]);
    const b = parseSingleDateChunk(betMatch[2]);
    if (a && b) {
      return {
        value: `BET ${a.normalized} AND ${b.normalized}`,
        valid: a.valid && b.valid,
        ...(a.error || b.error ? { error: a.error || b.error } : {}),
      };
    }
  }

  // Optional leading qualifier (ABT, BEF, AFT, EST, CAL)
  const firstTokenMatch = trimmed.match(/^([A-Za-z]+\.?)\s+(.+)$/);
  if (firstTokenMatch) {
    const qual = QUALIFIER_ALIASES[firstTokenMatch[1].toLowerCase()];
    if (qual) {
      const rest = parseSingleDateChunk(firstTokenMatch[2]);
      if (rest) {
        return {
          value: `${qual} ${rest.normalized}`,
          valid: rest.valid,
          ...(rest.error ? { error: rest.error } : {}),
        };
      }
    }
  }

  const simple = parseSingleDateChunk(trimmed);
  if (simple) {
    return {
      value: simple.normalized,
      valid: simple.valid,
      ...(simple.error ? { error: simple.error } : {}),
    };
  }

  return { value: trimmed, valid: false, error: `Unrecognized date format: "${trimmed}"` };
}

function normalizeCountySegment(seg: string, stateName?: string): string {
  let s = seg.trim().replace(/\s+/g, ' ');
  // Fix common county spelling variants (idempotent)
  s = s.replace(/\bMc\s+Nairy\b/gi, 'McNairy');
  s = s.replace(/\bMcnairy\b/g, 'McNairy');
  if (stateName === 'Maryland') {
    s = s.replace(/\bPrince George(?:'s|s)?\b/gi, "Prince George's");
  } else if (stateName === 'Virginia') {
    s = s.replace(/\bPrince George(?:'s|s)\b/gi, 'Prince George');
  }
  // Expand "Co." / "Co" to "County"
  s = s.replace(/\bCo\.?$/i, 'County');
  s = s.replace(/\bCo\.\s+/gi, 'County ');
  return s;
}

/**
 * Normalize a place string to consistent US genealogical hierarchy:
 * "[Locality / Cemetery / Civil District,] [X County,] [Full State,] USA"
 */
export function normalizePlace(raw?: string): string {
  if (!raw || !raw.trim()) return '';
  let cleaned = raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/,\s*$/, '') // strip trailing comma
    .replace(/\s*,\s*/g, ', ');

  const lowerExact = cleaned.toLowerCase();
  if (EXACT_PLACE_OVERRIDES[lowerExact]) {
    return EXACT_PLACE_OVERRIDES[lowerExact];
  }
  if (BARE_TN_COUNTIES[lowerExact]) {
    return BARE_TN_COUNTIES[lowerExact];
  }

  // Leave military units untouched
  if (/cavalry|regiment|infantry|company\s+[a-z0-9]/i.test(cleaned)) {
    return cleaned;
  }

  // Handle missing comma between "Co." and state like "Decatur Co. Tennessee" or "Cabo Cemetery, Chester Co. TN"
  cleaned = cleaned.replace(
    /\b(Co\.?|County)\s+(TN|YN|NC|VA|OH|MI|IL|GA|MD|SC|KY|AL|MS|LA|AR|AZ|Tennessee|North Carolina|Virginia|Virgina|Maryland|Georgia|Illinois|Michigan|Ohio|Arizona|Arkansas)\b/gi,
    '$1, $2',
  );

  const parts = cleaned
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) return '';

  // Strip trailing country token so we can re-append canonical "USA"
  let isUSA = false;
  const lastLower = parts[parts.length - 1].toLowerCase();
  if (
    lastLower === 'usa' ||
    lastLower === 'u.s.a.' ||
    lastLower === 'united states' ||
    lastLower === 'united states of america'
  ) {
    isUSA = true;
    parts.pop();
  }

  // Normalize state if final remaining part is a US state
  if (parts.length >= 1) {
    const stateCandidate = parts[parts.length - 1].toLowerCase();
    if (US_STATES[stateCandidate]) {
      parts[parts.length - 1] = US_STATES[stateCandidate];
      isUSA = true;
    }
  }

  const stateName = isUSA && parts.length >= 1 ? parts[parts.length - 1] : undefined;

  // Normalize county segment (the part directly before the US state)
  if (isUSA && parts.length >= 2) {
    const countyIdx = parts.length - 2;
    let countySeg = normalizeCountySegment(parts[countyIdx], stateName);
    const bareCountyLower = countySeg.replace(/\s+County$/i, '').toLowerCase();

    // Only append "County" if it's a known county (not a city like "Ann Arbor" or "Columbus")
    if (KNOWN_COUNTIES.has(bareCountyLower) && !/\bCounty$/i.test(countySeg)) {
      // Disambiguate "Henderson, Chester, Tennessee" (Henderson is a city in Chester County):
      // Here countyIdx is "Chester" (index 1), so Chester gets "County", while "Henderson" at index 0 stays city!
      // And "Henderson, Tennessee" has countyIdx = "Henderson" (index 0), which is Henderson County, TN.
      countySeg = `${countySeg} County`;
    }
    parts[countyIdx] = countySeg;
  }

  // Normalize leading Census District ("District 1" -> "Civil District 1")
  if (parts.length >= 3 && /^District\s+\d+$/i.test(parts[0])) {
    parts[0] = parts[0].replace(/^District/i, 'Civil District');
  }

  // Also normalize any earlier segments with "Mc Nairy" or state-specific "Prince George('s)"
  for (let i = 0; i < parts.length; i++) {
    if (i !== parts.length - 1) {
      parts[i] = parts[i]
        .replace(/\bMc\s+Nairy\b/gi, 'McNairy')
        .replace(/\bMcnairy\b/g, 'McNairy');
      if (stateName === 'Maryland') {
        parts[i] = parts[i].replace(/\bPrince George(?:'s|s)?\b/gi, "Prince George's");
      } else if (stateName === 'Virginia') {
        parts[i] = parts[i].replace(/\bPrince George(?:'s|s)\b/gi, 'Prince George');
      }
    }
  }

  if (isUSA) {
    parts.push('USA');
  }

  return parts.join(', ');
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  category: 'date-format' | 'chronology';
  personId?: string;
  familyId?: string;
  subject: string;
  message: string;
}

function yearOf(dateStr?: string): number | undefined {
  if (!dateStr) return undefined;
  const m = dateStr.match(/\b(1\d{3}|20\d{2})\b/);
  return m ? Number(m[1]) : undefined;
}

/**
 * Validate every date format and chronological relationship across the family tree.
 */
export function validateTreeDates(data: FamilyTreeData): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  const checkDateField = (
    dateStr: string | undefined,
    subject: string,
    field: string,
    personId?: string,
    familyId?: string,
  ) => {
    if (!dateStr) return;
    const res = normalizeDate(dateStr);
    if (!res.valid) {
      issues.push({
        severity: 'error',
        category: 'date-format',
        personId,
        familyId,
        subject,
        message: `${field}: ${res.error || `Invalid date "${dateStr}"`}`,
      });
    }
  };

  for (const p of Object.values(data.people)) {
    checkDateField(p.birth?.date, p.fullName, 'Birth', p.id);
    checkDateField(p.death?.date, p.fullName, 'Death', p.id);
    checkDateField(p.burial?.date, p.fullName, 'Burial', p.id);
    p.residences.forEach((r) => checkDateField(r.date, p.fullName, 'Residence', p.id));
    p.events.forEach((e) => checkDateField(e.date, p.fullName, e.type || 'Event', p.id));

    const by = yearOf(p.birth?.date);
    const dy = yearOf(p.death?.date);
    const bury = yearOf(p.burial?.date);

    if (by && dy && dy < by) {
      issues.push({
        severity: 'error',
        category: 'chronology',
        personId: p.id,
        subject: p.fullName,
        message: `Death (${p.death?.date}) is before birth (${p.birth?.date})`,
      });
    }
    if (by && dy && dy - by > 110) {
      issues.push({
        severity: 'warning',
        category: 'chronology',
        personId: p.id,
        subject: p.fullName,
        message: `Recorded lifespan exceeds 110 years (${p.birth?.date} to ${p.death?.date})`,
      });
    }
    if (dy && bury && bury < dy) {
      issues.push({
        severity: 'error',
        category: 'chronology',
        personId: p.id,
        subject: p.fullName,
        message: `Burial (${p.burial?.date}) is before death (${p.death?.date})`,
      });
    }
    for (const r of p.residences) {
      if (!r.date) continue;
      // Check end year for BET ... AND ... ranges too
      const rangeEnd = r.date.match(/\bAND\s+(?:(?:\d{1,2}\s+)?(?:[A-Z]{3}\s+)?)?(\d{4})\b/);
      const ry = yearOf(r.date);
      const ryEnd = rangeEnd ? Number(rangeEnd[1]) : ry;
      if (by && ry && ry < by - 2) {
        issues.push({
          severity: 'warning',
          category: 'chronology',
          personId: p.id,
          subject: p.fullName,
          message: `Residence (${r.date}) is before birth (${p.birth?.date})`,
        });
      }
      if (dy && ryEnd && ryEnd > dy + 2) {
        issues.push({
          severity: 'warning',
          category: 'chronology',
          personId: p.id,
          subject: p.fullName,
          message: `Residence (${r.date}) extends past death (${p.death?.date})`,
        });
      }
    }
  }

  for (const f of Object.values(data.families)) {
    const h = f.husbandId ? data.people[f.husbandId] : undefined;
    const w = f.wifeId ? data.people[f.wifeId] : undefined;
    const label = [h?.fullName, w?.fullName].filter(Boolean).join(' & ') || f.id;
    checkDateField(f.marriage?.date, label, 'Marriage', h?.id || w?.id, f.id);
    checkDateField(f.divorce?.date, label, 'Divorce', h?.id || w?.id, f.id);

    const my = yearOf(f.marriage?.date);
    if (my && h && yearOf(h.birth?.date) && my < yearOf(h.birth?.date)! + 12) {
      issues.push({
        severity: 'warning',
        category: 'chronology',
        personId: h.id,
        familyId: f.id,
        subject: h.fullName,
        message: `Marriage (${f.marriage?.date}) is less than 12 years after birth (${h.birth?.date})`,
      });
    }
    if (my && w && yearOf(w.birth?.date) && my < yearOf(w.birth?.date)! + 12) {
      issues.push({
        severity: 'warning',
        category: 'chronology',
        personId: w.id,
        familyId: f.id,
        subject: w.fullName,
        message: `Marriage (${f.marriage?.date}) is less than 12 years after birth (${w.birth?.date})`,
      });
    }

    for (const cid of f.childIds) {
      const c = data.people[cid];
      const cy = yearOf(c?.birth?.date);
      if (!c || !cy) continue;
      if (h && yearOf(h.birth?.date) && cy < yearOf(h.birth?.date)! + 12) {
        issues.push({
          severity: 'warning',
          category: 'chronology',
          personId: c.id,
          familyId: f.id,
          subject: `${c.fullName} (father: ${h.fullName})`,
          message: `Child born ${c.birth?.date} when father (${h.birth?.date}) was under 12`,
        });
      }
      if (w && yearOf(w.birth?.date) && cy < yearOf(w.birth?.date)! + 12) {
        issues.push({
          severity: 'warning',
          category: 'chronology',
          personId: c.id,
          familyId: f.id,
          subject: `${c.fullName} (mother: ${w.fullName})`,
          message: `Child born ${c.birth?.date} when mother (${w.birth?.date}) was under 12`,
        });
      }
    }
  }

  return issues;
}

export interface CleanupSummary {
  placesBefore: number;
  placesAfter: number;
  placeFieldsChanged: number;
  dateFieldsChanged: number;
  placeChanges: Map<string, string>;
  dateChanges: Map<string, string>;
  issues: ValidationIssue[];
}

export function cleanupTreeData(data: FamilyTreeData): {
  data: FamilyTreeData;
  summary: CleanupSummary;
} {
  const beforePlaces = new Set<string>();
  const afterPlaces = new Set<string>();
  const placeChanges = new Map<string, string>();
  const dateChanges = new Map<string, string>();
  let placeFieldsChanged = 0;
  let dateFieldsChanged = 0;

  function cleanEvent<T extends EventDetail>(ev: T): T {
    let changed = false;
    const next = { ...ev };

    if (ev.place) {
      beforePlaces.add(ev.place);
      const normPlace = normalizePlace(ev.place);
      afterPlaces.add(normPlace);
      if (normPlace !== ev.place) {
        next.place = normPlace;
        placeChanges.set(ev.place, normPlace);
        placeFieldsChanged++;
        changed = true;
      }
    }

    if (ev.date) {
      const normDate = normalizeDate(ev.date);
      if (normDate.value && normDate.value !== ev.date) {
        next.date = normDate.value;
        dateChanges.set(ev.date, normDate.value);
        dateFieldsChanged++;
        changed = true;
      }
    }

    return changed ? next : ev;
  }

  const people: FamilyTreeData['people'] = {};
  for (const [id, p] of Object.entries(data.people)) {
    people[id] = {
      ...p,
      ...(p.birth ? { birth: cleanEvent(p.birth) } : {}),
      ...(p.death ? { death: cleanEvent(p.death) } : {}),
      ...(p.burial ? { burial: cleanEvent(p.burial) } : {}),
      residences: p.residences.map((r) => cleanEvent(r)),
      events: p.events.map((e) => cleanEvent(e)),
    };
  }

  const families: FamilyTreeData['families'] = {};
  for (const [id, f] of Object.entries(data.families)) {
    families[id] = {
      ...f,
      ...(f.marriage ? { marriage: cleanEvent(f.marriage) } : {}),
      ...(f.divorce ? { divorce: cleanEvent(f.divorce) } : {}),
    };
  }

  const nextData: FamilyTreeData = {
    ...data,
    people,
    families,
  };

  const issues = validateTreeDates(nextData);

  return {
    data: nextData,
    summary: {
      placesBefore: beforePlaces.size,
      placesAfter: afterPlaces.size,
      placeFieldsChanged,
      dateFieldsChanged,
      placeChanges,
      dateChanges,
      issues,
    },
  };
}
