# Recorder registration compatibility

This local Easy Bimmer extension discovers the installed Drive Recorder from the
actual MainApp registration and package metadata. The upstream IterioDev
`mgu-drplay` and `mgu-driverec-rx` binaries remain unchanged.

## Build

On x86-64 Linux, run `sh native/build.sh` from the player directory. GCC, libc
development headers, binutils and POSIX shell are required. The script builds
`recorder-discovery` and `librecorder-discovery.so`, and rejects GLIBC symbol
requirements newer than 2.17. `old-abi.c` and the explicit dlsym symbol version
avoid linking the build host's newer but ABI-equivalent entry points.

The checked build used GCC 13.3 on Ubuntu 24.04. Both outputs require at most
GLIBC 2.14. This is a symbol-version check, not a head-unit acceptance test.
The adapter explicitly records libdl.so.2 as the provider of
dlsym@GLIBC_2.2.5 because that symbol belongs to libdl on older glibc. A temporary
link-only stub supplies that metadata when building on a newer host. The stub
is deleted after linking and must NEVER be installed or distributed. The
target loads its actual system libdl.so.2. Both the DSO dependency and the
symbol's version-need provider matter; a forced dependency alone is insufficient.

## Discovery contract

`recorder-discovery list` prints a JSON array with appId, uid, managerUid,
registryFile, home, packageFile and storageCapable. `list-storage` filters the
same records by the storage dependency. `resolve UID` prints the actual unique
registration pathname, or exits 1 if none or multiple match. Invalid usage or
an internal allocation error exits 2. Missing/malformed records are skipped.

The default MainApp configs are `/usr/lib/oap-mainapp/config/base.json` and
`/usr/lib/oap-mainapp21/config/base.json`. Only mainAppUids[0] is the front MainApp;
other entries are not scanned. The default OAP root is `/var/opt/public/oap`.
Fixtures can override these with EB_DR_MAINAPP_CONFIGS (colon-separated) and
EB_DR_OAP_ROOT. Registrations are read fresh for every discovery request.

An installed package must agree with the registration basename (and appId when
present), and have author IterioDev, productName Drive Recorder and an
iteriodev-drplay dependency. The optional storage dependency determines
storageCapable. No alias suffix or recorder application-name regex is assumed.
Duplicate copies of the same installed UID/app ID are returned once.

## Native adapter scope

The launcher scopes LD_PRELOAD to mgu-drplay only. The constructor immediately
removes LD_PRELOAD from the environment, including failure paths. Hooks activate
only for an executable named mgu-drplay. A MAP_SHARED anonymous word is created
before the player's existing fork and stores only an observed SO_PEERCRED UID.
The getsockopt result and credentials are never changed.

Only a read-only open of the player's original canonical registration path is
redirected to an existing matching registration. Initially, a valid canonical
registration is preferred, then a unique candidate. After real peer credentials
are observed, the actual peer UID selects the registration. Missing or ambiguous
matches fall back to the original open. No registration is synthesized, no peer
check is removed, and the original ELF is not patched.

The original player has one active control client and may replace it when another
client connects. Its helper timeout, busy-copy state and cached UID behavior are
unchanged. This adapter does not provide simultaneous playback sessions or change
receiver/storage paths. The implementation is tied to the audited 1.2.6 player's
open/getsockopt/fork call order and must be reviewed when that binary changes.

## Local checks

Run the Python tests in research/recorder-discovery-20261229/native under Linux.
test_cli.py creates isolated registry/package fixtures. test_adapter.py compiles
and runs a tiny fixture executable named mgu-drplay; it does not execute the
upstream binary. The parent integration test separately exercises the original
ELF inside private mount/network namespaces. Vehicle acceptance remains separate.

## License

These new source files are MIT licensed; see LICENSE. This grant applies only to
this compatibility extension. Upstream files retain their original authors and
licenses.
