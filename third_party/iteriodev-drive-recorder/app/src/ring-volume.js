'use strict';
const net = require('net');
const socketPath = () => '/run/easy-bimmer-driverecorder-storage/apps/' + process.getuid() + '/volume.sock';
const MAX_REPLY = 4 * 1024 * 1024;
function failure(message) { const e = new Error(message); e.code = 'STORAGE'; return e; }

class Volume {
    constructor(socket) {
        this.socket = socket; this.tail = Promise.resolve(); this.closed = false;
        this.pending = null; this.buffer = ''; this.size = 0;
        socket.setEncoding('utf8');
        socket.on('error', () => this.cancel());
        socket.on('close', () => this.cancel());
        socket.on('data', (data) => {
            this.size += Buffer.byteLength(data);
            if (!this.pending || this.size > MAX_REPLY) return this.cancel();
            this.buffer += data;
            const end = this.buffer.indexOf('\n');
            if (end < 0) return;
            if (end !== this.buffer.length - 1) return this.cancel();
            let reply;
            try { reply = JSON.parse(this.buffer); } catch (_) { return this.cancel(); }
            this.buffer = ''; this.size = 0;
            if (!reply || typeof reply.ok !== 'boolean') return this.cancel();
            const p = this.pending; this.pending = null; clearTimeout(p.timer);
            if (reply.ok) p.resolve(reply.state);
            else {
                const e = new Error(String(reply.message || 'Storage refused the request').slice(0, 256));
                e.code = String(reply.code || 'STORAGE').slice(0, 40); p.reject(e);
            }
        });
    }
    request(data) {
        const work = this.tail.then(() => new Promise((resolve, reject) => {
            if (this.closed) { reject(failure('Volume connection closed')); return; }
            this.pending = { resolve, reject, timer: setTimeout(() => this.cancel(), 20000) };
            this.socket.write(JSON.stringify(data) + '\n');
        }));
        this.tail = work.catch(() => {});
        return work;
    }
    cancel() {
        if (this.closed) return;
        this.closed = true; this.socket.destroy();
        if (this.pending) {
            clearTimeout(this.pending.timer);
            this.pending.reject(failure('Volume connection closed')); this.pending = null;
        }
    }
    async close() {
        try { if (!this.closed) await this.request({ op: 'close' }); }
        finally { this.cancel(); }
    }
}
function connect() { return new Volume(net.connect(socketPath())); }
module.exports = { connect, Volume };
