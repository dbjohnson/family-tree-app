# Family Tree App

Shared web application, GEDCOM 5.5.1 engine, local dev/API server, and Cloudflare R2 + Workers publishing pipeline used by standalone family archive repositories (such as `johnson-family-tree` and `orlandi-family-tree`).

## Architecture

This repository contains only reusable code and base map geometry (US states and Europe GeoJSON). All family data, seed GEDCOM files, media, historical narratives, document plates, inset maps, migration hubs, documentaries, and Cloudflare credentials live in each family's separate archive repository.

Each family archive points at this repository by setting `FAMILY_DIR` to its own directory.

## Expected family archive layout

```text
<surname>-family-tree/
├── family.config.json            # Title, slug, R2 bucket/worker, historyTracks
├── package.json                  # Thin scripts delegating to ../family-tree-app
├── .env                          # Family-specific Cloudflare token & password (gitignored)
├── seeds/                        # Immutable original .ged seed files + provenance README.md
├── data/                         # Active unpacked JSON tree (meta, people, families, sources, media)
├── media/                        # Family photos, archival scans, videos
├── history/                      # Declarative JSON + Markdown content
│   ├── paternal/                 # Optional per-line track (narrative.md, documents.json, inset-maps.json, migration.json)
│   ├── maternal/                 # Optional per-line track
│   └── wiki-links.json           # Family-specific Wikipedia hover summaries & auto-link rules
├── video/                        # Optional documentary pipelines
└── exports/                      # Gitignored generated .ged exports
```

## Development commands

Run inside this repo:

```bash
pnpm install
pnpm typecheck
pnpm test
```

Run against a specific family archive (or use the wrapper scripts inside that archive repo):

```bash
FAMILY_DIR=../johnson-family-tree pnpm dev
FAMILY_DIR=../orlandi-family-tree pnpm dev
FAMILY_DIR=../ofarrell-family-tree pnpm dev
```

## History narrative authoring and auditing

See [AGENTS.md](./AGENTS.md) and `.agents/skills/history-links/SKILL.md` for required linking rules when writing or editing `history/*.md` narratives and `history/wiki-links.json`. Run the shared link auditor against any archive:

```bash
FAMILY_DIR=../ofarrell-family-tree pnpm audit-history -- --check-wiki
```

## Archiving external research links

Archive external research link pages (obituaries, Find a Grave memorials, FamilySearch records, public archives) into self-contained local snapshots under `media/web-archives/` indexed by `data/research-archives.json`:

```bash
FAMILY_DIR=../ofarrell-family-tree pnpm archive-research
# Or attach to a logged-in Chrome browser (chrome://inspect/#remote-debugging) for auth-gated sites:
FAMILY_DIR=../ofarrell-family-tree pnpm archive-research -- --cdp-url http://127.0.0.1:9222
```
