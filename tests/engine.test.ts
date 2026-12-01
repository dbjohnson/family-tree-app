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
  resolvePersonAncestorHistory,
} from '../src/lib/ancestorHistory.ts';
import {
  resetActiveFamilyContent,
  setActiveFamilyContent,
} from '../src/lib/familyContent.ts';
import { packGedcom, unpackGedcom } from '../src/lib/gedcom.ts';
import {
  getHistoryDocumentPlates,
  matchHistoryDocumentPlateIds,
} from '../src/lib/historyDocuments.ts';
import {
  getHistoryInsetMaps,
  matchHistoryInsetMapId,
} from '../src/lib/historyInsetMaps.ts';
import { EUROPE_COUNTRIES_GEO } from '../src/lib/europeGeo.ts';
import {
  buildMigrationData,
  getMigrationDefaultHubId,
  getMigrationEraPresets,
  resolveRawPlace,
  US_STATES_GEO,
} from '../src/lib/migration.ts';
import { cleanupTreeData, normalizePlace } from '../src/lib/normalize.ts';
import { parseNoteBlocks } from '../src/lib/noteFormat.ts';
import { resolvePersonFromParam } from '../src/lib/personLinks.ts';
import {
  buildGrandparentalLineIndex,
  describeRelationship,
} from '../src/lib/relationships.ts';
import { deriveFolderSecret } from '../src/lib/staticSite.ts';
import { computeTreeLayout } from '../src/lib/treeLayout.ts';
import {
  addChildToFamily,
  addParentToPerson,
  createPerson,
  updatePerson,
} from '../src/lib/treeOps.ts';
import { mergeTrees } from '../src/lib/treeSync.ts';
import {
  getLocalWikiFallback,
  linkWikipediaTopicsInMarkdown,
  parseWikipediaSlug,
} from '../src/lib/wikiLinks.ts';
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

    delete process.env.FAMILY_THEME;
    fs.writeFileSync(path.join(tmpDir, '.env'), 'FAMILY_THEME=indigo\n');
    assert.equal(loadFamilyContentFromDisk(tmpDir).config.theme, 'indigo');
  } finally {
    if (prevTheme === undefined) delete process.env.FAMILY_THEME;
    else process.env.FAMILY_THEME = prevTheme;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
