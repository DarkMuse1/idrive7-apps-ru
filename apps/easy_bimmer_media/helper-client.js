'use strict';
const net = require('net');
const SOCKET = '/dev/shm/easy-bimmer-catalog/helper.sock';
const STATUSES = ['connected', 'not_connected', 'connecting', 'offline', 'unavailable', 'error'];

/* The app has no root access and sends no address, credentials or shell command.
 * One bounded newline-delimited request/reply per Unix socket connection. */
class HelperClient {
    constructor(options) {
        const o = options || {};
        this.net = o.net || net;
        this.socket = o.socket || SOCKET;
        this.setTimer = o.setTimeout || setTimeout;
        this.clearTimer = o.clearTimeout || clearTimeout;
        this.timeouts = { status: o.statusTimeout || 3000, connect: o.connectTimeout || 25000 };
        this.pending = new Set();
    }
    request(op) {
        if (op !== 'status' && op !== 'connect') return Promise.resolve({ ok: false, status: 'error' });
        return new Promise((resolve) => {
            let socket = null, timer = null, done = false, chunks = [], bytes = 0;
            const finish = (result) => {
                if (done) return;
                done = true;
                if (timer !== null) this.clearTimer(timer);
                this.pending.delete(cancel);
                if (socket) socket.destroy();
                resolve(result);
            };
            const cancel = () => finish({ cancelled: true });
            this.pending.add(cancel);
            timer = this.setTimer(() => finish({ ok: false, status: 'error', timeout: true }), this.timeouts[op]);
            try {
                socket = this.net.createConnection({ path: this.socket });
                socket.on('connect', () => { if (!done) socket.write(JSON.stringify({ op }) + '\n'); });
                socket.on('data', (data) => {
                    if (done) return;
                    bytes += data.length;
                    if (bytes > 16384) return finish({ ok: false, status: 'error' });
                    chunks.push(data);
                    const body = Buffer.concat(chunks).toString('utf8');
                    const end = body.indexOf('\n');
                    if (end < 0) return;
                    let reply;
                    try { reply = JSON.parse(body.slice(0, end)); } catch (e) { return finish({ ok: false, status: 'error' }); }
                    if (!reply || typeof reply.ok !== 'boolean' || typeof reply.connected !== 'boolean' || STATUSES.indexOf(reply.status) < 0 ||
                        (reply.status === 'connected' && (!reply.ok || !reply.connected)) ||
                        (reply.connected && reply.status !== 'connected') ||
                        (reply.connected && ['online', 'offline', 'unknown'].indexOf(reply.sourceStatus) < 0)) return finish({ ok: false, status: 'error' });
                    // Helper messages are not displayed: only translated, fixed app copy.
                    finish({ ok: reply.ok, status: reply.status, connected: reply.connected, sourceStatus: reply.connected ? reply.sourceStatus : null });
                });
                socket.on('error', (e) => finish({ ok: false, status: ['ENOENT', 'ECONNREFUSED', 'EACCES'].indexOf(e && e.code) >= 0 ? 'unavailable' : 'error' }));
                socket.on('end', () => finish({ ok: false, status: 'error' }));
                socket.on('close', () => finish({ ok: false, status: 'error' }));
            } catch (e) { finish({ ok: false, status: 'unavailable' }); }
        });
    }
    cancelAll() { Array.from(this.pending).forEach((cancel) => cancel()); }
}
module.exports = { HelperClient, SOCKET, STATUSES };
