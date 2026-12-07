import path from 'node:path';
import { auditHistoryLinks } from '../src/lib/historyLinkAudit.ts';
import { loadFamilyContentFromDisk } from '../src/server/familyContentLoader.ts';
import { loadTreeFromDisk } from '../src/server/treeApi.ts';

function resolveFamilyDir(): string {
  const fromEnv = process.env.FAMILY_DIR?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  return process.cwd();
}

async function verifyWikipediaSlugs(slugs: string[]): Promise<string[]> {
  const issues: string[] = [];
  const unique = [...new Set(slugs.map((s) => decodeURIComponent(s)))];
  for (let i = 0; i < unique.length; i += 45) {
    const chunk = unique.slice(i, i + 45);
    const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageprops&ppprop=disambiguation&titles=${encodeURIComponent(chunk.join('|'))}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'FamilyTreeAppAudit/1.0 (history-link-verifier)' },
    });
    if (!res.ok) {
      throw new Error(`MediaWiki API returned HTTP ${res.status}`);
    }
    const payload = (await res.json()) as {
      query?: {
        redirects?: Array<{ from: string; to: string }>;
        normalized?: Array<{ from: string; to: string }>;
        pages?: Record<
          string,
          { title: string; missing?: unknown; pageprops?: Record<string, unknown> }
        >;
      };
    };
    const redirMap = new Map<string, string>();
    for (const r of payload.query?.redirects || []) redirMap.set(r.from, r.to);
    const normMap = new Map<string, string>();
    for (const n of payload.query?.normalized || []) normMap.set(n.from, n.to);
    const pagesByTitle = new Map<
      string,
      { title: string; missing?: unknown; pageprops?: Record<string, unknown> }
    >();
    for (const p of Object.values(payload.query?.pages || {})) pagesByTitle.set(p.title, p);

    for (const slug of chunk) {
      let title = normMap.get(slug) || slug.replace(/_/g, ' ');
      while (redirMap.has(title)) title = redirMap.get(title)!;
      const page = pagesByTitle.get(title);
      if (!page || page.missing !== undefined) {
        issues.push(`MISSING Wikipedia article: ${slug}`);
      } else if (page.pageprops && 'disambiguation' in page.pageprops) {
        issues.push(`DISAMBIGUATION Wikipedia page: ${slug} -> ${title}`);
      }
    }
  }
  return issues;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const checkWiki = args.has('--check-wiki');
  const strict = args.has('--strict');

  const familyDir = resolveFamilyDir();
  const content = loadFamilyContentFromDisk(familyDir);
  const data = loadTreeFromDisk(familyDir);
  const report = auditHistoryLinks(data, content);

  console.log(`History link audit for ${content.config.title} (${familyDir})`);
  for (const s of report.stats) {
    console.log(
      `  [${s.trackId}] person: ${s.personLinks}, wiki: ${s.wikiLinks}, media: ${s.mediaLinks}`,
    );
  }
  console.log(
    `  wiki-links.json topics: ${Object.keys(content.wikiLinks.topics).length}, autoLinkRules: ${content.wikiLinks.autoLinkRules.length}`,
  );

  let exitCode = 0;

  if (report.errors.length > 0) {
    exitCode = 1;
    console.error(`\nHard errors (${report.errors.length}):`);
    for (const err of report.errors) {
      console.error(`  - [${err.trackId}:${err.line}] (${err.kind}) ${err.message}`);
    }
  }

  if (checkWiki) {
    const allSlugs = [
      ...Object.keys(content.wikiLinks.topics),
      ...report.usedWikiSlugs,
    ];
    const uniqueCount = new Set(allSlugs.map((s) => decodeURIComponent(s))).size;
    const wikiIssues = await verifyWikipediaSlugs(allSlugs);
    if (wikiIssues.length > 0) {
      exitCode = 1;
      console.error(`\nWikipedia API verification issues (${wikiIssues.length}):`);
      for (const issue of wikiIssues) {
        console.error(`  - ${issue}`);
      }
    } else {
      console.log(`  Wikipedia API check: ${uniqueCount} slugs verified (0 missing, 0 disambiguation).`);
    }
  }

  if (report.unlinkedPersonNames.length > 0) {
    if (strict) exitCode = 1;
    console.warn(`\nUnlinked full names of tree people (${report.unlinkedPersonNames.length}):`);
    for (const item of report.unlinkedPersonNames.slice(0, 40)) {
      console.warn(`  - [${item.trackId}:${item.line}] "${item.label}" -> ${item.target}`);
    }
    if (report.unlinkedPersonNames.length > 40) {
      console.warn(`  ... and ${report.unlinkedPersonNames.length - 40} more`);
    }
  }

  if (report.unlinkedWikiRuleMatches.length > 0) {
    if (strict) exitCode = 1;
    console.warn(`\nUnlinked wiki autoLinkRule matches (${report.unlinkedWikiRuleMatches.length}):`);
    for (const item of report.unlinkedWikiRuleMatches.slice(0, 40)) {
      console.warn(`  - [${item.trackId}:${item.line}] "${item.label}" -> ${item.target}`);
    }
    if (report.unlinkedWikiRuleMatches.length > 40) {
      console.warn(`  ... and ${report.unlinkedWikiRuleMatches.length - 40} more`);
    }
  }

  if (exitCode === 0 && report.unlinkedPersonNames.length === 0 && report.unlinkedWikiRuleMatches.length === 0) {
    console.log('\nPASS: zero hard errors and zero unlinked findings.');
  }

  process.exit(exitCode);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
