#!/bin/sh
# Apply the adapter to this one unmodified ELF, not to the systemd unit or
# ExecStartPre/Post helpers. Its constructor removes LD_PRELOAD before children
# are exec'd; the forked privileged helper retains the already loaded adapter.
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
LD_PRELOAD="$HERE/librecorder-discovery.so" exec "$HERE/mgu-drplay" "$@"
