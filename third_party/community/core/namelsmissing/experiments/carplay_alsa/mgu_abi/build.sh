#!/bin/sh
# Build link-time stubs into $1 (default: build/mgu_abi).
set -e
here=$(cd "$(dirname "$0")" && pwd)
out=${1:-build/mgu_abi}
mkdir -p "$out"
cc -shared -fPIC -nostdlib -Wl,-soname,libdl.so.2 -Wl,--version-script,"$here/glibc_2.2.5.map" -o "$out/libdl.so.2" "$here/stub_libdl.c"
cc -shared -fPIC -nostdlib -Wl,-soname,libpthread.so.0 -Wl,--version-script,"$here/glibc_2.2.5.map" -o "$out/libpthread.so.0" "$here/stub_libpthread.c"
cc -shared -fPIC -nostdlib -Wl,-soname,libm.so.6 -Wl,--version-script,"$here/glibc_2.2.5.map" -o "$out/libm.so.6" "$here/stub_libm.c"
