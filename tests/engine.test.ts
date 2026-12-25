import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  findVisibleRawRecordIds,
  generateAncestorHistory,
  getHistorySubjectInfo,
  resolvePersonAncestorHistory,
} from '../src/lib/ancestorHistory.ts';
import {
  decodeHtmlEntities,
  getDocumentTextFormat,
  parseArchivalHtmlToBlocks,
  plainTextToSafeHtml,
  sanitizeArchivalHtml,
} from '../src/lib/archivalHtml.ts';
import {
  buildHistoryStoriesAppendix,
  isCemeteryTranscription,
} from '../src/lib/historyStories.ts';
import {
  resetActiveFamilyContent,
  setActiveFamilyContent,
} from '../src/lib/familyContent.ts';
import { buildFaviconSvg, resolveFaviconLetter } from '../src/lib/favicon.ts';
import { formatDisplayName, packGedcom, unpackGedcom } from '../src/lib/gedcom.ts';
import {
  getHistoryDocumentPlates,
  matchHistoryDocumentPlateIds,
} from '../src/lib/historyDocuments.ts';
import {
  getHistoryInsetMaps,
  matchHistoryInsetMapId,
  matchInsetMapLegendLines,
} from '../src/lib/historyInsetMaps.ts';
import { auditHistoryLinks } from '../src/lib/historyLinkAudit.ts';
import { EUROPE_COUNTRIES_GEO } from '../src/lib/europeGeo.ts';
import {
  geometryIntersectsBbox,
  lineGeometryToSvgPath,
  loadEuropeCountries,
  loadNaAdmin1,
  loadNaLakes,
  loadNaRivers,
  polygonGeometryToSvgPath,
} from '../scripts/geo/index.ts';
import {
  buildMigrationData,
  getMigrationDefaultHubId,
  getMigrationEraPresets,
  resolveMapLabelPositions,
  resolveRawPlace,
  US_STATES_GEO,
} from '../src/lib/migration.ts';
import {
  formatUploadBatchError,
  formatUploadButtonLabel,
  runMediaUploadBatch,
  type MediaUploadProgress,
} from '../src/lib/mediaUpload.ts';
import { cleanupTreeData, normalizePlace } from '../src/lib/normalize.ts';
import {
  applySubtleUnsharpMask,
  computePrintImageResamplePlan,
  isRasterImageSrc,
} from '../src/lib/printImageResample.ts';
import {
  applySectionNumberToTokens,
  buildHeadingAnchorMap,
  collectSectionPersonIdsByHeadingIdx,
  extractCoverIntro,
  formatNumberedSectionLabel,
  organizeLeadIntroIntoSections,
  parseNoteBlocks,
  sanitizeBlocksForPrint,
  slugifyHeadingAnchor,
  type InlineToken,
} from '../src/lib/noteFormat.ts';
import { buildRootPersonUrl, resolvePersonFromParam } from '../src/lib/personLinks.ts';
import {
  getLetterSheetMetrics,
  paginateFlowItems,
  type PaginatableItem,
} from '../src/lib/printPagination.ts';
import { cleanExtractedDocumentText } from '../scripts/extract-docs.ts';
import {
  buildGrandparentalLineIndex,
  describeRelationship,
} from '../src/lib/relationships.ts';
import { deriveFolderSecret } from '../src/lib/staticSite.ts';
import { buildSeedBaseline, computeSeedEdits } from '../src/lib/seedDiff.ts';
import {
  classifySpouses,
  collectFocusPath,
  computeTreeLayout,
  formatAncestorRelation,
  getAncestorLineSlot,
  type TreeViewMode,
} from '../src/lib/treeLayout.ts';
import {
  recordTreeChanges,
  summarizeContributors,
} from '../src/lib/changeLog.ts';
import {
  decodeContributorHeader,
  getContributorHeaders,
  normalizeContributorName,
} from '../src/lib/contributor.ts';
import {
  createEmptyVisitorStore,
  parseUserAgent,
  recordVisitInStore,
} from '../src/lib/visitors.ts';
import {
  addChildToFamily,
  addParentToPerson,
  createPerson,
  createSource,
  deletePerson,
  getPersonResearchLinks,
  getResearchArchiveForUrl,
  mergeDuplicateFamilies,
  updateFamilyMarriage,
  updatePerson,
  upsertMediaPersonTag,
} from '../src/lib/treeOps.ts';
import { mergeTrees } from '../src/lib/treeSync.ts';
import {
  buildHistoryUrl,
  buildMediaUrl,
  buildUiStateUrl,
  DEFAULT_ANCESTOR_DEPTH,
  DEFAULT_DESCENDANT_DEPTH,
  DEFAULT_VIEW_MODE,
  getDefaultDescendantDepth,
  getDefaultRootPersonId,
  parseUiStateFromSearch,
} from '../src/lib/urlState.ts';
import {
  getLocalWikiFallback,
  isDisallowedStateOrCountryWikiSlug,
  linkWikipediaTopicsInMarkdown,
  parseWikipediaSlug,
} from '../src/lib/wikiLinks.ts';
import {
  buildChatStarterPrompts,
  buildTreeChatContext,
  MAX_CHAT_CONTEXT_CHARS,
} from '../src/lib/treeChatContext.ts';
import {
  callGeminiTreeChat,
  DEFAULT_GEMINI_MODEL,
  sanitizeChatRequest,
} from '../src/lib/geminiChat.ts';
import {
  computeYearsBetween,
  executeTreeChatTool,
  TREE_CHAT_TOOL_DECLARATIONS,
} from '../src/lib/treeChatTools.ts';
import { loadFamilyContentFromDisk } from '../src/server/familyContentLoader.ts';
import {
  createTreeMiddleware,
  loadTreeFromDisk,
  saveTreeToDisk,
} from '../src/server/treeApi.ts';
import type { FamilyTreeData } from '../src/types/familyTree.ts';

function makeSyntheticTree(): FamilyTreeData {
  const now = '2026-11-30T00:00:00.000Z';
  return {
    meta: {
      title: 'Sample Family Tree',
      sourceFile: 'Sample.ged',
      rootPersonId: 'I1',
      gedcomVersion: '5.5.1',
      charset: 'UTF-8',
      unpackedAt: now,
      updatedAt: now,
      mediaDir: './media',
      stats: {
        peopleCount: 7,
        familiesCount: 3,
        sourcesCount: 0,
        repositoriesCount: 0,
        mediaCount: 0,
        unresolvedMediaRefs: 0,
      },
    },
    people: {
      I1: {
        id: 'I1',
        givenName: 'Elena',
        surname: 'Orlandi',
        fullName: 'Elena Orlandi',
        sex: 'F',
        birth: { date: '10 MAY 1978', place: 'Detroit, Michigan, USA' },
        residences: [],
        events: [],
        notes: [],
        nameCitations: [],
        citations: [],
        media: [],
        familyAsSpouseIds: [],
        familyAsChildIds: ['F1'],
      },
      I2: {
        id: 'I2',
        givenName: 'Marco',
        surname: 'Orlandi',
        fullName: 'Marco Orlandi',
        sex: 'M',
        birth: { date: '4 APR 1948', place: 'Chicago, Illinois, USA' },
        residences: [{ date: '1975', place: 'Detroit, Michigan, USA' }],
        events: [],
        notes: [],
        nameCitations: [],
        citations: [],
        media: [],
        familyAsSpouseIds: ['F1'],
        familyAsChildIds: ['F2'],
      },
      I3: {
        id: 'I3',
        givenName: 'Claire',
        surname: 'Mercer',
        fullName: 'Claire Mercer',
        sex: 'F',
        birth: { date: '12 SEP 1950', place: 'Cleveland, Ohio, USA' },
        residences: [{ date: '1975', place: 'Detroit, Michigan, USA' }],
        events: [],
        notes: [],
        nameCitations: [],
        citations: [],
        media: [],
        familyAsSpouseIds: ['F1'],
        familyAsChildIds: ['F3'],
      },
      I4: {
        id: 'I4',
        givenName: 'Giovanni',
        surname: 'Orlandi',
        fullName: 'Giovanni Orlandi',
        sex: 'M',
        birth: { date: '1899', place: 'Bologna, Italy' },
        death: { deceased: true, date: '1980', place: 'Chicago, Illinois, USA' },
        residences: [{ date: '1922', place: 'Chicago, Illinois, USA' }],
        events: [],
        notes: ['Immigrated from northern Italy in 1921.'],
        nameCitations: [],
        citations: [],
        media: [],
        familyAsSpouseIds: ['F2'],
        familyAsChildIds: [],
      },
      I5: {
        id: 'I5',
        givenName: 'Maria',
        surname: 'Conti',
        fullName: 'Maria Conti',
        sex: 'F',
        birth: { date: '1903', place: 'Parma, Italy' },
        death: { deceased: true, date: '1985', place: 'Chicago, Illinois, USA' },
        residences: [],
        events: [],
        notes: [],
        nameCitations: [],
        citations: [],
        media: [],
        familyAsSpouseIds: ['F2'],
        familyAsChildIds: [],
      },
      I6: {
        id: 'I6',
        givenName: 'Arthur',
        surname: 'Mercer',
        fullName: 'Arthur Mercer',
        sex: 'M',
        birth: { date: '1918', place: 'Pittsburgh, Pennsylvania, USA' },
        death: { deceased: true, date: '1992', place: 'Cleveland, Ohio, USA' },
        residences: [],
        events: [],
        notes: [],
        nameCitations: [],
        citations: [],
        media: [],
        familyAsSpouseIds: ['F3'],
        familyAsChildIds: [],
      },
      I7: {
        id: 'I7',
        givenName: 'Helen',
        surname: 'Kowalski',
        fullName: 'Helen Kowalski',
        sex: 'F',
        birth: { date: '1920', place: 'Buffalo, New York, USA' },
        death: { deceased: true, date: '1998', place: 'Cleveland, Ohio, USA' },
        residences: [],
        events: [],
        notes: [],
        nameCitations: [],
        citations: [],
        media: [],
        familyAsSpouseIds: ['F3'],
        familyAsChildIds: [],
      },
    },
    families: {
      F1: { id: 'F1', husbandId: 'I2', wifeId: 'I3', childIds: ['I1'] },
      F2: { id: 'F2', husbandId: 'I4', wifeId: 'I5', childIds: ['I2'] },
      F3: { id: 'F3', husbandId: 'I6', wifeId: 'I7', childIds: ['I3'] },
    },
    sources: {},
    repositories: {},
    media: {},
  };
}

test('GEDCOM pack/unpack round-trip preserves people, families, and notes', () => {
  const tree = makeSyntheticTree();
  const ged = packGedcom(tree);
  assert.match(ged, /1 SOUR FamilyTreeApp/);
  assert.match(ged, /1 FILE Sample\.ged/);

  const unpacked = unpackGedcom(ged, { sourceFileName: 'Sample.ged' });
  assert.equal(Object.keys(unpacked.people).length, 7);
  assert.equal(Object.keys(unpacked.families).length, 3);
  assert.equal(unpacked.people.I4.fullName, 'Giovanni Orlandi');
  assert.equal(unpacked.people.I4.birth?.place, 'Bologna, Italy');
});

test('treeOps, layouts, relationships, and grandparental lines work generically', () => {
  let tree = makeSyntheticTree();
  const created = createPerson(tree, {
    givenName: 'Luca',
    surname: 'Orlandi',
    sex: 'M',
    birthDate: '1981',
  });
  tree = addChildToFamily(created.data, 'F1', created.personId);
  const great = createPerson(tree, {
    givenName: 'Pietro',
    surname: 'Orlandi',
    sex: 'M',
    birthDate: '1870',
    birthPlace: 'Bologna, Italy',
  });
  tree = addParentToPerson(great.data, 'I4', great.personId, 'father');

  assert.equal(describeRelationship(tree, 'I1', 'I4'), 'Grandfather');
  assert.equal(describeRelationship(tree, 'I1', 'I7'), 'Grandmother');
  assert.equal(describeRelationship(tree, 'I1', created.personId), 'Brother');

  const gp = buildGrandparentalLineIndex(tree, 'I1');
  assert.equal(gp.lines.length, 4);
  assert.equal(gp.lines[0].label, 'Paternal Orlandi');
  assert.equal(gp.lines[1].label, 'Paternal Conti');
  assert.equal(gp.lines[2].label, 'Maternal Mercer');
  assert.equal(gp.lines[3].label, 'Maternal Kowalski');

  const layout = computeTreeLayout(tree, 'I1', 'vertical', 4, 2);
  assert.ok(layout.nodes.length >= 7);
  assert.equal(resolvePersonFromParam(tree, 'elena-orlandi'), 'I1');
});

test('default migration engine maps US states and Europe without custom config', () => {
  resetActiveFamilyContent();
  const tree = makeSyntheticTree();
  assert.equal(resolveRawPlace('Bologna, Italy')?.hubId, 'europe_arrival');
  assert.equal(resolveRawPlace('Chicago, Illinois, USA')?.hubId, 'state_il');
  assert.equal(resolveRawPlace('Detroit, Michigan, USA')?.hubId, 'state_mi');

  const mig = buildMigrationData(tree, 'I1', 'ancestors');
  assert.ok(mig.hubs.length >= 4);
  assert.ok(mig.routes.some((r) => r.fromHubId === 'europe_arrival' && r.toHubId === 'state_il'));
  assert.ok(mig.eraBirthplaces.length > 0);
  assert.deepEqual(getMigrationEraPresets(), [1662, 1775, 1818, 1865, 1974]);
  assert.equal(getMigrationDefaultHubId(), 'westtn');

  // Verify northern New England states and Italy label/polygon support
  const stateAbbrs = new Set(US_STATES_GEO.map((s) => s.abbr));
  for (const abbr of ['VT', 'NH', 'ME']) {
    assert.ok(stateAbbrs.has(abbr), `Missing ${abbr} in US_STATES_GEO`);
    const st = US_STATES_GEO.find((s) => s.abbr === abbr)!;
    assert.ok(st.rings.length > 0 && st.label !== null);
  }
  const italy = EUROPE_COUNTRIES_GEO.find((c) => c.id === 'IT');
  assert.equal(italy?.name, 'ITALY');
  assert.ok(Array.isArray(italy?.label) && italy.label.length === 2);
});

test('familyContentLoader loads flat and per-track paternal/maternal history files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-content-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'family.config.json'),
      JSON.stringify({
        slug: 'orlandi-family-tree',
        title: 'Orlandi Family Tree',
        r2Bucket: 'orlandi-family-tree',
        historyTracks: [
          { id: 'paternal', label: 'Paternal Line', dir: 'paternal' },
          { id: 'maternal', label: 'Maternal Line', dir: 'maternal' },
        ],
      }),
    );

    fs.mkdirSync(path.join(tmpDir, 'history', 'paternal'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'history', 'maternal'), { recursive: true });

    fs.writeFileSync(
      path.join(tmpDir, 'history', 'paternal', 'narrative.md'),
      '# Paternal Orlandi History\n\nStory of [Giovanni Orlandi](person:I4) from Bologna.',
    );
    fs.writeFileSync(
      path.join(tmpDir, 'history', 'maternal', 'narrative.md'),
      '# Maternal Mercer History\n\nStory of [Arthur Mercer](person:I6) in Pittsburgh.',
    );
    fs.writeFileSync(
      path.join(tmpDir, 'history', 'paternal', 'documents.json'),
      JSON.stringify({
        plates: {
          bologna_ship: {
            id: 'bologna_ship',
            tag: 'MANIFEST',
            title: 'Passenger Manifest',
            caption: '1921 arrival',
            subjectPersonIds: ['I4'],
            requiredAnyIds: ['I4'],
            items: [{ file: './media/ship.jpg', mediaId: 'M1', label: 'Manifest', alt: 'Manifest' }],
          },
        },
        headingRules: [{ pattern: 'bologna|orlandi', plateIds: ['bologna_ship'] }],
      }),
    );
    fs.writeFileSync(
      path.join(tmpDir, 'history', 'maternal', 'inset-maps.json'),
      JSON.stringify({
        lineColors: { mercer: { label: 'Mercer', color: '#A6721B', pillDot: '#E5B75B' } },
        maps: {
          great_lakes: {
            id: 'great_lakes',
            caption: 'GREAT LAKES',
            lonMin: -85,
            lonMax: -77,
            latMin: 40,
            latMax: 44,
            pins: [{ lon: -81.69, lat: 41.5, label: 'Cleveland' }],
          },
        },
        headingRules: [{ pattern: 'mercer', mapId: 'great_lakes' }],
      }),
    );
    fs.writeFileSync(
      path.join(tmpDir, 'history', 'wiki-links.json'),
      JSON.stringify({
        topics: {
          Bologna: {
            slug: 'Bologna',
            title: 'Bologna',
            kind: 'location',
            subtitle: 'Emilia-Romagna, Italy',
            summary: 'Historic capital of Emilia-Romagna in northern Italy.',
          },
        },
        autoLinkRules: [{ pattern: '\\bBologna\\b', slug: 'Bologna' }],
      }),
    );

    fs.writeFileSync(
      path.join(tmpDir, 'history', 'migration.json'),
      JSON.stringify({
        hubs: {
          detroit_mi: {
            id: 'detroit_mi',
            name: 'Detroit, Michigan',
            shortLabel: 'Detroit, MI',
            lon: -83.05,
            lat: 42.33,
            region: 'midwest',
            labelOffset: [9, 3, 'start'],
            stateCode: 'MI',
            major: true,
          },
        },
        placeRules: [{ hubId: 'detroit_mi', stateCode: 'MI', keywords: ['detroit', 'michigan'] }],
        regions: [{ id: 'midwest', label: 'Midwest', shortLabel: 'Midwest' }],
        eraPresets: [1635, 1700, 1790, 1850, 1900, 1935],
        defaultHubId: 'detroit_mi',
      }),
    );

    const bundle = loadFamilyContentFromDisk(tmpDir);
    setActiveFamilyContent(bundle);

    assert.equal(bundle.config.title, 'Orlandi Family Tree');
    assert.deepEqual(getMigrationEraPresets(), [1635, 1700, 1790, 1850, 1900, 1935]);
    assert.equal(getMigrationDefaultHubId(), 'detroit_mi');
    assert.ok(getHistoryDocumentPlates().bologna_ship);
    assert.deepEqual(matchHistoryDocumentPlateIds('Paternal Orlandi History'), ['bologna_ship']);
    assert.ok(getHistoryInsetMaps().great_lakes);
    assert.equal(matchHistoryInsetMapId('Maternal Mercer History'), 'great_lakes');
    assert.equal(getLocalWikiFallback('Bologna')?.title, 'Bologna');
    assert.match(linkWikipediaTopicsInMarkdown('Born in Bologna.'), /wikipedia\.org\/wiki\/Bologna/);

    const tree = makeSyntheticTree();
    const pat = resolvePersonAncestorHistory(tree, 'I1', { track: 'paternal' });
    const mat = resolvePersonAncestorHistory(tree, 'I1', { track: 'maternal' });
    const combined = resolvePersonAncestorHistory(tree, 'I1', { track: 'all' });

    assert.equal(pat.source, 'track');
    assert.match(pat.markdown, /Giovanni Orlandi/);
    assert.equal(mat.source, 'track');
    assert.match(mat.markdown, /Arthur Mercer/);
    assert.equal(combined.source, 'track');
    assert.match(combined.markdown, /Giovanni Orlandi/);
    assert.match(combined.markdown, /Arthur Mercer/);
    assert.deepEqual(findVisibleRawRecordIds(combined.markdown), []);

    // Generated branch-filtered histories also isolate paternal vs. maternal ancestors
    const genPat = generateAncestorHistory(tree, 'I1', { branchFilter: 'paternal' });
    const genMat = generateAncestorHistory(tree, 'I1', { branchFilter: 'maternal' });
    assert.match(genPat, /Giovanni Orlandi/);
    assert.doesNotMatch(genPat, /Arthur Mercer/);
    assert.match(genMat, /Arthur Mercer/);
    assert.doesNotMatch(genMat, /Giovanni Orlandi/);
    assert.deepEqual(findVisibleRawRecordIds(genPat), []);
    assert.deepEqual(findVisibleRawRecordIds(genMat), []);
  } finally {
    resetActiveFamilyContent();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('loadTreeFromDisk and HTTP API handle both empty and populated archives cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-api-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'family.config.json'),
      JSON.stringify({ slug: 'orlandi-family-tree', title: 'Orlandi Family Tree' }),
    );

    // Empty archive (before first .ged unpack) loads without throwing
    const empty = loadTreeFromDisk(tmpDir);
    assert.equal(empty.meta.title, 'Orlandi Family Tree');
    assert.equal(Object.keys(empty.people).length, 0);

    // Save populated tree and test HTTP API
    const tree = makeSyntheticTree();
    saveTreeToDisk(tmpDir, tree);
    const mw = createTreeMiddleware(tmpDir);
    const server = http.createServer((req, res) => {
      void mw(req, res, () => {
        res.statusCode = 404;
        res.end('not found');
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/tree`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as FamilyTreeData;
      assert.equal(Object.keys(body.people).length, 7);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('note formatter, normalize, staticSite PBKDF2, wiki URL parser, and 3-way merge work cleanly', async () => {
  const blocks = parseNoteBlocks('# Title\n\nParagraph with [Link](https://example.com)');
  assert.equal(blocks[0].kind, 'heading');
  assert.equal(parseWikipediaSlug('https://en.wikipedia.org/wiki/Bologna'), 'Bologna');

  const salt = '0123456789abcdef0123456789abcdef';
  const jsHash = await deriveFolderSecret('test-pass', salt, 1000);
  const nodeHash = crypto.pbkdf2Sync('test-pass', Buffer.from(salt, 'hex'), 1000, 16, 'sha256').toString('hex');
  assert.equal(jsHash, nodeHash);

  const base = makeSyntheticTree();
  const { data: cleaned } = cleanupTreeData(base);
  assert.equal(Object.keys(cleaned.people).length, 7);
  assert.equal(normalizePlace('Prince Georges County, Maryland, USA'), "Prince George's County, Maryland, USA");
  assert.equal(normalizePlace('Prince George County, Virginia, USA'), 'Prince George County, Virginia, USA');
  assert.equal(normalizePlace("Prince George's County, Virginia, USA"), 'Prince George County, Virginia, USA');

  const local = updatePerson(base, 'I1', (p) => ({ ...p, nickname: 'Ellie' }));
  const remote = updatePerson(base, 'I2', (p) => ({ ...p, nickname: 'Marc' }));
  const merged = mergeTrees(base, local, remote);
  assert.equal(merged.conflicts.length, 0);
  assert.equal(merged.merged.people.I1.nickname, 'Ellie');
  assert.equal(merged.merged.people.I2.nickname, 'Marc');
});

test('FAMILY_THEME env var overrides default palette and normalizes aliases', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-theme-'));
  const prevTheme = process.env.FAMILY_THEME;
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'family.config.json'),
      JSON.stringify({ slug: 'sample-tree', title: 'Sample Tree' }),
    );
    delete process.env.FAMILY_THEME;
    assert.equal(loadFamilyContentFromDisk(tmpDir).config.theme, 'forest');

    process.env.FAMILY_THEME = 'violet';
    assert.equal(loadFamilyContentFromDisk(tmpDir).config.theme, 'indigo');

    process.env.FAMILY_THEME = 'savoy-blue';
    assert.equal(loadFamilyContentFromDisk(tmpDir).config.theme, 'savoy');

    process.env.FAMILY_THEME = 'crimson';
    assert.equal(loadFamilyContentFromDisk(tmpDir).config.theme, 'oxblood');

    delete process.env.FAMILY_THEME;
    fs.writeFileSync(path.join(tmpDir, '.env'), 'FAMILY_THEME=indigo\n');
    assert.equal(loadFamilyContentFromDisk(tmpDir).config.theme, 'indigo');
  } finally {
    if (prevTheme === undefined) delete process.env.FAMILY_THEME;
    else process.env.FAMILY_THEME = prevTheme;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('FamilyConfig defaultRootPersonId and defaultDescendantDepth (including 0) wire through urlState cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-defaults-'));
  try {
    const tree = makeSyntheticTree();

    // Unconfigured fallback matches Johnson defaults (desc = 2, root = meta.rootPersonId)
    resetActiveFamilyContent();
    assert.equal(getDefaultDescendantDepth(), DEFAULT_DESCENDANT_DEPTH);
    assert.equal(getDefaultRootPersonId(tree), 'I1');
    assert.equal(parseUiStateFromSearch(tree, '').descendantDepth, DEFAULT_DESCENDANT_DEPTH);

    // Configured with defaultDescendantDepth: 0 and defaultRootPersonId: 'I2'
    fs.writeFileSync(
      path.join(tmpDir, 'family.config.json'),
      JSON.stringify({
        slug: 'orlandi-family-tree',
        title: 'Orlandi Family Tree',
        defaultRootPersonId: 'I2',
        defaultDescendantDepth: 0,
      }),
    );
    const bundle = loadFamilyContentFromDisk(tmpDir);
    assert.equal(bundle.config.defaultRootPersonId, 'I2');
    assert.equal(bundle.config.defaultDescendantDepth, 0);

    setActiveFamilyContent(bundle);
    assert.equal(getDefaultDescendantDepth(), 0);
    assert.equal(getDefaultRootPersonId(tree), 'I2');

    // Empty search string defaults to desc = 0; explicit ?desc=1 overrides cleanly
    assert.equal(parseUiStateFromSearch(tree, '').descendantDepth, 0);
    assert.equal(parseUiStateFromSearch(tree, '?desc=1').descendantDepth, 1);

    // buildUiStateUrl omits ?desc= when at configured default (0), includes ?desc=2 when toggled
    const cleanUrl = buildUiStateUrl(
      tree,
      {
        section: 'tree',
        rootPersonId: 'I2',
        focusPersonId: 'I2',
        selectedPersonId: null,
        drawerTab: 'overview',
        viewMode: DEFAULT_VIEW_MODE,
        ancestorDepth: DEFAULT_ANCESTOR_DEPTH,
        descendantDepth: 0,
        viewport: { zoom: 'fit' },
      },
      'http://localhost:5175/',
      { defaultRootPersonId: 'I2' },
    );
    assert.equal(cleanUrl, 'http://localhost:5175/');

    const toggledUrl = buildUiStateUrl(
      tree,
      {
        section: 'tree',
        rootPersonId: 'I2',
        focusPersonId: 'I2',
        selectedPersonId: null,
        drawerTab: 'overview',
        viewMode: DEFAULT_VIEW_MODE,
        ancestorDepth: DEFAULT_ANCESTOR_DEPTH,
        descendantDepth: 2,
        viewport: { zoom: 'fit' },
      },
      'http://localhost:5175/',
      { defaultRootPersonId: 'I2' },
    );
    assert.equal(toggledUrl, 'http://localhost:5175/?desc=2');

    // Invalid configured defaultRootPersonId falls back safely to meta.rootPersonId
    setActiveFamilyContent({
      ...bundle,
      config: { ...bundle.config, defaultRootPersonId: 'I9999' },
    });
    assert.equal(getDefaultRootPersonId(tree), 'I1');
  } finally {
    resetActiveFamilyContent();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('dynamic favicon resolves family initial, strips leading "The ", and honors config and FAVICON_LETTER env overrides', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-favicon-'));
  const prevFavicon = process.env.FAVICON_LETTER;
  try {
    delete process.env.FAVICON_LETTER;

    assert.equal(resolveFaviconLetter({ title: 'Orlandi Family Tree' }), 'O');
    assert.equal(resolveFaviconLetter({ title: 'The Orlandi Family Tree' }), 'O');
    assert.equal(resolveFaviconLetter({ title: 'Johnson Family Tree' }), 'J');
    assert.equal(resolveFaviconLetter({ title: '---', slug: 'orlandi-family-tree' }), 'O');
    assert.equal(resolveFaviconLetter({ title: '---', slug: '---' }), 'F');
    assert.equal(
      resolveFaviconLetter({ title: 'Orlandi Family Tree', faviconLetter: 'r' }),
      'R',
    );
    assert.equal(
      resolveFaviconLetter({ title: 'Orlandi Family Tree', faviconLetter: 'r', envLetter: ' z ' }),
      'Z',
    );

    const { svg, letter } = buildFaviconSvg({ title: 'The Orlandi Family Tree', palette: 'indigo' });
    assert.equal(letter, 'O');
    assert.match(svg, /fill="#1A3B7C"/);
    assert.match(svg, />O<\/text>/);

    const savoyFav = buildFaviconSvg({ title: 'The Orlandi Family Tree', palette: 'savoy' });
    assert.equal(savoyFav.letter, 'O');
    assert.match(savoyFav.svg, /fill="#3357B0"/);

    const oxbloodFav = buildFaviconSvg({ title: 'Johnson Family Tree', palette: 'oxblood' });
    assert.equal(oxbloodFav.letter, 'J');
    assert.match(oxbloodFav.svg, /fill="#842534"/);

    const shamrockFav = buildFaviconSvg({
      title: "O'Farrell Family Tree",
      palette: 'forest',
      faviconIcon: 'clover',
    });
    assert.equal(shamrockFav.icon, 'shamrock');
    assert.match(shamrockFav.svg, /#1F9D52/);
    assert.doesNotMatch(shamrockFav.svg, /<text/);

    fs.writeFileSync(
      path.join(tmpDir, 'family.config.json'),
      JSON.stringify({
        slug: 'orlandi-family-tree',
        title: 'Orlandi Family Tree',
        faviconLetter: 'r',
        faviconIcon: 'irish-clover',
      }),
    );
    assert.equal(loadFamilyContentFromDisk(tmpDir).config.faviconLetter, 'R');
    assert.equal(loadFamilyContentFromDisk(tmpDir).config.faviconIcon, 'shamrock');

    process.env.FAVICON_LETTER = 'd';
    assert.equal(loadFamilyContentFromDisk(tmpDir).config.faviconLetter, 'D');
  } finally {
    if (prevFavicon === undefined) delete process.env.FAVICON_LETTER;
    else process.env.FAVICON_LETTER = prevFavicon;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runMediaUploadBatch uploads files sequentially, reports progress, handles partial failures, and halts on auth errors', async () => {
  const tree = makeSyntheticTree();
  const f1 = new File(['aaa'], 'one.jpg', { type: 'image/jpeg' });
  const f2 = new File(['bbb'], 'two.jpg', { type: 'image/jpeg' });
  const f3 = new File(['ccc'], 'three.jpg', { type: 'image/jpeg' });

  const progressEvents: MediaUploadProgress[] = [];
  const uploadedIds: string[] = [];
  let seq = 0;

  const partial = await runMediaUploadBatch(
    [f1, f2, f3],
    async (file) => {
      if (file.name === 'two.jpg') throw new Error('Corrupt file');
      seq += 1;
      return {
        item: {
          id: `M${seq}`,
          file: `./media/${file.name}`,
          filename: file.name,
          format: 'jpg',
          type: 'PHOTO',
          title: file.name.replace(/\.jpg$/, ''),
          sizeBytes: file.size,
        },
        meta: {
          ...tree.meta,
          stats: { ...tree.meta.stats, mediaCount: seq },
        },
        etag: `"etag-${seq}"`,
      };
    },
    {
      onProgress: (p) => progressEvents.push(p),
      onFileUploaded: (res) => uploadedIds.push(res.item.id),
    },
  );

  assert.deepEqual(
    partial.uploaded.map((m) => m.filename),
    ['one.jpg', 'three.jpg'],
  );
  assert.deepEqual(uploadedIds, ['M1', 'M2']);
  assert.equal(partial.latestEtag, '"etag-2"');
  assert.equal(partial.latestMeta?.stats.mediaCount, 2);
  assert.deepEqual(partial.failed, [{ filename: 'two.jpg', error: 'Corrupt file' }]);
  assert.equal(formatUploadBatchError(partial), 'Failed to upload two.jpg: Corrupt file');
  assert.equal(progressEvents.length, 4);
  assert.deepEqual(progressEvents[0], { completed: 0, total: 3, currentFile: 'one.jpg' });
  assert.deepEqual(progressEvents[3], { completed: 3, total: 3, currentFile: '' });

  assert.equal(formatUploadButtonLabel(false, null), 'Upload');
  assert.equal(formatUploadButtonLabel(true, { completed: 0, total: 1, currentFile: 'a.jpg' }), 'Uploading...');
  assert.equal(formatUploadButtonLabel(true, { completed: 1, total: 4, currentFile: 'b.jpg' }), 'Uploading 2/4...');

  class AuthErr extends Error {}
  const attempted: string[] = [];
  const authStop = await runMediaUploadBatch(
    [f1, f2, f3],
    async (file) => {
      attempted.push(file.name);
      throw new AuthErr('Authentication required');
    },
    { isUnauthorizedError: (err) => err instanceof AuthErr },
  );
  assert.equal(authStop.unauthorized, true);
  assert.deepEqual(attempted, ['one.jpg']);
});

test('POST /api/media/upload handles multiple concurrent uploads and duplicate filenames without colliding', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-multi-upload-'));
  try {
    const tree = makeSyntheticTree();
    saveTreeToDisk(tmpDir, tree);
    const mw = createTreeMiddleware(tmpDir);
    const server = http.createServer((req, res) => {
      void mw(req, res, () => {
        res.statusCode = 404;
        res.end('not found');
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    try {
      const uploads = [
        { filename: 'reunion.jpg', body: 'photo-1' },
        { filename: 'reunion.jpg', body: 'photo-2' },
        { filename: 'reunion.jpg', body: 'photo-3' },
        { filename: 'clip.mp4', body: 'video-1' },
      ];
      const responses = await Promise.all(
        uploads.map(async (u) => {
          const params = new URLSearchParams({ filename: u.filename });
          const res = await fetch(`http://127.0.0.1:${addr.port}/api/media/upload?${params.toString()}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: u.body,
          });
          assert.equal(res.status, 201);
          return (await res.json()) as { item: { id: string; filename: string; type: string } };
        }),
      );

      const ids = new Set(responses.map((r) => r.item.id));
      const filenames = responses.map((r) => r.item.filename).sort();
      assert.equal(ids.size, 4);
      assert.deepEqual(filenames, ['clip.mp4', 'reunion-2.jpg', 'reunion-3.jpg', 'reunion.jpg']);

      const reloaded = loadTreeFromDisk(tmpDir);
      assert.equal(Object.keys(reloaded.media).length, 4);
      assert.equal(reloaded.meta.stats.mediaCount, 4);
      for (const name of filenames) {
        assert.ok(fs.existsSync(path.join(tmpDir, 'media', name)), `Expected media/${name} on disk`);
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('getPersonResearchLinks excludes private Tailscale and Family Photo Library links', () => {
  const tree = makeSyntheticTree();
  tree.media.M1 = {
    id: 'M1',
    file: './media/portrait.jpg',
    filename: 'portrait.jpg',
    format: 'jpg',
    type: 'PHOTO',
    title: 'Portrait',
    sourceUrl: 'https://nas.tail54747.ts.net:8670/people/Elena',
    sourceLabel: 'Family Photo Library: Elena',
  };
  tree.media.M2 = {
    id: 'M2',
    file: './media/census.jpg',
    filename: 'census.jpg',
    format: 'jpg',
    type: 'PHOTO',
    title: '1950 Census',
    sourceUrl: 'https://archive.org/details/1950-census',
    sourceLabel: '1950 U.S. Census (Internet Archive)',
  };
  tree.people.I1.media = [{ mediaId: 'M1' }, { mediaId: 'M2' }];

  const links = getPersonResearchLinks(tree, 'I1');
  assert.equal(links.length, 1);
  assert.equal(links[0].url, 'https://archive.org/details/1950-census');
});

test('computeTreeLayout places center siblings without overlap in vertical and horizontal modes and urlState persists sib', () => {
  let tree = makeSyntheticTree();
  const s1 = createPerson(tree, { givenName: 'Sofia', surname: 'Orlandi', sex: 'F', birthDate: '1975' });
  tree = addChildToFamily(s1.data, 'F1', s1.personId);
  const s2 = createPerson(tree, { givenName: 'Luca', surname: 'Orlandi', sex: 'M', birthDate: '1981' });
  tree = addChildToFamily(s2.data, 'F1', s2.personId);
  // Add a maternal half-sibling (child of mother I3 in another family F4)
  const hs = createPerson(tree, { givenName: 'Clara', surname: 'Mercer', sex: 'F', birthDate: '1972' });
  tree = hs.data;
  tree.families.F4 = { id: 'F4', wifeId: 'I3', childIds: [hs.personId] };
  tree.people.I3.familyAsSpouseIds.push('F4');
  tree.people[hs.personId].familyAsChildIds.push('F4');

  assert.equal(describeRelationship(tree, 'I1', s1.personId), 'Sister');
  assert.equal(describeRelationship(tree, 'I1', hs.personId), 'Half-sister');

  for (const mode of ['vertical', 'horizontal'] as const) {
    const withoutSibs = computeTreeLayout(tree, 'I1', mode, 3, 1, false);
    assert.equal(withoutSibs.nodes.filter((n) => n.isSibling).length, 0);

    const withSibs = computeTreeLayout(tree, 'I1', mode, 3, 1, true);
    const fullSibNodes = withSibs.nodes.filter((n) => n.isSibling && !n.isHalfSibling);
    const halfSibNodes = withSibs.nodes.filter((n) => n.isHalfSibling);
    assert.deepEqual(
      fullSibNodes.map((n) => n.personId),
      [s1.personId, s2.personId],
    );
    assert.deepEqual(
      halfSibNodes.map((n) => n.personId),
      [hs.personId],
    );

    // Verify half-sibling connector attaches to mother I3 and never to father I2
    const motherEdgeKey = mode === 'horizontal' ? 'h-msib-parent' : 'v-msib-stem';
    const fatherEdgeKey = mode === 'horizontal' ? 'h-psib-parent' : 'v-psib-stem';
    assert.ok(withSibs.edges.some((e) => e.key === motherEdgeKey));
    assert.equal(withSibs.edges.some((e) => e.key === fatherEdgeKey), false);

    for (let i = 0; i < withSibs.nodes.length; i++) {
      for (let j = i + 1; j < withSibs.nodes.length; j++) {
        const a = withSibs.nodes[i];
        const b = withSibs.nodes[j];
        const overlaps =
          a.x < b.x + b.width &&
          a.x + a.width > b.x &&
          a.y < b.y + b.height &&
          a.y + a.height > b.y;
        assert.equal(overlaps, false, `Overlap in ${mode} mode between ${a.key} and ${b.key}`);
      }
    }
  }

  assert.equal(parseUiStateFromSearch(tree, '').showSiblings, true);
  assert.equal(parseUiStateFromSearch(tree, '?sib=0').showSiblings, false);
  assert.equal(parseUiStateFromSearch(tree, '?sib=1').showSiblings, true);

  const hiddenUrl = buildUiStateUrl(
    tree,
    {
      section: 'tree',
      rootPersonId: 'I1',
      focusPersonId: 'I1',
      selectedPersonId: null,
      drawerTab: 'overview',
      viewMode: DEFAULT_VIEW_MODE,
      ancestorDepth: DEFAULT_ANCESTOR_DEPTH,
      descendantDepth: DEFAULT_DESCENDANT_DEPTH,
      showSiblings: false,
      viewport: { zoom: 'fit' },
    },
    'http://localhost:5175/',
    { defaultRootPersonId: 'I1' },
  );
  assert.equal(hiddenUrl, 'http://localhost:5175/?sib=0');
});

test('computeSeedEdits tracks factual edits and additions while ignoring media, Summary notes, and place formatting noise', async () => {
  const seed = makeSyntheticTree();
  const baseline = buildSeedBaseline(seed);

  // Media-only, Summary-note-only, and formatting-only edits should produce zero entries
  const noiseOnly = structuredClone(seed);
  noiseOnly.media.M1 = {
    id: 'M1',
    file: './media/photo.jpg',
    filename: 'photo.jpg',
    format: 'jpg',
    type: 'PHOTO',
    title: 'Portrait',
  };
  noiseOnly.people.I1.media.push({ mediaId: 'M1', isPrimary: true });
  noiseOnly.people.I1.notes.unshift({ title: 'Summary', body: 'Auto-generated summary.' });
  noiseOnly.people.I4.birth = { date: '1899', place: 'Bologna, Italy' };
  noiseOnly.people.I2.birth = { date: '4 APR 1948', place: 'Chicago, Illinois, United States of America' };
  const noiseReport = computeSeedEdits(baseline, noiseOnly);
  assert.equal(noiseReport.totalCount, 0);

  // Real factual edits and additions are detected and categorized
  let edited = structuredClone(seed);
  edited = updatePerson(edited, 'I1', (p) => ({
    ...p,
    nickname: 'Ellie',
    notes: [...p.notes, { title: 'Research note', body: 'Confirmed from Detroit vital index.' }],
  }));
  edited = updatePerson(edited, 'I4', (p) => ({
    ...p,
    death: { ...p.death, deceased: true, date: '15 MAY 1980', place: 'Chicago, Illinois, USA' },
  }));
  const newChild = createPerson(edited, {
    givenName: 'Sofia',
    surname: 'Orlandi',
    sex: 'F',
    birthDate: '1983',
  });
  edited = addChildToFamily(newChild.data, 'F1', newChild.personId);
  edited.families.F1.marriage = { date: '14 JUN 1974', place: 'Detroit, Michigan, USA' };

  const report = computeSeedEdits(baseline, edited);
  assert.equal(report.counts.added, 1);
  assert.equal(report.counts.edited, 2);
  assert.equal(report.counts.family, 1);
  assert.equal(report.counts.removed, 0);
  assert.equal(report.entries[0].category, 'added');
  assert.equal(report.entries[0].personId, newChild.personId);

  const i1Edit = report.entries.find((e) => e.personId === 'I1' && e.category === 'edited');
  assert.ok(i1Edit);
  assert.ok(i1Edit.changes.some((c) => c.field === 'Nickname' && c.kind === 'added' && c.after === 'Ellie'));
  assert.ok(i1Edit.changes.some((c) => c.field === 'Note' && c.kind === 'added'));

  const famEdit = report.entries.find((e) => e.familyId === 'F1');
  assert.ok(famEdit);
  assert.ok(famEdit.changes.some((c) => c.field === 'Marriage date' && c.after === '14 JUN 1974'));
  assert.ok(famEdit.changes.some((c) => c.field === 'Child' && c.kind === 'added' && c.after === 'Sofia Orlandi'));

  // Verify GET /api/seed middleware serves the seed baseline from defaultSeedFile
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-seed-api-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'seeds'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'seeds', 'Sample.ged'), packGedcom(seed));
    fs.writeFileSync(
      path.join(tmpDir, 'family.config.json'),
      JSON.stringify({ slug: 'sample-tree', title: 'Sample Tree', defaultSeedFile: 'seeds/Sample.ged' }),
    );
    saveTreeToDisk(tmpDir, edited);

    const mw = createTreeMiddleware(tmpDir);
    const server = http.createServer((req, res) => {
      void mw(req, res, () => {
        res.statusCode = 404;
        res.end('not found');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/seed`);
      assert.equal(res.status, 200);
      const served = (await res.json()) as { sourceFile: string; people: Record<string, unknown> };
      assert.equal(served.sourceFile, 'Sample.ged');
      assert.equal(Object.keys(served.people).length, 7);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('collectSectionPersonIdsByHeadingIdx aggregates nested subsections for h2 headings and isolates h3 headings', () => {
  const md = [
    '# Family History',
    '',
    '## 1. Combined origins',
    'Intro paragraph mentioning **[Arthur Mercer](person:I6)**.',
    '',
    '### First branch',
    '- **[Giovanni Orlandi](person:I4)** and **[Lucia Conti](person:I5)**.',
    '',
    '### Second branch',
    'Later notes on **[Martha Bell](person:I7)**.',
    '',
    '## 2. Next chapter',
    'Only **[Giovanni Orlandi](person:I4)** appears here.',
  ].join('\n');

  const blocks = parseNoteBlocks(md);
  const byHeading = collectSectionPersonIdsByHeadingIdx(blocks);

  const h2FirstIdx = blocks.findIndex((b) => b.kind === 'heading' && b.level === 2);
  const h3Indices = blocks
    .map((b, idx) => (b.kind === 'heading' && b.level === 3 ? idx : -1))
    .filter((idx) => idx !== -1);
  const h2SecondIdx = blocks.findLastIndex((b) => b.kind === 'heading' && b.level === 2);

  assert.deepEqual(byHeading.get(h2FirstIdx), ['I6', 'I4', 'I5', 'I7']);
  assert.deepEqual(byHeading.get(h3Indices[0]), ['I4', 'I5']);
  assert.deepEqual(byHeading.get(h3Indices[1]), ['I7']);
  assert.deepEqual(byHeading.get(h2SecondIdx), ['I4']);
});

test('sanitizeBlocksForPrint strips video callouts, video link lists, action links, and bare URLs while keeping prose intact', () => {
  const tokensText = (tokens: InlineToken[]): string =>
    tokens
      .map((t) =>
        t.kind === 'link'
          ? t.label
          : (t.kind === 'bold' || t.kind === 'italic') && t.tokens
            ? tokensText(t.tokens)
            : t.text,
      )
      .join('');

  const mediaById = {
    M1169: {
      id: 'M1169',
      file: './media/Orlandi_Family_History.mp4',
      filename: 'Orlandi_Family_History.mp4',
      format: 'mp4',
      type: 'VIDEO' as const,
      title: 'Orlandi Family History Documentary',
    },
    M206: {
      id: 'M206',
      file: './media/lucille.mp4',
      filename: 'lucille.mp4',
      format: 'mp4',
      type: 'VIDEO' as const,
      title: 'Lucille Johnson 2002 Interview',
    },
    M207: {
      id: 'M207',
      file: './media/maye1.mp4',
      filename: 'maye1.mp4',
      format: 'mp4',
      type: 'VIDEO' as const,
      title: 'Maye Goodwin Property Walk (Part 1)',
    },
    M223: {
      id: 'M223',
      file: './media/maye2.mp4',
      filename: 'maye2.mp4',
      format: 'mp4',
      type: 'VIDEO' as const,
      title: 'Maye Goodwin Interview (Part 2)',
    },
    M941: {
      id: 'M941',
      file: './media/1833_death.jpg',
      filename: '1833_death.jpg',
      format: 'jpg',
      type: 'PHOTO' as const,
      title: '1833 Sora death act',
    },
  };

  const md = [
    '# History of the ancestors of Ralph Americo Orlandi',
    '',
    '> **Family documentary:** **[Watch the Orlandi Family History Documentary (18 min)](media:M1169)**, a narrated history of all four grandparental lines set to traditional Italian mandolin music.',
    '',
    'This history traces **[Ralph Americo Orlandi](person:I29)** in [Detroit](https://en.wikipedia.org/wiki/Detroit). His [1833 Sora death act](media:M941) identifies his birthplace.',
    '',
    '> "We arrived in 1923," recalled **[Americo Stefano Orlandi](person:I24)**.',
    '',
    'Both grandmothers preserved their memories in June 2002 video interviews stored in this archive: [Lucille Johnson 2002 Interview](media:M206), [Maye Goodwin Property Walk (Part 1)](media:M207), and [Maye Goodwin Interview (Part 2)](media:M223).',
    '',
    '- Called "Thomas Creasy" by grandmother **[Lucille Evans](person:I5)** in her [2002 interview](media:M206).',
    '',
    '[Watch the Johnson Family History Documentary (26 min)](media:M353)',
    '',
    'A June 25, 1967 announcement notes his marriage. [Watch the Orlandi Family History Documentary (18 min)](media:M1169).',
    '',
    'Born in 1851 (http://dl.antenati.san.beniculturali.it/record.jpg).',
    '',
    'https://example.com/standalone-url',
    '',
    '*(Note on oral tradition: speculated in [1833 Sora death act](media:M941) that **[Ralph Americo Orlandi](person:I29)** lived nearby.)*',
  ].join('\n');

  const cleaned = sanitizeBlocksForPrint(parseNoteBlocks(md), mediaById);
  const paragraphs = cleaned
    .filter((b) => b.kind === 'paragraph')
    .map((b) => b.lines.map(tokensText).join('\n'));
  const quotes = cleaned
    .filter((b) => b.kind === 'quote')
    .map((b) => b.lines.map(tokensText).join('\n'));
  const listItems = cleaned
    .filter((b) => b.kind === 'ul')
    .flatMap((b) => b.items.map(tokensText));

  // Documentary blockquote callout is omitted; historical blockquote stays
  assert.deepEqual(quotes, ['"We arrived in 1923," recalled Americo Stefano Orlandi.']);

  // Video link list, standalone watch link, inline watch sentence, and bare URLs are removed cleanly
  assert.deepEqual(paragraphs, [
    'This history traces Ralph Americo Orlandi in Detroit. His 1833 Sora death act identifies his birthplace.',
    'Both grandmothers preserved their memories in June 2002 video interviews.',
    'A June 25, 1967 announcement notes his marriage.',
    'Born in 1851.',
    '(Note on oral tradition: speculated in 1833 Sora death act that Ralph Americo Orlandi lived nearby.)',
  ]);

  // Grammatical inline reference remains intact
  assert.deepEqual(listItems, [
    'Called "Thomas Creasy" by grandmother Lucille Evans in her 2002 interview.',
  ]);
});

test('history documents title themselves after Father and Mother so they can be shared with siblings', () => {
  const tree = makeSyntheticTree();
  // Add a full sibling of I1 (same parents I2 Marco Orlandi and I3 Claire Mercer)
  const sib = createPerson(tree, {
    givenName: 'Lucas',
    surname: 'Orlandi',
    sex: 'M',
    birthDate: '1982',
  });
  const withSib = addChildToFamily(sib.data, 'F1', sib.personId);
  withSib.people.I1.ancestorHistory = [
    '# History of the ancestors of Elena Orlandi',
    '',
    'This history traces the documented ancestry of **[Elena Orlandi](person:I1)** (born March 1980 in Michigan) across **5 ancestral generations** (6 generations including Elena).',
    '',
    "Elena's paternal grandfather **[Giovanni Orlandi](person:I4)** and Elena's maternal grandmother **[Martha Bell](person:I7)** anchored the family.",
    '',
    '| Family Member | Relation to Elena |',
    '| --- | --- |',
    '| Giovanni Orlandi | Grandfather |',
  ].join('\n');

  // Subject helper uses "{Father} and {Mother}" for combined, single parent for tracks, and person fallback when no parents exist
  const allSubj = getHistorySubjectInfo(withSib, 'I1', 'all');
  assert.equal(allSubj.title, 'History of Marco Orlandi and Claire Mercer');
  assert.equal(allSubj.subjectLabel, 'Marco Orlandi and Claire Mercer');
  assert.equal(allSubj.usesParents, true);
  assert.match(allSubj.headerSubtitle, /^Marco Orlandi \(.*\) and Claire Mercer \(.*\)$/);

  const patSubj = getHistorySubjectInfo(withSib, 'I1', 'paternal');
  assert.equal(patSubj.title, 'History of Marco Orlandi');
  const matSubj = getHistorySubjectInfo(withSib, 'I1', 'maternal');
  assert.equal(matSubj.title, 'History of Claire Mercer');

  const noParentSubj = getHistorySubjectInfo(withSib, 'I4', 'all');
  assert.equal(noParentSubj.title, 'History of Giovanni Orlandi');
  assert.equal(noParentSubj.usesParents, false);

  // Both siblings get identical parent-centered Markdown with zero mentions of either child
  const elenaHist = resolvePersonAncestorHistory(withSib, 'I1');
  const lucasHist = resolvePersonAncestorHistory(withSib, sib.personId);
  assert.equal(elenaHist.source, 'own');
  assert.equal(lucasHist.source, 'sibling');
  assert.equal(elenaHist.markdown, lucasHist.markdown);
  assert.match(elenaHist.markdown, /^# History of Marco Orlandi and Claire Mercer\n/);
  assert.match(
    elenaHist.markdown,
    /This history traces the documented ancestry of \*\*\[Marco Orlandi\]\(person:I2\)\*\* and \*\*\[Claire Mercer\]\(person:I3\)\*\* across \*\*5 ancestral generations\*\*\./,
  );
  assert.match(elenaHist.markdown, /Marco's father \*\*\[Giovanni Orlandi\]\(person:I4\)\*\*/);
  assert.match(elenaHist.markdown, /Claire's mother \*\*\[Martha Bell\]\(person:I7\)\*\*/);
  assert.match(elenaHist.markdown, /\| Family Member \| Relation \|/);
  assert.doesNotMatch(elenaHist.markdown, /\bElena\b|\bLucas\b|person:I1\b/);

  // Generated histories also title and introduce themselves around Father and Mother without mentioning the child
  const genAll = generateAncestorHistory(withSib, sib.personId, { branchFilter: 'all' });
  const genPat = generateAncestorHistory(withSib, sib.personId, { branchFilter: 'paternal' });
  const genMat = generateAncestorHistory(withSib, sib.personId, { branchFilter: 'maternal' });
  assert.match(genAll, /^# History of Marco Orlandi and Claire Mercer\n/);
  assert.match(genAll, /ancestry of \*\*\[Marco Orlandi\]\(person:I2\)\*\*.* and \*\*\[Claire Mercer\]\(person:I3\)\*\*/);
  assert.doesNotMatch(genAll, /\bLucas\b/);
  assert.match(genPat, /^# History of Marco Orlandi\n/);
  assert.match(genMat, /^# History of Claire Mercer\n/);
});

test('paginateFlowItems packs 8.5 x 11 pages, keeps headings with content, splits tables with repeated headers, and computes TOC page numbers', () => {
  const items: PaginatableItem[] = [
    { id: 'h1', height: 36, keepWithNext: true, gapBefore: 0 },
    { id: 'toc', height: 140, gapBefore: 10 },
    { id: 'sec1', height: 28, keepWithNext: true, tocKey: 'block-2', gapBefore: 14 },
    { id: 'p1', height: 160, gapBefore: 8 },
    { id: 'hr1', height: 2, isDivider: true, gapBefore: 10 },
    // Heading + subheading + paragraph together exceed remaining space on page 1 (500 - 394 = 106),
    // so the whole heading chain must move together to page 2 (no orphaned heading on page 1, no trailing hr1).
    { id: 'sec2', height: 28, keepWithNext: true, tocKey: 'block-5', gapBefore: 14 },
    { id: 'sub2', height: 22, keepWithNext: true, gapBefore: 12 },
    { id: 'p2', height: 120, gapBefore: 8 },
    // Table with 5 rows of 90px + 40px header: fits 4 rows on page 2? Let's check exact math:
    // Page 2 has 540px: sec2 (28) + sub2 (12+22=34) + p2 (8+120=128) = 190px used, 350px left.
    // Row 0: gap 10 + header 40 + 90 = 140 (used 330). Row 1: 90 (used 420). Row 2: 90 (used 510).
    // Row 3: 90 -> 600 > 540 -> breaks to page 3 with repeated header (40 + 90 = 130).
    { id: 't-r0', height: 90, tableGroupId: 'tbl-1', tableHeaderHeight: 40, gapBefore: 10 },
    { id: 't-r1', height: 90, tableGroupId: 'tbl-1', tableHeaderHeight: 40, gapBefore: 0 },
    { id: 't-r2', height: 90, tableGroupId: 'tbl-1', tableHeaderHeight: 40, gapBefore: 0 },
    { id: 't-r3', height: 90, tableGroupId: 'tbl-1', tableHeaderHeight: 40, gapBefore: 0 },
    { id: 't-r4', height: 90, tableGroupId: 'tbl-1', tableHeaderHeight: 40, gapBefore: 0 },
    // Oversized plate taller than page capacity still lands cleanly on its own page without looping
    { id: 'huge-plate', height: 600, gapBefore: 10 },
    { id: 'map', height: 320, tocKey: 'bottom', gapBefore: 12 },
  ];

  const result = paginateFlowItems(items, {
    firstPageBodyHeight: 500,
    otherPageBodyHeight: 540,
    defaultGap: 10,
  });

  // Page 1 has h1, toc, sec1, p1; trailing hr1 is stripped and sec2 moves with sub2 + p2 to page 2
  assert.deepEqual(result.pages[0], ['h1', 'toc', 'sec1', 'p1']);
  assert.deepEqual(result.pages[1], ['sec2', 'sub2', 'p2', 't-r0', 't-r1', 't-r2']);
  assert.deepEqual(result.pages[2], ['t-r3', 't-r4']);
  assert.deepEqual(result.pages[3], ['huge-plate']);
  assert.deepEqual(result.pages[4], ['map']);

  // TOC page numbers match exact 1-based page positions
  assert.deepEqual(result.pageByTocKey, {
    'block-2': 1,
    'block-5': 2,
    bottom: 5,
  });
});

test('matchInsetMapLegendLines maps map legend keys and slot IDs onto grandparental lines', () => {
  const tree = makeSyntheticTree();
  const gpIndex = buildGrandparentalLineIndex(tree, 'I1');

  // Matching by lowercase surname resolves all four grandparental lines
  const allMatched = matchInsetMapLegendLines(
    ['orlandi', 'conti', 'mercer', 'kowalski'],
    gpIndex.lines,
  );
  assert.equal(allMatched.length, gpIndex.lines.length);
  assert.deepEqual(
    allMatched.map((l) => l.slot),
    gpIndex.lines.map((l) => l.slot),
  );

  // Matching by slot ID also works
  const partial = matchInsetMapLegendLines(
    ['paternal-grandfather', 'maternal-grandmother'],
    gpIndex.lines,
  );
  assert.deepEqual(
    partial.map((l) => l.slot),
    ['paternal-grandfather', 'maternal-grandmother'],
  );

  // Verify ?section=data&dataTab=... and legacy section aliases map cleanly into Data sub-tabs
  const parsedDataDefault = parseUiStateFromSearch(tree, '?section=data');
  assert.equal(parsedDataDefault.section, 'data');
  assert.equal(parsedDataDefault.dataTab, 'overview');

  const parsedStatsAlias = parseUiStateFromSearch(tree, '?section=stats');
  assert.equal(parsedStatsAlias.section, 'data');
  assert.equal(parsedStatsAlias.dataTab, 'overview');

  const parsedEdits = parseUiStateFromSearch(tree, '?section=edits');
  assert.equal(parsedEdits.section, 'data');
  assert.equal(parsedEdits.dataTab, 'edits');

  const parsedGedcom = parseUiStateFromSearch(tree, '?section=data&dataTab=gedcom');
  assert.equal(parsedGedcom.section, 'data');
  assert.equal(parsedGedcom.dataTab, 'gedcom');

  const parsedMediaAlias = parseUiStateFromSearch(tree, '?section=media');
  assert.equal(parsedMediaAlias.section, 'data');
  assert.equal(parsedMediaAlias.dataTab, 'media');
});

test('isCemeteryTranscription excludes full cemetery transcriptions while preserving cemetery narratives', () => {
  assert.equal(
    isCemeteryTranscription({
      title: 'Bear Creek Cemetery, Decatur County, Tennessee (TNGenWeb)',
      filename: 'Bear Creek Cemetery, Decatur County, TN.htm',
    }),
    true,
  );
  assert.equal(
    isCemeteryTranscription({
      title: 'Evans Cemetery, Henderson County, Tennessee (TNGenWeb Transcription)',
      filename: 'Evans Cemetery.htm',
    }),
    true,
  );
  assert.equal(
    isCemeteryTranscription({
      title: 'The Secret Cemetery in Pomfret',
      filename: 'The Secret Cemetery in Pomfret.htm',
    }),
    false,
  );
  assert.equal(
    isCemeteryTranscription({
      title: 'Destruction of the Graves of Patience Morton and John Faunce',
      filename: 'Destruction of the Graves.htm',
    }),
    false,
  );
  assert.equal(
    isCemeteryTranscription({
      title: 'Corinth Methodist Church, Decatur Co., TN',
      filename: 'Corinth Methodist Church.htm',
    }),
    false,
  );
});

test('buildHistoryStoriesAppendix organizes stories and PDF/DOC references by line, excludes cemetery transcriptions, and respects branch tracks', () => {
  const tree = makeSyntheticTree();
  // Add an unrelated disconnected person with a story to verify ancestral-tree scoping
  tree.people.I99 = {
    id: 'I99',
    givenName: 'Unrelated',
    surname: 'Stranger',
    fullName: 'Unrelated Stranger',
    sex: 'M',
    residences: [],
    events: [],
    notes: [],
    nameCitations: [],
    citations: [],
    media: [{ mediaId: 'M99' }],
    familyAsSpouseIds: [],
    familyAsChildIds: [],
  };

  tree.media = {
    M1: {
      id: 'M1',
      file: './media/giovanni_story.htm',
      filename: 'giovanni_story.htm',
      format: 'htm',
      type: 'DOCUMENT',
      title: 'Letters from Bologna',
    },
    M2: {
      id: 'M2',
      file: './media/conti_memoir.html',
      filename: 'conti_memoir.html',
      format: 'html',
      type: 'DOCUMENT',
      title: 'Conti Family Memoir',
    },
    M3: {
      id: 'M3',
      file: './media/mercer_will.docx',
      filename: 'mercer_will.docx',
      format: 'docx',
      type: 'DOCUMENT',
      title: 'Will of Arthur Mercer',
    },
    M4: {
      id: 'M4',
      file: './media/shared_chronicle.htm',
      filename: 'shared_chronicle.htm',
      format: 'htm',
      type: 'DOCUMENT',
      title: 'County Pioneer Chronicle',
    },
    M5: {
      id: 'M5',
      file: './media/oak_cemetery.htm',
      filename: 'oak_cemetery.htm',
      format: 'htm',
      type: 'DOCUMENT',
      title: 'Oak Hill Cemetery, Wayne County, Michigan (TNGenWeb Transcription)',
    },
    M6: {
      id: 'M6',
      file: './media/portrait.jpg',
      filename: 'portrait.jpg',
      format: 'jpg',
      type: 'PHOTO',
      title: 'Portrait',
    },
    M99: {
      id: 'M99',
      file: './media/stranger_story.htm',
      filename: 'stranger_story.htm',
      format: 'htm',
      type: 'DOCUMENT',
      title: 'Unrelated Story',
    },
  };

  // Attach media to ancestors across lines:
  // I4 = Giovanni Orlandi (Paternal Orlandi), I5 = Rosa Conti (Paternal Conti),
  // I6 = Arthur Mercer (Maternal Mercer), I7 = Martha Bell/Kowalski (Maternal)
  tree.people.I4.media.push({ mediaId: 'M1' }, { mediaId: 'M4' }, { mediaId: 'M5' }, { mediaId: 'M6' });
  tree.people.I5.media.push({ mediaId: 'M2' });
  tree.people.I6.media.push({ mediaId: 'M3' }, { mediaId: 'M4' });

  const combined = buildHistoryStoriesAppendix(tree, 'I1', { track: 'all' });
  assert.equal(combined.totalStories, 3);
  assert.equal(combined.totalReferences, 1);
  assert.deepEqual(
    combined.sections.map((s) => `${s.letter}:${s.heading}`),
    [
      'A:Paternal Orlandi Line',
      'B:Paternal Conti Line',
      'C:Maternal Mercer Line',
      'D:Shared Across Lines',
    ],
  );
  assert.equal(combined.sections[0].stories[0].label, 'Story A.1');
  assert.equal(combined.sections[0].stories[0].title, 'Letters from Bologna');
  assert.equal(combined.sections[1].stories[0].label, 'Story B.1');
  assert.equal(combined.sections[2].references[0].label, 'Ref C.1');
  assert.equal(combined.sections[2].references[0].formatLabel, 'DOCX');
  assert.equal(combined.sections[3].stories[0].label, 'Story D.1');
  assert.equal(combined.sections[3].stories[0].lines.length, 2);

  // Cemetery transcription (M5), photo (M6), and unrelated stranger story (M99) must be excluded
  const allIncludedIds = combined.sections.flatMap((s) => [
    ...s.stories.map((x) => x.media.id),
    ...s.references.map((x) => x.media.id),
  ]);
  assert.ok(!allIncludedIds.includes('M5'));
  assert.ok(!allIncludedIds.includes('M6'));
  assert.ok(!allIncludedIds.includes('M99'));

  // Paternal track scopes strictly to paternal lines; M4 resolves to Paternal Orlandi on paternal track
  const paternal = buildHistoryStoriesAppendix(tree, 'I1', { track: 'paternal' });
  assert.equal(paternal.totalStories, 3);
  assert.equal(paternal.totalReferences, 0);
  assert.deepEqual(
    paternal.sections.map((s) => s.heading),
    ['Paternal Orlandi Line', 'Paternal Conti Line'],
  );

  // Maternal track scopes strictly to maternal lines; M4 resolves to Maternal Mercer on maternal track
  const maternal = buildHistoryStoriesAppendix(tree, 'I1', { track: 'maternal' });
  assert.equal(maternal.totalStories, 1);
  assert.equal(maternal.totalReferences, 1);
  assert.deepEqual(
    maternal.sections.map((s) => s.heading),
    ['Maternal Mercer Line'],
  );
  assert.equal(maternal.sections[0].stories[0].media.id, 'M4');
  assert.equal(maternal.sections[0].references[0].media.id, 'M3');
});

test('parseArchivalHtmlToBlocks sanitizes Ancestry metadataxml stories, splits long blocks, and strips broken images', () => {
  const rawHtml = `<!doctype html><html><body><metadataxml><content>
    <h2>Family Narrative &amp; Notes</h2>
    <p style="color: blue; font-family: Arial">First <strong>bold</strong> paragraph with <a href="https://example.org/doc">source link</a>.<img src="http://null/191.GIF" alt="broken"></p>
    <div><p>Second paragraph inside a div.</p><p>Third paragraph.</p></div>
    <blockquote>Quoted oral history&rsquo;s excerpt.</blockquote>
    <img src="data:image/png;base64,iVBORw0KGgo=" alt="Historic portrait">
    <script>alert('xss')</script>
  </content></metadataxml></body></html>`;

  const sanitized = sanitizeArchivalHtml(rawHtml);
  assert.ok(!sanitized.includes('<script'));
  assert.ok(!sanitized.includes('http://null/191.GIF'));
  assert.ok(!sanitized.includes('color: blue'));

  const blocks = parseArchivalHtmlToBlocks(rawHtml, 'htm');
  assert.equal(blocks[0].kind, 'heading');
  assert.equal(blocks[0].kind === 'heading' ? blocks[0].text : '', 'Family Narrative & Notes');
  assert.equal(blocks[1].kind, 'paragraph');
  if (blocks[1].kind === 'paragraph') {
    assert.ok(blocks[1].runs.some((r) => r.bold && r.text === 'bold'));
    assert.ok(blocks[1].runs.some((r) => r.href === 'https://example.org/doc'));
  }
  assert.ok(blocks.some((b) => b.kind === 'paragraph' && b.runs.map((r) => r.text).join('') === 'Second paragraph inside a div.'));
  assert.ok(blocks.some((b) => b.kind === 'quote' && b.runs.map((r) => r.text).join('').includes('oral history\u2019s excerpt')));
  assert.ok(blocks.some((b) => b.kind === 'image' && b.alt === 'Historic portrait'));

  // Plain-text <br>-separated stories split cleanly into multiple paragraphs
  const brStory = '<metadataxml><content>Line one.<br><br>Line two.<br><br>Line three.</content></metadataxml>';
  const brBlocks = parseArchivalHtmlToBlocks(brStory, 'htm');
  assert.equal(brBlocks.length, 3);
  assert.equal(decodeHtmlEntities('Tom &amp; Jerry&#39;s &mdash; &quot;Story&quot;'), 'Tom & Jerry\'s \u2014 "Story"');

  // Legacy 1990s layout <blockquote> wrapping numbered descendant entries parses as normal paragraphs, not choppy quotes
  const layoutBq =
    '<metadataxml><content><blockquote><p>1. <strong>PHILLIP BRASHEAR</strong> b 1755.</p><p>2. <strong>BAZZEL BRASHEAR</strong> b 1781.</p></blockquote></content></metadataxml>';
  const bqBlocks = parseArchivalHtmlToBlocks(layoutBq, 'htm');
  assert.equal(bqBlocks.length, 2);
  assert.ok(bqBlocks.every((b) => b.kind === 'paragraph'));

  // Extracted PDF/DOC sidecars (`textFile`) promote binary documents into inline stories while PDFs without text content are skipped
  const tree = makeSyntheticTree();
  tree.media = {
    M10: {
      id: 'M10',
      file: './media/bragg_bio.doc',
      filename: 'bragg_bio.doc',
      format: 'doc',
      type: 'DOCUMENT',
      title: 'Biography of Henry Bragg',
      textFile: './media/extracted/M10.txt',
    },
    M11: {
      id: 'M11',
      file: './media/scanned_bible.pdf',
      filename: 'scanned_bible.pdf',
      format: 'pdf',
      type: 'DOCUMENT',
      title: 'Scanned Family Bible',
    },
    M12: {
      id: 'M12',
      file: './media/birth_record.pdf',
      filename: 'birth_record.pdf',
      format: 'pdf',
      type: 'DOCUMENT',
      title: '1841 Birth Record',
      textFile: './media/extracted/M12.txt',
    },
  };
  tree.people.I4.media.push({ mediaId: 'M10' }, { mediaId: 'M11' }, { mediaId: 'M12' });
  const app = buildHistoryStoriesAppendix(tree, 'I1');
  assert.equal(app.totalStories, 2);
  assert.equal(app.totalReferences, 0);
  assert.deepEqual(
    app.sections[0].stories.map((s) => s.media.id).sort(),
    ['M10', 'M12'],
  );
  const bragg = app.sections[0].stories.find((s) => s.media.id === 'M10')!;
  assert.equal(bragg.isExtractedDocument, true);
  assert.equal(bragg.formatLabel, 'DOC');
  assert.equal(getDocumentTextFormat(tree.media.M10), 'txt');
  assert.equal(
    plainTextToSafeHtml('First <para> & note.\n\nSecond paragraph.'),
    '<p>First &lt;para&gt; &amp; note.</p>\n<p>Second paragraph.</p>',
  );
});

test('tree compaction options reduce bounds without overlaps and urlState round-trips all 6 view modes', () => {
  // Build an asymmetric 5-generation ancestor tree: deep paternal grandfather line, shallow maternal line
  let tree = makeSyntheticTree();
  // Add deeper generations onto paternal great-grandfather branch to create asymmetry
  const deepChain = (childId: string, prefix: string, depth: number) => {
    if (depth <= 0) return;
    const f = createPerson(tree, { givenName: `${prefix}F`, surname: 'Orlandi', sex: 'M' });
    tree = addParentToPerson(f.data, childId, f.personId, 'father');
    const m = createPerson(tree, { givenName: `${prefix}M`, surname: 'Rossi', sex: 'F' });
    tree = addParentToPerson(m.data, childId, m.personId, 'mother');
    deepChain(f.personId, `${prefix}F`, depth - 1);
    deepChain(m.personId, `${prefix}M`, depth - 1);
  };
  // Find paternal grandfather I4 and extend only his father's side 3 extra generations
  deepChain('I4', 'D', 3);

  const assertNoOverlap = (nodes: { x: number; y: number; width: number; height: number; key: string }[]) => {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        const overlapX = a.x < b.x + b.width - 0.5 && a.x + a.width > b.x + 0.5;
        const overlapY = a.y < b.y + b.height - 0.5 && a.y + a.height > b.y + 0.5;
        assert.ok(!(overlapX && overlapY), `Nodes overlapped: ${a.key} and ${b.key}`);
      }
    }
  };

  for (const mode of ['horizontal', 'vertical'] as const) {
    const classic = computeTreeLayout(tree, 'I1', mode, 5, 1, false);
    const contour = computeTreeLayout(tree, 'I1', mode, 5, 1, false, { contourPacking: true });
    const scaled = computeTreeLayout(tree, 'I1', mode, 5, 1, false, {
      contourPacking: true,
      generationScaledCards: true,
      inlineParentTriggers: true,
    });

    assertNoOverlap(classic.nodes);
    assertNoOverlap(contour.nodes);
    assertNoOverlap(scaled.nodes);

    if (mode === 'horizontal') {
      assert.ok(
        contour.bounds.height <= classic.bounds.height,
        `Contour height (${contour.bounds.height}) should not exceed classic (${classic.bounds.height})`,
      );
      assert.ok(
        scaled.bounds.height < classic.bounds.height * 0.65,
        `Scaled + inline horizontal height (${scaled.bounds.height}) should drop substantially below classic (${classic.bounds.height})`,
      );
      assert.equal(scaled.placeholders.length, 0);
      assert.ok(scaled.nodes.some((n) => n.density === 'compact'));
      assert.ok(scaled.nodes.some((n) => n.density === 'micro'));
      assert.ok(scaled.nodes.some((n) => n.missingFather || n.missingMother));
    } else {
      assert.ok(
        scaled.bounds.width < classic.bounds.width * 0.8,
        `Scaled vertical width (${scaled.bounds.width}) should shrink below classic (${classic.bounds.width})`,
      );
    }
  }

  // Per-branch expand and collapse
  const base2 = computeTreeLayout(tree, 'I1', 'horizontal', 2, 0, false, { inlineParentTriggers: true });
  const i4Node = base2.nodes.find((n) => n.personId === 'I4');
  assert.ok(i4Node?.hasMoreAncestors);

  const expanded = computeTreeLayout(tree, 'I1', 'horizontal', 2, 0, false, {
    inlineParentTriggers: true,
    expandedAncestors: new Set(['I4']),
  });
  assert.ok(expanded.nodes.length > base2.nodes.length);
  assert.equal(expanded.nodes.find((n) => n.personId === 'I4')?.canCollapseAncestors, true);

  const collapsed = computeTreeLayout(tree, 'I1', 'horizontal', 2, 0, false, {
    inlineParentTriggers: true,
    collapsedAncestors: new Set(['I2']),
  });
  assert.ok(collapsed.nodes.length < base2.nodes.length);
  assert.equal(collapsed.nodes.find((n) => n.personId === 'I2')?.hasMoreAncestors, true);

  // Ancestor line slot & relation helpers
  assert.equal(getAncestorLineSlot(1), 'focus');
  assert.equal(getAncestorLineSlot(4), 'paternal-grandfather');
  assert.equal(getAncestorLineSlot(8), 'paternal-grandfather');
  assert.equal(getAncestorLineSlot(5), 'paternal-grandmother');
  assert.equal(getAncestorLineSlot(6), 'maternal-grandfather');
  assert.equal(getAncestorLineSlot(15), 'maternal-grandmother');
  assert.equal(formatAncestorRelation(1, 2, 'M'), 'Father');
  assert.equal(formatAncestorRelation(2, 7, 'F'), 'Maternal Grandmother');
  assert.equal(formatAncestorRelation(4, 16, 'M'), '2x Great-Grandfather');

  // All 4 view modes round-trip through urlState (and legacy columns/fan redirect to icicle)
  const allModes: TreeViewMode[] = ['horizontal', 'vertical', 'icicle', 'outline'];
  for (const mode of allModes) {
    const built = buildUiStateUrl(
      tree,
      {
        section: 'tree',
        rootPersonId: 'I1',
        focusPersonId: 'I1',
        selectedPersonId: null,
        drawerTab: 'overview',
        viewMode: mode,
        ancestorDepth: 5,
        descendantDepth: 2,
        showSiblings: true,
        viewport: { zoom: 'fit' },
      },
      'https://example.org/',
    );
    const parsed = parseUiStateFromSearch(tree, new URL(built).search);
    assert.equal(parsed.viewMode, mode);
    assert.equal(parsed.ancestorDepth, 5);
  }
  assert.equal(parseUiStateFromSearch(tree, '').viewMode, 'horizontal');
  assert.equal(parseUiStateFromSearch(tree, '?layout=columns').viewMode, 'icicle');
  assert.equal(parseUiStateFromSearch(tree, '?layout=fan').viewMode, 'icicle');
  assert.equal(
    computeTreeLayout(tree, 'I1', 'horizontal', 3, 0, false).nodes.find((n) => n.personId === 'I4')?.lineSlot,
    'paternal-grandfather',
  );
});

test('paginateFlowItems honors pageBreakAfter on TOC and section numbering helpers renumber all sections sequentially', () => {
  const items: PaginatableItem[] = [
    { id: 'h1', height: 36, keepWithNext: true, gapBefore: 0 },
    { id: 'toc', height: 200, pageBreakAfter: true, gapBefore: 12 },
    { id: 'intro', height: 80, gapBefore: 8 },
    { id: 'sec1', height: 28, keepWithNext: true, tocKey: 'block-2', gapBefore: 14 },
    { id: 'p1', height: 100, gapBefore: 8 },
    { id: 'map', height: 260, tocKey: 'bottom', gapBefore: 12 },
  ];

  const result = paginateFlowItems(items, {
    firstPageBodyHeight: 800,
    otherPageBodyHeight: 800,
    defaultGap: 10,
  });

  // Page 1 contains only title + TOC even though intro and sections would otherwise fit
  assert.deepEqual(result.pages[0], ['h1', 'toc']);
  assert.deepEqual(result.pages[1], ['intro', 'sec1', 'p1', 'map']);
  assert.deepEqual(result.pageByTocKey, {
    'block-2': 2,
    bottom: 2,
  });

  // Section numbering adds sequential prefixes and strips existing numbers without double-numbering
  assert.equal(
    formatNumberedSectionLabel('Overview of the lineage and migration arc', 1),
    '1. Overview of the lineage and migration arc',
  );
  assert.equal(
    formatNumberedSectionLabel('1. European origins and colonial settlement (1620 to 1785)', 2),
    '2. European origins and colonial settlement (1620 to 1785)',
  );
  assert.equal(
    formatNumberedSectionLabel('Open research questions in this lineage', 9),
    '9. Open research questions in this lineage',
  );
  assert.equal(formatNumberedSectionLabel('Ancestral migration map', 10), '10. Ancestral migration map');

  const numberedTokens = applySectionNumberToTokens(
    [{ kind: 'text', text: '14. From the Florida citrus freeze to Detroit' }],
    15,
  );
  assert.deepEqual(numberedTokens, [
    { kind: 'text', text: '15. From the Florida citrus freeze to Detroit' },
  ]);

  // Lead intro prose folds into an Overview H2 (preserving any leading documentary callout quote)
  const overviewBlocks = organizeLeadIntroIntoSections(
    parseNoteBlocks(
      [
        '# History of the ancestors',
        '',
        '> **Family documentary:** Watch the video.',
        '',
        'This history traces the documented ancestry.',
        '',
        'Every section below separates primary evidence.',
        '',
        '---',
        '',
        '## Overview of the lineage and migration arc',
        '',
        'Four grandparental lines converged.',
      ].join('\n'),
    ),
  );
  assert.deepEqual(
    overviewBlocks.map((b) => b.kind),
    ['heading', 'quote', 'heading', 'paragraph', 'paragraph', 'paragraph'],
  );
  assert.equal(
    overviewBlocks[2].kind === 'heading' && overviewBlocks[2].tokens[0].kind === 'text'
      ? overviewBlocks[2].tokens[0].text
      : '',
    'Overview of the lineage and migration arc',
  );

  // Lead intro prose before a non-Overview H2 gets its own Introduction heading
  const nonOverviewBlocks = organizeLeadIntroIntoSections(
    parseNoteBlocks(
      [
        '# History of the ancestors',
        '',
        'This history traces the documented ancestry.',
        '',
        '## 1. European origins',
        '',
        'Early immigrants crossed the Atlantic.',
      ].join('\n'),
    ),
  );
  assert.deepEqual(
    nonOverviewBlocks.map((b) => b.kind),
    ['heading', 'heading', 'paragraph', 'heading', 'paragraph'],
  );
  assert.equal(
    nonOverviewBlocks[1].kind === 'heading' && nonOverviewBlocks[1].tokens[0].kind === 'text'
      ? nonOverviewBlocks[1].tokens[0].text
      : '',
    'Introduction',
  );
});

test('extractCoverIntro isolates title and opening summary for the cover page and paginates cover, TOC, and body on separate pages', () => {
  const md = [
    '# History of Americo Stefano Orlandi and Gertrude Florence Davis',
    '',
    'This history traces the documented ancestry of Americo Stefano Orlandi and Gertrude Florence Davis across 16 generations.',
    '',
    'Every section below separates primary evidence from oral tradition.',
    '',
    '---',
    '',
    '## Overview of the lineage and migration arc',
    '',
    'Four grandparental lines converged in Detroit.',
  ].join('\n');

  const extracted = extractCoverIntro(parseNoteBlocks(md));
  assert.equal(
    extracted.titleBlock?.tokens[0].kind === 'text' ? extracted.titleBlock.tokens[0].text : '',
    'History of Americo Stefano Orlandi and Gertrude Florence Davis',
  );
  assert.equal(
    extracted.introParagraph?.lines[0][0].kind === 'text'
      ? extracted.introParagraph.lines[0][0].text
      : '',
    'This history traces the documented ancestry of Americo Stefano Orlandi and Gertrude Florence Davis across 16 generations.',
  );

  // Any secondary lead paragraph still folds cleanly into Overview via organizeLeadIntroIntoSections
  const organized = organizeLeadIntroIntoSections(extracted.remainingBlocks);
  assert.deepEqual(
    organized.map((b) => b.kind),
    ['heading', 'paragraph', 'paragraph'],
  );

  // Single lead paragraph before a non-Overview H2 leaves no duplicate Introduction heading
  const singleLead = extractCoverIntro(
    parseNoteBlocks(
      [
        '# History of Marco Orlandi and Claire Mercer',
        '',
        'This history traces the documented ancestry of Marco Orlandi and Claire Mercer.',
        '',
        '---',
        '',
        '## 1. European origins',
        '',
        'Early immigrants crossed the Atlantic.',
      ].join('\n'),
    ),
  );
  const singleLeadOrganized = organizeLeadIntroIntoSections(singleLead.remainingBlocks);
  assert.deepEqual(
    singleLeadOrganized.map((b) => b.kind),
    ['heading', 'paragraph'],
  );

  // H1 directly followed by H2 extracts the title with no intro paragraph
  const titleOnly = extractCoverIntro(
    parseNoteBlocks(['# History of Marco Orlandi and Claire Mercer', '', '## History of Marco Orlandi', '', 'Body text.'].join('\n')),
  );
  assert.ok(titleOnly.titleBlock);
  assert.equal(titleOnly.introParagraph, undefined);
  assert.equal(titleOnly.remainingBlocks[0].kind, 'heading');

  // Paginated flow: Page 1 = Cover, Page 2 = TOC, Page 3 = Section 1
  const items: PaginatableItem[] = [
    { id: 'cover-page', height: 1, gapBefore: 0, pageBreakAfter: true },
    { id: 'toc-heading', height: 48, gapBefore: 0, keepWithNext: true },
    { id: 'toc-entry-1', height: 28, gapBefore: 16 },
    { id: 'toc-entry-2', height: 28, gapBefore: 0, pageBreakAfter: true },
    { id: 'sec-1', height: 28, keepWithNext: true, tocKey: 'block-0', gapBefore: 14 },
    { id: 'p-1', height: 120, gapBefore: 8 },
    { id: 'sec-2', height: 28, keepWithNext: true, tocKey: 'block-2', gapBefore: 14 },
    { id: 'p-2', height: 120, gapBefore: 8 },
  ];

  const paginated = paginateFlowItems(items, {
    firstPageBodyHeight: 800,
    otherPageBodyHeight: 800,
    defaultGap: 10,
  });

  assert.deepEqual(paginated.pages, [
    ['cover-page'],
    ['toc-heading', 'toc-entry-1', 'toc-entry-2'],
    ['sec-1', 'p-1', 'sec-2', 'p-2'],
  ]);
  assert.deepEqual(paginated.pageByTocKey, {
    'block-0': 3,
    'block-2': 3,
  });
});

test('decodeHtmlEntities, Markdown tables in plain text, PDF layout table extraction, map label collision solver, and book bleed sheet metrics work generically', () => {
  // Complete Latin-1 and currency HTML entity decoding with case sensitivity
  assert.equal(decodeHtmlEntities('om&igrave;ne &amp; &pound;5 &Eacute;cole &eacute;t&eacute;'), 'omìne & £5 École été');

  // Markdown pipe tables and headings inside extracted .txt files parse to structured StoryContentBlock
  const txtBlocks = parseArchivalHtmlToBlocks(
    [
      '## Comparison',
      '',
      '| Field | Ancestor | Match |',
      '| --- | --- | --- |',
      '| Date of birth | 4 Sept 1841 | 3 Sept 1841 |',
      '| Place of birth | France | Brassy, Nièvre |',
      '',
      'Concluding paragraph.',
    ].join('\n'),
    'txt',
  );
  assert.equal(txtBlocks.length, 3);
  assert.deepEqual(txtBlocks[0], { kind: 'heading', level: 2, text: 'Comparison' });
  assert.deepEqual(txtBlocks[1], {
    kind: 'table',
    headers: ['Field', 'Ancestor', 'Match'],
    rows: [
      ['Date of birth', '4 Sept 1841', '3 Sept 1841'],
      ['Place of birth', 'France', 'Brassy, Nièvre'],
    ],
  });
  assert.equal(txtBlocks[2].kind, 'paragraph');

  // cleanExtractedDocumentText converts pdftotext -layout tables (including wrapped cells) to Markdown tables
  const layoutPdfText = [
    'The following table compares both records.',
    '',
    '                                         Joseph Meunier nb. 1                    Joseph Meunier nb. 2',
    '            Date of birth                    4 Sept 1841                              3 Sept 1841',
    '                                                                              (birth declared on the 4th)',
    '           Place of birth                France (possibly Paris)                Brassy, Nièvre, France',
    '          Name of father                    Joseph Meunier                           René Meunier',
    '',
    'Closing summary paragraph.',
  ].join('\n');
  const cleaned = cleanExtractedDocumentText(layoutPdfText, { isPdf: true });
  const parsedFromCleaned = parseArchivalHtmlToBlocks(cleaned, 'txt');
  const extractedTable = parsedFromCleaned.find((b) => b.kind === 'table');
  assert.ok(extractedTable && extractedTable.kind === 'table');
  assert.deepEqual(extractedTable.headers, ['', 'Joseph Meunier nb. 1', 'Joseph Meunier nb. 2']);
  assert.deepEqual(extractedTable.rows[0], [
    'Date of birth',
    '4 Sept 1841',
    '3 Sept 1841 (birth declared on the 4th)',
  ]);
  assert.deepEqual(extractedTable.rows[1], [
    'Place of birth',
    'France (possibly Paris)',
    'Brassy, Nièvre, France',
  ]);

  // Map label collision solver separates densely clustered labels with zero overlaps
  const denseInputs = [
    { id: 'boston', x: 480, y: 118, r: 5.6, label: 'Boston & Salem, MA', preferredOffset: [-8, -8, 'end'] as [number, number, 'start' | 'middle' | 'end'], priority: 300 },
    { id: 'plymouth', x: 488, y: 126, r: 5.6, label: 'Plymouth & Cape, MA', preferredOffset: [9, 2, 'start'] as [number, number, 'start' | 'middle' | 'end'], priority: 290 },
    { id: 'ri', x: 477, y: 132, r: 5.6, label: 'Little Compton & RI', preferredOffset: [9, 11, 'start'] as [number, number, 'start' | 'middle' | 'end'], priority: 280 },
    { id: 'ct', x: 454, y: 135, r: 5.6, label: 'Connecticut', preferredOffset: [-8, 13, 'end'] as [number, number, 'start' | 'middle' | 'end'], priority: 270 },
    { id: 'hudson', x: 435, y: 130, r: 4.3, label: 'Hudson Valley, NY', preferredOffset: [-9, -7, 'end'] as [number, number, 'start' | 'middle' | 'end'], priority: 150 },
    { id: 'southern_tier', x: 394, y: 120, r: 4.3, label: 'Southern Tier, NY', preferredOffset: [0, -10, 'middle'] as [number, number, 'start' | 'middle' | 'end'], priority: 140 },
  ];
  const resolved = resolveMapLabelPositions(denseInputs, { width: 700, height: 410, fontSize: 9.5, pad: 6 });
  const boxes = Object.values(resolved).map((r) => r.box);
  for (let i = 0; i < boxes.length; i++) {
    assert.ok(boxes[i].left >= 6 && boxes[i].right <= 694 && boxes[i].top >= 6 && boxes[i].bottom <= 404);
    for (let j = i + 1; j < boxes.length; j++) {
      const sep =
        boxes[i].right <= boxes[j].left ||
        boxes[i].left >= boxes[j].right ||
        boxes[i].bottom <= boxes[j].top ||
        boxes[i].top >= boxes[j].bottom;
      assert.ok(sep, `Map labels ${i} and ${j} should not overlap`);
    }
  }

  // Book bleed (0.125 in -> 8.75 x 11.25 in) and mirrored facing-page margins keep 7.20 in content width
  const oddBleed = getLetterSheetMetrics(1, { includeBleed: true, mirrorFacingPages: true });
  const evenBleed = getLetterSheetMetrics(2, { includeBleed: true, mirrorFacingPages: true });
  assert.equal(oddBleed.pageWidthIn, 8.75);
  assert.equal(oddBleed.pageHeightIn, 11.25);
  assert.equal(oddBleed.padLeftIn, 0.875); // 0.75 gutter + 0.125 bleed
  assert.equal(oddBleed.padRightIn, 0.675); // 0.55 outer + 0.125 bleed
  assert.equal(evenBleed.padLeftIn, 0.675); // 0.55 outer + 0.125 bleed
  assert.equal(evenBleed.padRightIn, 0.875); // 0.75 gutter + 0.125 bleed
  assert.equal(Number((oddBleed.pageWidthIn - oddBleed.padLeftIn - oddBleed.padRightIn).toFixed(4)), 7.2);
  assert.equal(Number((evenBleed.pageWidthIn - evenBleed.padLeftIn - evenBleed.padRightIn).toFixed(4)), 7.2);
});

test('collectFocusPath traces ancestor, descendant, spouse, and sibling paths in horizontal and vertical layouts', () => {
  let tree = makeSyntheticTree();
  // Add a spouse and child for I1, plus a full sibling and paternal half-sibling
  const { data: withSpouse, personId: spouseId } = createPerson(tree, {
    givenName: 'David',
    surname: 'Lin',
    sex: 'M',
  });
  tree = withSpouse;
  const { data: withChild, personId: childId } = createPerson(tree, {
    givenName: 'Nora',
    surname: 'Lin',
    sex: 'F',
  });
  tree = withChild;
  tree.families['F4'] = {
    id: 'F4',
    husbandId: spouseId,
    wifeId: 'I1',
    childIds: [childId],
    marriage: { date: '2004' },
    notes: [],
    citations: [],
  };
  tree.people['I1'].familyAsSpouseIds.push('F4');
  tree.people[spouseId].familyAsSpouseIds.push('F4');
  tree.people[childId].familyAsChildIds.push('F4');

  const { data: withFullSib, personId: fullSibId } = createPerson(tree, {
    givenName: 'Luca',
    surname: 'Orlandi',
    sex: 'M',
  });
  tree = addChildToFamily(withFullSib, 'F1', fullSibId);

  const { data: withHalfMother, personId: halfMotherId } = createPerson(tree, {
    givenName: 'Sofia',
    surname: 'Bellini',
    sex: 'F',
  });
  const { data: withHalfSib, personId: halfSibId } = createPerson(withHalfMother, {
    givenName: 'Matteo',
    surname: 'Orlandi',
    sex: 'M',
  });
  tree = withHalfSib;
  tree.families['F5'] = {
    id: 'F5',
    husbandId: 'I2',
    wifeId: halfMotherId,
    childIds: [halfSibId],
    notes: [],
    citations: [],
  };
  tree.people['I2'].familyAsSpouseIds.push('F5');
  tree.people[halfMotherId].familyAsSpouseIds.push('F5');
  tree.people[halfSibId].familyAsChildIds.push('F5');

  for (const mode of ['horizontal', 'vertical'] as const) {
    const layout = computeTreeLayout(tree, 'I1', mode, 3, 2, true, {
      generationScaledCards: true,
      contourPacking: true,
    });
    const byPerson = (id: string) => {
      const found = layout.nodes.find((n) => n.personId === id);
      assert.ok(found, `Expected node for ${id} in ${mode} layout`);
      return found;
    };

    const focusNode = byPerson('I1');
    const fatherNode = byPerson('I2');
    const patGfNode = byPerson('I4');
    const spouseNode = byPerson(spouseId);
    const childNode = byPerson(childId);
    const fullSibNode = byPerson(fullSibId);
    const halfSibNode = byPerson(halfSibId);

    // Hovering focus person yields no highlight/dimming
    const focusPath = collectFocusPath(layout.nodes, focusNode.key);
    assert.equal(focusPath.nodeKeys.size, 0);
    assert.equal(focusPath.edgePaths.length, 0);

    // Hovering paternal grandfather traces I4 -> I2 -> I1 with 2 edge segments
    const ancPath = collectFocusPath(layout.nodes, patGfNode.key);
    assert.deepEqual([...ancPath.nodeKeys].sort(), [focusNode.key, fatherNode.key, patGfNode.key].sort());
    assert.equal(ancPath.edgePaths.length, 2);

    // Hovering child traces child -> I1 with 1 edge segment
    const descPath = collectFocusPath(layout.nodes, childNode.key);
    assert.deepEqual([...descPath.nodeKeys].sort(), [focusNode.key, childNode.key].sort());
    assert.equal(descPath.edgePaths.length, 1);

    // Hovering spouse traces spouse -> I1
    const spPath = collectFocusPath(layout.nodes, spouseNode.key);
    assert.deepEqual([...spPath.nodeKeys].sort(), [focusNode.key, spouseNode.key].sort());
    assert.equal(spPath.edgePaths.length, 1);

    // Hovering full sibling traces sibling -> I1
    const fullSibPath = collectFocusPath(layout.nodes, fullSibNode.key);
    assert.deepEqual([...fullSibPath.nodeKeys].sort(), [focusNode.key, fullSibNode.key].sort());
    assert.equal(fullSibPath.edgePaths.length, 1);

    // Hovering paternal half-sibling traces half-sibling -> father (I2) -> I1
    const halfSibPath = collectFocusPath(layout.nodes, halfSibNode.key);
    assert.deepEqual(
      [...halfSibPath.nodeKeys].sort(),
      [focusNode.key, fatherNode.key, halfSibNode.key].sort(),
    );
    assert.equal(halfSibPath.edgePaths.length, 2);

    // Marriage badge for F4 links spouse and child node keys
    const f4Marriage = layout.marriages.find((m) => m.familyId === 'F4');
    assert.ok(f4Marriage?.relatedNodeKeys?.includes(spouseNode.key));
    assert.ok(f4Marriage?.relatedNodeKeys?.includes(childNode.key));
  }
});

test('computeTreeLayout keeps multi-spouse descendant buses and child groups distinct in horizontal and vertical modes', () => {
  const tree = makeSyntheticTree();
  // Give I2 (Marco) a second marriage with two children alongside his first marriage with two children
  tree.people['I8'] = {
    id: 'I8',
    givenName: 'Anna',
    surname: 'Orlandi',
    fullName: 'Anna Orlandi',
    sex: 'F',
    birth: { date: '1980' },
    residences: [],
    events: [],
    notes: [],
    nameCitations: [],
    citations: [],
    media: [],
    familyAsSpouseIds: [],
    familyAsChildIds: ['F1'],
  };
  tree.families['F1'].childIds.push('I8');
  tree.families['F1'].marriage = { date: '1975' };

  tree.people['I9'] = {
    id: 'I9',
    givenName: 'Lucia',
    surname: 'Bellini',
    fullName: 'Lucia Bellini',
    sex: 'F',
    birth: { date: '1947' },
    death: { deceased: true, date: '1973' },
    residences: [],
    events: [],
    notes: [],
    nameCitations: [],
    citations: [],
    media: [],
    familyAsSpouseIds: ['F4'],
    familyAsChildIds: [],
  };
  tree.people['I10'] = {
    id: 'I10',
    givenName: 'Paolo',
    surname: 'Orlandi',
    fullName: 'Paolo Orlandi',
    sex: 'M',
    birth: { date: '1969' },
    residences: [],
    events: [],
    notes: [],
    nameCitations: [],
    citations: [],
    media: [],
    familyAsSpouseIds: [],
    familyAsChildIds: ['F4'],
  };
  tree.people['I11'] = {
    id: 'I11',
    givenName: 'Rosa',
    surname: 'Orlandi',
    fullName: 'Rosa Orlandi',
    sex: 'F',
    birth: { date: '1971' },
    residences: [],
    events: [],
    notes: [],
    nameCitations: [],
    citations: [],
    media: [],
    familyAsSpouseIds: [],
    familyAsChildIds: ['F4'],
  };
  tree.families['F4'] = {
    id: 'F4',
    husbandId: 'I2',
    wifeId: 'I9',
    marriage: { date: '1968' },
    childIds: ['I10', 'I11'],
  };
  tree.people['I2'].familyAsSpouseIds.push('F4');

  // Horizontal mode: each marriage gets its own vertical bus X and non-overlapping Y range
  const hLayout = computeTreeLayout(tree, 'I2', 'horizontal', 1, 1, false, {
    generationScaledCards: true,
    contourPacking: true,
  });
  const hBus0 = hLayout.edges.find((e) => e.key === 'h-desc-bus-HD-0');
  const hBus1 = hLayout.edges.find((e) => e.key === 'h-desc-bus-HD-1');
  assert.ok(hBus0 && hBus1, 'Expected separate horizontal bus edges for both marriages');
  const parseVertBus = (d: string) => {
    const m = d.match(/^M\s+(-?[\d.]+)\s+(-?[\d.]+)\s+L\s+(-?[\d.]+)\s+(-?[\d.]+)$/);
    assert.ok(m, `Expected vertical bus path, got: ${d}`);
    return { x: Number(m[1]), y1: Number(m[2]), y2: Number(m[4]) };
  };
  const hb0 = parseVertBus(hBus0.d);
  const hb1 = parseVertBus(hBus1.d);
  assert.notEqual(hb0.x, hb1.x, 'Horizontal family buses must not share the same X coordinate');
  assert.ok(hb0.y2 < hb1.y1, `Expected family 0 bus (${hb0.y1}..${hb0.y2}) above family 1 bus (${hb1.y1}..${hb1.y2})`);

  // Secondary marriage badge sits in the gap above the second spouse, not on top of the first spouse card
  const spouse1 = hLayout.nodes.find((n) => n.personId === 'I3')!;
  const spouse2 = hLayout.nodes.find((n) => n.personId === 'I9')!;
  const marr2 = hLayout.marriages.find((m) => m.familyId === 'F4')!;
  assert.ok(marr2.y > spouse1.y + spouse1.height && marr2.y < spouse2.y);

  // Vertical mode: each marriage gets its own horizontal bus Y and non-overlapping X range
  const vLayout = computeTreeLayout(tree, 'I2', 'vertical', 1, 1, false, {
    generationScaledCards: true,
    contourPacking: true,
  });
  const vBus0 = vLayout.edges.find((e) => e.key === 'desc-bus-H-0');
  const vBus1 = vLayout.edges.find((e) => e.key === 'desc-bus-H-1');
  assert.ok(vBus0 && vBus1, 'Expected separate vertical bus edges for both marriages');
  const parseHorizBus = (d: string) => {
    const m = d.match(/^M\s+(-?[\d.]+)\s+(-?[\d.]+)\s+L\s+(-?[\d.]+)\s+(-?[\d.]+)$/);
    assert.ok(m, `Expected horizontal bus path, got: ${d}`);
    return { x1: Number(m[1]), y: Number(m[2]), x2: Number(m[3]) };
  };
  const vb0 = parseHorizBus(vBus0.d);
  const vb1 = parseHorizBus(vBus1.d);
  assert.notEqual(vb0.y, vb1.y, 'Vertical family buses must not share the same Y coordinate');
  assert.ok(vb0.x2 < vb1.x1, `Expected family 0 bus (${vb0.x1}..${vb0.x2}) left of family 1 bus (${vb1.x1}..${vb1.x2})`);
});

test('printImageResample detects low-DPI images, preserves aspect ratio, skips high-DPI/SVGs, and sharpens RGBA buffers', () => {
  // 405x287 px rendered at 405x287 CSS px (4.22" x 2.99" = 96 ppi) -> resampled to ~320 ppi
  const lowDpi = computePrintImageResamplePlan({
    naturalWidth: 405,
    naturalHeight: 287,
    renderedWidthPx: 405,
    renderedHeightPx: 287,
  });
  assert.equal(lowDpi.needsResample, true);
  assert.equal(Math.round(lowDpi.effectiveDpi), 96);
  assert.equal(lowDpi.targetWidth, 1350);
  assert.equal(lowDpi.targetHeight, 957);
  // Preserves original aspect ratio within 0.002
  assert.ok(Math.abs(lowDpi.targetWidth / lowDpi.targetHeight - 405 / 287) < 0.002);

  // Already >= 300 ppi (1800x1200 rendered at 5.0" x 3.33" = 360 ppi) -> left untouched
  const highDpi = computePrintImageResamplePlan({
    naturalWidth: 1800,
    naturalHeight: 1200,
    renderedWidthPx: 480,
    renderedHeightPx: 320,
  });
  assert.equal(highDpi.needsResample, false);
  assert.equal(highDpi.targetWidth, 1800);
  assert.equal(highDpi.targetHeight, 1200);

  // Clamps very large target scale to maxDimension (4096) and maxScale (6)
  const tiny = computePrintImageResamplePlan({
    naturalWidth: 100,
    naturalHeight: 100,
    renderedWidthPx: 800,
    renderedHeightPx: 800,
  });
  assert.equal(tiny.needsResample, true);
  assert.equal(tiny.scale, 6);
  assert.equal(tiny.targetWidth, 600);

  // Raster vs SVG source detection
  assert.equal(isRasterImageSrc('./media/history-docs/photo.jpg'), true);
  assert.equal(isRasterImageSrc('data:image/jpeg;base64,abc'), true);
  assert.equal(isRasterImageSrc('data:image/svg+xml;utf8,<svg/>'), false);
  assert.equal(isRasterImageSrc('/assets/map.svg?v=2'), false);
  assert.equal(isRasterImageSrc(''), false);

  // Subtle unsharp mask enhances high-contrast edges and detects alpha
  const w = 5;
  const h = 5;
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const val = i === 12 ? 220 : 40; // bright center pixel
    buf[i * 4] = val;
    buf[i * 4 + 1] = val;
    buf[i * 4 + 2] = val;
    buf[i * 4 + 3] = 255;
  }
  const hasAlphaOpaque = applySubtleUnsharpMask(buf, w, h, 0.3, 3);
  assert.equal(hasAlphaOpaque, false);
  assert.ok(buf[12 * 4] > 220, 'center bright pixel should sharpen upward');

  buf[3] = 128;
  assert.equal(applySubtleUnsharpMask(buf, w, h, 0.3, 3), true);
});

test('recordTreeChanges attributes additions, edits, sources, tags, and deletes while ignoring root-only changes', () => {
  const base = makeSyntheticTree();

  // Root-only change should not append a change log entry
  const rootOnly = { ...base, meta: { ...base.meta, rootPersonId: 'I2' } };
  const afterRootOnly = recordTreeChanges(base, rootOnly, 'Jane Smith', '2026-12-05T10:00:00.000Z');
  assert.equal(afterRootOnly.changeLog, undefined);

  // Create a new father for I4 (who has no parents yet) and link in one commit
  const created = createPerson(base, {
    givenName: 'Arthur',
    surname: 'Orlandi',
    sex: 'M',
    birthDate: '1870',
  });
  const linked = addParentToPerson(created.data, 'I4', created.personId, 'father');
  const step1 = recordTreeChanges(base, linked, '  Jane   Smith  ', '2026-12-05T10:05:00.000Z');
  assert.equal(step1.people[created.personId].addedBy, 'Jane Smith');
  assert.equal(step1.people[created.personId].changedBy, 'Jane Smith');
  assert.equal(step1.changeLog?.length, 1);
  assert.equal(step1.changeLog?.[0].action, 'added');
  assert.equal(step1.changeLog?.[0].entityKind, 'person');
  assert.equal(step1.changeLog?.[0].author, 'Jane Smith');
  assert.match(step1.changeLog?.[0].summary || '', /father of/i);

  // Edit birth date & add a note as a second contributor
  const editedPerson = updatePerson(step1, 'I1', (p) => ({
    ...p,
    birth: { ...p.birth, date: '15 MAR 1930' },
    notes: [...p.notes, 'Confirmed from county register'],
  }));
  const step2 = recordTreeChanges(step1, editedPerson, 'Bryan Johnson', '2026-12-05T10:10:00.000Z');
  assert.equal(step2.people.I1.changedBy, 'Bryan Johnson');
  assert.equal(step2.changeLog?.length, 2);
  const editEntry = step2.changeLog?.[1];
  assert.equal(editEntry?.action, 'edited');
  assert.equal(editEntry?.author, 'Bryan Johnson');
  assert.ok(editEntry?.changes?.some((c) => c.field === 'Birth date' && c.after === '15 MAR 1930'));
  assert.ok(editEntry?.changes?.some((c) => c.field === 'Note' && c.kind === 'added'));

  // Edit marriage & create source
  const famId = Object.keys(step2.families)[0];
  const married = updateFamilyMarriage(step2, famId, '12 JUN 1955', 'Detroit, Michigan');
  const step3 = recordTreeChanges(step2, married, 'Jane Smith', '2026-12-05T10:15:00.000Z');
  assert.equal(step3.families[famId].changedBy, 'Jane Smith');
  assert.equal(step3.changeLog?.at(-1)?.entityKind, 'family');

  const withSource = createSource(step3, { abbr: 'County Register', title: 'County Vital Register' });
  const step4 = recordTreeChanges(step3, withSource.data, 'Jane Smith', '2026-12-05T10:20:00.000Z');
  assert.equal(step4.sources[withSource.sourceId].changedBy, 'Jane Smith');
  assert.equal(step4.changeLog?.at(-1)?.entityKind, 'source');

  // Tag a photo & delete a person
  const withMedia: FamilyTreeData = {
    ...step4,
    media: {
      M1: {
        id: 'M1',
        file: './media/family.jpg',
        filename: 'family.jpg',
        format: 'jpg',
        type: 'PHOTO',
        title: 'Family Portrait',
      },
    },
  };
  const tagged = upsertMediaPersonTag(withMedia, 'M1', {
    xPct: 50,
    yPct: 40,
    personId: 'I1',
    label: withMedia.people.I1.fullName,
  });
  const step5 = recordTreeChanges(withMedia, tagged, 'Bryan Johnson', '2026-12-05T10:25:00.000Z');
  assert.equal(step5.media.M1.changedBy, 'Bryan Johnson');
  assert.ok(step5.changeLog?.some((e) => e.entityKind === 'media' && e.author === 'Bryan Johnson'));

  const deleted = deletePerson(step5, created.personId);
  const step6 = recordTreeChanges(step5, deleted, 'Bryan Johnson', '2026-12-05T10:30:00.000Z');
  assert.equal(step6.changeLog?.at(-1)?.action, 'removed');
  assert.equal(step6.changeLog?.at(-1)?.entityId, created.personId);

  const summary = summarizeContributors(step6.changeLog);
  assert.equal(summary.length, 2);
  assert.equal(summary[0].total + summary[1].total, step6.changeLog?.length);
});

test('mergeTrees combines change logs, remaps colliding IDs in log entries, and avoids changedBy conflicts', () => {
  const base = makeSyntheticTree();

  // Local adds a new person (gets next ID) and edits I1's nickname
  const localNew = createPerson(base, { givenName: 'Local', surname: 'Relative', sex: 'F' });
  const localEdited = updatePerson(localNew.data, 'I1', (p) => ({ ...p, nickname: 'Johnny' }));
  const local = recordTreeChanges(base, localEdited, 'Alice', '2026-12-05T11:00:00.000Z');

  // Remote adds a different new person (same ID collision!) and edits I1's birth place
  const remoteNew = createPerson(base, { givenName: 'Remote', surname: 'Cousin', sex: 'M' });
  const remoteEdited = updatePerson(remoteNew.data, 'I1', (p) => ({
    ...p,
    birth: { ...p.birth, place: 'Boston, Massachusetts' },
  }));
  const remote = recordTreeChanges(base, remoteEdited, 'Bob', '2026-12-05T11:05:00.000Z');

  assert.equal(localNew.personId, remoteNew.personId);

  const result = mergeTrees(base, local, remote);
  assert.equal(result.conflicts.length, 0, 'changedBy metadata should not cause merge conflicts');
  assert.equal(result.summary.remapped.length, 1);

  const remappedId = result.summary.remapped[0].to;
  assert.ok(result.merged.people[remappedId]);
  const bobAddEntry = result.merged.changeLog?.find(
    (e) => e.author === 'Bob' && e.action === 'added' && e.entityKind === 'person',
  );
  assert.ok(bobAddEntry);
  assert.equal(bobAddEntry.entityId, remappedId);
  assert.equal(bobAddEntry.personId, remappedId);
  assert.equal(result.merged.changeLog?.length, 4);
});

test('contributor header encoding and server persistence store changelog.json and uploadedBy attribution', async () => {
  const unicodeName = 'José Álvarez';
  assert.equal(normalizeContributorName(`  ${unicodeName}  `), unicodeName);
  const headers = getContributorHeaders(unicodeName);
  assert.equal(decodeContributorHeader(headers['X-Contributor-Name']), unicodeName);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-contrib-'));
  try {
    const base = makeSyntheticTree();
    const edited = recordTreeChanges(
      base,
      updatePerson(base, 'I1', (p) => ({ ...p, nickname: 'Joe' })),
      unicodeName,
      '2026-12-05T12:00:00.000Z',
    );
    saveTreeToDisk(tmpRoot, edited);
    assert.ok(fs.existsSync(path.join(tmpRoot, 'data', 'changelog.json')));

    const reloaded = loadTreeFromDisk(tmpRoot);
    assert.equal(reloaded.people.I1.changedBy, unicodeName);
    assert.equal(reloaded.changeLog?.length, 1);
    assert.equal(reloaded.changeLog?.[0].author, unicodeName);

    const mw = createTreeMiddleware(tmpRoot);
    const server = http.createServer((req, res) => {
      void mw(req, res, () => {
        res.statusCode = 404;
        res.end('not found');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');

    try {
      const uploadRes = await fetch(
        `http://127.0.0.1:${addr.port}/api/media/upload?filename=reunion.jpg&title=Reunion`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'image/jpeg',
            ...headers,
          },
          body: Buffer.from('fake-jpeg-bytes'),
        },
      );
      assert.equal(uploadRes.status, 201);
      const payload = (await uploadRes.json()) as {
        item: { id: string; uploadedBy?: string; uploadedAt?: string };
        changeLogEntry?: { author: string; action: string; entityId: string };
      };
      assert.equal(payload.item.uploadedBy, unicodeName);
      assert.ok(payload.item.uploadedAt);
      assert.equal(payload.changeLogEntry?.author, unicodeName);
      assert.equal(payload.changeLogEntry?.action, 'uploaded');
      assert.equal(payload.changeLogEntry?.entityId, payload.item.id);

      const afterUpload = loadTreeFromDisk(tmpRoot);
      assert.equal(afterUpload.changeLog?.length, 2);
      assert.equal(afterUpload.media[payload.item.id]?.uploadedBy, unicodeName);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('visitor tracking parses user agents, deduplicates sessions, tracks returning visitors, and protects admin API', async () => {
  const iphone = parseUserAgent(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  );
  assert.deepEqual(iphone, { device: 'Mobile', browser: 'Safari', os: 'iOS' });

  const winChrome = parseUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  );
  assert.deepEqual(winChrome, { device: 'Desktop', browser: 'Chrome', os: 'Windows' });

  // Same session updates in place without inflating visitCount; new session increments visitCount
  let store = createEmptyVisitorStore();
  store = recordVisitInStore(store, {
    visitorId: 'v_alice',
    sessionId: 's_1',
    page: 'Tree',
    city: 'Detroit',
    region: 'Michigan',
    country: 'US',
    ip: '198.51.100.10',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1',
    timestamp: '2026-12-05T14:00:00.000Z',
  });
  store = recordVisitInStore(store, {
    visitorId: 'v_alice',
    sessionId: 's_1',
    name: 'Alice Johnson',
    page: 'Person: Elena Orlandi',
    timestamp: '2026-12-05T14:02:00.000Z',
  });
  assert.equal(store.totalVisits, 1);
  assert.equal(store.visits.length, 1);
  assert.equal(store.visits[0].name, 'Alice Johnson');
  assert.deepEqual(store.visits[0].pages, ['Tree', 'Person: Elena Orlandi']);
  assert.equal(store.visitors.v_alice.visitCount, 1);
  assert.equal(store.visitors.v_alice.totalPageViews, 2);

  // Returning visit on a new session increments visitCount and inherits known visitor identity
  store = recordVisitInStore(store, {
    visitorId: 'v_alice',
    sessionId: 's_2',
    page: 'People Directory',
    timestamp: '2026-12-06T09:00:00.000Z',
  });
  assert.equal(store.totalVisits, 2);
  assert.equal(store.visits.length, 2);
  assert.equal(store.visitors.v_alice.visitCount, 2);
  assert.equal(store.visitors.v_alice.name, 'Alice Johnson');
  assert.equal(store.visits[0].name, 'Alice Johnson');

  // Later admin flag and name backfill earlier visits from the same visitorId
  store = recordVisitInStore(store, {
    visitorId: 'v_mobile',
    sessionId: 's_m1',
    page: 'Tree',
    timestamp: '2026-12-05T22:00:00.000Z',
  });
  store = recordVisitInStore(store, {
    visitorId: 'v_mobile',
    sessionId: 's_m2',
    name: 'Bryan Johnson',
    isAdmin: true,
    page: 'Tree',
    timestamp: '2026-12-06T06:00:00.000Z',
  });
  const mobileVisits = store.visits.filter((v) => v.visitorId === 'v_mobile');
  assert.equal(mobileVisits.length, 2);
  assert.ok(mobileVisits.every((v) => v.name === 'Bryan Johnson' && v.isAdmin === true));

  // HTTP API test with adminPassword configured
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-visitors-'));
  try {
    saveTreeToDisk(tmpRoot, makeSyntheticTree());
    const mw = createTreeMiddleware(tmpRoot, { adminPassword: 'secret-admin-pw' });
    const server = http.createServer((req, res) => {
      void mw(req, res, () => {
        res.statusCode = 404;
        res.end('not found');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Unauthenticated status & blocked visitors endpoint
      const statusBefore = (await (await fetch(`${baseUrl}/api/admin/status`)).json()) as {
        configured: boolean;
        isAdmin: boolean;
      };
      assert.equal(statusBefore.configured, true);
      assert.equal(statusBefore.isAdmin, false);

      const deniedRes = await fetch(`${baseUrl}/api/admin/visitors`);
      assert.equal(deniedRes.status, 401);

      // Record a visitor beacon
      const visitRes = await fetch(`${baseUrl}/api/visit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36',
        },
        body: JSON.stringify({
          visitorId: 'v_cousin',
          sessionId: 's_cousin_1',
          name: 'Cousin Sam',
          page: 'Tree',
          path: '/',
        }),
      });
      assert.equal(visitRes.status, 200);

      // Wrong admin password fails
      const badLogin = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'wrong' }),
      });
      assert.equal(badLogin.status, 401);

      // Valid admin login returns cookie that unlocks /api/admin/visitors
      const goodLogin = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'secret-admin-pw' }),
      });
      assert.equal(goodLogin.status, 200);
      const cookie = goodLogin.headers.get('set-cookie')?.split(';')[0] || '';
      assert.ok(cookie.startsWith('ft_admin='));

      const visitorsRes = await fetch(`${baseUrl}/api/admin/visitors`, {
        headers: { Cookie: cookie },
      });
      assert.equal(visitorsRes.status, 200);
      const visitorsData = (await visitorsRes.json()) as {
        totalVisits: number;
        uniqueVisitors: number;
        visits: Array<{ name?: string; browser?: string; os?: string }>;
      };
      assert.equal(visitorsData.totalVisits, 1);
      assert.equal(visitorsData.uniqueVisitors, 1);
      assert.equal(visitorsData.visits[0].name, 'Cousin Sam');
      assert.equal(visitorsData.visits[0].browser, 'Chrome');
      assert.equal(visitorsData.visits[0].os, 'macOS');

      // Clear visitors log
      const clearRes = await fetch(`${baseUrl}/api/admin/visitors`, {
        method: 'DELETE',
        headers: { Cookie: cookie },
      });
      assert.equal(clearRes.status, 200);

      const afterClear = (await (
        await fetch(`${baseUrl}/api/admin/visitors`, { headers: { Cookie: cookie } })
      ).json()) as { totalVisits: number; uniqueVisitors: number };
      assert.equal(afterClear.totalVisits, 0);
      assert.equal(afterClear.uniqueVisitors, 0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('classifySpouses separates current spouse from previous spouses and round-trips GEDCOM DIV', () => {
  const ged = [
    '0 HEAD',
    '1 GEDC',
    '2 VERS 5.5.1',
    '1 CHAR UTF-8',
    '0 @I1@ INDI',
    '1 NAME Alex /Sample/',
    '1 SEX M',
    '1 BIRT',
    '2 DATE 1945',
    '1 FAMS @F1@',
    '1 FAMS @F2@',
    '0 @I2@ INDI',
    '1 NAME First /Spouse/',
    '1 SEX F',
    '1 BIRT',
    '2 DATE 1946',
    '1 FAMS @F1@',
    '0 @I3@ INDI',
    '1 NAME Current /Spouse/',
    '1 SEX F',
    '1 BIRT',
    '2 DATE 1950',
    '1 FAMS @F2@',
    '0 @I4@ INDI',
    '1 NAME Divorced /Only/',
    '1 SEX M',
    '1 BIRT',
    '2 DATE 1955',
    '1 FAMS @F3@',
    '0 @I5@ INDI',
    '1 NAME Ex /Partner/',
    '1 SEX F',
    '1 BIRT',
    '2 DATE 1956',
    '1 FAMS @F3@',
    '0 @I6@ INDI',
    '1 NAME Historical /Widower/',
    '1 SEX M',
    '1 BIRT',
    '2 DATE 1860',
    '1 DEAT',
    '2 DATE 1940',
    '1 FAMS @F4@',
    '1 FAMS @F5@',
    '0 @I7@ INDI',
    '1 NAME Early /Wife/',
    '1 SEX F',
    '1 BIRT',
    '2 DATE 1862',
    '1 DEAT',
    '2 DATE 1916',
    '1 FAMS @F4@',
    '0 @I8@ INDI',
    '1 NAME Later /Wife/',
    '1 SEX F',
    '1 BIRT',
    '2 DATE 1875',
    '1 FAMS @F5@',
    '0 @F1@ FAM',
    '1 HUSB @I1@',
    '1 WIFE @I2@',
    '1 MARR',
    '2 DATE 1968',
    '0 @F2@ FAM',
    '1 HUSB @I1@',
    '1 WIFE @I3@',
    '1 MARR',
    '2 DATE 1995',
    '0 @F3@ FAM',
    '1 HUSB @I4@',
    '1 WIFE @I5@',
    '1 MARR',
    '2 DATE 1980',
    '1 DIV',
    '2 DATE 1992',
    '0 @F4@ FAM',
    '1 HUSB @I6@',
    '1 WIFE @I7@',
    '0 @F5@ FAM',
    '1 HUSB @I6@',
    '1 WIFE @I8@',
    '1 MARR',
    '2 DATE 1917',
    '0 TRLR',
  ].join('\n');

  const unpacked = unpackGedcom(ged, { sourceFileName: 'spouses.ged' });
  assert.equal(unpacked.families.F3?.divorce?.date, '1992');

  const repacked = packGedcom(unpacked);
  assert.match(repacked, /1 DIV\n2 DATE 1992/);

  // Latest marriage is current; earlier marriage is previous
  const alex = classifySpouses(unpacked, 'I1');
  assert.equal(alex.currentSpouse?.person.id, 'I3');
  assert.deepEqual(
    alex.previousSpouses.map((s) => s.person.id),
    ['I2'],
  );

  // From the living first spouse's perspective, Alex remarried while she was alive
  const firstSpouse = classifySpouses(unpacked, 'I2');
  assert.equal(firstSpouse.currentSpouse, null);
  assert.deepEqual(
    firstSpouse.previousSpouses.map((s) => s.person.id),
    ['I1'],
  );

  // Explicit divorce marks even a sole spouse as previous
  const divorced = classifySpouses(unpacked, 'I4');
  assert.equal(divorced.currentSpouse, null);
  assert.deepEqual(
    divorced.previousSpouses.map((s) => ({ id: s.person.id, div: s.divorceYear })),
    [{ id: 'I5', div: 1992 }],
  );

  // Predeceased first wife (d. 1916) is previous for widower who remarried in 1917
  const widower = classifySpouses(unpacked, 'I6');
  assert.equal(widower.currentSpouse?.person.id, 'I8');
  assert.deepEqual(
    widower.previousSpouses.map((s) => s.person.id),
    ['I7'],
  );

  // For the wife who died in 1916 while still married, husband (remarried 1917) stays current
  const earlyWife = classifySpouses(unpacked, 'I7');
  assert.equal(earlyWife.currentSpouse?.person.id, 'I6');
  assert.deepEqual(earlyWife.previousSpouses, []);

  // Setting divorce without date/place marks the marriage divorced and exports 1 DIV Y
  const markedDivorced = updateFamilyMarriage(unpacked, 'F2', '1995', undefined, {
    divorced: true,
  });
  assert.ok(markedDivorced.families.F2?.divorce);
  assert.equal(classifySpouses(markedDivorced, 'I1').currentSpouse, null);
  assert.match(packGedcom(markedDivorced), /1 DIV Y/);

  const diffAdded = recordTreeChanges(unpacked, markedDivorced, 'Editor');
  assert.ok(
    diffAdded.changeLog?.some((e) =>
      e.changes?.some((c) => c.field === 'Divorce status' && c.after === 'Divorced'),
    ),
  );

  // Clearing divorce restores current spouse status
  const clearedDivorce = updateFamilyMarriage(markedDivorced, 'F2', '1995', undefined, {
    divorced: false,
  });
  assert.equal(clearedDivorce.families.F2?.divorce, undefined);
  assert.equal(classifySpouses(clearedDivorce, 'I1').currentSpouse?.person.id, 'I3');
});

test('formatDisplayName quotes matching middle/given names and inserts separate nicknames inline', () => {
  assert.equal(
    formatDisplayName({
      givenName: 'David Bryan',
      surname: 'Johnson',
      fullName: 'David Bryan Johnson',
      nickname: 'Bryan',
    }),
    'David "Bryan" Johnson',
  );

  // Separate nickname inserts between given name and surname
  assert.equal(
    formatDisplayName({
      givenName: 'Floyd',
      surname: 'Johnson',
      fullName: 'Floyd Johnson',
      nickname: 'Pap',
    }),
    'Floyd "Pap" Johnson',
  );

  // Substring inside another word must NOT quote inside the word
  assert.equal(
    formatDisplayName({
      givenName: 'Rebecca Melinda',
      surname: 'Hays',
      fullName: 'Rebecca Melinda Hays',
      nickname: 'Linda',
    }),
    'Rebecca Melinda "Linda" Hays',
  );

  assert.equal(
    formatDisplayName({
      givenName: 'Madison Franklin',
      surname: 'Evans',
      fullName: 'Madison Franklin Evans',
      nickname: 'Frank',
    }),
    'Madison Franklin "Frank" Evans',
  );

  // First-name call name matches in place without duplicating
  assert.equal(
    formatDisplayName({
      givenName: 'Wilbur Lyman',
      surname: 'Goodwin',
      fullName: 'Wilbur Lyman Goodwin',
      nickname: 'Wilbur',
    }),
    '"Wilbur" Lyman Goodwin',
  );

  // Multi-word nicknames and missing surname
  assert.equal(
    formatDisplayName({
      givenName: 'Samuel',
      surname: 'Harwell',
      fullName: 'Samuel Harwell',
      nickname: 'Little Sam',
    }),
    'Samuel "Little Sam" Harwell',
  );
  assert.equal(
    formatDisplayName({
      givenName: 'Matilda',
      surname: '',
      fullName: 'Matilda',
      nickname: 'Tilly',
    }),
    'Matilda "Tilly"',
  );

  // Already-quoted nickname or givenName does not double-quote
  assert.equal(
    formatDisplayName({
      givenName: 'David "Bryan"',
      surname: 'Johnson',
      fullName: 'David "Bryan" Johnson',
      nickname: '"Bryan"',
    }),
    'David "Bryan" Johnson',
  );

  // No nickname returns fullName unchanged
  assert.equal(
    formatDisplayName({
      givenName: 'Jane',
      surname: 'Doe',
      fullName: 'Jane Doe',
    }),
    'Jane Doe',
  );
});

test('person modal tab state does not leak through URL params without a selected person or root links', () => {
  const tree = makeSyntheticTree();

  // Stray ?tab= without ?selected= falls back to overview
  assert.equal(parseUiStateFromSearch(tree, '?tab=media').drawerTab, 'overview');
  assert.equal(parseUiStateFromSearch(tree, '?selected=none&tab=timeline').drawerTab, 'overview');

  // Explicit ?selected=<person>&tab=<tab> still parses the requested tab
  const deepLink = parseUiStateFromSearch(tree, '?selected=I1&tab=media');
  assert.equal(deepLink.selectedPersonId, 'I1');
  assert.equal(deepLink.drawerTab, 'media');

  const migrationTabLink = parseUiStateFromSearch(tree, '?selected=I1&tab=migration');
  assert.equal(migrationTabLink.selectedPersonId, 'I1');
  assert.equal(migrationTabLink.drawerTab, 'migration');

  const builtMigrationTab = buildUiStateUrl(
    tree,
    {
      section: 'tree',
      rootPersonId: 'I1',
      focusPersonId: 'I1',
      selectedPersonId: 'I1',
      drawerTab: 'migration',
      viewMode: DEFAULT_VIEW_MODE,
      ancestorDepth: DEFAULT_ANCESTOR_DEPTH,
      descendantDepth: DEFAULT_DESCENDANT_DEPTH,
      viewport: { zoom: 'fit' },
    },
    'https://example.org/',
    { defaultRootPersonId: 'I1' },
  );
  assert.equal(parseUiStateFromSearch(tree, new URL(builtMigrationTab).search).drawerTab, 'migration');

  // buildRootPersonUrl strips selected and tab so copied links do not carry modal tab state
  const rootUrl = buildRootPersonUrl(tree, 'I2', 'https://example.org/?selected=I1&tab=media');
  const parsedRootUrl = new URL(rootUrl);
  assert.equal(parsedRootUrl.searchParams.get('selected'), null);
  assert.equal(parsedRootUrl.searchParams.get('tab'), null);
});

test('auditHistoryLinks catches broken IDs, uncataloged wiki slugs, and unlinked names and places', () => {
  const tree = makeSyntheticTree();
  const baseContent = {
    config: { slug: 'sample-tree', title: 'Sample Tree' },
    narratives: {
      all: [
        '# Sample History',
        '',
        '**[Giovanni Orlandi](person:I4)** left [Bologna](https://en.wikipedia.org/wiki/Bologna) for Chicago.',
        'Later, Giovanni Orlandi met [Missing Person](person:I999) in [Parma](https://en.wikipedia.org/wiki/Parma).',
      ].join('\n'),
    },
    documents: { plates: {}, headingRules: [] },
    insetMaps: { lineColors: {}, maps: {}, headingRules: [] },
    migration: { hubs: {}, placeRules: [], regions: [], eraPresets: [] },
    wikiLinks: {
      topics: {
        Bologna: {
          slug: 'Bologna',
          title: 'Bologna',
          kind: 'location' as const,
          subtitle: 'Emilia-Romagna, Italy',
          summary: 'Northern Italian city.',
        },
        Chicago: {
          slug: 'Chicago',
          title: 'Chicago',
          kind: 'location' as const,
          subtitle: 'Illinois, USA',
          summary: 'Midwestern U.S. city.',
        },
      },
      autoLinkRules: [
        { pattern: '\\bBologna\\b', slug: 'Bologna' },
        { pattern: '\\bChicago\\b', slug: 'Chicago' },
      ],
    },
  };

  const report = auditHistoryLinks(tree, baseContent);
  assert.equal(report.errors.some((e) => e.kind === 'missing-person'), true);
  assert.equal(report.errors.some((e) => e.kind === 'uncataloged-wiki-slug'), true);
  assert.equal(report.unlinkedPersonNames.some((u) => u.label === 'Giovanni Orlandi'), true);
  assert.equal(report.unlinkedWikiRuleMatches.some((u) => u.label === 'Chicago'), true);

  // Clean narrative passes with zero errors and zero unlinked findings
  const cleanReport = auditHistoryLinks(tree, {
    ...baseContent,
    narratives: {
      all: '# Sample History\n\n**[Giovanni Orlandi](person:I4)** left [Bologna](https://en.wikipedia.org/wiki/Bologna) for [Chicago](https://en.wikipedia.org/wiki/Chicago).',
    },
  });
  assert.deepEqual(cleanReport.errors, []);
  assert.deepEqual(cleanReport.unlinkedPersonNames, []);
  assert.deepEqual(cleanReport.unlinkedWikiRuleMatches, []);
});

test('urlState round-trips history doc, track, print layout, media, source, and directory filters cleanly', () => {
  const tree = makeSyntheticTree();
  tree.media.M1 = {
    id: 'M1',
    title: 'Family Portrait',
    filename: 'portrait.jpg',
    file: 'media/portrait.jpg',
    format: 'jpg',
    type: 'PHOTO',
  };
  tree.sources.S1 = {
    id: 'S1',
    abbr: 'Census 1920',
    title: '1920 US Federal Census',
  };

  // History shortcuts: ?history, ?history=1, ?section=history, legacy ?selected=I2&tab=history
  assert.equal(parseUiStateFromSearch(tree, '?history').historyPersonId, 'I1');
  assert.equal(parseUiStateFromSearch(tree, '?history=1').historyPersonId, 'I1');
  assert.equal(parseUiStateFromSearch(tree, '?section=history').historyPersonId, 'I1');
  assert.equal(parseUiStateFromSearch(tree, '?section=history').section, 'tree');

  const legacyHistory = parseUiStateFromSearch(tree, '?selected=I2&tab=history');
  assert.equal(legacyHistory.historyPersonId, 'I2');
  assert.equal(legacyHistory.selectedPersonId, null);
  assert.equal(legacyHistory.drawerTab, 'overview');

  // Stray track/print params without history are ignored
  const stray = parseUiStateFromSearch(tree, '?track=paternal&print=letter');
  assert.equal(stray.historyPersonId, null);
  assert.equal(stray.historyTrack, 'all');
  assert.equal(stray.historyPrintLayout, null);

  // Full history + track + print + layered person modal + media lightbox round-trip
  const builtHistoryState = buildUiStateUrl(
    tree,
    {
      section: 'tree',
      rootPersonId: 'I1',
      focusPersonId: 'I1',
      selectedPersonId: 'I2',
      drawerTab: 'timeline',
      historyPersonId: 'I1',
      historyTrack: 'paternal',
      historyPrintLayout: 'letter',
      mediaId: 'M1',
      viewMode: DEFAULT_VIEW_MODE,
      ancestorDepth: DEFAULT_ANCESTOR_DEPTH,
      descendantDepth: DEFAULT_DESCENDANT_DEPTH,
      viewport: { zoom: 'fit' },
    },
    'https://example.org/orlandi/#early-years',
    { defaultRootPersonId: 'I1' },
  );
  const parsedBuilt = parseUiStateFromSearch(tree, new URL(builtHistoryState).search);
  assert.equal(parsedBuilt.historyPersonId, 'I1');
  assert.equal(parsedBuilt.historyTrack, 'paternal');
  assert.equal(parsedBuilt.historyPrintLayout, 'letter');
  assert.equal(parsedBuilt.selectedPersonId, 'I2');
  assert.equal(parsedBuilt.drawerTab, 'timeline');
  assert.equal(parsedBuilt.mediaId, 'M1');
  assert.equal(new URL(builtHistoryState).hash, '#early-years');

  // Closing history clears stale section hash
  const closedHistoryUrl = buildUiStateUrl(
    tree,
    {
      section: 'tree',
      rootPersonId: 'I1',
      focusPersonId: 'I1',
      selectedPersonId: null,
      drawerTab: 'overview',
      historyPersonId: null,
      viewMode: DEFAULT_VIEW_MODE,
      ancestorDepth: DEFAULT_ANCESTOR_DEPTH,
      descendantDepth: DEFAULT_DESCENDANT_DEPTH,
      viewport: { zoom: 'fit' },
    },
    'https://example.org/orlandi/?history=I1#early-years',
    { defaultRootPersonId: 'I1' },
  );
  assert.equal(closedHistoryUrl, 'https://example.org/orlandi/');

  // buildHistoryUrl produces a clean direct link stripped of unrelated params
  const directHistory = buildHistoryUrl(
    tree,
    'I1',
    'https://example.org/orlandi/?layout=vertical&zoom=1.5&section=people&q=test',
    { track: 'maternal', printLayout: 'continuous', hash: 'migration-map', rootPersonId: 'I1', defaultRootPersonId: 'I1' },
  );
  assert.equal(
    directHistory,
    'https://example.org/orlandi/?history=elena-orlandi&track=maternal&print=1#migration-map',
  );

  // buildMediaUrl and case-insensitive media/source params
  const directMedia = buildMediaUrl(tree, 'M1', 'https://example.org/orlandi/?history=marco-orlandi#sec');
  assert.equal(directMedia, 'https://example.org/orlandi/?media=M1');
  assert.equal(parseUiStateFromSearch(tree, '?media=m1').mediaId, 'M1');

  const directSource = parseUiStateFromSearch(tree, '?source=s1&q=census');
  assert.equal(directSource.section, 'data');
  assert.equal(directSource.dataTab, 'sources');
  assert.equal(directSource.sourceId, 'S1');
  assert.equal(directSource.sourcesSearch, 'census');

  // People directory filters and sort round-trip
  const peopleUrl = buildUiStateUrl(
    tree,
    {
      section: 'people',
      rootPersonId: 'I1',
      focusPersonId: 'I1',
      selectedPersonId: null,
      drawerTab: 'overview',
      peopleSearch: 'orlandi',
      peopleFilter: 'has_media',
      peopleSurname: 'Orlandi',
      peopleLine: 'paternal-grandfather',
      peopleSort: 'birth',
      peopleSortAsc: false,
      viewMode: DEFAULT_VIEW_MODE,
      ancestorDepth: DEFAULT_ANCESTOR_DEPTH,
      descendantDepth: DEFAULT_DESCENDANT_DEPTH,
      viewport: { zoom: 'fit' },
    },
    'https://example.org/orlandi/',
    { defaultRootPersonId: 'I1' },
  );
  const parsedPeople = parseUiStateFromSearch(tree, new URL(peopleUrl).search);
  assert.equal(parsedPeople.section, 'people');
  assert.equal(parsedPeople.peopleSearch, 'orlandi');
  assert.equal(parsedPeople.peopleFilter, 'has_media');
  assert.equal(parsedPeople.peopleSurname, 'Orlandi');
  assert.equal(parsedPeople.peopleLine, 'paternal-grandfather');
  assert.equal(parsedPeople.peopleSort, 'birth');
  assert.equal(parsedPeople.peopleSortAsc, false);

  // Media gallery filters round-trip
  const mediaGalleryUrl = buildUiStateUrl(
    tree,
    {
      section: 'data',
      dataTab: 'media',
      mediaKind: 'videos',
      mediaSearch: 'reunion',
      rootPersonId: 'I1',
      focusPersonId: 'I1',
      selectedPersonId: null,
      drawerTab: 'overview',
      viewMode: DEFAULT_VIEW_MODE,
      ancestorDepth: DEFAULT_ANCESTOR_DEPTH,
      descendantDepth: DEFAULT_DESCENDANT_DEPTH,
      viewport: { zoom: 'fit' },
    },
    'https://example.org/orlandi/',
    { defaultRootPersonId: 'I1' },
  );
  const parsedGallery = parseUiStateFromSearch(tree, new URL(mediaGalleryUrl).search);
  assert.equal(parsedGallery.section, 'data');
  assert.equal(parsedGallery.dataTab, 'media');
  assert.equal(parsedGallery.mediaKind, 'videos');
  assert.equal(parsedGallery.mediaSearch, 'reunion');

  // buildRootPersonUrl strips history, media, source, section, and hash
  const cleanedRoot = buildRootPersonUrl(
    tree,
    'I2',
    'https://example.org/orlandi/?history=elena-orlandi&track=paternal&print=letter&media=M1&section=people&q=foo#early-years',
  );
  assert.equal(cleanedRoot, 'https://example.org/orlandi/?root=marco-orlandi');
});

test('buildHeadingAnchorMap generates stable deduplicated anchors without section numbers', () => {
  assert.equal(slugifyHeadingAnchor('3. Early Years in Michigan'), 'early-years-in-michigan');
  const blocks = parseNoteBlocks([
    '# Family History',
    '## 1. Overview',
    'Intro text.',
    '## 2. Early Years',
    '### Life in Town',
    '## 3. Early Years',
  ].join('\n'));
  const anchors = buildHeadingAnchorMap(blocks);
  assert.deepEqual([...anchors.values()], ['overview', 'early-years', 'life-in-town', 'early-years-2']);
});

test('Natural Earth 1:10m Tier A documentary datasets and Tier B web/PDF geo bundles are complete and topology-consistent', () => {
  // Tier B US + Canada bundle
  const stateMap = new Map(US_STATES_GEO.map((s) => [s.abbr, s]));
  for (const abbr of ['TX', 'OK', 'KS', 'NE', 'ON', 'QC', 'NB', 'NS', 'PE', 'NL', 'MB', 'SK', 'AB', 'BC', 'MI', 'NY', 'VT', 'NH', 'ME', 'RI', 'MA', 'TN', 'FL']) {
    const feat = stateMap.get(abbr);
    assert.ok(feat, `Missing ${abbr} in Tier B US_STATES_GEO`);
    assert.ok(feat.rings.length > 0 && feat.rings[0].length >= 4, `Empty geometry for ${abbr}`);
  }
  assert.equal(US_STATES_GEO.length, 59, 'Expected 48 Lower-48 US states + DC + 10 Canadian provinces');

  // Verify shared border topology consistency between QC and ME/VT in Tier B
  const edgeSet = (rings: Array<Array<[number, number]>>) => {
    const s = new Set<string>();
    for (const r of rings) {
      for (let i = 0; i < r.length - 1; i++) {
        const a = `${r[i][0]},${r[i][1]}`;
        const b = `${r[i + 1][0]},${r[i + 1][1]}`;
        s.add(a < b ? `${a}|${b}` : `${b}|${a}`);
      }
    }
    return s;
  };
  const qcEdges = edgeSet(stateMap.get('QC')!.rings);
  const meEdges = edgeSet(stateMap.get('ME')!.rings);
  const vtEdges = edgeSet(stateMap.get('VT')!.rings);
  const onEdges = edgeSet(stateMap.get('ON')!.rings);
  const sharedQcMe = [...qcEdges].filter((e) => meEdges.has(e)).length;
  const sharedQcVt = [...qcEdges].filter((e) => vtEdges.has(e)).length;
  const sharedQcOn = [...qcEdges].filter((e) => onEdges.has(e)).length;
  assert.ok(sharedQcMe >= 10, `Expected shared QC/ME border edges, got ${sharedQcMe}`);
  assert.ok(sharedQcVt >= 1, `Expected shared QC/VT border edge along 45N, got ${sharedQcVt}`);
  assert.ok(sharedQcOn >= 20, `Expected shared QC/ON border edges, got ${sharedQcOn}`);

  // Tier B Europe bundle
  const euMap = new Map(EUROPE_COUNTRIES_GEO.map((c) => [c.id, c]));
  for (const id of ['GB', 'IE', 'FR', 'IT', 'CH', 'DE', 'BE', 'NL', 'LU', 'ES', 'PT', 'AT', 'SI', 'HR', 'BA', 'ME', 'AL', 'CZ', 'PL', 'DK', 'NO', 'SE']) {
    const feat = euMap.get(id);
    assert.ok(feat, `Missing ${id} in Tier B EUROPE_COUNTRIES_GEO`);
    assert.ok(feat.rings.length > 0 && feat.rings[0].length >= 4, `Empty geometry for ${id}`);
  }

  // Tier A documentary datasets
  const naAdmin1 = loadNaAdmin1();
  assert.equal(naAdmin1.type, 'FeatureCollection');
  assert.equal(naAdmin1.features.length, 59);
  const naIds = new Set(naAdmin1.features.map((f) => f.properties.id));
  for (const id of ['TX', 'OK', 'KS', 'NE', 'ON', 'QC', 'NB', 'NS', 'PE', 'NL', 'MB', 'SK', 'AB', 'BC']) {
    assert.ok(naIds.has(id), `Missing ${id} in Tier A na_10m_admin1_lakes.json`);
  }
  const onFeat = naAdmin1.features.find((f) => f.properties.id === 'ON')!;
  assert.equal(onFeat.properties.country, 'CA');
  assert.equal(onFeat.properties.postal, 'ON');
  assert.equal(onFeat.properties.name, 'Ontario');

  const naLakes = loadNaLakes();
  assert.ok(naLakes.features.length >= 250, `Expected >=250 NA lakes, got ${naLakes.features.length}`);
  const lakeNames = new Set(naLakes.features.map((f) => f.properties.name));
  for (const name of ['Lake Superior', 'Lake Michigan', 'Lake Huron', 'Lake Erie', 'Lake Ontario', 'Lake Champlain', 'Lake Saint Clair', 'Lake Simcoe', 'Lake Nipissing', 'Cayuga Lake', 'Seneca Lake']) {
    assert.ok(lakeNames.has(name), `Missing ${name} in na_10m_lakes.json`);
  }

  const naRivers = loadNaRivers();
  assert.ok(naRivers.features.length >= 150, `Expected >=150 NA rivers, got ${naRivers.features.length}`);
  const riverNames = new Set(naRivers.features.map((f) => f.properties.name));
  for (const name of ['St. Lawrence', 'Ottawa', 'Hudson', 'Mississippi', 'Ohio', 'Tennessee', 'Cumberland', 'Savannah', 'James', 'Potomac']) {
    assert.ok(riverNames.has(name), `Missing ${name} in na_10m_rivers.json`);
  }

  const euCountries = loadEuropeCountries();
  assert.ok(euCountries.features.length >= 30, `Expected >=30 European countries, got ${euCountries.features.length}`);
  const euIds = new Set(euCountries.features.map((f) => f.properties.id));
  for (const id of ['GB', 'IE', 'FR', 'IT', 'CH', 'DE', 'BE', 'NL', 'LU', 'ES', 'PT', 'AT', 'SI', 'HR', 'BA', 'ME', 'AL', 'CZ', 'PL', 'DK', 'NO', 'SE']) {
    assert.ok(euIds.has(id), `Missing ${id} in europe_10m_countries.json`);
  }

  // Verify SVG path and bbox helpers
  const identityProj = (lo: number, la: number): [number, number] => [lo, la];
  const onPath = polygonGeometryToSvgPath(onFeat.geometry, identityProj);
  assert.ok(onPath.startsWith('M') && onPath.endsWith('Z'));
  const stLaw = naRivers.features.find((f) => f.properties.name === 'St. Lawrence')!;
  const stLawPath = lineGeometryToSvgPath(stLaw.geometry, identityProj);
  assert.ok(stLawPath.startsWith('M') && !stLawPath.endsWith('Z'));
  assert.equal(geometryIntersectsBbox(onFeat.geometry, -88, -74, 41, 48), true);
  assert.equal(geometryIntersectsBbox(onFeat.geometry, -10, 20, 35, 55, 0), false);
});

test('researchArchives persist on disk, attach to getPersonResearchLinks, and merge cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-research-archive-'));
  try {
    const base = loadTreeFromDisk(tmpDir);
    const { data: withPerson, personId } = createPerson(base, {
      givenName: 'Jane',
      surname: 'Doe',
      sex: 'F',
    });
    withPerson.people[personId] = {
      ...withPerson.people[personId]!,
      citations: [
        {
          sourceId: 'S1',
          webTags: [
            { name: 'Obituary', url: 'https://example.org/obits/jane-doe/' },
            { name: 'Legacy HTTP link', url: 'http://example.org/legacy/record' },
          ],
        },
      ],
    };
    withPerson.researchArchives = {
      'https://example.org/obits/jane-doe': {
        url: 'https://example.org/obits/jane-doe/',
        file: './media/web-archives/example--jane-doe--12345678.html',
        format: 'html',
        title: 'Jane Doe Obituary',
        archivedAt: '2026-12-20T12:00:00.000Z',
        captureSource: 'live',
      },
      'https://example.org/legacy/record': {
        url: 'https://example.org/legacy/record',
        file: './media/web-archives/example--legacy--abcdef01.html',
        format: 'html',
        title: 'Legacy Record',
        archivedAt: '2026-12-20T12:00:00.000Z',
        captureSource: 'wayback',
        waybackUrl: 'https://web.archive.org/web/20200101/http://example.org/legacy/record',
      },
    };

    saveTreeToDisk(tmpDir, withPerson);
    const reloaded = loadTreeFromDisk(tmpDir);
    assert.ok(fs.existsSync(path.join(tmpDir, 'data', 'research-archives.json')));
    assert.equal(Object.keys(reloaded.researchArchives || {}).length, 2);

    // Trailing slash & http->https matching
    assert.equal(
      getResearchArchiveForUrl(reloaded, 'https://example.org/obits/jane-doe/')?.title,
      'Jane Doe Obituary',
    );
    assert.equal(
      getResearchArchiveForUrl(reloaded, 'http://example.org/legacy/record')?.captureSource,
      'wayback',
    );

    const links = getPersonResearchLinks(reloaded, personId);
    assert.equal(links.length, 2);
    assert.equal(links[0]?.archive?.file, './media/web-archives/example--jane-doe--12345678.html');
    assert.equal(links[1]?.archive?.captureSource, 'wayback');

    // Merge preserves local archives and adopts newer/additional remote archives
    const remote = structuredClone(reloaded);
    remote.researchArchives = {
      'https://example.org/obits/jane-doe': {
        ...reloaded.researchArchives!['https://example.org/obits/jane-doe']!,
        archivedAt: '2026-12-21T00:00:00.000Z',
        title: 'Jane Doe Obituary (Updated)',
      },
      'https://example.org/extra': {
        url: 'https://example.org/extra',
        file: './media/web-archives/example--extra--99999999.html',
        format: 'html',
        archivedAt: '2026-12-20T15:00:00.000Z',
      },
    };
    const { merged } = mergeTrees(reloaded, reloaded, remote);
    assert.equal(Object.keys(merged.researchArchives || {}).length, 3);
    assert.equal(merged.researchArchives?.['https://example.org/obits/jane-doe']?.title, 'Jane Doe Obituary (Updated)');
    assert.ok(merged.researchArchives?.['https://example.org/legacy/record']);
    assert.ok(merged.researchArchives?.['https://example.org/extra']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('treeChatContext grounds people, computes exact kinship, stays compact, and generates starter prompts', () => {
  resetActiveFamilyContent();
  const tree = makeSyntheticTree();
  const context = buildTreeChatContext(
    tree,
    {
      section: 'tree',
      dataTab: 'overview',
      viewMode: 'horizontal',
      focusPersonId: 'I1',
      selectedPersonId: null,
      historyPersonId: null,
    },
    [{ role: 'user', text: 'How is Giovanni Orlandi related to Elena Orlandi?' }],
  );

  assert.ok(context.length <= MAX_CHAT_CONTEXT_CHARS);
  assert.match(context, /\[Giovanni Orlandi\]\(person:I4\)/);
  assert.match(context, /\[Elena Orlandi\]\(person:I1\)/);
  assert.match(context, /COMPUTED KINSHIP/);
  assert.match(context, /Grandfather/);

  const prompts = buildChatStarterPrompts(tree, 'I1');
  assert.ok(prompts.length >= 3);
  assert.ok(prompts.some((p) => p.includes('Elena Orlandi')));
});

test('geminiChat defaults to inexpensive flash-lite model, validates input, and falls back cleanly on 404/503', async () => {
  assert.equal(DEFAULT_GEMINI_MODEL, 'gemini-3.5-flash-lite');
  assert.ok(sanitizeChatRequest({}).error);
  assert.ok(sanitizeChatRequest({ messages: [{ role: 'assistant', text: 'Hi' }] }).error);

  const sanitized = sanitizeChatRequest({
    messages: [
      { role: 'user', text: '  Who is Giovanni?  ' },
      { role: 'assistant', text: 'He is [Giovanni Orlandi](person:I4).' },
      { role: 'user', text: 'Where was he born?' },
    ],
    context: 'ARCHIVE OVERVIEW',
  });
  assert.equal(sanitized.error, undefined);
  assert.equal(sanitized.messages.length, 3);

  const calledUrls: string[] = [];
  const res = await callGeminiTreeChat({
    apiKey: 'test-key',
    messages: sanitized.messages,
    context: sanitized.context,
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      calledUrls.push(String(url));
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers['x-goog-api-key'], 'test-key');
      if (calledUrls.length === 1) {
        return new Response('not found', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '[Giovanni Orlandi](person:I4) was born in Bologna.' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
  });

  assert.equal(calledUrls.length, 2);
  assert.match(calledUrls[0]!, /gemini-3\.5-flash-lite:generateContent$/);
  assert.match(calledUrls[1]!, /gemini-3\.1-flash-lite:generateContent$/);
  assert.equal(res.done, true);
  if (res.done) {
    assert.equal(res.model, 'gemini-3.1-flash-lite');
    assert.match(res.reply, /Bologna/);
  }
});

test('local treeApi /api/chat is stateless, respects GEMINI_API_KEY, and writes no history files', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-chat-api-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'family.config.json'),
      JSON.stringify({ slug: 'sample-tree', title: 'Sample Tree' }),
    );
    saveTreeToDisk(tmpDir, makeSyntheticTree());

    // Without key: disabled & 503
    const disabledMw = createTreeMiddleware(tmpDir, { geminiApiKey: '' });
    const disabledServer = http.createServer((req, res) => {
      void disabledMw(req, res, () => {
        res.statusCode = 404;
        res.end();
      });
    });
    await new Promise<void>((resolve) => disabledServer.listen(0, '127.0.0.1', resolve));
    const disabledAddr = disabledServer.address() as { port: number };
    try {
      const statusRes = await fetch(`http://127.0.0.1:${disabledAddr.port}/api/chat/status`);
      assert.deepEqual(await statusRes.json(), { enabled: false });
      const postRes = await fetch(`http://127.0.0.1:${disabledAddr.port}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', text: 'Hello' }] }),
      });
      assert.equal(postRes.status, 503);
    } finally {
      await new Promise<void>((resolve) => disabledServer.close(() => resolve()));
    }

    // With key: enabled & stateless
    const enabledMw = createTreeMiddleware(tmpDir, {
      geminiApiKey: 'fake-gemini-key',
      geminiFetch: (async () =>
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Try [Elena Orlandi](person:I1).' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    });
    const enabledServer = http.createServer((req, res) => {
      void enabledMw(req, res, () => {
        res.statusCode = 404;
        res.end();
      });
    });
    await new Promise<void>((resolve) => enabledServer.listen(0, '127.0.0.1', resolve));
    const enabledAddr = enabledServer.address() as { port: number };
    try {
      const statusRes = await fetch(`http://127.0.0.1:${enabledAddr.port}/api/chat/status`);
      assert.deepEqual(await statusRes.json(), { enabled: true });

      const postRes = await fetch(`http://127.0.0.1:${enabledAddr.port}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', text: 'Find Elena' }],
          context: 'ARCHIVE OVERVIEW',
        }),
      });
      assert.equal(postRes.status, 200);
      const body = (await postRes.json()) as { reply: string; model: string };
      assert.match(body.reply, /Elena Orlandi/);
      assert.equal(body.model, 'gemini-3.5-flash-lite');

      // Assert no chat log or history files were persisted anywhere in the archive
      assert.equal(fs.existsSync(path.join(tmpDir, '.cache', 'chat.json')), false);
      assert.equal(fs.existsSync(path.join(tmpDir, 'data', 'chat.json')), false);
    } finally {
      await new Promise<void>((resolve) => enabledServer.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Cloudflare Worker refuses Gemini chat unless site is password protected and request is authenticated', async () => {
  const workerMod = (await import('../cloudflare/worker.js')) as {
    default: { fetch: (req: Request, env: Record<string, unknown>) => Promise<Response> };
  };
  const r2Puts: string[] = [];
  const fakeBucket = {
    get: async () => null,
    head: async () => null,
    put: async (key: string) => {
      r2Puts.push(key);
      return { etag: 'e1', httpEtag: '"e1"', size: 1 };
    },
  };

  // 1. Unprotected site (no AUTH_HASH) MUST disable chat even if GEMINI_API_KEY is present
  const unprotectedEnv = {
    BUCKET: fakeBucket,
    GEMINI_API_KEY: 'secret-key',
    SITE_TITLE: 'Test Tree',
  };
  const cfgUnprotected = await workerMod.default.fetch(
    new Request('https://example.test/site-config.json'),
    unprotectedEnv,
  );
  const cfgUnprotectedJson = (await cfgUnprotected.json()) as { protected: boolean; chatEnabled: boolean };
  assert.equal(cfgUnprotectedJson.protected, false);
  assert.equal(cfgUnprotectedJson.chatEnabled, false);

  const chatUnprotected = await workerMod.default.fetch(
    new Request('https://example.test/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', text: 'Hello' }] }),
    }),
    unprotectedEnv,
  );
  assert.equal(chatUnprotected.status, 403);

  // 2. Protected site with unauthenticated request MUST return 401
  const validToken = '0123456789abcdef0123456789abcdef';
  const authHash = crypto.createHash('sha256').update(validToken).digest('hex');
  const protectedEnv = {
    BUCKET: fakeBucket,
    AUTH_HASH: authHash,
    AUTH_SALT: 'abcdef0123456789abcdef0123456789',
    GEMINI_API_KEY: 'secret-key',
    SITE_TITLE: 'Test Tree',
  };

  const cfgProtected = await workerMod.default.fetch(
    new Request('https://example.test/site-config.json'),
    protectedEnv,
  );
  const cfgProtectedJson = (await cfgProtected.json()) as { protected: boolean; chatEnabled: boolean };
  assert.equal(cfgProtectedJson.protected, true);
  assert.equal(cfgProtectedJson.chatEnabled, true);

  const chatNoAuth = await workerMod.default.fetch(
    new Request('https://example.test/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', text: 'Hello' }] }),
    }),
    protectedEnv,
  );
  assert.equal(chatNoAuth.status, 401);

  // 3. Protected site + authenticated request succeeds statelessly without writing to R2
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    assert.match(String(input), /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Welcome to the tree.' }] } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;
  try {
    const chatAuthed = await workerMod.default.fetch(
      new Request('https://example.test/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${validToken}`,
        },
        body: JSON.stringify({
          messages: [{ role: 'user', text: 'Help me navigate' }],
          context: 'ARCHIVE OVERVIEW',
        }),
      }),
      protectedEnv,
    );
    assert.equal(chatAuthed.status, 200);
    const chatJson = (await chatAuthed.json()) as { reply: string; model: string };
    assert.equal(chatJson.reply, 'Welcome to the tree.');
    assert.equal(chatJson.model, 'gemini-3.5-flash-lite');
    assert.equal(r2Puts.length, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('treeChatTools computes exact couple age gaps, searches death.cause and full notes, and traces relationships', () => {
  const tree = makeSyntheticTree();
  // Add a wider-gap couple, an explicit death.cause, and a long note with a late-note keyword
  tree.people.I4.death = {
    deceased: true,
    date: '1980',
    place: 'Chicago, Illinois, USA',
    cause: 'Heart disease',
  };
  tree.people.I6.notes = [
    `${'Filler biography paragraph. '.repeat(80)}Later in life he worked on the Pennsylvania Railroad and suffered from chronic heart disease.`,
  ];
  tree.people.I6.birth = { date: '10 JAN 1900', place: 'Pittsburgh, Pennsylvania, USA' };
  tree.people.I7.birth = { date: '15 JUN 1922', place: 'Buffalo, New York, USA' };

  assert.equal(TREE_CHAT_TOOL_DECLARATIONS.length, 6);
  assert.equal(computeYearsBetween('1899', '1903')?.years, 4);

  // 1. Widest couple age difference
  const famRes = executeTreeChatTool(tree, 'query_families', {
    sortBy: 'age_gap_desc',
    limit: 5,
  }) as { results: Array<{ familyId: string; ageGapYears: number; olderSpouse: string }> };
  assert.equal(famRes.results[0]?.familyId, 'F3');
  assert.ok((famRes.results[0]?.ageGapYears ?? 0) >= 22);
  assert.equal(famRes.results[0]?.olderSpouse, 'Arthur Mercer');

  // 2. Full-text & death.cause search for "heart disease" finds BOTH I4 (death.cause) and I6 (late note)
  const heartRes = executeTreeChatTool(tree, 'search_people', {
    query: 'heart disease',
  }) as { totalMatches: number; results: Array<{ id: string; deathCause?: string; matchSnippet?: string }> };
  assert.equal(heartRes.totalMatches, 2);
  assert.ok(heartRes.results.some((r) => r.id === 'I4' && r.deathCause === 'Heart disease'));
  assert.ok(heartRes.results.some((r) => r.id === 'I6' && /heart disease/i.test(r.matchSnippet || '')));

  // 3. Causes of death analytics
  const codRes = executeTreeChatTool(tree, 'query_tree_analytics', {
    metric: 'causes_of_death',
    filter: 'heart',
  }) as { totalPeopleMatched: number };
  assert.equal(codRes.totalPeopleMatched, 2);

  // 4. Shortest kinship path
  const relRes = executeTreeChatTool(tree, 'compute_relationship', {
    personA: 'I1',
    personB: 'I4',
  }) as { relativeToPersonA_personBIs: string; shortestPath: string };
  assert.equal(relRes.relativeToPersonA_personBIs, 'Grandfather');
  assert.match(relRes.shortestPath, /Giovanni Orlandi/);
});

test('callGeminiTreeChat and Cloudflare Worker support multi-turn tool calling with thoughtSignature preservation', async () => {
  const sig = 'sig_test_abc123';
  let callNum = 0;
  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    callNum += 1;
    const reqBody = JSON.parse(String(init?.body || '{}')) as {
      tools?: unknown[];
      contents?: Array<{ role: string; parts: Array<{ thoughtSignature?: string; functionResponse?: { name: string } }> }>;
    };
    if (callNum === 1) {
      assert.ok(Array.isArray(reqBody.tools) && reqBody.tools.length === 1);
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  {
                    functionCall: { id: 'fc_1', name: 'query_families', args: { sortBy: 'age_gap_desc', limit: 3 } },
                    thoughtSignature: sig,
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    // Second turn must preserve thoughtSignature on the modelContent part and include functionResponse
    assert.equal(reqBody.contents?.[1]?.parts?.[0]?.thoughtSignature, sig);
    assert.equal(reqBody.contents?.[2]?.parts?.[0]?.functionResponse?.name, 'query_families');
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: 'The widest age gap is 22.4 years.' }],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  const turn1 = await callGeminiTreeChat({
    apiKey: 'key',
    contents: [{ role: 'user', parts: [{ text: 'Widest age gap?' }] }],
    context: 'ARCHIVE OVERVIEW',
    enableTools: true,
    fetchImpl: mockFetch,
  });
  assert.equal(turn1.done, false);
  if (!turn1.done) {
    assert.equal(turn1.functionCalls[0]?.name, 'query_families');
    const turn2 = await callGeminiTreeChat({
      apiKey: 'key',
      contents: [
        { role: 'user', parts: [{ text: 'Widest age gap?' }] },
        turn1.modelContent,
        {
          role: 'user',
          parts: [
            {
              functionResponse: {
                id: turn1.functionCalls[0]?.id,
                name: 'query_families',
                response: { results: [{ ageGapYears: 22.4 }] },
              },
            },
          ],
        },
      ],
      context: 'ARCHIVE OVERVIEW',
      enableTools: true,
      fetchImpl: mockFetch,
    });
    assert.equal(turn2.done, true);
    if (turn2.done) {
      assert.match(turn2.reply, /22\.4/);
    }
  }
});

test('parseNoteBlocks with allowNavLinks renders headings, adjacent paragraphs, italics, tables, and nav links', () => {
  const sample = [
    'Here is an overview:',
    '### Vital Information',
    '- **Born:** *June 16, 1969*',
    '### Children',
    'They have four children:',
    '1. [Elena Orlandi](person:I1)',
    '',
    'Jump via [Open Search](nav:search) or [Focus](nav:focus:I1).',
  ].join('\n');

  const blocks = parseNoteBlocks(sample, { allowNavLinks: true });
  assert.equal(blocks[0]?.kind, 'paragraph');
  assert.equal(blocks[1]?.kind, 'heading');
  assert.equal(blocks[2]?.kind, 'ul');
  assert.equal(blocks[3]?.kind, 'heading');
  assert.equal(blocks[4]?.kind, 'paragraph');
  assert.equal(blocks[5]?.kind, 'ol');
  assert.equal(blocks[6]?.kind, 'paragraph');
  if (blocks[6]?.kind === 'paragraph') {
    const urls = blocks[6].lines.flat().filter((t) => t.kind === 'link').map((t) => t.url);
    assert.deepEqual(urls, ['nav:search', 'nav:focus:I1']);
  }

  // Without allowNavLinks, nav: links stay plain text
  const restricted = parseNoteBlocks('Try [Open Search](nav:search).');
  if (restricted[0]?.kind === 'paragraph') {
    const urls = restricted[0].lines.flat().filter((t) => t.kind === 'link');
    assert.equal(urls.length, 0);
  }
});

test('auditHistoryLinks and linkWikipediaTopicsInMarkdown reject state and country Wikipedia links', () => {
  assert.equal(isDisallowedStateOrCountryWikiSlug('Tennessee'), true);
  assert.equal(isDisallowedStateOrCountryWikiSlug('Georgia_(U.S._state)'), true);
  assert.equal(isDisallowedStateOrCountryWikiSlug('France'), true);
  assert.equal(isDisallowedStateOrCountryWikiSlug('Ireland'), true);
  assert.equal(isDisallowedStateOrCountryWikiSlug('Parsons,_Tennessee'), false);
  assert.equal(isDisallowedStateOrCountryWikiSlug('County_Longford'), false);
  assert.equal(isDisallowedStateOrCountryWikiSlug('Province_of_Maryland'), false);

  const tree = makeSyntheticTree();
  const report = auditHistoryLinks(tree, {
    config: { slug: 'sample', title: 'Sample', theme: 'forest', historyTracks: [] },
    documents: { plates: {}, headingRules: [] },
    insetMaps: { lineColors: {}, maps: {}, headingRules: [] },
    migration: { hubs: {}, placeRules: [], regions: [], eraBuckets: [], dashedFromHubs: [] },
    wikiLinks: {
      topics: {
        Michigan: { slug: 'Michigan', title: 'Michigan', kind: 'location', summary: 'State.' },
        Detroit: { slug: 'Detroit', title: 'Detroit', kind: 'location', summary: 'City.' },
      },
      autoLinkRules: [
        { pattern: '\\bMichigan\\b', slug: 'Michigan' },
        { pattern: '\\bDetroit\\b', slug: 'Detroit' },
      ],
    },
    narratives: {
      all: '**[Elena Orlandi](person:I1)** lived in [Detroit](https://en.wikipedia.org/wiki/Detroit), [Michigan](https://en.wikipedia.org/wiki/Michigan) after arriving from [Italy](https://en.wikipedia.org/wiki/Italy).',
    },
  });

  const disallowed = report.errors.filter((e) => e.kind === 'disallowed-wiki-slug');
  assert.ok(disallowed.length >= 4);

  setActiveFamilyContent({
    config: { slug: 'sample', title: 'Sample', theme: 'forest', historyTracks: [] },
    documents: { plates: {}, headingRules: [] },
    insetMaps: { lineColors: {}, maps: {}, headingRules: [] },
    migration: { hubs: {}, placeRules: [], regions: [], eraBuckets: [], dashedFromHubs: [] },
    wikiLinks: {
      topics: {
        Detroit: { slug: 'Detroit', title: 'Detroit', kind: 'location', summary: 'City.' },
      },
      autoLinkRules: [
        { pattern: '\\bMichigan\\b', slug: 'Michigan' },
        { pattern: '\\bDetroit\\b', slug: 'Detroit' },
      ],
    },
    narratives: {},
  });
  try {
    const linked = linkWikipediaTopicsInMarkdown('Moved to Detroit, Michigan.');
    assert.match(linked, /\[Detroit\]\(https:\/\/en\.wikipedia\.org\/wiki\/Detroit\)/);
    assert.doesNotMatch(linked, /wikipedia\.org\/wiki\/Michigan/);
  } finally {
    resetActiveFamilyContent();
  }
});

test('sanitizeArchivalHtml strips unquoted on* handlers, javascript URIs, preserves meta-adjacent HTML, and decodeHtmlEntities guards out-of-range entities', () => {
  const dirty = [
    '<meta charset="utf-8"><p>Important genealogy paragraph.</p><title>Drop Me</title>',
    '<img src=x onerror=alert(1) onclick = "evil()">',
    '<a href="javascript:alert(1)">Bad1</a>',
    "<a href='  JAVASCRIPT:alert(2)'>Bad2</a>",
    '<a href=javascript:alert(3)>Bad3</a>',
    '<a href="https://example.org/?q=javascript:ok">Good</a>',
  ].join('');
  const clean = sanitizeArchivalHtml(dirty);
  assert.match(clean, /Important genealogy paragraph\./);
  assert.doesNotMatch(clean, /Drop Me/);
  assert.doesNotMatch(clean, /onerror/i);
  assert.doesNotMatch(clean, /onclick/i);
  assert.doesNotMatch(clean, /href\s*=\s*["']?\s*javascript:/i);
  assert.match(clean, /https:\/\/example\.org\/\?q=javascript:ok/);

  assert.equal(decodeHtmlEntities('A&#9999999;B&#x110000;C&#65;'), 'ABC' + 'A');
});

test('mergeDuplicateFamilies merges 3+ duplicate families without dropping earlier merged children, marriage, or divorce', () => {
  const tree = makeSyntheticTree();
  const c1 = createPerson(tree, { givenName: 'Child1', surname: 'Orlandi', sex: 'F' });
  const c2 = createPerson(c1.data, { givenName: 'Child2', surname: 'Orlandi', sex: 'M' });
  const c3 = createPerson(c2.data, { givenName: 'Child3', surname: 'Orlandi', sex: 'F' });
  const d = c3.data;

  d.families.F10 = {
    id: 'F10',
    husbandId: 'I2',
    wifeId: 'I3',
    childIds: [c1.personId],
  };
  d.families.F11 = {
    id: 'F11',
    husbandId: 'I2',
    wifeId: 'I3',
    childIds: [c2.personId],
    marriage: { date: '10 Jun 1970', place: 'Turin, Italy' },
  };
  d.families.F12 = {
    id: 'F12',
    husbandId: 'I2',
    wifeId: 'I3',
    childIds: [c3.personId],
    divorce: { date: '1985', place: 'Milan, Italy' },
  };
  d.people[c1.personId].familyAsChildIds = ['F10'];
  d.people[c2.personId].familyAsChildIds = ['F11'];
  d.people[c3.personId].familyAsChildIds = ['F12'];
  d.people.I2.familyAsSpouseIds = [...d.people.I2.familyAsSpouseIds, 'F10', 'F11', 'F12'];
  d.people.I3.familyAsSpouseIds = [...d.people.I3.familyAsSpouseIds, 'F10', 'F11', 'F12'];

  const merged = mergeDuplicateFamilies(d);
  assert.equal(merged.families.F10, undefined);
  assert.equal(merged.families.F11, undefined);
  assert.equal(merged.families.F12, undefined);
  assert.ok(merged.families.F1.childIds.includes(c1.personId));
  assert.ok(merged.families.F1.childIds.includes(c2.personId));
  assert.ok(merged.families.F1.childIds.includes(c3.personId));
  assert.equal(merged.families.F1.divorce?.date, '1985');
  assert.deepEqual(merged.people[c2.personId].familyAsChildIds, ['F1']);
});

test('packGedcom and Cloudflare Worker serializeGedcom preserve structured notes, nickname, divorce, and multiline EVEN/REPO fields', async () => {
  const tree = makeSyntheticTree();
  tree.people.I1.nickname = 'Ellie';
  tree.people.I1.notes = [{ title: 'Biography', body: 'Line one\nLine two' }];
  tree.people.I1.events = [{ type: 'Occupation', description: 'First role\nSecond role', date: '1999' }];
  tree.families.F1.divorce = { date: '1995', place: 'Rome, Italy' };
  tree.repositories.R1 = {
    id: 'R1',
    name: 'State Archives',
    address: '100 Archive Way\nSuite 2',
    note: 'Open Mon-Fri\nCall ahead',
  };

  const ged = packGedcom(tree);
  assert.match(ged, /2 NICK Ellie/);
  assert.match(ged, /1 EVEN First role\n2 CONT Second role/);
  assert.match(ged, /1 NOTE Line one\n2 CONT Line two\n2 _TITL Biography/);
  assert.match(ged, /1 DIV\n2 DATE 1995\n2 PLAC Rome, Italy/);
  assert.match(ged, /1 ADDR 100 Archive Way\n2 CONT Suite 2\n2 NOTE Open Mon-Fri\n3 CONT Call ahead/);

  const roundTrip = unpackGedcom(ged);
  assert.equal(roundTrip.people.I1.nickname, 'Ellie');
  assert.deepEqual(roundTrip.people.I1.notes, [{ title: 'Biography', body: 'Line one\nLine two' }]);
  assert.equal(roundTrip.people.I1.events[0]?.description, 'First role\nSecond role');
  assert.equal(roundTrip.families.F1.divorce?.date, '1995');
  assert.equal(roundTrip.repositories.R1.address, '100 Archive Way\nSuite 2');
  assert.equal(roundTrip.repositories.R1.note, 'Open Mon-Fri\nCall ahead');

  const workerMod = (await import('../cloudflare/worker.js')) as {
    default: { fetch: (req: Request, env: Record<string, unknown>) => Promise<Response> };
  };
  const objects = new Map<string, { body: string; etag: string }>([
    ['tree.json', { body: JSON.stringify(tree), etag: 'e-tree' }],
    ['media/sample.jpg', { body: 'img-bytes', etag: 'e-img' }],
    ['_visitors/log.json', { body: '{corrupt-json', etag: 'e-corrupt' }],
  ]);
  tree.media.M99 = {
    id: 'M99',
    file: 'media/sample.jpg',
    filename: 'sample.jpg',
    format: 'jpg',
    type: 'PHOTO',
    title: 'Sample',
  };
  objects.set('tree.json', { body: JSON.stringify(tree), etag: 'e-tree2' });

  const putCalls: Array<{ key: string; options: unknown }> = [];
  const bucket = {
    get: async (key: string) => {
      const rec = objects.get(key);
      if (!rec) return null;
      return {
        etag: rec.etag,
        httpEtag: `"${rec.etag}"`,
        size: Buffer.byteLength(rec.body),
        body: new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(rec.body));
            c.close();
          },
        }),
        text: async () => rec.body,
        writeHttpMetadata: () => {},
      };
    },
    head: async (key: string) => (objects.has(key) ? { etag: objects.get(key)!.etag } : null),
    put: async (key: string, val: string, options: unknown) => {
      putCalls.push({ key, options });
      objects.set(key, { body: String(val), etag: `e-${putCalls.length}` });
      return { etag: `e-${putCalls.length}` };
    },
  };

  const env = { BUCKET: bucket, SITE_TITLE: 'Test Tree' };

  const gedRes = await workerMod.default.fetch(new Request('https://example.test/api/export/gedcom'), env);
  assert.equal(gedRes.status, 200);
  const workerGed = await gedRes.text();
  assert.doesNotMatch(workerGed, /\[object Object\]/);
  assert.match(workerGed, /2 NICK Ellie/);
  assert.match(workerGed, /1 NOTE Line one\n2 CONT Line two\n2 _TITL Biography/);
  assert.match(workerGed, /1 DIV\n2 DATE 1995\n2 PLAC Rome, Italy/);

  // /api/media/cached/:id strips leading media/ without double media/media/ lookup
  const mediaRes = await workerMod.default.fetch(new Request('https://example.test/api/media/cached/M99'), env);
  assert.equal(mediaRes.status, 200);
  assert.equal(await mediaRes.text(), 'img-bytes');

  // recordVisitInR2 must not wipe corrupt existing _visitors/log.json
  const visitRes = await workerMod.default.fetch(
    new Request('https://example.test/api/visit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitorId: 'v1', sessionId: 's1', page: 'Tree' }),
    }),
    env,
  );
  assert.equal(visitRes.status, 200);
  assert.equal(putCalls.length, 0);
  assert.equal(objects.get('_visitors/log.json')?.body, '{corrupt-json');

  // When _visitors/log.json does not exist yet, put uses onlyIf: { etagDoesNotMatch: '*' }
  objects.delete('_visitors/log.json');
  const firstVisitRes = await workerMod.default.fetch(
    new Request('https://example.test/api/visit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitorId: 'v1', sessionId: 's1', page: 'Tree' }),
    }),
    env,
  );
  assert.equal(firstVisitRes.status, 200);
  assert.equal(putCalls.length, 1);
  assert.deepEqual((putCalls[0].options as { onlyIf?: unknown }).onlyIf, { etagDoesNotMatch: '*' });
});

test('treeApi serves suffix byte ranges (bytes=-N) cleanly and rejects malformed URLs with 400', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fta-range-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'media'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
    const content = '0123456789abcdefghijklmnopqrstuvwxyz';
    fs.writeFileSync(path.join(tmpDir, 'media', 'clip.bin'), content);

    const mw = createTreeMiddleware(tmpDir);
    const server = http.createServer((req, res) => {
      void mw(req, res, () => {
        res.statusCode = 404;
        res.end('Not found');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    try {
      const rangeRes = await fetch(`http://127.0.0.1:${addr.port}/media/clip.bin`, {
        headers: { Range: 'bytes=-6' },
      });
      assert.equal(rangeRes.status, 206);
      assert.equal(rangeRes.headers.get('content-range'), `bytes ${content.length - 6}-${content.length - 1}/${content.length}`);
      assert.equal(await rangeRes.text(), 'uvwxyz');

      // Malformed target URL returns 400 instead of throwing ERR_INVALID_URL
      let status = 0;
      const fakeReq = { url: '//bad:99999/x', method: 'GET', headers: {} } as http.IncomingMessage;
      const fakeRes = {
        statusCode: 200,
        end: () => {
          status = fakeRes.statusCode;
        },
      } as unknown as http.ServerResponse;
      await mw(fakeReq, fakeRes, () => {});
      assert.equal(status, 400);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('mergeTrees with null base preserves remoteChanged for changeLog/researchArchives and wiki rules guard g/zero-width regexes', () => {
  const local = makeSyntheticTree();
  const remote = structuredClone(local);
  remote.changeLog = [
    {
      id: 'chg-1',
      timestamp: '2026-12-25T10:00:00.000Z',
      author: 'Alice',
      action: 'edit_person',
      entityKind: 'person',
      entityId: 'I1',
      entityLabel: 'Elena Orlandi',
      summary: 'Updated birth place',
    },
  ];
  const merged = mergeTrees(null, local, remote);
  assert.equal(merged.summary.remoteChanged, true);
  assert.equal(merged.merged.changeLog?.length, 1);

  setActiveFamilyContent({
    config: { slug: 'sample', title: 'Sample', theme: 'forest', historyTracks: [] },
    documents: { plates: {}, headingRules: [] },
    insetMaps: { lineColors: {}, maps: {}, headingRules: [] },
    migration: { hubs: {}, placeRules: [], regions: [], eraBuckets: [], dashedFromHubs: [] },
    wikiLinks: {
      topics: {
        Detroit: { slug: 'Detroit', title: 'Detroit', kind: 'location', summary: 'City.' },
      },
      autoLinkRules: [
        { pattern: '(?:)', flags: 'g', slug: 'Detroit' },
        { pattern: '\\bDetroit\\b', flags: 'gi', slug: 'Detroit' },
      ],
    },
    narratives: {
      all: 'Detroit and Detroit again.',
    },
  });
  try {
    const linked = linkWikipediaTopicsInMarkdown('Detroit and Detroit again.');
    assert.equal((linked.match(/wikipedia\.org\/wiki\/Detroit/g) || []).length, 2);

    const audit = auditHistoryLinks(local, {
      config: { slug: 'sample', title: 'Sample', theme: 'forest', historyTracks: [] },
      documents: { plates: {}, headingRules: [] },
      insetMaps: { lineColors: {}, maps: {}, headingRules: [] },
      migration: { hubs: {}, placeRules: [], regions: [], eraBuckets: [], dashedFromHubs: [] },
      wikiLinks: {
        topics: { Detroit: { slug: 'Detroit', title: 'Detroit', kind: 'location', summary: 'City.' } },
        autoLinkRules: [{ pattern: '(?:)', flags: 'g', slug: 'Detroit' }],
      },
      narratives: { all: 'Detroit text.' },
    });
    assert.equal(audit.unlinkedWikiRuleMatches.length, 0);
  } finally {
    resetActiveFamilyContent();
  }
});
