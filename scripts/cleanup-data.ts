import path from 'node:path';
import { cleanupTreeData } from '../src/lib/normalize.ts';
import { loadTreeFromDisk, saveTreeToDisk } from '../src/server/treeApi.ts';

const familyDir = path.resolve(process.env.FAMILY_DIR || process.cwd());
const dryRun = process.argv.includes('--dry-run');

const current = loadTreeFromDisk(familyDir);
const { data: cleaned, summary } = cleanupTreeData(current);

console.log(
  `Place cleanup: ${summary.placesBefore} unique places -> ${summary.placesAfter} unique places (${summary.placeFieldsChanged} fields updated)`,
);
console.log(`Date normalization: ${summary.dateFieldsChanged} date fields normalized`);

if (summary.dateChanges.size > 0) {
  console.log('\nDate changes:');
  for (const [from, to] of [...summary.dateChanges.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    console.log(`  "${from}" -> "${to}"`);
  }
}

if (summary.placeChanges.size > 0) {
  console.log('\nPlace normalizations (' + summary.placeChanges.size + ' unique values):');
  for (const [from, to] of [...summary.placeChanges.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    console.log(`  "${from}" -> "${to}"`);
  }
}

console.log(`\nValidation issues remaining: ${summary.issues.length}`);
for (const issue of summary.issues) {
  console.log(`  [${issue.severity.toUpperCase()}] ${issue.subject}: ${issue.message}`);
}

if (!dryRun) {
  saveTreeToDisk(familyDir, cleaned);
  console.log(`\nSaved normalized data to ${path.join(familyDir, 'data')}`);
} else {
  console.log('\n(Dry run: no files written)');
}
