# Changelog

All notable changes to **Meonode** will be documented in this file.

## [v0.1.0] - 2026-12-29

Initial open-source release of **Meonode** (`https://github.com/heyMeons/Meonode`) — a local-first Agent-CMS control plane built with Bun, SQLite WAL, React 19, and TypeScript.

### Highlights

- **Local-First Loopback Control Plane**: Binds strictly to `127.0.0.1:4390` with CSRF Host/Origin/Referer guards, `assertInside` + `realpathSync` path boundary enforcement, and SSOT (`data/content/`) + SQLite WAL (`data/studio.db`) separation.
- **6-Station Single-Line Workflow**: Unified `100dvh` workbench spanning Intake, Content Library, Lab Page Manager, Controlled Deploy, Live Site Verification, and Skill Evolution.
- **Isolated Agent Orchestration (`agy` CLI)**: Per-job read-only input sandboxes (`≤ 250 MB`), `stream-json` SSE streaming with `Last-Event-ID` replay, in-place conversation-resumed revisions, and startup orphan recovery.
- **4-Layer Deterministic QA Gate**: Validates unified 4-track MDX frontmatter (`schema/content.schema.json`), asset integrity, static secret checks for Vibe sandboxes, and optional `preflight-qa.py` checks.
- **Anti-Bloat Skill Evolution**: Clusters proposals into `must / optional / skip` decision cards, enforces per-skill serialized backup-before-merge with `diff -ruN` audit trails, and supports cascading rollback.
- **Two-Stage Controlled Publisher & `llms*.txt`**: Process-level Git mutex lock, Stage 1 isolated `content/sync-*` branch build & static quota validation, Stage 2 `SlideToConfirm` (88% threshold) merge/push gate, and deterministic `llms.txt` / `llms-full.txt` export with configurable PII guards.
- **Live Verification & Same-Origin Local Preview**: Multi-dimensional local/remote probe with 30s caching and read-only local `site/dist` mounting.
- **Antigravity MCP Plugin & Standalone Showcase**: On-demand MCP App host shell (`antigravity-plugin/`) with idle hibernation and zero-build interactive product showcase (`site/`, preset domain `node.meon.uno` pending DNS/ICP activation).
- **Full Environment Parameterization**: All local paths, site URLs, model defaults, PII patterns, and optional release passphrases are configurable via environment variables (see `.env.example`).
