'use strict';
/**
 * handover.js - ETA Bar's side of the switch to and from Sport Themes' cluster theme (Dec 30, Aref: the switch between
 * Comfort and Sport "is horrible all around"). The theme app (aref_themes, engine/switch.js) makes its layers hidden, has the
 * cluster fade them in as one, and on the way back fades them out as one. In between ETA Bar only has to keep out of the way
 * and be ready: the theme sits above ETA Bar's layers (content z 100+), so ETA Bar leaves its own up, unseen, behind it.
 *
 *   Comfort -> Sport  nothing changes here until the theme's fade has ended and it says "on"; then covering() is true and ETA Bar steps aside
 *                     (the strip and the music widget go, the map goes to the HUD) behind the opaque theme.
 *   Sport -> Comfort  the theme says "leaving": covering() is false at once, so the map comes back and the layers are shown,
 *                     all behind the theme; when they are there ready() says so, ETA Bar answers "ready", and the theme fades out.
 *
 * Without the theme app (not installed, not running, or off because the original Cluster Themes runs) active() is false and
 * ETA Bar does what it did before: it finds a theme's layers in the renderer's status and steps aside behind a dark fade.
 * Files, not a socket: handover_link.js.
 */
const L = require('./handover_link');

const READY_MIN_MS = 200;    // after "leaving": at the soonest ready. The strip and the widget stay written behind the theme, so they show again in
                             // ~0.1-0.2 s (logs: +55..+240 ms); the map is asked for at once, and if it is late it comes in by itself over BMW's own content

class ThemeHandover {
    /**
     * o: { link, now, note(text), yielding() -> bool, ready({ elapsed }) -> bool, holds() -> bool (ETA Bar's layers hold the panel),
     *      busy() -> bool (a skip, a switch or a pop-up is running), changed() }
     * ready: ETA Bar's layers are up behind the theme; elapsed ms since "leaving"
     */
    constructor(o) {
        this.o = o; this.link = o.link; this.now = o.now || Date.now;
        this.p = null; this.key = ''; this.answered = -1; this.leaveAt = 0; this.shownAt = 0; this.wasShown = false;
    }

    /** The theme app is there, awake and drawing (not off for the original Cluster Themes): ETA Bar goes by it, not by the status. */
    active() { return !!this.p && !this.p.suspended && this.o.yielding(); }

    /** The theme is the only thing seen (or about to be): ETA Bar's own layers are behind it and stay off the cluster. */
    covering() {
        const p = this.p;
        if (!this.active()) return false;
        // only when the theme says "on": it is settled then (its animations stopped, every layer at full), and a turn back is a
        // Sport -> Comfort the normal way. Not by the clock: a flick back a few ms before the end of the fade would find ETA Bar gone.
        return p.state === 'on';
    }

    /** The theme's state now, for the logs and the tests. */
    state() { return this.p ? this.p.state : null; }

    /** Every ~40 ms. */
    tick() {
        const now = this.now();
        this.link.beat();
        this.p = this.link.partner();
        const p = this.p;
        // what the theme app wants to know while it keeps its copy warm: ETA Bar holds the panel (its sheets may ride on that), and is busy
        const holds = !!(this.o.holds && this.o.holds()), busy = !!(this.o.busy && this.o.busy());
        if (p && p.pid !== this.pid) { this.pid = p.pid; this.answered = -1; }         // (the theme app restarted: it counts from 0 again)
        if (holds !== this.link.mine.holds || busy !== this.link.mine.busy) this.link.write({ holds: holds, busy: busy });
        if (p && !p.suspended && p.state === 'leaving') {
            if (this.answered !== p.gen) {
                if (this.leaveAt === 0 || this.leaveGen !== p.gen) { this.leaveAt = now; this.leaveGen = p.gen; }
                if (this.o.ready({ elapsed: now - this.leaveAt })) {
                    this.answered = p.gen;
                    this.link.write({ state: 'ready', for: p.gen });
                    this.o.note('theme handover: ready ' + (now - this.leaveAt) + ' ms after leaving, the theme fades out');
                }
            }
        } else {
            this.leaveAt = 0;
            if (this.link.mine.state !== 'idle') this.link.write({ state: 'idle', for: -1 });
        }
        const key = (this.active() ? 'a' : '-') + (this.covering() ? 'c' : '-') + (p ? p.state : 'none') + (p && p.suspended ? 's' : '');
        if (key !== this.key) {
            const was = this.key; this.key = key;
            if (was) this.o.note('theme handover: ' + (p ? 'theme ' + p.state + (p.suspended ? ' (off: the original runs)' : '') : 'no theme app') + (this.covering() ? ', it covers ETA Bar' : '') + (this.active() ? '' : ', ETA Bar goes by the cluster status'));
            if (this.o.changed) this.o.changed();
        }
    }
}

module.exports = { ThemeHandover, READY_MIN_MS, Link: L.Link };
