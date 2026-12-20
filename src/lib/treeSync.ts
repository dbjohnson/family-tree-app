import type {
  ChangeLogEntry,
  Citation,
  EventDetail,
  Family,
  FamilyTreeData,
  MediaItem,
  MediaPersonTag,
  MediaRef,
  Person,
  PersonNote,
  RepositoryRecord,
  ResearchArchiveEntry,
  SourceRecord,
} from '../types/familyTree.ts';
import { noteMergeKey } from './noteFormat.ts';

export type SyncCollection = 'people' | 'families' | 'sources' | 'repositories' | 'media';
export type ConflictResolution = 'abort' | 'remote' | 'local';

export interface MergeConflict {
  collection: SyncCollection;
  id: string;
  label: string;
  field: string;
  baseValue: unknown;
  localValue: unknown;
  remoteValue: unknown;
}

export interface RemappedId {
  collection: SyncCollection;
  from: string;
  to: string;
  label: string;
}

export interface MergeSummary {
  remoteChanged: boolean;
  localChanged: boolean;
  added: Record<SyncCollection, string[]>;
  updated: Record<SyncCollection, string[]>;
  deleted: Record<SyncCollection, string[]>;
  remapped: RemappedId[];
  details: string[];
}

export interface MergeResult {
  merged: FamilyTreeData;
  conflicts: MergeConflict[];
  summary: MergeSummary;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a === b;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a).filter((k) => a[k] !== undefined);
    const bKeys = Object.keys(b).filter((k) => b[k] !== undefined);
    if (aKeys.length !== bKeys.length) return false;
    for (const k of aKeys) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function recordLabel(collection: SyncCollection, id: string, rec: unknown): string {
  if (isPlainObject(rec)) {
    if (collection === 'people' && typeof rec.fullName === 'string' && rec.fullName) {
      return `${id} (${rec.fullName})`;
    }
    if ((collection === 'media' || collection === 'sources') && typeof rec.title === 'string' && rec.title) {
      return `${id} (${rec.title})`;
    }
    if (collection === 'repositories' && typeof rec.name === 'string' && rec.name) {
      return `${id} (${rec.name})`;
    }
  }
  return id;
}

function nextFreeId(prefix: string, usedIds: Set<string>): string {
  let max = 0;
  for (const id of usedIds) {
    if (!id.startsWith(prefix)) continue;
    const n = Number(id.slice(prefix.length));
    if (!Number.isNaN(n) && n > max) max = n;
  }
  let candidate = `${prefix}${max + 1}`;
  while (usedIds.has(candidate)) {
    max += 1;
    candidate = `${prefix}${max + 1}`;
  }
  usedIds.add(candidate);
  return candidate;
}

const COLLECTION_PREFIX: Record<SyncCollection, string> = {
  people: 'I',
  families: 'F',
  sources: 'S',
  repositories: 'R',
  media: 'M',
};

interface IdMaps {
  people: Map<string, string>;
  families: Map<string, string>;
  sources: Map<string, string>;
  repositories: Map<string, string>;
  media: Map<string, string>;
}

function mapId(map: Map<string, string>, id: string | undefined): string | undefined {
  if (!id) return id;
  return map.get(id) ?? id;
}

function remapMediaRefs(refs: MediaRef[] | undefined, maps: IdMaps): MediaRef[] | undefined {
  if (!refs) return refs;
  return refs.map((r) => ({ ...r, mediaId: maps.media.get(r.mediaId) ?? r.mediaId }));
}

function remapCitations(cites: Citation[] | undefined, maps: IdMaps): Citation[] | undefined {
  if (!cites) return cites;
  return cites.map((c) => ({
    ...c,
    sourceId: maps.sources.get(c.sourceId) ?? c.sourceId,
    ...(c.mediaRefs ? { mediaRefs: remapMediaRefs(c.mediaRefs, maps) } : {}),
  }));
}

function remapEvent<T extends EventDetail | undefined>(ev: T, maps: IdMaps): T {
  if (!ev) return ev;
  return {
    ...ev,
    ...(ev.citations ? { citations: remapCitations(ev.citations, maps) } : {}),
    ...(ev.mediaRefs ? { mediaRefs: remapMediaRefs(ev.mediaRefs, maps) } : {}),
  };
}

function applyRemapToTree(tree: FamilyTreeData, maps: IdMaps): FamilyTreeData {
  const hasAny =
    maps.people.size > 0 ||
    maps.families.size > 0 ||
    maps.sources.size > 0 ||
    maps.repositories.size > 0 ||
    maps.media.size > 0;
  if (!hasAny) return tree;

  const people: Record<string, Person> = {};
  for (const [id, p] of Object.entries(tree.people)) {
    const nextId = maps.people.get(id) ?? id;
    people[nextId] = {
      ...p,
      id: nextId,
      birth: remapEvent(p.birth, maps),
      death: remapEvent(p.death, maps),
      burial: remapEvent(p.burial, maps),
      residences: p.residences.map((r) => ({
        ...r,
        ...(r.citations ? { citations: remapCitations(r.citations, maps) } : {}),
        ...(r.mediaRefs ? { mediaRefs: remapMediaRefs(r.mediaRefs, maps) } : {}),
      })),
      events: p.events.map((ev) => ({
        ...ev,
        ...(ev.citations ? { citations: remapCitations(ev.citations, maps) } : {}),
      })),
      nameCitations: remapCitations(p.nameCitations, maps) ?? [],
      citations: remapCitations(p.citations, maps) ?? [],
      media: remapMediaRefs(p.media, maps) ?? [],
      familyAsSpouseIds: p.familyAsSpouseIds.map((fid) => maps.families.get(fid) ?? fid),
      familyAsChildIds: p.familyAsChildIds.map((fid) => maps.families.get(fid) ?? fid),
    };
  }

  const families: Record<string, Family> = {};
  for (const [id, f] of Object.entries(tree.families)) {
    const nextId = maps.families.get(id) ?? id;
    families[nextId] = {
      ...f,
      id: nextId,
      ...(f.husbandId ? { husbandId: mapId(maps.people, f.husbandId) } : {}),
      ...(f.wifeId ? { wifeId: mapId(maps.people, f.wifeId) } : {}),
      childIds: f.childIds.map((cid) => maps.people.get(cid) ?? cid),
      marriage: remapEvent(f.marriage, maps),
      ...(f.divorce ? { divorce: remapEvent(f.divorce, maps) } : {}),
    };
  }

  const sources: Record<string, SourceRecord> = {};
  for (const [id, s] of Object.entries(tree.sources)) {
    const nextId = maps.sources.get(id) ?? id;
    sources[nextId] = {
      ...s,
      id: nextId,
      ...(s.repositoryId ? { repositoryId: mapId(maps.repositories, s.repositoryId) } : {}),
    };
  }

  const repositories: Record<string, RepositoryRecord> = {};
  for (const [id, r] of Object.entries(tree.repositories)) {
    const nextId = maps.repositories.get(id) ?? id;
    repositories[nextId] = { ...r, id: nextId };
  }

  const media: Record<string, MediaItem> = {};
  for (const [id, m] of Object.entries(tree.media)) {
    const nextId = maps.media.get(id) ?? id;
    media[nextId] = {
      ...m,
      id: nextId,
      ...(m.highlights
        ? {
            highlights: m.highlights.map((h) => ({
              ...h,
              ...(h.personId ? { personId: mapId(maps.people, h.personId) } : {}),
              ...(h.personIds
                ? { personIds: h.personIds.map((pid) => maps.people.get(pid) ?? pid) }
                : {}),
            })),
          }
        : {}),
      ...(m.tags
        ? {
            tags: m.tags.map((t) => ({
              ...t,
              ...(t.personId ? { personId: mapId(maps.people, t.personId) } : {}),
            })),
          }
        : {}),
    };
  }

  const remappedChangeLog = tree.changeLog?.map((entry) => {
    const nextEntityId =
      entry.entityKind === 'person'
        ? maps.people.get(entry.entityId) ?? entry.entityId
        : entry.entityKind === 'family'
          ? maps.families.get(entry.entityId) ?? entry.entityId
          : entry.entityKind === 'media'
            ? maps.media.get(entry.entityId) ?? entry.entityId
            : maps.sources.get(entry.entityId) ?? entry.entityId;
    return {
      ...entry,
      entityId: nextEntityId,
      ...(entry.personId ? { personId: maps.people.get(entry.personId) ?? entry.personId } : {}),
    };
  });

  return {
    ...tree,
    meta: {
      ...tree.meta,
      rootPersonId: maps.people.get(tree.meta.rootPersonId) ?? tree.meta.rootPersonId,
    },
    people,
    families,
    sources,
    repositories,
    media,
    ...(remappedChangeLog ? { changeLog: remappedChangeLog } : {}),
  };
}

function mergeNoteArray(
  base: PersonNote[] | undefined,
  local: PersonNote[],
  remote: PersonNote[],
): PersonNote[] {
  const baseKeys = new Set((base ?? []).map(noteMergeKey));
  const localKeys = new Set(local.map(noteMergeKey));
  const remoteKeys = new Set(remote.map(noteMergeKey));

  const out: PersonNote[] = [];
  const seen = new Set<string>();
  const push = (val: PersonNote) => {
    const key = noteMergeKey(val);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clone(val));
    }
  };

  for (const item of local) {
    const key = noteMergeKey(item);
    if (remoteKeys.has(key) || !baseKeys.has(key)) {
      push(item);
    }
  }
  for (const item of remote) {
    const key = noteMergeKey(item);
    if (!localKeys.has(key) && !baseKeys.has(key)) {
      push(item);
    }
  }
  return out;
}

function mergeStringArray(base: string[] | undefined, local: string[], remote: string[]): string[] {
  const baseSet = new Set(base ?? []);
  const localSet = new Set(local);
  const remoteSet = new Set(remote);

  const out: string[] = [];
  const seen = new Set<string>();
  const push = (val: string) => {
    if (!seen.has(val)) {
      seen.add(val);
      out.push(val);
    }
  };

  for (const item of local) {
    // Keep if still present on remote OR newly added locally
    if (remoteSet.has(item) || !baseSet.has(item)) {
      push(item);
    }
  }
  for (const item of remote) {
    // Append items newly added remotely
    if (!baseSet.has(item) && !localSet.has(item)) {
      push(item);
    }
  }
  return out;
}

function mergeMediaRefs(
  base: MediaRef[] | undefined,
  local: MediaRef[],
  remote: MediaRef[],
  conflictResolution: ConflictResolution,
  onConflict: (field: string, b: unknown, l: unknown, r: unknown) => void,
): MediaRef[] {
  const baseById = new Map((base ?? []).map((m) => [m.mediaId, m]));
  const localById = new Map(local.map((m) => [m.mediaId, m]));
  const remoteById = new Map(remote.map((m) => [m.mediaId, m]));

  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const list of [local, remote]) {
    for (const ref of list) {
      if (!seen.has(ref.mediaId)) {
        seen.add(ref.mediaId);
        orderedIds.push(ref.mediaId);
      }
    }
  }

  const out: MediaRef[] = [];
  for (const mediaId of orderedIds) {
    const b = baseById.get(mediaId);
    const l = localById.get(mediaId);
    const r = remoteById.get(mediaId);

    if (l && !r) {
      if (!b) {
        out.push(clone(l)); // added locally
      } else if (!deepEqual(b, l)) {
        onConflict(`media[${mediaId}]`, b, l, undefined);
        if (conflictResolution === 'local') out.push(clone(l));
      }
      continue;
    }
    if (r && !l) {
      if (!b) {
        out.push(clone(r)); // added remotely
      } else if (!deepEqual(b, r)) {
        onConflict(`media[${mediaId}]`, b, undefined, r);
        if (conflictResolution === 'remote') out.push(clone(r));
      }
      continue;
    }
    if (l && r) {
      if (deepEqual(l, r)) {
        out.push(clone(l));
      } else if (b && deepEqual(b, l)) {
        out.push(clone(r));
      } else if (b && deepEqual(b, r)) {
        out.push(clone(l));
      } else {
        // Merge individual fields of MediaRef (e.g. crop vs isPrimary)
        const mergedRef: Record<string, unknown> = { mediaId };
        const keys = new Set([
          ...Object.keys(b ?? {}),
          ...Object.keys(l),
          ...Object.keys(r),
        ]);
        keys.delete('mediaId');
        for (const k of keys) {
          const bv = (b as unknown as Record<string, unknown> | undefined)?.[k];
          const lv = (l as unknown as Record<string, unknown>)[k];
          const rv = (r as unknown as Record<string, unknown>)[k];
          if (deepEqual(lv, rv)) {
            if (lv !== undefined) mergedRef[k] = clone(lv);
          } else if (b && deepEqual(bv, lv)) {
            if (rv !== undefined) mergedRef[k] = clone(rv);
          } else if (b && deepEqual(bv, rv)) {
            if (lv !== undefined) mergedRef[k] = clone(lv);
          } else {
            onConflict(`media[${mediaId}].${k}`, bv, lv, rv);
            const chosen = conflictResolution === 'remote' ? rv : lv;
            if (chosen !== undefined) mergedRef[k] = clone(chosen);
          }
        }
        out.push(mergedRef as unknown as MediaRef);
      }
    }
  }
  return out;
}

function mergeMediaTags(
  base: MediaPersonTag[] | undefined,
  local: MediaPersonTag[],
  remote: MediaPersonTag[],
  conflictResolution: ConflictResolution,
  onConflict: (subField: string, b: unknown, l: unknown, r: unknown) => void,
): MediaPersonTag[] {
  const keyOf = (t: MediaPersonTag) => (t.personId ? `person:${t.personId}` : `id:${t.id}`);
  const baseByKey = new Map((base ?? []).map((t) => [keyOf(t), t]));
  const localByKey = new Map(local.map((t) => [keyOf(t), t]));
  const remoteByKey = new Map(remote.map((t) => [keyOf(t), t]));

  const orderedKeys: string[] = [];
  for (const t of [...local, ...remote]) {
    const k = keyOf(t);
    if (!orderedKeys.includes(k)) orderedKeys.push(k);
  }

  const out: MediaPersonTag[] = [];
  for (const k of orderedKeys) {
    const b = baseByKey.get(k);
    const l = localByKey.get(k);
    const r = remoteByKey.get(k);

    if (l && !r) {
      if (!b) {
        out.push(clone(l));
      } else if (!deepEqual(b, l)) {
        onConflict(`tags[${k}]`, b, l, undefined);
        if (conflictResolution === 'local') out.push(clone(l));
      }
      continue;
    }
    if (r && !l) {
      if (!b) {
        out.push(clone(r));
      } else if (!deepEqual(b, r)) {
        onConflict(`tags[${k}]`, b, undefined, r);
        if (conflictResolution === 'remote') out.push(clone(r));
      }
      continue;
    }
    if (l && r) {
      if (deepEqual(l, r)) {
        out.push(clone(l));
      } else if (b && deepEqual(b, l)) {
        out.push(clone(r));
      } else if (b && deepEqual(b, r)) {
        out.push(clone(l));
      } else {
        onConflict(`tags[${k}]`, b, l, r);
        out.push(clone(conflictResolution === 'remote' ? r : l));
      }
    }
  }
  return out;
}

function mergeRecord(
  collection: SyncCollection,
  id: string,
  baseRec: Record<string, unknown> | undefined,
  localRec: Record<string, unknown>,
  remoteRec: Record<string, unknown>,
  conflictResolution: ConflictResolution,
  conflicts: MergeConflict[],
): { value: Record<string, unknown>; changedFields: string[] } {
  const keys = new Set([
    ...Object.keys(baseRec ?? {}),
    ...Object.keys(localRec),
    ...Object.keys(remoteRec),
  ]);
  const out: Record<string, unknown> = {};
  const changedFields: string[] = [];
  const label = recordLabel(collection, id, remoteRec);

  for (const field of keys) {
    const bv = baseRec?.[field];
    const lv = localRec[field];
    const rv = remoteRec[field];

    if (
      field === 'changedDate' ||
      field === 'changedBy' ||
      field === 'addedBy' ||
      field === 'uploadedBy' ||
      field === 'uploadedAt'
    ) {
      const chosen = rv ?? lv;
      if (chosen !== undefined) out[field] = clone(chosen);
      continue;
    }

    if (deepEqual(lv, rv)) {
      if (lv !== undefined) out[field] = clone(lv);
      continue;
    }

    if (baseRec && deepEqual(bv, lv)) {
      if (rv !== undefined) out[field] = clone(rv);
      changedFields.push(field);
      continue;
    }

    if (baseRec && deepEqual(bv, rv)) {
      if (lv !== undefined) out[field] = clone(lv);
      continue;
    }

    // Smart array merges for common genealogy list fields
    if (collection === 'people' && field === 'notes' && Array.isArray(lv) && Array.isArray(rv)) {
      out[field] = mergeNoteArray(
        Array.isArray(bv) ? (bv as PersonNote[]) : undefined,
        lv as PersonNote[],
        rv as PersonNote[],
      );
      if (!deepEqual(lv, out[field])) changedFields.push(field);
      continue;
    }

    if (
      collection === 'people' &&
      (field === 'familyAsSpouseIds' || field === 'familyAsChildIds') &&
      Array.isArray(lv) &&
      Array.isArray(rv)
    ) {
      out[field] = mergeStringArray(
        Array.isArray(bv) ? (bv as string[]) : undefined,
        lv as string[],
        rv as string[],
      );
      if (!deepEqual(lv, out[field])) changedFields.push(field);
      continue;
    }

    if (collection === 'families' && field === 'childIds' && Array.isArray(lv) && Array.isArray(rv)) {
      out[field] = mergeStringArray(
        Array.isArray(bv) ? (bv as string[]) : undefined,
        lv as string[],
        rv as string[],
      );
      if (!deepEqual(lv, out[field])) changedFields.push(field);
      continue;
    }

    if (collection === 'people' && field === 'media' && Array.isArray(lv) && Array.isArray(rv)) {
      out[field] = mergeMediaRefs(
        Array.isArray(bv) ? (bv as MediaRef[]) : undefined,
        lv as MediaRef[],
        rv as MediaRef[],
        conflictResolution,
        (subField, sb, sl, sr) => {
          conflicts.push({
            collection,
            id,
            label,
            field: subField,
            baseValue: sb,
            localValue: sl,
            remoteValue: sr,
          });
        },
      );
      if (!deepEqual(lv, out[field])) changedFields.push(field);
      continue;
    }

    if (collection === 'media' && field === 'tags' && (Array.isArray(lv) || Array.isArray(rv))) {
      const mergedTags = mergeMediaTags(
        Array.isArray(bv) ? (bv as MediaPersonTag[]) : undefined,
        Array.isArray(lv) ? (lv as MediaPersonTag[]) : [],
        Array.isArray(rv) ? (rv as MediaPersonTag[]) : [],
        conflictResolution,
        (subField, sb, sl, sr) => {
          conflicts.push({
            collection,
            id,
            label,
            field: subField,
            baseValue: sb,
            localValue: sl,
            remoteValue: sr,
          });
        },
      );
      if (mergedTags.length > 0) out[field] = mergedTags;
      if (!deepEqual(lv ?? [], mergedTags)) changedFields.push(field);
      continue;
    }

    conflicts.push({
      collection,
      id,
      label,
      field,
      baseValue: bv,
      localValue: lv,
      remoteValue: rv,
    });
    const chosen = conflictResolution === 'remote' ? rv : lv;
    if (chosen !== undefined) out[field] = clone(chosen);
    if (conflictResolution === 'remote') changedFields.push(field);
  }

  return { value: out, changedFields };
}

/**
 * Performs a 3-way merge of local and remote family tree snapshots against their last synced base.
 * Automatically remaps colliding newly-created record IDs from remote so neither side's additions
 * are lost, merges non-overlapping edits on the same person/family/media record, and surfaces
 * true same-field conflicts.
 */
export function mergeTrees(
  base: FamilyTreeData | null,
  local: FamilyTreeData,
  remoteRaw: FamilyTreeData,
  options: { conflictResolution?: ConflictResolution } = {},
): MergeResult {
  const conflictResolution = options.conflictResolution ?? 'abort';
  const conflicts: MergeConflict[] = [];
  const remapped: RemappedId[] = [];
  const details: string[] = [];

  // Step 1: Detect colliding newly-added IDs (not in base, present in both local and remote with different content)
  const maps: IdMaps = {
    people: new Map(),
    families: new Map(),
    sources: new Map(),
    repositories: new Map(),
    media: new Map(),
  };

  if (base) {
    const collections: SyncCollection[] = ['people', 'families', 'sources', 'repositories', 'media'];
    for (const col of collections) {
      const baseMap = base[col] as Record<string, unknown>;
      const localMap = local[col] as Record<string, unknown>;
      const remoteMap = remoteRaw[col] as Record<string, unknown>;
      const usedIds = new Set([...Object.keys(baseMap), ...Object.keys(localMap), ...Object.keys(remoteMap)]);

      for (const id of Object.keys(remoteMap)) {
        if (!baseMap[id] && localMap[id] && !deepEqual(localMap[id], remoteMap[id])) {
          const freshId = nextFreeId(COLLECTION_PREFIX[col], usedIds);
          maps[col].set(id, freshId);
          const lbl = recordLabel(col, id, remoteMap[id]);
          remapped.push({ collection: col, from: id, to: freshId, label: lbl });
          details.push(`Remapped colliding remote ${col} ${lbl} -> ${freshId}`);
        }
      }
    }
  }

  const remote = applyRemapToTree(clone(remoteRaw), maps);

  const emptyBuckets = (): Record<SyncCollection, string[]> => ({
    people: [],
    families: [],
    sources: [],
    repositories: [],
    media: [],
  });

  const added = emptyBuckets();
  const updated = emptyBuckets();
  const deleted = emptyBuckets();
  let remoteChanged = false;
  let localChanged = false;

  const mergeCollection = <T extends Record<string, unknown>>(
    col: SyncCollection,
    baseMap: Record<string, T> | undefined,
    localMap: Record<string, T>,
    remoteMap: Record<string, T>,
  ): Record<string, T> => {
    const out: Record<string, T> = {};
    const allIds = new Set([
      ...Object.keys(baseMap ?? {}),
      ...Object.keys(localMap),
      ...Object.keys(remoteMap),
    ]);

    for (const id of allIds) {
      const b = baseMap?.[id];
      const l = localMap[id];
      const r = remoteMap[id];

      if (b && !deepEqual(b, l)) localChanged = true;
      if (b && !deepEqual(b, r)) remoteChanged = true;
      if (!b && l) localChanged = true;
      if (!b && r) remoteChanged = true;

      // Both identical
      if (l && r && deepEqual(l, r)) {
        out[id] = clone(l);
        continue;
      }

      // Added locally only
      if (!b && l && !r) {
        out[id] = clone(l);
        continue;
      }

      // Added remotely only
      if (!b && !l && r) {
        out[id] = clone(r);
        added[col].push(id);
        details.push(`Added ${col}: ${recordLabel(col, id, r)}`);
        continue;
      }

      // Deleted on both sides
      if (b && !l && !r) {
        continue;
      }

      // Deleted remotely, kept locally
      if (b && l && !r) {
        if (deepEqual(b, l)) {
          deleted[col].push(id);
          details.push(`Deleted ${col}: ${recordLabel(col, id, b)}`);
        } else {
          conflicts.push({
            collection: col,
            id,
            label: recordLabel(col, id, l),
            field: '(record deleted remotely)',
            baseValue: b,
            localValue: l,
            remoteValue: undefined,
          });
          if (conflictResolution !== 'remote') {
            out[id] = clone(l);
          } else {
            deleted[col].push(id);
            details.push(`Deleted ${col}: ${recordLabel(col, id, b)}`);
          }
        }
        continue;
      }

      // Deleted locally, kept remotely
      if (b && !l && r) {
        if (deepEqual(b, r)) {
          // Keep deleted locally
        } else {
          conflicts.push({
            collection: col,
            id,
            label: recordLabel(col, id, r),
            field: '(record deleted locally)',
            baseValue: b,
            localValue: undefined,
            remoteValue: r,
          });
          if (conflictResolution === 'remote') {
            out[id] = clone(r);
            added[col].push(id);
            details.push(`Restored ${col} from remote: ${recordLabel(col, id, r)}`);
          }
        }
        continue;
      }

      // Present in both local and remote, with differences
      if (l && r) {
        if (b && deepEqual(b, l)) {
          out[id] = clone(r);
          updated[col].push(id);
          details.push(`Updated ${col}: ${recordLabel(col, id, r)}`);
        } else if (b && deepEqual(b, r)) {
          out[id] = clone(l);
        } else {
          const { value, changedFields } = mergeRecord(
            col,
            id,
            b,
            l,
            r,
            conflictResolution,
            conflicts,
          );
          out[id] = value as T;
          if (changedFields.length > 0) {
            updated[col].push(id);
            details.push(`Merged ${col}: ${recordLabel(col, id, value)} (${changedFields.join(', ')})`);
          }
        }
      }
    }

    return out;
  };

  const mergedPeople = mergeCollection(
    'people',
    base?.people as Record<string, Record<string, unknown>> | undefined,
    local.people as unknown as Record<string, Record<string, unknown>>,
    remote.people as unknown as Record<string, Record<string, unknown>>,
  ) as unknown as Record<string, Person>;

  const mergedFamilies = mergeCollection(
    'families',
    base?.families as Record<string, Record<string, unknown>> | undefined,
    local.families as unknown as Record<string, Record<string, unknown>>,
    remote.families as unknown as Record<string, Record<string, unknown>>,
  ) as unknown as Record<string, Family>;

  const mergedSources = mergeCollection(
    'sources',
    base?.sources as Record<string, Record<string, unknown>> | undefined,
    local.sources as unknown as Record<string, Record<string, unknown>>,
    remote.sources as unknown as Record<string, Record<string, unknown>>,
  ) as unknown as Record<string, SourceRecord>;

  const mergedRepositories = mergeCollection(
    'repositories',
    base?.repositories as Record<string, Record<string, unknown>> | undefined,
    local.repositories as unknown as Record<string, Record<string, unknown>>,
    remote.repositories as unknown as Record<string, Record<string, unknown>>,
  ) as unknown as Record<string, RepositoryRecord>;

  const mergedMedia = mergeCollection(
    'media',
    base?.media as Record<string, Record<string, unknown>> | undefined,
    local.media as unknown as Record<string, Record<string, unknown>>,
    remote.media as unknown as Record<string, Record<string, unknown>>,
  ) as unknown as Record<string, MediaItem>;

  // Preserve rootPersonId cleanly
  let rootPersonId = local.meta.rootPersonId;
  if (
    base &&
    local.meta.rootPersonId === base.meta.rootPersonId &&
    remote.meta.rootPersonId !== base.meta.rootPersonId &&
    mergedPeople[remote.meta.rootPersonId]
  ) {
    rootPersonId = remote.meta.rootPersonId;
    remoteChanged = true;
  }

  // Merge change logs chronologically as a deduplicated union by entry ID
  const localLog = local.changeLog ?? [];
  const remoteLog = remote.changeLog ?? [];
  let mergedChangeLog: ChangeLogEntry[] | undefined;
  if (localLog.length > 0 || remoteLog.length > 0) {
    const byId = new Map<string, ChangeLogEntry>();
    for (const entry of localLog) {
      byId.set(entry.id, clone(entry));
    }
    for (const entry of remoteLog) {
      if (!byId.has(entry.id)) {
        byId.set(entry.id, clone(entry));
        remoteChanged = true;
      }
    }
    mergedChangeLog = [...byId.values()].sort(
      (a, b) => a.timestamp.localeCompare(b.timestamp) || a.id.localeCompare(b.id),
    );
  }

  const localArchives = local.researchArchives ?? {};
  const remoteArchives = remote.researchArchives ?? {};
  let mergedResearchArchives: Record<string, ResearchArchiveEntry> | undefined;
  if (Object.keys(localArchives).length > 0 || Object.keys(remoteArchives).length > 0) {
    const combined: Record<string, ResearchArchiveEntry> = {};
    for (const [key, entry] of Object.entries(localArchives)) {
      combined[key] = clone(entry);
    }
    for (const [key, entry] of Object.entries(remoteArchives)) {
      const existing = combined[key];
      if (!existing || (entry.archivedAt || '') > (existing.archivedAt || '')) {
        combined[key] = clone(entry);
        remoteChanged = true;
      }
    }
    mergedResearchArchives = combined;
  }

  const merged: FamilyTreeData = {
    meta: {
      ...local.meta,
      rootPersonId,
      updatedAt: new Date().toISOString(),
      stats: {
        peopleCount: Object.keys(mergedPeople).length,
        familiesCount: Object.keys(mergedFamilies).length,
        sourcesCount: Object.keys(mergedSources).length,
        repositoriesCount: Object.keys(mergedRepositories).length,
        mediaCount: Object.keys(mergedMedia).length,
        unresolvedMediaRefs: Object.values(mergedMedia).filter((m) => m.missing).length,
      },
    },
    people: mergedPeople,
    families: mergedFamilies,
    sources: mergedSources,
    repositories: mergedRepositories,
    media: mergedMedia,
    ...(mergedChangeLog ? { changeLog: mergedChangeLog } : {}),
    ...(mergedResearchArchives ? { researchArchives: mergedResearchArchives } : {}),
  };

  // If there was no base snapshot, mark remoteChanged based on whether anything differed
  if (!base) {
    remoteChanged =
      Object.values(added).some((a) => a.length > 0) ||
      Object.values(updated).some((a) => a.length > 0) ||
      Object.values(deleted).some((a) => a.length > 0) ||
      conflicts.length > 0;
  }

  return {
    merged,
    conflicts,
    summary: {
      remoteChanged,
      localChanged,
      added,
      updated,
      deleted,
      remapped,
      details,
    },
  };
}
