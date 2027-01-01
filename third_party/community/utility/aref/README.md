<p align="center">
  <img src="docs/readme/banner.png" alt="Apps for BMW iDrive 7: lyrics, arrival times, ambient light and car health, on the screens your car already has" width="100%">
</p>

<p align="center">
  <img alt="iDrive 7 (MGU)" src="https://img.shields.io/badge/iDrive-7%20(MGU)-1c69d4?style=flat-square">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-30d158?style=flat-square">
  <img alt="Installed from the car" src="https://img.shields.io/badge/install-from%20the%20car-ff9f0a?style=flat-square">
  <a href="https://github.com/robertnisipeanu/mgu-store"><img alt="Needs mgu-store" src="https://img.shields.io/badge/needs-mgu--store-8e8e93?style=flat-square"></a>
</p>

Apps that run on your BMW's own iDrive 7 head unit. You install and update them from the car, through the community
[mgu-store](https://github.com/robertnisipeanu/mgu-store), and they appear in *All apps* next to BMW's.

**[Which app do I want?](#which-app-do-i-want)** · **[Install](#install)** · **[What each app can change](#what-each-app-can-change-on-your-car)** · **[For developers](#for-developers)**

## Which app do I want?

| | I want to... | App |
|:-:|---|---|
| <img src="apps/aref_carlyrics/icon.png" width="36" alt=""> | see lyrics that follow the song, without Spotify | [Car Lyrics](#car-lyrics) |
| <img src="apps/aref_eta/icon.png" width="36" alt=""> | see Apple Maps' arrival time and my music on the instrument cluster | [ETA Bar](#eta-bar) |
| <img src="apps/aref_themes/icon.png" width="36" alt=""> | have Sport redraw the cluster with a full theme, and switch to and from Comfort without gaps | [Sport Themes](#sport-themes) |
| <img src="apps/aref_ambient/icon.png" width="36" alt=""> | set any ambient light color, or have it follow the driving mode | [Cabin Light](#cabin-light) |
| <img src="apps/aref_startclimate/icon.png" width="36" alt=""> | get into a warm car after a remote start | [Start Climate](#start-climate) |
| <img src="apps/aref_carwatch/icon.png" width="36" alt=""> | catch misfires and fault codes, and log my drives | [Car Watch](#car-watch) |
| <img src="apps/aref_hud/icon.png" width="36" alt=""> | know on the HUD when the engine is warm | [HUD](#hud) |
| <img src="apps/aref_carcare/icon.png" width="36" alt=""> | track my own oil changes, apart from BMW's reminders | [Car Care](#car-care) |
| <img src="apps/aref_tires/icon.png" width="36" alt=""> | find out why the tire monitor doesn't recognize my tires | [Tire Setup](#tire-setup) |
| <img src="apps/aref_apps/icon.png" width="36" alt=""> | see what's using the head unit's memory, and close it | [App Manager](#app-manager) |
| <img src="docs/readme/icon-hub.png" width="36" alt=""> | run several of these without slowing the head unit down | [Car Hub](#car-hub) |

> [!TIP]
> Want more than one of ETA Bar, HUD, Start Climate, Car Watch and Cabin Light? Install **Car Hub** instead of the
> single apps. It has all five inside, and the head unit runs one app instead of five.

## The apps

### Car Hub

<img src="docs/readme/hub.png" width="720" alt="Car Hub: a tile for each app inside it">

One app with a tile for each app inside. Each keeps its own page and settings, but they share one process. On its own,
each app costs the head unit about 60 MB of memory.

- **Inside:** ETA Bar, HUD, Start Climate, Car Watch and Cabin Light.
- **Only in Car Hub:** [Leaving Check](#leaving-check-and-drive-replay), [Drive Replay](#leaving-check-and-drive-replay) and a test called [Touchpad](apps/aref_touchpad/README.md).
- **Remove the single apps** once you use Car Hub, so nothing runs twice.

### Sport Themes

A fork of **Cluster Themes** by [bimmer-lab](https://github.com/bimmer-lab/apps) and [alexpereap](https://github.com/alexpereap/pereaperformance-idrive7-apps): the full cluster themes (GT3, M, Sport, Rally, and more) are theirs, with a page on the center screen to pick them and set what each shows.

- **What it adds:** the switch between Comfort and Sport is one fade, in and out, together with ETA Bar, instead of dark gaps and pieces appearing one by one. Quick flicks of the drive mode settle right.
- **Beside the original:** it has its own id, takes the original's settings over once, and stays off while the original runs.

**Needs** the *Cluster renderer* tool. · [More about Sport Themes](apps/aref_themes/README.md)

### Car Lyrics

<img src="docs/readme/lyrics.png" width="720" alt="Car Lyrics: the album cover on the left, lyrics on the right with the sung words lit">

Full-screen lyrics that move with the song, for Apple Music over CarPlay, Bluetooth or USB. Your phone needs no extra app.

- The words light up as they're sung. The last word before an instrumental glows.
- Tap a line to jump the song there, if your phone allows it.
- Two layouts, several text sizes, and the line being sung on the HUD if you want it.

**Needs** internet in the car. Songs without synced lyrics on [LRCLIB](https://lrclib.net) show the cover instead. · [More about Car Lyrics](apps/aref_carlyrics/README.md)

### ETA Bar

<img src="docs/readme/eta.png" width="720" alt="An illustration of the cluster with the arrival time at the bottom and the music widget on the right">

Apple Maps' arrival time, time left and distance on the instrument cluster during a CarPlay route. BMW only shows these
for its own navigation.

- **Music widget:** the song, its cover and progress over the right gauge, in place of BMW's widget.
- **Steps aside** for BMW's pop-ups and messages, and for other apps' cluster themes.
- Four looks, and you can move and resize everything.

**Needs** the *Cluster renderer* tool from the Store. The picture is an illustration. · [More about ETA Bar](apps/aref_eta/README.md)

### Cabin Light

<img src="docs/readme/light.png" width="420" alt="Cabin Light's color page">

Any color on the ambient light, not just BMW's list.

- A look for each driving mode, animations, night dimming, and glow with the turn signals and open doors.
- **Music:** light that follows the song. This needs beat files you make on your own computer.

**Before you install:** remove any other ambient light app. Only one can control the lights. · [More about Cabin Light](apps/aref_ambient/README.md)

### Start Climate

<img src="docs/readme/climate.png" width="720" alt="Start Climate: warm-up temperature, both seats and the steering wheel">

Pick a warm-up temperature for remote starts. When you get in and the cabin was cold, the seats and steering wheel turn on
by themselves. If you start the car yourself, it leaves them alone.

**Needs** a car that already has remote start, and heated seats or wheel for those parts. · [More about Start Climate](apps/aref_startclimate/README.md)

### Car Watch

<img src="docs/readme/watch.png" width="720" alt="Misfires per cylinder for this drive">

A quiet logbook that starts with the car.

- **Misfires:** every one, by cylinder, with the rpm, speed, gear and load at that moment.
- **Faults:** what appeared, went active or cleared in the control units that answer, and when.
- **Drives:** distance, top speed, best 0-60, g-forces and temperatures.

It reads fault codes but can't clear them. It replaces Misfire Watch, Fault Watch and Drive Log. · [More about Car Watch](apps/aref_carwatch/README.md)

### HUD

<img src="docs/readme/hud.png" width="720" alt="HUD's page with an example of what it shows">

While the engine is cold, a rev bar on the head-up display with a lower redline that climbs as the oil warms, then
"Warmed up". When you're stopped, it can show Store installs, the network and the battery.

**Needs** a head-up display and the *Cluster renderer* tool. · [More about HUD](apps/aref_hud/README.md)

### Leaving Check and Drive Replay

<img src="docs/readme/leaving.png" width="720" alt="Leaving Check: a rear window is open, everything else is shut">

- <img src="docs/readme/icon-leaving.png" width="22" alt=""> **Leaving Check** looks at the windows, doors, sunroof, hood and trunk when you get out, and reports anything left open. [More](apps/aref_leaving/README.md)
- <img src="docs/readme/icon-replay.png" width="22" alt=""> **Drive Replay** records where you drove, your speed and g-forces, and sends the drive after you park. [More](apps/aref_replay/README.md)

**Both need a server of your own** to send to. Without one, Leaving Check only shows its page, and drives stay in the car. They're only in Car Hub.

### Car Care

<img src="docs/readme/care.png" width="720" alt="Car Care: each service item with how much is left">

Your own service intervals, counted by the car's odometer: oil, plugs, coils, fluids and filters. BMW's reminders aren't
touched, so a free service on a maintenance plan stays on schedule. · [More about Car Care](apps/aref_carcare/README.md)

### Tire Setup

<img src="docs/readme/tires.png" width="720" alt="Tire Setup: pressures, and why auto detect fails">

BMW's tire pressure monitor in plain English: why auto detect fails, what the car thinks is fitted, and when it was last
reset. It can also send the iDrive tire menu's own actions, once you allow changes in its settings. · [More about Tire Setup](apps/aref_tires/README.md)

### App Manager

<img src="docs/readme/apps.png" width="720" alt="App Manager: running apps by memory">

Every running app with its memory and CPU, biggest first, and a **Close** button for the Store's apps. BMW's own apps and
the Store are locked.

### Car Explorer

For people who build apps. It searches the head unit's catalog for the service behind a feature (climate, lights, GPS) and
shows what an app could read or set. · [More about Car Explorer](apps/aref_explorer/README.md)

<details>
<summary><b>Older apps, replaced by Car Watch</b></summary>
<br>

[Drive Log](apps/aref_drivelog/README.md), [Fault Watch](apps/aref_faultwatch/README.md) and [Misfire Watch](apps/aref_misfire/README.md) still install, but Car Watch does all three in one app. [How to move your history over](apps/aref_carwatch/README.md#moving-from-the-three-old-apps).

</details>

## Install

You need a BMW with an **iDrive 7** head unit (MGU), root access, and [mgu-store](https://github.com/robertnisipeanu/mgu-store).

1. In the Store, go to **Settings > Add source**, type `arefahmad/idrive7-apps`, and pick **Branch main**.
2. Pick an app and tap **Install**.
3. Restart the head unit once: **Settings > Restart head unit** in the Store.

Install and update while parked. New versions show up in the Store. Removing an app there removes its data too.

## What each app can change on your car

No app here codes a control unit, clears faults, or sends anything to the engine other than read requests.

| App | Reads | Can change |
|---|---|---|
| Car Watch, Car Care, Car Explorer | driving data, odometer, fault memory, misfire counters | nothing |
| Leaving Check, Drive Replay | doors, windows, position, speed | nothing |
| Car Lyrics | the song playing | the song's position, when you tap a line. Draws on the HUD if you turn that on |
| ETA Bar, HUD | route, song, driving data | nothing in the car. They draw on the cluster and HUD |
| Sport Themes | driving mode, speed, rpm, temperatures, tyre data, the engine unit's boost and fuel (read requests) | nothing in the car. It draws on the cluster, and moves ETA Bar's map to the HUD in Sport |
| Start Climate | cabin temperature, car state | climate temperature, seat and wheel heat. Only while stopped |
| Cabin Light | driving mode, doors, turn signals | the ambient light. Its optional exterior light effects are for private property only |
| Tire Setup | tire monitor | the same settings as BMW's tire menu. Only parked, and only after you allow it |
| App Manager | running apps | closes a Store app when you tell it to |

**Privacy.** No accounts and no tracking. Car Lyrics and ETA Bar's music widget look songs up on LRCLIB (lyrics) and Apple's iTunes Search
(covers). Drive Replay's locations go only to the server you set up.

## Has it been tested?

On one car: a 2021 M440i (G22). Other models may send different signals, so something may be missing or wrong on yours.
Leaving Check, Drive Replay and Touchpad are the newest and still need time on the road. The pictures here are drawn on a
PC with made-up data.

If something doesn't work, [open an issue](https://github.com/arefahmad/idrive7-apps/issues/new/choose) with your model, year, and a photo or the app's log.

## For developers

<details>
<summary><b>How the repository is laid out</b></summary>
<br>

- `apps/<id>/`: one app: `app.json` (manifest, screens, settings, signals), `main.js`, `icon.png` and its modules.
- `kit/`: the MGU App Kit from [nickgcode/idrive7-apps](https://github.com/nickgcode/idrive7-apps), itself from
  [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT, `kit/LICENSE.*`), with additions.
- `test/`: plain Node tests: `for f in test/*.test.js; do node $f; done`.
- `tools/screens.js`: draws the apps' screens on a PC into `docs/screenshots/`. `tools/readme_images.py` frames them for this page.
- `tools/carsim/`: a car simulator that runs the built apps against stand-ins for BMW's software.
- The car runs **Node 8**: no `?.`, `??`, object spread, `import` or class fields.
- Bump an app's `version` in `app.json` whenever what it installs changes, its share of `kit/` included.
- Never commit `oap-sdk/` or a built package. No BMW code or SDK is in this repository.

Ideas and what they wait on are in [ROADMAP.md](ROADMAP.md).

</details>

## Credits

Built on the work of [cauliflowermossgrape](https://github.com/cauliflowermossgrape/idrive7-apps) (the kit, the diagnostic
link, Cabin Light's light driver), [nickgcode](https://github.com/nickgcode/idrive7-apps) (the kit as used here, the lyrics
client) and [robertnisipeanu](https://github.com/robertnisipeanu/mgu-store) (the Store and the Cluster renderer).

Unofficial. Not made, endorsed or supported by BMW or the Store's author. Use at your own risk, and keep your eyes on the road.

MIT license ([LICENSE](LICENSE)). Bundled third-party code keeps its own: `kit/`, `apps/aref_carlyrics/LICENSE`, `apps/aref_ambient/LICENSE`.
