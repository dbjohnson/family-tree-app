import fs from 'node:fs';
import path from 'node:path';
import {
  BASE_WIKI_TOPICS,
  buildDefaultMigrationConfig,
  normalizeThemePalette,
} from '../lib/familyContent.ts';
import { normalizeFaviconIcon } from '../lib/favicon.ts';
import type {
  FamilyConfig,
  FamilyContentBundle,
  HistoryDocumentsBundle,
  HistoryInsetMapsBundle,
  MigrationConfig,
  WikiLinksBundle,
} from '../types/familyContent.ts';

function readJsonIfExists<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf-8').trim();
  if (!raw) return null;
  return JSON.parse(raw) as T;
}

function readTextIfExists(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf-8').trim();
  return raw ? raw : null;
}

function readDotEnvKey(familyDir: string, keys: string[]): string | undefined {
  for (const name of ['.env.local', '.env']) {
    const filePath = path.join(familyDir, name);
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const cleaned = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
      const eq = cleaned.indexOf('=');
      if (eq <= 0) continue;
      const key = cleaned.slice(0, eq).trim();
      if (!keys.includes(key)) continue;
      let val = cleaned.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (val) return val;
    }
  }
  return undefined;
}

export function loadFamilyConfigFromDisk(familyDir: string): FamilyConfig {
  const configPath = path.join(familyDir, 'family.config.json');
  const fromConfig = readJsonIfExists<Partial<FamilyConfig>>(configPath);
  const metaPath = path.join(familyDir, 'data', 'meta.json');
  const fromMeta = readJsonIfExists<{ title?: string; sourceFile?: string }>(metaPath);

  const dirSlug = path.basename(path.resolve(familyDir)).toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'family-tree';
  const title = fromConfig?.title || fromMeta?.title || 'Family Tree';
  const slug = fromConfig?.slug || dirSlug;
  const envTheme =
    process.env.FAMILY_THEME ||
    process.env.VITE_FAMILY_THEME ||
    readDotEnvKey(familyDir, ['FAMILY_THEME', 'VITE_FAMILY_THEME']);
  const theme = normalizeThemePalette(envTheme || fromConfig?.theme);
  const rawEnvFavicon =
    process.env.FAVICON_LETTER ||
    process.env.VITE_FAVICON_LETTER ||
    readDotEnvKey(familyDir, ['FAVICON_LETTER', 'VITE_FAVICON_LETTER']);
  const rawFavicon = rawEnvFavicon || fromConfig?.faviconLetter;
  const faviconMatch = rawFavicon?.match(/[A-Za-z0-9]/);
  const faviconLetter = faviconMatch ? faviconMatch[0].toUpperCase() : undefined;
  const rawEnvFaviconIcon =
    process.env.FAVICON_ICON ||
    process.env.VITE_FAVICON_ICON ||
    readDotEnvKey(familyDir, ['FAVICON_ICON', 'VITE_FAVICON_ICON']);
  const faviconIcon = normalizeFaviconIcon(rawEnvFaviconIcon || fromConfig?.faviconIcon);

  const defaultRootPersonId = fromConfig?.defaultRootPersonId?.trim() || undefined;
  const rawDefaultDesc = fromConfig?.defaultDescendantDepth;
  const defaultDescendantDepth =
    typeof rawDefaultDesc === 'number' && Number.isFinite(rawDefaultDesc)
      ? Math.min(7, Math.max(0, Math.round(rawDefaultDesc)))
      : undefined;

  return {
    slug,
    title,
    theme,
    ...(faviconLetter ? { faviconLetter } : {}),
    ...(faviconIcon ? { faviconIcon } : {}),
    r2Bucket: fromConfig?.r2Bucket || slug,
    r2Worker: fromConfig?.r2Worker || fromConfig?.r2Bucket || slug,
    ...(fromConfig?.defaultSeedFile ? { defaultSeedFile: fromConfig.defaultSeedFile } : {}),
    ...(defaultRootPersonId ? { defaultRootPersonId } : {}),
    ...(defaultDescendantDepth !== undefined ? { defaultDescendantDepth } : {}),
    historyTracks: fromConfig?.historyTracks || [],
  };
}

function mergeDocuments(target: HistoryDocumentsBundle, incoming: Partial<HistoryDocumentsBundle> | null, trackId?: string): void {
  if (!incoming) return;
  if (incoming.plates) {
    for (const [id, spec] of Object.entries(incoming.plates)) {
      target.plates[id] = trackId && !spec.track ? { ...spec, track: trackId } : spec;
    }
  }
  if (incoming.headingRules) {
    for (const rule of incoming.headingRules) {
      target.headingRules.push(trackId && !rule.track ? { ...rule, track: trackId } : rule);
    }
  }
}

function mergeInsetMaps(target: HistoryInsetMapsBundle, incoming: Partial<HistoryInsetMapsBundle> | null, trackId?: string): void {
  if (!incoming) return;
  if (incoming.lineColors) {
    Object.assign(target.lineColors, incoming.lineColors);
  }
  if (incoming.maps) {
    for (const [id, spec] of Object.entries(incoming.maps)) {
      target.maps[id] = trackId && !spec.track ? { ...spec, track: trackId } : spec;
    }
  }
  if (incoming.headingRules) {
    for (const rule of incoming.headingRules) {
      target.headingRules.push(trackId && !rule.track ? { ...rule, track: trackId } : rule);
    }
  }
}

function mergeWikiLinks(target: WikiLinksBundle, incoming: Partial<WikiLinksBundle> | null): void {
  if (!incoming) return;
  if (incoming.topics) {
    Object.assign(target.topics, incoming.topics);
  }
  if (incoming.autoLinkRules) {
    target.autoLinkRules.push(...incoming.autoLinkRules);
  }
}

function mergeMigration(target: MigrationConfig, incoming: Partial<MigrationConfig> | null): void {
  if (!incoming) return;
  if (incoming.hubs) {
    Object.assign(target.hubs, incoming.hubs);
  }
  if (incoming.placeRules) {
    target.placeRules.push(...incoming.placeRules);
  }
  if (incoming.regions && incoming.regions.length > 0) {
    const existingIds = new Set(target.regions.map((r) => r.id));
    for (const reg of incoming.regions) {
      if (!existingIds.has(reg.id)) {
        target.regions.push(reg);
        existingIds.add(reg.id);
      }
    }
  }
  if (incoming.regionRules && incoming.regionRules.length > 0) {
    target.regionRules = [...(target.regionRules || []), ...incoming.regionRules];
  }
  if (incoming.eraBuckets && incoming.eraBuckets.length > 0) {
    target.eraBuckets = incoming.eraBuckets;
  }
  if (incoming.eraDescriptions && incoming.eraDescriptions.length > 0) {
    target.eraDescriptions = incoming.eraDescriptions;
  }
  if (incoming.eraPresets && incoming.eraPresets.length > 0) {
    target.eraPresets = incoming.eraPresets;
  }
  if (incoming.defaultHubId) {
    target.defaultHubId = incoming.defaultHubId;
  }
  if (incoming.dashedFromHubs && incoming.dashedFromHubs.length > 0) {
    target.dashedFromHubs = [...new Set([...(target.dashedFromHubs || []), ...incoming.dashedFromHubs])];
  }
  if (incoming.dashedToHubs && incoming.dashedToHubs.length > 0) {
    target.dashedToHubs = [...new Set([...(target.dashedToHubs || []), ...incoming.dashedToHubs])];
  }
  if (incoming.routeCurves) {
    target.routeCurves = { ...(target.routeCurves || {}), ...incoming.routeCurves };
  }
  if (incoming.preYearStateGuards && incoming.preYearStateGuards.length > 0) {
    target.preYearStateGuards = [...(target.preYearStateGuards || []), ...incoming.preYearStateGuards];
  }
  if (incoming.riverOverlay && incoming.riverOverlay.length > 0) {
    target.riverOverlay = incoming.riverOverlay;
  }
  if (incoming.projection) {
    target.projection = incoming.projection;
  }
}

/**
 * Load a family archive's declarative content bundle from `family.config.json` and `history/**`.
 * Supports both root-level `history/*.json` files and per-track subdirectories such as
 * `history/paternal/` and `history/maternal/`.
 */
export function loadFamilyContentFromDisk(familyDir: string): FamilyContentBundle {
  const resolvedDir = path.resolve(familyDir);
  const config = loadFamilyConfigFromDisk(resolvedDir);
  const historyDir = path.join(resolvedDir, 'history');

  const documents: HistoryDocumentsBundle = { plates: {}, headingRules: [] };
  const insetMaps: HistoryInsetMapsBundle = { lineColors: {}, maps: {}, headingRules: [] };
  const wikiLinks: WikiLinksBundle = { topics: { ...BASE_WIKI_TOPICS }, autoLinkRules: [] };
  const migration: MigrationConfig = { hubs: {}, placeRules: [], regions: [] };
  const narratives: Record<string, string> = {};

  if (fs.existsSync(historyDir)) {
    mergeDocuments(documents, readJsonIfExists<Partial<HistoryDocumentsBundle>>(path.join(historyDir, 'documents.json')));
    mergeInsetMaps(insetMaps, readJsonIfExists<Partial<HistoryInsetMapsBundle>>(path.join(historyDir, 'inset-maps.json')));
    mergeWikiLinks(wikiLinks, readJsonIfExists<Partial<WikiLinksBundle>>(path.join(historyDir, 'wiki-links.json')));
    mergeMigration(migration, readJsonIfExists<Partial<MigrationConfig>>(path.join(historyDir, 'migration.json')));

    const rootNarrative = readTextIfExists(path.join(historyDir, 'narrative.md'));
    if (rootNarrative) {
      narratives.all = rootNarrative;
    }

    for (const track of config.historyTracks || []) {
      const subDirName = track.dir || track.id;
      const trackDir = path.join(historyDir, subDirName);
      if (!fs.existsSync(trackDir)) continue;

      mergeDocuments(
        documents,
        readJsonIfExists<Partial<HistoryDocumentsBundle>>(path.join(trackDir, 'documents.json')),
        track.id,
      );
      mergeInsetMaps(
        insetMaps,
        readJsonIfExists<Partial<HistoryInsetMapsBundle>>(path.join(trackDir, 'inset-maps.json')),
        track.id,
      );
      mergeWikiLinks(
        wikiLinks,
        readJsonIfExists<Partial<WikiLinksBundle>>(path.join(trackDir, 'wiki-links.json')),
      );
      mergeMigration(
        migration,
        readJsonIfExists<Partial<MigrationConfig>>(path.join(trackDir, 'migration.json')),
      );

      const trackNarrative = readTextIfExists(path.join(trackDir, 'narrative.md'));
      if (trackNarrative) {
        narratives[track.id] = trackNarrative;
      }
    }
  }

  const hasCustomMigration =
    Object.keys(migration.hubs).length > 0 && migration.placeRules.length > 0;

  return {
    config,
    documents,
    insetMaps,
    migration: hasCustomMigration ? migration : buildDefaultMigrationConfig(),
    wikiLinks,
    narratives,
  };
}
