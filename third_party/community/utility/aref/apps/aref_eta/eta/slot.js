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

const SW = 420, SH = 420;   // room around the cover and names for a soft patch's whole fade                               // the picture
// its centre on the cluster: where BMW's own widget sits (its icon and "No active entertainment source", measured
// from Aref's Nov 16 photo: centre x ~1420, y ~292, about 365 x 250 cluster px)
const DEF = { x: 1465, y: 340, scale: 1 };           // (Nov 16: moved toward the gauge's middle, Aref's photo)
const SLOTS = ['off', 'engine', 'temps', 'g', 'clock', 'music'];
const MIN_MS = 150;
const NATIVE_LEAD_MS = 120;        // a native backdrop's fade starts after the tool decoded and wrote it
const BG_WAIT_MS = 3000;           // a new backdrop shown after this long even if no write count came              // (500 held the cover's redraw back up to half a second after the title's)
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
        // the progress bar moves in 5 s steps: the slot is a picture, redrawn only when it changes
        const pos = typeof track.position === 'number' ? Math.floor(track.position / 5000) * 5000 : null;
        const dur = typeof track.duration === 'number' && track.duration > 0 ? track.duration : null;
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
        if (m.back) {
            // Settings > soft black behind the cover and names: an oval shade centred on them, fading out every way,
            // kept inside the picture so no side is cut
            const cy = y0 + (n + 80) / 2, ry = Math.min((n + 80) / 2 + 70, cy, SH - cy), rx = Math.min(SW / 2, ry * 1.25);
            softGlow(cv, SW / 2, cy, rx, ry, 0.66);
        }
        if (m.nativeCover) {
            // the cluster tool draws the cover itself from the car's file (Slot.showCarCover): its own layer here
        } else if (m.cover && m.cover.px) {
            // the cover, scaled into n x n with rounded corners (nearest from the square it came as)
            const src = m.cover.px, sn = m.cover.n, r = 14;
            for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
                const dx = Math.min(x, n - 1 - x), dy = Math.min(y, n - 1 - y);
                if (dx < r && dy < r && Math.hypot(r - dx - 0.5, r - dy - 0.5) > r) continue;
                const k = m.crop || 1, si = ((Math.floor(y * sn * k / n) * sn) + Math.floor(x * sn * k / n)) * 4;   // crop: the art's top-left share (the badge corner off)
                cv._blend(x0 + x, y0 + y, [src[si], src[si + 1], src[si + 2], 255], 1);
            }
        } else noCover(cv, x0, y0, n);
        const C = { align: 'center' };
        cv.text(fit(m.title, 30, SW - 20, B), SW / 2, y0 + n + 42, 30, WHITE, Object.assign({}, B, C));
        cv.text(fit(m.artist, 24, SW - 20, M), SW / 2, y0 + n + 76, 24, GRAY, Object.assign({}, M, { align: 'center' }));
        if (m.barBack && m.dur) {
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
    else cv.text(tt, bx + bw + 10, BAR_Y + 6, 18, GRAY, M);
    return Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length);
}

const BW = 300, BH = 300;                              // the backdrop's picture
// its rect, from the slot's centre: the inside of the right gauge (cluster x 1280-1800, y 90-610 at the default place)
// the backdrop's box on the cluster, from its centre: BMW's music art region in the Flume photo (panel px TL 1269,95
// TR 1705,95 R 1794,357 BR 1646,613 BL 1451,613 ML 1522,357; the slot's centre 1465,340)
const BG = { dx: 66, dy: 14, w: 525, h: 520 };
// Settings > Music backdrop: shapes in the box (0..1 each way), drawn with soft edges
const poly = (pts) => ({ poly: pts });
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
    // BMW's: flat top, the right side follows the gauge, the left side an inverted half diamond (in to ML, back out)
    // the right side runs just inside the Power % numbers (Dec 15, Aref: with a sharp right edge the old line, out at the
    // ring, cut through the 40, 20 and 0): about 16 cluster px clear of each (40, 20, 0 and the battery icon measured
    // from his photo, mapped onto the cluster by the rim's landmarks), so any edge, sharp too, leaves them whole
    // the top slants down under the 80 and the 60 (Dec 15, Aref: "a little bit of clipping near the 60"; they sat
    // 0.06 and 0.10 of the box below its old flat top, so its fade showed behind them)
    // (Dec 15, second photo: about 8 px clear of each number, the top stepping down between the 80 and the 60; the
    // two photos agree within ~0.02 of the box; the left of each number taken as the nearer of the two)
    bmw: poly([[0, 0.07], [0.3, 0.08], [0.37, 0.118], [0.565, 0.13], [0.565, 0.21], [0.735, 0.345], [0.862, 0.535],
        [0.73, 0.98], [0.23, 0.98], [0.42, 0.5]]),   // down to the gauge's rim, the lower left filled (Nov 19 photo)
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
const DEF_LOOK = { top: 0.05, bottom: 0.25, left: 0.05, right: 0.05, opacity: 1, blur: 0, crop: 1, wax: 0 };
/**
 * The shape's alpha (0..255 per backdrop pixel), made once per shape and look, not per song. Each side has its
 * own edge: look.top / bottom / left / right are fade widths in box units (0.015 sharp .. 0.45 a long gradient).
 * An edge's width comes from the way it faces (a slanted edge mixes its two sides), and a pixel's alpha is the
 * lowest over all edges of its distance to that edge over the edge's width, so the fades meet without seams.
 */
let maskKey = null, maskA = null;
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
    const r = Math.max(nx, 0), l = Math.max(-nx, 0), b = Math.max(ny, 0), t = Math.max(-ny, 0);
    return (r * r * L.right + l * l * L.left + b * b * L.bottom + t * t * L.top) / Math.max(1e-6, r * r + l * l + b * b + t * t);
};
function backdropMask(shape, L) {
    const key = shape + JSON.stringify(Object.assign({}, L, { blur: 0, crop: 1, wax: 0 }));   // the mask doesn't depend on the blur, crop or wax
    if (key === maskKey) return maskA;
    const A = new Uint8Array(BW * BH);
    const s0 = SHAPES[shape] || SHAPES.bmw, safe = s0 !== SHAPES.bmw;
    const E = s0.circle ? null : edgesOf(s0);
    for (let y = 0; y < BH; y++) {
        for (let x = 0; x < BW; x++) {
            let u = (x + 0.5) / BW, v = (y + 0.5) / BH, k = 1;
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
            A[y * BW + x] = Math.round(a * 240 * L.opacity);
        }
    }
    maskKey = key; maskA = A;
    return A;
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
    const A = backdropMask(shape, Object.assign({}, L, { opacity: 1 })), out = Buffer.alloc(BW * BH * 4), w = L.wax || 0;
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

function drawBackdrop(px, n, shape, look) {
    const A = backdropMask(shape, Object.assign({}, DEF_LOOK, look));
    // Settings > Music backdrop blur (BMW's art behind its widget is soft, not a second sharp copy of the cover)
    const r = Math.round(((look && look.blur) || 0) * n / 300), k = (look && look.crop) || 1, out = Buffer.alloc(BW * BH * 4);
    if (r >= 3) {
        // (Dec 6) a blurred picture has no fine detail: blurred at a third of its size (each 3x3 averaged), a third of
        // the radius, then read back smoothly (bilinear): ~1/9 of the work, the same soft look
        const m = Math.floor(n / 3), sm = Buffer.alloc(m * m * 4);
        for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) for (let c = 0; c < 3; c++) {
            let t = 0; for (let yy = 0; yy < 3; yy++) for (let xx = 0; xx < 3; xx++) t += px[((y * 3 + yy) * n + x * 3 + xx) * 4 + c];
            sm[(y * m + x) * 4 + c] = t / 9;
        }
        const b = blurCover(sm, m, Math.max(1, Math.round(r / 3)));
        for (let y = 0; y < BH; y++) {
            const fy = Math.min(m - 1.001, Math.max(0, (y + 0.5) * m * k / BH - 0.5)), y0 = fy | 0, wy = fy - y0;
            for (let x = 0; x < BW; x++) {
                const a = A[y * BW + x];
                if (!a) continue;
                const fx = Math.min(m - 1.001, Math.max(0, (x + 0.5) * m * k / BW - 0.5)), x0 = fx | 0, wx = fx - x0;
                const i0 = (y0 * m + x0) * 4, i1 = i0 + 4, i2 = i0 + m * 4, i3 = i2 + 4, di = (y * BW + x) * 4;
                for (let c = 0; c < 3; c++) out[di + c] = ((b[i0 + c] * (1 - wx) + b[i1 + c] * wx) * (1 - wy) + (b[i2 + c] * (1 - wx) + b[i3 + c] * wx) * wy) * 0.6;
                out[di + 3] = a;
            }
        }
        return out;
    }
    px = blurCover(px, n, r);
    for (let y = 0; y < BH; y++) {
        const sy = Math.floor(y * n * k / BH) * n;   // crop as the small cover's
        for (let x = 0; x < BW; x++) {
            const a = A[y * BW + x];
            if (!a) continue;
            const si = (sy + Math.floor(x * n * k / BW)) * 4, di = (y * BW + x) * 4;
            out[di] = px[si] * 0.6; out[di + 1] = px[si + 1] * 0.6; out[di + 2] = px[si + 2] * 0.6; out[di + 3] = a;
        }
    }
    return out;
}

class Slot {
    /** cr: the cluster renderer client (or null); fonts: { bold, med } atlas names; note(line): the app's log. */
    constructor(cr, fonts, note, place, fit) {
        this.cr = cr; this.fonts = fonts; this.note = note;
        this.place = Object.assign({}, DEF, place);
        this.fit = Object.assign({ x: 0, y: 0, scale: 1 }, fit);    // the backdrop's own nudge (Moving: backdrop)
        this.ref = null; this.key = null; this.shown = false; this.at = 0; this.pixels = null;
        this.bg = null; this.bgCover = null; this.bgShown = false; this.bar = null; this.barKey = null; this.barShown = false;
        this.music = { size: 140, bar: 180, thick: 3, time: 'right', back: false, textBack: false }; this.shape = 'bmw'; this.look = Object.assign({}, DEF_LOOK);
    }

    /** Settings > backdrop softness, opacity and fade: redrawn at the next update. */
    setLook(look) {
        const l = Object.assign({}, DEF_LOOK, look);
        if (JSON.stringify(l) !== JSON.stringify(this.look)) { this.look = l; this.bgCover = null; }
    }

    /** Settings > Music backdrop: redrawn at the next update. */
    setShape(name) {
        if (SHAPE_NAMES.indexOf(name) < 0) name = 'bmw';
        if (name !== this.shape) { this.shape = name; this.bgCover = null; }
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

    bgRect() {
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
        const r = this.bgRect(), S = SHAPES[this.shape] || SHAPES.bmw;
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

    /** Where the cover sits on the cluster (its own layer when the cluster tool decodes it). */
    coverRect(n) {
        const r = this.rect(), k = r.w / SW, x0 = (SW - n) / 2, y0 = 106 - Math.round((n - 140) / 2);
        return { x: r.x + Math.round(x0 * k), y: r.y + Math.round(y0 * k), w: Math.round(n * k), h: Math.round(n * k) };
    }

    /**
     * The song's cover from the car's own file, decoded by the cluster tool (its jpeg op; Dec 6: as BMW's widget does,
     * no decode in JavaScript, no pixels sent). False where the tool can't (an older Cluster Render): the app draws it.
     */
    showCarCover(title, file) {
        if (!this.cr || !this.cr.jpegs || this.nativeOff) return false;
        const n = this.music.size || 140;
        if (!this.coverRef || this.coverN !== n) {
            if (this.coverRef) { try { this.cr.drop(this.coverRef); } catch (e) { /* gone */ } }
            const r = this.coverRect(n);
            this.coverRef = this.cr.image({ target: 'panel', klass: 'content', z: 25, x: r.x, y: r.y, w: r.w, h: r.h, iw: n, ih: n,
                sampling: 'bilinear', fps: 2, visible: false });
            this.coverN = n; this.coverShown = false;
        }
        if (!this.cr.jpeg(this.coverRef, file, { crop: this.look.crop || 1, radius: 14 })) return false;
        this.nativeFor = title; this.key = null;
        const bgNative = this._nativeBg(title, file);
        this.note('slot: cover' + (bgNative ? ' and backdrop' : '') + ' from the car file natively (' + require('path').basename(file) + ')');
        return true;
    }

    /** The backdrop's key: its file, shape and look (a new shape or look makes it again from the same file). */
    _nbKey(file) { return 'car:' + file + '|' + this.shape + '|' + JSON.stringify(this.look); }

    /**
     * The backdrop made by the cluster tool from the same car file (its jpeg op with blur, dim and mask; Cluster Render
     * 0.9.2): no decode, blur or 360 KB upload here, so it lands with its cover (Dec 6, Aref: "BMW can do this in an
     * instant"). The shape's alpha goes once as an r8 asset. False where the tool can't: the JavaScript backdrop then.
     */
    _nativeBg(title, file) {
        if (!this.cr || !this.cr.jpegBackdrops || !this.bg || this.shape === 'off' || this.nativeOff) return false;
        try {
            const mk = this.shape + JSON.stringify(Object.assign({}, this.look, { blur: 0, crop: 1, wax: 0 }));
            if (!this.maskRef) { this.maskRef = this.cr.asset({ target: 'panel', format: 'r8', w: BW, h: BH }); this.maskSent = null; }
            if (!this.maskRef) return false;
            if (this.maskSent !== mk) {
                const A = backdropMask(this.shape, this.look);
                if (!this.cr.pixels(this.maskRef, null, Buffer.from(A.buffer, A.byteOffset, A.length))) return false;
                this.maskSent = mk;
            }
            const k = this.look.crop || 1;
            const same = this.bgTitle === title && this.bgShown && !this.bgWait;   // the same song's (JS) backdrop up: written over in place
            if (!same && this.bgShown) this._bgDim();
            if (!this.cr.jpeg(this.bg, file, { crop: k, blur: Math.round((this.look.blur || 0) / k), dim: 0.6, mask: this.maskRef })) return false;
            this.nativeBgFor = title; this.nativeBgFile = file; this.bgCover = this._nbKey(file); this.bgTitle = title;
            this.bgWait = null;
            // (the fade starts once the tool has had time to decode and write it: ~40 ms decode, ~70 ms upload)
            if (!same) { this.bgShown = false; this.bgPending = true; this.fadeLead = NATIVE_LEAD_MS; }
            return true;
        } catch (e) { this.note('slot: native backdrop: ' + e.message); return false; }
    }

    rect() {
        const s = this.place.scale, w = Math.round(SW * s), h = Math.round(SH * s);
        return { x: Math.round(this.place.x - w / 2), y: Math.round(this.place.y - h / 2), w: w, h: h };
    }

    create() {
        if (!this.cr || this.ref) return;
        try {
            const r = this.rect();
            this.ref = this.cr.image({ target: 'panel', klass: 'content', z: 23, x: r.x, y: r.y, w: r.w, h: r.h, iw: SW, ih: SH,
                sampling: 'bilinear', fps: 2, visible: false });
            const b = this.bgRect();
            this.bg = this.cr.image({ target: 'panel', klass: 'content', z: 21, x: b.x, y: b.y, w: b.w, h: b.h, iw: BW, ih: BH,
                sampling: 'bilinear', fps: 1, visible: false });
            // the finish's coat over it (Settings > Music backdrop finish): shown and faded with it
            this.wax = this.cr.image({ target: 'panel', klass: 'content', z: 22, x: b.x, y: b.y, w: b.w, h: b.h, iw: BW, ih: BH,
                sampling: 'bilinear', fps: 1, visible: false });
            this.waxSent = null;
            const k = this.barRect();
            this.bar = this.cr.image({ target: 'panel', klass: 'content', z: 24, x: k.x, y: k.y, w: k.w, h: k.h, iw: BAR_W, ih: BAR_H,
                sampling: 'bilinear', fps: 2, visible: false });
        } catch (e) { this.note('slot: ' + e.message); }
    }

    /** want: the bottom strip is on the cluster now; c: content() or null. */
    update(want, c) {
        if (!this.ref) return;
        try {
            const show = !!(want && c);
            if (show) {
                // (the picture leaves the cover out only once the native one can show: with its backdrop ready)
                if (c.music) c.music.nativeCover = !!(this.coverRef && this.nativeFor && this.nativeFor === c.music.title &&
                    (this.shape === 'off' || !this.bg || ((this.bgTitle === c.music.title || (c.music.bg && this.bgCover === c.music.bg)) && !this.bgWait)));
                if (c.music) { c.music.crop = this.look.crop || 1; c.music.size = this.music.size; c.music.back = !!this.music.textBack; c.music.barBack = !!this.music.back; c.music.barW = this.music.bar; c.music.barTime = this.music.time; }
                const key = JSON.stringify(c, (k, v) => (k === 'cover' || k === 'bg' ? (v ? k : null) : k === 'pos' ? undefined : v));
                const now = Date.now();
                if (key !== this.key && now - this.at >= MIN_MS) {
                    this.key = key; this.at = now;
                    this.pixels = draw(c, this.fonts);
                    this.cr.pixels(this.ref, null, this.pixels);
                }
            }
            if (show !== this.shown) { this.shown = show; this.cr.set(this.ref, { visible: show }); this.note('slot: ' + (show ? 'show' : 'hide')); }
            // the natively drawn cover: shown with the slot, only for the song it was made for
            // the progress bar: its own small picture, at most once a second
            const bm = show && c && c.music && c.music.dur && c.music.pos !== null ? c.music : null;
            if (this.bar && bm) {
                const bk = Math.floor(bm.pos / 1000) + '/' + bm.dur + '/' + JSON.stringify(this.music);
                if (bk !== this.barKey) { this.barKey = bk; this.cr.pixels(this.bar, null, drawBar(bm, this.fonts, { w: this.music.bar, h: this.music.thick, time: this.music.time, ends: this.music.ends })); }
            }
            if (this.bar && !!bm !== this.barShown) { this.barShown = !!bm; this.cr.set(this.bar, { visible: !!bm }); }
            // the music's backdrop: uploaded once per cover (bg: { px, n } the large cover, from c.music.bg)
            const music = show && c && c.music && this.shape !== 'off';
            // the cluster tool's own backdrop for this song (_nativeBg): the JavaScript one isn't made
            const nativeBg = !!(music && this.nativeBgFor && this.nativeBgFor === c.music.title);
            if (nativeBg && this.bgCover !== this._nbKey(this.nativeBgFile)) this._nativeBg(this.nativeBgFor, this.nativeBgFile);   // a new shape or look
            const bg = music && !nativeBg && c.music.bg ? c.music.bg : null;
            // a new song: the last backdrop stays until its cover is ready (no gap), then they cross-fade
            if (this.bg && bg && bg !== this.bgCover) {
                this.bgCover = bg; this.bgTitle = c.music.title;
                // the last song's backdrop out at once, kept 'shown' at opacity 0 so the cluster writes the new one into it;
                // shown again only once the cluster counts that write (writesNow from the status), else after BG_WAIT_MS
                // (Dec 6, Aref: the backdrop showed the last song's picture for half a second, then flipped)
                if (this.bgShown) this._bgDim();
                this.bgWait = { from: this.writesNow && this.writesNow['21'] !== undefined ? this.writesNow['21'] : null, at: Date.now() };
                this.cr.pixels(this.bg, null, drawBackdrop(bg.px, bg.n, this.shape, this.look));
                if (this.onWaitWrite) { try { this.onWaitWrite(); } catch (e) { /* */ } }
                this.bgPending = true;              // (shown below, fading in, once written)
            }
            if (this.bgWait) {
                const w = this.writesNow && this.writesNow['21'];
                if ((this.bgWait.from !== null && w !== undefined && w > this.bgWait.from) || Date.now() - this.bgWait.at > BG_WAIT_MS) {
                    this.note('slot: backdrop on the cluster ' + (Date.now() - this.bgWait.at) + ' ms after it was sent' + (Date.now() - this.bgWait.at > BG_WAIT_MS ? ' (no write count seen)' : ''));
                    this.bgWait = null; this.bgShown = false;     // (so the fade in below runs)
                }
            }
            // with its cover only (never another song's backdrop under this song's names): it fades out while the next
            // cover loads and fades in with it, instead of blinking off and on
            const bgShow = !!bg || nativeBg;
            if (this.bg && !this.bgWait && (bgShow !== this.bgShown || (bgShow && this.bgPending))) { this.bgShown = bgShow; this.bgPending = false; this._bgFade(bgShow, this.fadeLead || 0); }
            // ... and only once this song's backdrop is ready too: cover and backdrop come in together, with the same fade
            // (Dec 6, Aref: the cover came first and the backdrop half a second later: it looked chopped)
            const bgReady = this.shape === 'off' || !this.bg || (c && c.music && this.bgTitle === c.music.title && !this.bgWait);
            const nat = !!(show && c && c.music && this.coverRef && this.nativeFor === c.music.title && bgReady);
            if (nat && c.music.nativeCover !== true) this.key = null;      // (the picture leaves its cover out at the next draw)
            if (this.coverRef && nat !== !!this.coverShown) {
                this.coverShown = nat;
                if (nat) this._fadeIn(this.coverRef, this.fadeLead || 0); else this.cr.set(this.coverRef, { visible: false });
            }
            if (this.coverShown || !this.coverRef) this.fadeLead = 0;
        } catch (e) { this.note('slot: ' + e.message); }
    }

    /** The backdrop's layer (and the finish's coat on it, when there is one) set as one. */
    _bgSet(o) {
        this.cr.set(this.bg, o);
        if (!this.wax) return;
        const on = (this.look.wax || 0) > 0 && this.shape !== 'off';
        if (on) {
            const k = this.shape + JSON.stringify(this.look);
            if (this.waxSent !== k) { this.cr.pixels(this.wax, null, waxCoat(this.shape, this.look)); this.waxSent = k; }
            this.cr.set(this.wax, o);
        } else if (this.waxSent !== 'off') { this.cr.set(this.wax, { visible: false }); this.waxSent = 'off'; }
    }

    /** The backdrop to opacity 0 at once, still shown (the cluster keeps writing into it). */
    _bgDim() {
        (this.bgTimers || []).forEach(clearTimeout);
        this.bgTimers = [];
        try { this._bgSet({ opacity: 0 }); } catch (e) { /* */ }
    }

    /** A layer in with the backdrop's own steps (the cover with its backdrop). */
    _fadeIn(ref, lead) {
        const steps = [0.2, 0.45, 0.7, 0.9, 1];
        this.cr.set(ref, { opacity: 0, visible: true });
        steps.forEach((o, i) => setTimeout(() => { try { this.cr.set(ref, { opacity: o }); } catch (e) { /* gone */ } }, (lead || 0) + 80 * (i + 1)));
    }

    /** The backdrop fades in (on) or out (off) over ~0.4 s in opacity steps (an image layer's opacity is set, not animated). */
    _bgFade(on, lead) {
        (this.bgTimers || []).forEach(clearTimeout);
        this.bgTimers = [];
        const at = (ms, fn) => this.bgTimers.push(setTimeout(() => { try { fn(); } catch (e) { /* next */ } }, ms));
        const steps = [0.2, 0.45, 0.7, 0.9, 1];
        if (on) {
            this._bgSet({ opacity: 0, visible: true });
            steps.forEach((o, i) => at((lead || 0) + 80 * (i + 1), () => this._bgSet({ opacity: o })));
        } else {
            [0.75, 0.5, 0.28, 0.1].forEach((o, i) => at(80 * i, () => this._bgSet({ opacity: o })));
            at(320, () => this._bgSet({ visible: false, opacity: 0 }));
        }
    }

    move(place, fit) {
        this.place = Object.assign({}, DEF, place);
        if (fit) this.fit = Object.assign({ x: 0, y: 0, scale: 1 }, fit);
        if (this.ref) { try { const r = this.rect(); this.cr.set(this.ref, { x: r.x, y: r.y, w: r.w, h: r.h }); } catch (e) { /* next */ } }
        if (this.bar) { try { const k = this.barRect(); this.cr.set(this.bar, { x: k.x, y: k.y, w: k.w, h: k.h }); } catch (e) { /* next */ } }
        if (this.bg) { try { const b = this.bgRect(); this._bgSet({ x: b.x, y: b.y, w: b.w, h: b.h }); } catch (e) { /* next */ } }
        if (this.coverRef) { try { const c = this.coverRect(this.coverN); this.cr.set(this.coverRef, { x: c.x, y: c.y, w: c.w, h: c.h }); } catch (e) { /* next */ } }
    }
}

module.exports = { Slot, SLOTS, SHAPE_NAMES, drawBar, DEF, SW, SH, BW, BH, content, draw, drawBackdrop, waxCoat, gearText };
