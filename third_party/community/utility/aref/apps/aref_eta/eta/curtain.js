'use strict';
/**
 * curtain.js - the short dark fade when another app's cluster comes (Sport). (Till Dec 31 in fullmap.js; Aref scrapped the full map.)
 */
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

module.exports = { Curtain };
