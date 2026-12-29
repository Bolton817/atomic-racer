# AtomicRacer — Mobile RAM & Performance Audit (Read-Only)

**Scope:** Read-only audit of all source code under `src/`, configuration files, `dist/` build output, and all 36 `.glb` assets in `public/models/`. No source code, assets, or config files were modified.

---

## 1. Project & Build Footprint

### `public/models/` Breakdown
| Subfolder | File Count | Total Size (MB) | Total Size (Bytes) |
| --- | ---: | ---: | ---: |
| `public/models/cars/` | 14 | 10.99 MB | 11,521,632 |
| `public/models/buildings/` | 11 | 4.91 MB | 5,151,900 |
| `public/models/props/` | 11 | 3.19 MB | 3,346,108 |
| Other subfolders under `public/` | 0 | 0.00 MB | 0 |
| **Total `public/models/`** | **36** | **19.09 MB** | **20,019,640** |

### `dist/` Breakdown (Present)
| Path | File Count | Total Size (MB) | Total Size (Bytes) |
| --- | ---: | ---: | ---: |
| `dist/models/cars/` | 14 | 10.99 MB | 11,521,632 |
| `dist/models/buildings/` | 11 | 4.91 MB | 5,151,900 |
| `dist/models/props/` | 11 | 3.19 MB | 3,346,108 |
| `dist/assets/` | 4 | 0.84 MB | 879,518 |
| `dist/index.html` | 1 | 0.00 MB | 1,664 |
| **Total `dist/`** | **41** | **19.93 MB** | **20,900,822** |

`dist/assets/` contents:
- `index-B-WSlguJ.js`: 809.4 KB (828,786 B)
- `index-BvvERdsi.css`: 48.5 KB (49,619 B)
- `web-DW2QVDme.js`: 0.9 KB (896 B)
- `web-BtHSl06Z.js`: 0.2 KB (220 B)

### Unused / Unreferenced `.glb` Files
- **Statically unreferenced `.glb` files:** **0**. Every `.glb` filename in `public/models/` is referenced in either `src/data/carCatalog.ts` or `src/game/PropLoader.ts`.
- **Runtime-unreachable `.glb` file (bug):** `public/models/props/Lamp post by Poly by Google - ez9fM9NvtRB.glb` (0.04 MB / 45,828 B).
  - Declared at `src/game/PropLoader.ts:6` (`PROP_MODELS.lampPost`).
  - In `src/game/TrackBuilder.ts:1310-1315`, the loop iterates `for (let i = 10; i < this.sampleCount - 6; i += 24)` and checks `const useLampPost = (i / 24) % 2 === 0;`.
  - Because `i` takes values `10, 34, 58, ...`, `i / 24` is never an integer (`0.4167, 1.4167, 2.4167, ...`), so `useLampPost` is **always `false`**.
  - Impact: `Lamp post` (0 embedded textures) is never loaded, while `Streetlight by Kay Lousberg - vPFSLYh6sg.glb` (1024×1024 PNG = **5.32 MB RGBA**) is loaded and used for all 30 streetlight slots.

### Duplicate Files
- `public/models/cars/Range Rover by IvOfficial - 8zk4o6nALW.glb` — 2.08 MB (2,181,560 B)
- `public/models/cars/Range Rover by IvOfficial - 8zk4o6nALW (1).glb` — 2.08 MB (2,181,560 B)
- **Byte-for-byte identical** (SHA-256 prefix: `5d4b7cf00d2d`).
- Both are referenced in `src/data/carCatalog.ts`: `range_rover` at line 99 and `range_rover_svr` at line 146.
- Impact: wastes **2.08 MB** on disk / in `dist/` / in the APK, and causes **duplicate RAM & VRAM caching** under two separate URL keys in `CarLoader.ts:46` (`sceneCache`).

---

## 2. GLB Asset & Texture RAM Audit

Parsed every `.glb` JSON/BIN chunk via inline Node script.
- **Uncompressed RGBA RAM formula:** `width * height * 4 * 1.33 / (1024 * 1024)` MB per embedded image (accounts for mipmap chain).
- **GLTF extensions / compression:** **0 of 36** `.glb` files use Draco, meshopt, or KTX2/Basis texture compression.
- **Embedded animations:** **0 of 36** `.glb` files contain embedded animations.
- **Unique vs. node-instanced geometry:** For all 36 files, `instVerts === uniqueVerts` and `instTris === uniqueTris`.
- **Draw call note:** In Three.js `GLTFLoader`, each glTF primitive becomes one `THREE.Mesh` (1 draw call). Primitive counts are listed alongside mesh counts.
- **Raw uncompressed geometry buffers** (`bufferViews` excluding image buffers) across all 36 GLBs total **13.27 MB** (13,919,328 B).

### Complete GLB Inventory (All 36 Files)

| Subfolder | Filename | Disk (MB) | Meshes (Prims / DC) | Vertices | Triangles | Images / Textures & Dimensions (MIME) | Est. RGBA RAM w/ Mipmaps (MB) | Flags |
| --- | --- | ---: | ---: | ---: | ---: | --- | ---: | --- |
| `buildings/` | `Apartment building by Poly by Google - 01lqee-dZAr.glb` | 1.16 | 1 (1) | 4,190 | 2,088 | 1/1: `2048x2048` (`image/png`) | **21.28** | `TEX>512` |
| `buildings/` | `Building by Kay Lousberg - T3oyvK6VEU.glb` | 0.10 | 1 (1) | 2,360 | 1,389 | 1/1: `1024x1024` (`image/png`) | **5.32** | `TEX>512` |
| `buildings/` | `Building by Poly by Google - fuAgJluDLwx.glb` | 0.18 | 1 (1) | 704 | 350 | 1/1: `512x512` (`image/png`) | 1.33 | — |
| `buildings/` | `Building construction crane by Kieran Farr - cm5teXZ5Ctr.glb` | 0.26 | 56 (56) | 6,220 | 3,092 | 0/0: none | 0.00 | High DC (56) |
| `buildings/` | `City Building with Roof Garden by Anonymous - 8ywGTrLRgBE.glb` | 1.84 | 1 (14) | 72,220 | 30,181 | 0/0: none | 0.00 | `TRIS>15k` |
| `buildings/` | `Skyscraper by Jarlan Perez - 7WF09z31G_v.glb` | 0.02 | 1 (2) | 696 | 348 | 0/0: none | 0.00 | — |
| `buildings/` | `Skyscraper by Kenney - XST1j6kYsL.glb` | 0.03 | 1 (4) | 729 | 456 | 0/0: none | 0.00 | — |
| `buildings/` | `Skyscraper by Kenney - obYD8hWLTZ.glb` | 0.08 | 1 (6) | 2,250 | 1,578 | 0/0: none | 0.00 | — |
| `buildings/` | `Skyscraper by Poly by Google - 5mOW8KZSHtU.glb` | 0.19 | 1 (4) | 5,420 | 2,752 | 0/0: none | 0.00 | — |
| `buildings/` | `Skyscraper by burunduk - NcMARBzYKG.glb` | 1.01 | 60 (102) | 27,022 | 13,920 | 0/0: none | 0.00 | High DC (102) |
| `buildings/` | `Small Building by Kenney - gyjF60t7CG.glb` | 0.04 | 1 (5) | 1,089 | 694 | 0/0: none | 0.00 | — |
| `cars/` | `Buggy by Nick Slough - eZ_13w7qZh7.glb` | 0.59 | 101 (162) | 12,818 | 6,563 | 0/0: none | 0.00 | High DC (162) |
| `cars/` | `CAR Model by Ignition Labs - 5zUWP5UsLg-.glb` | 1.74 | 6 (6) | 8,563 | 10,252 | 2/2: `2048x2048` (`image/jpeg`), `2048x2048` (`image/png`) | **42.56** | `TEX>512` |
| `cars/` | `Camaro ZL1 2017 by Kris Tong - 7bF7UVAoYRG.glb` | 0.24 | 1 (8) | 9,136 | 4,500 | 0/0: none | 0.00 | — |
| `cars/` | `Car Hatchback by Kay Lousberg - BG0KAhmGDt.glb` | 0.08 | 5 (5) | 1,504 | 1,194 | 1/1: `1024x1024` (`image/png`) | **5.32** | `TEX>512` |
| `cars/` | `Dominus Body v2 by Max M83 - 1Gvsbc72Alm.glb` | 0.60 | 42 (54) | 16,434 | 8,088 | 0/0: none | 0.00 | High DC (54) |
| `cars/` | `Giga Pig Ultimate by Nick Slough - 7gKBDgP5jDR.glb` | 0.77 | 187 (302) | 14,446 | 7,327 | 0/0: none | 0.00 | High DC (302) |
| `cars/` | `Humvee by madtrollstudio - Ebryot9iKM.glb` | 0.53 | 1 (1) | 15,802 | 8,148 | 1/1: `64x64` (`image/png`) | 0.02 | — |
| `cars/` | `Jeep by Zsky - AcSdGGrgYP.glb` | 0.13 | 1 (8) | 3,642 | 1,942 | 0/0: none | 0.00 | — |
| `cars/` | `Mazda RX-7 by IvOfficial - SnIoWlh7S2.glb` | 1.30 | 10 (18) | 37,962 | 19,720 | 1/1: `256x256` (`image/png`) | 0.33 | `TRIS>15k` |
| `cars/` | `Police Car by Quaternius - BwwnUrWGmV.glb` | 0.17 | 4 (14) | 6,184 | 3,232 | 0/0: none | 0.00 | — |
| `cars/` | `Range Rover by IvOfficial - 8zk4o6nALW (1).glb` | 2.08 | 32 (34) | 60,857 | 31,418 | 1/1: `256x256` (`image/png`) | 0.33 | `TRIS>15k`, `DUPLICATE` |
| `cars/` | `Range Rover by IvOfficial - 8zk4o6nALW.glb` | 2.08 | 32 (34) | 60,857 | 31,418 | 1/1: `256x256` (`image/png`) | 0.33 | `TRIS>15k`, `DUPLICATE` |
| `cars/` | `Rolls Royce by David Sirera - 3DtJTlxgO_U.glb` | 0.41 | 5 (17) | 15,242 | 8,540 | 0/0: none | 0.00 | — |
| `cars/` | `Truck by sugamo - fbDxapxkwY9.glb` | 0.25 | 21 (28) | 6,800 | 3,084 | 0/0: none | 0.00 | — |
| `props/` | `Cone by J-Toastie - WoXpAJT0oD.glb` | 0.02 | 1 (4) | 462 | 264 | 0/0: none | 0.00 | — |
| `props/` | `Lamp post by Poly by Google - ez9fM9NvtRB.glb` | 0.04 | 1 (3) | 1,402 | 2,476 | 0/0: none | 0.00 | Unreachable at runtime |
| `props/` | `Low Poly Sports Stands by Cole Brenner - 26j2bQ3zuUL.glb` | 0.10 | 31 (31) | 2,040 | 1,020 | 0/0: none | 0.00 | High DC (31) |
| `props/` | `Stop sign by Poly by Google - 60GyU9CdZ9r.glb` | 0.01 | 1 (1) | 202 | 236 | 1/1: `256x256` (`image/png`) | 0.33 | — |
| `props/` | `Street barrier by Boogaard53 - Vdw83XGiJL.glb` | 0.03 | 1 (3) | 752 | 452 | 0/0: none | 0.00 | — |
| `props/` | `Streetlight by Kay Lousberg - vPFSLYh6sg.glb` | 0.03 | 1 (1) | 190 | 176 | 1/1: `1024x1024` (`image/png`) | **5.32** | `TEX>512` |
| `props/` | `Three way traffic light by Poly by Google - ayAwgj82oUR.glb` | 0.05 | 1 (6) | 1,196 | 984 | 0/0: none | 0.00 | — |
| `props/` | `Tree by Marc Solà - 6Yjt8nIwLsD.glb` | 0.07 | 1 (2) | 2,596 | 932 | 0/0: none | 0.00 | — |
| `props/` | `Tree by Quaternius - qZtx0AHhcy.glb` | 2.42 | 1 (2) | 6,642 | 6,265 | 3/3: `1024x1024` ×3 (`image/png`) | **15.96** | `TEX>512` |
| `props/` | `Tree by Zsky - VfZbAkek1r.glb` | 0.11 | 1 (2) | 2,670 | 1,210 | 1/1: `512x512` (`image/png`) | 1.33 | — |
| `props/` | `Tree by Zsky - uxSb2WTPU4.glb` | 0.31 | 1 (2) | 9,264 | 4,632 | 0/0: none | 0.00 | — |

### Subfolder & Grand Totals
| Group | Files | Disk (MB) | Vertices | Triangles | Est. RGBA Texture RAM (MB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `buildings/` | 11 | 4.91 MB | 122,900 | 56,848 | 27.93 MB |
| `cars/` | 14 | 10.99 MB | 263,655 | 145,426 | 48.90 MB |
| `props/` | 11 | 3.19 MB | 34,008 | 18,647 | 22.94 MB |
| **Grand Total** | **36** | **19.09 MB** | **420,563** | **220,921** | **99.77 MB** (+ 13.27 MB raw geometry) |

### Flag Summary
- **Textures > `512x512` (6 files — 95.76 MB / 96.0% of all GLB texture RAM):**
  1. `cars/CAR Model by Ignition Labs - 5zUWP5UsLg-.glb` — two `2048x2048` images (42.56 MB)
  2. `buildings/Apartment building by Poly by Google - 01lqee-dZAr.glb` — one `2048x2048` image (21.28 MB)
  3. `props/Tree by Quaternius - qZtx0AHhcy.glb` — three `1024x1024` images (15.96 MB)
  4. `buildings/Building by Kay Lousberg - T3oyvK6VEU.glb` — one `1024x1024` image (5.32 MB)
  5. `cars/Car Hatchback by Kay Lousberg - BG0KAhmGDt.glb` — one `1024x1024` image (5.32 MB)
  6. `props/Streetlight by Kay Lousberg - vPFSLYh6sg.glb` — one `1024x1024` image (5.32 MB)
- **Triangle count > `15,000` (4 files):**
  1. `cars/Range Rover by IvOfficial - 8zk4o6nALW.glb` — 31,418 tris
  2. `cars/Range Rover by IvOfficial - 8zk4o6nALW (1).glb` — 31,418 tris (duplicate)
  3. `buildings/City Building with Roof Garden by Anonymous - 8ywGTrLRgBE.glb` — 30,181 tris
  4. `cars/Mazda RX-7 by IvOfficial - SnIoWlh7S2.glb` — 19,720 tris
- **Embedded animations:** **0 files**.

---

## 3. Asset Loading & Boot Sequence

Trace: `index.html` → `src/main.ts` → `GarageScene.ts` → `GameEngine.ts` → `CarLoader.ts` → `PropLoader.ts` → `TrackBuilder.ts`.

### Loaded at Initial App Boot (Before Any Tap)
- **GLB files:** Only **1** — the equipped player car (default: `Car Hatchback by Kay Lousberg - BG0KAhmGDt.glb`, 0.08 MB disk → **5.32 MB RGBA** `1024×1024` PNG), triggered via `GarageController` constructor (`src/ui/GarageController.ts:116`) → `GarageScene.showCar()` (`src/game/GarageScene.ts:157`) → `new CarVisual()` (`src/game/CarLoader.ts:288`).
- **Procedural GPU assets:**
  - `GarageScene` turntable `512×512` `CanvasTexture` (**1.33 MB RGBA**, `src/game/GarageScene.ts:350`).
  - `CarLoader` shared `256×256` underglow `CanvasTexture` (**0.33 MB RGBA**, `src/game/CarLoader.ts:49`).
  - Temporary procedural `CarModel` fallback (~25 geometries, 14 materials, `src/game/CarLoader.ts:283`).
  - `GarageScene.keyLight` `1024×1024` shadow map (`src/game/GarageScene.ts:93`).
- `GameEngine`, `TrackBuilder`, AI cars, props, trees, and buildings are **not** loaded during initial boot.

### Eager vs. On-Demand Loading
- **Cars (14):** Loaded on demand (1 at boot; additional cars when browsed in the Garage carousel or selected as 3 AI opponents on race entry). Once loaded, they are **never evicted** from `sceneCache`.
- **Props / Trees / Buildings (22):** Deferred until first race entry, then **loaded eagerly in a single concurrent burst** inside `TrackBuilder` constructor (`src/game/TrackBuilder.ts:75-77`: `populateGlbProps()`, `populateGlbTrees()`, `populateGlbSkyline()`).
  - Entering **Nairobi** fires **180 `loadNormalizedProp()` jobs** across **21 distinct GLB files** (~8.06 MB compressed → **50.87 MB RGBA textures**) plus **3 AI car GLBs** concurrently.
  - Simultaneously, `TrackBuilder` synchronously generates 6–7 procedural `<canvas>` textures (including 14,000 `fillRect` iterations in `createAsphaltTexture` at `src/game/TrackBuilder.ts:334`).

### Caching, Cloning & Material Duplication (`CarLoader.ts`, `PropLoader.ts`)
- `CarLoader.ts:46` (`sceneCache: Map<string, Promise<THREE.Group>>`) and `PropLoader.ts:46` (`propCache: Map<string, Promise<THREE.Group>>`) permanently retain raw `gltf.scene` objects for the entire session.
- `.clone(true)` (`CarLoader.ts:184, 361`; `PropLoader.ts:78`) duplicates scene graph nodes (`Group`/`Mesh`) while **sharing** underlying `BufferGeometry`, `Material`, and `Texture` references.
- **Paint / tint material duplication:**
  - `CarLoader.ts:161, 439` calls `mat.clone()` for body paint swatches and AI tinting (previous paint clones are disposed on repaint via `disposePaintClones()` at `CarLoader.ts:127`).
  - `PropLoader.ts:120` calls `mat.clone()` whenever `tintColor` or `emissiveColor` is set. Because `TrackBuilder` passes `buildingTint` on every GLB building (and emissive/tint on Tokyo/Dubai streetlights and Tokyo trees), each circuit creates **401–652 cloned `MeshStandardMaterial` instances** (sharing texture pixel buffers, but duplicating JS material objects and WebGL uniform state).
- **CPU normalization bottleneck:** `loadNormalizedProp()` (`src/game/PropLoader.ts:88, 95`) calls `new THREE.Box3().setFromObject(orient)` **twice per placed instance** on the CPU. On Nairobi, across 180 instances totaling 822,009 vertices, this transforms **1,644,018 vertices on the main thread** during race start.

### Double-Loads & Redundant Work
1. **Duplicate Range Rover GLBs** (`src/data/carCatalog.ts:99, 146`): `range_rover` and `range_rover_svr` point to two byte-identical 2.08 MB / 31,418-tri files, so `sceneCache` loads, parses, and caches them twice under two separate URLs.
2. **Redundant first-race initialization** (`src/main.ts:152-167`): `new GameEngine(...)` calls `restartRace()` → `ghostManager.prepareForRun()`, `applyGraphicsQuality()`, and `renderer.render()`. Immediately afterward, `main.ts` calls `engine.applyGraphicsQuality()`, `engine.resize()`, and `engine.activate()` — triggering `restartRace()` and `prepareForRun()` a **second time** and calling `applyRendererGraphics()` **3 times**.
3. **Duplicate `syncTurntable()` at boot** (`src/ui/GarageController.ts:116` and `setVisible(true)` at line 147), though `GarageScene.showCar()` deduplicates the underlying GLB load.
4. **Wasted `CarModel` instantiation** (`src/game/CarLoader.ts:283`): Every `new CarVisual()` unconditionally allocates and later discards a full procedural fallback `CarModel` (~25 geometries, 14 materials) even when the GLB is already cached in `sceneCache`.

---

## 4. WebGL Contexts, Memory Leaks & `.dispose()` Audit

### `THREE.WebGLRenderer` Instances
- **Count: 1** shared instance created at `src/main.ts:60` and passed into both `GarageScene` (`src/game/GarageScene.ts:49`) and `GameEngine` (`src/game/GameEngine.ts:97`). No duplicate WebGL contexts exist.

### All `.dispose()` Call Sites in `src/` (29 sites)
| File | Line | Target |
| --- | ---: | --- |
| `src/game/AIRacer.ts` | 302 | `this.visual.dispose()` |
| `src/game/CarLoader.ts` | 127 | `m.dispose()` (previous paint-cloned materials) |
| `src/game/CarLoader.ts` | 423 | `this.fallbackCar.dispose()` (after GLB attaches) |
| `src/game/CarLoader.ts` | 686 | `this.fallbackCar.dispose()` (in `CarVisual.dispose()`) |
| `src/game/CarLoader.ts` | 697 | `mat.dispose()` (`this.clonedMaterials`) |
| `src/game/CarLoader.ts` | 699 | `d.dispose()` (`this.extraDisposables`: underglow, shadow, flame, sparks) |
| `src/game/CarModel.ts` | 461 | `d.dispose()` (procedural fallback geometries & materials) |
| `src/game/EffectsManager.ts` | 224 | `this.skidGeometry.dispose()` |
| `src/game/EffectsManager.ts` | 225 | `this.skidMaterial.dispose()` |
| `src/game/EffectsManager.ts` | 228 | `p.material.dispose()` (52 smoke `SpriteMaterial`s) |
| `src/game/EffectsManager.ts` | 230 | `this.smokeTexture.dispose()` |
| `src/game/GameEngine.ts` | 461 | `this.track.dispose()` (on track switch) |
| `src/game/GameEngine.ts` | 478 | `this.playerVisual.dispose()` (on car switch) |
| `src/game/GameEngine.ts` | 518 | `ai.dispose()` (on `rebuildAiRacers`) |
| `src/game/GameEngine.ts` | 768 | `this.effects.dispose()` |
| `src/game/GameEngine.ts` | 769 | `this.ghostManager.dispose()` |
| `src/game/GameEngine.ts` | 770 | `this.track.dispose()` |
| `src/game/GameEngine.ts` | 771 | `this.playerVisual.dispose()` |
| `src/game/GameEngine.ts` | 773 | `ai.dispose()` |
| `src/game/GarageScene.ts` | 166 | `this.currentVisual.dispose()` (when switching preview car) |
| `src/game/GarageScene.ts` | 263 | `this.currentVisual.dispose()` (in `GarageScene.dispose()`) |
| `src/game/GarageScene.ts` | 267 | `d.dispose()` (turntable/floor/backdrop assets) |
| `src/game/GhostManager.ts` | 207 | `mat.dispose()` (ghost wireframe material) |
| `src/game/GraphicsConfig.ts` | 91 | `light.shadow.map.dispose()` (only when shadow map size changes) |
| `src/game/PropLoader.ts` | 160 | `m.dispose()` (`__clonedMaterials` on prop groups) |
| `src/game/TrackBuilder.ts` | 272 | `d.dispose()` (track geometries, materials, canvas textures) |
| `src/main.ts` | 247–253 | `garageController`, `garageScene`, `hud`, `input`, `soundManager`, `engine`, `renderer` (`beforeunload`) |

### Memory Leaks & Missing Disposals
1. **Dealership Preview Leak (`GarageController` → `GarageScene.showCar` → `CarLoader.ts:46`):** **YES — every previewed car leaks its GLB geometry and textures permanently.** `CarVisual.dispose()` (`src/game/CarLoader.ts:683-701`) only disposes wrapper planes/flames/sparks and paint/tint material clones. The underlying `BufferGeometry`, original `Material`, and `Texture` data remain permanently pinned inside `sceneCache`. Tapping through all 14 cars leaks **48.90 MB of uncompressed RGBA textures + ~8.6 MB of geometry buffers** (note: both Range Rover duplicates are cached separately).
2. **Track Prop/Building Cache Leak (`src/game/PropLoader.ts:46`):** `propCache` never evicts loaded GLB scenes. Once a race loads, **50.87 MB of RGBA textures + ~4.7 MB of geometry buffers** stay permanently allocated across garage visits and track switches.
3. **Dual Resident Scenes (`src/main.ts:135-169`):**
   - `GarageScene` is **never disposed** when entering a race (retains `512×512` turntable texture, studio meshes, `currentVisual`, and `1024²`/`2048²` shadow map).
   - `GameEngine` is **never disposed** when returning to Garage (retains the full `TrackBuilder`, 6–7 procedural `CanvasTexture`s ≈ 4.4 MB, 132–180 cloned GLB groups, 401–652 cloned materials, 4 cars, smoke pool, and `sunLight.shadow.map`).
4. **Undisposed `sharedUnderglowTexture` (`src/game/CarLoader.ts:47, 63`):** `256×256` `CanvasTexture` (0.33 MB) has no disposal path.
5. **Undisposed shadow map render targets:** `GarageScene.keyLight.shadow.map` and `GameEngine.sunLight.shadow.map` are only disposed when changing shadow map resolution (`src/game/GraphicsConfig.ts:91`), not inside `GarageScene.dispose()` or `GameEngine.dispose()`.
6. **Undisposed `InstancedMesh` attributes (`src/game/TrackBuilder.ts:964, 994, 1201, 1255, 1261`):** `InstancedMesh` instances are not pushed to `this.disposables` (only their base geometry and material are), leaving `instanceMatrix` / `instanceColor` buffers undisposed on track switches.
7. **Async disposal race (`src/game/TrackBuilder.ts:1284, 1414, 1434, 1485`):** If `TrackBuilder.dispose()` runs while `loadNormalizedProp()` is still in flight, the callback returns early without calling `disposePropGroup(node)`, leaking any `__clonedMaterials`.
8. **Unremoved `visibilitychange` listener (`src/main.ts:201`):** Added anonymously and not cleaned up in `beforeunload`.

---

## 5. Scene Complexity, Draw Calls & Rendering Settings

### `InstancedMesh` vs. Individual Clones
- **`THREE.InstancedMesh` is used ONLY for 4 procedural elements:**
  - Viaduct pillars (`src/game/TrackBuilder.ts:964`)
  - Lamp glow heads (`src/game/TrackBuilder.ts:994`)
  - Procedural fallback skyline boxes (`src/game/TrackBuilder.ts:1201` — **always built and rendered on top of/alongside GLB buildings**)
  - Fallback acacia trees (`src/game/TrackBuilder.ts:1255, 1261`, only if GLB trees fail)
- **Zero `InstancedMesh` usage for any GLB prop, tree, or building.** Every roadside prop, tree, and skyscraper is mounted as an individual cloned `Group`/`Mesh` hierarchy.

### Per-Circuit Complexity (Exact Simulation of `TrackBuilder.ts`)
| Circuit (Length) | GLB Instances (Props / Trees / Bldgs) | GLB Meshes / Draw Calls | Procedural Meshes | Total Track DC (excl. cars & FX) | GLB Triangles | GLB Vertices | Cloned Materials |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Nairobi** (2,245 m) | 180 (80 / 56 / 44) | **1,160** | ~41 | **~1,201** | **432,718** | 822,009 | 566 |
| **Tokyo** (2,179 m) | 154 (84 / 28 / 42) | **1,006** | ~27 | **~1,033** | 336,693 | 663,793 | **652** |
| **Dubai** (2,637 m) | 132 (68 / 20 / 44) | **1,046** | ~27 | **~1,073** | 311,071 | 624,177 | 596 |
| **Monaco** (1,933 m) | 150 (82 / 40 / 28) | **858** | ~22 | **~880** | 289,659 | 534,681 | 401 |

**Heaviest GLB contributors on Nairobi:**
- `Skyscraper by burunduk`: 4 instances × 102 prims = **408 draw calls** (55,680 tris)
- `Low Poly Sports Stands`: 6 instances × 31 prims = **186 draw calls** (all with **`castShadow = true`**, `src/game/TrackBuilder.ts:1299-1301`)
- `Building construction crane`: 2 instances × 56 prims = **112 draw calls** (6,184 tris)
- `Cone`: 20 instances × 4 prims = **80 draw calls** (5,280 tris)
- `Street barrier`: 20 instances × 3 prims = **60 draw calls** (9,040 tris)
- `City Building with Roof Garden`: 4 instances × 14 prims = **56 draw calls** (**120,724 tris**)

**Total Race Frame Load (Nairobi):** ~1,201 track draw calls + 4 cars (45–370+ DC; `Giga Pig Ultimate` alone is 302 DC) + shadow pass (**234+ shadow casters** near Start/Finish: 186 Sports Stands + ~45 car meshes + 3 gantry meshes) + up to 52 smoke sprites = **~1,260–1,600+ potential draw calls** and **~475,000–525,000+ triangles** in scene.

### Default Rendering Settings (`main.ts:60-69`, `GraphicsConfig.ts:18-57`, `types/game.ts:40`)
- **Default quality preset:** `'medium'`
- **`antialias`:** `true` (**hardcoded** in `src/main.ts:62`; cannot be disabled even on `'low'`)
- **`powerPreference`:** `'high-performance'`
- **`devicePixelRatio`:** `Math.min(window.devicePixelRatio || 1, maxPixelRatio)`
  - `low`: `1.0` | `medium` (default): **`1.5`** | `high`: `2.0`
- **Shadow map:**
  - `low`: disabled (`BasicShadowMap`, 512)
  - `medium` (default): **enabled** (`PCFShadowMap`, **`1024×1024`**)
  - `high`: enabled (`PCFSoftShadowMap`, `2048×2048`)
  - Dynamic frustum (`±46` units) follows the player car every frame (`src/game/GameEngine.ts:640`).
- **Active lights simultaneously:**
  - **`GarageScene`:** 1 `HemisphereLight` + 3 `DirectionalLight` (1 shadow-casting `keyLight`) + 0–1 `PointLight` (underglow, medium/high) = **4–5 lights**.
  - **`GameEngine`:** 1 `HemisphereLight` + 2 `DirectionalLight` (1 shadow-casting `sunLight`) + 0–1 `PointLight` (player underglow, medium/high; AI cars set `enableUnderglowLight` false) = **3–4 lights**.

### Per-Frame Allocations, DOM Thrashing & `localStorage`
- **`EffectsManager.ts`:** Zero per-frame heap allocations (pre-allocated skid ring buffer + 52-sprite pool; note 52 distinct `SpriteMaterial` instances).
- **`GhostManager.ts`:** No `Vector3` or `CanvasTexture` allocations per frame; pushes an 8-number tuple at 10 Hz during Time Trial. `computeSplitDeltaSec()` (`src/game/GhostManager.ts:168`) performs an O(n) linear scan over up to 3,000 frames at 60 Hz. `localStorage.setItem` runs only on lap record commit.
- **`HudController.ts`:** **Unthrottled 60 fps DOM thrashing** (`src/ui/HudController.ts:127-247`):
  - Writes `.textContent` every frame (including `formatCash` calling `toLocaleString('en-US')` every frame).
  - Writes `.style.width`, `.style.background` (re-parsing gradient strings), `.style.opacity`, `.classList.toggle`, and redraws the 2D minimap every frame.
  - Calls `input.getSettings()` (object clone) every frame.
  - Compounded by **10+ HUD elements with `backdrop-filter: blur(8px)` / `blur(6px)`** (`src/style.css:75, 82`) composited over the live WebGL canvas.
- **Physics / Track per-frame heap churn:**
  - **~68 `THREE.Vector3` allocations per 60 Hz physics step (~4,080/sec)** inside `TrackBuilder.getClosestTrackPoint()` (`lines 219-222`) and `getSampleAtProgress()` (`lines 97-100`).
  - Unhinted 720-sample linear scan in `src/game/GameEngine.ts:312` on every physics step.
  - `CollisionBody` objects and nested arrays allocated in `resolveCarCollisions()` (`src/game/GameEngine.ts:547-582`).
  - `Array.from(...).sort()` and `.map()` allocated every step in `src/game/RaceManager.ts:386, 408`.
- **`localStorage` writes:** **None** inside `requestAnimationFrame` (discrete saves/settings changes only; minor synchronous writes during range-slider `input` drag in the settings modal).

### Overlapping `requestAnimationFrame` Loops
- **No.** A single `requestAnimationFrame` loop in `src/main.ts:221-235` exclusively dispatches either `garageScene.render(dt)` or `engine.tick(dt) + hud.update(...)`.
- Note: When `RACE` mode is paused, `GameEngine.tick()` still calls `this.renderer.render(this.scene, this.camera)` at 60 fps (`src/game/GameEngine.ts:443`).

---

## 6. Top 5 RAM / Hang Suspects (Ranked)

1. **Uncompressed 2K/1K GLB Textures + Unbounded, Never-Evicted Asset Caches (~99.77 MB RGBA RAM)**
   - *Evidence:* `src/game/CarLoader.ts:46, 683-701`, `src/game/PropLoader.ts:46`, `public/models/**`.
   - *Numbers:* 6 `.glb` files contain `2048×2048` / `1024×1024` PNG/JPEG textures totaling **95.76 MB** (96.0% of all GLB texture RAM). Neither `sceneCache` nor `propCache` ever evicts or disposes textures/geometries, permanently pinning up to **99.77 MB RGBA textures + 13.27 MB geometry buffers** in RAM/VRAM as the player browses cars and enters races. Additionally, the `i / 24` bug at `src/game/TrackBuilder.ts:1314` forces the 5.32 MB `Streetlight` GLB into every slot while leaving the untextured `Lamp post` unused.

2. **Unthrottled Race-Start GLB Storm + 1.64M-Vertex Synchronous CPU `Box3` Hang**
   - *Evidence:* `src/game/TrackBuilder.ts:75-77, 334, 1277-1495`, `src/game/PropLoader.ts:74-153`.
   - *Numbers:* Entering Nairobi fires **180 `loadNormalizedProp()` jobs** across **21 prop/tree/building GLBs** (~50.87 MB RGBA textures) plus 3 AI car GLBs concurrently. Each instance calls `new THREE.Box3().setFromObject(orient)` **twice** (`PropLoader.ts:88, 95`), synchronously transforming **1,644,018 vertices** on the main thread, cloning **566–652 materials**, and running 14,000 `fillRect` canvas ops in `createAsphaltTexture()` (`TrackBuilder.ts:334`).

3. **Zero `InstancedMesh` for GLB Props/Trees/Buildings → 1,200–1,600+ Draw Calls & 475k+ Triangles**
   - *Evidence:* `src/game/TrackBuilder.ts:1277-1495`, `src/game/PropLoader.ts:78`.
   - *Numbers:* Every GLB prop, tree, and building is cloned as individual `Group`/`Mesh` nodes. Nairobi alone reaches **~1,201 track draw calls** and **432,718 GLB triangles** (`Skyscraper by burunduk`: 4×102 = **408 DC**; `Sports Stands`: 6×31 = **186 DC**, all `castShadow=true`; `City Building w/ Roof Garden`: 4×14 = **120,724 tris**), plus procedural fallback skyline boxes that still render alongside GLB buildings and up to **302 DC** for a single `Giga Pig Ultimate` car.

4. **Mobile GPU Fill-Rate & WebView Compositor Overload (Forced MSAA, 1.5× DPR, Dynamic Shadows, `backdrop-filter: blur()`, 60 fps DOM Thrashing)**
   - *Evidence:* `src/main.ts:62`, `src/game/GraphicsConfig.ts:32-57`, `src/style.css:73-84`, `src/ui/HudController.ts:127-247`.
   - *Numbers:* Hardcoded `antialias: true`, default `medium` preset with `1.5×` DPR and `1024×1024` `PCFShadowMap` following the car (`234+` shadow casters near Start/Finish), **10+ HUD panels/buttons using `backdrop-filter: blur(6–8px)`** over the WebGL canvas, and unthrottled 60 fps DOM/style/`toLocaleString()`/minimap updates inside `HudController.update()`.

5. **Dual Resident Scenes, Byte-Duplicate Range Rover GLB & 4,080/sec `Vector3` Physics GC Churn**
   - *Evidence:* `src/main.ts:135-169`, `src/data/carCatalog.ts:99, 146`, `src/game/TrackBuilder.ts:97-100, 219-222, 964-1261`, `src/game/GameEngine.ts:312`.
   - *Numbers:* `GarageScene` and `GameEngine` remain resident in memory simultaneously after first race entry (plus redundant double `restartRace()` on initial race start); `Range Rover` is stored and cached twice (2.08 MB / 31,418 tris duplicated under SHA-256 `5d4b7cf00d2d`); `TrackBuilder` allocates **~68 `THREE.Vector3` objects per physics step (~4,080/sec)** and `GameEngine.ts:312` runs an unhinted 720-sample linear scan every tick.
