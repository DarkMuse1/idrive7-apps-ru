'use strict';
/**
 * handover_link.js - how ETA Bar and Sport Themes tell each other about the switch to and from a cluster theme (Dec 30,
 * Aref: the switch between Comfort and Sport "is horrible all around"). One small file each, on /dev/shm (RAM, cleared by a
 * head-unit start), written whole (a temp file renamed over it), so a reader never sees half of one. Files beat sockets here:
 * either app may start, stop or crash first, and a file still says what the other last did and how long ago.
 *
 *   theme.json  (Sport Themes writes)  { v, beat, pid, state, gen, fadeAt, fadeMs, suspended }
 *     state: off | preparing | fadein | on | leaving | fadeout
 *       preparing: its layers are made, hidden, and being written; nothing of the cluster has changed yet
 *       fadein:    the cluster is playing the crossfade to the complete theme (started at fadeAt, fadeMs long)
 *       on:        the theme is complete and the only thing seen
 *       leaving:   the mode says Comfort; the theme stays up until ETA Bar says it has its things ready behind it
 *       fadeout:   the cluster is playing the crossfade away from the theme
 *     gen: counts the theme's "leaving" decisions, so an old answer from ETA Bar never opens a new one
 *     suspended: true while the original Cluster Themes runs (Sport Themes stays off); ETA Bar then goes its old way
 *   eta.json    (ETA Bar writes)       { v, beat, pid, state, for }
 *     state: idle | ready;  for: the theme's gen that ready answers
 *
 * A side is "alive" while its file was written less than FRESH_MS ago (each side rewrites it every BEAT_MS). Where the folder
 * cannot be written the link is never alive and both apps do what they did before it existed.
 */
const fs = require('fs');
const path = require('path');

const DIR = process.env.AREF_HANDOVER_DIR || '/dev/shm/aref-themes';
const BEAT_MS = 1000, FRESH_MS = 4000;
const NAMES = { theme: 'theme.json', eta: 'eta.json' };

class Link {
    /** role: 'theme' or 'eta'. o: { dir, now } */
    constructor(role, o) {
        o = o || {};
        this.role = role; this.other = role === 'eta' ? 'theme' : 'eta';
        this.dir = o.dir || DIR; this.now = o.now || Date.now;
        this.mine = { v: 1, state: role === 'eta' ? 'idle' : 'off' };
        this.wroteAt = -1e12; this.failed = false;
    }

    _folder() {
        // (as hud_claim.js: opened to every app's user, sticky: only a file's owner removes it)
        let made = false;
        try { fs.mkdirSync(this.dir); made = true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
        if (made) { try { fs.chmodSync(this.dir, 0o1777); } catch (e) { /* the other app's folder */ } }
    }

    /** Merge fields into this side's file and write it whole. Never throws. */
    write(fields) {
        Object.assign(this.mine, fields || {});
        this.mine.beat = this.now(); this.mine.pid = process.pid;
        try {
            this._folder();
            const file = path.join(this.dir, NAMES[this.role]), tmp = file + '.' + process.pid + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify(this.mine));
            fs.renameSync(tmp, file);
            try { fs.chmodSync(file, 0o644); } catch (e) { /* ours already */ }
            this.wroteAt = this.mine.beat; this.failed = false;
        } catch (e) { this.failed = true; }
        return !this.failed;
    }

    /** The heartbeat: rewrite the file when BEAT_MS passed since it was written. */
    beat() { if (this.now() - this.wroteAt >= BEAT_MS) this.write({}); }

    /** The other side's file as an object, or null (none, unreadable, half-made). */
    read() {
        try {
            const o = JSON.parse(fs.readFileSync(path.join(this.dir, NAMES[this.other]), 'utf8'));
            return o && o.v === 1 && typeof o.beat === 'number' ? o : null;
        } catch (e) { return null; }
    }

    /** The other side's file when it is fresh, else null. */
    partner() {
        const p = this.read();
        return p && Math.abs(this.now() - p.beat) < FRESH_MS ? p : null;
    }

    /** Take this side's file away (it stops): the other side sees no partner at its next read. */
    stop() { try { fs.unlinkSync(path.join(this.dir, NAMES[this.role])); } catch (e) { /* none */ } }
}

module.exports = { Link, BEAT_MS, FRESH_MS, DIR };
