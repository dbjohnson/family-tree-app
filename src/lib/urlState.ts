import type { FamilyTreeData } from '../types/familyTree.ts';
import type { TreeViewMode } from './treeLayout.ts';
import { getActiveFamilyContent } from './familyContent.ts';
import { getPersonSlug, resolvePersonFromParam } from './personLinks.ts';

export type ActiveSection = 'tree' | 'people' | 'data';
export type DataSubTab = 'overview' | 'media' | 'sources' | 'edits' | 'visitors' | 'gedcom';
export type DrawerTab = 'overview' | 'timeline' | 'media' | 'edit';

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
  section: ActiveSection;
  dataTab: DataSubTab;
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
  viewMode: TreeViewMode;
  ancestorDepth: number;
  descendantDepth: number;
  showSiblings?: boolean;
  viewport: CanvasViewportState;
}

export const DEFAULT_VIEW_MODE: TreeViewMode = 'icicle';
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
const VALID_DRAWER_TABS = new Set<DrawerTab>(['overview', 'timeline', 'media', 'edit']);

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

  if (VALID_SECTIONS.has(rawSection as ActiveSection)) {
    section = rawSection as ActiveSection;
  } else if (rawSection === 'stats') {
    // Support legacy top-level ?section=stats URL
    section = 'data';
    dataTab = 'overview';
  } else if (VALID_DATA_TABS.has(rawSection as DataSubTab)) {
    // Support legacy top-level ?section=overview|media|sources|edits|gedcom URLs
    section = 'data';
    dataTab = rawSection as DataSubTab;
  }

  const rawLayout = (params.get('layout') || params.get('view') || '').trim().toLowerCase();
  const viewMode = parseViewMode(rawLayout);

  const defaultAnc = rawLayout === 'descendants' ? 0 : DEFAULT_ANCESTOR_DEPTH;
  const ancestorDepth = parseClampedInt(params.get('anc'), 0, 7, defaultAnc);
  const descendantDepth = parseClampedInt(params.get('desc'), 0, 7, getDefaultDescendantDepth());
  const showSiblings = parseBoolParam(params.get('sib') ?? params.get('siblings'), DEFAULT_SHOW_SIBLINGS);

  const resolvedSelectedPersonId = hasExplicitSelected ? (selectedPersonId ?? null) : null;
  const rawTab = (params.get('tab') || '').trim().toLowerCase() as DrawerTab;
  const drawerTab: DrawerTab =
    resolvedSelectedPersonId !== null && VALID_DRAWER_TABS.has(rawTab) ? rawTab : 'overview';

  const zoom = parseZoom(params.get('zoom')) ?? DEFAULT_ZOOM;
  const center = zoom === 'fit' ? undefined : parseCenter(params.get('center'));

  return {
    rootPersonId,
    focusPersonId,
    selectedPersonId: resolvedSelectedPersonId,
    hasExplicitSelected,
    drawerTab,
    section,
    dataTab,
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
  options: { defaultRootPersonId?: string; alwaysIncludeRoot?: boolean } = {},
): string {
  const url = new URL(baseHref);
  const p = url.searchParams;

  // Clear managed params and aliases first
  for (const key of [
    'root',
    'person',
    'focus',
    'selected',
    'tab',
    'section',
    'dataTab',
    'layout',
    'view',
    'anc',
    'desc',
    'sib',
    'siblings',
    'zoom',
    'center',
  ]) {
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

  if (state.selectedPersonId) {
    p.set('selected', getPersonSlug(data, state.selectedPersonId));
  }

  if (state.selectedPersonId !== null && state.drawerTab !== 'overview') {
    p.set('tab', state.drawerTab);
  }

  if (state.section !== 'tree') {
    p.set('section', state.section);
    if (state.section === 'data' && state.dataTab && state.dataTab !== 'overview') {
      p.set('dataTab', state.dataTab);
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

  return url.toString();
}
