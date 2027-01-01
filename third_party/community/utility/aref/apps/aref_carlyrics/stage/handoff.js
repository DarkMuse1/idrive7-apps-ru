'use strict';
/**
 * handoff.js - how the page goes between the no-lyrics stage (a big cover, the names beside it) and the lyrics page, and how one song's name gives way to
 * the next (Jan 1, Aref: skipping from a song with no lyrics, "the titles and stuff overlap and isn't smooth"). One thing at a time in one place: what
 * leaves is gone before what comes in there starts. Pure numbers; main.js draws.
 */
const OUT_MS = 180, IN_MS = 300, LYR_AT = 260, NAMES_AT = 300;
const clamp = (v) => Math.max(0, Math.min(1, v)), ease = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };
/** One song's name to the next, f 0..1 through the change: { old, neu } how much of each shows, never both. */
function names(f) { f = clamp(f); return { old: f < 0.45 ? 1 - ease(f / 0.45) : 0, neu: f > 0.45 ? ease((f - 0.45) / 0.55) : 0 }; }
/**
 * t: ms since the page turned round; toStage: the lyrics are leaving (else they come back); from: how far on the stage it was then (0..1).
 * stage: the names beside the big cover, on the way out (null on the way in: they slide in one by one, stageText); column: the names under the cover on
 * the lyrics page; lyrics: the lyrics themselves.
 */
function parts(t, toStage, from) {
    if (toStage) { const k = (1 - clamp(from)) * (1 - ease(t / OUT_MS)); return { stage: null, column: k, lyrics: k }; }
    return { stage: 1 - ease(t / OUT_MS), column: ease((t - NAMES_AT) / IN_MS), lyrics: ease((t - LYR_AT) / IN_MS) };
}
module.exports = { names, parts, OUT_MS, LYR_AT, NAMES_AT, IN_MS };
