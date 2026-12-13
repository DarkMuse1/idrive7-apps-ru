'use strict';
/**
 * fonts.js - loads the pre-baked glyph atlases (kit/runtime/fonts/*.json,
 * made by kit/tools/bake_fonts.py) and picks the best size for a request.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const DIR = path.join(__dirname, 'fonts');
const families = Object.create(null);

const PLAIN = {
    0x2018: 0x27,
    0x2019: 0x27,
    0x201c: 0x22,
    0x201d: 0x22,
    0x2013: 0x2d,
    0x2014: 0x2d,
    0x00a0: 0x20,
    0x3000: 0x20,
    0xff08: 0x28,
    0xff09: 0x29,
    0xff5e: 0x7e,
    0xff01: 0x21,
    0xff1f: 0x3f,
    0xff1a: 0x3a,
};

function hasGlyph(font, cp) {
    return Boolean(font && font.glyphs && Object.prototype.hasOwnProperty.call(font.glyphs, cp));
}

function inflateFont(f) {
    if (f && !f.alpha && f._alpha) {
        f.alpha = zlib.inflateSync(Buffer.from(f._alpha, 'base64'));
        f._alpha = null;
    }
    return f;
}

function family(name) {
    if (families[name] !== undefined) return families[name];
    let fam = null;
    try {
        const j = JSON.parse(fs.readFileSync(path.join(DIR, name + '.json'), 'utf8'));
        fam = j.sizes.map((s) => ({
            size: s.size, ascent: s.ascent, descent: s.descent, atlasW: s.atlasW, atlasH: s.atlasH,
            glyphs: s.glyphs, _alpha: s.alpha, alpha: null, family: name, cacheKey: j.cacheKey || '',
        }));
    } catch (e) { fam = null; }
    families[name] = fam;
    return fam;
}

/** Smallest baked size >= requested (downscaling looks better), else largest. */
function get(name, size, text) {
    // Shared supplemental atlases avoid duplicating glyphs in every numeric size.
    if (text && /[\u1100-\u11ff\u3130-\u318f\ua960-\ua97f\uac00-\ud7ff]/.test(text)) name = 'korean';
    else if (text && /[\u3000-\u9fff\uff00-\uffef]/.test(text)) name = 'cjk';
    else if (text && /[\u0400-\u04ff]/.test(text)) name = 'cyrillic';
    const fam = family(name) || family('label');
    if (!fam) return null;
    let best = null;
    for (const f of fam) if (f.size >= size && (!best || f.size < best.size)) best = f;
    if (!best) best = fam[fam.length - 1];
    if (!best.alpha) best.alpha = zlib.inflateSync(Buffer.from(best._alpha, 'base64'));
    return best;
}

/*
 * GPU pieces of a tall atlas. The renderer keeps every app's atlases in one shared texture of two
 * 1024 x 4096 columns, first come first served, until it restarts. The Korean atlas (1024 x 2976)
 * needs one stretch of 2976 rows; once the English atlases of the apps running before it (HUD,
 * cluster, numbers) took more than 1120 rows of each column, it no longer fitted and every app's
 * Hangul was blank ("glyph atlas texture full") while Latin text still showed. Pieces of at most
 * PIECE_H rows fit in the gaps. Each piece is its own atlas (its own id, the same for every app
 * with this font file); the software path and measuring keep the whole atlas.
 */
const PIECE_H = 512;

function pieces(f) {
    if (f._pieces !== undefined) return f._pieces;
    if (!(f.atlasH > PIECE_H)) return (f._pieces = null);
    if (!f.alpha) f.alpha = zlib.inflateSync(Buffer.from(f._alpha, 'base64'));
    const drawn = Object.keys(f.glyphs).filter((k) => f.glyphs[k][2] && f.glyphs[k][3])
        .sort((a, b) => f.glyphs[a][1] - f.glyphs[b][1]);
    const list = [], of = Object.create(null);
    let cur = null;
    for (const k of drawn) {
        const g = f.glyphs[k];
        if (!cur || g[1] + g[3] > cur.y0 + PIECE_H) { cur = { y0: g[1], y1: g[1] + g[3] }; list.push(cur); }
        if (g[1] + g[3] > cur.y1) cur.y1 = g[1] + g[3];
        of[k] = list.length - 1;
    }
    f._pieceOf = of;
    f._pieces = list.map((p, i) => ({
        size: f.size, ascent: f.ascent, descent: f.descent, atlasW: f.atlasW, atlasH: p.y1 - p.y0,
        glyphs: f.glyphs, alpha: f.alpha.subarray(p.y0 * f.atlasW, p.y1 * f.atlasW), family: f.family,
        // the index before other characters: atlasId() sets the lowest bit, so keys ending in .0 / .1 met
        cacheKey: (f.cacheKey || '') + '/piece' + i + 'of' + list.length + 'x' + PIECE_H, y0: p.y0,
    }));
    return f._pieces;
}

/** The piece of f's atlas with glyph cp (f itself when f is short enough); its rows start at .y0. */
function piece(f, cp) {
    const p = pieces(f);
    if (!p) return f;
    const i = f._pieceOf[cp];
    return i === undefined ? f : p[i];
}

/** Whether a family's atlas is there (get() falls back to 'label' for one that isn't). */
function has(name) { return !!family(name); }

/** Resolve glyph for codepoint cp, falling back to CJK/label atlases when primary lacks cp. */
function resolveGlyph(primaryFont, cp) {
    if (!primaryFont) return null;
    if (hasGlyph(primaryFont, cp)) return { font: primaryFont, g: primaryFont.glyphs[cp] };
    const plainCp = PLAIN[cp];
    if (plainCp && hasGlyph(primaryFont, plainCp)) return { font: primaryFont, g: primaryFont.glyphs[plainCp] };
    if (cp > 0x7e) {
        const cjkFam = family('cjk');
        const cjkFont = cjkFam && cjkFam.length ? inflateFont(cjkFam[cjkFam.length - 1]) : null;
        if (cjkFont && hasGlyph(cjkFont, cp)) return { font: cjkFont, g: cjkFont.glyphs[cp] };
    } else if (primaryFont.family === 'cjk' || primaryFont.family === 'korean') {
        const latFam = family('label');
        const latFont = latFam && latFam.length ? inflateFont(latFam[latFam.length - 1]) : null;
        if (latFont && hasGlyph(latFont, cp)) return { font: latFont, g: latFont.glyphs[cp] };
    }
    if (hasGlyph(primaryFont, 63)) return { font: primaryFont, g: primaryFont.glyphs[63] };
    return null;
}

function measureMixed(f, size, s, spacing) {
    if (!f || s === undefined || s === null) return 0;
    const str = String(s);
    const sp = spacing || 0;
    let w = 0;
    let count = 0;
    for (const ch of str) {
        const rg = resolveGlyph(f, ch.codePointAt(0));
        if (rg && rg.g) w += rg.g[6] * (size / rg.font.size);
        count++;
    }
    return w + sp * Math.max(0, count - 1);
}

function measure(f, s) {
    if (!f) return 0;
    return measureMixed(f, f.size, s, 0);
}

module.exports = { get, has, measure, measureMixed, resolveGlyph, piece, PIECE_H };
