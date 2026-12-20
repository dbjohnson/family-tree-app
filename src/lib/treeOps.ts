import type {
  Citation,
  Family,
  FamilyTreeData,
  MediaCrop,
  MediaItem,
  MediaPersonTag,
  MediaRef,
  Person,
  ResearchArchiveEntry,
  Sex,
  SourceRecord,
} from '../types/familyTree.ts';
import { formatFullName } from './gedcom.ts';
import { normalizeDate, normalizePlace } from './normalize.ts';

function nextNumericId(existing: Record<string, unknown>, prefix: string): string {
  let max = 0;
  for (const key of Object.keys(existing)) {
    const n = Number(key.replace(/^\D+/, ''));
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return `${prefix}${max + 1}`;
}

function todayGedcomDate(): string {
  const d = new Date();
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

export interface NewPersonDraft {
  givenName: string;
  surname: string;
  nickname?: string;
  sex: Sex;
  birthDate?: string;
  birthPlace?: string;
  deceased?: boolean;
  deathDate?: string;
  deathPlace?: string;
  note?: string;
}

export function createPerson(
  data: FamilyTreeData,
  draft: NewPersonDraft,
): { data: FamilyTreeData; personId: string } {
  const id = nextNumericId(data.people, 'I');
  const givenName = draft.givenName.trim();
  const surname = draft.surname.trim();
  const nickname = draft.nickname?.trim() || undefined;
  const normBirthDate = normalizeDate(draft.birthDate).value;
  const normBirthPlace = normalizePlace(draft.birthPlace);
  const normDeathDate = normalizeDate(draft.deathDate).value;
  const normDeathPlace = normalizePlace(draft.deathPlace);

  const person: Person = {
    id,
    givenName,
    surname,
    fullName: formatFullName(givenName, surname),
    ...(nickname ? { nickname } : {}),
    sex: draft.sex,
    ...(normBirthDate || normBirthPlace
      ? {
          birth: {
            ...(normBirthDate ? { date: normBirthDate } : {}),
            ...(normBirthPlace ? { place: normBirthPlace } : {}),
          },
        }
      : {}),
    ...(draft.deceased || normDeathDate || normDeathPlace
      ? {
          death: {
            deceased: true,
            ...(normDeathDate ? { date: normDeathDate } : {}),
            ...(normDeathPlace ? { place: normDeathPlace } : {}),
          },
        }
      : {}),
    residences: [],
    events: [],
    notes: draft.note?.trim() ? [draft.note.trim()] : [],
    nameCitations: [],
    citations: [],
    media: [],
    familyAsSpouseIds: [],
    familyAsChildIds: [],
    changedDate: todayGedcomDate(),
  };

  return {
    personId: id,
    data: {
      ...data,
      people: {
        ...data.people,
        [id]: person,
      },
    },
  };
}

export function updatePerson(
  data: FamilyTreeData,
  personId: string,
  updater: (person: Person) => Person,
): FamilyTreeData {
  const existing = data.people[personId];
  if (!existing) return data;
  const next = updater(existing);
  const fullName = formatFullName(next.givenName, next.surname);
  const nickname = next.nickname?.trim() || undefined;

  const normEv = <T extends { date?: string; place?: string }>(ev?: T): T | undefined => {
    if (!ev) return undefined;
    return {
      ...ev,
      ...(ev.date !== undefined ? { date: normalizeDate(ev.date).value || undefined } : {}),
      ...(ev.place !== undefined ? { place: normalizePlace(ev.place) || undefined } : {}),
    };
  };

  const updated: Person = {
    ...next,
    birth: normEv(next.birth),
    death: normEv(next.death),
    burial: normEv(next.burial),
    residences: next.residences.map((r) => normEv(r)!),
    events: next.events.map((e) => normEv(e)!),
    fullName,
    changedDate: todayGedcomDate(),
  };
  if (nickname) {
    updated.nickname = nickname;
  } else {
    delete updated.nickname;
  }

  return {
    ...data,
    people: {
      ...data.people,
      [personId]: updated,
    },
  };
}

export function deletePerson(data: FamilyTreeData, personId: string): FamilyTreeData {
  if (!data.people[personId]) return data;
  const people = { ...data.people };
  delete people[personId];

  const families: Record<string, Family> = {};
  for (const [fid, fam] of Object.entries(data.families)) {
    const nextFam: Family = {
      ...fam,
      husbandId: fam.husbandId === personId ? undefined : fam.husbandId,
      wifeId: fam.wifeId === personId ? undefined : fam.wifeId,
      childIds: fam.childIds.filter((c) => c !== personId),
    };
    const memberCount = (nextFam.husbandId ? 1 : 0) + (nextFam.wifeId ? 1 : 0) + nextFam.childIds.length;
    if (memberCount > 0) {
      families[fid] = nextFam;
    } else {
      // Remove dangling references to deleted empty family
      for (const p of Object.values(people)) {
        if (p.familyAsSpouseIds.includes(fid) || p.familyAsChildIds.includes(fid)) {
          people[p.id] = {
            ...p,
            familyAsSpouseIds: p.familyAsSpouseIds.filter((x) => x !== fid),
            familyAsChildIds: p.familyAsChildIds.filter((x) => x !== fid),
          };
        }
      }
    }
  }

  const media: Record<string, MediaItem> = {};
  for (const [mid, item] of Object.entries(data.media)) {
    if (item.tags && item.tags.some((t) => t.personId === personId)) {
      media[mid] = {
        ...item,
        tags: item.tags.map((t) => {
          if (t.personId !== personId) return t;
          const { personId: _removed, ...rest } = t;
          return rest;
        }),
      };
    } else {
      media[mid] = item;
    }
  }

  const rootPersonId =
    data.meta.rootPersonId === personId ? Object.keys(people)[0] || '' : data.meta.rootPersonId;

  return {
    ...data,
    meta: { ...data.meta, rootPersonId },
    people,
    families,
    media,
  };
}

function sameSpousePair(a: Family, b: Family): boolean {
  if (!a.husbandId || !a.wifeId || !b.husbandId || !b.wifeId) return false;
  return (
    (a.husbandId === b.husbandId && a.wifeId === b.wifeId) ||
    (a.husbandId === b.wifeId && a.wifeId === b.husbandId)
  );
}

/**
 * Merge duplicate families that share the exact same two spouses into the lower-numbered family.
 */
export function mergeDuplicateFamilies(data: FamilyTreeData): FamilyTreeData {
  const families: Record<string, Family> = { ...data.families };
  const people: Record<string, Person> = { ...data.people };

  const famIds = Object.keys(families).sort((a, b) => {
    const na = Number(a.replace(/^\D+/, ''));
    const nb = Number(b.replace(/^\D+/, ''));
    return !Number.isNaN(na) && !Number.isNaN(nb) ? na - nb : a.localeCompare(b);
  });

  const mergedInto = new Map<string, string>();
  for (let i = 0; i < famIds.length; i++) {
    const keepId = famIds[i];
    if (mergedInto.has(keepId)) continue;
    const keepFam = families[keepId];
    if (!keepFam?.husbandId || !keepFam?.wifeId) continue;

    for (let j = i + 1; j < famIds.length; j++) {
      const dupId = famIds[j];
      if (mergedInto.has(dupId)) continue;
      const dupFam = families[dupId];
      if (!dupFam || !sameSpousePair(keepFam, dupFam)) continue;

      mergedInto.set(dupId, keepId);

      // Merge children and marriage details into keepFam
      const mergedChildren = [...keepFam.childIds];
      for (const cid of dupFam.childIds) {
        if (!mergedChildren.includes(cid)) mergedChildren.push(cid);
      }
      families[keepId] = {
        ...keepFam,
        childIds: mergedChildren,
        marriage: keepFam.marriage || dupFam.marriage,
        ...(keepFam.divorce || dupFam.divorce ? { divorce: keepFam.divorce || dupFam.divorce } : {}),
      };
      delete families[dupId];

      // Update children's FAMC references
      for (const cid of dupFam.childIds) {
        const ch = people[cid];
        if (!ch) continue;
        const nextFamc = ch.familyAsChildIds
          .map((fid) => (fid === dupId ? keepId : fid))
          .filter((fid, idx, arr) => arr.indexOf(fid) === idx);
        people[cid] = { ...ch, familyAsChildIds: nextFamc };
      }

      // Update both spouses' FAMS references
      for (const sid of [keepFam.husbandId, keepFam.wifeId]) {
        const sp = people[sid];
        if (!sp) continue;
        const nextFams = sp.familyAsSpouseIds
          .map((fid) => (fid === dupId ? keepId : fid))
          .filter((fid, idx, arr) => arr.indexOf(fid) === idx);
        people[sid] = { ...sp, familyAsSpouseIds: nextFams };
      }
    }
  }

  return mergedInto.size > 0 ? { ...data, people, families } : data;
}

export function addParentToPerson(
  data: FamilyTreeData,
  childId: string,
  parentId: string,
  role: 'father' | 'mother',
): FamilyTreeData {
  const child = data.people[childId];
  const parent = data.people[parentId];
  if (!child || !parent || childId === parentId) return data;

  const people = { ...data.people };
  const families = { ...data.families };

  // Reuse existing parent family if it has an open slot for this role
  let targetFamId = child.familyAsChildIds.find((fid) => {
    const fam = families[fid];
    if (!fam) return false;
    return role === 'father' ? !fam.husbandId : !fam.wifeId;
  });

  if (targetFamId) {
    const fam = families[targetFamId];
    families[targetFamId] = {
      ...fam,
      ...(role === 'father' ? { husbandId: parentId } : { wifeId: parentId }),
    };
  } else {
    targetFamId = nextNumericId(families, 'F');
    families[targetFamId] = {
      id: targetFamId,
      ...(role === 'father' ? { husbandId: parentId } : { wifeId: parentId }),
      childIds: [childId],
    };
    people[childId] = {
      ...child,
      familyAsChildIds: [...child.familyAsChildIds, targetFamId],
    };
  }

  if (!parent.familyAsSpouseIds.includes(targetFamId)) {
    people[parentId] = {
      ...parent,
      familyAsSpouseIds: [...parent.familyAsSpouseIds, targetFamId],
    };
  }

  // Automatically collapse into an existing family if this completes an already-existing couple
  return mergeDuplicateFamilies({ ...data, people, families });
}

export function addChildToFamily(
  data: FamilyTreeData,
  familyId: string,
  childId: string,
): FamilyTreeData {
  const fam = data.families[familyId];
  const child = data.people[childId];
  if (!fam || !child) return data;

  const families = {
    ...data.families,
    [familyId]: fam.childIds.includes(childId)
      ? fam
      : { ...fam, childIds: [...fam.childIds, childId] },
  };
  const people = {
    ...data.people,
    [childId]: child.familyAsChildIds.includes(familyId)
      ? child
      : { ...child, familyAsChildIds: [...child.familyAsChildIds, familyId] },
  };
  return { ...data, people, families };
}

export interface DivorceUpdate {
  divorced: boolean;
  date?: string;
  place?: string;
}

export function addSpouseToPerson(
  data: FamilyTreeData,
  personId: string,
  spouseId: string,
  marriageDate?: string,
  marriagePlace?: string,
  divorce?: DivorceUpdate,
): { data: FamilyTreeData; familyId: string } {
  const person = data.people[personId];
  const spouse = data.people[spouseId];
  if (!person || !spouse || personId === spouseId) {
    return { data, familyId: '' };
  }

  // Reuse an existing family if these two people are already paired
  const existingFam = Object.values(data.families).find(
    (f) =>
      (f.husbandId === personId && f.wifeId === spouseId) ||
      (f.husbandId === spouseId && f.wifeId === personId),
  );
  if (existingFam) {
    const next =
      marriageDate?.trim() || marriagePlace?.trim() || divorce !== undefined
        ? updateFamilyMarriage(
            data,
            existingFam.id,
            marriageDate?.trim() || existingFam.marriage?.date,
            marriagePlace?.trim() || existingFam.marriage?.place,
            divorce,
          )
        : data;
    return { data: next, familyId: existingFam.id };
  }

  const families = { ...data.families };
  const people = { ...data.people };

  const famId = nextNumericId(families, 'F');
  const personIsWife = person.sex === 'F' && spouse.sex !== 'F';
  const husbandId = personIsWife ? spouseId : personId;
  const wifeId = personIsWife ? personId : spouseId;

  const normMarrDate = normalizeDate(marriageDate).value;
  const normMarrPlace = normalizePlace(marriagePlace);
  const normDivDate = divorce?.divorced ? normalizeDate(divorce.date).value : '';
  const normDivPlace = divorce?.divorced ? normalizePlace(divorce.place) : '';

  families[famId] = {
    id: famId,
    husbandId,
    wifeId,
    childIds: [],
    ...(normMarrDate || normMarrPlace
      ? {
          marriage: {
            ...(normMarrDate ? { date: normMarrDate } : {}),
            ...(normMarrPlace ? { place: normMarrPlace } : {}),
          },
        }
      : {}),
    ...(divorce?.divorced
      ? {
          divorce: {
            ...(normDivDate ? { date: normDivDate } : {}),
            ...(normDivPlace ? { place: normDivPlace } : {}),
          },
        }
      : {}),
  };

  people[personId] = {
    ...person,
    familyAsSpouseIds: [...person.familyAsSpouseIds, famId],
  };
  people[spouseId] = {
    ...spouse,
    familyAsSpouseIds: [...spouse.familyAsSpouseIds, famId],
  };

  return {
    familyId: famId,
    data: { ...data, people, families },
  };
}

export function addChildToPerson(
  data: FamilyTreeData,
  parentId: string,
  childId: string,
  preferredFamilyId?: string,
): FamilyTreeData {
  const parent = data.people[parentId];
  const child = data.people[childId];
  if (!parent || !child || parentId === childId) return data;

  const families = { ...data.families };
  const people = { ...data.people };

  let famId = preferredFamilyId && families[preferredFamilyId] ? preferredFamilyId : parent.familyAsSpouseIds[0];

  if (!famId) {
    famId = nextNumericId(families, 'F');
    families[famId] = {
      id: famId,
      ...(parent.sex === 'F' ? { wifeId: parentId } : { husbandId: parentId }),
      childIds: [childId],
    };
    people[parentId] = {
      ...parent,
      familyAsSpouseIds: [...parent.familyAsSpouseIds, famId],
    };
  } else {
    const fam = families[famId];
    if (!fam.childIds.includes(childId)) {
      families[famId] = {
        ...fam,
        childIds: [...fam.childIds, childId],
      };
    }
  }

  if (!child.familyAsChildIds.includes(famId)) {
    people[childId] = {
      ...child,
      familyAsChildIds: [...child.familyAsChildIds, famId],
    };
  }

  return { ...data, people, families };
}

export function unlinkChildFromFamily(data: FamilyTreeData, familyId: string, childId: string): FamilyTreeData {
  const fam = data.families[familyId];
  const child = data.people[childId];
  if (!fam || !child) return data;

  const families = {
    ...data.families,
    [familyId]: {
      ...fam,
      childIds: fam.childIds.filter((c) => c !== childId),
    },
  };
  const people = {
    ...data.people,
    [childId]: {
      ...child,
      familyAsChildIds: child.familyAsChildIds.filter((f) => f !== familyId),
    },
  };
  return { ...data, people, families };
}

export function updateFamilyMarriage(
  data: FamilyTreeData,
  familyId: string,
  date?: string,
  place?: string,
  divorce?: DivorceUpdate,
): FamilyTreeData {
  const fam = data.families[familyId];
  if (!fam) return data;
  const cleanDate = normalizeDate(date).value || undefined;
  const cleanPlace = normalizePlace(place) || undefined;
  const existingCitations = fam.marriage?.citations;
  const existingMediaRefs = fam.marriage?.mediaRefs;
  const hasAny = Boolean(cleanDate || cleanPlace || existingCitations?.length || existingMediaRefs?.length);

  let nextDivorce = fam.divorce;
  if (divorce !== undefined) {
    if (divorce.divorced) {
      const cleanDivDate = normalizeDate(divorce.date).value || undefined;
      const cleanDivPlace = normalizePlace(divorce.place) || undefined;
      const existingDivCitations = fam.divorce?.citations;
      const existingDivMediaRefs = fam.divorce?.mediaRefs;
      nextDivorce = {
        ...(cleanDivDate ? { date: cleanDivDate } : {}),
        ...(cleanDivPlace ? { place: cleanDivPlace } : {}),
        ...(existingDivCitations?.length ? { citations: existingDivCitations } : {}),
        ...(existingDivMediaRefs?.length ? { mediaRefs: existingDivMediaRefs } : {}),
      };
    } else {
      nextDivorce = undefined;
    }
  }

  return {
    ...data,
    families: {
      ...data.families,
      [familyId]: {
        ...fam,
        marriage: hasAny
          ? {
              ...(cleanDate ? { date: cleanDate } : {}),
              ...(cleanPlace ? { place: cleanPlace } : {}),
              ...(existingCitations ? { citations: existingCitations } : {}),
              ...(existingMediaRefs ? { mediaRefs: existingMediaRefs } : {}),
            }
          : undefined,
        divorce: nextDivorce,
      },
    },
  };
}

export function updateSource(
  data: FamilyTreeData,
  sourceId: string,
  patch: Partial<SourceRecord>,
): FamilyTreeData {
  const existing = data.sources[sourceId];
  if (!existing) return data;
  return {
    ...data,
    sources: {
      ...data.sources,
      [sourceId]: { ...existing, ...patch },
    },
  };
}

export function createSource(
  data: FamilyTreeData,
  draft: { abbr: string; title: string; bibliography?: string; text?: string },
): { data: FamilyTreeData; sourceId: string } {
  const id = nextNumericId(data.sources, 'S');
  const source: SourceRecord = {
    id,
    abbr: draft.abbr.trim() || draft.title.trim() || id,
    title: draft.title.trim() || draft.abbr.trim() || id,
    ...(draft.bibliography?.trim() ? { bibliography: draft.bibliography.trim() } : {}),
    ...(draft.text?.trim() ? { text: draft.text.trim() } : {}),
  };
  return {
    sourceId: id,
    data: {
      ...data,
      sources: {
        ...data.sources,
        [id]: source,
      },
    },
  };
}

export interface PersonMediaEntry {
  media: MediaItem;
  ref: MediaRef;
  context: string;
  isDirect: boolean;
}

/**
 * Collect every media item linked directly to a person OR through their events, marriages, and citations.
 */
export function getAllMediaForPerson(data: FamilyTreeData, personId: string): PersonMediaEntry[] {
  const person = data.people[personId];
  if (!person) return [];

  const seen = new Map<string, PersonMediaEntry>();

  const pushRef = (ref: MediaRef, context: string, isDirect: boolean) => {
    const item = data.media[ref.mediaId];
    if (!item) return;
    const prev = seen.get(item.id);
    if (!prev) {
      seen.set(item.id, { media: item, ref, context, isDirect });
    } else if (isDirect && !prev.isDirect) {
      seen.set(item.id, { media: item, ref, context, isDirect: true });
    }
  };

  const scanCitations = (cits: Citation[] | undefined, label: string) => {
    if (!cits) return;
    for (const c of cits) {
      const srcName = data.sources[c.sourceId]?.abbr || label;
      for (const m of c.mediaRefs || []) {
        pushRef(m, `${label}: ${srcName}`, false);
      }
    }
  };

  for (const m of person.media) pushRef(m, 'Direct attachment', true);
  scanCitations(person.nameCitations, 'Name');
  scanCitations(person.citations, 'Record');
  if (person.birth) {
    for (const m of person.birth.mediaRefs || []) pushRef(m, 'Birth', true);
    scanCitations(person.birth.citations, 'Birth');
  }
  if (person.death) {
    for (const m of person.death.mediaRefs || []) pushRef(m, 'Death', true);
    scanCitations(person.death.citations, 'Death');
  }
  if (person.burial) {
    for (const m of person.burial.mediaRefs || []) pushRef(m, 'Burial', true);
    scanCitations(person.burial.citations, 'Burial');
  }
  for (const r of person.residences) {
    const label = r.date ? `Residence (${r.date})` : 'Residence';
    for (const m of r.mediaRefs || []) pushRef(m, label, true);
    scanCitations(r.citations, label);
  }
  for (const ev of person.events) {
    scanCitations(ev.citations, ev.type || 'Event');
  }
  for (const famId of person.familyAsSpouseIds) {
    const fam = data.families[famId];
    if (fam?.marriage) {
      scanCitations(fam.marriage.citations, 'Marriage');
    }
    if (fam?.divorce) {
      scanCitations(fam.divorce.citations, 'Divorce');
    }
  }

  return [...seen.values()].sort((a, b) => {
    if (a.ref.isPrimary && !b.ref.isPrimary) return -1;
    if (!a.ref.isPrimary && b.ref.isPrimary) return 1;
    if (a.isDirect && !b.isDirect) return -1;
    if (!a.isDirect && b.isDirect) return 1;
    return a.media.title.localeCompare(b.media.title);
  });
}

export interface PrimaryPortrait {
  photo: MediaItem;
  crop?: MediaCrop;
}

const PORTRAIT_IMAGE_FORMATS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);

function isEligiblePortraitMedia(item: MediaItem | undefined): item is MediaItem {
  return Boolean(
    item &&
      item.type !== 'DOCUMENT' &&
      item.type !== 'VIDEO' &&
      PORTRAIT_IMAGE_FORMATS.has(item.format.toLowerCase()),
  );
}

export function getPrimaryPortrait(
  data: FamilyTreeData,
  personId: string,
): PrimaryPortrait | undefined {
  const person = data.people[personId];
  if (!person) return undefined;

  const primaryRef = person.media.find((m) => m.isPrimary === true);
  if (primaryRef) {
    const item = data.media[primaryRef.mediaId];
    if (isEligiblePortraitMedia(item)) {
      return { photo: item, crop: primaryRef.crop ?? item.iconCrop };
    }
  }

  // Honor photos explicitly framed/cropped by the user without auto-picking un-marked
  // census scans, Bible pages, biographies, or other document images as default thumbnails.
  const croppedRef = person.media.find((m) => {
    if (m.isPrimary === false) return false;
    const item = data.media[m.mediaId];
    if (!isEligiblePortraitMedia(item)) return false;
    return Boolean(m.crop || item.iconCrop);
  });
  if (croppedRef) {
    const item = data.media[croppedRef.mediaId];
    if (isEligiblePortraitMedia(item)) {
      return { photo: item, crop: croppedRef.crop ?? item.iconCrop };
    }
  }

  return undefined;
}

export function getPrimaryPhoto(data: FamilyTreeData, personId: string): MediaItem | undefined {
  return getPrimaryPortrait(data, personId)?.photo;
}

export function updatePersonMediaCrop(
  data: FamilyTreeData,
  personId: string,
  mediaId: string,
  crop: MediaCrop | undefined,
): FamilyTreeData {
  const person = data.people[personId];
  const mediaItem = data.media[mediaId];
  if (!person || !mediaItem) return data;

  const legacyCrop = mediaItem.iconCrop;
  const nextPeople: Record<string, Person> = { ...data.people };

  if (legacyCrop) {
    for (const other of Object.values(data.people)) {
      if (other.id === personId) continue;
      if (getPrimaryPhoto(data, other.id)?.id !== mediaId) continue;
      const existingRef = other.media.find((m) => m.mediaId === mediaId);
      if (!existingRef || existingRef.crop) continue;
      nextPeople[other.id] = {
        ...other,
        media: other.media.map((m) =>
          m.mediaId === mediaId ? { ...m, crop: { ...legacyCrop } } : m,
        ),
      };
    }
  }

  const hasOtherPrimary = person.media.some((m) => m.mediaId !== mediaId && m.isPrimary === true);
  const hasRef = person.media.some((m) => m.mediaId === mediaId);
  const nextMediaRefs: MediaRef[] = hasRef
    ? person.media.map((m) => {
        if (m.mediaId !== mediaId) return m;
        const { crop: _prevCrop, ...rest } = m;
        if (crop) {
          return hasOtherPrimary ? { ...rest, crop } : { ...rest, isPrimary: true, crop };
        }
        return rest;
      })
    : [
        ...person.media,
        ...(crop
          ? [hasOtherPrimary ? { mediaId, crop } : { mediaId, isPrimary: true, crop }]
          : [{ mediaId }]),
      ];

  nextPeople[personId] = {
    ...person,
    media: nextMediaRefs,
    changedDate: todayGedcomDate(),
  };

  let nextMedia = data.media;
  if (legacyCrop) {
    const { iconCrop: _legacy, ...cleanMedia } = mediaItem;
    nextMedia = {
      ...data.media,
      [mediaId]: cleanMedia,
    };
  }

  return {
    ...data,
    meta: { ...data.meta, updatedAt: new Date().toISOString() },
    people: nextPeople,
    media: nextMedia,
  };
}

export interface MediaPersonTagInput {
  id?: string;
  xPct: number;
  yPct: number;
  personId?: string;
  label: string;
}

function nextTagId(existing: MediaPersonTag[]): string {
  let max = 0;
  for (const t of existing) {
    const n = Number(t.id.replace(/^\D+/, ''));
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return `T${max + 1}`;
}

export function upsertMediaPersonTag(
  data: FamilyTreeData,
  mediaId: string,
  tagInput: MediaPersonTagInput,
  options: { linkToPerson?: boolean } = {},
): FamilyTreeData {
  const mediaItem = data.media[mediaId];
  if (!mediaItem) return data;

  const xPct = Number(Math.max(0, Math.min(100, tagInput.xPct)).toFixed(2));
  const yPct = Number(Math.max(0, Math.min(100, tagInput.yPct)).toFixed(2));
  const linkedPerson =
    tagInput.personId && data.people[tagInput.personId]
      ? data.people[tagInput.personId]
      : undefined;
  const label = tagInput.label.trim() || linkedPerson?.fullName || '';
  if (!label) return data;

  const existingTags = mediaItem.tags || [];
  let nextTags: MediaPersonTag[];

  if (tagInput.id && existingTags.some((t) => t.id === tagInput.id)) {
    // Update existing tag by ID (e.g. repositioning or relabeling)
    nextTags = existingTags.map((t) =>
      t.id === tagInput.id
        ? {
            id: t.id,
            xPct,
            yPct,
            ...(linkedPerson ? { personId: linkedPerson.id } : {}),
            label,
          }
        : t,
    );
    // Avoid creating duplicate tags for the same person on the same photo
    if (linkedPerson) {
      nextTags = nextTags.filter(
        (t) => t.id === tagInput.id || t.personId !== linkedPerson.id,
      );
    }
  } else if (linkedPerson && existingTags.some((t) => t.personId === linkedPerson.id)) {
    // Re-tagging someone already tagged on this photo moves their existing pin
    nextTags = existingTags.map((t) =>
      t.personId === linkedPerson.id
        ? { id: t.id, xPct, yPct, personId: linkedPerson.id, label }
        : t,
    );
  } else {
    const newTag: MediaPersonTag = {
      id: tagInput.id?.trim() || nextTagId(existingTags),
      xPct,
      yPct,
      ...(linkedPerson ? { personId: linkedPerson.id } : {}),
      label,
    };
    nextTags = [...existingTags, newTag];
  }

  let nextPeople = data.people;
  const shouldLink = options.linkToPerson !== false;
  if (shouldLink && linkedPerson && !linkedPerson.media.some((m) => m.mediaId === mediaId)) {
    nextPeople = {
      ...data.people,
      [linkedPerson.id]: {
        ...linkedPerson,
        media: [...linkedPerson.media, { mediaId }],
        changedDate: todayGedcomDate(),
      },
    };
  }

  return {
    ...data,
    meta: { ...data.meta, updatedAt: new Date().toISOString() },
    people: nextPeople,
    media: {
      ...data.media,
      [mediaId]: {
        ...mediaItem,
        tags: nextTags,
      },
    },
  };
}

export function removeMediaPersonTag(
  data: FamilyTreeData,
  mediaId: string,
  tagId: string,
): FamilyTreeData {
  const mediaItem = data.media[mediaId];
  if (!mediaItem || !mediaItem.tags) return data;
  const nextTags = mediaItem.tags.filter((t) => t.id !== tagId);
  if (nextTags.length === mediaItem.tags.length) return data;

  const { tags: _prev, ...rest } = mediaItem;
  return {
    ...data,
    meta: { ...data.meta, updatedAt: new Date().toISOString() },
    media: {
      ...data.media,
      [mediaId]: nextTags.length > 0 ? { ...rest, tags: nextTags } : rest,
    },
  };
}

export interface PersonResearchLink {
  url: string;
  label: string;
  provider: string;
  contexts: string[];
  archive?: ResearchArchiveEntry;
}

export function normalizeResearchArchiveKey(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function getResearchArchiveForUrl(
  data: FamilyTreeData,
  rawUrl?: string,
): ResearchArchiveEntry | undefined {
  if (!rawUrl || !data.researchArchives) return undefined;
  const key = normalizeResearchArchiveKey(rawUrl);
  const direct = data.researchArchives[key];
  if (direct) return direct;
  if (key.startsWith('http://')) {
    const httpsKey = `https://${key.slice('http://'.length)}`;
    if (data.researchArchives[httpsKey]) return data.researchArchives[httpsKey];
  } else if (key.startsWith('https://')) {
    const httpKey = `http://${key.slice('https://'.length)}`;
    if (data.researchArchives[httpKey]) return data.researchArchives[httpKey];
  }
  return undefined;
}

function getLinkProvider(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
    if (host.includes('familysearch.org')) return 'FamilySearch';
    if (host.includes('ancestry.com')) return 'Ancestry';
    if (host.includes('archives.gov')) return 'NARA';
    if (host.includes('archive.org')) return 'Internet Archive';
    if (host.includes('findagrave.com')) return 'Find a Grave';
    if (host.includes('usgwarchives.net') || host.includes('tngenweb.org')) return 'USGenWeb';
    if (host.includes('wikipedia.org')) return 'Wikipedia';
    return host;
  } catch {
    return 'Web';
  }
}

function isSafeHttpUrl(url?: string): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isPrivateOrPhotoLibraryLink(url: string, label?: string): boolean {
  if (label && /^family photo library\b/i.test(label.trim())) {
    return true;
  }
  try {
    const host = new URL(url.trim()).hostname.toLowerCase();
    if (
      host.endsWith('.ts.net') ||
      host.endsWith('.local') ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function getPersonResearchLinks(
  data: FamilyTreeData,
  personId: string,
): PersonResearchLink[] {
  const person = data.people[personId];
  if (!person) return [];

  const byUrl = new Map<string, PersonResearchLink>();

  const addLink = (rawUrl: string | undefined, rawLabel: string | undefined, context: string) => {
    if (!isSafeHttpUrl(rawUrl)) return;
    if (isPrivateOrPhotoLibraryLink(rawUrl, rawLabel)) return;
    const url = rawUrl.trim();
    const key = url.replace(/\/+$/, '');
    const provider = getLinkProvider(url);
    const label = rawLabel?.trim() || `${provider} record`;
    const existing = byUrl.get(key);
    if (existing) {
      if (!existing.contexts.includes(context)) {
        existing.contexts.push(context);
      }
      if (label.length > existing.label.length && existing.label === `${provider} record`) {
        existing.label = label;
      }
      return;
    }
    const archive = getResearchArchiveForUrl(data, url);
    byUrl.set(key, {
      url,
      label,
      provider,
      contexts: [context],
      ...(archive ? { archive } : {}),
    });
  };

  const addFromCitations = (citations: Citation[] | undefined, context: string) => {
    if (!citations) return;
    for (const cit of citations) {
      const srcLabel = data.sources[cit.sourceId]?.abbr || data.sources[cit.sourceId]?.title;
      for (const wt of cit.webTags || []) {
        addLink(wt.url, wt.name || srcLabel, context);
      }
    }
  };

  addFromCitations(person.citations, 'Research');
  addFromCitations(person.nameCitations, 'Name');
  addFromCitations(person.birth?.citations, 'Birth');
  addFromCitations(person.death?.citations, 'Death');
  addFromCitations(person.burial?.citations, 'Burial');
  for (const r of person.residences) {
    addFromCitations(r.citations, r.date ? `Residence (${r.date})` : 'Residence');
  }
  for (const ev of person.events) {
    addFromCitations(ev.citations, ev.type || 'Event');
  }
  for (const fid of person.familyAsSpouseIds) {
    const fam = data.families[fid];
    if (fam?.marriage?.citations) {
      addFromCitations(fam.marriage.citations, 'Marriage');
    }
    if (fam?.divorce?.citations) {
      addFromCitations(fam.divorce.citations, 'Divorce');
    }
  }
  for (const entry of getAllMediaForPerson(data, personId)) {
    if (entry.media.sourceUrl) {
      addLink(
        entry.media.sourceUrl,
        entry.media.sourceLabel || entry.media.title,
        entry.context || 'Media',
      );
    }
  }

  return [...byUrl.values()];
}

export function getMediaBacklinks(data: FamilyTreeData): Map<string, Person[]> {
  const map = new Map<string, Map<string, Person>>();
  const addLink = (mediaId: string, person: Person) => {
    let set = map.get(mediaId);
    if (!set) {
      set = new Map<string, Person>();
      map.set(mediaId, set);
    }
    set.set(person.id, person);
  };
  for (const person of Object.values(data.people)) {
    for (const entry of getAllMediaForPerson(data, person.id)) {
      addLink(entry.media.id, person);
    }
  }
  for (const media of Object.values(data.media)) {
    for (const tag of media.tags || []) {
      if (tag.personId && data.people[tag.personId]) {
        addLink(media.id, data.people[tag.personId]);
      }
    }
  }
  const out = new Map<string, Person[]>();
  for (const [mid, pmap] of map.entries()) {
    out.set(mid, [...pmap.values()]);
  }
  return out;
}
