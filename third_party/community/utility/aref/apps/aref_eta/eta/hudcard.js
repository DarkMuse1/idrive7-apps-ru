'use strict';
/**
 * hudcard.js - the song and the arrival on the head-up display while the map is there (Aref, Dec 4: in Sport the map
 * goes to the HUD; the ETA and the music widget should go with it, neatly, without covering BMW's rev band, speed
 * limit or speed, or the map, and come and go when the map does).
 *
 * One picture under the map, as wide as it: the cover, title and artist at the left, the arrival time and time left at
 * the right. The HUD shows black as nothing, so there is no card behind it, only bright text. Redrawn only when what
 * it says changes (a new song, the minutes ticking); shown only while Maps on cluster's map layer is shown on the HUD
 * (the renderer's status), hidden the moment the map is sent back.
 *
 *   new HudCard(cr, note, fonts)
 *   card.update(on, { music: { title, artist, cover: { px, n } } | null, parts: look.parts() | null }, place)
 *       place: { x, y, w } on the HUD (the map's own quad: under it)
 */
const { Canvas } = require('./kit/canvas');

const H = 62, COVER = 50;
// a compact card (place.h under 60: the corner of the HUD's visible window): smaller type, a smaller cover
const WHITE = '#ffffff', GRAY = '#ffffffb0', COL = { green: '#30d158', yellow: '#ffd60a', red: '#ff453a', orange: '#ff9f0a' };

function fit(cv, t, size, max, o) {
    t = String(t || '');
    if (cv.textWidth(t, size, o) <= max) return t;
    while (t.length > 1 && cv.textWidth(t + '…', size, o) > max) t = t.slice(0, -1);
    return t + '…';
}

class HudCard {
    constructor(cr, note, fonts) {
        this.cr = cr; this.note = note; this.fonts = fonts || { bold: 'bold', med: 'label' };
        this.ref = null; this.key = null; this.shown = false; this.place = null; this.hasPixels = false;
        this.gridRef = null; this.gridUntil = 0;
        // what the renderer says about our layers (Dec 5: the card said shown, the HUD showed nothing)
        if (cr.on) cr.on('layer', (ref, st, why) => {
            if (ref === this.ref) this.note('HUD card layer: ' + st + (why ? ' (' + why + ')' : ''));
            if (ref === this.gridRef) this.note('HUD grid layer: ' + st + (why ? ' (' + why + ')' : ''));
        });
    }

    /**
     * A test picture over the whole HUD for `ms`: a frame on the target's edge, lines every 50 px, numbers every 100,
     * so a photo of the windscreen shows which part of the 800 x 480 target the HUD really shows.
     */
    grid(ms) {
        const W = 800, H = 480, cv = new Canvas(W, H), B = { font: this.fonts.bold, literal: true };
        const line = (x, y, w, h, c) => cv.roundRect(x, y, w, h, 0, c);
        for (let x = 0; x <= W; x += 50) line(Math.min(x, W - 2), 0, 2, H, x % 100 ? '#ffffff60' : '#ffffffc0');
        for (let y = 0; y <= H; y += 50) line(0, Math.min(y, H - 2), W, 2, y % 100 ? '#ffffff60' : '#ffffffc0');
        line(0, 0, W, 4, '#30d158'); line(0, H - 4, W, 4, '#30d158'); line(0, 0, 4, H, '#30d158'); line(W - 4, 0, 4, H, '#30d158');
        for (let y = 100; y < H; y += 100) for (let x = 100; x < W; x += 100) cv.text(x + ',' + y, x + 4, y - 6, 16, '#ffd60a', B);
        if (!this.gridRef) this.gridRef = this.cr.image({ target: 'hud', klass: 'overlay', z: 5, x: 0, y: 0, w: W, h: H, iw: W, ih: H, sampling: 'nearest', fps: 1, visible: false });
        this.cr.pixels(this.gridRef, null, Buffer.from(cv.d));
        this.cr.set(this.gridRef, { visible: true });
        this.gridUntil = Date.now() + ms;
        this.note('HUD grid: shown for ' + Math.round(ms / 1000) + ' s');
        clearTimeout(this.gridT);
        this.gridT = setTimeout(() => { if (this.gridRef) { this.cr.set(this.gridRef, { visible: false }); this.note('HUD grid: hidden'); } }, ms);
    }

    _make(place) {
        const k = place.x + ',' + place.y + ',' + place.w + ',' + (place.h || H);
        if (this.ref && this.placeKey === k) return;
        if (this.ref) { try { this.cr.drop(this.ref); } catch (e) { /* gone */ } this.ref = null; }
        this.placeKey = k; this.w = place.w; this.h = place.h || H;
        this.ref = this.cr.image({ target: 'hud', klass: 'overlay', z: 1, x: place.x, y: place.y, w: place.w, h: this.h, iw: place.w, ih: this.h,
            sampling: 'bilinear', fps: 2, visible: false });
        this.key = null; this.hasPixels = false; this.shown = false;
        this.note('HUD card: made at ' + k);
    }

    _draw(c) {
        if ((this.h || H) <= 34) return this._line(c);
        const W = this.w, Hh = this.h || H, cv = new Canvas(W, Hh), B = { font: this.fonts.bold, literal: true }, M = { font: this.fonts.med, literal: true };
        const z = Hh < 60 ? 0.78 : 1, CV = Math.round(COVER * z * (Hh / H > 0.85 ? 1 : 0.95));   // compact: smaller type
        // right: the arrival, then the time left and distance under it
        let rightW = 0;
        const p = c.parts || [];
        const arr = p.find((q) => q.k === 'arrival'), min = p.find((q) => q.k === 'min'), dist = p.find((q) => q.k === 'dist');
        if (arr) {
            const t = arr.v + (arr.u && arr.u !== 'arrival' ? ' ' + arr.u : '');
            rightW = Math.max(rightW, cv.textWidth(t, Math.round(26 * z), B));
            cv.text(t, W - 4, Math.round(28 * z), Math.round(26 * z), WHITE, Object.assign({ align: 'right' }, B));
        }
        const sub = [min ? min.v + ' ' + min.u : '', dist ? dist.v + (dist.u ? ' ' + dist.u : '') : ''].filter(Boolean).join('  ·  ');
        if (sub) {
            rightW = Math.max(rightW, cv.textWidth(sub, Math.round(18 * z), M));
            cv.text(sub, W - 4, Math.round(54 * z), Math.round(18 * z), min && min.c ? (COL[min.c] || COL.green) : GRAY, Object.assign({ align: 'right' }, M));
        }
        // left: the cover and the song, kept clear of the right part
        const m = c.music;
        if (m && m.title) {
            let x = 4;
            if (m.cover && m.cover.px) {
                const sq = new Canvas(CV, CV);
                sq.drawImage(m.cover.px, m.cover.n, m.cover.n, 0, 0, CV, CV);
                // rounded corners: the corners' pixels cleared (black shows nothing on the HUD)
                const r = 9, d = sq.d;
                for (let yy = 0; yy < CV; yy++) for (let xx = 0; xx < CV; xx++) {
                    const cx = xx < r ? r - xx - 0.5 : xx >= CV - r ? xx - (CV - r) + 0.5 : 0, cy = yy < r ? r - yy - 0.5 : yy >= CV - r ? yy - (CV - r) + 0.5 : 0;
                    if (cx && cy && cx * cx + cy * cy > r * r) d[(yy * CV + xx) * 4 + 3] = 0;
                }
                cv.drawImage(sq.d, CV, CV, x, (Hh - CV) / 2, CV, CV);
                x += CV + 10;
            }
            const max = Math.max(60, W - x - (rightW ? rightW + 24 : 4));
            cv.text(fit(cv, m.title, Math.round(22 * z), max, B), x, Math.round(28 * z), Math.round(22 * z), WHITE, B);
            cv.text(fit(cv, m.artist, Math.round(18 * z), max, M), x, Math.round(52 * z), Math.round(18 * z), GRAY, M);
        }
        return cv;
    }

    /** One line (the bigger HUD map sizes, Dec 9): a small cover, the song, and on the right the arrival · time left. */
    _line(c) {
        const W = this.w, Hh = this.h, cv = new Canvas(W, Hh), B = { font: this.fonts.bold, literal: true }, M = { font: this.fonts.med, literal: true };
        // black: nothing on the HUD, so over the map's bottom edge (78 %, 85 %) the line has a clean band of its own
        cv.clear([0, 0, 0, 255]);
        const p = c.parts || [], arr = p.find((q) => q.k === 'arrival'), min = p.find((q) => q.k === 'min');
        const right = [arr ? arr.v + (arr.u && arr.u !== 'arrival' ? ' ' + arr.u : '') : '', min ? min.v + ' ' + min.u : ''].filter(Boolean).join('  ·  ');
        let rw = 0;
        if (right) { rw = cv.textWidth(right, 19, B); cv.text(right, W - 4, Hh - 7, 19, min && min.c ? (COL[min.c] || WHITE) : WHITE, Object.assign({ align: 'right' }, B)); }
        const m = c.music;
        if (m && m.title) {
            let x = 4;
            const CV = Hh - 2;
            if (m.cover && m.cover.px) { cv.drawImage(m.cover.px, m.cover.n, m.cover.n, x, 1, CV, CV); x += CV + 8; }
            const max = Math.max(40, W - x - (rw ? rw + 18 : 4)), song = m.artist ? m.title + '  –  ' + m.artist : m.title;
            cv.text(fit(cv, song, 18, max, B), x, Hh - 8, 18, WHITE, B);
        }
        return cv;
    }

    /** on: the map is on the HUD now; c: what to say; place: where (under the map). */
    update(on, c, place) {
        const has = !!(c && ((c.music && c.music.title) || (c.parts && c.parts.length)));
        const want = !!(on && has && place);
        if (want) {
            this._make(place);
            const key = JSON.stringify([c.music ? [c.music.title, c.music.artist, c.music.cover ? c.music.cover.n + ':' + (c.music.ver || '') : ''] : null, c.parts || null, this.w]);
            if (key !== this.key) {
                try {
                    const cv = this._draw(c);
                    this.cr.pixels(this.ref, null, Buffer.from(cv.d));
                    this.key = key; this.hasPixels = true;
                } catch (e) { this.note('HUD card: draw: ' + e.message); }
            }
        }
        const show = want && this.hasPixels;
        if (this.ref && show !== this.shown) {
            this.shown = show;
            try { this.cr.set(this.ref, { visible: show }); } catch (e) { /* next */ }
            this.note('HUD card: ' + (show ? 'shown with the map' : 'hidden'));
        }
    }

    /** at once (the map is being sent back) */
    hide() { if (this.ref && this.shown) { this.shown = false; try { this.cr.set(this.ref, { visible: false }); } catch (e) { /* */ } this.note('HUD card: hidden with the map'); } }
}

module.exports = { HudCard, H };
