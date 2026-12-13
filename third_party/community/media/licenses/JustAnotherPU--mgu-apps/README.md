<div align="center">

<img src="docs/media/sysmon.png" alt="iDrive Monitor on a quiet head unit: CPU, free memory, the apps' memory, swap and the graphics clock" width="820">

<sub>iDrive Monitor on a quiet head unit. All three screenshots are drawn offline by the head unit's renderer, with demo values.</sub>

# mgu-apps

**Apps and shared tools for the BMW iDrive 7 head unit (MGU), installed from the MGU Store.**<br>
A load monitor, a WireGuard tunnel home and the Node.js 22 that Moonride and RideTube run on.

[![BMW iDrive 7 (MGU)](https://img.shields.io/badge/BMW-iDrive%207%20%28MGU%29-1C69D4)](#requirements)
[![MGU Store](https://img.shields.io/badge/install-MGU%20Store-555555)](#install)
[![MIT licence](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[Install](#install) · [Settings](#settings) · [Known limits](#known-limits) · [Guide](docs/GUIDE.md) · [Development](docs/DEVELOPMENT.md) · [Projects](https://everythingpatched.com/projects/)

</div>

> [!IMPORTANT]
> mgu-apps is free and not for commercial use. Please don't sell it, charge for installing it, or bundle it in a paid product.

> [!WARNING]
> Independent project, not affiliated with or endorsed by BMW, Tailscale Inc., the WireGuard project or the OpenJS Foundation. The wireproxy package is an unofficial build of an open-source client. WireGuard is a registered trademark of Jason A. Donenfeld. Use at your own risk.

The tools live only here, so the Store never sees the same tool id from two sources. Moonride and RideTube require `jap-node22` from this source. Moonride, RideTube and RideWatch use these tools. All three are on the [Everything Patched projects page](https://everythingpatched.com/projects/).

| | |
|---|---|
| ![iDrive Monitor when the head unit runs short](docs/media/sysmon-short.png) | ![iDrive Monitor in the Night Amber theme](docs/media/sysmon-amber.png) |
| When the iDrive runs short: the values over a limit change colour and the last alert stays on the page. | The Night Amber colour theme. |

## Features

| Package | What you get |
| --- | --- |
| **iDrive Monitor** (`jap_sysmon`) | The head unit's CPU, memory and graphics load, with a pop-up when it runs short |
| **wireproxy** (`jap-wireproxy`) | The car's tunnel home. A client for the WireGuard® protocol to your own server, through a local SOCKS5 proxy, tuned for the car's 5G uplink. Your traffic goes from the car to your server and nowhere else |
| **Node.js 22** (`jap-node22`) | The Node runtime that the background services of Moonride and RideTube run on |

Why wireproxy rather than a hosted mesh VPN, with the numbers measured on the car: [docs/GUIDE.md](docs/GUIDE.md#wireproxy).

## Requirements

- A BMW with iDrive 7 (MGU, `ID7`) and the [MGU Store](https://github.com/robertnisipeanu/mgu-store) installed.
- From the Store's own source: the renderer `mgu-render` 0.6.11 or newer, `mgu-deploy` 0.7.0 (for the tools) and, for wireproxy, `mgu-uplink` with an internet connection.
- From the Store's default `cauliflowermossgrape/idrive7-apps` source: the controller gate `mgu-inputgate` (for iDrive Monitor).
- The Store installs requirements first; keep those sources in the Store, or the install stops with a missing requirement.

## Install

1. In the MGU Store, add the source `JustAnotherPU/mgu-apps`.
2. Pick **Releases** (type only `owner/repo`: the Store refuses a `:releases` at the end; it is the `catalog` release of this repository).
3. Install iDrive Monitor or wireproxy. You don't need to install Node.js 22 yourself: the Store installs it when an app needs it.
4. For wireproxy, write `/var/opt/jap-wireproxy/conf/wireproxy.conf` (and `settings`) as root. Until then it does nothing, and says so in `systemctl status jap-wireproxy`.

The packages are prebuilt. The BMW SDK module is not in them: the head unit makes it from an app already on the car.

## Settings

| Setting | Values |
| --- | --- |
| Pop-up when the iDrive is short of resources | On by default (iDrive Monitor) |
| Colour theme | M Tricolour (default), M Red, Ice White or Night Amber |
| Test pop-up | A button on the page that shows the pop-up once |
| `HOME_SSID` | wireproxy: your home Wi-Fi, where it uses a LAN endpoint |
| `ENDPOINT` | wireproxy: the endpoint elsewhere, resolved by DNS over HTTPS |

Every wireproxy setting and the head-unit rules: [tools/jap-wireproxy/README.md](tools/jap-wireproxy/README.md).

## Tested on

| | |
|---|---|
| Car | BMW X5 xDrive45e (G05), iDrive 7 (MGU, ID7 HMI), firmware P18_23w44.2-1-3 |

One car only so far. Reports from other cars are welcome in the issues.

## Known limits

- iDrive Monitor's thresholds are fixed. They were chosen on one car ([thresholds](docs/GUIDE.md#idrive-monitor)).
- The graphics clock is shown but never alerted on, because the GPU never idles on this unit.
- Tailscale's upload was faster than wireproxy's in most 5G runs.
- wireproxy needs a WireGuard server you can reach from the internet.
- wireproxy refuses a proxy that is not on the loopback and a `[TCPServerTunnel]`.

## Development

Repository layout, build, tests and releasing: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Credits

- [wireproxy](https://github.com/whyvl/wireproxy) and wireguard-go, built here as an unofficial package.
- The app kit in `kit/` comes from cauliflowermossgrape's idrive7-apps.

## License

MIT, Copyright (c) 2026 JustAnotherPU ([LICENSE](LICENSE)), except:

- `tools/jap-wireproxy/runas` (`jap-runas`, shipped in `jap-wireproxy`) and `tools/jap-node22/set-loader.js`: GPL-3.0-or-later ([tools/jap-wireproxy/runas/COPYING](tools/jap-wireproxy/runas/COPYING)).
- The app kit in `kit/` (MIT), wireproxy (ISC), wireguard-go (MIT) and Node.js (MIT and others): see [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES). Each tool package carries the licences of what it ships; the wireproxy package has the full texts of its Go modules in `files/LICENSES.txt`.

The code stays under the MIT licence (with the exceptions above). The request at the top, no commercial use, is the author's wish and separate from the licence.

