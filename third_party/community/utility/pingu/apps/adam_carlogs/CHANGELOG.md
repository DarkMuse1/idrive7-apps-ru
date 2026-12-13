# Car Logs changelog

## 0.2.0 (2026-12-09)

- Collects the evidence to tell why the head unit restarts instead of sleeping (helper adam-carlogs-d 0.2.0): the
  shutdown records the car already writes (mgu-deploy's last-shutdown and safe-mode files, mgu-render's hmi-shutdown,
  hmi-boot and status, waze-on-cluster's shutdown marks, boot-recovery and its kept shutdown journals and /run ring,
  recmgr's and crashhandler's restartInfo.xml), every app's logs and settings (not just M Track, Shift Lights and
  Engine Vitals), every Store tool's logs, local conf and status (never mgu-updater's or mgu-uplink's conf, sources,
  credentials or state), pstore and the updater's /tmp log.
- New sections: when each tool and app was installed or last changed (version folders, current, the apps' folders,
  mgu-deploy's drop-ins and snapshots), the reset reason from the kernel command line (ABL.reset, bootmode), the boot
  time, /var/opt's ext4 error counters, watchdogs, /proc/mounts, the wakeup sources (never /sys/power/wakeup_count, a
  read of it can block), the shutdown units' state, the kernel's filesystem and reset lines, and var-opt-ro.service's
  unit file whole (it was cut at 40 lines). pidof also looks for cluster-render-idrive7.
- More redaction on top of RideTube's: Wi-Fi passwords and SSIDs, GitHub tokens and device codes, cookies, session
  ids, coordinates and street addresses; settings files are masked by key at any depth.
- Caps: every new file at its newest 512 KiB, settings and status files whole up to 64 KiB (named and left out when
  larger), the shutdown records first so a full archive still has them; our own apps keep 4 MiB, the archive 24 MiB.
- A missing, unreadable or linked file is named in commands.txt and never stops the capture.
- The collector now differs from RideTube Plus 0.6.73's by design (carlogs.js's file list, sections and collect, plus
  the new evidence.js); the daemon, the server and the safeguards are still RideTube's, byte for byte.

## 0.1.0 (2026-12-06)

- New app: Collect logs for Claude as its own app, so it works with RideTube Plus not installed (the head-unit sleep
  problem it is for predates RideTube). Park, press Collect, scan the QR code with the phone on the car's Wi-Fi
  hotspot, download one .tar.gz; the car deletes it after the download or 10 minutes.
- New helper adam-carlogs-d 0.1.0 (a root tool the Store installs with the app): socket-activated, one process per
  connection of the app (systemd Accept=yes), so idle there is no process, no timer and nothing on the network. Only
  the Car Logs app's uid (the kernel's, through systemd, against MainApp's registry) may use it. The collection and
  the one-shot share are RideTube Plus's carlogs.js (service 0.5.81), copied byte for byte: read-only, redacted,
  capped, the file in RAM only, a one-shot token, one firewall rule (tag adam-carlogs-d, port 8473) only while served.
