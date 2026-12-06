import type {
  FamilyContentBundle,
  MigrationConfig,
  MigrationEraBucket,
  MigrationHubSpec,
  MigrationPlaceRule,
  MigrationRegionSpec,
  WikiTopicFallback,
} from '../types/familyContent.ts';
import { normalizeFaviconIcon } from './favicon.ts';
import { US_STATES_GEO } from './usStatesGeo.ts';

export const DEFAULT_ERA_BUCKETS: MigrationEraBucket[] = [
  { era: '1600s', minYear: 1600, maxYear: 1699 },
  { era: '1700 to 1774', minYear: 1700, maxYear: 1774 },
  { era: '1775 to 1819', minYear: 1775, maxYear: 1819 },
  { era: '1820 to 1864', minYear: 1820, maxYear: 1864 },
  { era: '1865 to 1919', minYear: 1865, maxYear: 1919 },
  { era: '1920 to present', minYear: 1920, maxYear: 2100 },
];

const US_STATE_NAMES: Record<string, { name: string; region: string }> = {
  AL: { name: 'Alabama', region: 'south' },
  AR: { name: 'Arkansas', region: 'south' },
  CT: { name: 'Connecticut', region: 'northeast' },
  DE: { name: 'Delaware', region: 'northeast' },
  FL: { name: 'Florida', region: 'south' },
  GA: { name: 'Georgia', region: 'south' },
  IA: { name: 'Iowa', region: 'midwest' },
  IL: { name: 'Illinois', region: 'midwest' },
  IN: { name: 'Indiana', region: 'midwest' },
  KS: { name: 'Kansas', region: 'midwest' },
  KY: { name: 'Kentucky', region: 'south' },
  LA: { name: 'Louisiana', region: 'south' },
  MA: { name: 'Massachusetts', region: 'northeast' },
  MD: { name: 'Maryland', region: 'northeast' },
  ME: { name: 'Maine', region: 'northeast' },
  MI: { name: 'Michigan', region: 'midwest' },
  MN: { name: 'Minnesota', region: 'midwest' },
  MO: { name: 'Missouri', region: 'midwest' },
  MS: { name: 'Mississippi', region: 'south' },
  NC: { name: 'North Carolina', region: 'south' },
  NE: { name: 'Nebraska', region: 'midwest' },
  NH: { name: 'New Hampshire', region: 'northeast' },
  NJ: { name: 'New Jersey', region: 'northeast' },
  NY: { name: 'New York', region: 'northeast' },
  OH: { name: 'Ohio', region: 'midwest' },
  OK: { name: 'Oklahoma', region: 'south' },
  PA: { name: 'Pennsylvania', region: 'northeast' },
  RI: { name: 'Rhode Island', region: 'northeast' },
  SC: { name: 'South Carolina', region: 'south' },
  TN: { name: 'Tennessee', region: 'south' },
  TX: { name: 'Texas', region: 'south' },
  VA: { name: 'Virginia', region: 'south' },
  VT: { name: 'Vermont', region: 'northeast' },
  WI: { name: 'Wisconsin', region: 'midwest' },
  WV: { name: 'West Virginia', region: 'south' },
};

const DEFAULT_REGIONS: MigrationRegionSpec[] = [
  { id: 'europe', label: 'Europe (Atlantic arrival)', shortLabel: 'Europe', colorVar: 'var(--mig-reg-frmd)' },
  { id: 'northeast', label: 'Northeast & Mid-Atlantic', shortLabel: 'Northeast', colorVar: 'var(--mig-reg-va)' },
  { id: 'midwest', label: 'Midwest', shortLabel: 'Midwest', colorVar: 'var(--mig-reg-ncsc)' },
  { id: 'south', label: 'South', shortLabel: 'South', colorVar: 'var(--mig-reg-tn)' },
  { id: 'other', label: 'West & Other', shortLabel: 'Other', colorVar: 'var(--mig-reg-other)' },
];

export function buildDefaultMigrationConfig(): MigrationConfig {
  const hubs: Record<string, MigrationHubSpec> = {
    europe_arrival: {
      id: 'europe_arrival',
      name: 'Europe (Atlantic arrival)',
      shortLabel: 'From Europe',
      lon: -71.8,
      lat: 39.2,
      region: 'europe',
      labelOffset: [-4, -10, 'middle'],
    },
    california: {
      id: 'california',
      name: 'California',
      shortLabel: 'California',
      lon: -95.2,
      lat: 37.0,
      region: 'other',
      labelOffset: [-8, 4, 'end'],
      stateCode: 'CA',
    },
  };

  const placeRules: MigrationPlaceRule[] = [
    {
      hubId: 'europe_arrival',
      keywords: [
        'italy',
        'italia',
        'sicily',
        'germany',
        'prussia',
        'bavaria',
        'ireland',
        'england',
        'scotland',
        'wales',
        'france',
        'poland',
        'austria',
        'hungary',
        'switzerland',
        'sweden',
        'norway',
        'netherlands',
        'belgium',
        'spain',
        'portugal',
        'greece',
        'russia',
        'ukraine',
        'czech',
        'bohemia',
        'slovakia',
      ],
    },
    { hubId: 'california', stateCode: 'CA', isStateOnly: true, keywords: ['california'] },
  ];

  // Put West Virginia before Virginia so substring matching never misclassifies West Virginia
  const orderedStates = [...US_STATES_GEO].sort((a, b) => {
    if (a.abbr === 'WV') return -1;
    if (b.abbr === 'WV') return 1;
    return a.abbr.localeCompare(b.abbr);
  });

  for (const st of orderedStates) {
    const info = US_STATE_NAMES[st.abbr];
    if (!info || !st.label) continue;
    const hubId = `state_${st.abbr.toLowerCase()}`;
    hubs[hubId] = {
      id: hubId,
      name: info.name,
      shortLabel: info.name,
      lon: st.label[0],
      lat: st.label[1],
      region: info.region,
      labelOffset: [0, -10, 'middle'],
      stateCode: st.abbr,
    };
    placeRules.push({
      hubId,
      stateCode: st.abbr,
      isStateOnly: true,
      keywords: [info.name.toLowerCase()],
      ...(st.abbr === 'VA' ? { excludePattern: 'west virginia' } : {}),
    });
  }

  return {
    hubs,
    placeRules,
    regions: DEFAULT_REGIONS,
    eraBuckets: DEFAULT_ERA_BUCKETS,
    dashedFromHubs: ['europe_arrival'],
  };
}

export const BASE_WIKI_TOPICS: Record<string, WikiTopicFallback> = {
  Pedigree_collapse: {
    slug: 'Pedigree_collapse',
    title: 'Pedigree collapse',
    kind: 'event',
    subtitle: 'Genealogical concept',
    summary:
      'Occurs when reproduction between two individuals who share an ancestor reduces the number of unique ancestors in a family tree compared to the theoretical binary tree.',
  },
};

export type FamilyThemePalette = 'forest' | 'indigo' | 'savoy' | 'oxblood';

export function normalizeThemePalette(raw?: string): FamilyThemePalette {
  const clean = (raw || '').trim().toLowerCase();
  if (
    clean === 'savoy' ||
    clean === 'savoy-blue' ||
    clean === 'savoyblue' ||
    clean === 'azzurro' ||
    clean === 'azure'
  ) {
    return 'savoy';
  }
  if (
    clean === 'oxblood' ||
    clean === 'tudor' ||
    clean === 'tudor-oxblood' ||
    clean === 'crimson' ||
    clean === 'burgundy' ||
    clean === 'claret' ||
    clean === 'red'
  ) {
    return 'oxblood';
  }
  if (
    clean === 'indigo' ||
    clean === 'violet' ||
    clean === 'midnight' ||
    clean === 'blue-violet' ||
    clean === 'blueviolet' ||
    clean === 'deep-blue'
  ) {
    return 'indigo';
  }
  return 'forest';
}

export function createEmptyFamilyContent(): FamilyContentBundle {
  return {
    config: {
      slug: 'family-tree',
      title: 'Family Tree',
      theme: 'forest',
      historyTracks: [],
    },
    documents: {
      plates: {},
      headingRules: [],
    },
    insetMaps: {
      lineColors: {},
      maps: {},
      headingRules: [],
    },
    migration: buildDefaultMigrationConfig(),
    wikiLinks: {
      topics: { ...BASE_WIKI_TOPICS },
      autoLinkRules: [],
    },
    narratives: {},
  };
}

let activeFamilyContent: FamilyContentBundle = createEmptyFamilyContent();

export function getActiveFamilyContent(): FamilyContentBundle {
  return activeFamilyContent;
}

export function setActiveFamilyContent(bundle: FamilyContentBundle): void {
  const defaultMigration = buildDefaultMigrationConfig();
  const hasCustomMigration =
    bundle.migration &&
    Object.keys(bundle.migration.hubs || {}).length > 0 &&
    (bundle.migration.placeRules || []).length > 0;

  const faviconMatch = bundle.config?.faviconLetter?.match(/[A-Za-z0-9]/);
  const faviconLetter = faviconMatch ? faviconMatch[0].toUpperCase() : undefined;
  const faviconIcon = normalizeFaviconIcon(bundle.config?.faviconIcon);
  const defaultRootPersonId = bundle.config?.defaultRootPersonId?.trim() || undefined;
  const rawDefaultDesc = bundle.config?.defaultDescendantDepth;
  const defaultDescendantDepth =
    typeof rawDefaultDesc === 'number' && Number.isFinite(rawDefaultDesc)
      ? Math.min(7, Math.max(0, Math.round(rawDefaultDesc)))
      : undefined;

  activeFamilyContent = {
    config: {
      slug: bundle.config?.slug || 'family-tree',
      title: bundle.config?.title || 'Family Tree',
      theme: normalizeThemePalette(bundle.config?.theme),
      ...(faviconLetter ? { faviconLetter } : {}),
      ...(faviconIcon ? { faviconIcon } : {}),
      ...(bundle.config?.r2Bucket ? { r2Bucket: bundle.config.r2Bucket } : {}),
      ...(bundle.config?.r2Worker ? { r2Worker: bundle.config.r2Worker } : {}),
      ...(bundle.config?.defaultSeedFile ? { defaultSeedFile: bundle.config.defaultSeedFile } : {}),
      ...(defaultRootPersonId ? { defaultRootPersonId } : {}),
      ...(defaultDescendantDepth !== undefined ? { defaultDescendantDepth } : {}),
      historyTracks: bundle.config?.historyTracks || [],
    },
    documents: {
      plates: bundle.documents?.plates || {},
      headingRules: bundle.documents?.headingRules || [],
    },
    insetMaps: {
      lineColors: bundle.insetMaps?.lineColors || {},
      maps: bundle.insetMaps?.maps || {},
      headingRules: bundle.insetMaps?.headingRules || [],
    },
    migration: hasCustomMigration ? bundle.migration : defaultMigration,
    wikiLinks: {
      topics: {
        ...BASE_WIKI_TOPICS,
        ...(bundle.wikiLinks?.topics || {}),
      },
      autoLinkRules: bundle.wikiLinks?.autoLinkRules || [],
    },
    narratives: bundle.narratives || {},
  };
}

export function resetActiveFamilyContent(): void {
  activeFamilyContent = createEmptyFamilyContent();
}
