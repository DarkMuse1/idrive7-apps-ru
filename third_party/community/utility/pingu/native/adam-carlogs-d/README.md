# adam-carlogs-d: Car Logs' helper

The root side of the Car Logs app (`apps/adam_carlogs`): it collects the car's logs read-only into one .tar.gz on
/run and serves that file once to a phone on the car's own Wi-Fi hotspot. Node 8, the car's own `/usr/bin/node`.
A Store tool (`component.json`, no build step), installed with the app (the app's `requires` in `mgu-repo.json`).

## How it runs: socket activation, one process per connection

- `adam-carlogs-d.socket` (the only enabled unit, `sockets.target`): systemd listens on
  `/run/adam-carlogs-d/ctl.sock` (0660 root:tm_oap_app, folder 0755), `Accept=yes`, `MaxConnections=1`.
- `adam-carlogs-d@.service`: for each connection systemd starts `node carlogsd.js %i` as root with the connection as
  stdin and stdout. The process lives while the app's connection is open and exits once the share is over (off, done
  or error) or the app goes. No `Restart=`, no `[Install]`, no `RuntimeDirectory=` (that would remove the socket's
  folder when an instance stops). A second connection while one is open is closed by systemd at once.
- After a fresh install the socket starts at the next start of the head unit (mgu-deploy starts an enabled socket
  only once recmgr has loaded its entries). Until then the app says "The Car Logs helper is not running yet".

## Protocol

JSON lines of at most 4096 bytes on the connection. The app: `{"cmd":"collect"}` (sent at connect), `{"cmd":"off"}`,
`{"cmd":"state"}`. The helper: RideTube Plus's carlogs.js events, `{"ev":"carlogs","state":"collecting"}`,
`{"ev":"carlogs","state":"ready","url":"http://<hotspot ip>:8473/#<32 hex>"|null,"expires":s,"size":n,"files":n}`,
`{"ev":"carlogs","state":"done"}`, `{"ev":"carlogs","state":"off"}`, `{"ev":"carlogs","state":"error","error":"..."}`.
The app closing the connection is off. No command within 10 s: off.

## Who may call it

1. The kernel knows the connecting process's uid (SO_PEERCRED).
2. systemd puts it in the instance name of an `Accept=yes` unix connection, `<n>-<pid>-<uid>`, and `%i` passes it as
   argv[2] (Node 8 cannot read SO_PEERCRED itself). Anything not of that form (an `<n>-unknown` from another
   namespace, empty, extra parts) is refused: "the helper could not tell which app asked".
3. It must equal the uid MainApp's registry gives `adam_carlogs` (`/var/opt/public/oap/oap_12201/data/apps/
   adam_carlogs.json`, `userId`), the registry trusted as RideTube's `regOk` (every part from `oap_12201` down no
   symlink, MainApp's or root's, not world-writable) and the uid as RideTube's `appUid` (a positive integer, at most
   60000, not MainApp's, inside MainApp's app uid ranges when they are known). Anything else: "only the Car Logs app
   may use this", logged to the journal as `refused uid X (Car Logs is uid Y|unknown)`, before any firewall call or
   file.

The HTTP server runs as that same app uid (no groups), and the file is handed to it 0400.

## Idle footprint

| What | Idle | Proved by |
|---|---|---|
| Processes | none (no helper process until the app connects; none after it exits) | `test/adam_carlogs/units.test.js` U1/U3 (no `Restart=`, no `[Install]`, only the socket enabled), `helper.test.js` H1/H5-H10 (the process exits on every way out, the collector's commands killed), the systemd proof on claudius-vm (job 12062036 `vm-systemd-proof.txt`: 0 processes before, 0 after the connection closed, no instance unit left) |
| Timers, polling | none (no `.timer` or `.path` unit; the share's own timers live only inside the per-connection process) | U1 (no timer or path unit in `systemd/`), U3 |
| Network | nothing listens (the socket is a unix socket on /run; port 8473 only while a share is served, then closed) | U2 (one `ListenStream`, under /run, no port, address or datagram), H1/H6/H9 (the port refused after), the systemd proof (TCP listeners unchanged) |
| /var/opt | nothing open (the file is on /run; the collector opens, reads and closes each log at once) | U4 (`logsDir` under /run), carlogs.js `readPlain` (RideTube's tests) |
| Standing pieces | systemd's listening unix socket `/run/adam-carlogs-d/ctl.sock` (tmpfs); the two unit files; the files under `/var/opt/adam-carlogs-d` (read only when a connection starts) | U1, U2 |

## The copies (shared with RideTube Plus)

The Store packs a tool only from files inside its own folder, so the code shared with RideTube Plus's service is
copied, byte for byte:

- `remote.js`, `LICENSE`: copies of `native/jap-ridetube-d/` (service 0.5.81).
- `carlogs.js`: a modified copy (Car Logs 0.2.0, Adam, 2026-12-09). The requires and consts, the daemon (`Share`), the
  server and the safeguard functions (`redact`, `readPlain`, `opened`, `realDirs`, `regOk`, `run`, `grepFile`,
  `openOnVarOpt`, `commands`, `tarHeader`, `writeTarGz`, `collectMain`) are RideTube's, byte for byte; the header, the
  file list, `sections`, `collect` and the exports differ by design, and `evidence.js` (new, by Adam) holds 0.2.0's
  additions: the shutdown records, journals, every app and tool, the installed, reset-reason, mounts and wakeup
  sections, and the extra redaction.
- `ytd.js`: only RideTube's `redactLog` (with its `ID_RE` and `crypto` lines), because carlogs.js requires `./ytd.js`.
- `carlogsd.js` copies `regOk` (carlogs.js) and `mainappRanges` with its consts (ytd.js).

`test/adam_carlogs/sync.test.js` fails when any shared part drifts. To refresh: copy the part the failing test
names from `native/jap-ridetube-d/` (never the whole carlogs.js: that drops 0.2.0's collector), run the tests, and bump this tool's version in
`component.json`, in `mgu-repo.json` (the app's `requires`) and in the app's CHANGELOG: a refresh is a new helper
version.

## Known limits

- Every app can connect to the socket (group tm_oap_app) and is then refused, but a hostile app connecting in a fast
  loop can trip systemd's trigger limit, which stops the socket until the next start of the head unit: Car Logs then
  says the helper is not running. Nothing else is affected.
- RideTube-specific titles and ids are not redacted here (the helper has no RideTube daemon to ask: `known` is
  empty); the generic redaction (tokens, addresses, VIN, e-mails, URL paths, video ids by context, MACs) still runs.
- The commands.txt header says `adam-carlogs-d 0.2.0 collect (Car Logs)` (0.1.0's said `jap-ridetube-d collect_logs`).

## Licence

GPL-3.0-or-later (`LICENSE`); see `apps/adam_carlogs/NOTICE`.
