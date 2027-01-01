'use strict';
/**
 * sounddelay.js - how much sooner than usual CarPlay's sound plays (Dec 30, Aref: "If we mess with the Apple CarPlay timing, I want you to
 * automatically fix the car lyric timing"). CarPlay holds every sound 1000 ms; a helper in the car can hold it shorter and writes what it
 * holds, 'ms time', to /dev/shm/cpd/ms every 2 s (homelab carplay_delay/keep.js). The song's time comes from the phone, the same either
 * way, so with the sound sooner the words must be sooner by as much. No file, or an old one: 0, as ever.
 *   const early = soundDelay(); early() -> ms to add to the song's time (0..850), read again once a second at most, never waited for
 */
const fs = require('fs');
const FILE = '/dev/shm/cpd/ms', USUAL_MS = 1000, FRESH_MS = 15000, EVERY_MS = 1000;
function soundDelay(opts) {
    const o = opts || {}, now = o.now || Date.now;
    let ms = 0, at = -1e9, busy = false;
    const read = () => {
        busy = true;
        fs.readFile(o.file || FILE, 'utf8', (e, s) => {
            busy = false;
            const m = e ? null : /^(\d+) (\d+)/.exec(s), v = m && Number(m[1]);
            const n = m && v >= 150 && v <= 1000 && Math.abs(now() - Number(m[2])) < FRESH_MS ? USUAL_MS - v : 0;
            if (n !== ms && o.changed) o.changed(n);
            ms = n;
        });
    };
    return () => { const t = now(); if (!busy && t - at >= EVERY_MS) { at = t; read(); } return ms; };
}
module.exports = { soundDelay, FILE };
