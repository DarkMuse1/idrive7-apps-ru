#!/bin/sh
# SPDX-License-Identifier: MIT
set -eu
cd "$(dirname "$0")"
CC=${CC:-gcc}
CFLAGS='-std=c11 -O2 -Wall -Wextra -Werror -fstack-protector-strong -D_FORTIFY_SOURCE=2'
# glibc >= 2.34 moved dlsym into libc and its -ldl linker stub is empty.
# Bind the version need to the old provider, not only the old symbol version.
# This link-only stub is deleted and is NEVER installed or packaged.
LINKDIR=$(mktemp -d .link-XXXXXX)
trap 'rm -f "$LINKDIR/libdl.so.2"; rmdir "$LINKDIR"' EXIT HUP INT TERM
$CC -shared -fPIC -nostdlib libdl-link-stub.c -Wl,-soname,libdl.so.2,--version-script=libdl-link-stub.map -o "$LINKDIR/libdl.so.2"
$CC $CFLAGS -fPIC -shared discovery.c adapter.c -Wl,-z,relro,-z,now -L"$LINKDIR" -l:libdl.so.2 -o ../librecorder-discovery.so
$CC $CFLAGS discovery.c cli.c old-abi.c -Wl,--wrap=__libc_start_main,-z,relro,-z,now -o ../recorder-discovery
for binary in ../librecorder-discovery.so ../recorder-discovery; do
    readelf --version-info "$binary" | sed -n 's/.*Name: GLIBC_\([0-9.]*\).*/\1/p' | awk -F. '$1>2 || ($1==2 && $2>17) {bad=1; print "Unsupported GLIBC requirement: " $0} END {exit bad}'
done
readelf -d ../librecorder-discovery.so | grep -q 'Shared library: \[libdl.so.2\]'
