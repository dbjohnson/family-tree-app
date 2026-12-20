export type Sex = 'M' | 'F' | 'U';

export interface WebTag {
  name?: string;
  url: string;
}

export interface MediaRef {
  mediaId: string;
  title?: string;
  date?: string;
  note?: string;
  isPrimary?: boolean;
  scrapbook?: boolean;
  crop?: MediaCrop;
}

export interface Citation {
  sourceId: string;
  page?: string;
  name?: string;
  text?: string;
  note?: string;
  webTags?: WebTag[];
  mediaRefs?: MediaRef[];
}

export interface EventDetail {
  date?: string;
  place?: string;
  cause?: string;
  citations?: Citation[];
  mediaRefs?: MediaRef[];
}

export interface DeathDetail extends EventDetail {
  deceased: boolean;
}

export interface ResidenceEvent {
  date?: string;
  place?: string;
  citations?: Citation[];
  mediaRefs?: MediaRef[];
}

export interface CustomEvent {
  type: string;
  description?: string;
  date?: string;
  place?: string;
  citations?: Citation[];
}

export interface PersonNoteObject {
  title?: string;
  body: string;
}

export type PersonNote = string | PersonNoteObject;

export interface Person {
  id: string;
  givenName: string;
  surname: string;
  fullName: string;
  nickname?: string;
  sex: Sex;
  birth?: EventDetail;
  death?: DeathDetail;
  burial?: EventDetail;
  residences: ResidenceEvent[];
  events: CustomEvent[];
  notes: PersonNote[];
  ancestorHistory?: string;
  nameCitations: Citation[];
  citations: Citation[];
  media: MediaRef[];
  familyAsSpouseIds: string[];
  familyAsChildIds: string[];
  uid?: string;
  amtid?: string;
  changedDate?: string;
  addedBy?: string;
  changedBy?: string;
}

export interface Family {
  id: string;
  husbandId?: string;
  wifeId?: string;
  childIds: string[];
  marriage?: EventDetail;
  divorce?: EventDetail;
  changedDate?: string;
  changedBy?: string;
}

export interface SourceTemplateField {
  name: string;
  value: string;
}

export interface SourceRecord {
  id: string;
  abbr: string;
  title: string;
  shortTitle?: string;
  bibliography?: string;
  text?: string;
  refn?: string;
  repositoryId?: string;
  templateId?: string;
  templateFields?: SourceTemplateField[];
  changedBy?: string;
}

export interface RepositoryRecord {
  id: string;
  name: string;
  address?: string;
  note?: string;
}

export interface MediaHighlight {
  personId?: string;
  personIds?: string[];
  label: string;
  yStartPct: number;
  yEndPct: number;
  xStartPct?: number;
  xEndPct?: number;
  lineStart?: number;
  lineEnd?: number;
}

export interface MediaPersonTag {
  id: string;
  /** Horizontal anchor as percentage of source image width (0-100). */
  xPct: number;
  /** Vertical anchor as percentage of source image height (0-100). */
  yPct: number;
  /** Linked person record ID in data.people, when tagged to a tree member. */
  personId?: string;
  /** Display label (synced with linked person name, or custom name if not in tree). */
  label: string;
}

export interface MediaCrop {
  /** Horizontal focal center as percentage of source image width (0-100). */
  x: number;
  /** Vertical focal center as percentage of source image height (0-100). */
  y: number;
  /** Zoom multiplier relative to fitting the image's shorter side to the thumbnail (1-8). */
  zoom: number;
  /** Natural width / height ratio of the source image for exact framing before load. */
  aspect?: number;
}

export interface MediaItem {
  id: string;
  file: string; // ./media/<filename> for local files, or remote/cached identifier for public records
  filename: string;
  format: string;
  type: 'PHOTO' | 'VIDEO' | 'DOCUMENT' | string;
  title: string;
  date?: string;
  note?: string;
  sizeBytes?: number;
  missing?: boolean;
  originalPaths?: string[];
  remoteUrl?: string; // Direct public image URL (downloaded & cached on server)
  sourceUrl?: string; // Human-browsable public archive / roll page URL (archive.org / archives.gov)
  sourceLabel?: string; // e.g. "Internet Archive: 1930 Census Roll 2245 (Page 7)"
  iconFile?: string; // Optional cropped face icon path (e.g. ./media/icons/I1-face.jpg) for avatars
  iconCrop?: MediaCrop; // Legacy fallback crop on the media item; per-person crops live on MediaRef.crop
  textFile?: string; // Optional extracted plain-text/HTML sidecar path (e.g. ./media/extracted/M50.txt) for PDF/DOC files
  highlights?: MediaHighlight[];
  tags?: MediaPersonTag[];
  uploadedBy?: string;
  uploadedAt?: string;
  changedBy?: string;
}

export type ChangeEntityKind = 'person' | 'family' | 'media' | 'source';

export type ChangeActionKind = 'added' | 'edited' | 'removed' | 'uploaded';

export interface ChangeLogDetail {
  field: string;
  kind: 'added' | 'changed' | 'removed';
  before?: string;
  after?: string;
}

export interface ChangeLogEntry {
  id: string;
  timestamp: string;
  author: string;
  action: ChangeActionKind;
  entityKind: ChangeEntityKind;
  entityId: string;
  personId?: string;
  title: string;
  summary: string;
  changes?: ChangeLogDetail[];
}

export interface TreeMeta {
  title: string;
  sourceFile: string;
  rootPersonId: string;
  gedcomVersion: string;
  charset: string;
  sourceSoftware?: string;
  unpackedAt: string;
  updatedAt: string;
  mediaDir: string;
  stats: {
    peopleCount: number;
    familiesCount: number;
    sourcesCount: number;
    repositoriesCount: number;
    mediaCount: number;
    unresolvedMediaRefs: number;
  };
}

export interface ResearchArchiveEntry {
  url: string;
  file: string; // e.g. ./media/web-archives/<slug>.html
  format: string; // html, pdf, txt, etc.
  title?: string;
  finalUrl?: string;
  archivedAt: string;
  sizeBytes?: number;
  captureSource?: 'live' | 'wayback' | 'browser';
  waybackUrl?: string;
  note?: string;
}

export interface FamilyTreeData {
  meta: TreeMeta;
  people: Record<string, Person>;
  families: Record<string, Family>;
  sources: Record<string, SourceRecord>;
  repositories: Record<string, RepositoryRecord>;
  media: Record<string, MediaItem>;
  changeLog?: ChangeLogEntry[];
  researchArchives?: Record<string, ResearchArchiveEntry>;
}
