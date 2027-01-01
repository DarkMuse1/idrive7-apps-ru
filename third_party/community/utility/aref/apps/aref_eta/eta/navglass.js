'use strict';
/**
 * navglass.js - Apple Maps' next turn and the arrival in one glass bar at the bottom, the map running down behind it (Jan 1, Aref: "the same info just a
 * smaller card ... use the space behind the eta bar to extend the map", "not lag or glitch", "the apple glass exactly like apples", and one round shape that
 * flows on down). Three parts:
 *   the map    Maps on cluster's, drawn by the phone at 864 x 584 for the panel's 526,136, in one soft outline (cluster-render's host with a window)
 *   the glass  Maps on cluster's too: a layout named <app>/glass asks for a plate at the host's card place, the live map blurred in it (glass_plate.h)
 *   the words  ours, here: the arrow, the distance and the road from its next_turn.json, the arrival, time and distance left from the ETA strip
 * Nothing of today's goes before all of it is there: the normal map and the strip stay up till the new map has its picture, and come back by themselves
 * when any part stops, a BMW pop-up needs the spot, or Sport's theme comes.
 */
const fs = require('fs');
const path = require('path');
const { Canvas } = require('./kit/canvas');
const ICONS = require('./navicons');

const HOST = { x: 526, y: 136, w: 864, h: 584 };       // (no wider than what shows: 4 % less to send than the normal 1088 x 480)
// the phone keeps the car's arrow where the normal map has it: the slot 1088 x 480 at 416,120, its safe area 8 x 368 at 534,72 there
const LAYOUT = { name: 'glass', w: HOST.w, h: HOST.h, safe: { w: 8, h: 368, x: 416 + 534 - HOST.x, y: 120 + 72 - HOST.y } };
const BAR = { x: 704, y: 630, w: 506, h: 72 }, SMALL_W = 300;
const SOFT = 24, OPEN_MS = 420, ASIDE_MS = 220, PLACE_MS = 7000, GONE_MS = 1500, POLL_MS = 120, REST_MS = 600000, BACK_MS = 700;
const TURN = '/dev/shm/waze-on-cluster/next_turn.json';

/** The map's outline, 32 points: the sides run down into the bar in one curve, clear of BMW's speed limit sign and COMFORT. open 0: it ends above the bar. */
function outline(open) {
    const C = 957, half = [[622, 160], [578, 262], [546, 352], [552, 436], [586, 512], [634, 572], [684, 622], [724, 676], [744, 760]];      // (its right side ends before the music widget's cover and names, x 1380)
    let P = half.concat(half.slice().reverse().map((q) => [2 * C - q[0], q[1]]));
    for (let k = 0; k < 4; k++) { const Q = []; P.forEach((a, i) => { const b = P[(i + 1) % P.length]; Q.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); }); P = Q; }
    // 32 of them, evenly along it
    const L = [0]; P.forEach((a, i) => { const b = P[(i + 1) % P.length]; L.push(L[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); });
    const out = [], T = L[L.length - 1];
    for (let k = 0, i = 0; k < 32; k++) { const s = T * k / 32; while (L[i + 1] < s) i++; const a = P[i], b = P[(i + 1) % P.length], f = (s - L[i]) / (L[i + 1] - L[i] || 1); out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]); }
    return out.map((q) => [Math.round(q[0]), Math.round(open ? q[1] : q[1] > 540 ? 540 + (q[1] - 540) * 0.2 : q[1])]);
}

const WHITE = [255, 255, 255, 255], SOFT_WHITE = [255, 255, 255, 184];
/** Text cut to w px with an ellipsis. */
const fit = (cv, s, size, w, o) => { s = String(s || ''); if (cv.textWidth(s, size, o) <= w) return s; while (s.length > 1 && cv.textWidth(s + '…', size, o) > w) s = s.slice(0, -1); return s.replace(/\s+$/, '') + '…'; };
/**
 * The bar's words on nothing (the glass is the map tool's). turn: { kind, exit_deg, distance, road } or null; eta: look.js parts. { w, data }: the bar's
 * width goes with it (the arrival alone is a short one).
 */
function draw(turn, eta, fonts) {
    const has = !!(turn && (turn.distance || turn.road)), w = has ? BAR.w : SMALL_W, cv = new Canvas(w, BAR.h), B = { font: fonts.bold, literal: true }, M = { font: fonts.med, literal: true };
    cv.clear([0, 0, 0, 0]);
    const E = (eta || []).slice(0, 3), x0 = has ? 262 : 14, cw = (w - 16 - x0) / Math.max(1, E.length);
    if (has) {
        const ic = ICONS.icon(turn.kind, turn.exit_deg);
        if (ic) for (let y = 0; y < ICONS.H; y++) for (let x = 0; x < ICONS.W; x++) { const a = ic[y * ICONS.W + x]; if (a) cv._blend(14 + x, 10 + y, WHITE, a / 255); }
        const tx = ic ? 70 : 20, tw = 246 - tx;
        if (turn.distance) cv.text(fit(cv, turn.distance, 26, tw, B), tx, turn.road ? 33 : 45, 26, WHITE, B);
        if (turn.road) cv.text(fit(cv, turn.road, turn.distance ? 19 : 22, tw, M), tx, turn.distance ? 58 : 44, turn.distance ? 19 : 22, WHITE, M);
        if (E.length) cv.roundRect(252, 15, 1.5, 42, 0.75, [255, 255, 255, 56]);
    }
    E.forEach((p, i) => { const cx = x0 + cw * (i + 0.5); cv.text(p.v, cx, 34, 26, WHITE, Object.assign({ align: 'center' }, B)); cv.text(p.label || p.u || '', cx, 57, 16, SOFT_WHITE, Object.assign({ align: 'center' }, M)); });
    return { w: w, data: Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length) };
}

class NavGlass {
    /**
     * o: { cr() -> client, on() -> the setting, route() -> { eta: look parts } or null while nothing is guided, mapShown(), foreign(), popup(), fonts(), owner,
     *      register(owner, [layout], cb), covering(bool): the strip steps aside for this (true) or is back, note(line), now, later, readTurn() }
     */
    constructor(o) {
        this.o = o; this.phase = 'off'; this.at = 0; this.reg = 'none'; this.bad = ''; this.restUntil = 0; this.ref = null; this.refW = 0; this.px = null; this.turn = null; this.turnAt = 0;
        this.seen = 0; this.lost = 0; this.live = false; this.timer = null; this.now = o.now || Date.now; this.later = o.later || setTimeout; this.OPEN = outline(1); this.CLOSED = outline(0);
    }
    id() { return this.o.owner + '/' + LAYOUT.name; }
    /** What is missing, or ''. */
    lacks() {
        const cr = this.o.cr();
        if (!cr || !cr.ready) return 'the cluster tool';
        return [!cr.hostLayers && 'a host from layers', !cr.hostWindow && 'a host\'s window', !cr.hostLayout && 'map layouts', !cr.hostCard && cr.hostCard !== undefined && 'a card\'s place', !(this.o.hasTool ? this.o.hasTool() : fs.existsSync(TURN)) && 'Maps on cluster 0.21.12 or newer (its glass)'].filter(Boolean).join(', ');
    }
    hosting() { return this.phase !== 'off'; }
    /** The strip's place is this bar's now. */
    covers() { return this.phase === 'open'; }
    readTurn() {
        try { const t = this.o.readTurn ? this.o.readTurn() : JSON.parse(fs.readFileSync(TURN, 'utf8')); return t && t.kind && t.kind !== 'none' ? { kind: String(t.kind), exit_deg: Number(t.exit_deg) || 0, distance: String(t.distance || ''), road: String(t.road || '') } : null; } catch (e) { return null; }
    }
    _register() {
        if (this.reg !== 'none') return;
        this.reg = 'busy';
        try { this.o.register(this.o.owner, [LAYOUT], (e) => { this.reg = e ? 'bad' : 'ok'; this.o.note('nav glass: layout ' + (e ? 'not taken: ' + e.message : 'registered as ' + this.id())); }); } catch (e) { this.reg = 'bad'; this.o.note('nav glass: ' + e.message); }
    }
    /** plate: the glass too (it comes with its words, once the map has most of its way down). */
    _host(open, ms, plate) {
        const w = this.refW || SMALL_W, mid = BAR.x + BAR.w / 2;
        this.opened = open;
        this.o.cr().host('panel', { target: 'map', x: HOST.x, y: HOST.y, w: HOST.w, h: HOST.h, layout: this.id(),
            card_x: mid, card_top: plate ? BAR.y : 0, card_bottom: plate ? BAR.y + BAR.h : 0, card_w: plate ? w : 0,
            window: { closed: this.CLOSED, open: this.OPEN, soft: SOFT, ms: ms, opened: open } });
    }
    _open() {
        this._host(true, OPEN_MS, false); this._go('open');
        const at = this.at;
        this.plate = false;
        this.later(() => { if (this.phase !== 'open' || this.at !== at) return; this.plate = true; this._host(true, OPEN_MS, true); this._show(true); }, OPEN_MS * 0.6);
    }
    _go(p) { this.phase = p; this.at = this.now(); if (this.o.covering) this.o.covering(p === 'open'); }
    /** The words: made when they change, only what changed sent. */
    _words(eta) {
        const now = this.now(), cr = this.o.cr();
        if (now - this.turnAt >= 250) { this.turnAt = now; this.turn = this.readTurn(); }
        const key = JSON.stringify([this.turn, (eta || []).map((p) => [p.v, p.label || p.u])]);
        if (key === this.key && this.ref) return;
        const d = draw(this.turn, eta, this.o.fonts());
        if (this.ref && d.w !== this.refW) { cr.drop(this.ref); this.ref = null; }
        if (!this.ref) {
            this.ref = cr.image({ target: 'panel', klass: 'content', z: 27, x: Math.round(BAR.x + (BAR.w - d.w) / 2), y: BAR.y, w: d.w, h: BAR.h, iw: d.w, ih: BAR.h, sampling: 'bilinear', fps: 4, visible: false });
            const was = this.refW; this.refW = d.w; this.px = null;
            if (this.phase === 'open' && this.plate && was !== d.w) { this._host(true, OPEN_MS, true); cr.set(this.ref, { visible: true }); }       // (the glass as wide as its words)
        }
        let x0 = d.w, x1 = -1;
        if (this.px) for (let x = 0; x < d.w; x++) for (let y = 0; y < BAR.h; y++) { const i = (y * d.w + x) * 4; if (this.px[i + 3] !== d.data[i + 3] || this.px[i] !== d.data[i]) { if (x < x0) x0 = x; x1 = x; break; } }
        if (!this.px) cr.pixels(this.ref, null, d.data);
        else if (x1 >= 0) { const n = x1 - x0 + 1, out = Buffer.alloc(n * BAR.h * 4); for (let y = 0; y < BAR.h; y++) d.data.copy(out, y * n * 4, (y * d.w + x0) * 4, (y * d.w + x0 + n) * 4); cr.pixels(this.ref, [{ x: x0, y: 0, w: n, h: BAR.h }], out); }
        this.px = d.data; this.key = key;
    }
    _show(on) { if (this.ref) { try { this.o.cr().set(this.ref, { visible: on }); } catch (e) { /* gone */ } } }
    /** All of it away, the normal map back where it was. rest: not again for a while (a part that failed). */
    drop(why, rest) {
        if (this.phase === 'off') return;
        this.o.note('nav glass: put away (' + why + ')');
        this._show(false);
        try { this.o.cr().unhost('map'); } catch (e) { /* the client is gone, and its host */ }
        if (rest) { this.restUntil = this.now() + REST_MS; this.bad = why; }
        this._go('off');
    }
    /** The renderer's status: the map's picture on the panel, and our host's line live with our layout. */
    status(text) {
        if (this.phase === 'off') return;
        const m = /^layer \d+ video[^\n]* of waze-on-cluster\S* on panel, [^\n]*: (\w+)[^\n]*\n\s+(\d+) sent,/m.exec(text), h = /^\S+ hosts map from its layers on panel at [^\n]*layout ([^\s,;]+)[^\n]*; (live|waiting)/m.exec(text);
        this.live = !!(h && h[1] === this.id() && h[2] === 'live');
        if (m && m[1] === 'shown' && Number(m[2]) > 0 && this.live) { this.lost = 0; if (!this.seen) this.seen = this.now(); } else if (!this.lost) this.lost = this.now();
    }
    tick() {
        const now = this.now(), cr = this.o.cr(), r = this.o.route(), want = !!(this.o.on() && r), lacks = want || this.phase !== 'off' ? this.lacks() : '';
        if (this.phase !== 'off') {
            if (lacks) { this.drop(lacks + ' is gone'); return; }
            if (this.o.foreign()) { this.drop('another app\'s cluster'); return; }
        }
        const pop = !!this.o.popup();
        if (this.phase === 'off') {
            if (!want || pop || this.o.foreign() || !this.o.mapShown() || now < this.restUntil || now - this.at < BACK_MS) return;
            if (lacks) { if (lacks !== this.told) { this.told = lacks; this.o.note('nav glass: not yet, missing ' + lacks); } return; }
            this._register();
            if (this.reg !== 'ok') return;
            this.seen = this.lost = 0; this.live = false;
            this._words(r.eta); this._host(false, OPEN_MS); this._go('placing');
        } else if (!want) this.drop('no route');
        else if (this.phase === 'placing') {
            this._words(r.eta);
            if (pop) this.drop('a BMW pop-up');
            else if (this.seen) { this.o.note('nav glass: the map was there after ' + (this.seen - this.at) + ' ms'); this._open(); }
            else if (now - this.at > PLACE_MS) this.drop('no picture in ' + PLACE_MS / 1000 + ' s', true);
        } else if (this.phase === 'open') {
            if (pop) { this._show(false); this._host(false, ASIDE_MS); this._go('aside'); this.o.note('nav glass: aside for a BMW pop-up'); }
            else if (this.lost && now - this.lost > GONE_MS) this.drop('the map stopped');
            else this._words(r.eta);
        } else if (this.phase === 'aside') {
            if (this.lost && now - this.lost > GONE_MS) this.drop('the map stopped');
            else if (!pop) { this._words(r.eta); this._open(); }
        }
        if (this.phase !== 'off' && cr.status) cr.status();
        if (!this.timer && this.phase !== 'off') this.timer = this.later(() => { this.timer = null; try { this.tick(); } catch (e) { this.o.note('nav glass: ' + e.message); } }, POLL_MS);
    }
}
/** The installed app's id, the owner of its layouts: 'aref_hub' inside Car Hub, 'aref_eta' alone. */
function ownerId(dir) {
    let d = dir || __dirname;
    for (let i = 0; i < 4; i++) { try { const n = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).name; if (/^[a-z0-9][a-z0-9._-]{0,63}$/.test(n)) return n; } catch (e) { /* not here */ } const up = path.dirname(d); if (up === d) break; d = up; }
    return 'aref_eta';
}
module.exports = { NavGlass, ownerId, outline, draw, LAYOUT, HOST, BAR, SMALL_W, TURN };
