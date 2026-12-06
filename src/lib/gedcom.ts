import type {
  Citation,
  CustomEvent,
  DeathDetail,
  EventDetail,
  Family,
  FamilyTreeData,
  MediaItem,
  MediaRef,
  Person,
  PersonNote,
  RepositoryRecord,
  ResidenceEvent,
  Sex,
  SourceRecord,
  SourceTemplateField,
  WebTag,
} from '../types/familyTree.ts';
import { getNoteBody, getNoteTitle, toPersonNote } from './noteFormat.ts';

export interface GedcomNode {
  level: number;
  xref?: string;
  tag: string;
  value: string;
  children: GedcomNode[];
  line: number;
}

export interface MediaResolverResult {
  file: string;
  filename: string;
  missing: boolean;
  sizeBytes?: number;
}

export interface UnpackOptions {
  sourceFileName?: string;
  mediaFiles?: Map<string, number>; // filename -> sizeBytes
  title?: string;
}

const GUID_SUFFIX_RE = /\s+\([0-9A-Fa-f]{16,40}\)(?=\.[^.]+$)/;

export function stripXref(raw?: string): string {
  if (!raw) return '';
  return raw.replace(/^@|@$/g, '').trim();
}

export function cleanText(raw: string): string {
  return raw
    .replace(/<line\s*\/>/gi, '\n')
    .replace(/\r\n/g, '\n')
    .trim();
}

/**
 * Join a GEDCOM node's value with any child CONC / CONT lines.
 */
export function readNodeText(node: GedcomNode): string {
  let out = node.value;
  for (const child of node.children) {
    if (child.tag === 'CONC') {
      out += child.value;
    } else if (child.tag === 'CONT') {
      out += '\n' + child.value;
    }
  }
  return cleanText(out);
}

/**
 * Parse GEDCOM 5.5.1 text into a hierarchical list of top-level records.
 */
export function parseGedcomNodes(text: string): GedcomNode[] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/);
  const roots: GedcomNode[] = [];
  const stack: GedcomNode[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (!rawLine.trim()) continue;
    const match = rawLine.match(/^(\d+)\s+(?:(@[^@]+@)\s+)?([A-Z0-9_]+)(?:\s(.*))?$/);
    if (!match) continue;
    const level = Number(match[1]);
    const xref = match[2] ? stripXref(match[2]) : undefined;
    const tag = match[3];
    const value = match[4] ?? '';
    const node: GedcomNode = { level, xref, tag, value, children: [], line: i + 1 };

    if (level === 0) {
      roots.push(node);
      stack.length = 0;
      stack.push(node);
    } else {
      while (stack.length > level) {
        stack.pop();
      }
      const parent = stack[stack.length - 1];
      if (parent) {
        parent.children.push(node);
      }
      stack.push(node);
    }
  }

  return roots;
}

/**
 * Resolve any GEDCOM FILE path (e.g. /Users/bryan/Documents/Johnson_media/foo.jpg or Windows path)
 * to ./media/<actualFilename>, matching exact name, case-insensitive name, or GUID-stripped name.
 */
export function resolveMediaPath(
  rawPath: string,
  mediaFiles?: Map<string, number>,
): MediaResolverResult {
  const normalized = rawPath.replace(/\\/g, '/').trim();
  const baseName = normalized.split('/').pop() || normalized;

  if (!mediaFiles || mediaFiles.size === 0) {
    return {
      file: `./media/${baseName}`,
      filename: baseName,
      missing: false,
    };
  }

  // 1. Exact match
  if (mediaFiles.has(baseName)) {
    return {
      file: `./media/${baseName}`,
      filename: baseName,
      missing: false,
      sizeBytes: mediaFiles.get(baseName),
    };
  }

  // Build lookup helpers lazily? Small list (<500), fast scan
  const lowerTarget = baseName.toLowerCase();
  for (const [name, size] of mediaFiles.entries()) {
    if (name.toLowerCase() === lowerTarget) {
      return {
        file: `./media/${name}`,
        filename: name,
        missing: false,
        sizeBytes: size,
      };
    }
  }

  // 2. RootsMagic GUID-suffixed filename fallback, e.g. "Hodges Bible record (F3577...).htm" -> "Hodges Bible record.htm"
  const stripped = baseName.replace(GUID_SUFFIX_RE, '');
  if (stripped !== baseName) {
    if (mediaFiles.has(stripped)) {
      return {
        file: `./media/${stripped}`,
        filename: stripped,
        missing: false,
        sizeBytes: mediaFiles.get(stripped),
      };
    }
    const lowerStripped = stripped.toLowerCase();
    for (const [name, size] of mediaFiles.entries()) {
      if (name.toLowerCase() === lowerStripped) {
        return {
          file: `./media/${name}`,
          filename: name,
          missing: false,
          sizeBytes: size,
        };
      }
    }
  }

  return {
    file: `./media/${baseName}`,
    filename: baseName,
    missing: true,
  };
}

function getChild(node: GedcomNode, tag: string): GedcomNode | undefined {
  return node.children.find((c) => c.tag === tag);
}

function getChildren(node: GedcomNode, tag: string): GedcomNode[] {
  return node.children.filter((c) => c.tag === tag);
}

export function formatFullName(givenName: string, surname: string): string {
  const parts = [givenName.trim(), surname.trim()].filter(Boolean);
  return parts.join(' ').replace(/\s+/g, ' ') || 'Unknown';
}

function quoteMatchingSpan(text: string, nick: string): string | null {
  const tokens = text.split(/\s+/).filter(Boolean);
  const nickTokens = nick.split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || nickTokens.length === 0 || nickTokens.length > tokens.length) {
    return null;
  }

  const nickLower = nickTokens.join(' ').toLowerCase();
  for (let i = 0; i <= tokens.length - nickTokens.length; i++) {
    const sliceText = tokens.slice(i, i + nickTokens.length).join(' ');
    const stripped = sliceText.replace(/^["“]+|["”]+$/g, '');
    if (stripped.toLowerCase() === nickLower) {
      const next = [...tokens];
      next.splice(i, nickTokens.length, `"${stripped}"`);
      return next.join(' ');
    }
  }
  return null;
}

export function formatDisplayName(
  person: Pick<Person, 'givenName' | 'surname' | 'fullName' | 'nickname'>,
): string {
  const rawNick = person.nickname?.replace(/\s+/g, ' ').trim();
  if (!rawNick) return person.fullName;

  const cleanNick = rawNick.replace(/^["“]+|["”]+$/g, '').trim();
  if (!cleanNick) return person.fullName;

  const given = person.givenName.trim();
  const surname = person.surname.trim();

  if (!given && !surname) {
    const full = person.fullName.trim();
    if (!full || full.toLowerCase() === 'unknown') return `"${cleanNick}"`;
    const quotedFull = quoteMatchingSpan(full, cleanNick);
    return quotedFull ?? `${full} "${cleanNick}"`;
  }

  if (given) {
    const quotedGiven = quoteMatchingSpan(given, cleanNick);
    if (quotedGiven !== null) {
      return surname ? `${quotedGiven} ${surname}` : quotedGiven;
    }
  }

  return [given, `"${cleanNick}"`, surname].filter(Boolean).join(' ');
}

function parseGedcomName(nameNode?: GedcomNode): {
  givenName: string;
  surname: string;
  fullName: string;
  nickname?: string;
} {
  if (!nameNode) {
    return { givenName: '', surname: '', fullName: 'Unknown' };
  }
  const raw = nameNode.value.trim();
  const givnNode = getChild(nameNode, 'GIVN');
  const surnNode = getChild(nameNode, 'SURN');
  const nickNode = getChild(nameNode, 'NICK');

  let givenName = givnNode ? givnNode.value.trim() : '';
  let surname = surnNode ? surnNode.value.trim() : '';
  const nickname = nickNode ? nickNode.value.replace(/\s+/g, ' ').trim() || undefined : undefined;

  if (!givenName && !surname && raw) {
    const match = raw.match(/^(.*?)\/([^/]*)\/(.*)$/);
    if (match) {
      givenName = `${match[1].trim()} ${match[3].trim()}`.trim();
      surname = match[2].trim();
    } else {
      givenName = raw;
    }
  }

  givenName = givenName.replace(/\s+/g, ' ').trim();
  surname = surname.replace(/\s+/g, ' ').trim();

  return {
    givenName,
    surname,
    fullName: formatFullName(givenName, surname),
    ...(nickname ? { nickname } : {}),
  };
}

/**
 * Unpack GEDCOM text into a normalized FamilyTreeData structure with deduplicated ./media catalog.
 */
export function unpackGedcom(gedcomText: string, options: UnpackOptions = {}): FamilyTreeData {
  const records = parseGedcomNodes(gedcomText);
  const mediaFiles = options.mediaFiles;

  const people: Record<string, Person> = {};
  const families: Record<string, Family> = {};
  const sources: Record<string, SourceRecord> = {};
  const repositories: Record<string, RepositoryRecord> = {};
  const media: Record<string, MediaItem> = {};
  const mediaIdByFile = new Map<string, string>();
  let nextMediaNum = 1;
  let unresolvedMediaRefs = 0;

  let gedcomVersion = '5.5.1';
  let charset = 'UTF-8';
  let sourceSoftware: string | undefined;
  let sourceFile = options.sourceFileName || 'family-tree.ged';

  function registerMediaFromObje(objeNode: GedcomNode): MediaRef | undefined {
    const fileNode = getChild(objeNode, 'FILE');
    if (!fileNode || !fileNode.value.trim()) return undefined;

    const rawPath = fileNode.value.trim();
    const resolved = resolveMediaPath(rawPath, mediaFiles);
    if (resolved.missing) {
      unresolvedMediaRefs += 1;
    }

    const form = (getChild(objeNode, 'FORM')?.value.trim() || resolved.filename.split('.').pop() || '').toLowerCase();
    const type = getChild(objeNode, '_TYPE')?.value.trim() || (form === 'htm' || form === 'html' || form === 'pdf' ? 'DOCUMENT' : 'PHOTO');
    const titleNode = getChild(objeNode, 'TITL');
    const title = titleNode ? readNodeText(titleNode) : '';
    const date = getChild(objeNode, '_DATE')?.value.trim() || undefined;
    const noteNode = getChild(objeNode, 'NOTE');
    const note = noteNode ? readNodeText(noteNode) : undefined;
    const isPrimary = getChild(objeNode, '_PRIM')?.value.trim().toUpperCase() === 'Y';
    const scrapbook = getChild(objeNode, '_SCBK')?.value.trim().toUpperCase() === 'Y';

    let mediaId = mediaIdByFile.get(resolved.file);
    if (!mediaId) {
      mediaId = `M${nextMediaNum++}`;
      mediaIdByFile.set(resolved.file, mediaId);
      const fallbackTitle = resolved.filename.replace(/\.[^.]+$/, '');
      media[mediaId] = {
        id: mediaId,
        file: resolved.file,
        filename: resolved.filename,
        format: form,
        type,
        title: title || fallbackTitle,
        ...(date ? { date } : {}),
        ...(note ? { note } : {}),
        ...(resolved.sizeBytes !== undefined ? { sizeBytes: resolved.sizeBytes } : {}),
        ...(resolved.missing ? { missing: true } : {}),
        originalPaths: rawPath !== resolved.file ? [rawPath] : [],
      };
    } else {
      const existing = media[mediaId];
      if (title && existing.title === existing.filename.replace(/\.[^.]+$/, '')) {
        existing.title = title;
      }
      if (date && !existing.date) existing.date = date;
      if (note && !existing.note) existing.note = note;
      if (rawPath !== resolved.file && existing.originalPaths && !existing.originalPaths.includes(rawPath)) {
        existing.originalPaths.push(rawPath);
      }
    }

    const ref: MediaRef = { mediaId };
    if (title) ref.title = title;
    if (date) ref.date = date;
    if (note) ref.note = note;
    if (isPrimary) ref.isPrimary = true;
    if (scrapbook) ref.scrapbook = true;
    return ref;
  }

  function parseCitations(parentNode: GedcomNode): Citation[] {
    const out: Citation[] = [];
    for (const sourNode of getChildren(parentNode, 'SOUR')) {
      const sourceId = stripXref(sourNode.value);
      if (!sourceId) continue;

      const pageNode = getChild(sourNode, 'PAGE');
      const page = pageNode ? readNodeText(pageNode) : undefined;
      const nameNode = getChild(sourNode, 'NAME');
      const name = nameNode ? readNodeText(nameNode) : undefined;
      const noteNode = getChild(sourNode, 'NOTE');
      const note = noteNode ? readNodeText(noteNode) : undefined;

      let text: string | undefined;
      const dataNode = getChild(sourNode, 'DATA');
      if (dataNode) {
        const textNode = getChild(dataNode, 'TEXT');
        if (textNode) {
          const parsedText = readNodeText(textNode);
          if (parsedText) text = parsedText;
        }
      }

      const webTags: WebTag[] = [];
      for (const wt of getChildren(sourNode, '_WEBTAG')) {
        const url = getChild(wt, 'URL')?.value.trim();
        if (url) {
          const wtName = getChild(wt, 'NAME')?.value.trim();
          webTags.push(wtName ? { name: wtName, url } : { url });
        }
      }

      const mediaRefs: MediaRef[] = [];
      for (const obje of getChildren(sourNode, 'OBJE')) {
        const ref = registerMediaFromObje(obje);
        if (ref) mediaRefs.push(ref);
      }

      const citation: Citation = { sourceId };
      if (page) citation.page = page;
      if (name && name !== page) citation.name = name;
      if (text) citation.text = text;
      if (note) citation.note = note;
      if (webTags.length > 0) citation.webTags = webTags;
      if (mediaRefs.length > 0) citation.mediaRefs = mediaRefs;
      out.push(citation);
    }
    return out;
  }

  function parseEventDetail(evNode: GedcomNode): EventDetail {
    const date = getChild(evNode, 'DATE')?.value.trim() || undefined;
    const place = getChild(evNode, 'PLAC')?.value.trim() || undefined;
    const cause = getChild(evNode, 'CAUS')?.value.trim() || undefined;
    const citations = parseCitations(evNode);
    const mediaRefs: MediaRef[] = [];
    for (const obje of getChildren(evNode, 'OBJE')) {
      const ref = registerMediaFromObje(obje);
      if (ref) mediaRefs.push(ref);
    }

    const detail: EventDetail = {};
    if (date) detail.date = date;
    if (place) detail.place = place;
    if (cause) detail.cause = cause;
    if (citations.length > 0) detail.citations = citations;
    if (mediaRefs.length > 0) detail.mediaRefs = mediaRefs;
    return detail;
  }

  // First pass: HEAD, REPO, SOUR, INDI, FAM
  for (const rec of records) {
    if (rec.tag === 'HEAD') {
      const gedc = getChild(rec, 'GEDC');
      if (gedc) {
        gedcomVersion = getChild(gedc, 'VERS')?.value.trim() || gedcomVersion;
      }
      charset = getChild(rec, 'CHAR')?.value.trim() || charset;
      const sour = getChild(rec, 'SOUR');
      if (sour) {
        sourceSoftware = getChild(sour, 'NAME')?.value.trim() || sour.value.trim() || undefined;
      }
      const headFile = getChild(rec, 'FILE')?.value.trim();
      if (headFile && !options.sourceFileName) {
        sourceFile = headFile;
      }
    } else if (rec.tag === 'REPO' && rec.xref) {
      const name = getChild(rec, 'NAME')?.value.trim() || rec.xref;
      const addrNode = getChild(rec, 'ADDR');
      const address = addrNode ? readNodeText(addrNode) : undefined;
      const addrNote = addrNode ? getChild(addrNode, 'NOTE') : undefined;
      const note = addrNote ? readNodeText(addrNote) : undefined;
      repositories[rec.xref] = {
        id: rec.xref,
        name,
        ...(address ? { address } : {}),
        ...(note ? { note } : {}),
      };
    } else if (rec.tag === 'SOUR' && rec.xref) {
      const abbrNode = getChild(rec, 'ABBR');
      const titlNode = getChild(rec, 'TITL');
      const subqNode = getChild(rec, '_SUBQ');
      const biblNode = getChild(rec, '_BIBL');
      const textNode = getChild(rec, 'TEXT');
      const refnNode = getChild(rec, 'REFN');
      const repoNode = getChild(rec, 'REPO');
      const tmpltNode = getChild(rec, '_TMPLT');

      let templateId: string | undefined;
      let templateFields: SourceTemplateField[] | undefined;
      if (tmpltNode) {
        templateId = getChild(tmpltNode, 'TID')?.value.trim() || undefined;
        const fields: SourceTemplateField[] = [];
        for (const f of getChildren(tmpltNode, 'FIELD')) {
          const fname = getChild(f, 'NAME')?.value.trim();
          const fvalNode = getChild(f, 'VALUE');
          const fval = fvalNode ? readNodeText(fvalNode) : '';
          if (fname && fval) {
            fields.push({ name: fname, value: fval });
          }
        }
        if (fields.length > 0) templateFields = fields;
      }

      const abbr = abbrNode ? readNodeText(abbrNode) : '';
      const title = titlNode ? readNodeText(titlNode) : abbr || rec.xref;
      const shortTitle = subqNode ? readNodeText(subqNode) : undefined;
      const bibliography = biblNode ? readNodeText(biblNode) : undefined;
      const text = textNode ? readNodeText(textNode) : undefined;
      const refn = refnNode ? readNodeText(refnNode) : undefined;
      const repositoryId = repoNode ? stripXref(repoNode.value) : undefined;

      sources[rec.xref] = {
        id: rec.xref,
        abbr: abbr || title,
        title,
        ...(shortTitle ? { shortTitle } : {}),
        ...(bibliography ? { bibliography } : {}),
        ...(text ? { text } : {}),
        ...(refn ? { refn } : {}),
        ...(repositoryId ? { repositoryId } : {}),
        ...(templateId ? { templateId } : {}),
        ...(templateFields ? { templateFields } : {}),
      };
    } else if (rec.tag === 'INDI' && rec.xref) {
      const nameNode = getChild(rec, 'NAME');
      const { givenName, surname, fullName, nickname } = parseGedcomName(nameNode);
      const nameCitations = nameNode ? parseCitations(nameNode) : [];

      const sexRaw = getChild(rec, 'SEX')?.value.trim().toUpperCase();
      const sex: Sex = sexRaw === 'M' || sexRaw === 'F' ? sexRaw : 'U';

      const birtNode = getChild(rec, 'BIRT');
      const birth = birtNode ? parseEventDetail(birtNode) : undefined;

      const deatNode = getChild(rec, 'DEAT');
      let death: DeathDetail | undefined;
      if (deatNode) {
        const detail = parseEventDetail(deatNode);
        death = {
          deceased: true,
          ...detail,
        };
      }

      const buriNode = getChild(rec, 'BURI');
      const burial = buriNode ? parseEventDetail(buriNode) : undefined;

      const residences: ResidenceEvent[] = getChildren(rec, 'RESI').map((r) => parseEventDetail(r));

      const events: CustomEvent[] = getChildren(rec, 'EVEN').map((ev) => {
        const detail = parseEventDetail(ev);
        const type = getChild(ev, 'TYPE')?.value.trim() || 'Event';
        const description = readNodeText(ev) || undefined;
        return {
          type,
          ...(description ? { description } : {}),
          ...(detail.date ? { date: detail.date } : {}),
          ...(detail.place ? { place: detail.place } : {}),
          ...(detail.citations ? { citations: detail.citations } : {}),
        };
      });

      const notes = getChildren(rec, 'NOTE')
        .map((n) => {
          const body = readNodeText(n);
          const title = getChild(n, '_TITL')?.value.trim() || getChild(n, 'TITL')?.value.trim() || '';
          return toPersonNote(title, body);
        })
        .filter((n): n is PersonNote => n !== null);

      const citations = parseCitations(rec);

      const directMedia: MediaRef[] = [];
      for (const obje of getChildren(rec, 'OBJE')) {
        const ref = registerMediaFromObje(obje);
        if (ref) directMedia.push(ref);
      }

      const familyAsSpouseIds = getChildren(rec, 'FAMS')
        .map((n) => stripXref(n.value))
        .filter(Boolean);
      const familyAsChildIds = getChildren(rec, 'FAMC')
        .map((n) => stripXref(n.value))
        .filter(Boolean);

      const uid = getChild(rec, '_UID')?.value.trim() || undefined;
      const amtid = getChild(rec, '_AMTID')?.value.trim() || undefined;
      const chanNode = getChild(rec, 'CHAN');
      const changedDate = chanNode ? getChild(chanNode, 'DATE')?.value.trim() || undefined : undefined;

      people[rec.xref] = {
        id: rec.xref,
        givenName,
        surname,
        fullName,
        ...(nickname ? { nickname } : {}),
        sex,
        ...(birth ? { birth } : {}),
        ...(death ? { death } : {}),
        ...(burial ? { burial } : {}),
        residences,
        events,
        notes,
        nameCitations,
        citations,
        media: directMedia,
        familyAsSpouseIds,
        familyAsChildIds,
        ...(uid ? { uid } : {}),
        ...(amtid ? { amtid } : {}),
        ...(changedDate ? { changedDate } : {}),
      };
    } else if (rec.tag === 'FAM' && rec.xref) {
      const husbandId = stripXref(getChild(rec, 'HUSB')?.value) || undefined;
      const wifeId = stripXref(getChild(rec, 'WIFE')?.value) || undefined;
      const childIds = getChildren(rec, 'CHIL')
        .map((c) => stripXref(c.value))
        .filter(Boolean);
      const marrNode = getChild(rec, 'MARR');
      const marriage = marrNode ? parseEventDetail(marrNode) : undefined;
      const divNode = getChild(rec, 'DIV');
      const divorce = divNode ? parseEventDetail(divNode) : undefined;

      families[rec.xref] = {
        id: rec.xref,
        ...(husbandId ? { husbandId } : {}),
        ...(wifeId ? { wifeId } : {}),
        childIds,
        ...(marriage ? { marriage } : {}),
        ...(divorce ? { divorce } : {}),
      };
    }
  }

  // Register any unreferenced files that exist in ./media so nothing in ./media is hidden
  if (mediaFiles) {
    for (const [filename, sizeBytes] of [...mediaFiles.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const file = `./media/${filename}`;
      if (!mediaIdByFile.has(file)) {
        const mediaId = `M${nextMediaNum++}`;
        mediaIdByFile.set(file, mediaId);
        const format = (filename.split('.').pop() || '').toLowerCase();
        const type = format === 'htm' || format === 'html' || format === 'pdf' ? 'DOCUMENT' : 'PHOTO';
        media[mediaId] = {
          id: mediaId,
          file,
          filename,
          format,
          type,
          title: filename.replace(/\.[^.]+$/, ''),
          sizeBytes,
        };
      }
    }
  }

  const now = new Date().toISOString();
  const rootPersonId = people['I1'] ? 'I1' : Object.keys(people)[0] || '';

  return {
    meta: {
      title: options.title || `${sourceFile.replace(/\.ged$/i, '')} Family Tree`,
      sourceFile,
      rootPersonId,
      gedcomVersion,
      charset,
      sourceSoftware,
      unpackedAt: now,
      updatedAt: now,
      mediaDir: './media',
      stats: {
        peopleCount: Object.keys(people).length,
        familiesCount: Object.keys(families).length,
        sourcesCount: Object.keys(sources).length,
        repositoriesCount: Object.keys(repositories).length,
        mediaCount: Object.keys(media).length,
        unresolvedMediaRefs,
      },
    },
    people,
    families,
    sources,
    repositories,
    media,
  };
}

// ============================================================================
// GEDCOM 5.5.1 Serializer (exports clean GEDCOM with ./media/ links)
// ============================================================================

function pushMultiline(lines: string[], level: number, tag: string, value: string): void {
  const parts = value.replace(/\r\n/g, '\n').split('\n');
  parts.forEach((part, idx) => {
    const currentTag = idx === 0 ? tag : 'CONT';
    const currentLevel = idx === 0 ? level : level + 1;
    // Wrap long lines with CONC at 200 chars to stay GEDCOM 5.5.1 compliant
    if (part.length <= 200) {
      lines.push(part ? `${currentLevel} ${currentTag} ${part}` : `${currentLevel} ${currentTag}`);
    } else {
      let offset = 0;
      while (offset < part.length) {
        const chunk = part.slice(offset, offset + 200);
        if (offset === 0) {
          lines.push(`${currentLevel} ${currentTag} ${chunk}`);
        } else {
          lines.push(`${level + 1} CONC ${chunk}`);
        }
        offset += 200;
      }
    }
  });
}

export interface PackGedcomOptions {
  /** Override leading `./media/` prefix on OBJE FILE paths (e.g. `media/` inside a GEDZIP archive). */
  mediaPathPrefix?: string;
}

function formatGedcomMediaPath(item: MediaItem, mediaPathPrefix?: string): string {
  if (!mediaPathPrefix) return item.file;
  const rel = item.file.replace(/^\.\/media\//, '').replace(/^media\//, '');
  return `${mediaPathPrefix}${rel}`;
}

function pushMediaRef(
  lines: string[],
  level: number,
  ref: MediaRef,
  mediaCatalog: Record<string, MediaItem>,
  mediaPathPrefix?: string,
): void {
  const item = mediaCatalog[ref.mediaId];
  if (!item) return;
  lines.push(`${level} OBJE`);
  lines.push(`${level + 1} FILE ${formatGedcomMediaPath(item, mediaPathPrefix)}`);
  if (item.format) lines.push(`${level + 1} FORM ${item.format}`);
  const title = ref.title || item.title;
  if (title) lines.push(`${level + 1} TITL ${title}`);
  const date = ref.date || item.date;
  if (date) lines.push(`${level + 1} _DATE ${date}`);
  const note = ref.note || item.note;
  if (note) pushMultiline(lines, level + 1, 'NOTE', note);
  if (item.type) lines.push(`${level + 1} _TYPE ${item.type}`);
  lines.push(`${level + 1} _SCBK ${ref.scrapbook ? 'Y' : 'N'}`);
  lines.push(`${level + 1} _PRIM ${ref.isPrimary ? 'Y' : 'N'}`);
}

function pushCitations(
  lines: string[],
  level: number,
  citations: Citation[] | undefined,
  mediaCatalog: Record<string, MediaItem>,
  mediaPathPrefix?: string,
): void {
  if (!citations) return;
  for (const c of citations) {
    lines.push(`${level} SOUR @${c.sourceId}@`);
    if (c.page) pushMultiline(lines, level + 1, 'PAGE', c.page);
    if (c.name) pushMultiline(lines, level + 1, 'NAME', c.name);
    if (c.note) pushMultiline(lines, level + 1, 'NOTE', c.note);
    if (c.text) {
      lines.push(`${level + 1} DATA`);
      pushMultiline(lines, level + 2, 'TEXT', c.text);
    }
    if (c.webTags) {
      for (const wt of c.webTags) {
        lines.push(`${level + 1} _WEBTAG`);
        if (wt.name) lines.push(`${level + 2} NAME ${wt.name}`);
        lines.push(`${level + 2} URL ${wt.url}`);
      }
    }
    if (c.mediaRefs) {
      for (const m of c.mediaRefs) {
        pushMediaRef(lines, level + 1, m, mediaCatalog, mediaPathPrefix);
      }
    }
  }
}

function pushEvent(
  lines: string[],
  tag: string,
  ev: EventDetail,
  mediaCatalog: Record<string, MediaItem>,
  flagY = false,
  mediaPathPrefix?: string,
): void {
  const hasDetail = Boolean(ev.date || ev.place || ev.cause || ev.citations?.length || ev.mediaRefs?.length);
  lines.push(flagY && !hasDetail ? `1 ${tag} Y` : `1 ${tag}`);
  if (ev.date) lines.push(`2 DATE ${ev.date}`);
  if (ev.place) lines.push(`2 PLAC ${ev.place}`);
  if (ev.cause) lines.push(`2 CAUS ${ev.cause}`);
  if (ev.mediaRefs) {
    for (const m of ev.mediaRefs) {
      pushMediaRef(lines, 2, m, mediaCatalog, mediaPathPrefix);
    }
  }
  pushCitations(lines, 2, ev.citations, mediaCatalog, mediaPathPrefix);
}

function sortByNumericId(a: string, b: string): number {
  const na = Number(a.replace(/^\D+/, ''));
  const nb = Number(b.replace(/^\D+/, ''));
  if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
  return a.localeCompare(b);
}

export function packGedcom(data: FamilyTreeData, options: PackGedcomOptions = {}): string {
  const mediaPathPrefix = options.mediaPathPrefix;
  const lines: string[] = [];
  const today = new Date();
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const gedDate = `${today.getDate()} ${months[today.getMonth()]} ${today.getFullYear()}`;

  lines.push('0 HEAD');
  lines.push('1 SOUR FamilyTreeApp');
  lines.push(`2 NAME ${data.meta.title || 'Family Tree'} Editor`);
  lines.push(`1 DATE ${gedDate}`);
  lines.push(`1 FILE ${data.meta.sourceFile || 'family-tree.ged'}`);
  lines.push('1 GEDC');
  lines.push(`2 VERS ${data.meta.gedcomVersion || '5.5.1'}`);
  lines.push('2 FORM LINEAGE-LINKED');
  lines.push('1 CHAR UTF-8');

  const personIds = Object.keys(data.people).sort(sortByNumericId);
  for (const id of personIds) {
    const p = data.people[id];
    lines.push(`0 @${p.id}@ INDI`);
    const gedName = `${p.givenName} /${p.surname}/`.trim();
    lines.push(`1 NAME ${gedName}`);
    if (p.givenName) lines.push(`2 GIVN ${p.givenName}`);
    if (p.surname) lines.push(`2 SURN ${p.surname}`);
    if (p.nickname) lines.push(`2 NICK ${p.nickname}`);
    pushCitations(lines, 2, p.nameCitations, data.media, mediaPathPrefix);

    if (p.sex && p.sex !== 'U') lines.push(`1 SEX ${p.sex}`);
    if (p.uid) lines.push(`1 _UID ${p.uid}`);
    if (p.amtid) lines.push(`1 _AMTID ${p.amtid}`);
    if (p.changedDate) {
      lines.push('1 CHAN');
      lines.push(`2 DATE ${p.changedDate}`);
    }

    if (p.birth) pushEvent(lines, 'BIRT', p.birth, data.media, false, mediaPathPrefix);
    if (p.death?.deceased) pushEvent(lines, 'DEAT', p.death, data.media, true, mediaPathPrefix);
    if (p.burial) pushEvent(lines, 'BURI', p.burial, data.media, false, mediaPathPrefix);

    for (const resi of p.residences) {
      pushEvent(lines, 'RESI', resi, data.media, false, mediaPathPrefix);
    }

    for (const ev of p.events) {
      lines.push(ev.description ? `1 EVEN ${ev.description}` : '1 EVEN');
      if (ev.type) lines.push(`2 TYPE ${ev.type}`);
      if (ev.date) lines.push(`2 DATE ${ev.date}`);
      if (ev.place) lines.push(`2 PLAC ${ev.place}`);
      pushCitations(lines, 2, ev.citations, data.media, mediaPathPrefix);
    }

    for (const note of p.notes) {
      const title = getNoteTitle(note);
      const body = getNoteBody(note);
      pushMultiline(lines, 1, 'NOTE', body);
      if (title) lines.push(`2 _TITL ${title}`);
    }

    pushCitations(lines, 1, p.citations, data.media, mediaPathPrefix);

    for (const m of p.media) {
      pushMediaRef(lines, 1, m, data.media, mediaPathPrefix);
    }

    for (const famId of p.familyAsSpouseIds) {
      lines.push(`1 FAMS @${famId}@`);
    }
    for (const famId of p.familyAsChildIds) {
      lines.push(`1 FAMC @${famId}@`);
    }
  }

  const famIds = Object.keys(data.families).sort(sortByNumericId);
  for (const id of famIds) {
    const f = data.families[id];
    lines.push(`0 @${f.id}@ FAM`);
    if (f.husbandId) lines.push(`1 HUSB @${f.husbandId}@`);
    if (f.wifeId) lines.push(`1 WIFE @${f.wifeId}@`);
    for (const childId of f.childIds) {
      lines.push(`1 CHIL @${childId}@`);
    }
    if (f.marriage) {
      pushEvent(lines, 'MARR', f.marriage, data.media, false, mediaPathPrefix);
    }
    if (f.divorce) {
      pushEvent(lines, 'DIV', f.divorce, data.media, true, mediaPathPrefix);
    }
  }

  const sourIds = Object.keys(data.sources).sort(sortByNumericId);
  for (const id of sourIds) {
    const s = data.sources[id];
    lines.push(`0 @${s.id}@ SOUR`);
    if (s.abbr) pushMultiline(lines, 1, 'ABBR', s.abbr);
    if (s.title) pushMultiline(lines, 1, 'TITL', s.title);
    if (s.shortTitle) pushMultiline(lines, 1, '_SUBQ', s.shortTitle);
    if (s.bibliography) pushMultiline(lines, 1, '_BIBL', s.bibliography);
    if (s.text) pushMultiline(lines, 1, 'TEXT', s.text);
    if (s.refn) lines.push(`1 REFN ${s.refn}`);
    if (s.repositoryId) lines.push(`1 REPO @${s.repositoryId}@`);
  }

  const repoIds = Object.keys(data.repositories).sort(sortByNumericId);
  for (const id of repoIds) {
    const r = data.repositories[id];
    lines.push(`0 @${r.id}@ REPO`);
    lines.push(`1 NAME ${r.name}`);
    if (r.address) {
      lines.push(`1 ADDR ${r.address}`);
      if (r.note) lines.push(`2 NOTE ${r.note}`);
    }
  }

  lines.push('0 TRLR');
  return lines.join('\n') + '\n';
}
