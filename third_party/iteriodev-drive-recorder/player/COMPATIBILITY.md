# Installed recorder discovery

Local package 1.2.7 adds installation discovery for the Easy Bimmer recorder
bundle. The Store and the upstream `mgu-drplay`, `mgu-driverec-rx` and `hmictl`
executables are unchanged. The author of those executables is IterioDev.
The player executable is from upstream package 1.2.6; its protocol reports 1.2.5.

`recorder-discovery` reads the installed MainApp configuration and its actual
application registrations. It matches each registration's `userId` and app ID
to the installed package's name, author, product name and player dependency.
It does not assume a `next` suffix or a MainApp UID of 12201. Both MainApp
configuration locations used by ID7 and ID8 are considered.

Commands:

- `recorder-discovery list`: all registered recorder packages.
- `recorder-discovery list-storage`: recorder packages with our storage dependency.
- `recorder-discovery resolve UID`: the matching real registration pathname.

`launch-player.sh` loads the compatibility library into this player only. It
observes the real Unix socket peer credentials and directs the player's existing
registration lookup to that peer's actual registration. It does not change peer
credentials, write registrations, create global aliases or replace the player's
UID comparison. The forked root helper shares the peer context; executed child
programs do not inherit `LD_PRELOAD`.

The upstream player still supports one active control client. Its existing UID
cache and refresh behavior are retained. A new UID after reinstallation causes
a fresh registration lookup. Do not interpret this as an immediate revocation
mechanism for an already connected process. Copy-to-USB behavior and the native
refresh restrictions during copying also remain upstream behavior.

Storage 0.1.2 uses the same discovery command, reconciles every five seconds and
provides separate endpoints under `apps/UID` in its existing private RAM mount.
The snapshot lease remains shared across copies. For one storage installation,
legacy endpoints remain available for the previous app; with multiple storage
installations only the per-UID endpoints are available. No archive is deleted
by registration reconciliation. Existing storage UID and filesystem constraints
are retained; this change does not establish support for additional HU models.

Autostart reads each discovered copy's own preference. It starts at most one
enabled copy: a storage-capable copy first, then an explicitly enabled copy,
then a stable app-ID/UID order. This selection policy is local to this bundle;
preferences are not rewritten. USB requests use a per-UID flag, with support
for the author's legacy flag when its owner is currently registered.

Build the two compatibility binaries with `sh native/build.sh` on Linux x86-64.
Only the native compatibility sources use LICENSE.compatibility; all upstream
notices and licenses remain in force. Re-audit the adapter when updating the
upstream player: it depends on this binary's lookup path and helper lifecycle.
