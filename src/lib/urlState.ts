import type { FamilyTreeData } from '../types/familyTree.ts';
import type { HistoryBranchFilter } from './ancestorHistory.ts';
import type { GrandparentSlot } from './relationships.ts';
import type { TreeViewMode } from './treeLayout.ts';
import { getActiveFamilyContent } from './familyContent.ts';
import { getPersonSlug, resolvePersonFromParam } from './personLinks.ts';

export type ActiveSection = 'tree' | 'people' | 'data';
export type DataSubTab = 'overview' | 'media' | 'sources' | 'edits' | 'visitors' | 'gedcom';
export type DrawerTab = 'overview' | 'timeline' | 'media' | 'migration' | 'edit';
export type HistoryPrintLayout = 'continuous' | 'letter';
export type PeopleFilterKind = 'all' | 'living' | 'deceased' | 'has_media' | 'disconnected';
export type PeopleSortKey = 'name' | 'birth' | 'death';
export type MediaFilterKind = 'all' | 'photos' | 'videos' | 'documents';

export interface CanvasViewportState {
  zoom?: number | 'fit';
  center?: { x: number; y: number };
}

export interface ParsedUiState {
  rootPersonId?: string;
  focusPersonId?: string;
  selectedPersonId?: string | null;
  hasExplicitSelected: boolean;
  drawerTab: DrawerTab;
  historyPersonId: string | null;
  historyTrack: HistoryBranchFilter;
  historyPrintLayout: HistoryPrintLayout | null;
  mediaId: string | null;
  sourceId: string | null;
  section: ActiveSection;
  dataTab: DataSubTab;
  peopleSearch: string;
  peopleFilter: PeopleFilterKind;
  peopleSurname: string;
  peopleLine: GrandparentSlot | '';
  peopleSort: PeopleSortKey;
  peopleSortAsc: boolean;
  mediaKind: MediaFilterKind;
  mediaSearch: string;
  sourcesSearch: string;
  viewMode: TreeViewMode;
  ancestorDepth: number;
  descendantDepth: number;
  showSiblings: boolean;
  viewport: CanvasViewportState;
}

export interface LinkableUiState {
  section: ActiveSection;
  dataTab?: DataSubTab;
  rootPersonId: string;
  focusPersonId: string;
  selectedPersonId: string | null;
  drawerTab: DrawerTab;
  historyPersonId?: string | null;
  historyTrack?: HistoryBranchFilter;
  historyPrintLayout?: HistoryPrintLayout | null;
  mediaId?: string | null;
  sourceId?: string | null;
  peopleSearch?: string;
  peopleFilter?: PeopleFilterKind;
  peopleSurname?: string;
  peopleLine?: GrandparentSlot | '';
  peopleSort?: PeopleSortKey;
  peopleSortAsc?: boolean;
  mediaKind?: MediaFilterKind;
  mediaSearch?: string;
  sourcesSearch?: string;
  viewMode: TreeViewMode;
  ancestorDepth: number;
  descendantDepth: number;
  showSiblings?: boolean;
  viewport: CanvasViewportState;
}

export const DEFAULT_VIEW_MODE: TreeViewMode = 'horizontal';
export const DEFAULT_ANCESTOR_DEPTH = 4;
export const DEFAULT_DESCENDANT_DEPTH = 2;
export const DEFAULT_SHOW_SIBLINGS = true;
export const DEFAULT_ZOOM = 'fit' as const;
export const MIN_ZOOM = 0.18;
export const MAX_ZOOM = 2.2;

export function getDefaultDescendantDepth(): number {
  const raw = getActiveFamilyContent().config.defaultDescendantDepth;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(7, Math.max(0, Math.round(raw)));
  }
  return DEFAULT_DESCENDANT_DEPTH;
}

export function getDefaultRootPersonId(data: FamilyTreeData): string {
  const configured = getActiveFamilyContent().config.defaultRootPersonId?.trim();
  if (configured && data.people[configured]) {
    return configured;
  }
  if (data.meta.rootPersonId && data.people[data.meta.rootPersonId]) {
    return data.meta.rootPersonId;
  }
  return Object.keys(data.people)[0] || '';
}

const VALID_SECTIONS = new Set<ActiveSection>(['tree', 'people', 'data']);
const VALID_DATA_TABS = new Set<DataSubTab>(['overview', 'media', 'sources', 'edits', 'visitors', 'gedcom']);
const VALID_DRAWER_TABS = new Set<DrawerTab>(['overview', 'timeline', 'media', 'migration', 'edit']);
const VALID_HISTORY_TRACKS = new Set<HistoryBranchFilter>(['all', 'paternal', 'maternal']);
const VALID_PEOPLE_FILTERS = new Set<PeopleFilterKind>([
  'all',
  'living',
  'deceased',
  'has_media',
  'disconnected',
]);
const VALID_PEOPLE_SORTS = new Set<PeopleSortKey>(['name', 'birth', 'death']);
const VALID_GRANDPARENT_SLOTS = new Set<GrandparentSlot>([
  'paternal-grandfather',
  'paternal-grandmother',
  'maternal-grandfather',
  'maternal-grandmother',
]);
const VALID_MEDIA_KINDS = new Set<MediaFilterKind>(['all', 'photos', 'videos', 'documents']);

const MANAGED_QUERY_PARAMS = [
  'root',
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
  'layout',
  'view',
  'anc',
  'desc',
  'sib',
  'siblings',
  'zoom',
  'center',
] as const;

function resolveMediaFromParam(data: FamilyTreeData, rawParam: string | null): string | null {
  const raw = (rawParam || '').trim();
  if (!raw) return null;
  if (data.media[raw]) return raw;
  const upper = raw.toUpperCase();
  if (data.media[upper]) return upper;
  const lower = raw.toLowerCase();
  for (const id of Object.keys(data.media)) {
    if (id.toLowerCase() === lower) return id;
  }
  return null;
}

function resolveSourceFromParam(data: FamilyTreeData, rawParam: string | null): string | null {
  const raw = (rawParam || '').trim();
  if (!raw) return null;
  if (data.sources[raw]) return raw;
  const upper = raw.toUpperCase();
  if (data.sources[upper]) return upper;
  const lower = raw.toLowerCase();
  for (const id of Object.keys(data.sources)) {
    if (id.toLowerCase() === lower) return id;
  }
  return null;
}

function parseHistoryPrintLayout(params: URLSearchParams): HistoryPrintLayout | null {
  const raw = (
    params.get('print') ??
    params.get('printView') ??
    params.get('printLayout') ??
    ''
  )
    .trim()
    .toLowerCase();
  if (!raw || raw === '0' || raw === 'false' || raw === 'no' || raw === 'off') {
    return null;
  }
  if (raw === 'letter' || raw === 'pages' || raw === 'paginated' || raw === 'book') {
    return 'letter';
  }
  if (raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on' || raw === 'continuous') {
    return 'continuous';
  }
  return null;
}

function parseViewMode(raw: string | null): TreeViewMode {
  const val = (raw || '').trim().toLowerCase();
  if (val === 'horizontal' || val === 'horiz') return 'horizontal';
  if (val === 'vertical' || val === 'hourglass' || val === 'descendants') return 'vertical';
  if (
    val === 'icicle' ||
    val === 'partition' ||
    val === 'columns' ||
    val === 'miller' ||
    val === 'fan' ||
    val === 'radial'
  ) {
    return 'icicle';
  }
  if (val === 'outline' || val === 'list' || val === 'pedigree') return 'outline';
  return DEFAULT_VIEW_MODE;
}

function parseClampedInt(raw: string | null, min: number, max: number, fallback: number): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function parseBoolParam(raw: string | null, fallback: boolean): boolean {
  if (raw === null) return fallback;
  const val = raw.trim().toLowerCase();
  if (val === '0' || val === 'false' || val === 'no' || val === 'off') return false;
  if (val === '1' || val === 'true' || val === 'yes' || val === 'on') return true;
  return fallback;
}

function parseZoom(raw: string | null): number | 'fit' | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'fit') return 'fit';
  let num: number;
  if (trimmed.endsWith('%')) {
    num = Number.parseFloat(trimmed.slice(0, -1)) / 100;
  } else {
    num = Number.parseFloat(trimmed);
  }
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return Number(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, num)).toFixed(2));
}

function parseCenter(raw: string | null): { x: number; y: number } | undefined {
  if (!raw) return undefined;
  const parts = raw.split(',');
  if (parts.length !== 2) return undefined;
  const x = Number.parseFloat(parts[0]);
  const y = Number.parseFloat(parts[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  return { x: Math.round(x), y: Math.round(y) };
}

export function parseUiStateFromSearch(data: FamilyTreeData, search: string): ParsedUiState {
  const params = new URLSearchParams(search);

  const rootPersonId =
    resolvePersonFromParam(data, params.get('root') || params.get('person')) ?? undefined;
  const effectiveRootId = rootPersonId || getDefaultRootPersonId(data) || null;
  const focusPersonId = resolvePersonFromParam(data, params.get('focus')) ?? undefined;

  const rawSelected = params.get('selected');
  let selectedPersonId: string | null | undefined;
  let hasExplicitSelected = false;
  if (rawSelected !== null) {
    if (rawSelected.trim().toLowerCase() === 'none') {
      selectedPersonId = null;
      hasExplicitSelected = true;
    } else {
      const resolved = resolvePersonFromParam(data, rawSelected);
      if (resolved) {
        selectedPersonId = resolved;
        hasExplicitSelected = true;
      }
    }
  }

  const rawSection = (params.get('section') || '').trim().toLowerCase();
  const rawDataTabParam = (params.get('dataTab') || '').trim().toLowerCase();
  const normalizedDataTab = (rawDataTabParam === 'stats' ? 'overview' : rawDataTabParam) as DataSubTab;
  let section: ActiveSection = 'tree';
  let dataTab: DataSubTab = VALID_DATA_TABS.has(normalizedDataTab) ? normalizedDataTab : 'overview';
  let hasExplicitSection = false;

  if (VALID_SECTIONS.has(rawSection as ActiveSection)) {
    section = rawSection as ActiveSection;
    hasExplicitSection = true;
  } else if (rawSection === 'stats') {
    // Support legacy top-level ?section=stats URL
    section = 'data';
    dataTab = 'overview';
    hasExplicitSection = true;
  } else if (VALID_DATA_TABS.has(rawSection as DataSubTab)) {
    // Support legacy top-level ?section=overview|media|sources|edits|gedcom URLs
    section = 'data';
    dataTab = rawSection as DataSubTab;
    hasExplicitSection = true;
  }

  // Resolve History Reader link (?history=<slug|id|1|true|root>, ?section=history, or legacy ?selected=<p>&tab=history)
  let historyPersonId: string | null = null;
  const rawTab = (params.get('tab') || '').trim().toLowerCase();
  if (params.has('history')) {
    const rawHistory = (params.get('history') || '').trim();
    const lowered = rawHistory.toLowerCase();
    if (lowered === '' || lowered === '1' || lowered === 'true' || lowered === 'root') {
      historyPersonId = effectiveRootId;
    } else if (lowered !== '0' && lowered !== 'false' && lowered !== 'none') {
      historyPersonId = resolvePersonFromParam(data, rawHistory);
    }
  } else if (rawSection === 'history') {
    historyPersonId = effectiveRootId;
  } else if (hasExplicitSelected && selectedPersonId && rawTab === 'history') {
    // Migrate legacy ?selected=<person>&tab=history links directly into the History Reader
    historyPersonId = selectedPersonId;
    selectedPersonId = null;
    hasExplicitSelected = false;
  }

  const rawTrack = (params.get('track') || params.get('historyTrack') || '').trim().toLowerCase();
  const historyTrack: HistoryBranchFilter =
    historyPersonId && VALID_HISTORY_TRACKS.has(rawTrack as HistoryBranchFilter)
      ? (rawTrack as HistoryBranchFilter)
      : 'all';

  const historyPrintLayout: HistoryPrintLayout | null = historyPersonId
    ? parseHistoryPrintLayout(params)
    : null;

  const mediaId = resolveMediaFromParam(data, params.get('media'));

  const resolvedSourceParam = resolveSourceFromParam(data, params.get('source'));
  if (resolvedSourceParam && !hasExplicitSection && rawSection !== 'history') {
    section = 'data';
    dataTab = 'sources';
  }
  const sourceId = section === 'data' && dataTab === 'sources' ? resolvedSourceParam : null;

  const rawQuery = (params.get('q') || '').trim();
  const rawPeopleFilter = (params.get('filter') || '').trim().toLowerCase();
  const peopleFilter: PeopleFilterKind =
    section === 'people' && VALID_PEOPLE_FILTERS.has(rawPeopleFilter as PeopleFilterKind)
      ? (rawPeopleFilter as PeopleFilterKind)
      : 'all';
  const peopleSurname = section === 'people' ? (params.get('surname') || '').trim() : '';
  const rawPeopleLine = (params.get('line') || '').trim().toLowerCase();
  const peopleLine: GrandparentSlot | '' =
    section === 'people' && VALID_GRANDPARENT_SLOTS.has(rawPeopleLine as GrandparentSlot)
      ? (rawPeopleLine as GrandparentSlot)
      : '';
  const rawPeopleSort = (params.get('sort') || '').trim().toLowerCase();
  const peopleSort: PeopleSortKey =
    section === 'people' && VALID_PEOPLE_SORTS.has(rawPeopleSort as PeopleSortKey)
      ? (rawPeopleSort as PeopleSortKey)
      : 'name';
  const rawPeopleDir = (params.get('dir') || '').trim().toLowerCase();
  const peopleSortAsc = section === 'people' ? rawPeopleDir !== 'desc' : true;
  const peopleSearch = section === 'people' ? rawQuery : '';

  const rawMediaKind = (params.get('kind') || '').trim().toLowerCase();
  const mediaKind: MediaFilterKind =
    section === 'data' && dataTab === 'media' && VALID_MEDIA_KINDS.has(rawMediaKind as MediaFilterKind)
      ? (rawMediaKind as MediaFilterKind)
      : 'all';
  const mediaSearch = section === 'data' && dataTab === 'media' ? rawQuery : '';
  const sourcesSearch = section === 'data' && dataTab === 'sources' ? rawQuery : '';

  const rawLayout = (params.get('layout') || params.get('view') || '').trim().toLowerCase();
  const viewMode = parseViewMode(rawLayout);

  const defaultAnc = rawLayout === 'descendants' ? 0 : DEFAULT_ANCESTOR_DEPTH;
  const ancestorDepth = parseClampedInt(params.get('anc'), 0, 7, defaultAnc);
  const descendantDepth = parseClampedInt(params.get('desc'), 0, 7, getDefaultDescendantDepth());
  const showSiblings = parseBoolParam(params.get('sib') ?? params.get('siblings'), DEFAULT_SHOW_SIBLINGS);

  const resolvedSelectedPersonId = hasExplicitSelected ? (selectedPersonId ?? null) : null;
  const drawerTab: DrawerTab =
    resolvedSelectedPersonId !== null && VALID_DRAWER_TABS.has(rawTab as DrawerTab)
      ? (rawTab as DrawerTab)
      : 'overview';

  const zoom = parseZoom(params.get('zoom')) ?? DEFAULT_ZOOM;
  const center = zoom === 'fit' ? undefined : parseCenter(params.get('center'));

  return {
    rootPersonId,
    focusPersonId,
    selectedPersonId: resolvedSelectedPersonId,
    hasExplicitSelected,
    drawerTab,
    historyPersonId,
    historyTrack,
    historyPrintLayout,
    mediaId,
    sourceId,
    section,
    dataTab,
    peopleSearch,
    peopleFilter,
    peopleSurname,
    peopleLine,
    peopleSort,
    peopleSortAsc,
    mediaKind,
    mediaSearch,
    sourcesSearch,
    viewMode,
    ancestorDepth,
    descendantDepth,
    showSiblings,
    viewport: {
      zoom,
      ...(center !== undefined ? { center } : {}),
    },
  };
}

export function buildUiStateUrl(
  data: FamilyTreeData,
  state: LinkableUiState,
  baseHref: string,
  options: { defaultRootPersonId?: string; alwaysIncludeRoot?: boolean; hash?: string } = {},
): string {
  const url = new URL(baseHref);
  const p = url.searchParams;

  // Clear managed params and aliases first
  for (const key of MANAGED_QUERY_PARAMS) {
    p.delete(key);
  }

  const includeRoot =
    Boolean(state.rootPersonId) &&
    (options.alwaysIncludeRoot || state.rootPersonId !== options.defaultRootPersonId);
  if (includeRoot) {
    p.set('root', getPersonSlug(data, state.rootPersonId));
  }

  if (state.focusPersonId && state.focusPersonId !== state.rootPersonId) {
    p.set('focus', getPersonSlug(data, state.focusPersonId));
  }

  if (state.historyPersonId) {
    p.set('history', getPersonSlug(data, state.historyPersonId));
    if (state.historyTrack && state.historyTrack !== 'all') {
      p.set('track', state.historyTrack);
    }
    if (state.historyPrintLayout === 'letter') {
      p.set('print', 'letter');
    } else if (state.historyPrintLayout === 'continuous') {
      p.set('print', '1');
    }
  }

  if (state.selectedPersonId) {
    p.set('selected', getPersonSlug(data, state.selectedPersonId));
  }

  if (state.selectedPersonId !== null && state.drawerTab !== 'overview') {
    p.set('tab', state.drawerTab);
  }

  if (state.mediaId) {
    p.set('media', state.mediaId);
  }

  if (state.section !== 'tree') {
    p.set('section', state.section);
    if (state.section === 'people') {
      if (state.peopleSearch?.trim()) p.set('q', state.peopleSearch.trim());
      if (state.peopleFilter && state.peopleFilter !== 'all') p.set('filter', state.peopleFilter);
      if (state.peopleSurname?.trim()) p.set('surname', state.peopleSurname.trim());
      if (state.peopleLine) p.set('line', state.peopleLine);
      if (state.peopleSort && state.peopleSort !== 'name') p.set('sort', state.peopleSort);
      if (state.peopleSortAsc === false) p.set('dir', 'desc');
    } else if (state.section === 'data') {
      if (state.dataTab && state.dataTab !== 'overview') {
        p.set('dataTab', state.dataTab);
      }
      if (state.dataTab === 'media') {
        if (state.mediaKind && state.mediaKind !== 'all') p.set('kind', state.mediaKind);
        if (state.mediaSearch?.trim()) p.set('q', state.mediaSearch.trim());
      } else if (state.dataTab === 'sources') {
        if (state.sourceId) p.set('source', state.sourceId);
        if (state.sourcesSearch?.trim()) p.set('q', state.sourcesSearch.trim());
      }
    }
  }

  if (state.viewMode !== DEFAULT_VIEW_MODE) {
    p.set('layout', state.viewMode);
  }

  if (state.ancestorDepth !== DEFAULT_ANCESTOR_DEPTH) {
    p.set('anc', String(state.ancestorDepth));
  }

  if (state.descendantDepth !== getDefaultDescendantDepth()) {
    p.set('desc', String(state.descendantDepth));
  }

  const effectiveShowSiblings = state.showSiblings ?? DEFAULT_SHOW_SIBLINGS;
  if (effectiveShowSiblings !== DEFAULT_SHOW_SIBLINGS) {
    p.set('sib', effectiveShowSiblings ? '1' : '0');
  }

  if (typeof state.viewport.zoom === 'number' && Number.isFinite(state.viewport.zoom)) {
    const clamped = Number(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, state.viewport.zoom)).toFixed(2));
    p.set('zoom', String(clamped));
    if (state.viewport.center) {
      p.set('center', `${Math.round(state.viewport.center.x)},${Math.round(state.viewport.center.y)}`);
    }
  }

  if (options.hash !== undefined) {
    url.hash = options.hash ? (options.hash.startsWith('#') ? options.hash : `#${options.hash}`) : '';
  } else if (!state.historyPersonId) {
    url.hash = '';
  }

  return url.toString();
}

export function buildHistoryUrl(
  data: FamilyTreeData,
  personId: string,
  baseHref: string,
  options: {
    track?: HistoryBranchFilter;
    printLayout?: HistoryPrintLayout | null;
    hash?: string;
    rootPersonId?: string;
    defaultRootPersonId?: string;
  } = {},
): string {
  const url = new URL(baseHref);
  for (const key of MANAGED_QUERY_PARAMS) {
    url.searchParams.delete(key);
  }
  if (
    options.rootPersonId &&
    options.defaultRootPersonId &&
    options.rootPersonId !== options.defaultRootPersonId
  ) {
    url.searchParams.set('root', getPersonSlug(data, options.rootPersonId));
  }
  url.searchParams.set('history', getPersonSlug(data, personId));
  if (options.track && options.track !== 'all') {
    url.searchParams.set('track', options.track);
  }
  if (options.printLayout === 'letter') {
    url.searchParams.set('print', 'letter');
  } else if (options.printLayout === 'continuous') {
    url.searchParams.set('print', '1');
  }
  if (options.hash !== undefined) {
    url.hash = options.hash ? (options.hash.startsWith('#') ? options.hash : `#${options.hash}`) : '';
  } else {
    url.hash = '';
  }
  return url.toString();
}

export function buildMediaUrl(
  data: FamilyTreeData,
  mediaId: string,
  baseHref: string,
  options: { rootPersonId?: string; defaultRootPersonId?: string } = {},
): string {
  const url = new URL(baseHref);
  for (const key of MANAGED_QUERY_PARAMS) {
    url.searchParams.delete(key);
  }
  if (
    options.rootPersonId &&
    options.defaultRootPersonId &&
    options.rootPersonId !== options.defaultRootPersonId
  ) {
    url.searchParams.set('root', getPersonSlug(data, options.rootPersonId));
  }
  url.searchParams.set('media', mediaId);
  url.hash = '';
  return url.toString();
}
