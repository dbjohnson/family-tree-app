import type {
  ChangeLogDetail,
  ChangeLogEntry,
  CustomEvent,
  EventDetail,
  Family,
  FamilyTreeData,
  MediaItem,
  Person,
  PersonNote,
  ResidenceEvent,
  SourceRecord,
} from '../types/familyTree.ts';
import { normalizeContributorName } from './contributor.ts';
import { getNoteBody, getNoteTitle } from './noteFormat.ts';
import { deepEqual } from './treeSync.ts';

function todayGedcomDate(now: Date): string {
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear()}`;
}

function makeEntryId(timestamp: string, index: number): string {
  const rand = Math.random().toString(36).slice(2, 7);
  const compactTs = timestamp.replace(/[^0-9]/g, '').slice(0, 17);
  return `chg-${compactTs}-${index}-${rand}`;
}

function trimOrUndef(val?: string): string | undefined {
  const t = (val || '').trim();
  return t ? t : undefined;
}

function formatEventSummary(ev?: EventDetail | ResidenceEvent | CustomEvent): string {
  if (!ev) return '';
  const parts = [
    trimOrUndef(ev.date),
    trimOrUndef(ev.place),
    'description' in ev ? trimOrUndef(ev.description) : undefined,
  ].filter(Boolean);
  return parts.join(' · ');
}

function formatNotePreview(note: PersonNote): string {
  const title = trimOrUndef(getNoteTitle(note));
  const body = getNoteBody(note).replace(/\s+/g, ' ').trim();
  const snippet = body.length > 80 ? `${body.slice(0, 77)}...` : body;
  return title ? `${title}: ${snippet}` : snippet;
}

function personName(id: string | undefined, next: FamilyTreeData, prev: FamilyTreeData): string {
  if (!id) return 'Unknown';
  return next.people[id]?.fullName || prev.people[id]?.fullName || id;
}

function familyTitle(fam: Family, next: FamilyTreeData, prev: FamilyTreeData): string {
  const parts = [
    fam.husbandId ? personName(fam.husbandId, next, prev) : undefined,
    fam.wifeId ? personName(fam.wifeId, next, prev) : undefined,
  ].filter(Boolean);
  return parts.join(' & ') || 'Family unit';
}

function primaryPersonForFamily(fam: Family, next: FamilyTreeData): string | undefined {
  if (fam.husbandId && next.people[fam.husbandId]) return fam.husbandId;
  if (fam.wifeId && next.people[fam.wifeId]) return fam.wifeId;
  return fam.childIds.find((cid) => Boolean(next.people[cid]));
}

function diffScalar(
  changes: ChangeLogDetail[],
  field: string,
  before?: string,
  after?: string,
): void {
  const b = trimOrUndef(before);
  const a = trimOrUndef(after);
  if (b === a) return;
  changes.push({
    field,
    kind: !b ? 'added' : !a ? 'removed' : 'changed',
    before: b,
    after: a,
  });
}

function diffPersonFields(prev: Person, next: Person, data: FamilyTreeData): ChangeLogDetail[] {
  const changes: ChangeLogDetail[] = [];

  if ((prev.givenName || '').trim() !== (next.givenName || '').trim() || (prev.surname || '').trim() !== (next.surname || '').trim()) {
    changes.push({
      field: 'Name',
      kind: 'changed',
      before: prev.fullName,
      after: next.fullName,
    });
  }
  diffScalar(changes, 'Nickname', prev.nickname, next.nickname);
  if (prev.sex !== next.sex) {
    changes.push({ field: 'Sex', kind: 'changed', before: prev.sex, after: next.sex });
  }

  diffScalar(changes, 'Birth date', prev.birth?.date, next.birth?.date);
  diffScalar(changes, 'Birth place', prev.birth?.place, next.birth?.place);

  const prevDeceased = Boolean(prev.death?.deceased);
  const nextDeceased = Boolean(next.death?.deceased);
  const prevDeathDate = trimOrUndef(prev.death?.date);
  const nextDeathDate = trimOrUndef(next.death?.date);
  const prevDeathPlace = trimOrUndef(prev.death?.place);
  const nextDeathPlace = trimOrUndef(next.death?.place);
  diffScalar(changes, 'Death date', prevDeathDate, nextDeathDate);
  diffScalar(changes, 'Death place', prevDeathPlace, nextDeathPlace);
  if (prevDeceased !== nextDeceased && prevDeathDate === nextDeathDate && prevDeathPlace === nextDeathPlace) {
    changes.push({
      field: 'Status',
      kind: 'changed',
      before: prevDeceased ? 'Deceased' : 'Living',
      after: nextDeceased ? 'Deceased' : 'Living',
    });
  }
  diffScalar(changes, 'Cause of death', prev.death?.cause, next.death?.cause);

  diffScalar(changes, 'Burial date', prev.burial?.date, next.burial?.date);
  diffScalar(changes, 'Burial place', prev.burial?.place, next.burial?.place);

  // Residences
  if (!deepEqual(prev.residences, next.residences)) {
    const prevList = prev.residences.map(formatEventSummary).filter(Boolean);
    const nextList = next.residences.map(formatEventSummary).filter(Boolean);
    const prevSet = new Set(prevList);
    const nextSet = new Set(nextList);
    for (const r of nextList) {
      if (!prevSet.has(r)) changes.push({ field: 'Residence', kind: 'added', after: r });
    }
    for (const r of prevList) {
      if (!nextSet.has(r)) changes.push({ field: 'Residence', kind: 'removed', before: r });
    }
  }

  // Custom events
  if (!deepEqual(prev.events, next.events)) {
    const fmt = (ev: CustomEvent) => {
      const detail = formatEventSummary(ev);
      return detail ? `${ev.type || 'Event'}: ${detail}` : ev.type || 'Event';
    };
    const prevList = prev.events.map(fmt);
    const nextList = next.events.map(fmt);
    const prevSet = new Set(prevList);
    const nextSet = new Set(nextList);
    for (const ev of nextList) {
      if (!prevSet.has(ev)) changes.push({ field: 'Event', kind: 'added', after: ev });
    }
    for (const ev of prevList) {
      if (!nextSet.has(ev)) changes.push({ field: 'Event', kind: 'removed', before: ev });
    }
  }

  // Notes
  if (!deepEqual(prev.notes, next.notes)) {
    const prevPreviews = prev.notes.map(formatNotePreview);
    const nextPreviews = next.notes.map(formatNotePreview);
    const prevSet = new Set(prevPreviews);
    const nextSet = new Set(nextPreviews);
    const addedNotes = nextPreviews.filter((n) => !prevSet.has(n));
    const removedNotes = prevPreviews.filter((n) => !nextSet.has(n));
    if (addedNotes.length === 1 && removedNotes.length === 1 && prev.notes.length === next.notes.length) {
      changes.push({
        field: 'Note',
        kind: 'changed',
        before: removedNotes[0],
        after: addedNotes[0],
      });
    } else {
      for (const n of addedNotes) changes.push({ field: 'Note', kind: 'added', after: n });
      for (const n of removedNotes) changes.push({ field: 'Note', kind: 'removed', before: n });
    }
  }

  // Ancestor history
  if (trimOrUndef(prev.ancestorHistory) !== trimOrUndef(next.ancestorHistory)) {
    if (!trimOrUndef(prev.ancestorHistory)) {
      changes.push({ field: 'Ancestor history', kind: 'added', after: 'Saved custom history narrative' });
    } else if (!trimOrUndef(next.ancestorHistory)) {
      changes.push({ field: 'Ancestor history', kind: 'removed', before: 'Reverted to generated history' });
    } else {
      changes.push({ field: 'Ancestor history', kind: 'changed', before: 'Previous narrative', after: 'Updated narrative' });
    }
  }

  // Media attachments, portrait selection, and portrait crops
  if (!deepEqual(prev.media, next.media)) {
    const prevById = new Map(prev.media.map((m) => [m.mediaId, m]));
    const nextById = new Map(next.media.map((m) => [m.mediaId, m]));
    for (const [mid, ref] of nextById) {
      const label = data.media[mid]?.title || data.media[mid]?.filename || mid;
      const before = prevById.get(mid);
      if (!before) {
        changes.push({ field: 'Media', kind: 'added', after: label });
        continue;
      }
      if (Boolean(before.isPrimary) !== Boolean(ref.isPrimary)) {
        changes.push({
          field: 'Portrait',
          kind: ref.isPrimary ? 'added' : 'removed',
          ...(ref.isPrimary ? { after: label } : { before: label }),
        });
      }
      if (!deepEqual(before.crop, ref.crop)) {
        changes.push({
          field: 'Portrait framing',
          kind: 'changed',
          before: before.crop ? 'Previous crop' : 'Default framing',
          after: ref.crop ? `Adjusted crop on ${label}` : `Reset crop on ${label}`,
        });
      }
    }
    for (const [mid] of prevById) {
      if (!nextById.has(mid)) {
        const label = data.media[mid]?.title || data.media[mid]?.filename || mid;
        changes.push({ field: 'Media', kind: 'removed', before: label });
      }
    }
  }

  return changes;
}

function diffFamilyFields(
  prev: Family,
  next: Family,
  nextTree: FamilyTreeData,
  prevTree: FamilyTreeData,
): ChangeLogDetail[] {
  const changes: ChangeLogDetail[] = [];
  diffScalar(changes, 'Marriage date', prev.marriage?.date, next.marriage?.date);
  diffScalar(changes, 'Marriage place', prev.marriage?.place, next.marriage?.place);
  if (Boolean(prev.divorce) !== Boolean(next.divorce)) {
    changes.push({
      field: 'Divorce status',
      kind: next.divorce ? 'added' : 'removed',
      before: prev.divorce ? 'Divorced' : undefined,
      after: next.divorce ? 'Divorced' : undefined,
    });
  }
  diffScalar(changes, 'Divorce date', prev.divorce?.date, next.divorce?.date);
  diffScalar(changes, 'Divorce place', prev.divorce?.place, next.divorce?.place);

  if ((prev.husbandId || '') !== (next.husbandId || '')) {
    changes.push({
      field: 'Husband',
      kind: !prev.husbandId ? 'added' : !next.husbandId ? 'removed' : 'changed',
      before: prev.husbandId ? personName(prev.husbandId, nextTree, prevTree) : undefined,
      after: next.husbandId ? personName(next.husbandId, nextTree, prevTree) : undefined,
    });
  }
  if ((prev.wifeId || '') !== (next.wifeId || '')) {
    changes.push({
      field: 'Wife',
      kind: !prev.wifeId ? 'added' : !next.wifeId ? 'removed' : 'changed',
      before: prev.wifeId ? personName(prev.wifeId, nextTree, prevTree) : undefined,
      after: next.wifeId ? personName(next.wifeId, nextTree, prevTree) : undefined,
    });
  }

  const prevChildren = new Set(prev.childIds);
  const nextChildren = new Set(next.childIds);
  for (const cid of next.childIds) {
    if (!prevChildren.has(cid)) {
      changes.push({
        field: 'Child',
        kind: 'added',
        after: personName(cid, nextTree, prevTree),
      });
    }
  }
  for (const cid of prev.childIds) {
    if (!nextChildren.has(cid)) {
      changes.push({
        field: 'Child',
        kind: 'removed',
        before: personName(cid, nextTree, prevTree),
      });
    }
  }

  return changes;
}

function diffSourceFields(prev: SourceRecord, next: SourceRecord): ChangeLogDetail[] {
  const changes: ChangeLogDetail[] = [];
  diffScalar(changes, 'Short name', prev.abbr, next.abbr);
  diffScalar(changes, 'Title', prev.title, next.title);
  diffScalar(changes, 'Bibliography', prev.bibliography, next.bibliography);
  diffScalar(changes, 'Notes', prev.text, next.text);
  return changes;
}

function diffMediaFields(prev: MediaItem, next: MediaItem): ChangeLogDetail[] {
  const changes: ChangeLogDetail[] = [];
  diffScalar(changes, 'Title', prev.title, next.title);
  diffScalar(changes, 'Date', prev.date, next.date);
  diffScalar(changes, 'Note', prev.note, next.note);

  // Person tags
  if (!deepEqual(prev.tags || [], next.tags || [])) {
    const prevTags = new Map((prev.tags || []).map((t) => [t.id, t]));
    const nextTags = new Map((next.tags || []).map((t) => [t.id, t]));
    for (const [tid, tag] of nextTags) {
      const before = prevTags.get(tid);
      if (!before) {
        changes.push({ field: 'Photo tag', kind: 'added', after: tag.label });
      } else if (!deepEqual(before, tag)) {
        changes.push({
          field: 'Photo tag',
          kind: 'changed',
          before: before.label,
          after: tag.label,
        });
      }
    }
    for (const [tid, tag] of prevTags) {
      if (!nextTags.has(tid)) {
        changes.push({ field: 'Photo tag', kind: 'removed', before: tag.label });
      }
    }
  }

  // Row highlights
  if (!deepEqual(prev.highlights || [], next.highlights || [])) {
    const prevLabels = (prev.highlights || []).map((h) => h.label);
    const nextLabels = (next.highlights || []).map((h) => h.label);
    const prevSet = new Set(prevLabels);
    const nextSet = new Set(nextLabels);
    for (const label of nextLabels) {
      if (!prevSet.has(label)) {
        changes.push({ field: 'Row highlight', kind: 'added', after: label });
      }
    }
    for (const label of prevLabels) {
      if (!nextSet.has(label)) {
        changes.push({ field: 'Row highlight', kind: 'removed', before: label });
      }
    }
    if (
      changes.filter((c) => c.field === 'Row highlight').length === 0 &&
      prevLabels.length === nextLabels.length
    ) {
      changes.push({
        field: 'Row highlight',
        kind: 'changed',
        before: 'Previous highlight region',
        after: 'Updated highlight region',
      });
    }
  }

  return changes;
}

function summarizeFieldChanges(changes: ChangeLogDetail[], fallback: string): string {
  if (changes.length === 0) return fallback;
  const fields = [...new Set(changes.map((c) => c.field))];
  if (fields.length === 1) {
    const first = changes[0];
    if (first.kind === 'added') return `Added ${first.field.toLowerCase()}`;
    if (first.kind === 'removed') return `Removed ${first.field.toLowerCase()}`;
    return `Updated ${first.field.toLowerCase()}`;
  }
  if (fields.length === 2) {
    return `Updated ${fields[0].toLowerCase()} and ${fields[1].toLowerCase()}`;
  }
  return `Updated ${fields[0].toLowerCase()}, ${fields[1].toLowerCase()}, and ${fields.length - 2} more`;
}

function describeNewPersonRelationship(personId: string, next: FamilyTreeData): string | null {
  const person = next.people[personId];
  if (!person) return null;

  for (const fid of person.familyAsChildIds) {
    const fam = next.families[fid];
    if (!fam) continue;
    const parents = [
      fam.husbandId ? next.people[fam.husbandId]?.fullName : undefined,
      fam.wifeId ? next.people[fam.wifeId]?.fullName : undefined,
    ].filter(Boolean);
    if (parents.length > 0) return `Added as child of ${parents.join(' & ')}`;
  }

  for (const fid of person.familyAsSpouseIds) {
    const fam = next.families[fid];
    if (!fam) continue;
    const spouseId = fam.husbandId === personId ? fam.wifeId : fam.husbandId;
    if (spouseId && next.people[spouseId]) {
      return `Added as spouse of ${next.people[spouseId].fullName}`;
    }
    if (fam.childIds.length > 0) {
      const child = next.people[fam.childIds[0]];
      if (child) {
        const role = fam.husbandId === personId ? 'father' : 'mother';
        return `Added as ${role} of ${child.fullName}`;
      }
    }
  }

  return null;
}

export function createMediaUploadLogEntry(
  item: MediaItem,
  rawAuthor: string,
  timestamp = new Date().toISOString(),
): ChangeLogEntry | null {
  const author = normalizeContributorName(rawAuthor);
  if (!author) return null;
  const kindLabel =
    item.type === 'VIDEO' ? 'video' : item.type === 'DOCUMENT' ? 'document' : 'photo';
  return {
    id: makeEntryId(timestamp, 0),
    timestamp,
    author,
    action: 'uploaded',
    entityKind: 'media',
    entityId: item.id,
    title: item.title || item.filename,
    summary: `Uploaded ${kindLabel} (${item.filename})`,
  };
}

/**
 * Compares `prev` and `next` snapshots, stamps `addedBy` / `changedBy` attribution
 * onto created or modified records, and appends structured `ChangeLogEntry` items
 * to `next.changeLog`.
 *
 * Returns `next` unchanged when `author` is empty or no entity records changed.
 */
export function recordTreeChanges(
  prev: FamilyTreeData,
  next: FamilyTreeData,
  rawAuthor: string,
  timestamp = new Date().toISOString(),
): FamilyTreeData {
  const author = normalizeContributorName(rawAuthor);
  if (!author) return next;

  const nowDate = new Date(timestamp);
  const gedDate = todayGedcomDate(Number.isNaN(nowDate.getTime()) ? new Date() : nowDate);

  const entries: ChangeLogEntry[] = [];
  const addedPersonIds = new Set<string>();
  const removedPersonIds = new Set<string>();

  let nextPeople = next.people;
  let peopleCloned = false;
  const ensurePeople = () => {
    if (!peopleCloned) {
      nextPeople = { ...next.people };
      peopleCloned = true;
    }
    return nextPeople;
  };

  let nextFamilies = next.families;
  let familiesCloned = false;
  const ensureFamilies = () => {
    if (!familiesCloned) {
      nextFamilies = { ...next.families };
      familiesCloned = true;
    }
    return nextFamilies;
  };

  let nextSources = next.sources;
  let sourcesCloned = false;
  const ensureSources = () => {
    if (!sourcesCloned) {
      nextSources = { ...next.sources };
      sourcesCloned = true;
    }
    return nextSources;
  };

  let nextMedia = next.media;
  let mediaCloned = false;
  const ensureMedia = () => {
    if (!mediaCloned) {
      nextMedia = { ...next.media };
      mediaCloned = true;
    }
    return nextMedia;
  };

  // 1. People added & edited
  for (const [id, cur] of Object.entries(next.people)) {
    const before = prev.people[id];
    if (!before) {
      addedPersonIds.add(id);
      ensurePeople()[id] = {
        ...cur,
        addedBy: cur.addedBy || author,
        changedBy: author,
        changedDate: cur.changedDate || gedDate,
      };
      const changes: ChangeLogDetail[] = [];
      const birthStr = formatEventSummary(cur.birth);
      const deathStr = formatEventSummary(cur.death);
      if (birthStr) changes.push({ field: 'Birth', kind: 'added', after: birthStr });
      if (deathStr) changes.push({ field: 'Death', kind: 'added', after: deathStr });
      if (trimOrUndef(cur.nickname)) {
        changes.push({ field: 'Nickname', kind: 'added', after: cur.nickname!.trim() });
      }
      entries.push({
        id: makeEntryId(timestamp, entries.length),
        timestamp,
        author,
        action: 'added',
        entityKind: 'person',
        entityId: id,
        personId: id,
        title: cur.fullName,
        summary: describeNewPersonRelationship(id, next) || 'Added to tree',
        ...(changes.length > 0 ? { changes } : {}),
      });
      continue;
    }

    const changes = diffPersonFields(before, cur, next);
    if (changes.length > 0) {
      ensurePeople()[id] = {
        ...cur,
        changedBy: author,
        changedDate: cur.changedDate || gedDate,
      };
      entries.push({
        id: makeEntryId(timestamp, entries.length),
        timestamp,
        author,
        action: 'edited',
        entityKind: 'person',
        entityId: id,
        personId: id,
        title: cur.fullName,
        summary: summarizeFieldChanges(changes, 'Updated person record'),
        changes,
      });
    }
  }

  // 2. People removed
  for (const [id, before] of Object.entries(prev.people)) {
    if (next.people[id]) continue;
    removedPersonIds.add(id);
    entries.push({
      id: makeEntryId(timestamp, entries.length),
      timestamp,
      author,
      action: 'removed',
      entityKind: 'person',
      entityId: id,
      title: before.fullName,
      summary: 'Removed person from tree',
    });
  }

  // 3. Families added & edited (skip redundant family-link entries already explained by newly added or deleted people)
  for (const [fid, curFam] of Object.entries(next.families)) {
    const beforeFam = prev.families[fid];
    if (!beforeFam) {
      ensureFamilies()[fid] = {
        ...curFam,
        changedBy: author,
        changedDate: gedDate,
      };

      const involvesNewPerson =
        (curFam.husbandId && addedPersonIds.has(curFam.husbandId)) ||
        (curFam.wifeId && addedPersonIds.has(curFam.wifeId)) ||
        curFam.childIds.some((cid) => addedPersonIds.has(cid));
      const marriageStr = formatEventSummary(curFam.marriage);

      if (!involvesNewPerson || marriageStr) {
        const changes: ChangeLogDetail[] = [];
        if (marriageStr) changes.push({ field: 'Marriage', kind: 'added', after: marriageStr });
        if (!involvesNewPerson && curFam.childIds.length > 0) {
          changes.push({
            field: 'Children',
            kind: 'added',
            after: curFam.childIds.map((cid) => personName(cid, next, prev)).join(', '),
          });
        }
        entries.push({
          id: makeEntryId(timestamp, entries.length),
          timestamp,
          author,
          action: 'added',
          entityKind: 'family',
          entityId: fid,
          personId: primaryPersonForFamily(curFam, next),
          title: familyTitle(curFam, next, prev),
          summary: marriageStr ? 'Recorded marriage details' : 'Linked family relationship',
          ...(changes.length > 0 ? { changes } : {}),
        });
      }
      continue;
    }

    const rawChanges = diffFamilyFields(beforeFam, curFam, next, prev);
    // Filter out member links that are pure side effects of creating or deleting a person in the same commit
    const filteredChanges = rawChanges.filter((ch) => {
      if (ch.field === 'Husband') {
        if (ch.kind === 'added' && curFam.husbandId && addedPersonIds.has(curFam.husbandId)) return false;
        if (ch.kind === 'removed' && beforeFam.husbandId && removedPersonIds.has(beforeFam.husbandId)) return false;
      }
      if (ch.field === 'Wife') {
        if (ch.kind === 'added' && curFam.wifeId && addedPersonIds.has(curFam.wifeId)) return false;
        if (ch.kind === 'removed' && beforeFam.wifeId && removedPersonIds.has(beforeFam.wifeId)) return false;
      }
      if (ch.field === 'Child') {
        if (
          ch.kind === 'added' &&
          curFam.childIds.some(
            (cid) => addedPersonIds.has(cid) && personName(cid, next, prev) === ch.after,
          )
        ) {
          return false;
        }
        if (
          ch.kind === 'removed' &&
          beforeFam.childIds.some(
            (cid) => removedPersonIds.has(cid) && personName(cid, next, prev) === ch.before,
          )
        ) {
          return false;
        }
      }
      return true;
    });

    if (rawChanges.length > 0) {
      ensureFamilies()[fid] = {
        ...curFam,
        changedBy: author,
        changedDate: gedDate,
      };
    }

    if (filteredChanges.length > 0) {
      entries.push({
        id: makeEntryId(timestamp, entries.length),
        timestamp,
        author,
        action: 'edited',
        entityKind: 'family',
        entityId: fid,
        personId: primaryPersonForFamily(curFam, next),
        title: familyTitle(curFam, next, prev),
        summary: summarizeFieldChanges(filteredChanges, 'Updated family details'),
        changes: filteredChanges,
      });
    }
  }

  // 4. Sources added, edited, removed
  for (const [sid, curSrc] of Object.entries(next.sources)) {
    const beforeSrc = prev.sources[sid];
    if (!beforeSrc) {
      ensureSources()[sid] = { ...curSrc, changedBy: author };
      entries.push({
        id: makeEntryId(timestamp, entries.length),
        timestamp,
        author,
        action: 'added',
        entityKind: 'source',
        entityId: sid,
        title: curSrc.abbr || curSrc.title || sid,
        summary: 'Added source record',
      });
      continue;
    }
    const changes = diffSourceFields(beforeSrc, curSrc);
    if (changes.length > 0) {
      ensureSources()[sid] = { ...curSrc, changedBy: author };
      entries.push({
        id: makeEntryId(timestamp, entries.length),
        timestamp,
        author,
        action: 'edited',
        entityKind: 'source',
        entityId: sid,
        title: curSrc.abbr || curSrc.title || sid,
        summary: summarizeFieldChanges(changes, 'Updated source record'),
        changes,
      });
    }
  }

  for (const [sid, beforeSrc] of Object.entries(prev.sources)) {
    if (next.sources[sid]) continue;
    entries.push({
      id: makeEntryId(timestamp, entries.length),
      timestamp,
      author,
      action: 'removed',
      entityKind: 'source',
      entityId: sid,
      title: beforeSrc.abbr || beforeSrc.title || sid,
      summary: 'Removed source record',
    });
  }

  // 5. Media edits (tags, row highlights, metadata)
  for (const [mid, curMedia] of Object.entries(next.media)) {
    const beforeMedia = prev.media[mid];
    if (!beforeMedia) continue; // Uploads are logged by the upload endpoint
    const changes = diffMediaFields(beforeMedia, curMedia);
    if (changes.length > 0) {
      ensureMedia()[mid] = { ...curMedia, changedBy: author };
      entries.push({
        id: makeEntryId(timestamp, entries.length),
        timestamp,
        author,
        action: 'edited',
        entityKind: 'media',
        entityId: mid,
        title: curMedia.title || curMedia.filename,
        summary: summarizeFieldChanges(changes, 'Updated media details'),
        changes,
      });
    }
  }

  if (entries.length === 0) {
    return next;
  }

  const baseLog = next.changeLog ?? prev.changeLog ?? [];
  return {
    ...next,
    people: nextPeople,
    families: nextFamilies,
    sources: nextSources,
    media: nextMedia,
    changeLog: [...baseLog, ...entries],
  };
}

export interface ContributorSummary {
  author: string;
  total: number;
  lastActive: string;
}

export function summarizeContributors(changeLog?: ChangeLogEntry[]): ContributorSummary[] {
  if (!changeLog || changeLog.length === 0) return [];
  const byAuthor = new Map<string, ContributorSummary>();
  for (const entry of changeLog) {
    const name = normalizeContributorName(entry.author);
    if (!name) continue;
    const prev = byAuthor.get(name);
    if (!prev) {
      byAuthor.set(name, { author: name, total: 1, lastActive: entry.timestamp });
    } else {
      prev.total += 1;
      if (entry.timestamp > prev.lastActive) prev.lastActive = entry.timestamp;
    }
  }
  return [...byAuthor.values()].sort(
    (a, b) => b.total - a.total || b.lastActive.localeCompare(a.lastActive),
  );
}
