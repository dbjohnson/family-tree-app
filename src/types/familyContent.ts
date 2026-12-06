export interface HistoryTrackConfig {
  id: string;
  label: string;
  dir?: string;
  rootPersonId?: string;
  description?: string;
}

export interface FamilyConfig {
  slug: string;
  title: string;
  theme?: string;
  faviconLetter?: string;
  faviconIcon?: string;
  r2Bucket?: string;
  r2Worker?: string;
  defaultSeedFile?: string;
  defaultRootPersonId?: string;
  defaultDescendantDepth?: number;
  historyTracks?: HistoryTrackConfig[];
}

export interface HistoryDocumentItem {
  /** Media path relative to ./media/ (served via formatMediaUrl in dev, static R2, and Worker modes) */
  file: string;
  /** Underlying archive mediaId for click-to-inspect in the interactive reader */
  mediaId: string;
  /** Short sub-label shown above or below the image when paired/stacked */
  label: string;
  /** Descriptive alt text for screen readers */
  alt: string;
  /** Preferred print/reader display width hint */
  layout?: 'wide' | 'medium' | 'portrait';
}

export interface HistoryDocumentPlateSpec {
  id: string;
  /** Top archival header tag */
  tag: string;
  /** Plate title shown in caption */
  title: string;
  /** Historical context caption */
  caption: string;
  /** Ancestor person IDs used to compute live grandparental line chips */
  subjectPersonIds: string[];
  /** At least one of these person or media IDs must appear in the history text for this plate to show */
  requiredAnyIds: string[];
  /** One or two document scans in this plate */
  items: HistoryDocumentItem[];
  /** Multi-image arrangement */
  multiLayout?: 'stack' | 'pair';
  /** Optional history track identifier (e.g. 'paternal' or 'maternal') */
  track?: string;
}

export interface HistoryDocumentHeadingRule {
  pattern: string;
  flags?: string;
  plateIds: string[];
  track?: string;
}

export interface HistoryDocumentsBundle {
  plates: Record<string, HistoryDocumentPlateSpec>;
  headingRules: HistoryDocumentHeadingRule[];
}

export interface InsetLineColorSpec {
  label: string;
  color: string;
  pillDot: string;
}

export interface InsetMapPin {
  lon: number;
  lat: number;
  label: string;
  sub?: string;
  dx?: number;
  dy?: number;
  anchor?: 'start' | 'middle' | 'end';
  color?: string;
  color2?: string;
  colors?: string[];
  r?: number;
  ring?: boolean;
  muted?: boolean;
  shape?: 'circle' | 'diamond';
}

export interface InsetMapArc {
  from: [number, number];
  to: [number, number];
  color: string;
  curve?: number;
  dashed?: boolean;
  arrow?: boolean;
  label?: string;
  labelDx?: number;
  labelDy?: number;
  labelAnchor?: 'start' | 'middle' | 'end';
}

export interface InsetMapRegion {
  lon: number;
  lat: number;
  rx: number;
  ry: number;
  color: string;
  label?: string;
  labelDx?: number;
  labelDy?: number;
  labelAnchor?: 'start' | 'middle' | 'end';
}

export interface HistoryInsetMapSpec {
  id: string;
  caption: string;
  lonMin: number;
  lonMax: number;
  latMin: number;
  latMax: number;
  mode?: 'us' | 'europe' | 'europe_uk';
  focalStates?: string[];
  focalCountries?: string[];
  stateLabels?: string[];
  pins: InsetMapPin[];
  arcs?: InsetMapArc[];
  regions?: InsetMapRegion[];
  legendLines?: string[];
  track?: string;
}

export interface HistoryInsetMapHeadingRule {
  pattern: string;
  flags?: string;
  mapId: string;
  track?: string;
}

export interface HistoryInsetMapsBundle {
  lineColors: Record<string, InsetLineColorSpec>;
  maps: Record<string, HistoryInsetMapSpec>;
  headingRules: HistoryInsetMapHeadingRule[];
}

export type MigrationRegion = string;

export interface MigrationRegionSpec {
  id: string;
  label: string;
  shortLabel: string;
  colorVar?: string;
  color?: string;
}

export interface MigrationHubSpec {
  id: string;
  name: string;
  shortLabel: string;
  lon: number;
  lat: number;
  region: MigrationRegion;
  labelOffset: [number, number, 'start' | 'middle' | 'end'];
  stateCode?: string;
  major?: boolean;
}

export interface MigrationPlaceRule {
  hubId: string;
  stateCode?: string;
  isStateOnly?: boolean;
  keywords?: string[];
  pattern?: string;
  excludePattern?: string;
  beforeYear?: number;
  afterYear?: number;
}

export interface MigrationRegionRule {
  region: string;
  keywords?: string[];
  pattern?: string;
  excludePattern?: string;
}

export interface MigrationEraBucket {
  era: string;
  minYear: number;
  maxYear: number;
}

export interface MigrationEraDescription {
  maxYear: number;
  label: string;
}

export interface MigrationProjectionConfig {
  phi1: number;
  phi2: number;
  lon0: number;
  lat0: number;
  scale: number;
  ox: number;
  oy: number;
}

export interface MigrationConfig {
  hubs: Record<string, MigrationHubSpec>;
  placeRules: MigrationPlaceRule[];
  regions: MigrationRegionSpec[];
  regionRules?: MigrationRegionRule[];
  eraBuckets?: MigrationEraBucket[];
  eraDescriptions?: MigrationEraDescription[];
  eraPresets?: number[];
  defaultHubId?: string;
  dashedFromHubs?: string[];
  dashedToHubs?: string[];
  routeCurves?: Record<string, number>;
  preYearStateGuards?: Array<{ stateCode: string; avoidHubId: string; beforeYear: number }>;
  riverOverlay?: Array<[number, number]>;
  projection?: MigrationProjectionConfig;
}

export type WikiTopicKind = 'event' | 'location' | 'figure';

export interface WikiTopicFallback {
  slug: string;
  title: string;
  kind: WikiTopicKind;
  subtitle: string;
  summary: string;
}

export interface WikiAutoLinkRule {
  pattern: string;
  flags?: string;
  slug: string;
}

export interface WikiLinksBundle {
  topics: Record<string, WikiTopicFallback>;
  autoLinkRules: WikiAutoLinkRule[];
}

export interface FamilyContentBundle {
  config: FamilyConfig;
  documents: HistoryDocumentsBundle;
  insetMaps: HistoryInsetMapsBundle;
  migration: MigrationConfig;
  wikiLinks: WikiLinksBundle;
  narratives: Record<string, string>;
}
