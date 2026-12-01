import fs from 'node:fs';
import path from 'node:path';
import { packGedcom } from '../src/lib/gedcom.ts';
import { loadFamilyConfigFromDisk } from '../src/server/familyContentLoader.ts';
import { loadTreeFromDisk } from '../src/server/treeApi.ts';

const familyDir = path.resolve(process.env.FAMILY_DIR || process.cwd());
const config = loadFamilyConfigFromDisk(familyDir);
const exportsDir = path.join(familyDir, 'exports');

const outPath = process.argv[2]
  ? path.resolve(familyDir, process.argv[2])
  : path.join(exportsDir, `${config.slug}.export.ged`);

const seedsDir = path.join(familyDir, 'seeds') + path.sep;
if (path.resolve(outPath).startsWith(seedsDir)) {
  console.error('Refusing to write a generated export inside seeds/. Choose exports/ or another path.');
  process.exit(1);
}

const data = loadTreeFromDisk(familyDir);
const gedcom = packGedcom(data);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, gedcom, 'utf-8');
console.log(`Exported GEDCOM 5.5.1 with ./media links -> ${outPath} (${gedcom.split('\n').length} lines)`);
