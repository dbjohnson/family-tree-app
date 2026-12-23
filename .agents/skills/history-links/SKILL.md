---
name: history-links
description: >-
  Audit and add missing person:(id) and Wikipedia place/topic links across
  authored family history narratives (history/narrative.md,
  history/paternal/narrative.md, history/maternal/narrative.md) and
  history/wiki-links.json. Use whenever creating, expanding, or reviewing a
  family archive's history documents.
---

# Audit and enrich history narrative links

Authored narratives in `history/*.md` are rendered directly by `HistoryReaderView` without running `linkWikipediaTopicsInMarkdown` at runtime. Every person in the tree and every notable place, institution, event, or historical figure mentioned in prose, tables, bullets, or Open Research Questions must be linked explicitly in the Markdown and backed by `history/wiki-links.json`.

## Procedure

1. **Run the link audit first** from the family archive directory:
   ```bash
   FAMILY_DIR="$PWD" node --experimental-strip-types ../family-tree-app/scripts/audit-history-links.ts --check-wiki
   ```
   Review every reported error and warning:
   - broken `person:` or `media:` IDs,
   - unparsed link syntax or raw Wikipedia URLs,
   - Wikipedia slugs missing from `history/wiki-links.json`,
   - missing (404) or disambiguation Wikipedia pages,
   - unlinked full names of people in `data/people.json`,
   - unlinked place/topic mentions matching `wiki-links.json` `autoLinkRules`.

2. **Expand `history/wiki-links.json`.**
   - Add a `topics` entry (`slug`, `title`, `kind`, `subtitle`, `summary`) for every specific geographic place (town, city, township, parish, county, historic region/colony, river, lake, road), church, school, hospital, newspaper, military unit, war, and Wikipedia-notable historical person mentioned in the narratives.
   - **Do NOT add bare U.S. states or countries** (such as `Tennessee`, `Michigan`, `Virginia`, `Ireland`, `England`, `France`, `Italy`, `United_States`, `Canada`) to `topics` or `autoLinkRules`. Leave state and country names as plain text; `auditHistoryLinks` rejects state and country Wikipedia links as errors.
   - Add matching `autoLinkRules` (ordered longest/most-specific first) so dynamically generated ancestor histories for non-root people also auto-link those topics.
   - Keep summaries free of em dashes and en dashes.

3. **Link names and places across all tracks (`all`, `paternal`, `maternal`).**
   - Use `**[Name](person:<id>)**` on primary introduction and `[Name](person:<id>)` on subsequent prose, table, and research-question mentions.
   - Link unambiguous given-name, nickname, and married-name references (not just full names).
   - Use `[Place](https://en.wikipedia.org/wiki/<slug>)` for specific places (towns, counties, historic regions) and `**[Place](...)**` for primary anchors. Never link bare states or countries to Wikipedia.
   - Leave headings (`#`, `##`, `###`), bare states and countries, verbatim primary-source quotations, and root-person possessive phrases rewritten by `reframeHistoryAroundParents` unlinked.

4. **Re-run the audit and test suite.**
   ```bash
   FAMILY_DIR="$PWD" node --experimental-strip-types ../family-tree-app/scripts/audit-history-links.ts --check-wiki
   npm test
   npm run typecheck
   ```
   The audit must exit 0 with zero broken links, zero 404 or disambiguation Wikipedia slugs, and zero unlinked tree-person full names.
