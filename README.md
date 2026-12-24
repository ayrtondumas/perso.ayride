# perso.ayride

Indoor cycling in the browser, on [ayride.tonton.company](https://ayride.tonton.company): three.js + Vite, FTMS trainer control over Web Bluetooth, ZWO import, FIT export.

## Deploy

Pull requests run the tests. A merge to `main` builds the site, deploys `infra/` with OpenTofu and publishes to S3, using a short-lived AWS role. The bucket, CloudFront, domain and deploy role live in `perso.infra`.

Baked courses are too large for Git and are made in the browser, so they are uploaded separately. After changing a built-in course or the bake format, open it in the dev app, then before merging:

```sh
aws-vault exec perso -- node scripts/upload-bakes.mjs ayride-site-<account_id>
```

## Strava

Riders connect their own Strava account from Settings, and finished rides upload to it. `api/` is a small Lambda that holds the Strava application's secret, trades login codes and renews tokens. It stores nothing: tokens stay in the rider's browser.

The Strava application is shared with `perso.athlete` (`/clients/strava/*` in SSM), with `tonton.company` as its callback domain.

## Run

```sh
npm install
npm run dev        # http://localhost:5173 (use Chrome or Edge for Bluetooth)
npm test
npm run build && npm run preview
```

## Controls

The app always runs the realistic pedal water bike in real time (1×), so every ride can be exported to FIT.

- **Workout**: Zone 2, Over-under, Free ride (no target, trainer in SIM), or **Import .zwo** (the last import is remembered).
- **Course**: the Léman, the open sea, a built-in GPX course, or **Load GPX…** to bake your own road ride in the browser. On a road course speed is real bike physics (power, grade, braking for corners); choose what happens at the end of a point-to-point route (finish or U-turn), loops just keep lapping.
- **Trainer**: *ERG everywhere* holds every block at the middle of its band; *Mixed* rides Zone 2 in SIM with the swell as ±2% grade. ZWO FreeRide/MaxEffort always use SIM.
- **Camera**: Chase, Drone (top-down, shows the wake) or Side.
- **Look** (Settings): *Illustrated* is the default style, a full-screen pass with depth-based aerial perspective tinted by the sky, ink on silhouettes and creases, a warm/cool grade, vignette and grain (FXAA instead of MSAA). *Natural* renders straight to screen.
- **Settings**: rider body (female/male), skin, hairstyle, hair tint and beard (Quaternius Universal Base Characters, CC0; saved in the browser).
- **Map**: debug map of the course (imagery, route coloured by gradient); scroll to zoom, drag to pan, double-click to fit, click the route to teleport there. ⤢ enlarges it.
- **ClimbPro**: on road courses the Garmin screen shows the current or next climb (within 2 km) with its profile coloured by gradient, distance and elevation to the top, and the next segment's gradient; a Grade field replaces Fish. Gradients come from the GPX elevation (the terrain when the GPX has none).
- **Wake**: panel with sliders for bend, particle count, size, opacity and foam/wash colours (saved in the browser).
- **HUD**: Zwift-style interval list on the left, Garmin-style data screen on the right.
- The cranks turn at trainer cadence (estimated from power without one) and the paddle wheel turns with them; boat speed follows the cube root of power.

URL overrides: `?region=leman|open-sea|course:<id>`, `?workout=z2|ou|free|custom`, `?map=1`, `?at=<km>` (teleport along the course), `?cam=chase|drone|side|top`. Debug only: `?seek=<seconds>`, `?power=<watts>`, `?warm=<seconds>` (simulate before the first frame), `?clock=10|30`.

## GPX courses

Selecting a course bakes it once in a Web Worker: Terrarium DEM with the road carved in, SWISSIMAGE/Sentinel-2 imagery, and OSM buildings and forests queried along the route (circles every ~600 m, in ~8 km chunks; the first bake takes ~5 min, mostly Overpass). Built-in courses are GPX files in `public/courses/` listed in `public/courses/index.json`.

In Switzerland a course also gets swisstopo open data (free, credit © swisstopo):
- **Detail terrain**: swissALTI3D at 2 m in 400 m tiles within 250 m of the route (road lightly carved in), with SWISSIMAGE at 0.8 m (0.4 m on tiles the road crosses). Tiles stream in around the rider over the coarse terrain and blend into it at their edges.
- **Buildings**: swissBUILDINGS3D 3.0 (real LOD2 roofs) from swisstopo's 3D Tiles within 350 m of the route, seated on the terrain, with procedural plaster, windows, shutters, chalet wood and roof tiles. Buildings the ridden line runs through are dropped.

- **Trees**: real trees within 180 m of the route from the BAFU/WSL LiDAR vegetation height model (treetops = local maxima of the 1 m canopy height, read by HTTP ranges from the national cloud-optimised GeoTIFF), conifer/broadleaf from the forest mixture map, by altitude where it has no data. OSM forests still fill in further out.

Everywhere (from OSM land use within 250 m of the route; Swiss courses query the overpass.osm.ch mirror first): ground materials on the detail terrain (meadow grass, vineyard soil, field furrows, scree), vineyards as individual vine plants in autumn colours (row blocks beyond 500 m), with rows on the contours plus dry-stone terrace walls on steep slopes and down the fall line elsewhere, orchard trees on a grid, hedge bushes, and lakes as glossy rippled water at one level per lake.

Generated, not loaded: far terrain gets procedural relief (layered-noise bump and rock strata) beyond ~400 m, and a far forest of instanced trees is scattered wherever the overview photo looks like forest (off lakes, more than 600 m from the route), rebuilt around the rider every 600 m.

Bakes are split into versioned stages (`STAGES` in `src/bake/course.js`: base, imagery, osm, detail, buildings3d). Opening a course bakes only the stages it is missing, so adding a data layer never refetches the others; a GPX that has never been opened gets every stage.

The dev and preview servers (`scripts/course-server.mjs`) keep everything on disk so every browser shares it:
- `.cache/courses/<id>/`: baked courses and uploaded GPX files (`/api/courses`).
- `.cache/proxy/<host>/`: every elevation/imagery tile and Overpass answer (`/api/fetch`, allow-listed hosts), so a rebake after a format change is fast.

Without the app server (a static deploy) courses fall back to the browser's IndexedDB and Cache API.

## Regions

`regions/<id>.json` sets a bbox, water level, route waypoints (lat/lon), and optional `imagery` and `osm` blocks. Bake it with:

```sh
npm run bake:terrain <id>                 # everything
npm run bake:terrain <id> -- --skip-osm   # or --skip-imagery
```

The bake (all downloads cached in `.cache/`):
- **Terrain**: AWS Terrain Tiles (Terrarium) → heightmap in local meters, water body flood-filled from the first waypoint, shore distance field, synthetic lake bathymetry, route nudged into open water.
- **Imagery**: SWISSIMAGE aerial tiles (falls back to Sentinel-2 cloudless) → an overview texture for the whole box plus a sharp strip along the route.
- **OSM**: buildings, forests, parks and single trees from Overpass within `osm.corridor` meters of the route. Heights come from `height`/`building:levels`, otherwise from building type and size. Small houses get pitched roofs.

Output goes to `public/terrain/<id>/` and `public/terrain/index.json`. Stylized mode keeps the procedural terrain colours; Realistic uses the imagery.

## Layout

`src/workout` (engine, blocks, ZWO) · `src/ftms` (parse, commands, controller/policy, connection) · `src/record` (recorder, FIT) · `src/scene` (water, sky, terrain, boat, effects, world, route) · `src/hud` · `scripts` (terrain bake) · `test`.
