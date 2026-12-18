# KeyForge Studio

Custom mechanical keyboard & cyberdeck designer — from KLE layout and hardware features to DXF/SVG/STL switch plates, KiCad PCB generation, 3D CAD cases, and real-time BOM & pricing.

Licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](./LICENSE).

## Tech Stack

- **Desktop Runtime**: [Tauri v2](https://v2.tauri.app/) (Rust backend + native file dialogs, HTTP, and local EDA tool detection for `kicad-cli`, `freerouting`, `fastroute`)
- **Web Frontend**: [StencilJS](https://stenciljs.com/) + [dot-stash](https://github.com/jezoock/dot-stash) v0.4.0 (`ds-*` web components & SCSS theming)
- **Platform Bridge**: `@keyforge/platform` unified runtime abstraction for Web and Tauri desktop
- **Tooling**: pnpm workspaces, TypeScript (strict), Biome, Vitest, Cargo

## Monorepo Layout

```text
keyforge-studio/
├── apps/
│   ├── web/              # @keyforge/web — StencilJS + dot-stash studio frontend
│   └── desktop/          # @keyforge/desktop — Tauri v2 desktop wrapper & Rust commands
├── packages/
│   └── platform/         # @keyforge/platform — Web & Tauri runtime bridge
├── .github/workflows/    # CI & GitHub Pages deployment workflows
├── biome.json            # Linter & formatter configuration
├── tsconfig.base.json    # Shared strict TypeScript config
└── vitest.config.ts      # Workspace unit test runner
```

## Development

Prerequisites: Node.js `>=22`, `pnpm@12.21.0`, and Rust toolchain (`cargo` / `rustc`) + Tauri system dependencies for desktop builds.

```bash
# Install workspace dependencies
pnpm install

# Start web studio dev server (http://localhost:3333)
pnpm dev

# Start Tauri desktop app in dev mode
pnpm dev:desktop
```

## Verification & Builds

```bash
# Lint & formatting check
pnpm lint

# Auto-format code
pnpm format

# Strict TypeScript typechecking across all packages
pnpm typecheck

# Run unit tests (TypeScript)
pnpm test

# Run Rust unit tests
pnpm test:rust

# Build @keyforge/platform and @keyforge/web (outputs to apps/web/www)
pnpm build:web

# Build Tauri desktop bundle
pnpm build:desktop
```
