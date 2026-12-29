'use strict';
const fs = require('fs');
const net = require('net');
const path = require('path');
const cp = require('child_process');
const { parseMounts, physicalUsb } = require('./ring-target.js');
const { validSlot } = require('./ring-scratch.js');
const TOOL = '/var/opt/easy-bimmer-driverecorder-storage';
const INTERNAL = TOOL + '/data';
const MiB = 1048576;
const DIRECT = fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW | fs.constants.O_RDONLY;
function failure(code, message) { const e = new Error(message); e.code = code; return e; }
function unavailable(type) { return failure(type === 'usb' ? 'USB' : 'STORAGE', 'Выбранный носитель недоступен.'); }
function protocol() { return failure('PROTOCOL', 'Некорректный запрос к архиву.'); }
function fields(q, names) {
    return q && typeof q === 'object' && !Array.isArray(q) && Object.keys(q).sort().join(',') === names.split(' ').sort().join(',');
}
const time = (n) => Number.isSafeInteger(n) && n > 0;
function valid(q) {
    if (!q) return false;
    switch (q.op) {
    case 'initialize': return fields(q,'op target limitGB readOnly') && ['internal','usb'].indexOf(q.target) >= 0 &&
        [0.5,1,2,3.5].indexOf(q.limitGB) >= 0 && typeof q.readOnly === 'boolean';
    case 'ingest': return fields(q,'op slot quality view endMs') && validSlot(q.slot) && time(q.endMs) &&
        [1,2,5,7].indexOf(q.view) >= 0 && ['half-fps','original'].indexOf(q.quality) >= 0;
    case 'protect': return fields(q,'op from to') && time(q.from) && time(q.to) && q.to > q.from && q.to - q.from <= 120000;
    case 'lock': return fields(q,'op id on') && typeof q.id === 'string' && /^[a-f0-9]{32}$/.test(q.id) && typeof q.on === 'boolean';
    case 'remove': return fields(q,'op id') && typeof q.id === 'string' && /^[a-f0-9]{32}$/.test(q.id);
    case 'status': case 'close': return fields(q,'op');
    default: return false;
    }
}
function prepareInternal(base) {
    if (fs.realpathSync(base) !== base) throw unavailable('internal');
    const p = fs.openSync(base, DIRECT);
    try {
        const owner = fs.fstatSync(p);
        if (owner.uid !== 0 || (owner.mode & 0o022)) throw unavailable('internal');
        const dir = '/proc/self/fd/' + p + '/data';
        try { fs.mkdirSync(dir, 0o700); } catch (e) { if (e.code !== 'EEXIST') throw e; }
        const d = fs.openSync(dir, DIRECT);
        try {
            const st = fs.fstatSync(d);
            if (st.dev !== owner.dev) throw unavailable('internal');
            if (st.uid === 3912 && st.gid === 903 && (st.mode & 0o7777) === 0o700) return;
            // Only recover a freshly created empty root:root private directory after a crash.
            if (st.uid !== 0 || (st.mode & 0o077) || fs.readdirSync('/proc/self/fd/' + d).length) throw unavailable('internal');
            fs.fchmodSync(d, 0o700); fs.fchownSync(d, 3912, 903);
        } finally { fs.closeSync(d); }
    } finally { fs.closeSync(p); }
}
function volume(type, list, io) {
    if (type === 'internal') {
        const m = list.filter((m) => INTERNAL === m.mount || INTERNAL.indexOf(m.mount.replace(/\/$/,'') + '/') === 0)
            .sort((a,b) => b.mount.length - a.mount.length)[0];
        if (!m || !/^ext[234]$/.test(m.type) || m.mount === '/') throw unavailable(type);
        return { parent: INTERNAL, mount: m, identity: m.id + ':' + m.device, uid:3912, gid:903, reserve:512 * MiB };
    }
    const sticks = list.filter((m) => /^\/dev\/sd[a-z]+\d*$/.test(m.source) && /^\/media\/[^/]+$/.test(m.mount))
        .map((m) => ({m:m, physical:physicalUsb(m.source, io)})).filter((v) => v.physical);
    if (sticks.length !== 1 || !/^(vfat|msdos|exfat|texfat)$/.test(sticks[0].m.type)) throw unavailable(type);
    const m = sticks[0].m;
    if (io.realpathSync(m.mount) !== m.mount) throw unavailable(type);
    const st = io.lstatSync(m.mount);
    if (!st.isDirectory() || !Number.isInteger(st.uid) || st.uid < 0 || st.uid >= 65534) throw unavailable(type);
    // FAT/exFAT owner is determined by the OS mount. The USB itself supplies no Unix IDs.
    // gid 4150 is ent_media on MGU. Never add root, disk or an arbitrary mount-supplied group.
    const gid = st.gid === 4150 ? 4150 : 65534;
    // The scratch group is only for reading receiver snapshots. It must not grant
    // incidental access to a root-owned FAT mount whose group happens to match it.
    const shared = (st.mode & 7) | (gid === 4150 ? ((st.mode >> 3) & 7) : 0);
    return {parent:m.mount, mount:m, identity:[m.id,m.device,sticks[0].physical,st.uid,st.gid].join('|'),
        uid:st.uid || 3912, gid:gid, reserve:128 * MiB, readOK:st.uid > 0 || (shared & 5) === 5,
        writeOK:st.uid > 0 || shared === 7};
}
function systemVolume(type) { return volume(type, parseMounts(fs.readFileSync('/proc/self/mountinfo','utf8')), fs); }
function startWorker(target, appGid) {
    const options = { env:{PATH:'/usr/bin:/bin', LANG:'C', DR_UID:String(target.uid), DR_GID:String(target.gid), DR_APP:String(appGid)},
        execArgv:[], stdio:['ignore','ignore','ignore','ipc'] };
    return cp.fork(path.join(__dirname, 'volume-worker.js'), [], options);
}
function serve(root, appGid, isActive, options) {
    const o = options || {}, select = o.select || systemVolume, launch = o.launch || startWorker;
    const sock = path.join(root, 'volume.sock');
    if (fs.existsSync(sock)) {
        if (!fs.lstatSync(sock).isSocket()) throw unavailable('internal');
        fs.unlinkSync(sock);
    }
    let count = 0, disposed = false, closingServer;
    const clients = new Map(), workers = new Map(), sockets = new Set();
    const server = net.createServer((client) => {
        sockets.add(client);
        client.on('close', () => sockets.delete(client));
        client.on('error', () => client.destroy());
        if (disposed) { client.destroy(); return; }
        if (count >= 4) { client.end('{"ok":false,"code":"BUSY","message":"Архив занят."}\n'); return; }
        count++;
        let worker, pending = null, parts = '', timer, closing = false;
        function stop() {
            closing = true;
            clearTimeout(timer);
            if (worker && worker.connected) worker.disconnect();
            if (worker) {
                const child = worker;
                const kill = setTimeout(() => child.kill('SIGKILL'), 3000);
                kill.unref(); child.once('exit', () => clearTimeout(kill)); worker = null;
            }
        }
        function endError(e) {
            stop();
            client.end(JSON.stringify({ok:false, code:e.code || 'STORAGE', message:e.message})+'\n');
        }
        clients.set(client, stop);
        client.setTimeout(120000, () => client.destroy());
        client.on('close', () => { count--; clients.delete(client); stop(); });
        client.on('end', stop);
        client.on('data', (data) => {
            if (pending || closing || data.length > 512 || parts.length + data.length > 512) { client.destroy(); return; }
            parts += data.toString('utf8');
            if (parts.indexOf('\n') < 0) return;
            try {
                if (parts.indexOf('\n') !== parts.length-1) throw protocol();
                let q;
                try { q = JSON.parse(parts); } catch (_) { throw protocol(); }
                parts = '';
                if (!valid(q) || (!worker) !== (q.op === 'initialize')) throw protocol();
                pending = q.op;
                if (q.op === 'initialize') {
                    const target = select(q.target);
                    if (!q.readOnly && !target.mount.writable) throw unavailable(q.target);
                    if (target.readOK === false || (!q.readOnly && target.writeOK === false)) {
                        throw failure('EACCES', 'Нет прав на выбранный носитель.');
                    }
                    if (q.target === 'internal' && !q.readOnly) (o.prepare || prepareInternal)(TOOL);
                    worker = launch(target, appGid);
                    const launched = worker;
                    const exited = new Promise((resolve) => {
                        const done = () => { workers.delete(launched); resolve(); };
                        launched.once('exit', done); launched.once('error', done);
                    });
                    workers.set(launched, exited);
                    worker.on('error', () => { if (!closing) endError(unavailable(q.target)); });
                    worker.on('exit', () => { if (!closing) endError(unavailable(q.target)); });
                    worker.on('message', (r) => {
                        if (closing) return;
                        if (!pending || !r || typeof r.ok !== 'boolean') { client.destroy(); return; }
                        const done = pending === 'close' || (pending === 'initialize' && !r.ok);
                        clearTimeout(timer); pending = null;
                        const reply = JSON.stringify(r) + '\n';
                        if (Buffer.byteLength(reply) > 4 * MiB) { endError(failure('LIMIT','Список записей превышает допустимый размер.')); return; }
                        if (done) { stop(); client.end(reply); } else client.write(reply);
                    });
                    worker.send({q:q, target:target});
                } else {
                    if (q.op === 'ingest' && !isActive(q.slot)) throw failure('SCRATCH', 'Слот снимка уже освобождён.');
                    worker.send({q:q});
                }
                timer = setTimeout(() => endError(failure('STORAGE','Носитель не ответил вовремя.')), 45000);
            } catch (e) { endError(e); }
        });
    });
    server.ready = new Promise((resolve, reject) => {
        server.on('error', reject);
        const mask = process.umask(0o177);
        try { server.listen(sock, () => {
            try { fs.chownSync(sock, 0, appGid); fs.chmodSync(sock, 0o660); resolve(); }
            catch (e) { reject(e); }
        }); } finally { process.umask(mask); }
    });
    server.dispose = () => {
        if (closingServer) return closingServer;
        disposed = true;
        const waiting = Array.from(workers.values());
        clients.forEach((stop) => stop());
        sockets.forEach((client) => client.destroy());
        closingServer = Promise.all(waiting.concat(new Promise((resolve) => server.close(resolve))));
        return closingServer;
    };
    return server;
}
module.exports = { serve, volume, systemVolume, prepareInternal, valid };
