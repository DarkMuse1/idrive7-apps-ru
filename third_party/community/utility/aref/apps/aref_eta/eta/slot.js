'use strict';
/**
 * slot.js - the second slot: a live readout in the space BMW's own cluster widgets (music, trip computer) use,
 * on the right, drawn only while the bottom strip holds the cluster's panel (those widgets are gone then anyway).
 *
 * The look matches the cluster's own "0 mph" on the left: big white Inter Bold numbers, a small gray unit, no box,
 * so it reads as part of the cluster. Contents (Settings > Second slot):
 *   engine   oil temperature and the gear (D3, S4, M2, P)
 *   temps    oil and coolant temperature
 *   g        lateral and braking / accelerating g, live
 *   clock    the time, large
 *   music    what's playing: the album cover (when the car is online) with the title and artist
 *
 * One image layer on the panel, redrawn only when what it shows changes (at most twice a second); a few hundred
 * KB at most then, nothing in between.
 * Node 8. Never throws out: every call is caught.
 */
const { Canvas } = require('./kit/canvas');
let PX = null;                     // the pixel work in WebAssembly (Car Lyrics' art/px.js); without it the JavaScript here
try { PX = require('./px'); PX.load().catch(() => {}); } catch (e) { PX = null; }

const SW = 420, SH = 420;   // room around the cover and names for a soft patch's whole fade                               // the picture
// its centre on the cluster: where BMW's own widget sits (its icon and "No active entertainment source", measured
// from Aref's Nov 16 photo: centre x ~1420, y ~292, about 365 x 250 cluster px)
const DEF = { x: 1465, y: 340, scale: 1 };           // (Nov 16: moved toward the gauge's middle, Aref's photo)
const SLOTS = ['off', 'engine', 'temps', 'g', 'clock', 'music'];
const MIN_MS = 150;
const FRAME_M = 22;                // the cover's frame layer: its margin round the cover (picture px), room for the shadow
// the cover, its frame and the backdrop fade in as one by these opacity steps, FADE_STEP_MS apart
const FADE_STEPS = [0.03, 0.1, 0.22, 0.36, 0.5, 0.64, 0.78, 0.9, 0.97, 1], FADE_STEP_MS = 25, FADE_OUT = [0.55, 0.3, 0.12, 0];
// a new song's pictures are shown once the cluster has written them (its count of each layer's writes, asked for every
// WAIT_POLL_MS), else after WAIT_MS (WAIT_BLIND_MS where no count has ever come)
const WAIT_POLL_MS = 70, WAIT_MS = 2000, WAIT_BLIND_MS = 450;
const CAR_COVERS = '/tmp/mediaramdisk_hu/covers/';    // the only folder the cluster tool reads a cover from (its jpeg op)
const WHITE = [255, 255, 255, 255], GRAY = [152, 152, 159, 255], DIM = [99, 99, 102, 255];

const cToF = (c) => (typeof c === 'number' ? Math.round(c * 9 / 5 + 32) : null);

/** The gear as the cluster writes it: P, R, N, D3, S4, M2 (program from MDrive, else D). */
function gearText(d) {
    if (!d) return '--';
    const st = d.stage || d.selector;
    if (st === 'P' || st === 'R' || st === 'N') return st;
    if (d.gear === -1) return 'R';
    if (d.gear === 0) return st === 'D' ? 'D' : 'N';
    const prog = d.program === 'S' || d.program === 'M' ? d.program : 'D';
    return typeof d.gear === 'number' && d.gear > 0 ? prog + d.gear : prog;
}

/**
 * What a slot shows: [{ v, u }] for one or two big values, or { music: { title, artist, cover } }, or null.
 * d: the kit's car.data(); now: ms; track: nowplaying's track(); cover: { px, n } RGBA square or null.
 */
/**
 * No cover (yet): Apple Music's placeholder, a soft grey tile with a beamed note, drawn from shapes (Dec 14, Aref: it
 * showed '?': the font has no ♪).
 */
function noCover(cv, x, y, n) {
    cv.roundRect(x, y, n, n, 14, [44, 44, 47, 255]);
    const c = [150, 150, 156, 255], u = n / 140;
    const h1 = { x: x + n * 0.39, y: y + n * 0.66 }, h2 = { x: x + n * 0.63, y: y + n * 0.61 }, hr = 11 * u;
    const top1 = y + n * 0.31, top2 = y + n * 0.26, sw = Math.max(2, Math.round(5 * u));
    cv.circle(h1.x, h1.y, hr, c); cv.circle(h2.x, h2.y, hr, c);
    cv.fillRect(Math.round(h1.x + hr - sw), Math.round(top1), sw, Math.round(h1.y - top1), c);
    cv.fillRect(Math.round(h2.x + hr - sw), Math.round(top2), sw, Math.round(h2.y - top2), c);
    // the beam: from the first stem's top to the second's, sloping up
    const bx0 = Math.round(h1.x + hr - sw), bx1 = Math.round(h2.x + hr), bh = Math.round(9 * u);
    for (let bx = bx0; bx < bx1; bx++) {
        const t = (bx - bx0) / Math.max(1, bx1 - bx0 - 1), by = Math.round(top1 + (top2 - top1) * t);
        cv.fillRect(bx, by, 1, bh, c);
    }
}

function content(kind, d, now, track, cover) {
    if (kind === 'engine') { const o = cToF(d && d.oil); return [{ v: o === null ? '--' : String(o), u: '°F oil' }, { v: gearText(d), u: 'gear' }]; }
    if (kind === 'temps') { const o = cToF(d && d.oil), c = cToF(d && d.coolant); return [{ v: o === null ? '--' : String(o), u: '°F oil' }, { v: c === null ? '--' : String(c), u: '°F coolant' }]; }
    if (kind === 'g') {
        const g = (x) => (typeof x === 'number' ? Math.abs(x / 9.81).toFixed(2) : '--');
        const lon = d && typeof d.gLong === 'number' ? (d.gLong < -0.3 ? 'braking' : d.gLong > 0.3 ? 'accel' : 'long') : 'long';
        return [{ v: g(d && d.gLat), u: 'g lateral' }, { v: g(d && d.gLong), u: 'g ' + lon }];
    }
    if (kind === 'clock') {
        const t = new Date(now), h = t.getHours(), m = t.getMinutes();
        return [{ v: ((h % 12) || 12) + ':' + (m < 10 ? '0' : '') + m, u: h < 12 ? 'AM' : 'PM' }];
    }
    if (kind === 'music') {
        if (!track || !track.title) return null;
        // the time and bar each second (Dec 20, Aref: it moved every 5 s). The car reports the position now and then, so
        // while playing it counts on from that report; the bar's picture sends only what changed (Slot._sendBar)
        const dur = typeof track.duration === 'number' && track.duration > 0 ? track.duration : null;
        let pos = typeof track.position === 'number' ? track.position : null;
        if (pos !== null && track.playing === true && track.positionAt) pos += Math.max(0, now - track.positionAt);
        if (pos !== null && dur) pos = Math.min(pos, dur);
        if (pos !== null) pos = Math.floor(pos / 1000) * 1000;
        return { music: { title: track.title, artist: track.artist || '', cover: cover, pos: pos, dur: dur } };
    }
    return null;
}

/**
 * A soft dark patch with no edge: black whose alpha falls off smoothly ((1 - d)^2.2) with the distance outside the
 * rect x0..x1, y0..y1, reaching ~0 at `feather` px; maxA at its middle. Kept inside the picture (feather shrinks to fit).
 */
function softPatch(cv, x0, y0, x1, y1, feather, maxA) {
    const room = Math.min(x0, y0, cv.w - x1, cv.h - y1);
    const f = Math.max(8, Math.min(feather, room));
    const ax = Math.max(0, Math.floor(x0 - f)), bx = Math.min(cv.w, Math.ceil(x1 + f)), ay = Math.max(0, Math.floor(y0 - f)), by = Math.min(cv.h, Math.ceil(y1 + f));
    const BLACK = [0, 0, 0, 255];
    for (let y = ay; y < by; y++) {
        const dy = y < y0 ? y0 - y : y > y1 ? y - y1 : 0;
        for (let x = ax; x < bx; x++) {
            const dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0;
            const d = Math.sqrt(dx * dx + dy * dy) / f;
            if (d >= 1) continue;
            const a = maxA * Math.pow(1 - d, 2.2);                           // a long, gentle fade to exactly 0 at the edge
            if (a > 0.004) cv._blend(x, y, BLACK, a);
        }
    }
}

/**
 * A soft dark glow with no shape to it: black, darkest at (cx, cy), fading out over an oval rx x ry ((1 - r)^2 with r
 * the oval distance), so it reads as shade behind the cover and names, not a box (Nov 20: the box read as a column).
 */
function softGlow(cv, cx, cy, rx, ry, maxA) {
    const BLACK = [0, 0, 0, 255];
    const ax = Math.max(0, Math.floor(cx - rx)), bx = Math.min(cv.w, Math.ceil(cx + rx)), ay = Math.max(0, Math.floor(cy - ry)), by = Math.min(cv.h, Math.ceil(cy + ry));
    for (let y = ay; y < by; y++) {
        const dy = (y + 0.5 - cy) / ry;
        for (let x = ax; x < bx; x++) {
            const dx = (x + 0.5 - cx) / rx, r = Math.sqrt(dx * dx + dy * dy);
            if (r >= 1) continue;
            const t = 1 - r, a = maxA * t * t * (3 - 2 * t);           // smooth at the middle and at the rim
            if (a > 0.004) cv._blend(x, y, BLACK, a);
        }
    }
}

const SOFT_WHITE = [208, 209, 215, 255];      // the artist and the time over the light shade (GRAY was faint on a bright cover)
const NIGHT = [6, 8, 16, 255], SHADE = 0.5, GLOW_R = 3, GLOW_A = 0.6;
/** A soft shadow under text: what paint(canvas, top) writes, blurred and laid under it, in the strip y0 .. y0 + h. */
function textGlow(cv, paint, y0, h) {
    const q = new Canvas(cv.w, h); q.clear([0, 0, 0, 0]); paint(q, y0);
    let a = new Float32Array(cv.w * h), b = new Float32Array(cv.w * h); const w = cv.w, k = 1 / (2 * GLOW_R + 1);
    for (let i = 0; i < a.length; i++) a[i] = q.d[i * 4 + 3];
    for (let pass = 0; pass < 2; pass++) {
        for (let y = 0; y < h; y++) { let t = 0; for (let x = -GLOW_R; x < w; x++) { if (x + GLOW_R < w) t += a[y * w + x + GLOW_R]; if (x - GLOW_R - 1 >= 0) t -= a[y * w + x - GLOW_R - 1]; if (x >= 0) b[y * w + x] = t * k; } }
        for (let x = 0; x < w; x++) { let t = 0; for (let y = -GLOW_R; y < h; y++) { if (y + GLOW_R < h) t += b[(y + GLOW_R) * w + x]; if (y - GLOW_R - 1 >= 0) t -= b[(y - GLOW_R - 1) * w + x]; if (y >= 0) a[y * w + x] = t * k; } }
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = Math.min(1, a[y * w + x] / 255 * 1.5) * GLOW_A; if (v > 0.01 && y + y0 + 1 < cv.h) cv._blend(x, y + y0 + 1, NIGHT, v); }
}

/** The cover's own picture: n x n from the square px (sn x sn), averaged down, corners rounded. crop: its top-left share. */
function coverPicture(px, sn, n, crop) {
    const out = Buffer.alloc(n * n * 4), k = sn * (crop || 1) / n, R = COVER_R;
    for (let y = 0; y < n; y++) {
        const y0 = Math.floor(y * k), y1 = Math.max(y0 + 1, Math.min(sn, Math.ceil((y + 1) * k)));
        for (let x = 0; x < n; x++) {
            const x0 = Math.floor(x * k), x1 = Math.max(x0 + 1, Math.min(sn, Math.ceil((x + 1) * k)));
            let r = 0, g = 0, b = 0, c = 0;
            for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) { const i = (v * sn + u) * 4; r += px[i]; g += px[i + 1]; b += px[i + 2]; c++; }
            const dx = Math.min(x, n - 1 - x) + 0.5, dy = Math.min(y, n - 1 - y) + 0.5, o = (y * n + x) * 4;
            out[o] = r / c; out[o + 1] = g / c; out[o + 2] = b / c;
            out[o + 3] = dx < R && dy < R ? Math.round(255 * Math.max(0, Math.min(1, R - Math.hypot(R - dx, R - dy) + 0.5))) : 255;
        }
    }
    return out;
}

function draw(c, fonts) {
    const cv = new Canvas(SW, SH);
    cv.clear([0, 0, 0, 0]);
    const B = { font: fonts.bold, literal: true }, M = { font: fonts.med, literal: true };
    const fit = (s, size, w, o) => { s = String(s || ''); if (cv.textWidth(s, size, o) <= w) return s; while (s.length > 1 && cv.textWidth(s + '…', size, o) > w) s = s.slice(0, -1); return s + '…'; };
    if (Array.isArray(c)) {
        // one or two columns, numbers on a shared baseline like the speedometer's "0 mph"
        const cols = c.length, cw = SW / cols, base = 150;
        c.forEach((q, i) => {
            const x = i * cw + cw / 2, size = cols === 1 ? 92 : 76;
            const vw = cv.textWidth(q.v, size, B);
            cv.text(q.v, x - vw / 2, base + 2, size, [0, 0, 0, 120], B);
            cv.text(q.v, x - vw / 2, base, size, WHITE, B);
            cv.text(fit(q.u, 24, cw - 20, M), x, base + 40, 24, GRAY, Object.assign({ align: 'center' }, M));
        });
        if (cols === 2) cv.fillRect(SW / 2, 78, 1, 110, DIM);
    } else if (c && c.music) {
        // as BMW's own widget: the picture on top, centred, the title and the artist under it
        const m = c.music, n = m.size || 140, x0 = (SW - n) / 2, y0 = 106 - Math.round((n - 140) / 2);   // grows from its middle
        if (m.back && m.bmw) {
            // (Dec 22, Aref: the first try's shade was harsh round the title and the bar: 80 % black with a short fade.) A
            // light, wide one in the cluster's own night blue, darkest behind the names and gone long before the picture's
            // edges; the letters themselves are kept readable by a small soft shadow of their own (textGlow)
            const A = SHADE, L = x0 + 34, R = x0 + n - 34, T = y0 + n * 0.45, Bt = y0 + n + 62, ease = (t) => (t >= 1 ? 0 : 1 - t * t * t * (t * (6 * t - 15) + 10));
            for (let y = 0; y < SH; y++) {
                const dy = y < T ? (T - y) / T : y > Bt ? (y - Bt) / (SH - Bt) : 0;
                for (let x = 0; x < SW; x++) {
                    const dx = x < L ? (L - x) / L : x > R ? (x - R) / (SW - R) : 0, a = A * ease(Math.sqrt(dx * dx + dy * dy));
                    if (a > 0.004) cv._blend(x, y, NIGHT, a);
                }
            }
            textGlow(cv, (q, k) => {
                q.text(fit(m.title, 30, SW - 20, B), SW / 2, y0 + n + 42 - k, 30, WHITE, Object.assign({}, B, { align: 'center' }));
                q.text(fit(m.artist, 24, SW - 20, M), SW / 2, y0 + n + 76 - k, 24, WHITE, Object.assign({}, M, { align: 'center' }));
            }, Math.round(y0 + n + 6), 88);
        } else if (m.back) {
            // Settings > soft black behind the cover and names: an oval shade centred on them, fading out every way,
            // kept inside the picture so no side is cut
            const cy = y0 + (n + 80) / 2, ry = Math.min((n + 80) / 2 + 70, cy, SH - cy), rx = Math.min(SW / 2, ry * 1.25);
            softGlow(cv, SW / 2, cy, rx, ry, 0.66);
        }
        // (Dec 22) the cover is always a layer of its own over this tile (Slot._send), so this picture is drawn once a song
        noCover(cv, x0, y0, n);
        const C = { align: 'center' };
        cv.text(fit(m.title, 30, SW - 20, B), SW / 2, y0 + n + 42, 30, WHITE, Object.assign({}, B, C));
        cv.text(fit(m.artist, 24, SW - 20, M), SW / 2, y0 + n + 76, 24, m.bmw ? SOFT_WHITE : GRAY, Object.assign({}, M, { align: 'center' }));
        if (m.barBack && m.dur && !(m.bmw && m.back)) {
            // Settings > soft black behind the bar: the bar's own picture (barRect) lies over this, its line at ly
            const ly = barTop(n) + BAR_Y, bw = m.barW || 180, bx = Math.round((SW - bw) / 2);
            const x0 = bx + 10, x1 = (m.barTime === 'right' ? bx + bw + 60 : bx + bw) - 10, yy0 = m.barTime === 'above' ? ly - 18 : ly - 2;
            softPatch(cv, x0, yy0, x1, ly + 2, 62, 0.55);
        }
    }
    return Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length);
}

/**
 * The progress bar and time left, a small picture of its own (BAR_W x BAR_H): it changes every second, the cover and
 * names only once a song, so the big picture isn't sent to the cluster each second (Nov 19: ~10 MB a minute).
 */
const COVER_R = 3, COVER_FRAME = 2;                 // the cover's corners (14 till Dec 20) and its light frame (px of the picture)
const BAR_W = 380, BAR_H = 44, BAR_Y = 30;           // the bar's line inside its picture (room above for the time)
function barTop(n) { return 106 - Math.round((n - 140) / 2) + n + 92 + 9 - BAR_Y; }
/**
 * st: { w: length, h: thickness (3 thin .. 9 BMW's), time: 'right' | 'above' (BMW: over the bar's right end),
 * back: a soft black plate behind the bar and the time, so they read over the cover's backdrop }.
 */
function drawBar(m, fonts, st) {
    st = Object.assign({ w: 180, h: 3, time: 'right', back: false }, typeof st === 'number' ? { w: st } : st);
    const cv = new Canvas(BAR_W, BAR_H);
    cv.clear([0, 0, 0, 0]);
    const M = { font: fonts.med, literal: true };
    const left = Math.max(0, Math.round((m.dur - m.pos) / 1000));
    const tt = Math.floor(left / 60) + ':' + (left % 60 < 10 ? '0' : '') + (left % 60), tw = cv.textWidth(tt, 20, M);
    // the time to the right stays inside the picture: the bar gives way (still centred)
    const f = Math.max(0, Math.min(1, m.pos / m.dur)), bw = Math.min(st.w, BAR_W - (st.time === 'right' ? 2 * (tw + 40) : 60));
    // Settings > progress bar ends (Dec 6, Aref: BMW's are sharper): round (half the height), soft (a quarter), square
    const bx = Math.round((BAR_W - bw) / 2), th = st.h, by = BAR_Y - Math.floor(th / 2);
    const r = st.ends === 'square' ? 0 : st.ends === 'soft' ? Math.max(1, th / 4) : th / 2;
    // the soft black behind the bar is in the song's picture (draw(): sent once a song, not every second)
    let bladeTop = null;
    if (st.ends === 'blade') {
        // BMW's own (Aref's Nov photo of its music widget): the part played a thick bar ~2.5x the line's height, square at
        // the start, its leading edge cut on a slant (the top ahead), deep orange to light orange; the rest a thin light
        // grey line along its bottom
        const bot = by + th;
        // (with the time above, the blade stays under it: room for an 18 px time at the end of a song)
        const H = Math.min(Math.max(7, Math.round(th * 2.5)), st.time === 'above' ? bot - 21 : 99), top = bot - H, slant = Math.round(H * 0.7);
        bladeTop = top;
        cv.fillRect(bx, by, bw, th, [200, 198, 200, 200]);
        const wp = bw * f;
        if (wp > 0.5) {
            const c0 = [255, 96, 24], c1 = [255, 176, 72];
            for (let y = top; y < bot; y++) {
                const end = bx + Math.max(1, wp - slant * (y - top + 0.5) / H);       // this row's end: further at the top
                for (let x = bx; x < Math.ceil(end); x++) {
                    const cover = Math.min(1, end - x), t = (x - bx) / Math.max(1, wp);
                    cv._blend(x, y, [Math.round(c0[0] + (c1[0] - c0[0]) * t), Math.round(c0[1] + (c1[1] - c0[1]) * t), Math.round(c0[2] + (c1[2] - c0[2]) * t), 255], cover);
                }
            }
        }
    } else {
        cv.roundRect(bx, by, bw, th, r, [255, 255, 255, th > 4 ? 95 : 60]);
        if (f > 0) cv.roundRect(bx, by, Math.max(st.ends === 'square' ? 2 : th, bw * f), th, r, [255, 106, 0, 255]);
    }
    if (st.time === 'above' && bladeTop !== null) cv.text(tt, bx + bw, bladeTop - 3, 18, WHITE, Object.assign({ align: 'right' }, M));
    else if (st.time === 'above') cv.text(tt, bx + bw, BAR_Y - 12, 20, WHITE, Object.assign({ align: 'right' }, M));
    else cv.text(tt, bx + bw + 10, BAR_Y + 6, 18, st.light ? SOFT_WHITE : GRAY, M);
    return Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length);
}

// the backdrop's picture: 420 x 416 on the 525 x 520 box (Dec 16, Aref: the background looked blurry; at 300 x 300
// the car's 600 px cover was stretched 1.75x), about 700 KB to the cluster a song (the map shares that budget)
const BW = 416, BH = 416;           // (square: the cover's own shape; Dec 17)
const FW = 208, FH = 206;           // the blurred fill under it (Music backdrop zoom > Blurred fill): soft, so small
const FILL_BLUR = 10, FILL_DIM = 0.5;  // its blur (px of its 208) and dimming: soft and a little darker, so the sharp cover reads on it
const MW = 300, MH = 300;                              // the shape's alpha is worked out at this size, then scaled up
// its rect, from the slot's centre: the inside of the right gauge (cluster x 1280-1800, y 90-610 at the default place)
// the backdrop's box on the cluster, from its centre: BMW's music art region in the Flume photo (panel px TL 1269,95
// TR 1705,95 R 1794,357 BR 1646,613 BL 1451,613 ML 1522,357; the slot's centre 1465,340)
const BG = { dx: 66, dy: 14, w: 525, h: 520 };
// Settings > Music backdrop: shapes in the box (0..1 each way), drawn with soft edges
// (a repeated point, the last one closing on the first most of all, is dropped: a zero-length edge made every
// distance NaN, and NaN counted as inside, the whole box: Dec 16, the gray-face shape showed as a square)
const poly = (pts) => ({ poly: pts.filter((p, i) => { const q = pts[(i + 1) % pts.length]; return pts.length < 2 || p[0] !== q[0] || p[1] !== q[1]; }) });
const arc = (cx, cy, rx, ry, a0, a1, n) => {
    const out = [];
    for (let i = 0; i <= n; i++) { const t = a0 + (a1 - a0) * i / n; out.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
    return out;
};
const heart = () => {
    const pts = [];
    for (let i = 0; i < 64; i++) {
        const t = i / 64 * 2 * Math.PI, x = 16 * Math.pow(Math.sin(t), 3);
        const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
        pts.push([0.5 + x / 36, 0.47 - y / 36]);
    }
    return pts;
};
const SHAPES = {
    // BMW's own gray face of the tach (Dec 16, Aref: "the music widget should fit inside that gray overlay"), traced
    // from his Nov 12 photo of the bare gauge in Comfort, mapped onto the cluster by the seven Power % marks measured
    // with the Cluster test grid (within 3 px): the inner diagonal beside the map, the outer edge along the orange ring
    // (over the 60 and 40, which his Fade edges fade out), the bottom at the Power % label; by the 0 out to
    // x 1737, 4 px from it (Dec 16, Aref: closer around the 0); at the top left the face's thin gray wedge
    // along under the ring out to just right of the 100 (Dec 16, Aref). The outer edge 2 px inside the ring all the way
    // (Dec 16, Aref: hug the circles): the ring found every 10 px along it on the photo, numbers on it skipped
    // and filled from their neighbours, kept off the 0 (x 1739 at most beside it). The lower left 2-12 px further
    // out from y 500 down (Dec 17, Aref's photo: BMW's gray face showed past the art there, a second edge; measured
    // against the widget's own cover and title in the photo; that edge is a soft fade on the bare-gauge photo)
    bmw: poly([[0.009, 0.000], [0.025, 0.000], [0.041, 0.000], [0.057, 0.000], [0.073, 0.000], [0.089, 0.000], [0.105, 0.000], [0.121, 0.000], [0.137, 0.000], [0.153, 0.000], [0.168, 0.002], [0.183, 0.006], [0.199, 0.009], [0.216, 0.013], [0.234, 0.016], [0.251, 0.020], [0.269, 0.023], [0.287, 0.026], [0.304, 0.030], [0.322, 0.034], [0.337, 0.036], [0.353, 0.039], [0.369, 0.042], [0.385, 0.044], [0.400, 0.046], [0.416, 0.048], [0.433, 0.050], [0.449, 0.053], [0.465, 0.057], [0.481, 0.062], [0.496, 0.066], [0.512, 0.071], [0.527, 0.076], [0.543, 0.080], [0.560, 0.085], [0.576, 0.090], [0.590, 0.100], [0.604, 0.111], [0.618, 0.120], [0.632, 0.129], [0.646, 0.139], [0.659, 0.149], [0.672, 0.160], [0.684, 0.171], [0.698, 0.182], [0.713, 0.192], [0.728, 0.201], [0.744, 0.210], [0.760, 0.220], [0.769, 0.236], [0.778, 0.252], [0.789, 0.265], [0.802, 0.278], [0.816, 0.290], [0.830, 0.302], [0.843, 0.313], [0.855, 0.326], [0.863, 0.340], [0.871, 0.354], [0.880, 0.372], [0.889, 0.391], [0.888, 0.410], [0.888, 0.430], [0.887, 0.446], [0.887, 0.462], [0.885, 0.480], [0.885, 0.496], [0.889, 0.513], [0.892, 0.531], [0.895, 0.547], [0.900, 0.567], [0.904, 0.587], [0.896, 0.606], [0.887, 0.625], [0.880, 0.640], [0.873, 0.657], [0.865, 0.673], [0.856, 0.690], [0.847, 0.706], [0.839, 0.722], [0.830, 0.737], [0.820, 0.754], [0.811, 0.770], [0.800, 0.785], [0.790, 0.799], [0.780, 0.812], [0.770, 0.826], [0.761, 0.839], [0.751, 0.852], [0.741, 0.865], [0.730, 0.877], [0.719, 0.890], [0.709, 0.902], [0.698, 0.914], [0.687, 0.927], [0.674, 0.944], [0.663, 0.958], [0.637, 0.974], [0.270, 0.943], [0.288, 0.920], [0.302, 0.882], [0.330, 0.843], [0.355, 0.766], [0.375, 0.727], [0.395, 0.688], [0.416, 0.649], [0.427, 0.610], [0.438, 0.571], [0.449, 0.532], [0.454, 0.490], [0.452, 0.454], [0.435, 0.414], [0.418, 0.375], [0.391, 0.335], [0.364, 0.295], [0.337, 0.255], [0.310, 0.216], [0.283, 0.176], [0.256, 0.136], [0.230, 0.096], [0.209, 0.066], [0.182, 0.051], [0.119, 0.043], [0.086, 0.038], [0.036, 0.036], [0.008, 0.026]]),   // down to the gauge's rim, the lower left filled (Nov 19 photo)   // down to the gauge's rim, the lower left filled (Nov 19 photo)
    full: { circle: 0.5 },                                       // the whole gauge face
    circle: { circle: 0.4 },
    half: poly(arc(0.42, 0.5, 0.5, 0.48, -Math.PI / 2, Math.PI / 2, 40)),   // a D: flat left, round right like the gauge
    diamond: poly([[0.5, 0.04], [0.96, 0.5], [0.5, 0.96], [0.04, 0.5]]),
    heart: poly(heart()),
    square: poly([[0.12, 0.12], [0.88, 0.12], [0.88, 0.88], [0.12, 0.88]]),
};
// every other shape is drawn in the same safe area: clear of the tach's needle and the gauge's rim
const SAFE = { x: 0.04, y: 0, s: 0.9 };
const SHAPE_NAMES = ['bmw', 'full', 'circle', 'half', 'diamond', 'heart', 'square', 'off'];

/** Signed distance from (u, v) to shape s, in box units: > 0 inside. Works for any simple polygon (bmw isn't convex). */
function dist(s, u, v) {
    if (s !== SHAPES.bmw) return SAFE.s * dist0(s, (u - SAFE.x) / SAFE.s, (v - SAFE.y) / SAFE.s);
    return dist0(s, u, v);
}
function dist0(s, u, v) {
    if (s.circle) return s.circle - Math.hypot(u - 0.5, v - 0.5);
    const P = s.poly;
    let d = 1e9, inside = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        const ax = P[j][0], ay = P[j][1], bx = P[i][0], by = P[i][1];
        if ((by > v) !== (ay > v) && u < (ax - bx) * (v - by) / (ay - by) + bx) inside = !inside;
        const ex = bx - ax, ey = by - ay, t = Math.max(0, Math.min(1, ((u - ax) * ex + (v - ay) * ey) / (ex * ex + ey * ey)));
        const dx = u - ax - ex * t, dy = v - ay - ey * t;
        d = Math.min(d, dx * dx + dy * dy);
    }
    d = Math.sqrt(d);
    return inside ? d : -d;
}

/**
 * The backdrop: the cover dimmed, in the chosen shape with a soft edge (shape 'bmw' when unknown).
 * look: { top, bottom, left, right: each side's fade width in box units, opacity 0..1 }: a side over a gauge can
 * fade out instead of moving the whole backdrop.
 */
const DEF_LOOK = { top: 0.05, bottom: 0.25, left: 0.05, right: 0.05, opacity: 1, blur: 0, crop: 1, wax: 0, zoom: 'full', zoomAmt: '1.3', edges: 'custom' };
/**
 * The shape's alpha (0..255 per backdrop pixel), made once per shape and look, not per song. Each side has its
 * own edge: look.top / bottom / left / right are fade widths in box units (0.015 sharp .. 0.45 a long gradient).
 * An edge's width comes from the way it faces (a slanted edge mixes its two sides), and a pixel's alpha is the
 * lowest over all edges of its distance to that edge over the edge's width, so the fades meet without seams.
 */
function edgesOf(s) {
    if (s.edges) return s.edges;
    const P = s.poly, E = [];
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        const ax = P[j][0], ay = P[j][1], ex = P[i][0] - ax, ey = P[i][1] - ay, len = Math.hypot(ex, ey) || 1;
        let nx = ey / len, ny = -ex / len;                      // outward: the side the midpoint + n is outside
        const mx = ax + ex / 2 + nx * 0.01, my = ay + ey / 2 + ny * 0.01;
        if (dist0(s, mx, my) > 0) { nx = -nx; ny = -ny; }
        E.push({ ax: ax, ay: ay, ex: ex, ey: ey, nx: nx, ny: ny });
    }
    return (s.edges = E);
}
// squared weights: smooth where an edge turns from one side to the next (no crease in a round fade)
const widthFor = (nx, ny, L) => {
    if (L.ring !== undefined) { const t = Math.max(0, Math.min(1, (nx + 0.35) / 0.3)); return L.inner + (L.ring - L.inner) * t * t * (3 - 2 * t); }   // (bmwMasks: the side beside the map faces left)
    const r = Math.max(nx, 0), l = Math.max(-nx, 0), b = Math.max(ny, 0), t = Math.max(-ny, 0);
    return (r * r * L.right + l * l * L.left + b * b * L.bottom + t * t * L.top) / Math.max(1e-6, r * r + l * l + b * b + t * t);
};
/**
 * Settings > Music backdrop zoom (Dec 17, Aref: the background cover looked zoomed in; show more of it, with no empty
 * spot in the shape). Where the sharp cover goes in the backdrop's box (box units), and how far its own edges feather:
 *   full   the box (as before)
 *   fit    the smallest square that still covers the whole shape (about 3 % out: the shape is nearly the box's height)
 *   blur   a smaller square (the box's height over zoomAmt: 1.15, 1.3, 1.5), or the largest square wholly inside the
 *          shape ('whole'), its edges feathered into a blurred copy of the same cover under it, which fills the shape
 */
const geoCache = {};
function shapeBox(s0) {
    let a = 1, b = 0, c = 1, d = 0;
    s0.poly.forEach((p) => { a = Math.min(a, p[0]); b = Math.max(b, p[0]); c = Math.min(c, p[1]); d = Math.max(d, p[1]); });
    return { a: a, b: b, c: c, d: d };
}
function shapeCentroid(s0) {
    const P = s0.poly; let A = 0, cx = 0, cy = 0;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const f = P[j][0] * P[i][1] - P[i][0] * P[j][1]; A += f; cx += (P[j][0] + P[i][0]) * f; cy += (P[j][1] + P[i][1]) * f; }
    return A ? { x: cx / (3 * A), y: cy / (3 * A) } : { x: 0.5, y: 0.5 };
}
/** The largest square (half side h in cluster px, centre in box units) wholly inside the shape, a hair in from its edge. */
function insideSquare(s0) {
    const B = shapeBox(s0), ok = (cx, cy, h) => {
        const hu = h / BG.w, hv = h / BG.h, n = 16;
        for (let i = 0; i <= n; i++) {
            const t = i / n, pts = [[cx - hu + 2 * hu * t, cy - hv], [cx - hu + 2 * hu * t, cy + hv], [cx - hu, cy - hv + 2 * hv * t], [cx + hu, cy - hv + 2 * hv * t]];
            for (let k = 0; k < 4; k++) if (dist0(s0, pts[k][0], pts[k][1]) < 0.004) return false;
        }
        return true;
    };
    let best = { cx: 0.5, cy: 0.5, h: 10 };
    for (let cy = B.c + 0.05; cy < B.d - 0.05; cy += 0.03) for (let cx = B.a + 0.05; cx < B.b - 0.05; cx += 0.03) {
        if (dist0(s0, cx, cy) <= 0 || !ok(cx, cy, best.h)) continue;
        let lo = best.h, hi = 300;
        for (let k = 0; k < 9; k++) { const m = (lo + hi) / 2; if (ok(cx, cy, m)) lo = m; else hi = m; }
        if (lo > best.h) best = { cx: cx, cy: cy, h: lo };
    }
    return best;
}
function geoFor(shape, L) {
    const zoom = (L && L.zoom) || 'full', amt = (L && L.zoomAmt) || '1.3', key = shape + '|' + zoom + (zoom === 'blur' ? '|' + amt : '');
    if (geoCache[key]) return geoCache[key];
    const s0 = SHAPES[shape] || SHAPES.bmw;
    let g = { u0: 0, v0: 0, su: 1, sv: 1, feather: 0, fill: false };
    if (s0.poly && s0 === SHAPES.bmw && zoom !== 'full') {
        const B = shapeBox(s0);
        if (zoom === 'fit') {
            const side = Math.max((B.b - B.a) * BG.w, (B.d - B.c) * BG.h);
            g = { su: side / BG.w, sv: side / BG.h, feather: 0, fill: false };
            g.u0 = (B.a + B.b) / 2 - g.su / 2; g.v0 = (B.c + B.d) / 2 - g.sv / 2;
        } else if (amt === 'whole') {
            const q = insideSquare(s0), side = 2 * q.h;
            g = { u0: q.cx - side / 2 / BG.w, v0: q.cy - side / 2 / BG.h, su: side / BG.w, sv: side / BG.h, feather: 0.05, fill: true };
        } else {
            // centred between the shape's middle (by area) and the middle of its extent: over the face, not its thin band
            const side = BG.h / (Number(amt) || 1.3), c = shapeCentroid(s0), cx = (c.x + (B.a + B.b) / 2) / 2, cy = (c.y + (B.c + B.d) / 2) / 2;
            g = { u0: cx - side / 2 / BG.w, v0: cy - side / 2 / BG.h, su: side / BG.w, sv: side / BG.h, feather: 0.12, fill: true };
        }
    }
    return (geoCache[key] = g);
}
const FULL_GEO = { u0: 0, v0: 0, su: 1, sv: 1, feather: 0, fill: false };
const maskCache = new Map();
/**
 * The shape's alpha over a layer of W x H showing geo's part of the box (the shape's own edges as set; a feathered
 * square's edges too). Worked out at up to 300 a side, scaled up smoothly; a few kept (sharp, fill, coat).
 */
function backdropMask(shape, L, geo, W, H, js) {
    geo = geo || geoFor(shape, L); W = W || BW; H = H || BH;
    const key = shape + JSON.stringify(Object.assign({}, L, { blur: 0, crop: 1, wax: 0, zoom: 0, zoomAmt: 0 })) + JSON.stringify(geo) + W + 'x' + H + (js ? 'js' : '');
    if (maskCache.has(key)) return maskCache.get(key);
    const MW = Math.min(300, W), MH = Math.min(300, H);
    const keep = (A) => { maskCache.set(key, A); if (maskCache.size > 6) maskCache.delete(maskCache.keys().next().value); return A; };
    {   // (Dec 22: ~0.6 s each in JavaScript on a homelab core, the first song's three held all of Car Hub for seconds)
        const s1 = SHAPES[shape] || SHAPES.bmw;
        if (!js && PX && PX.ready() && s1.poly) {
            const sf = s1 === SHAPES.bmw ? { x: 0, y: 0, s: 1 } : SAFE, E1 = edgesOf(s1), F = new Float32Array(E1.length * 6);
            E1.forEach((e, i) => F.set([e.ax, e.ay, e.ex, e.ey, 1 / (e.ex * e.ex + e.ey * e.ey), Math.pow(sf.s / widthFor(e.nx, e.ny, L), 2)], i * 6));
            const A = PX.mask(F, { W: W, H: H, mw: MW, mh: MH, geo: geo, safe: sf, opacity: L.opacity });
            if (A) return keep(A);
        }
    }
    const A0 = new Uint8Array(MW * MH);

    const s0 = SHAPES[shape] || SHAPES.bmw, safe = s0 !== SHAPES.bmw;
    const E = s0.circle ? null : edgesOf(s0);
    for (let y = 0; y < MH; y++) {
        for (let x = 0; x < MW; x++) {
            const lx = (x + 0.5) / MW, ly = (y + 0.5) / MH;
            let u = geo.u0 + lx * geo.su, v = geo.v0 + ly * geo.sv, k = 1;
            if (safe) { u = (u - SAFE.x) / SAFE.s; v = (v - SAFE.y) / SAFE.s; k = SAFE.s; }
            const d = dist0(s0, u, v);
            if (d <= 0) continue;
            let a = 1;
            if (s0.circle) {
                const r = Math.hypot(u - 0.5, v - 0.5) || 1e-6;
                a = d * k / widthFor((u - 0.5) / r, (v - 0.5) / r, L);
            } else {
                for (let i = 0; i < E.length; i++) {
                    const e = E[i], t = Math.max(0, Math.min(1, ((u - e.ax) * e.ex + (v - e.ay) * e.ey) / (e.ex * e.ex + e.ey * e.ey)));
                    const de = Math.hypot(u - e.ax - e.ex * t, v - e.ay - e.ey * t) * k;
                    const q = de / widthFor(e.nx, e.ny, L);
                    if (q < a) a = q;
                }
            }
            a = Math.min(1, a); a = a * a * (3 - 2 * a);
            if (geo.feather) { const f = Math.min(1, Math.min(lx, 1 - lx, ly, 1 - ly) / geo.feather); a *= f * f * (3 - 2 * f); }
            A0[y * MW + x] = Math.round(a * 240 * L.opacity);
        }
    }
    // scaled up to the picture's size, smoothly (the edges are fades or a 1.5 % ramp: no detail is lost)
    const A = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
        const fy = Math.min(MH - 1.001, Math.max(0, (y + 0.5) * MH / H - 0.5)), y0 = fy | 0, wy = fy - y0;
        for (let x = 0; x < W; x++) {
            const fx = Math.min(MW - 1.001, Math.max(0, (x + 0.5) * MW / W - 0.5)), x0 = fx | 0, wx = fx - x0, i = y0 * MW + x0;
            A[y * W + x] = Math.round((A0[i] * (1 - wx) + A0[i + 1] * wx) * (1 - wy) + (A0[i + MW] * (1 - wx) + A0[i + MW + 1] * wx) * wy);
        }
    }
    return keep(A);
}

/** The cover softened: a box blur of radius r (px of its n x n), three passes each way (close to a gaussian). */
function blurCover(px, n, r) {
    if (!(r > 0)) return px;
    // (Dec 6: the same box blur and arithmetic as before, without a closure per pixel: ~10x faster, the same pixels)
    const a = new Float32Array(n * n * 3), b = new Float32Array(n * n * 3), w = 2 * r + 1, last = n - 1;
    for (let i = 0, j = 0; i < n * n; i++, j += 3) { a[j] = px[i * 4]; a[j + 1] = px[i * 4 + 1]; a[j + 2] = px[i * 4 + 2]; }
    // one pass along rows (step 3) or columns (step 3n), for each line and channel
    const pass = (src, dst, horiz) => {
        const step = horiz ? 3 : 3 * n;
        for (let l = 0; l < n; l++) {
            const base0 = horiz ? l * n * 3 : l * 3;
            for (let c = 0; c < 3; c++) {
                const base = base0 + c;
                let sum = 0;
                for (let i = -r; i <= r; i++) sum += src[base + (i < 0 ? 0 : i > last ? last : i) * step];
                for (let i = 0; i < n; i++) {
                    dst[base + i * step] = sum / w;
                    const add = i + r + 1, sub = i - r;
                    sum += src[base + (add > last ? last : add) * step] - src[base + (sub < 0 ? 0 : sub) * step];
                }
            }
        }
    };
    for (let k = 0; k < 3; k++) { pass(a, b, true); pass(b, a, false); }
    const out = Buffer.alloc(n * n * 4);
    for (let i = 0, j = 0; i < n * n; i++, j += 3) { out[i * 4] = a[j]; out[i * 4 + 1] = a[j + 1]; out[i * 4 + 2] = a[j + 2]; out[i * 4 + 3] = 255; }
    return out;
}

/**
 * Settings > Music backdrop finish (Dec 15, Aref: BMW's widget has "more of a waxy cover over it", which adds
 * contrast): a coat over the backdrop in its own shape, its own layer (the cluster draws the backdrop itself, so it
 * can't be baked in): a milky sheen at the top with a soft highlight band, deepening to a little shade at the bottom,
 * so the cover reads as under a glossy coat. look.wax: its strength (0 none, 1 BMW-like). Made once per shape and look.
 */
let waxKey = null, waxPx = null;
function waxCoat(shape, look) {
    const L = Object.assign({}, DEF_LOOK, look), key = shape + JSON.stringify(L);
    if (key === waxKey) return waxPx;
    const A = backdropMask(shape, Object.assign({}, L, { opacity: 1 }), FULL_GEO, BW, BH), out = Buffer.alloc(BW * BH * 4), w = L.wax || 0;
    for (let y = 0; y < BH; y++) {
        const v = (y + 0.5) / BH;
        // white over the top two thirds (a band brightest near the top), black over the bottom
        const sheen = 0.13 * (1 - v) + 0.07 * Math.exp(-Math.pow((v - 0.22) / 0.09, 2)), shade = 0.16 * Math.max(0, (v - 0.55) / 0.45);
        const white = sheen >= shade, a0 = white ? sheen - shade * 0.5 : shade - sheen * 0.5;
        for (let x = 0; x < BW; x++) {
            const i = y * BW + x, o = i * 4, a = Math.min(255, Math.round(255 * w * Math.max(0, a0) * A[i] / 240));
            const c = white ? 246 : 0;
            out[o] = c; out[o + 1] = c; out[o + 2] = white ? 250 : 0; out[o + 3] = a;
        }
    }
    waxKey = key; waxPx = out;
    return out;
}

/**
 * The backdrop picture for a layer: the cover dimmed, under the shape's alpha. opt: { geo (which part of the box the
 * layer shows; the zoom setting's by default), w, h (the layer's pixels), dim, blur (px of the layer, else look.blur) }.
 */
function drawBackdrop(px, n, shape, look, opt) {
    opt = opt || {};
    const L = Object.assign({}, DEF_LOOK, look), geo = opt.geo || geoFor(shape, L), W = opt.w || BW, H = opt.h || BH, dim = opt.dim === undefined ? 0.6 : opt.dim;
    const A = backdropMask(shape, L, geo, W, H);
    // Settings > Music backdrop blur (BMW's art behind its widget is soft, not a second sharp copy of the cover)
    const r = opt.blur !== undefined ? Math.round(opt.blur * n / W) : Math.round((L.blur || 0) * n / 300), k = L.crop || 1, out = Buffer.alloc(W * H * 4);
    if (r >= 3) {
        // (Dec 6) a blurred picture has no fine detail: blurred at a third of its size (each 3x3 averaged), a third of
        // the radius, then read back smoothly (bilinear): ~1/9 of the work, the same soft look
        const m = Math.floor(n / 3), sm = Buffer.alloc(m * m * 4);
        for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) for (let c = 0; c < 3; c++) {
            let t = 0; for (let yy = 0; yy < 3; yy++) for (let xx = 0; xx < 3; xx++) t += px[((y * 3 + yy) * n + x * 3 + xx) * 4 + c];
            sm[(y * m + x) * 4 + c] = t / 9;
        }
        const bl = blurCover(sm, m, Math.max(1, Math.round(r / 3)));
        for (let y = 0; y < H; y++) {
            const fy = Math.min(m - 1.001, Math.max(0, (y + 0.5) * m * k / H - 0.5)), y0 = fy | 0, wy = fy - y0;
            for (let x = 0; x < W; x++) {
                const a = A[y * W + x];
                if (!a) continue;
                const fx = Math.min(m - 1.001, Math.max(0, (x + 0.5) * m * k / W - 0.5)), x0 = fx | 0, wx = fx - x0;
                const i0 = (y0 * m + x0) * 4, i1 = i0 + 4, i2 = i0 + m * 4, i3 = i2 + 4, di = (y * W + x) * 4;
                for (let c = 0; c < 3; c++) out[di + c] = ((bl[i0 + c] * (1 - wx) + bl[i1 + c] * wx) * (1 - wy) + (bl[i2 + c] * (1 - wx) + bl[i3 + c] * wx) * wy) * dim;
                out[di + 3] = a;
            }
        }
        return out;
    }
    const src = blurCover(px, n, r);
    for (let y = 0; y < H; y++) {
        const sy = Math.floor(y * n * k / H) * n;   // crop as the small cover's
        for (let x = 0; x < W; x++) {
            const a = A[y * W + x];
            if (!a) continue;
            const si = (sy + Math.floor(x * n * k / W)) * 4, di = (y * W + x) * 4;
            out[di] = src[si] * dim; out[di + 1] = src[si + 1] * dim; out[di + 2] = src[si + 2] * dim; out[di + 3] = a;
        }
    }
    return out;
}

/**
 * Settings > Music backdrop edges: Like BMW's (Dec 22, Aref: the edges aren't as good as BMW's at the bottom left, the right and
 * the top; he needed a strong fade to keep the numbers readable). BMW draws its art under the numbers, the needle and the
 * ring's glow, up to the ring; we can only draw over them. So the art is drawn twice from one picture, in shaders:
 *   over    as before, but fading out over the last RING_BAND px before the ring and round each number (NUMBERS)
 *   light   to the very edge, each channel the lighter of the art and what BMW drew there (blend max): BMW's white numbers,
 *           orange needle and glow stay as they are, the art shows between them
 * The inner edge beside the map is crisp to the bottom corner, as BMW's. Needs the cluster tool's render_state.
 */
const AW = 416, AH = 416;           // the art's picture (over the whole box, 525 x 520 cluster px) and its two masks
const RING_BAND = 42, INNER_EDGE = 5, OUTER_EDGE = 26, NUM_PAD = 3, NUM_SOFT = 12;     // cluster px
// what BMW draws over the face, from Aref's Cluster test grid photos (Dec 16), cluster px: x0, y0, x1, y1
const NUMBERS = [[1185, 71, 1269, 105], [1336, 83, 1395, 117], [1469, 100, 1530, 138], [1576, 151, 1639, 184], [1668, 228, 1730, 260],
    [1741, 324, 1777, 364], [1687, 524, 1719, 549],
    [1515, 566, 1577, 606], [1480, 588, 1622, 622]];      // (and, from his Nov 17 and 19 photos, a few px either way: OFF with the engine off, Power %)
/** The two masks (AW x AH bytes): { over, light }. The numbers stay where they are on the cluster when the box moves (box: boxRect()). */
function bmwMasks(box) {
    const w = (px) => px / BG.w, geo = FULL_GEO, sides = (ring, inner) => ({ ring: w(ring), inner: w(inner), opacity: 1 });
    const over = Uint8Array.from(backdropMask('bmw', sides(RING_BAND, INNER_EDGE), geo, AW, AH)), light = backdropMask('bmw', sides(OUTER_EDGE, INNER_EDGE), geo, AW, AH);
    NUMBERS.forEach((n) => {
        const kx = box.w / AW, ky = box.h / AH, R = NUM_PAD + NUM_SOFT;
        const x0 = Math.max(0, Math.floor((n[0] - R - box.x) / kx)), x1 = Math.min(AW, Math.ceil((n[2] + R - box.x) / kx));
        const y0 = Math.max(0, Math.floor((n[1] - R - box.y) / ky)), y1 = Math.min(AH, Math.ceil((n[3] + R - box.y) / ky));
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
            const X = box.x + (x + 0.5) * kx, Y = box.y + (y + 0.5) * ky;
            const d = Math.hypot(Math.max(n[0] - X, 0, X - n[2]), Math.max(n[1] - Y, 0, Y - n[3])), t = Math.max(0, Math.min(1, (d - NUM_PAD) / NUM_SOFT));
            over[y * AW + x] *= t * t * (3 - 2 * t);
        }
    });
    return { over: over, light: light };
}
/** The art over the whole box, dimmed: the sharp cover on its blurred fill (the zoom setting's), the finish's coat baked in. */
function bmwArt(px, n, look) {
    const L = Object.assign({}, DEF_LOOK, look), g = geoFor('bmw', L), k = L.crop || 1, w = L.wax || 0, op = L.opacity;
    const base = g.fill ? soften(px, n, k, FILL_BLUR / FW) : null, r = Math.round((L.blur || 0) * n / 300), src = r >= 1 ? blurCover(px, n, r) : px;
    const out = Buffer.alloc(AW * AH * 4);
    const at = (a, m, u, v, o) => {                      // bilinear, u v 0..1
        const fx = Math.min(m - 1.001, Math.max(0, u * m - 0.5)), fy = Math.min(m - 1.001, Math.max(0, v * m - 0.5)), x0 = fx | 0, y0 = fy | 0, wx = fx - x0, wy = fy - y0;
        const i = (y0 * m + x0) * 4, j = i + m * 4, a0 = (1 - wx) * (1 - wy), a1 = wx * (1 - wy), a2 = (1 - wx) * wy, a3 = wx * wy;
        for (let c = 0; c < 3; c++) o[c] = a[i + c] * a0 + a[i + 4 + c] * a1 + a[j + c] * a2 + a[j + 4 + c] * a3;
    };
    const S = [0, 0, 0], F = [0, 0, 0];
    for (let y = 0; y < AH; y++) {
        const v = (y + 0.5) / AH, lv = (v - g.v0) / g.sv;
        const sheen = 0.13 * (1 - v) + 0.07 * Math.exp(-Math.pow((v - 0.22) / 0.09, 2)), shade = 0.16 * Math.max(0, (v - 0.55) / 0.45);   // (waxCoat's)
        const white = sheen >= shade, wa = w * Math.max(0, white ? sheen - shade * 0.5 : shade - sheen * 0.5);
        for (let x = 0; x < AW; x++) {
            const u = (x + 0.5) / AW, lu = (u - g.u0) / g.su, o = (y * AW + x) * 4;
            let q = 1;
            if (g.feather) { const f = Math.max(0, Math.min(1, Math.min(lu, 1 - lu, lv, 1 - lv) / g.feather)); q = f * f * (3 - 2 * f); }
            if (q > 0) at(src, n, lu * k, lv * k, S);
            if (q < 1) at(base.px, base.n, u, v, F);
            for (let c = 0; c < 3; c++) {
                const art = (q < 1 ? F[c] * FILL_DIM * (1 - q) : 0) + (q > 0 ? S[c] * 0.6 * q : 0);
                out[o + c] = (art * (1 - wa) + (white ? 246 : 0) * wa) * op;
            }
            out[o + 3] = 255;
        }
    }
    return out;
}
/** A small soft copy of a cover (a ninth of its pixels), blurred by r of its side. */
function soften(px, n, crop, r) {
    const m = Math.floor(n / 4), sm = Buffer.alloc(m * m * 4), k = n * crop / m;
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) {
        let a = 0, b = 0, c = 0, t = 0;
        for (let yy = Math.floor(y * k); yy < (y + 1) * k; yy++) for (let xx = Math.floor(x * k); xx < (x + 1) * k; xx++) { const i = (Math.min(n - 1, yy) * n + Math.min(n - 1, xx)) * 4; a += px[i]; b += px[i + 1]; c += px[i + 2]; t++; }
        const o = (y * m + x) * 4; sm[o] = a / t; sm[o + 1] = b / t; sm[o + 2] = c / t; sm[o + 3] = 255;
    }
    return { px: blurCover(sm, m, Math.max(1, Math.round(r * m))), n: m };
}
const FX_HEAD = 'precision mediump float;varying vec2 v_uv;uniform sampler2D u_art;uniform sampler2D u_mask;uniform float u_a;void main(){';
const FX_OVER = FX_HEAD + 'gl_FragColor=vec4(texture2D(u_art,v_uv).rgb,texture2D(u_mask,v_uv).r*u_a);}';
const FX_LIGHT = FX_HEAD + 'gl_FragColor=vec4(texture2D(u_art,v_uv).rgb*(texture2D(u_mask,v_uv).r*u_a),0.0);}';

class Slot {
    /** cr: the cluster renderer client (or null); fonts: { bold, med } atlas names; note(line): the app's log. */
    constructor(cr, fonts, note, place, fit) {
        this.cr = cr; this.fonts = fonts; this.note = note;
        this.place = Object.assign({}, DEF, place);
        this.fit = Object.assign({ x: 0, y: 0, scale: 1 }, fit);    // the backdrop's own nudge (Moving: backdrop)
        this.ref = null; this.key = null; this.shown = false; this.at = 0; this.pixels = null;
        this.bg = null; this.sent = null; this.wait = null; this.up = false; this.timers = []; this.bar = null; this.barKey = null; this.barShown = false;
        this.music = { size: 140, bar: 180, thick: 3, time: 'right', back: false, textBack: false }; this.shape = 'bmw'; this.look = Object.assign({}, DEF_LOOK);
    }

    /** Settings > backdrop softness, opacity and fade: redrawn at the next update. */
    setLook(look) {
        const l = Object.assign({}, DEF_LOOK, look);
        if (JSON.stringify(l) !== JSON.stringify(this.look)) {
            const moved = l.zoom !== this.look.zoom || l.zoomAmt !== this.look.zoomAmt;
            this.look = l;
            if (moved) this._bgPlace();          // the zoom moves the sharp layer (and shows or hides the fill)
        }
    }

    /** Settings > Music backdrop: redrawn at the next update. */
    setShape(name) {
        if (SHAPE_NAMES.indexOf(name) < 0) name = 'bmw';
        if (name !== this.shape) { this.shape = name; this._bgPlace(); }
    }

    /** Settings > cover size and bar length (px in the slot's picture). */
    setMusic(o) {
        const m = Object.assign({ size: 140, bar: 180, thick: 3, time: 'right', back: false, textBack: false, ends: 'round' }, o);
        if (JSON.stringify(m) !== JSON.stringify(this.music)) {
            this.music = m; this.key = null; this.barKey = null;
            if (this.bar) { try { const r = this.barRect(); this.cr.set(this.bar, { x: r.x, y: r.y, w: r.w, h: r.h }); } catch (e) { /* next */ } }
        }
    }

    barRect() {
        const r = this.rect(), s = this.place.scale;
        return { x: r.x + Math.round((SW - BAR_W) / 2 * s), y: r.y + Math.round(barTop(this.music.size) * s), w: Math.round(BAR_W * s), h: Math.round(BAR_H * s) };
    }

    /** The sharp backdrop's layer: the zoom setting's part of the box (geoFor). */
    bgRect() {
        const b = this.boxRect(), g = geoFor(this.shape, this.look);
        return { x: Math.round(b.x + g.u0 * b.w), y: Math.round(b.y + g.v0 * b.h), w: Math.round(g.su * b.w), h: Math.round(g.sv * b.h) };
    }
    /** The fill's (and the coat's) layer, and the box the shapes are drawn in. */
    boxRect() {
        const s = this.place.scale, f = this.fit, w = Math.round(BG.w * s * f.scale), h = Math.round(BG.h * s * f.scale);
        // sized from its top-left corner, so Smaller pulls the bottom up off the tach
        const x0 = this.place.x + BG.dx * s - BG.w * s / 2 + f.x, y0 = this.place.y + BG.dy * s - BG.h * s / 2 + f.y;
        return { x: Math.round(x0), y: Math.round(y0), w: w, h: h };
    }

    /**
     * A measuring picture over the right gauge for `ms` (Settings > Cluster test grid; Dec 15, Aref: the backdrop's
     * edge kept missing the 20 / 40 / 60 because their places came from angled photos): lines every 20 cluster px,
     * brighter every 100 with their x,y, and the backdrop's own outline in green, so one photo gives where each number
     * really is in the cluster's own pixels, whatever the photo's angle.
     */
    grid(ms) {
        const X0 = 1150, Y0 = 0, W = 760, H = 720, cv = new Canvas(W, H), B = { font: this.fonts && this.fonts.bold, literal: true };
        const line = (x, y, w, h, c) => cv.roundRect(x, y, w, h, 0, c);
        for (let x = 0; x <= W; x += 20) { const gx = X0 + x; line(Math.min(x, W - 2), 0, gx % 100 ? 1 : 2, H, gx % 100 ? '#ffffff38' : '#ffffffa0'); }
        for (let y = 0; y <= H; y += 20) { const gy = Y0 + y; line(0, Math.min(y, H - 2), W, gy % 100 ? 1 : 2, gy % 100 ? '#ffffff38' : '#ffffffa0'); }
        for (let gy = 100; gy < Y0 + H; gy += 100) for (let gx = 1200; gx < X0 + W; gx += 100) cv.text(gx + ',' + gy, gx - X0 + 3, gy - Y0 - 4, 14, '#ffd60a', B);
        // the backdrop's outline as it's drawn now (the shape in its box)
        const r = this.boxRect(), S = SHAPES[this.shape] || SHAPES.bmw;
        if (S.poly) {
            const P = S.poly.map((q) => [r.x + q[0] * r.w - X0, r.y + q[1] * r.h - Y0]);
            for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; cv.line(a[0], a[1], b[0], b[1], 2, '#30d158'); }
        }
        if (!this.gridRef) this.gridRef = this.cr.image({ target: 'panel', klass: 'content', z: 30, x: X0, y: Y0, w: W, h: H, iw: W, ih: H, sampling: 'nearest', fps: 1, visible: false });
        this.cr.pixels(this.gridRef, null, Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length));
        this.cr.set(this.gridRef, { visible: true });
        this.note('cluster grid: shown for ' + Math.round(ms / 1000) + ' s');
        clearTimeout(this.gridT);
        this.gridT = setTimeout(() => { if (this.gridRef) { this.cr.set(this.gridRef, { visible: false }); this.note('cluster grid: hidden'); } }, ms);
    }

    /** Where the cover sits on the cluster (a layer of its own, over the names' picture). */
    coverRect(n) {
        const r = this.rect(), k = r.w / SW, x0 = (SW - n) / 2, y0 = 106 - Math.round((n - 140) / 2);
        return { x: r.x + Math.round(x0 * k), y: r.y + Math.round(y0 * k), w: Math.round(n * k), h: Math.round(n * k) };
    }
    /** The cover's frame layer: the cover's place with FRAME_M round it. */
    frameRect(n) {
        const r = this.rect(), k = r.w / SW, x0 = (SW - n) / 2 - FRAME_M, y0 = 106 - Math.round((n - 140) / 2) - FRAME_M, fn = n + 2 * FRAME_M;
        return { x: r.x + Math.round(x0 * k), y: r.y + Math.round(y0 * k), w: Math.round(fn * k), h: Math.round(fn * k) };
    }

    /** The cover's layer and its frame's, made on first use (again for another size). */
    _coverLayers() {
        const n = this.music.size || 140;
        if (this.coverRef && this.coverN === n) return;
        [this.coverRef, this.frameRef].forEach((x) => { if (x) { try { this.cr.drop(x); } catch (e) { /* gone */ } } });
        const r = this.coverRect(n), fr = this.frameRect(n), fn = n + 2 * FRAME_M;
        this.coverRef = this.cr.image({ target: 'panel', klass: 'content', z: 25, x: r.x, y: r.y, w: r.w, h: r.h, iw: n, ih: n,
            sampling: 'bilinear', fps: 10, visible: false });
        // BMW's look (Dec 20, Aref's photos of both widgets): a nearly square cover on a thin light frame with a soft
        // shadow, so it stands off the backdrop. Sent once, shown and faded with the cover
        this.frameRef = this.cr.image({ target: 'panel', klass: 'content', z: 24, x: fr.x, y: fr.y, w: fr.w, h: fr.h, iw: fn, ih: fn,
            sampling: 'bilinear', fps: 1, visible: false });
        this.coverN = n; this.sent = null;
        const cv = new Canvas(fn, fn);
        cv.clear([0, 0, 0, 0]);
        softPatch(cv, FRAME_M, FRAME_M, FRAME_M + n, FRAME_M + n, 18, 0.5);
        cv.roundRect(FRAME_M - COVER_FRAME, FRAME_M - COVER_FRAME, n + 2 * COVER_FRAME, n + 2 * COVER_FRAME, COVER_R + COVER_FRAME, [205, 205, 210, 150]);
        this.cr.pixels(this.frameRef, null, Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length));
    }

    /**
     * The song's cover and backdrop from the car's own file, decoded by the cluster tool (its jpeg op, as BMW's widget
     * does it: no pixels sent). False where it can't (an older Cluster Render, a file it refused, one outside
     * CAR_COVERS): the app's own decode then, through the same layers.
     * (Dec 22: the shared copies in /tmp/aref_covers were handed over too; the tool refuses those, and till the next
     * try the layer held the last song's cover)
     */
    showCarCover(title, file) {
        // (nothing sent while the widget is off the cluster: a layer up, even at opacity 0, would take the panel)
        if (!this.ref || !this.shown || !this.cr.jpegs || this.nativeOff || this.nativeBad === title || String(file).indexOf(CAR_COVERS) !== 0) return false;
        if (this._fxOn() || (this.shape !== 'off' && !this.cr.jpegBackdrops)) return false;     // (the tool writes a file into an image layer only, not a shader's picture)
        if (this.sent && this.sent.title === title && this.sent.px) return true;       // ours is up already: no second change
        try { return this._send(title, { file: file }); } catch (e) { this.note('slot: ' + e.message); return false; }
    }

    /** The cluster tool refused a cover file: this song's cover comes from the app's own decode. all: every song's. */
    refused(all) {
        if (all) this.nativeOff = true;
        if (!this.sent || !this.sent.file) return;
        this.nativeBad = this.sent.title;
        this._dark(); this.sent = null; this.wait = null;
    }

    /** Like BMW's edges (bmwMasks): the BMW shape, on a cluster tool that can blend. */
    _fxOn() { return this.look.edges === 'bmw' && this.shape === 'bmw' && !!(this.cr && this.cr.effect && this.cr.renderState); }
    _fxLayers() {
        const b = this.boxRect(), key = [b.x, b.y, b.w, b.h].join();
        if (!this.fx) {
            const mask = () => this.cr.asset({ target: 'panel', format: 'r8', w: AW, h: AH, sampling: 'bilinear' });
            const art = this.cr.asset({ target: 'panel', format: 'rgba8', w: AW, h: AH, sampling: 'bilinear' }), m1 = mask(), m2 = mask();
            const layer = (z, fs, m, o) => {
                const ref = this.cr.effect(Object.assign({ target: 'panel', klass: 'content', z: z, x: b.x, y: b.y, w: b.w, h: b.h, fs: fs, visible: false }, o));
                this.cr.bind(ref, 'u_art', art); this.cr.bind(ref, 'u_mask', m); this.cr.uniform(ref, 'u_a', [0]);
                return ref;
            };
            // (the light one leaves the alpha channel alone: only colours can get lighter)
            this.fx = { art: art, m1: m1, m2: m2, refs: [layer(21, FX_OVER, m1, {}), layer(22, FX_LIGHT, m2, { blend: 'max', color_mask: 'rgb' })], key: null };
        }
        if (this.fx.key !== key) {
            const M = bmwMasks(b), buf = (a) => Buffer.from(a.buffer, a.byteOffset, a.length);
            this.cr.pixels(this.fx.m1, null, buf(M.over)); this.cr.pixels(this.fx.m2, null, buf(M.light));
            this.fx.refs.forEach((x) => this.cr.set(x, { x: b.x, y: b.y, w: b.w, h: b.h }));
            this.fx.key = key;
        }
    }

    /** What the pictures were made with: another shape, look or cover size makes them again. */
    _lookKey() { return this.shape + '|' + (this.music.size || 140) + '|' + JSON.stringify(this.look) + this._fxOn(); }

    /**
     * A song's pictures to the cluster: src { file } (the car's, decoded there) or { px, n } (RGBA square, ours). The
     * layers are up at opacity 0 meanwhile and fade in once written (_check). (Till Dec 22 they were hidden, and the
     * cluster writes only layers that are up: no write was ever counted, and covers waited 3 s or more)
     */
    _send(title, src) {
        const fx = this._fxOn() && !src.file;
        this._coverLayers();
        if (fx) this._fxLayers();
        this._dark();
        const L = this.look, k = L.crop || 1, bd = this.shape !== 'off' && !!this.bg, geo = bd ? geoFor(this.shape, L) : null;
        const need = bd ? [fx ? 'art' : '21', '25'] : ['25'], W = this.writesNow || {}, from = {};
        need.forEach((z) => { from[z] = W[z] || 0; });
        if (src.file) {
            if (bd && !this._masks(geo)) return false;
            if (bd && geo.fill && this.fill && this.fillMaskRef) this.cr.jpeg(this.fill, src.file, { crop: k, blur: FILL_BLUR, dim: FILL_DIM, mask: this.fillMaskRef });
            if (bd && !this.cr.jpeg(this.bg, src.file, { crop: k, blur: Math.round((L.blur || 0) / k), dim: 0.6, mask: this.maskRef })) return false;
            if (!this.cr.jpeg(this.coverRef, src.file, { crop: k, radius: COVER_R })) return false;
        } else {
            this.cr.pixels(this.coverRef, null, coverPicture(src.px, src.n, this.coverN, k));
            if (fx) this.cr.pixels(this.fx.art, null, bmwArt(src.px, src.n, L));
            else if (bd && geo.fill && this.fill) this.cr.pixels(this.fill, null, drawBackdrop(src.px, src.n, this.shape, L, { geo: FULL_GEO, w: FW, h: FH, dim: FILL_DIM, blur: FILL_BLUR }));
            if (bd && !fx) this.cr.pixels(this.bg, null, drawBackdrop(src.px, src.n, this.shape, L));
        }
        this.sent = { title: title, file: src.file || null, px: src.px || null, n: src.n || 0, look: this._lookKey() };
        this.wait = { need: need, from: from, at: Date.now() };
        clearInterval(this.waitT);
        this.waitT = setInterval(() => { try { if (this.cr.status) this.cr.status(); this._check(); } catch (e) { /* next */ } }, WAIT_POLL_MS);
        if (this.waitT.unref) this.waitT.unref();
        this.note('slot: cover' + (bd ? ' and backdrop' : '') + (src.file ? ' from the car file natively (' + require('path').basename(src.file) + ')' : ' drawn here'));
        return true;
    }

    /** The backdrop's shape as r8 assets for the cluster tool, sent once a shape and look. */
    _masks(geo) {
        const mk = this.shape + JSON.stringify(Object.assign({}, this.look, { blur: 0, crop: 1, wax: 0 }));
        const one = (ref, was, w, h, g) => {
            if (was === mk) return true;
            const A = backdropMask(this.shape, this.look, g, w, h);
            return this.cr.pixels(ref, null, Buffer.from(A.buffer, A.byteOffset, A.length)) !== false;
        };
        if (!this.maskRef) { this.maskRef = this.cr.asset({ target: 'panel', format: 'r8', w: BW, h: BH }); this.maskSent = null; }
        if (!this.maskRef || !one(this.maskRef, this.maskSent, BW, BH, geo)) return false;
        this.maskSent = mk;
        if (!geo.fill) return true;
        if (!this.fillMaskRef) { this.fillMaskRef = this.cr.asset({ target: 'panel', format: 'r8', w: FW, h: FH }); this.fillMaskSent = null; }
        if (this.fillMaskRef && one(this.fillMaskRef, this.fillMaskSent, FW, FH, FULL_GEO)) this.fillMaskSent = mk;
        return true;
    }

    /** The cluster's counts of our layers' writes, from its status (strip.js). */
    writes(lw) { this.writesNow = lw; if (Object.keys(lw).length) this.countsCome = true; if (this.wait) this._check(); }

    /** Written (or waited long enough): cover, frame and backdrop fade in as one. */
    _check() {
        const w = this.wait;
        if (!w) { clearInterval(this.waitT); return; }
        const now = this.writesNow || {}, ms = Date.now() - w.at;
        // (a count under the last one: the cluster tool started again, counting from 0)
        const done = w.need.every((z) => now[z] !== undefined && (now[z] > w.from[z] || (now[z] < w.from[z] && now[z] > 0)));
        if (!done && ms < (this.countsCome ? WAIT_MS : WAIT_BLIND_MS)) return;
        clearInterval(this.waitT); this.wait = null;
        this.note('slot: cover on the cluster ' + ms + ' ms after it was sent' + (done ? '' : ' (no write count seen)'));
        if (this.shown) this._in();
    }

    /** Every song layer set as one: the cover, its frame and the backdrop. */
    _songSet(o) {
        if (this.coverRef) { this.cr.set(this.coverRef, o); this.cr.set(this.frameRef, o); }
        if (this.bg) this._bgSet(this.shape === 'off' ? { visible: false } : o);
    }
    _steps(list, ms) {
        this._still();
        this._songSet({ opacity: list[0] });
        list.slice(1).forEach((o, i) => this.timers.push(setTimeout(() => { try { this._songSet({ opacity: o }); } catch (e) { /* gone */ } }, ms * (i + 1))));
    }
    _still() { (this.timers || []).forEach(clearTimeout); this.timers = []; }
    /** At opacity 0 at once, still up: the cluster writes the next pictures into them. */
    _dark() { this._still(); this.up = false; this._songSet({ opacity: 0, visible: true }); }
    _in() { this.up = true; this._songSet({ visible: true, opacity: 0 }); this._steps(FADE_STEPS, FADE_STEP_MS); if (this.onIn) this.onIn(this.sent && this.sent.title); }
    _out() { if (!this.up) return; this.up = false; this._steps(FADE_OUT, FADE_STEP_MS); }

    rect() {
        const s = this.place.scale, w = Math.round(SW * s), h = Math.round(SH * s);
        return { x: Math.round(this.place.x - w / 2), y: Math.round(this.place.y - h / 2), w: w, h: h };
    }

    create() {
        if (!this.cr || this.ref) return;
        try {
            const r = this.rect();
            this.ref = this.cr.image({ target: 'panel', klass: 'content', z: 23, x: r.x, y: r.y, w: r.w, h: r.h, iw: SW, ih: SH,
                sampling: 'bilinear', fps: 10, visible: false });
            const b = this.bgRect(), x = this.boxRect();
            // (Music backdrop zoom > Blurred fill) the soft copy under the sharp cover, across the box
            this.fill = this.cr.image({ target: 'panel', klass: 'content', z: 20, x: x.x, y: x.y, w: x.w, h: x.h, iw: FW, ih: FH,
                sampling: 'bilinear', fps: 10, visible: false });
            this.bg = this.cr.image({ target: 'panel', klass: 'content', z: 21, x: b.x, y: b.y, w: b.w, h: b.h, iw: BW, ih: BH,
                sampling: 'bilinear', fps: 10, visible: false });
            // the finish's coat over it (Settings > Music backdrop finish): shown and faded with it
            this.wax = this.cr.image({ target: 'panel', klass: 'content', z: 22, x: x.x, y: x.y, w: x.w, h: x.h, iw: BW, ih: BH,
                sampling: 'bilinear', fps: 1, visible: false });
            this.waxSent = null;
            const k = this.barRect();
            this.bar = this.cr.image({ target: 'panel', klass: 'content', z: 24, x: k.x, y: k.y, w: k.w, h: k.h, iw: BAR_W, ih: BAR_H,
                sampling: 'bilinear', fps: 2, visible: false });
        } catch (e) { this.note('slot: ' + e.message); }
    }

    /**
     * The bar's picture to the cluster: whole the first time (and after a new song or look), else only the columns that
     * changed, in runs (the time's digits, the bar's moving end: a few KB a second instead of the 67 KB picture). The
     * client keeps the whole picture, so a reconnect still sends all of it (as the strip's _sendStrip).
     */
    _sendBar(px, full) {
        const was = this.barPx;
        this.barPx = px;
        if (full || !was || was.length !== px.length) { this.cr.pixels(this.bar, null, px); return; }
        const W = BAR_W, H = BAR_H, runs = [];
        let r = null;
        for (let x = 0; x < W; x++) {
            let y0 = -1, y1 = -1;
            for (let y = 0; y < H; y++) {
                const o = (y * W + x) * 4;
                if (px[o] !== was[o] || px[o + 1] !== was[o + 1] || px[o + 2] !== was[o + 2] || px[o + 3] !== was[o + 3]) { if (y0 < 0) y0 = y; y1 = y; }
            }
            if (y0 < 0) continue;
            if (r && x - r.x1 <= 24) { r.x1 = x; r.y0 = Math.min(r.y0, y0); r.y1 = Math.max(r.y1, y1); }
            else { r = { x0: x, x1: x, y0: y0, y1: y1 }; runs.push(r); }
        }
        runs.forEach((b) => {
            const w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1, out = Buffer.alloc(w * h * 4);
            for (let y = 0; y < h; y++) px.copy(out, y * w * 4, ((b.y0 + y) * W + b.x0) * 4, ((b.y0 + y) * W + b.x0 + w) * 4);
            this.barBytes = (this.barBytes || 0) + out.length;
            this.cr.pixels(this.bar, [{ x: b.x0, y: b.y0, w: w, h: h }], out);
        });
    }

    /**
     * The song's cover and backdrop kept to m (content()'s music, m.bg: { px, n } our decode of its cover, or null while it
     * loads). Another song: the last one's fade out as one at once, never under this one's names.
     */
    _song(m) {
        const S = this.sent;
        if (!m) {
            // off the cluster (another app's panel, no song): kept, for when this song is back
            if (this.wait) { this.wait = null; this.sent = null; }          // not written yet: sent again then
            if (this.up || this.lit) { this._still(); this.up = false; this.lit = false; this._songSet({ visible: false, opacity: 0 }); }
            return;
        }
        this.lit = true;
        if (S && S.title !== m.title) { this._out(); this.sent = null; this.wait = null; this.nativeBad = null; }
        const now = this.sent, look = this._lookKey();
        if (now && now.look !== look) this._send(now.title, now.file ? { file: now.file } : { px: now.px, n: now.n });    // another shape or look
        else if (m.bg && !(now && (now.file || now.px === m.bg.px))) this._send(m.title, m.bg);                           // (or the car's picture replaced iTunes')
        else if (now && !this.wait && !this.up) this._in();
    }

    /** The names' picture: whole the first time, then only the rows that changed (a new song: ~150 KB instead of 700). */
    _sendPicture(px) {
        const was = this.pixels, row = SW * 4;
        this.pixels = px;
        if (!was) { this.cr.pixels(this.ref, null, px); return; }
        let y0 = 0, y1 = SH - 1;
        while (y0 < SH && !px.compare(was, y0 * row, (y0 + 1) * row, y0 * row, (y0 + 1) * row)) y0++;
        if (y0 === SH) return;
        while (y1 > y0 && !px.compare(was, y1 * row, (y1 + 1) * row, y1 * row, (y1 + 1) * row)) y1--;
        this.cr.pixels(this.ref, [{ x: 0, y: y0, w: SW, h: y1 - y0 + 1 }], px.slice(y0 * row, (y1 + 1) * row));
    }

    /** want: the bottom strip is on the cluster now; c: content() or null. */
    /** The widget's text and bar faded in steps (its cover and backdrop fade by themselves, _out / _in): for the full map. */
    fade(out) {
        if (!!out === !!this.faded || !this.ref) return;
        this.faded = !!out;
        (this.fadeTimers || []).forEach(clearTimeout);
        const n = 8;
        this.fadeTimers = Array.from({ length: n }, (x, i) => setTimeout(() => {
            const k = (i + 1) / n, a = out ? 1 - k : k;
            try { [this.ref, this.bar].forEach((r) => { if (r) this.cr.set(r, { opacity: a }); }); } catch (e) { /* next */ }
        }, i * 28));
    }

    update(want, c) {
        if (!this.ref) return;
        try {
            const show = !!(want && c);
            if (show) {
                if (c.music) { c.music.size = this.music.size; c.music.back = !!this.music.textBack; c.music.barBack = !!this.music.back; c.music.bmw = this._fxOn(); c.music.barW = this.music.bar; c.music.barTime = this.music.time; }
                const key = JSON.stringify(c, (k, v) => (k === 'cover' || k === 'bg' || k === 'pos' ? undefined : v));
                const now = Date.now();
                if (key !== this.key && now - this.at >= MIN_MS) {
                    this.key = key; this.at = now;
                    this._sendPicture(draw(c, this.fonts));
                }
            }
            if (show !== this.shown) { this.shown = show; this.cr.set(this.ref, { visible: show }); this.note('slot: ' + (show ? 'show' : 'hide')); }
            // the progress bar: its own small picture, at most once a second
            const bm = show && c && c.music && c.music.dur && c.music.pos !== null ? c.music : null;
            if (this.bar && bm) {
                const bk = Math.floor(bm.pos / 1000) + '/' + bm.dur + '/' + JSON.stringify(this.music);
                if (bk !== this.barKey) { const full = !this.barKey; this.barKey = bk; this._sendBar(drawBar(bm, this.fonts, { w: this.music.bar, h: this.music.thick, time: this.music.time, ends: this.music.ends, light: this._fxOn() }), full); }
            }
            if (this.bar && !!bm !== this.barShown) { this.barShown = !!bm; this.cr.set(this.bar, { visible: !!bm }); }
            this._song(show && c.music ? c.music : null);
        } catch (e) { this.note('slot: ' + e.message); }
    }

    /** Every backdrop layer where it belongs (the sharp one at the zoom's square, the fill and the coat over the box). */
    _bgPlace() {
        if (!this.bg) return;
        try {
            if (this.fx) this._fxLayers();
            const b = this.bgRect(), x = this.boxRect();
            this.cr.set(this.bg, { x: b.x, y: b.y, w: b.w, h: b.h });
            if (this.fill) this.cr.set(this.fill, { x: x.x, y: x.y, w: x.w, h: x.h });
            if (this.wax) this.cr.set(this.wax, { x: x.x, y: x.y, w: x.w, h: x.h });
            if (this.fill && (this._fxOn() || !geoFor(this.shape, this.look).fill)) this.cr.set(this.fill, { visible: false });
        } catch (e) { /* next */ }
    }
    /** The backdrop's layer (its fill, and the finish's coat on it, when there are) set as one. */
    _bgSet(o) {
        const fx = this._fxOn();
        if (this.fx) this.fx.refs.forEach((x) => {
            if (o.opacity !== undefined) this.cr.uniform(x, 'u_a', [o.opacity]);
            if (o.visible !== undefined || !fx) this.cr.set(x, { visible: fx && !!o.visible });
        });
        if (fx) { if (this.plain !== false) { this.plain = false; [this.bg, this.fill, this.wax].forEach((x) => { if (x) this.cr.set(x, { visible: false }); }); this.waxSent = null; } return; }
        this.plain = true;
        this.cr.set(this.bg, o);
        if (this.fill) { if (geoFor(this.shape, this.look).fill) this.cr.set(this.fill, o); else this.cr.set(this.fill, { visible: false }); }
        if (!this.wax) return;
        const on = (this.look.wax || 0) > 0 && this.shape !== 'off';
        if (on) {
            const k = this.shape + JSON.stringify(this.look);
            if (this.waxSent !== k) { this.cr.pixels(this.wax, null, waxCoat(this.shape, this.look)); this.waxSent = k; }
            this.cr.set(this.wax, o);
        } else if (this.waxSent !== 'off') { this.cr.set(this.wax, { visible: false }); this.waxSent = 'off'; }
    }

    move(place, fit) {
        this.place = Object.assign({}, DEF, place);
        if (fit) this.fit = Object.assign({ x: 0, y: 0, scale: 1 }, fit);
        if (this.ref) { try { const r = this.rect(); this.cr.set(this.ref, { x: r.x, y: r.y, w: r.w, h: r.h }); } catch (e) { /* next */ } }
        if (this.bar) { try { const k = this.barRect(); this.cr.set(this.bar, { x: k.x, y: k.y, w: k.w, h: k.h }); } catch (e) { /* next */ } }
        this._bgPlace();
        if (this.coverRef) { try { const c = this.coverRect(this.coverN); this.cr.set(this.coverRef, { x: c.x, y: c.y, w: c.w, h: c.h }); } catch (e) { /* next */ } }
        if (this.frameRef) { try { const c = this.frameRect(this.coverN); this.cr.set(this.frameRef, { x: c.x, y: c.y, w: c.w, h: c.h }); } catch (e) { /* next */ } }
    }
}

module.exports = { Slot, bmwMasks, bmwArt, NUMBERS, coverPicture, maskJs: (a, b, c, d, e) => backdropMask(a, b, c, d, e, true), SLOTS, SHAPE_NAMES, drawBar, DEF, SW, SH, BW, BH, content, draw, drawBackdrop, waxCoat, geoFor, backdropMask, FULL_GEO, FW, FH, BG, gearText };
