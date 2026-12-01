# Credits & Attributions

## Core Open-Source Libraries
- **Three.js** — MIT License (3D WebGL rendering, GLTF/Meshopt loading, procedural geometry & post-processing)
- **React & React DOM** — MIT License
- **Vite & `vite-plugin-pwa` (Workbox)** — MIT License / Apache-2.0
- **Tailwind CSS** — MIT License
- **Lucide Icons** — ISC License
- **Motion** — MIT License
- **Express & `ws`** — MIT License

## Typography
- **Oxanium**, **Plus Jakarta Sans**, and **JetBrains Mono** — SIL Open Font License 1.1 (via Google Fonts, with local metric-matched fallbacks).

## 3D Assets & Audio
- **Procedural 3D Car Silhouettes & Track Scenery:** Custom authored for Apex Miniature in `src/three/`.
- **Low-Poly `.glb` Car Assets:** Converted & Meshopt-compressed via `scripts/objToLowPoly.mjs`; source meshes are kept outside production builds in `models/raw-cars/`.
- **Audio Engine:** 100% procedural Web Audio API synthesis (`src/game/audio.ts` & `src/three/audioEngine.ts`), zero external audio samples required.

## Motorsport Tribute Notice
This project is an independent, non-commercial motorsport tribute. All vehicle names, racing classes, and real-world circuit layouts belong to their respective owners.
