# iDrive 7 apps

BMW iDrive 7 (MGU) apps as a source for the [mgu-store](https://github.com/robertnisipeanu/mgu-store). One
repo, many apps: each app is a folder under `apps/` with its own entry in `mgu-repo.json`, so an update to one
app shows on the car as an update to that app only.

## Apps

| App | What it does | Docs |
|---|---|---|
| <img src="apps/adam_shiftlights/icon.png" width="28" alt=""> Shift Lights (`adam_shiftlights`) | RPM shift lights on the instrument cluster and the HUD (the same M slats on both), per-drive-mode thresholds, cold-engine limit, a shift flash the app switches itself, night dim on the car's day / night | [apps/adam_shiftlights](apps/adam_shiftlights/README.md) |
| <img src="apps/adam_vitals/icon.png" width="28" alt=""> Engine Vitals (`adam_vitals`) | Boost, power, torque, gear, oil, coolant and transmission temperatures with a warm-up takeover until they reach operating temperature (220 / 220 / 160 °F) and a turbo cool-down tab; Thermals, Fuel & ignition, Chassis from M Vitals | [apps/adam_vitals](apps/adam_vitals/README.md) |
| <img src="apps/adam_mtrack/icon.png" width="28" alt=""> M Track Cluster (`adam_mtrack`) | An M Track style cover over the instrument cluster in Sport+: 0.1.7 Codex-designed M display: bracket tachs to 7,000 rpm, gear over mph, side panels, faceted fuel and oil gauges, shift slats (no badge). Off by default; drops at once on any guard; a Safety tab with every guard, its state, the signals it reads, what the cluster renderer says and which build stage the cover reached, and a parked test pattern (G's Dash's known-good shape first); 4 layers, 2.88 MiB of the renderer's memory; an emulator view to try it without the car | [apps/adam_mtrack](apps/adam_mtrack/README.md) |
| <img src="apps/ridetube_plus/icon.png" width="28" alt=""> RideTube Plus (`jap_ridetube`) | Online video on the head unit: a fork of RideTube 0.6.7 (GPL-3.0-or-later) with Picture while driving and Typing while driving settings (on by default; off, the picture and the keyboard only in P at 0 km/h), Read aloud (off by default: a video's first press says its title), a dark look and a no-internet note. One install: the Store adds its service (with Read aloud's speech) and Node.js 22 from this repo (`native/`). Not beside RideTube itself (its README, "Beside RideTube") | [apps/ridetube_plus](apps/ridetube_plus/README.md) |
| <img src="apps/adam_carlogs/icon.png" width="28" alt=""> Car Logs (`adam_carlogs`) | The car's logs (cluster-render, the apps, the Store's logs, the journal, the head-unit sleep sections) collected read-only into one file and downloaded once to your phone over the car's own hotspot, no SSH and no RideTube needed. The Store adds its root helper `adam-carlogs-d`, which runs only while the app asks (socket activation: idle, no process). GPL-3.0-or-later | [apps/adam_carlogs](apps/adam_carlogs/README.md) |

## Status

Each app's README says what has run on a car so far. Read each app's Safety section before you install it.

## Install an app

1. Install the Store's own prerequisites first: the app's README lists the tools it needs (for example the
   **cluster-render** tool from `robertnisipeanu/idrive-apps` for Shift Lights). The Store installs the GPU
   renderer and the controller gate from the upstream `cauliflowermossgrape/idrive7-apps` source (one of its
   default sources) together with each app here. The controller gate loads into the HMI at the next
   head-unit start.
2. In the Store: Settings, **Add source**, type `pinguinooo/idrive7-apps`, OK. If the repo's page opens,
   pick **Branch main**. Or type `github.com/pinguinooo/idrive7-apps/tree/main` to add it on main directly.
3. Pick the app in the Store, Install. The head unit builds it from this source with its own oap-sdk.

Updates follow the `main` branch.

## Safety, for every app

- Never kill an app or MainApp by hand: the car counts a hand kill as a crash. Restart only from the Store,
  at most once.
- Never reinstall an app that crashed. Remove it with the Store.
- Each app documents its own kill switches. Every callback in an app must go through a guard that catches
  errors ([docs/ADDING-AN-APP.md](docs/ADDING-AN-APP.md), "Crash-loop safety").

## Adding an app

Copy `apps/_template` to `apps/<new_id>`, edit `app.json`, replace the icon, write the app, and give it its own
entry in `mgu-repo.json`. The syntax check and the tests find it by listing `apps/`. Steps, rules and testing:
[docs/ADDING-AN-APP.md](docs/ADDING-AN-APP.md).

## Layout

| Path | What |
|---|---|
| `apps/<id>/` | one app: `app.json`, `main.js`, `icon.png`, its modules and its README. `apps/_template` is the skeleton the Store ignores |
| `apps/ridetube_plus/` | RideTube Plus: `src/` is the fork's whole tree, built by its own kit (its README, "How this folder works") |
| `native/` | Store tools installed with an app: RideTube Plus's service `jap-ridetube-d` and Node.js 22 `jap-node22`, and Car Logs' helper `adam-carlogs-d`, each a folder with its `component.json` and the files it installs (no build step); `tools/ridetube-plus-sync.js` keeps the service in step with the fork's tree |
| `test/` | `run.js` (the runner), `apps.test.js` (checks every app folder), `store_content.test.js` (a change to one app updates only that app on the car), `test/<id>/` (one app's own tests) |
| `tools/check.sh` | the self-check: Node 8 syntax of the kit and every app, then all tests |
| `tools/store-content.js` | which apps the car will show as updated between two commits: `node tools/store-content.js origin/main HEAD` before a push |
| `tools/car-logs.sh` | read-only evidence from the car (cluster-render's status and log, the apps' logs and settings) into a folder and a .tar.gz; changes nothing on the car |
| `kit/` | the build kit from upstream idrive7-apps, with the modifications `kit/NOTICE` lists: in `kit/tools/build.py` an app.json `"mguAppStartType"` goes to the package's `package.json` and what the head unit's interface catalog lacks is left out; in `kit/runtime` the sleep guard and a few fixes |
| `mgu-repo.json` | what the Store reads: one `components` entry per app (its folder, `requires` the tools it needs, `build.shared` the files besides its folder its build reads, so an install downloads only those) and per tool in `native/`. On the car an app with an unchanged version still shows an update when its folder, its entry or those shared files change, so each app has its own entry (no `apps/*` pattern, whose one entry is every app's) and shares only the kit files its build reads |
| `docs/` | how to add an app |

## For developers

- Self-check (Node 8 is what the car runs): `NODE=/path/to/node8 tools/check.sh`. It runs per app: Node 8
  syntax check of `apps/<id>/*.js` (for an app with its own kit, `apps/<folder>/src`, its kit runtime and app
  files), the pinned cluster-render client where an app has one, then every test.
- Build like the head unit does: put an `oap-sdk/` (index.js and package.json, made from your own car's donor
  with upstream idrive7-apps' `kit/tools/extract_sdk.js`) at the repo root, then
  `python3 kit/tools/build.py <id>` (no id builds every folder with an `app.json`, `_template` included). The
  package lands in `dist/`. Never commit `oap-sdk/` or a built package.
- Don't publish GitHub Releases or tags unless they carry packages. The Store reads this repo as a repo tree
  on its branch.

## Licences

The apps' own code is MIT (`LICENSE`), except `apps/ridetube_plus`: a modified RideTube, GPL-3.0-or-later
(`apps/ridetube_plus/NOTICE`, its `src/LICENSE` and `src/THIRD_PARTY_LICENSES`), and the tools it installs in
`native/`: RideTube's service (GPL-3.0-or-later) and Node.js 22 (MIT, its `LICENSE` beside it), whose sources and
builds `apps/ridetube_plus/NOTICE` names. `apps/adam_carlogs` and its helper `native/adam-carlogs-d` are
GPL-3.0-or-later too: they carry copies of RideTube Plus's code (`apps/adam_carlogs/NOTICE`). `kit/` is part of
[idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps), MIT (`kit/LICENSE`, `kit/NOTICE`), with the
modifications `kit/NOTICE` lists (`kit/tools/build.py` and a few `kit/runtime` files).
Third-party files inside an app carry their own notice in that app's folder (for example
`apps/adam_shiftlights/NOTICE`). No BMW code or SDK is in this repo.
