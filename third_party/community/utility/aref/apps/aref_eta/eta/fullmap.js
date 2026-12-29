'use strict';
/**
 * fullmap.js - the full map: BC on the left stalk pressed twice, and the cluster's map spreads from BMW's place for it to
 * the number rings, on the panel (Aref, Dec 28). Twice again: back. In between, nothing of the normal cluster is touched:
 * no host, no layer of ours shown, the map in BMW's own slot.
 *
 * The map is Maps on cluster's own picture, hosted (cluster-render PROTOCOL.md "Hosting from layers") through a soft-edged
 * window ("The host's window", needs hello host_window). The display opens and closes the window by itself: one message
 * each, no frames from here. Closed, the picture lies exactly where BMW's slot shows it, so the hand-over isn't seen.
 *
 *   off -> placing (hosted, closed, waiting for its first picture) -> open -> closing -> off
 *
 * Curtain: a soft dark cross-fade over the switch to and from another app's cluster (Sport): one animation that ends by
 * itself whatever happens here.
 */
const mir = (P) => P.concat(P.slice().reverse().map((p) => [1920 - p[0], p[1]]));
// the outline of BMW's map between the gauges, and the space inside both number rings (cluster px, from Aref's photo)
const CLOSED = mir([[700, 186], [640, 186], [590, 190], [520, 285], [434, 388], [455, 470], [478, 540], [495, 594], [700, 598]]);
const OPEN = mir([[760, 172], [590, 188], [450, 240], [340, 312], [284, 388], [316, 462], [384, 530], [486, 560], [760, 606]]);
// the part of the 1088 x 480 map used (its lower 416 rows) at 1.42 x; closed, 1:1 where the slot has it (416, 120)
const SRC = { x: 0, y: 64, w: 1088, h: 416 }, RECT = { x: 188, y: 130, w: 1544, h: 590 }, FROM = { x: 416, y: 184, w: 1088, h: 416 };
const OPEN_MS = 720, CLOSE_MS = 600, SOFT = 26, PLACE_MAX_MS = 3000, GONE_MS = 1500, POLL_MS = 80, OPEN_POLL_MS = 300, NEAR_MS = 1800;
const CLEAR_FS = '#version 100\nprecision mediump float;\nvoid main() { gl_FragColor = vec4(0.0); }';
const BC = 0x40, TAP_MS = 700, DOUBLE_MS = 650, BOUNCE_MS = 30, GAP_MS = 50;

/** BC pressed twice: the stalk's bits (de.bmw.body.Light IndicatorSteeringColumn operationColumnStalks). */
class DoublePress {
    constructor(fn) { this.fn = fn; this.down = 0; this.last = 0; this.raw = null; }
    feed(v, now) {
        if (typeof v !== 'number' || !isFinite(v) || v < 0 || v >= 255) return;
        const was = this.raw; this.raw = v;
        if (was === null) return;                               // what it was at the start is no press
        const d = !!(v & BC);
        if (d === !!(was & BC)) return;
        if (d) { this.down = now; return; }
        if (!this.down || now - this.down > TAP_MS) { this.down = this.last = 0; return; }      // held: BMW's own reset
        // a contact bouncing: too short a press, or down again too soon, is not a second one
        if (now - this.down < BOUNCE_MS || (this.last && this.down - this.last < GAP_MS)) { this.down = 0; return; }
        if (this.last && this.down - this.last <= DOUBLE_MS) { this.last = 0; this.fn(); } else this.last = now;
        this.down = 0;
    }
}

/**
 * The buttons that flip the full map, no setting to pick (Aref, Dec 28: an easy way while driving, no menus). BC twice, seen
 * two ways: the stalk's own bit, or the cluster saying its BC page changed twice. While this car has never shown a BC press
 * either way, the steering wheel's scroll wheel pressed in twice does it too; the first BC press seen ends that for good
 * (the wheel is BMW's for picking from a list).
 * o: { flip(how), bcSeen() -> bool, sawBc(), note(line), now() }
 */
class Buttons {
    constructor(o) {
        this.o = o; this.now = o.now || Date.now; this.flipAt = -1e9; this.page = null; this.pageAt = -1e9; this.noted = {};
        this.stalk = new DoublePress(() => this._flip('BC on the stalk'));
        this.wheel = new DoublePress(() => { if (!this.o.bcSeen()) this._flip('the scroll wheel'); });
    }
    _flip(how) { const t = this.now(); if (t - this.flipAt < 900) return; this.flipAt = t; this.o.flip(how); }       // (both BC ways may see the same two presses)
    /** What the car sends, a few times each: the logs tell which buttons this car reports. */
    _note(k, v) { const n = this.noted[k] = this.noted[k] || { last: undefined, n: 0 }; if (v === n.last || n.n >= 30) return; n.last = v; n.n++; this.o.note('button ' + k + ': ' + JSON.stringify(v)); }
    _bc() { if (!this.o.bcSeen()) { this.o.sawBc(); this.o.note('BC is reported by this car: the scroll wheel is BMW\'s alone'); } }
    onStalk(v) {
        const raw = v && typeof v === 'object' ? v.operationColumnStalks : v, was = this.stalk.raw;
        this._note('stalk', raw);
        if (typeof raw === 'number' && raw < 255 && was !== null && (raw & BC) && !(was & BC)) this._bc();
        this.stalk.feed(raw, this.now());
    }
    onPage(v) {
        const p = v && v.statusActivationInstrumentPackBC;
        if (typeof p !== 'number' || p >= 2147483647) return;
        this._note('BC page', p);
        const was = this.page, t = this.now(); this.page = p;
        if (was === null || was === p) return;
        this._bc();
        if (t - this.pageAt <= DOUBLE_MS + 250) { this.pageAt = -1e9; this._flip('BC, by the cluster\'s page'); } else this.pageAt = t;
    }
    onWheel(v) {
        const x = v && typeof v === 'object' ? v.operationPushButtonKnurlSteeringWheel : v;
        this._note('scroll wheel', x);
        if (x === 3 || x === undefined || x === null || /UNGUELTIG/.test(String(x))) return;
        this.wheel.feed(x === 1 || /GEDRUECKT$/.test(String(x)) ? BC : 0, this.now());
    }
}

class FullMap {
    /** o: { cr() -> client, mapShown(), foreign(), save(on), note(line), later(fn, ms), now() } */
    constructor(o) {
        this.o = o; this.want = false; this.phase = 'off'; this.at = 0; this.ref = null; this.seen = 0; this.lost = 0; this.timer = null;
        this.fails = 0;
        this.now = o.now || Date.now; this.later = o.later || setTimeout;
    }
    can() { const cr = this.o.cr(); return !!(cr && cr.ready && cr.hostLayers && cr.hostWindow); }
    /** The map is on the panel, or on its way there. */
    hosting() { return this.phase !== 'off'; }
    /** Hosting, or just given back (the map's slot takes a moment to say it is shown again). */
    near() { return this.phase !== 'off' || (this.at && this.now() - this.at < NEAR_MS); }
    /** The full view covers the widget's place: it steps aside, and is back as the map has nearly closed. */
    open() { return this.phase === 'open' || (this.phase === 'closing' && this.now() - this.at < CLOSE_MS * 0.5); }
    set(on) {
        if (on && !this.can()) { this.o.note('full map: the cluster tool can\'t do it yet (needs its update)'); return false; }
        if (on !== this.want) { this.want = on; if (this.o.save) this.o.save(on); this.o.note('full map: ' + (on ? 'on' : 'off')); }
        this.tick();
        return true;
    }
    toggle() { return this.set(!this.want); }

    _host(opened, ms) {
        this.o.cr().host('panel', { target: 'map', x: RECT.x, y: RECT.y, w: RECT.w, h: RECT.h, src_x: SRC.x, src_y: SRC.y, src_w: SRC.w, src_h: SRC.h,
            card_x: 960, card_top: 200, card_w: 412, window: { closed: CLOSED, open: OPEN, from: FROM, soft: SOFT, ms: ms, opened: opened } });
    }
    _go(phase) { this.phase = phase; this.at = this.now(); if (this.o.changed) this.o.changed(phase); }
    _poll() {
        if (this.timer || this.phase === 'off') return;
        this.timer = this.later(() => { this.timer = null; try { this.tick(); } catch (e) { this.o.note('full map: ' + e.message); } this._poll(); }, this.phase === 'open' ? OPEN_POLL_MS : POLL_MS);
    }
    /** Gone at once (another app's cluster takes the panel, or something is wrong); want stays, so it can come back. */
    drop(why) {
        if (this.phase === 'off') return;
        this.o.note('full map: put away (' + why + ')');
        try { this.o.cr().unhost('map'); this.o.cr().set(this.ref, { visible: false }); } catch (e) { /* the client is gone: its host too */ }
        this._go('off');
    }
    /** The renderer's status text: whether the map's video on the panel has its picture. */
    status(text) {
        if (this.phase === 'off') return;
        const m = /^layer \d+ video of waze-on-cluster\S* on panel, [^\n]*: (\w+)[^\n]*\n\s+(\d+) sent,/m.exec(text);
        if (m && m[1] === 'shown' && Number(m[2]) > 0) { this.lost = 0; if (!this.seen) this.seen = this.now(); } else if (!this.lost) this.lost = this.now();
    }
    tick() {
        const now = this.now(), cr = this.o.cr();
        if (this.phase !== 'off' && !this.can()) { this.drop('the cluster tool is gone'); return; }
        if (this.phase !== 'off' && this.o.foreign()) { this.drop('another app\'s cluster'); return; }
        if (this.phase === 'off') {
            if (!this.want || !this.can() || this.o.foreign() || !this.o.mapShown() || now < (this.notBefore || 0)) return;
            if (!this.ref) this.ref = cr.effect({ target: 'panel', klass: 'content', z: 1, x: RECT.x, y: RECT.y, w: RECT.w, h: RECT.h, fs: CLEAR_FS, visible: false });
            cr.set(this.ref, { visible: true });
            this.seen = this.lost = 0;
            this._host(false, OPEN_MS);
            this._go('placing');
        } else if (this.phase === 'placing') {
            if (!this.want) this._close();
            else if (this.seen) { this.o.note('full map: its picture was there after ' + (this.seen - this.at) + ' ms, opening'); this.fails = 0; this._host(true, OPEN_MS); this._go('open'); }
            else if (now - this.at > PLACE_MAX_MS) { this.drop('no picture after ' + (now - this.at) + ' ms'); this.notBefore = now + Math.min(300000, 10000 * Math.pow(2, this.fails++)); }
        } else if (this.phase === 'open') {
            if (!this.want) this._close();
            else if (this.lost && now - this.lost > GONE_MS) this.drop('the map stopped');
        } else if (this.phase === 'closing') {
            if (this.want) { this._host(true, OPEN_MS); this._go('open'); }
            else if (now - this.at >= CLOSE_MS + 60) { cr.unhost('map'); cr.set(this.ref, { visible: false }); this._go('off'); }
        }
        if (this.phase !== 'off') { if (cr.status) cr.status(); this._poll(); }
    }
    _close() { this._host(false, CLOSE_MS); this._go('closing'); this.later(() => { if (this.o.changed) this.o.changed(this.phase); }, CLOSE_MS * 0.5 + 10); }
}

const CURTAIN_FS = '#version 100\nprecision highp float;\nuniform float u_a;\nvarying vec2 v_uv;\n' +
    'void main() { vec2 p = abs(v_uv * 2.0 - 1.0); float d = pow(pow(p.x, 4.0) + pow(p.y, 4.0), 0.25); gl_FragColor = vec4(0.0, 0.0, 0.0, u_a * (1.0 - smoothstep(0.86, 1.0, d))); }';
const IN_MS = 150, HOLD_MAX_MS = 900, OUT_MS = 340;
class Curtain {
    constructor(o) { this.o = o; this.ref = null; this.up = 0; this.now = o.now || Date.now; this.later = o.later || setTimeout; }
    /** How dark it is now, as the display plays it (0-1). */
    level() {
        if (!this.up) return 0;
        const s = (u) => { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); }, t = this.now() - this.up;
        if (this.lifted) return 1 - s((this.now() - this.liftAt) / OUT_MS);
        return t < this.inMs ? this.from + (1 - this.from) * s(t / this.inMs) : 1 - s((t - HOLD_MAX_MS) / OUT_MS);
    }
    /**
     * Dark now, clear by itself after HOLD_MAX_MS at the latest; lifted as soon as ready() says what is behind it is there,
     * or after max ms. Drawn again while it is up: on from how dark it is.
     */
    draw(ready, max) {
        const cr = this.o.cr();
        if (!cr || !cr.ready || !cr.effect || !cr.animate) return;
        // (its bottom above BMW's row of warning lights; under it nothing of theirs is hidden)
        if (!this.ref) this.ref = cr.effect({ target: 'panel', klass: 'overlay', z: 60, x: 60, y: 80, w: 1800, h: 576, fs: CURTAIN_FS, visible: false });
        const from = this.level(), a = Math.round(from * 1000) / 1000;
        if (!this.up) { cr.uniform(this.ref, 'u_a', [0]); cr.set(this.ref, { visible: true }); }
        this.from = from; this.inMs = Math.max(40, Math.round(IN_MS * (1 - from)));
        this.up = this.now(); this.lifted = false;
        this.anim = cr.animate(this.ref, { anim: this.anim, property: 'uniform', name: 'u_a', interp: 'ease_in_out', keys: '0:' + a + ' ' + this.inMs + ':1 ' + HOLD_MAX_MS + ':1 ' + (HOLD_MAX_MS + OUT_MS) + ':0' });
        this._hideAfter(HOLD_MAX_MS + OUT_MS + 100);
        const turn = this.turn, look = () => {
            if (turn !== this.turn || this.lifted) return;
            if ((ready && ready()) || this.now() - this.up >= (max || HOLD_MAX_MS)) this.lift(); else this.later(look, 50);
        };
        this.later(look, IN_MS + 50);
    }
    lift() {
        if (!this.up || this.lifted) return;
        const t = this.now() - this.up;
        if (t >= HOLD_MAX_MS) { this.lifted = true; return; }
        if (t < this.inMs + 20) return;               // (not dark yet: looked at again in a moment)
        this.lifted = true; this.liftAt = this.now();
        this.anim = this.o.cr().animate(this.ref, { anim: this.anim, property: 'uniform', name: 'u_a', interp: 'ease_in_out', keys: '0:1 ' + OUT_MS + ':0' });
        this.o.note('cluster switch: dark for ' + t + ' ms, then faded in');
        this._hideAfter(OUT_MS + 100);
    }
    _hideAfter(ms) {
        const n = this.turn = (this.turn || 0) + 1;
        this.later(() => { if (n === this.turn && this.ref) { this.up = 0; try { this.o.cr().set(this.ref, { visible: false }); } catch (e) { /* gone */ } } }, ms);
    }
}

module.exports = { FullMap, DoublePress, Buttons, Curtain, CLOSED, OPEN, RECT, FROM, SRC, OPEN_MS, CLOSE_MS, HOLD_MAX_MS, OUT_MS, CURTAIN_FS, CLEAR_FS };
