---
name: dev-server
description: >-
  Start the local Vite dev server for a sibling Family Tree archive (such as
  johnson-family-tree or orlandi-family-tree) immediately without exploratory
  file reads or port checks. Use whenever the user asks to start, run, launch,
  or spin up the dev server for any family tree archive.
---

# Start a Family Tree dev server

Start the dev server in a single command without reading `README.md`, `vite.config.ts`, or `package.json`, and without checking open ports first.

## Sibling archive layout

Family archives live beside `family-tree-app` as `../<surname>-family-tree`:

- Johnson: `../johnson-family-tree`
- Orlandi: `../orlandi-family-tree`

## Command

Run from `family-tree-app` as a background daemon (`IsDaemon: true`, `WaitMsBeforeAsync: 3000`):

```bash
FAMILY_DIR=../<surname>-family-tree pnpm dev
```

Examples:

```bash
FAMILY_DIR=../johnson-family-tree pnpm dev
FAMILY_DIR=../orlandi-family-tree pnpm dev
```

## Rules

1. **Skip port checks.** Vite automatically advances to the next free port (5173, 5174, ...) when a port is already in use.
2. **Verify from startup output.** Wait up to 3 seconds for Vite to print `Local: http://localhost:<port>/`, then report that exact URL to the user.
3. **Only inspect existing processes when asked.** If the user asks to restart or stop a dev server started earlier in this session, check running background tasks rather than scanning unrelated system processes.
