#!/bin/sh
# Author's AppStart mechanism and 5-minute / 10-second retry window are retained.
# Discover the real app ID and read only that copy's preference. The shared
# resolver supports Store aliases and the installed MainApp UID. recorder-apps.js
# selects at most one enabled copy: the native player has one control client.
# This selection policy is our addition; settings are never changed here.
# Env (tests): DR_NODE, DR_DISCOVERY, DR_HMICTL, DR_AUTOLOG, DR_TRIES, DR_WAIT.
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 0
NODE=${DR_NODE:-/usr/bin/node}
HM=${DR_HMICTL:-$HERE/hmictl}
LOG=${DR_AUTOLOG:-/var/opt/iteriodev-drplay/autostart.log}
TRIES=${DR_TRIES:-30}
WAIT=${DR_WAIT:-10}
say() {
    [ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt 65536 ] && : > "$LOG"
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >> "$LOG"
}

i=0 r= previous=
while [ "$i" -lt "$TRIES" ]; do
    APP=$("$NODE" "$HERE/recorder-apps.js" autostart)
    status=$?
    if [ "$status" = 3 ]; then
        say "Start with the car is off in every registered recorder: not started"
        exit 0
    elif [ "$status" = 0 ] && [ -n "$APP" ]; then
        r=$(printf 'start %s\n' "$APP" | "$HM" serve 2>/dev/null | head -n 1)
        case "$r" in
            ok*) say "$APP started (try $((i + 1)))"; exit 0 ;;
            *"code 2"*) say "$APP already running"; exit 0 ;;
        esac
        if [ "$previous" != "$APP" ]; then
            say "$APP start: ${r:-no answer} (asked again every $WAIT s)"
            previous=$APP
        fi
    else
        r="waiting for a registered recorder and readable settings"
        [ "$i" = 0 ] && say "$r"
    fi
    i=$((i + 1))
    [ "$i" -ge "$TRIES" ] || sleep "$WAIT"
done
say "app start: gave up after $TRIES tries (${r:-no answer})"
exit 0
