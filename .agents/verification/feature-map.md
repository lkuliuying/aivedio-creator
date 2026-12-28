# Feature Map (VideoCut Studio · Electron + React 19 + Node TS Server + MCP)

> Single source of truth for AGY / Codex autonomous UI, MCP, and preview verification.

## Baseline Preconditions
- Pre-flight check: `pwsh -File .agents/verification/doctor.ps1`
- Full mechanical gate: `npm test` (runs `typecheck:server`, `typecheck:web`, `typecheck:desktop`, `test:server`, `test:web`, `test:desktop`)
- Desktop build check: `npm run desktop:build`
- Demo backend (isolated fixtures): `npm run server:demo`
- UI automation: `playwright-core` (installed in `devDependencies`) or AGY `browser` subagent against local Vite/server preview.

## Driving Conventions & Invariants
1. **Never overwrite user MCP registration or copy `auth.json`** during verification.
2. **Real Image Payload Check**: When verifying `studio_render_still` / annotation review, confirm actual `image/webp` or `image/png` payload renders (not text descriptions alone).
3. **Viewport Coverage**: Verify primary layout at both default desktop size and wide/maximized viewport; 0 console errors, 0 uncaught page errors, no dead-loop blocking on same-origin preview pages.
4. **Honest Playback Boundary**: Single-frame stills / built-in browser panel checks do NOT establish continuous 60fps audio/video sync acceptance—state that boundary explicitly.

## Core Features (User POV)
1. **Creation Entrypoints**: 歌曲 MV / 已有旁白 / 文章改编 / 一句灵感 four entry cards -> open project workspace.
2. **Screening Room & Live Preview**: Timeline scrub, still capture, play/pause preview, version comparison.
3. **Annotations & AI Collaboration**: List/create/resolve timestamped annotations; MCP `studio` tool contract (`server/mcp.ts`) read/write integrity.
4. **Desktop Shell**: Electron window chrome, sidebars, task status indicators, clean exit.
