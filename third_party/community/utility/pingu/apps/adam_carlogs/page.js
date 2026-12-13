'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * page.js - what Car Logs shows, as state and drawing (no I/O, so the tests drive it): the question, "Collecting...",
 * the QR code of the file's address with three steps and the minutes left (or the hotspot it waits for), "Downloaded",
 * an error, or the helper missing. The page text is English and drawn literally (the adam_ apps are not localized).
 *
 *   const p = new Page({ QR, clock })   clock(): milliseconds that only go forward (default process.hrtime)
 *   p.event(ev)        a helper or client event ({ev:'carlogs', state, ...})
 *   p.collecting()     Collect was pressed and the client connected
 *   p.canCollect()     Collect starts a collection in this state
 *   p.buttons()        {BTN_COLLECT, BTN_OFF}: which bar buttons show
 *   p.lines()          [{text, size, tone}] the text the page draws (tone: text, dim, warn, crit)
 *   p.draw(cv, theme)  onto a 1600 x 520 canvas (fillRect and text only: both kit surfaces have them)
 */
const URL_RE = /^http:\/\/(\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})\/#[0-9a-f]{32}$/;
const COLLECT_MS = 150000;   // no answer by then: an error (the helper gives its collector 120 s)
const MIN_MAX = 10;          // the helper serves the file 10 minutes at most
const W = 1600, H = 520, X0 = 40;
const LIT = { literal: true }, LITB = { literal: true, font: 'bold' };

// milliseconds from a clock that never goes back (KB-ANY-204: the car's clock can jump)
function mono() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }

function Page(o) {
    this.QR = (o && o.QR) || null;
    this.clock = (o && o.clock) || mono;
    this.st = { state: 'confirm', url: null, expires: 0, at: this.clock(), error: null };
}
Page.prototype.event = function (m) {
    const st = this.st;
    if (!m || m.ev !== 'carlogs') return;
    Object.assign(st, { at: this.clock(), url: null, expires: 0, error: null });
    if (m.state === 'collecting' || m.state === 'done' || m.state === 'missing') st.state = m.state;
    else if (m.state === 'ready') {
        st.state = 'ready';
        st.url = typeof m.url === 'string' && URL_RE.test(m.url) ? m.url : null;
        st.expires = typeof m.expires === 'number' && m.expires > 0 ? m.expires : 0;
    } else if (m.state === 'error') {
        st.state = 'error';
        st.error = typeof m.error === 'string' && m.error ? m.error.replace(/[^\x20-\x7e]/g, '?').slice(0, 120) : 'failed';
    } else st.state = 'confirm';   // off: asked first again
};
Page.prototype.collecting = function () { Object.assign(this.st, { state: 'collecting', at: this.clock(), url: null, error: null }); };
Page.prototype.canCollect = function () { return ['confirm', 'error', 'done', 'missing'].indexOf(this.state()) >= 0; };
Page.prototype.state = function () {
    const st = this.st;
    if (st.state === 'collecting' && this.clock() - st.at > COLLECT_MS) Object.assign(st, { state: 'error', error: 'no answer' });
    return st.state;
};
Page.prototype.buttons = function () {
    const s = this.state();
    return { BTN_COLLECT: this.canCollect(), BTN_OFF: s === 'collecting' || s === 'ready' };
};
// minutes the share has left, from when its state came (never the wall clock), 1 to 10
Page.prototype.minutes = function () {
    const left = Math.ceil((this.st.expires * 1000 - (this.clock() - this.st.at)) / 60000);
    return Math.max(1, Math.min(MIN_MAX, left));
};
Page.prototype.lines = function () {
    const s = this.state(), st = this.st;
    const L = (text, size, tone) => ({ text, size, tone });
    if (s === 'ready' && st.url) {
        const m = URL_RE.exec(st.url);
        return [L('1. Connect the phone to the car\'s Wi-Fi hotspot', 32, 'text'), L('2. Scan this code with its camera', 32, 'text'),
            L('3. Save the file, then send it to Claude', 32, 'text'),
            L('Address ' + m[1] + ':' + m[2] + ' · turns off by itself in ' + this.minutes() + ' min', 22, 'dim')];
    }
    if (s === 'ready') {
        return [L('Waiting for the car\'s Wi-Fi hotspot', 30, 'text'), L('Turn on the car\'s Wi-Fi hotspot, then the code shows here', 24, 'dim'),
            L('The file is kept for ' + this.minutes() + ' min', 24, 'dim')];
    }
    if (s === 'collecting') return [L('Collecting...', 30, 'text'), L('This can take up to 2 minutes. Turn off stops it.', 24, 'dim')];
    if (s === 'done') return [L('Downloaded. The file is gone from the car.', 30, 'text'), L('Collect makes a new one.', 24, 'dim')];
    if (s === 'missing') {
        return [L('The Car Logs helper is not running yet.', 30, 'text'),
            L('After installing, it starts with the next start of the head unit.', 24, 'dim'),
            L('Still here after that: remove Car Logs in the Store and install it again.', 24, 'dim')];
    }
    const out = [L('Collect the car\'s logs into one file for your phone?', 30, 'text'),
        L('Read-only: nothing on the car changes. Addresses and ids are removed first.', 24, 'dim'),
        L('Park first, then press Collect.', 24, 'dim')];
    if (s === 'error') out.push(L('Could not collect the logs: ' + st.error, 24, 'crit'));
    return out;
};
Page.prototype.draw = function (cv, t) {
    const tone = { text: t.text, dim: t.dim, warn: t.warn, crit: t.crit };
    const lines = this.lines();
    const code = this.state() === 'ready' && !!this.st.url;
    let x = X0, y = 90;
    if (code && this.QR) {
        // the code on the left, as big as the page allows; the steps right of it (RideTube's layout)
        const n = (() => { try { return this.QR.encode(this.st.url).length; } catch (e) { return 0; } })();
        if (n) {
            const mod = Math.max(4, Math.min(12, Math.floor((H - 40) / (n + 8)))), side = (n + 8) * mod;
            this.QR.draw(cv, this.st.url, X0, Math.round((H - side) / 2), mod);
            x = X0 + side + 48;
        }
        y = 150;
    }
    lines.forEach((l, i) => {
        cv.text(l.text, x, y, l.size, tone[l.tone] || t.text, i === 0 && !code ? LITB : LIT);   // (the steps: no heading)
        y += l.size + 26;
    });
};

module.exports = { Page, URL_RE, COLLECT_MS, W, H };
