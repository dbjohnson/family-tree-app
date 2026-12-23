# Family Tree App agent guide

Shared instructions for coding agents working in `family-tree-app` or any sibling family archive repository (`../<surname>-family-tree`).

## Repository roles

- `family-tree-app` contains only reusable web app code, GEDCOM 5.5.1 engine, local API server, print/PDF exporters, and Cloudflare publishing scripts. Never hardcode family-specific names, places, or records here.
- Each sibling archive (`../johnson-family-tree`, `../orlandi-family-tree`, `../ofarrell-family-tree`, etc.) holds `family.config.json`, `data/`, `media/`, `seeds/`, `history/`, `print/`, `video/`, and `tests/`.

## History narrative linking rules (mandatory)

Whenever you author, rewrite, or expand any history file (`history/narrative.md`, `history/paternal/narrative.md`, `history/maternal/narrative.md`) or `history/wiki-links.json`, enforce every rule below. Authored narratives are rendered directly and do **not** run `linkWikipediaTopicsInMarkdown` at runtime, so links must be written explicitly in the Markdown.

1. **Link every tree person on every mention.**
   - Every reference to a person who exists in `data/people.json` must use `[Label](person:<id>)` (bold `**[Label](person:<id>)**` on primary introduction, plain `[Label](person:<id>)` on subsequent prose mentions, tables, bullet lists, and Open Research Questions).
   - Do not stop after the first mention in a section. Link subsequent mentions by full name, given name, nickname, or married name whenever unambiguous in context (for example, `[Rose McGurn](person:I96)` or `[Fred](person:I25)`).
   - Keep `all`, `paternal`, and `maternal` narratives synchronized so links appear identically across all tracks.

2. **Link specific places, institutions, events, and notable historical people to Wikipedia (never bare states or countries).**
   - Link specific geographic places (towns, cities, townships, parishes, counties, historical colonies/regions, rivers, lakes, roads), historic churches/universities/hospitals/museums/newspapers, wars/military units, and Wikipedia-notable non-tree historical figures using `[Label](https://en.wikipedia.org/wiki/<slug>)`.
   - **Never link bare U.S. states or countries to Wikipedia** (for example, keep `Tennessee`, `Michigan`, `Virginia`, `England`, `Ireland`, `France`, `Italy`, `United States`, `Canada` as plain text, not Wikipedia links). Keep specific sub-locations like `[Alpena](https://en.wikipedia.org/wiki/Alpena,_Michigan)` or `[Guilford County](https://en.wikipedia.org/wiki/Guilford_County,_North_Carolina)` linked, and do not add bare state or country slugs to `history/wiki-links.json`. `auditHistoryLinks` rejects state and country Wikipedia slugs as hard errors.
   - Use plain `[Place](...)` for routine and table mentions and `**[Place](...)**` only for primary anchors, so prose remains scannable.
   - Add a matching fallback entry in `history/wiki-links.json` under `topics` for every Wikipedia slug used in any narrative, and add corresponding entries to `autoLinkRules` so dynamically generated ancestor histories for non-root people get the same links.

3. **Verify every Wikipedia slug against the live MediaWiki API.**
   - Never guess Wikipedia slugs from memory. Batch-verify every slug with `scripts/audit-history-links.ts --check-wiki` (or MediaWiki `action=query&redirects=1&prop=pageprops&ppprop=disambiguation&titles=...`).
   - Reject any slug that returns `missing` (404) or `disambiguation` (for example, link `Worcester,_England` rather than the `Worcester` disambiguation page, and `Chemin_Craig` rather than a guessed `Craig's_Road`). If a small hamlet has no English Wikipedia article, leave the hamlet unlinked and link the surrounding region, county, or nearby city instead.

4. **Safe exclusions.**
   - **Bare states and countries:** Never link bare U.S. states or countries to Wikipedia in narratives, `data/people.json`, or `history/wiki-links.json` (enforced by `auditHistoryLinks`).
   - **Headings (`#`, `##`, `###`):** Leave plain so `matchHistoryDocumentPlateIds` and `matchHistoryInsetMapId` match section titles cleanly.
   - **Verbatim archival quotations:** Do not inject markdown links inside direct blockquotes (such as tombstone transcriptions) or quoted primary-source text.
   - **Root-person possessive phrases:** Leave phrases rewritten by `reframeHistoryAroundParents` (such as `<CallName>'s four grandparental lines`, `<CallName>'s paternal ancestry`, `<CallName>'s maternal ancestry`) unlinked.
   - **Proper business, newspaper, church, or cemetery names** containing a place word (such as `New Hillman House` or *Alpena Weekly Argus*) do not need a place link inside the proper title unless the organization itself has its own Wikipedia article.

5. **Run the automated audit before finishing.**
   - Run the shared link audit script against the active family archive:
     ```bash
     FAMILY_DIR="$PWD" node --experimental-strip-types ../family-tree-app/scripts/audit-history-links.ts --check-wiki
     ```
   - Wire `auditHistoryLinks(data, content)` from `../family-tree-app/src/lib/historyLinkAudit.ts` into the archive's `tests/*.test.ts` so `npm test` fails if broken links, uncataloged Wikipedia slugs, or unlinked full names of tree people slip back in.

## Other archive invariants

- **No em dashes or en dashes** in `people.json` summaries, history narratives, or `wiki-links.json` summaries. Use commas, periods, or `to` for date ranges.
- **No visible raw record IDs** (`I123`, `F45`, `M12`) outside `(person:...)` and `(media:...)` link targets (`findVisibleRawRecordIds` must return `[]`).
- **All places resolve on the migration map** (`resolveRawPlace` succeeds for every birth, death, and burial place).
- **Validate with both suites** after edits: run `npm test` and `npm run typecheck` in the archive repo, and `pnpm test` and `pnpm typecheck` in `family-tree-app` when changing shared engine code.
