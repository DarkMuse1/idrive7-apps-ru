<div align="center">

<img src="docs/media/doorbell.gif" alt="The doorbell pop-up over the car's menu, a quick reply, then the microphone button, on the iDrive screen" width="820">

# RideWatch

**Your home cameras on your BMW's centre screen while the car is parked.**<br>
UniFi Protect or any RTSP camera on BMW iDrive 7 (MGU), through a small server at home.

[![BMW iDrive 7 (MGU)](https://img.shields.io/badge/BMW-iDrive%207%20%28MGU%29-1C69D4)](#requirements)
[![MGU Store](https://img.shields.io/badge/install-MGU%20Store-555555)](#install)
[![UniFi Protect or RTSP](https://img.shields.io/badge/cameras-UniFi%20Protect%20%7C%20RTSP-555555)](#features)
[![GPL-3.0 licence](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)

[Install](#install) · [Settings](#settings) · [Known limits](#known-limits) · [Guide](docs/GUIDE.md) · [Changelog](CHANGELOG.md) · [Write-up](https://everythingpatched.com/posts/ridewatch/)

<sub>Captured on the car with a demo server. The camera pictures are made up, and Talk has not played a sound in a car yet.</sub>

</div>

> [!IMPORTANT]
> RideWatch is free and not for commercial use. Please don't sell it, charge for installing it, or bundle it in a paid product.

> [!WARNING]
> **Use at your own risk.** RideWatch is an independent project, not affiliated with or endorsed by BMW or Ubiquiti;
> their names are their owners' trademarks and are used only to say what RideWatch works with. By default it shows
> the cameras only while the car is parked. See [Driving](docs/GUIDE.md#driving) and [No warranty](docs/GUIDE.md#no-warranty).

> [!NOTE]
> The Store still installs 0.3.2. Versions 0.3.3 to 0.5.5 are in the source only, until 0.5.5 has run on a car.

RideWatch runs on BMW iDrive 7 (MGU). One camera fills the left of the screen and the others sit live in a pane on
the right. When something happens (a ring at the door, a person, a car, an animal, a parcel), that camera takes the
big picture. A small server at home reads the cameras over RTSPS and composes them into one H.264 stream at the
size of the car's screen. The car reaches it through a tunnel: WireGuard or Tailscale.

| | |
|---|---|
| ![The live view on the car's screen](docs/media/live.jpg) | ![The What happened tab](docs/media/past.jpg) |
| The live view: one camera big, the others beside it | What happened: tap a row to play its clip |

<sub>A mock-up of the app's screen with made-up camera pictures.</sub>

## Features

| Area | What you get |
| --- | --- |
| Live view | One camera big on the left, the others live in a pane on the right |
| The big picture | The camera with the latest ring or detection; roles for door, garage, day and night |
| What happened | The last few days of detections; tap one to play its clip from Protect |
| Detections | From Protect every 3 seconds, or from Home Assistant |
| Doorbell | A pop-up over any app when it rings, while parked; optional quick replies and Open |
| Setup page | Sign in to Protect once and every camera appears (server 0.5.0, still Unreleased) |
| Any RTSP camera | Live view only, next to the Protect cameras or with no Protect at all |

Details: [Protect](docs/GUIDE.md#unifi-protect-plug-and-play-for-your-cameras), [Doorbell](docs/GUIDE.md#doorbell), [Any RTSP camera](docs/GUIDE.md#any-rtsp-camera), [Camera roles](docs/GUIDE.md#camera-roles).

## Requirements

- An iDrive 7 car (MGU, ID7 HMI) with the [MGU Store](https://github.com/robertnisipeanu/mgu-store), mgu-render
  (0.6.8 or newer) and mgu-uplink.
- A UniFi Protect console (UniFi OS) with your cameras, or any RTSP cameras.
- A Linux machine at home that stays on (Debian or Ubuntu, Python 3.7 or newer, ffmpeg with libx264). It encodes
  one 1920 x 720 stream per car.
- A tunnel on the car: `jap-wireproxy` (WireGuard) or IterioDev's Tailscale. One is enough.
- For detections and clips: a View Only Protect user, or Home Assistant.

All the details: [What you need](docs/GUIDE.md#what-you-need).

## Install

1. On the Linux machine, in a checkout of this repository: `sudo bash server/install.sh`. The stream listens on
   TCP port 18640.
2. Set up the cameras with `sudo ridewatch-setup` ([the setup page](docs/GUIDE.md#use-the-setup-page)), or
   [in the terminal](docs/GUIDE.md#use-the-terminal).
3. In the MGU Store, open Sources, add `JustAnotherPU/ridewatch` and pick the Releases channel. Type only
   `owner/repo`: the Store refuses a `:releases` at the end.
4. Add `JustAnotherPU/mgu-apps` on Releases too, for Node.js 22 (`jap-node22`) and `jap-wireproxy`.
5. Install RideWatch, with its service `jap-ridewatch`. Set up the tunnel ([steps](docs/GUIDE.md#install-on-the-car)).
6. In RideWatch's Settings, set Server IP, then [pair the car](docs/GUIDE.md#pair-the-car) by QR code or
   with `configure.py --add-car`.

## Settings

On the car (RideWatch, Settings):

| Setting | |
|---|---|
| Parked only | On by default. See [Driving](docs/GUIDE.md#driving) |
| Server IP | The RideWatch server's IPv4 address. There is no default |
| Server port | 18640, the server's default |
| SOCKS5 proxy port | 1065 (the default) is `jap-wireproxy`, on 127.0.0.1 |
| Second SOCKS5 proxy port | Tried when the first fails. 1055 (the default) is IterioDev's Tailscale, on 127.0.0.2. 0: none |
| Latitude, Longitude | To the nearest 5 degrees, only to switch to the night camera between sunset and sunrise |

The server's `cams.json`, the camera roles and `homeSsid`: [Settings](docs/GUIDE.md#settings).

## Tested on

| | |
|---|---|
| Car | A BMW with iDrive 7 (MGU) |
| Cameras | UniFi Protect on a UniFi console |
| Server | Debian 12 |

Reports from other cars and consoles are welcome in the issues.

## Known limits

- iDrive 7 (ID7) only, measured from one car. CPU and decode times on the head unit are not measured yet.
- Protect's API is private and changes between versions. The event list was tested only against a fake Protect.
- A camera with RTSPS off is left out.
- A clip is exported from Protect (HEVC) and re-encoded to H.264, so it takes a few seconds to start.
- One server stream per car; each car costs one encoder on the server.
- Popups and the reversing camera cover the video.
- Talk and listen: planned, not shipped.

Details: [docs/GUIDE.md](docs/GUIDE.md#known-limits).

## Security

- Keep port 18640 off the internet: the stream is not encrypted outside the tunnel.
- Compare the setup page's certificate fingerprint with the terminal's before you type the code.
- If your script unlocks on `DOORBELL_OPEN`, anyone at the parked car's screen can open the door with two taps.

More: [Security](docs/GUIDE.md#security).

To uninstall: [steps](docs/GUIDE.md#uninstall).

## Development

Repository layout, building, tests and releasing: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Credits

- robertnisipeanu's [MGU Store](https://github.com/robertnisipeanu/mgu-store), which installs RideWatch on the car.
- The decoder's core files come from robertnisipeanu's [idrive-apps](https://github.com/robertnisipeanu/idrive-apps) (waze-on-cluster).
- The app kit comes from [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT).
- IterioDev's Tailscale, from [IterioDev/car-apps](https://github.com/IterioDev/car-apps), is the second tunnel.

## License

GPL-3.0-or-later ([LICENSE](LICENSE)). Copyright (C) 2026 JustAnotherPU. Third-party components and their licences
are listed in [`THIRD_PARTY_LICENSES/`](THIRD_PARTY_LICENSES).

The code stays under GPL-3.0-or-later. Keeping it free and non-commercial is the author's wish, separate from the licence.

