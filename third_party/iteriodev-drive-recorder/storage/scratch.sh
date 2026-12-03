#!/bin/sh
set -eu
root=/run/easy-bimmer-driverecorder-storage
if [ "${1:-}" = stop ]; then
    if awk -v r="$root" '$1=="easy-bimmer-driverecorder" && $2==r && $3=="tmpfs" {found=1} END {exit !found}' /proc/mounts; then
        umount "$root"
    fi
    exit 0
fi
# /run belongs to root. The empty underlying directory has no slot paths.
[ ! -L "$root" ]
if [ ! -d "$root" ]; then mkdir -m 0700 "$root"; fi
[ "$(stat -c '%u' "$root")" = 0 ]
if awk -v r="$root" '$2==r {found=1} END {exit !found}' /proc/mounts; then
    awk -v r="$root" '$1=="easy-bimmer-driverecorder" && $2==r && $3=="tmpfs" {found=1} END {exit !found}' /proc/mounts
else
    [ -z "$(ls -A "$root")" ]
    options=size=96m,nr_inodes=512,mode=0700,uid=0,gid=0,nodev,nosuid,noexec
    mount -t tmpfs -o "$options,noswap" easy-bimmer-driverecorder "$root" 2>/dev/null ||
        mount -t tmpfs -o "$options" easy-bimmer-driverecorder "$root"
fi
