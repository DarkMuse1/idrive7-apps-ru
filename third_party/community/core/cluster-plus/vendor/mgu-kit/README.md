# mgu-kit

Shared, zero-dependency BMW iDrive 7 (`MGU`) OAP build toolkit, slim Node 8.16.2 (`ES2017`) runtime, and local head-unit test harness.

## What's Included

- **`tools/build.py`** — Offline deterministic OAP `.tgz` / `.mgu` packager supporting:
  - Standard states (`list`, `menu`, `settings`, `canvas`), sliders, dropdown menus, checkboxes, multi-language RHMI string tables, and Unicode `StringBundle` dynamic slots
  - Factory-verified native BMW containers: `player` (`LT_State_Wide_Player`), `toolBar`, `popUp` (`LT_State_PopupSmall`), `overlay` (`LT_State_Overlay`), `listWithPreview` (`LT_PreviewTable_1Graphic`), and `videoPlayer` (`LT_State_DriveRecorder_Playback`)
  - Static toolbar/resource PNG bundling (`apps/<id>/toolbar_icons/*.png`, `apps/<id>/resources/*.png`)
  - Optional `oapAppSettings.startUpGroups` injection and `fit_to_unit()` SOME/IP trimming
  - Selective runtime bundling (`kitModules` in `app.json`) so apps stay small
- **`runtime/`** — Strict Node 8.16.2 (`ES2017`) runtime modules:
  - Core (bundled automatically into `kit/`): `mgu.js`, `signals.js`, `hmi_text.js`, `carclock.js`, `safeboot.js`
  - Optional (`kitModules` in `app.json`): `toolbar_icon.js`, `condition.js`, `diag.js`, `dids.js`, `readonly-diag.js`
- **`tools/check_es2017.js`** — Zero-dependency Node 8.16.2 syntax & runtime-API verifier
- **`test/hu_mock.js`** — Local head-unit RHMI & SOME/IP mock harness for end-to-end app tests
- **`tools/upstream.py` + `upstream.json`** — Upstream provenance verification & cherry-pick tool

## Using in an App Repository

Add `mgu-kit` as a submodule at `vendor/mgu-kit`:

```sh
git submodule add https://github.com/chyiz/mgu-kit.git vendor/mgu-kit
```

Build an app:

```sh
python3 vendor/mgu-kit/tools/build.py --stub-sdk <app_id>   # local dev/test
python3 vendor/mgu-kit/tools/build.py --omit-sdk <app_id>   # MGU Store release
```

### Local Kit Prototyping (`MGU_KIT_DIR`)

When iterating on `mgu-kit` and an app together locally, set `MGU_KIT_DIR=../mgu-kit` so the app's build wrapper and tests load your sibling `mgu-kit` working tree without committing submodule pointers on every edit.

## Running Kit Tests

```sh
npm test
npm run upstream:verify
```
