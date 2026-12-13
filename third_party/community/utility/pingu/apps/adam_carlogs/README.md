<img src="icon.png" width="70" alt="Car Logs icon">

# Car Logs for iDrive 7

Collect the car's logs into one file and download it once to your phone over the car's own Wi-Fi hotspot, with no
SSH and no laptop: park, press **Collect**, scan the QR code with the phone (on the car's hotspot), save the file,
send it to Claude. The car deletes its copy after the one download, or after 10 minutes.

It is RideTube Plus's "Collect logs for Claude" as an app of its own, so it works without RideTube Plus installed
(the head unit not going to sleep after Store updates happened before RideTube was ever installed, so the evidence
must not depend on it).

## What it collects

What `tools/car-logs.sh` reads over root SSH: cluster-render's status, log, guard, settings and version, the
adam_ apps' logs and settings, the Store's logs (never its settings or tokens), mgu-deploy's state, the journal, the
processes, and the head-unit sleep sections (boot id, uptime, suspend counters, files open on /var/opt, app and
renderer starts and stops, kernel power lines, lifecycle units). Read-only: nothing on the car changes but the one
file on /run (RAM) and, while it is offered, one firewall rule. Tokens, public addresses, the VIN, e-mail addresses,
URL paths and MAC addresses are removed first. Each file is capped at its newest 4 MiB, all files at 24 MiB.

0.2.0 adds what it takes to tell how each stop of the head unit ended and what the Store changed:

- the shutdown records: `/var/opt/mgu-deploy/{last-shutdown,safe-mode-count,safe-mode-crashes,restart-requested,safe-mode}`,
  `/var/opt/mgu-render/{hmi-shutdown,hmi-boot,status.json}`, `/var/opt/waze-on-cluster/{shutdown,shutdown-aapd,boot-recovery.json}`,
  recmgr's and crashhandler's `restartInfo.xml`, `/run/mgu-render/trace.log` (listed first, so a full archive keeps them);
- waze-on-cluster's kept journals (newest first) and its `/run` journal ring;
- every app's `*.log`, `*.log.1` and settings files from its own folder (settings only while the Store's folder is
  known, never the Store's own); every Store tool's `log/*.log*`, `<id>.local.conf` and `status.json` (from
  mgu-updater and mgu-uplink their logs only); pstore; `/tmp/mgu-updater.log`;
- sections: when each tool and app was installed or last changed, the reset reason (`ABL.reset=`, `bootmode=`), boot
  time, /var/opt's ext4 error counters, watchdogs, `/proc/mounts`, wakeup sources, the shutdown units' state, the
  kernel's filesystem and reset lines, and `var-opt-ro.service` whole.

Each new file keeps its newest 512 KiB (settings and status files whole, up to 64 KiB). On top of the redaction above,
0.2.0 masks Wi-Fi passwords and SSIDs, GitHub tokens, cookies, session ids, coordinates and street addresses.

## How it works

The Store installs a small root helper with the app: **adam-carlogs-d** (`native/adam-carlogs-d`). Idle it is not
running at all: systemd holds its socket (`/run/adam-carlogs-d/ctl.sock`) and starts one helper process when the app
connects. The helper checks the caller is the Car Logs app's uid, collects, serves the file on port 8473 of the
hotspot address with a one-shot token in the QR code, and exits when the share is over or the app goes. Details and
the idle footprint: [native/adam-carlogs-d/README.md](../../native/adam-carlogs-d/README.md).

## Screens

- **Collect** asks first ("Read-only: nothing on the car changes", "Park first, then press Collect").
- **Collecting...** (up to about 2 minutes). **Turn off** stops it.
- The **QR code** with three steps and the address, "turns off by itself in N min". Without the hotspot on:
  "Waiting for the car's Wi-Fi hotspot".
- **Downloaded**: the file is gone from the car.
- **Could not collect the logs: ...** with the helper's reason.
- **The Car Logs helper is not running yet**: right after the install its socket starts only with the next start
  of the head unit. Restart the head unit once (Store > Settings > Restart head unit, then wait 2 minutes); a car
  sleep does not start it. Still there after that: remove Car Logs in the Store and install it again.

## Status

0.1.0 and 0.2.0 have run only in tests (Node 8 unit tests with the real helper under a systemd-like harness, the
0.2.0 collector on a fake head-unit tree, and the systemd socket proof on a Linux VM). What only the car can prove:

- that the car's systemd names a connection's helper `<n>-<pid>-<uid>` (if not, Collect says "the helper could not
  tell which app asked": it fails closed);
- that recmgr accepts the helper's per-connection exit, and the socket is up after the head-unit restart
  (Store > Settings > Restart head unit) that follows the install;
- that the app (group tm_oap_app) may connect;
- that the phone reaches port 8473 through the rule, and the after-checks in
  [docs/CAR-DAY-SAFETY.md](../../docs/CAR-DAY-SAFETY.md) come back clean;
- (0.2.0) that the new files are where the upstream code puts them and readable by root, that debugfs's
  wakeup_sources is readable, that the redaction catches what the car's real journals hold, and the archive's real
  size and capture time.

## Safety and kill switches

- **Turn off** on the page ends the share at once (file deleted, rule removed). Leaving the app or MainApp stopping
  it does the same: the helper ends with the connection.
- The share ends by itself after one download or 10 minutes.
- Store > Car Logs > **Remove**, then the helper (adam-carlogs-d), removes everything; nothing is left on /var/opt.
- There is no parked check in the app (a gear signal that never arrives would block Collect for good); park first.

## Follow-up

RideTube Plus's own "Collect logs for Claude" entry stays until a later RideTube Plus release removes it. Since 0.2.0
the helper's collector differs from RideTube's by design; the daemon, the server and the safeguards are still shared
by copy, and `test/adam_carlogs/sync.test.js` fails when those drift.

## Licence

GPL-3.0-or-later (`LICENSE`, `NOTICE`): it carries RideTube Plus's code.
