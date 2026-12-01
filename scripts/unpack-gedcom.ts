import fs from 'node:fs';
import path from 'node:path';
import { unpackGedcom } from '../src/lib/gedcom.ts';
import { loadFamilyConfigFromDisk } from '../src/server/familyContentLoader.ts';

const familyDir = path.resolve(process.env.FAMILY_DIR || process.cwd());
const config = loadFamilyConfigFromDisk(familyDir);

function resolveSeedPath(): string {
  if (process.argv[2]) {
    return path.resolve(familyDir, process.argv[2]);
  }
  if (config.defaultSeedFile) {
    const candidate = path.resolve(familyDir, config.defaultSeedFile);
    if (fs.existsSync(candidate)) return candidate;
  }
  const seedsDir = path.join(familyDir, 'seeds');
  if (fs.existsSync(seedsDir)) {
    const gedFiles = fs
      .readdirSync(seedsDir, { withFileTypes: true })
      .filter((e) => e.isFile() && /\.ged$/i.test(e.name))
      .map((e) => e.name)
      .sort();
    if (gedFiles.length === 1) {
      return path.join(seedsDir, gedFiles[0]);
    }
    if (gedFiles.length > 1) {
      console.error(
        `Multiple .ged files found in ${seedsDir}: ${gedFiles.join(', ')}. Pass the desired path explicitly, e.g. pnpm unpack seeds/${gedFiles[0]}`,
      );
      process.exit(1);
    }
  }
  console.error(
    `No GEDCOM seed file found. Place a .ged file in ${path.join(familyDir, 'seeds')} or pass its path: pnpm unpack seeds/<file>.ged`,
  );
  process.exit(1);
}

const gedPath = resolveSeedPath();
const mediaDir = path.join(familyDir, 'media');
const dataDir = path.join(familyDir, 'data');

if (!fs.existsSync(gedPath)) {
  console.error(`GEDCOM file not found: ${gedPath}`);
  process.exit(1);
}

const mediaFiles = new Map<string, number>();
if (fs.existsSync(mediaDir)) {
  for (const entry of fs.readdirSync(mediaDir, { withFileTypes: true })) {
    if (entry.isFile()) {
      const stat = fs.statSync(path.join(mediaDir, entry.name));
      mediaFiles.set(entry.name, stat.size);
    }
  }
}

const gedText = fs.readFileSync(gedPath, 'utf-8');
const tree = unpackGedcom(gedText, {
  sourceFileName: path.basename(gedPath),
  mediaFiles,
});

if (config.title) {
  tree.meta.title = config.title;
}
if (config.defaultRootPersonId && tree.people[config.defaultRootPersonId]) {
  tree.meta.rootPersonId = config.defaultRootPersonId;
}

fs.mkdirSync(dataDir, { recursive: true });

function writeJson(filename: string, value: unknown): void {
  fs.writeFileSync(path.join(dataDir, filename), JSON.stringify(value, null, 2) + '\n', 'utf-8');
}

writeJson('meta.json', tree.meta);
writeJson('people.json', tree.people);
writeJson('families.json', tree.families);
writeJson('sources.json', tree.sources);
writeJson('repositories.json', tree.repositories);
writeJson('media.json', tree.media);

console.log(`Unpacked ${path.relative(familyDir, gedPath)} -> ${path.join(familyDir, 'data')}`);
console.log(`  Title:        ${tree.meta.title}`);
console.log(`  People:       ${tree.meta.stats.peopleCount}`);
console.log(`  Families:     ${tree.meta.stats.familiesCount}`);
console.log(`  Sources:      ${tree.meta.stats.sourcesCount}`);
console.log(`  Repositories: ${tree.meta.stats.repositoriesCount}`);
console.log(`  Media items:  ${tree.meta.stats.mediaCount} (all redirected to ./media)`);
console.log(`  Unresolved:   ${tree.meta.stats.unresolvedMediaRefs}`);

const redirectedSamples = Object.values(tree.media)
  .filter((m) => m.originalPaths && m.originalPaths.length > 0)
  .slice(0, 5);
if (redirectedSamples.length > 0) {
  console.log('  Sample media redirects:');
  for (const m of redirectedSamples) {
    console.log(`    ${m.originalPaths?.[0]} -> ${m.file}`);
  }
}
