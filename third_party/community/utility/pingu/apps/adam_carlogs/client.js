'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * client.js - Car Logs' connection to its helper (adam-carlogs-d) on /run/adam-carlogs-d/ctl.sock. Node 8.
 * The helper starts for a connection and ends with it, so one connection is one collection: collect() connects and
 * asks; off() asks the helper to turn the share off; close() drops the connection (the helper then turns it off too).
 *
 *   const c = new Client(sockPath, onEvent, log)
 *   onEvent(ev): the helper's {ev:'carlogs', state, ...} lines, or what went wrong on the way:
 *     {ev:'carlogs', state:'missing'}  no helper listening (not installed yet, or its socket starts at the next boot)
 *     {ev:'carlogs', state:'error', error}  not allowed to reach it, or it stopped before the share was over
 */
const net = require('net');

const BUF_MAX = 64 << 10;
const FINAL = ['off', 'done', 'error'];

function Client(sock, onEvent, log) {
    this.sock = sock;
    this.onEvent = onEvent;
    this.log = log || (() => {});
    this.conn = null;
}
Client.prototype.collect = function () {
    if (this.conn) return false;   // one collection at a time
    const c = net.connect(this.sock);
    let buf = '', last = null;
    this.conn = c;
    c.setEncoding('utf8');
    c.on('connect', () => c.write(JSON.stringify({ cmd: 'collect' }) + '\n'));
    c.on('data', (d) => {
        buf += d;
        if (buf.length > BUF_MAX) { this.log('helper: answered too much'); c.destroy(); return; }
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            let m = null;
            try { m = JSON.parse(line); } catch (e) { continue; }
            if (!m || typeof m !== 'object' || m.ev !== 'carlogs' || typeof m.state !== 'string') continue;
            last = m.state;
            if (this.conn === c) this.onEvent(m);
        }
    });
    c.on('error', (e) => {
        if (this.conn !== c) return;
        this.conn = null;
        this.log('helper: ' + (e.code || e.message));
        if (FINAL.indexOf(last) >= 0) return;   // (after its last word: nothing lost)
        if (e.code === 'ENOENT' || e.code === 'ECONNREFUSED') this.onEvent({ ev: 'carlogs', state: 'missing' });
        else if (e.code === 'EACCES') this.onEvent({ ev: 'carlogs', state: 'error', error: 'not allowed to reach the helper' });
        else this.onEvent({ ev: 'carlogs', state: 'error', error: 'the helper stopped' });
    });
    c.on('close', () => {
        if (this.conn !== c) return;
        this.conn = null;
        // a close while a collection or a share was under way, without a final word, is the helper gone
        if (FINAL.indexOf(last) < 0) this.onEvent({ ev: 'carlogs', state: 'error', error: 'the helper stopped' });
    });
    return true;
};
Client.prototype.off = function () {
    if (!this.conn) return false;
    if (this.conn.writable) this.conn.write(JSON.stringify({ cmd: 'off' }) + '\n');
    return true;
};
Client.prototype.close = function () {
    const c = this.conn;
    this.conn = null;
    if (c) c.destroy();
};
Client.prototype.busy = function () { return !!this.conn; };

module.exports = { Client };
