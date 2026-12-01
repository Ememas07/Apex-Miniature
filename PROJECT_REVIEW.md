# Apex Miniature — Project Review & Improvement List

> [!TIP]
> **Status (2026-12-01):** All actionable engineering, security, build, architecture, accessibility, testing, and gameplay items below have been implemented and verified (`npx tsc --noEmit`, `npm run test:all`, `npm run build`).

_Reviewed: 2026-12-01 · Scope: repo hygiene, build/deploy, server security, architecture, performance, testing, docs._

**Health check at time of review:** `npx tsc --noEmit` ✅ (also clean with `--strict`) · `npm test` ✅ 81/81 passing in ~1.8 s.

> [!NOTE]
> `GAME_IMPROVEMENTS.md` already tracks gameplay features and nearly everything there is ✅. This review covers the **engineering side**: things that make the project safer, lighter, faster, and easier to maintain. Gameplay ideas are at the end.

Priority legend: 🔴 High (security/bug/big cost) · 🟠 Medium · 🟢 Low / polish

---

## 1. Multiplayer Server Security (`server.ts`)

The server trusts the client almost completely. Fine for friends; risky on a public URL.

| # | Pri | Issue | Suggested fix |
|---|---|---|---|
| 1.1 | 🔴 | **Unlimited community-track upvotes** — when `voterId` is missing, every POST adds +1 ([server.ts#L682-L686](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/server.ts#L682-L686)). Even with a `voterId`, the client can just send a new random ID each time. | Require `voterId`; also dedupe by IP hash; rate-limit the endpoint. |
| 1.2 | 🔴 | **Self-reported Elo & Safety Rating** — `room:peer_update` accepts any `eloRating`/`safetyRating` from the client ([server.ts#L988-L992](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/server.ts#L988-L992)). Badges mean nothing. | Compute/store ratings server-side, keyed by session token; ignore client values. |
| 1.3 | 🔴 | **Unvalidated `livery` object** — stored and rebroadcast to everyone as-is ([server.ts#L984](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/server.ts#L984)). A single peer can push a ~512 KB blob to every client on every update. | Validate against a schema (colors, finish enums, capped decal count) or accept only an `APXLIV:` code with a size limit. |
| 1.4 | 🟠 | **Leaderboard is client-authoritative** — lap time + optional `customTrack`/`trackLength` come from the client, protected only by a minimum-speed sanity check ([server.ts#L496-L524](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/server.ts#L496-L524)). | Short-term: per-IP rate limit, reject entries whose `trackLength` disagrees with the built-in track. Long-term: submit a compressed input/ghost trace and re-verify server-side with the headless sim. |
| 1.5 | 🟠 | **No rate limiting** on HTTP or WebSocket messages (chat, `room:create`, `peer_update`, votes). Rooms have no global cap. | Add a token bucket per connection (e.g. 20 msg/s, chat 1 msg/s) and a `MAX_ROOMS` / per-IP room cap. |
| 1.6 | 🟠 | **`express.json({ limit: '50mb' })`** on every route ([server.ts#L466](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/server.ts#L466)). Track uploads are capped at 250 waypoints, so 50 MB is way too generous. | Lower the limit to ~256 KB, with a slightly larger one only on `POST /api/tracks`. |
| 1.7 | 🟠 | **`trust proxy: true`** ([server.ts#L459](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/server.ts#L459)) lets anyone spoof `X-Forwarded-For`. This matters as soon as you limit by IP. | Set it to the real hop count (e.g. `1` behind one reverse proxy). |
| 1.8 | 🟢 | **CORS `*`** on all API routes ([server.ts#L460-L465](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/server.ts#L460-L465)). | Restrict to `https://marc-mas.ddns.net` (+ localhost in dev). |
| 1.9 | 🟢 | **Full room state is rebroadcast on every small change** (`serializeRoom` includes config, custom track, 40 chat messages, top-20 leaderboard). | Send deltas (`room:peer_changed`, `room:config_changed`), or at least leave chat/leaderboard out of `room:state`. |
| 1.10 | 🟢 | **Synchronous `fs.writeFileSync`** on every leaderboard submit/upvote ([server.ts#L166](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/server.ts#L166)) blocks the event loop and WS telemetry relay. | Debounce writes (e.g. every 5 s) using `fs.promises` + write-to-temp-then-rename. |
| 1.11 | 🟢 | **Production data lives in `audit/`** (`mp_leaderboard.json`, `community_tracks.json` — [server.ts#L86-L87](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/server.ts#L86-L87)), next to dev benchmark junk. | Move it to a `DATA_DIR` env var (default `./data`, gitignored). |

---

## 2. Repository Size & Hygiene

The git pack is **~925 MB** and the local `dist/` is **~838 MB**. Most of that weight is avoidable.

| # | Pri | Issue | Suggested fix |
|---|---|---|---|
| 2.1 | 🔴 | **636 MB of `.obj` source meshes are committed** next to 193 MB of `.glb` files. The loader prefers GLB and only falls back to OBJ ([objCarLoader.ts#L355-L359](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/src/three/objCarLoader.ts#L355-L359)). | Move OBJ/MTL into `models/raw-cars/` (already gitignored) or Git LFS; ship GLB only. Consider `git filter-repo` to shrink history. |
| 2.2 | 🔴 | **Build copies OBJ + MTL + GLB into `dist/`** ([vite.config.ts#L115-L130](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/vite.config.ts#L115-L130)), so every deploy uploads ~830 MB. | Copy only the `glb` (and drop `obj` from the manifest when a GLB exists). |
| 2.3 | 🟠 | **GLBs are still heavy** (1–14 MB each; `koenigsegg-jesko.glb` 14 MB, `porsche-911-gt3-rs.glb` 10 MB) for a "low-poly miniature" style. | Run `gltf-transform optimize` (meshopt/Draco + texture resize/WebP/KTX2) in `objToLowPoly.mjs`. 70–90% smaller is realistic. Register `MeshoptDecoder` in the GLTF loader. |
| 2.4 | 🟠 | **~15 MB of telemetry `.jsonl` at repo root**, explicitly un-ignored by `!telemetry*.jsonl` ([.gitignore#L43](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/.gitignore#L43)). | Move them to `audit/datasets/` (ignored) or LFS. |
| 2.5 | 🟠 | **Unused assets shipped to production:** `public/assets/aistudio/` (4 × ~850 KB JSON + images) isn't referenced from `src/`, but everything under `public/` ends up in `dist/`. | Delete it or move it to `audit/`. |
| 2.6 | 🟠 | **Generated output is committed:** `dev-dist/` (PWA dev service worker), `models/lowpoly-cars/manifest.json` (rebuilt by the Vite plugin), `audit/.osm-cache/*.json` (5 MB). | Add them to `.gitignore`. |
| 2.7 | 🟢 | **Duplicate artifacts:** `audit/class_hypercar_gtp.best.bin` duplicates `public/models/policies/class_hypercar_gtp.bin` (both modified in the working tree right now). `porsche-963_versionb/` is a near-copy of `porsche-963/`. | Keep one copy of each. `.best` checkpoints conflict with the "pruned snapshots" rule. |
| 2.8 | 🟢 | **Two lockfiles** (`bun.lock` + `package-lock.json`) can drift apart. | Pick one package manager and delete the other lockfile. |

---

## 3. Build, Tooling & Config

| # | Pri | Issue | Suggested fix |
|---|---|---|---|
| 3.1 | 🔴 | **PWA manifest scope is wrong for the deployment path.** The game runs at `/Apex-Miniature/`, but the manifest uses `id`, `start_url` and `scope` = `/` ([vite.config.ts#L242-L251](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/vite.config.ts#L242-L251)). An installed app may open the hub root instead of the game, and it can clash with any PWA on the hub. | Use `'./'` (relative, matches `base: './'`) or `/Apex-Miniature/` explicitly. |
| 3.2 | 🟠 | **`npm test` only runs `rules.test.ts`** ([package.json#L13](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/package.json#L13)). `soak.test.ts` and `tests/e2e-server-smoke.test.ts` never run. | Add `test:soak` / `test:e2e` scripts, or glob: `tsx --test "src/**/*.test.ts" "tests/**/*.test.ts"`. |
| 3.3 | 🟠 | **No CI** (no `.github/workflows`). | Add a small GitHub Action: `npm ci → tsc --noEmit → npm test → vite build`, plus a bundle-size check. |
| 3.4 | 🟠 | **No linter/formatter.** `lint` is only `tsc`. With 100 KB+ React files, `eslint-plugin-react-hooks` would catch stale-closure and missing-dependency bugs. | Add ESLint (typescript-eslint + react-hooks) + Prettier. |
| 3.5 | 🟢 | **`package.json` metadata is still the template:** `"name": "react-example"`, `"version": "0.0.0"`. | Rename to `apex-miniature` and use a real version (the changelog modal could show it). |
| 3.6 | 🟢 | **Build tools live in `dependencies`** (`vite`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `@types/*`). | Move them to `devDependencies`; the runtime server only needs `express`, `ws`, `dotenv`. |
| 3.7 | 🟢 | **`@google/genai` is installed but never imported.** `.env.example` / `metadata.json` still mention `GEMINI_API_KEY`. | Remove the dependency and the env var, unless an AI feature is planned. |
| 3.8 | 🟢 | **`clean` uses `rm -rf`** ([package.json#L11](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/package.json#L11)), which doesn't work in Windows PowerShell/cmd (your main OS). | Use `rimraf dist server.js` or `node -e "fs.rmSync(...)"`. |
| 3.9 | 🟢 | **PWA dev service worker is on** (`devOptions.enabled: true`), so stale caches can confuse local testing. | Enable it only when you need it (`PWA_DEV=1`). |
| 3.10 | 🟢 | **Runtime model cache `maxEntries: 80`** is below the number of files you'd cache across ~60 cars (+ policies). | Raise it to ~200 once OBJ files are gone, or use separate caches for cars and policies. |

---

## 4. Frontend Architecture & Code Quality

| # | Pri | Issue | Suggested fix |
|---|---|---|---|
| 4.1 | 🔴 | **No React error boundary.** A WebGL context loss, a three.js exception, or a lazy chunk that fails to load (common right after a PWA auto-update deploy) leaves a blank screen. | Wrap the app root and each `lazy()` modal in an `ErrorBoundary` with "Reload" / "Back to menu" buttons. Detect `ChunkLoadError` and force-reload once. |
| 4.2 | 🟠 | **HUD state lives at the App root.** `setHud` runs every ~80 ms ([RaceSimulationEngine.ts#L1560](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/src/three/RaceSimulationEngine.ts#L1560) → [App.tsx#L1131](file:///c:/Users/Marc%20Mas/Documents/AI%20Studio%20Shenanigans/Apex-Miniature/src/App.tsx#L1131)), which re-renders `App` (43 `useState`s) and every child that isn't memoized, ~12×/s during races. | Move the HUD snapshot into a small external store (`useSyncExternalStore` or zustand) that only `RaceHUD` subscribes to. Memo the HUD sub-panels. |
| 4.3 | 🟠 | **Very large files** slow down editing, review, and AI-assisted work: `RaceHUD.tsx` 129 KB, `TrackStudioModal.tsx` 115 KB, `RaceSceneRenderer.ts` 105 KB, `RaceMenuModal.tsx` 100 KB, `physics.ts` 92 KB, `MultiplayerModal.tsx` 90 KB, `rules.test.ts` 197 KB. | Split by feature: e.g. `RaceHUD/` → `Tower.tsx`, `MFD.tsx`, `Radar.tsx`, `NeuralOverlay.tsx`; split tests per domain (`physics.test.ts`, `multiplayer.test.ts`, …). |
| 4.4 | 🟠 | **Client and server share no protocol types.** `server.ts` re-declares room/peer shapes and parses `msg` as `Record<string, unknown>`. | Create `src/shared/protocol.ts` with typed message unions (optionally validated with zod/valibot) used by both `multiplayer.ts` and `server.ts`. |
| 4.5 | 🟢 | **localStorage is accessed from 16 modules** (~66 call sites) with ad-hoc keys and `_v1`/`_v2` suffixes. | Add one `storage.ts` with typed get/set, try/catch for quota/private mode, schema versions + migrations, and an "Export/Import save data" button. |
| 4.6 | 🟢 | **`ai.ts` is a pure re-export barrel** of `physics.ts` + `aiNeuralPolicy.ts`. Barrels can hurt tree-shaking and blur ownership. | Either import directly or move the AI control code out of `physics.ts` into `ai.ts`. |
| 4.7 | 🟢 | **Two audio layers** (`game/audio.ts` 49 KB + `three/audioEngine.ts` 71 KB) with shared helpers going both ways. | Document the boundary (synthesis DSP vs. scene/mixer) or merge them into `src/audio/`. |
| 4.8 | 🟢 | **18 `any` usages** remain in `src/`. | Replace them with proper types/`unknown`. Low effort, since strict mode is already clean. |

---

## 5. Performance

| # | Pri | Suggestion |
|---|---|---|
| 5.1 | 🟠 | Compress car GLBs (see 2.3) and **lazy-load car models per race** (only the grid's cars + the player's) instead of relying on the manifest pool. |
| 5.2 | 🟠 | Add a **bundle analyzer** (`rollup-plugin-visualizer`) and set `build.rollupOptions.output.manualChunks` for `three`, `react`, and the big studios. Check that `tracks.ts`/`cars.ts` aren't all in the entry chunk. |
| 5.3 | 🟢 | **Self-host the Google Fonts** (3 families) so offline PWA works on first load and you skip a third-party round-trip. |
| 5.4 | 🟢 | Use the existing `simWorker` more: confirm that physics for *all* AI cars runs in the worker and the main thread only interpolates. Then add a perf HUD overlay (main vs. worker ms) to keep it that way. |
| 5.5 | 🟢 | Add a **renderer resource-leak test**: start/quit 10 races in the soak test and assert that `renderer.info.memory.geometries/textures` returns to baseline. |

---

## 6. Testing

| # | Pri | Suggestion |
|---|---|---|
| 6.1 | 🟠 | Wire soak + e2e server tests into scripts/CI (see 3.2). |
| 6.2 | 🟠 | Add **server security tests**: upvote spam, oversized livery, chat flood, self-reported Elo. These lock in the fixes from section 1. |
| 6.3 | 🟢 | Add **visual smoke tests** (Playwright): load title screen → quick race → 10 s → pause → results, and screenshot-diff the HUD. This catches blank screens and WebGL failures. |
| 6.4 | 🟢 | Add **golden-lap physics regression tests**: replay a recorded input trace on 3 tracks and assert that lap time stays within ±0.3 s, so physics tweaks don't silently change handling. |

---

## 7. Documentation & Project Organization

| # | Pri | Issue | Suggested fix |
|---|---|---|---|
| 7.1 | 🟠 | **README is out of date:** it says tests use *Vitest* (they use `node:test` via `tsx`) and *Vite 6* (the package uses Vite 8). | Update the Tech Stack and Development sections. |
| 7.2 | 🟠 | **Doc sprawl at the root:** `21-11-changelog.md`, `OVERNIGHT_CHANGES.MD`, `TLDR.MD`, `TODO-24-11-HYDR.MD`, `.RUN.md`, `CAR_EXPORT.md` (141 KB), `TRACK_EXPORT.md` (56 KB), plus inconsistent casing (`.MD` vs `.md`, `GEMINI.MD`). | Move them into `docs/` (`docs/archive/` for dated notes). Fold the dated changelogs into `CHANGELOG.md`. Standardize on `.md`. |
| 7.3 | 🟢 | **Marketing copy mentions pit stops** ("tactical pit stops" in `index.html`, "pit servicing" in README), while the roadmap says pit lanes were skipped. | Rephrase to "on-track tactical service stops" to set the right expectations. |
| 7.4 | 🟢 | **No `og:image`**, even though `twitter:card = summary_large_image` is set. | Add a 1200×630 share image (a photo-mode shot works well). |
| 7.5 | 🟢 | **No LICENSE / asset attribution.** Real car brands, liveries, and circuit layouts plus third-party 3D models can raise licensing questions. | Add a LICENSE and a `CREDITS.md` listing model sources and licenses. |

---

## 8. Accessibility & UX

| # | Pri | Suggestion |
|---|---|---|
| 8.1 | 🟢 | `user-scalable=no, maximum-scale=1.0` blocks pinch-zoom in the menus. Keep it during races only, or allow zoom on menu screens. |
| 8.2 | 🟢 | No i18n layer. Extracting UI strings into a dictionary now (even English-only) makes later localization (ES/CA/FR/DE) cheap. |
| 8.3 | 🟢 | Add a **"reduced motion"** setting (camera shake, FOV pulses, screen flashes) next to the existing colorblind/high-contrast options. |
| 8.4 | 🟢 | Add **keyboard focus traps + `Esc`** to close all modals consistently (125 `aria-*` attributes exist, so the groundwork is there). |

---

## 9. Gameplay Ideas (beyond `GAME_IMPROVEMENTS.md`)

- **Server-verified ghosts:** after fix 1.4, let players download and race the actual top-10 leaderboard ghosts per track/class.
- **Weekly online events:** a fixed track, class, and weather window with server-verified results. This builds on the Daily Hotlap system.
- **Custom AI difficulty per driver/rival:** let players tune individual rivals from the 24-driver roster for championship storylines.
- **Save-file cloud sync** via the existing server (export/import code, or an optional account). This pairs with the storage refactor in 4.5.
- **AI policy pipeline:** keep the `v1`/`v2`/`starts` rotation. Add an **automatic promotion gate** in `benchAndAudit.py` that only flips `v2 → v1` when the new model beats the baseline on lap time *and* incident rate across the benchmark track set.

---

## Suggested Order of Work

1. **Quick security pass (≈1–2 h):** 1.1, 1.2, 1.3, 1.6, 1.7 + rate limiting (1.5).
2. **Deploy diet (≈1 h):** 2.2 (GLB-only dist), 2.5, 3.1 (PWA scope).
3. **Stability (≈1 h):** 4.1 error boundaries + chunk-reload.
4. **Repo cleanup (≈2 h):** 2.1, 2.4, 2.6, 2.7, 2.8, 7.2 (+ optional history rewrite).
5. **Tooling (≈2 h):** 3.2, 3.3, 3.4, 3.5–3.8, 7.1.
6. **Refactors (ongoing):** 4.2 HUD store → 4.3 file splits → 4.4 shared protocol → 4.5 storage module.
7. **Asset optimization:** 2.3 GLB compression → 5.1/5.2.
