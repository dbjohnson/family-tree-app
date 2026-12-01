---
name: publish-cloudflare
description: >-
  Build, publish, and two-way sync a Family Tree archive on Cloudflare R2 and
  Cloudflare Workers, supporting both password-protected editable mode (with
  edits, media uploads, and --pull sync back to local ./data and ./media) and
  static read-only R2 hosting. Use when the user asks to publish, deploy,
  update, sync back, pull remote edits, share, password-protect, or unpublish
  a family tree on Cloudflare.
---

# Publish and sync a Family Tree archive on Cloudflare

This skill builds the active family archive (`VITE_STATIC_EXPORT=1`) using the shared `family-tree-app` engine and syncs it with Cloudflare R2 using a single `CLOUDFLARE_API_TOKEN`.

Run commands from the target family archive directory (for example `johnson-family-tree` or `orlandi-family-tree`), or set `FAMILY_DIR=/path/to/<family-repo>`.

## Modes

1. **Editable password-protected mode (`--editable`)**: Deploys `cloudflare/worker.js` bound directly to the private R2 bucket (`r2.dev` stays disabled). Relatives with the password can edit people, relationships, notes, and thumbnail crops, and upload photos or videos (including chunked multipart uploads over 80 MB). Every remote save uses `ETag` / `If-Match` checks and writes a `_history/` backup snapshot in R2. Changes sync back into local `./data/*.json` and `./media/*` with `--pull`.
2. **Static read-only R2 mode (`--read-only`)**: Static R2 hosting with optional PBKDF2-SHA256 `100,000`-round secret folder protection.

## Prerequisites

Collect credentials securely before running a live publish or pull. If `CLOUDFLARE_API_TOKEN` is not in the environment or the archive's `.env`, request it using the secret prompt tool (`delivery: "file"`).

| Environment variable | Required | Purpose |
| :--- | :--- | :--- |
| `CLOUDFLARE_API_TOKEN` | Yes (live calls) | API token with `Account -> Workers R2 Storage: Edit` (and `Workers Scripts: Edit` for `--editable`) |
| `CLOUDFLARE_ACCOUNT_ID` | Only if token spans multiple accounts | Auto-detected when the token sees one account |
| `R2_BUCKET` | No | Defaults to `r2Bucket` in `family.config.json` |
| `R2_WORKER` | No | Defaults to `r2Worker` in `family.config.json` (or bucket name) |
| `R2_SLUG` | No | Optional folder prefix inside a shared bucket |
| `R2_PUBLIC_URL` | No | Custom domain URL (defaults to `workers.dev` in editable mode or `r2.dev` in read-only mode) |
| `PUBLISH_PASSWORD` | No | Shared family password (or pass `--password`) |

## Workflow

Run these from the family archive directory:

```bash
# 1. Verify tests and typecheck
pnpm test && pnpm typecheck

# 2. Dry build locally
pnpm publish:r2 -- --editable --build-only

# 3. Publish in editable password-protected mode
pnpm publish:r2 -- --editable --password "<shared-password>"

# 4. Inspect unsynced remote edits without changing local files
pnpm publish:r2 -- --status

# 5. Preview and pull remote edits + uploaded media back to ./data and ./media
pnpm publish:r2 -- --pull --dry-run
pnpm publish:r2 -- --pull
```

Useful flags:
- `--exclude-videos`: Skip `.mp4`/`.mov`/`.webm` files for a fast publish.
- `--prefer=remote` or `--prefer=local`: Resolve field-level conflicts during `--pull`.
- `--force`: Intentionally overwrite remote edits without pulling first.
- `--clear-password`: Remove password protection on next publish.
- `--unpublish`: Delete published objects from R2 (and Worker in editable mode) and clear `.cache/r2-publish.json` and `.cache/r2-base-tree.json`.
