'use strict';
const fs = require('fs');
const net = require('net');
const crypto = require('crypto');
const path = require('path');
const child = require('child_process');
const ROOT = '/run/easy-bimmer-driverecorder-storage';
const DISCOVERY = '/var/opt/iteriodev-drplay/current/recorder-discovery';

// Package identity belongs to the common player helper, not a second registry
// implementation here. The callable is injectable for isolated socket tests.
function discover(run) {
    const records = JSON.parse((run || child.execFileSync)(DISCOVERY, ['list-storage'],
        {encoding:'utf8', timeout:4000, maxBuffer:1024 * 1024}));
    if (!Array.isArray(records) || records.some((r) => !r || !Number.isInteger(r.uid) || r.uid < 1000 || r.uid >= 65534)) {
        throw new Error('Некорректный ответ службы регистрации видеорегистратора.');
    }
    return records;
}
function ramBacked(root, mounts, swaps) {
    const entries = mounts.trim().split('\n').map((line) => line.split(/\s+/)).filter((f) => f[1] === root);
    if (entries.length !== 1) return false;
    const rec = entries[0], opts = rec[3].split(',');
    const limit = opts.find((opt) => /^size=\d+k$/.test(opt));
    if (rec[0] !== 'easy-bimmer-driverecorder' || rec[2] !== 'tmpfs' || !limit ||
        parseInt(limit.slice(5), 10) !== 98304 || !['nodev','nosuid','noexec'].every((f) => opts.indexOf(f) >= 0)) return false;
    // Older ID7 kernels lack tmpfs "noswap". Do not stage a frame on units with disk-backed swap.
    return opts.indexOf('noswap') >= 0 || swaps.trim().split('\n').slice(1).every((line) => /^\/dev\/zram\d+\s/.test(line));
}
function ensureRam() {
    if (!ramBacked(ROOT, fs.readFileSync('/proc/mounts','utf8'), fs.readFileSync('/proc/swaps','utf8'))) {
        throw new Error('Закрытый буфер в оперативной памяти недоступен.');
    }
}
function removeTree(file, device) {
    let st;
    try { st = fs.lstatSync(file); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    if (st.dev !== device) throw new Error('Изменилась файловая система буфера.');
    if (!st.isDirectory()) { fs.unlinkSync(file); return; }
    fs.readdirSync(file).forEach((name) => removeTree(path.join(file, name), device));
    fs.rmdirSync(file);
}
function privateDir(dir, gid) {
    const st = fs.lstatSync(dir);
    if (!st.isDirectory() || st.uid !== 0 || (st.mode & 0o022)) throw new Error('Каталог буфера не принадлежит службе.');
    fs.chownSync(dir, 0, gid);
    fs.chmodSync(dir, 0o750);
}

// Each socket owns exactly one generated child of one of two fixed slots. The client
// has read/traverse permission only. No path strings are ever accepted over the socket.
function serve(root, gid, verify, shared, preserveRoot) {
    verify();
    const device = fs.lstatSync(root).dev;
    const socket = path.join(root, 'stage.sock');
    const arbiter = shared || {active:null};
    const clients = new Set(), releases = new Set();
    let active = null, activeDir = null, next = 0, disposed = false, closing;
    [0,1].forEach((i) => {
        const dir = path.join(root, 'slot' + i);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, 0o700);
        privateDir(dir, gid);
        fs.readdirSync(dir).forEach((name) => removeTree(path.join(dir, name), device));
    });
    if (fs.existsSync(socket)) {
        if (!fs.lstatSync(socket).isSocket()) throw new Error('Занято имя сокета буфера.');
        fs.unlinkSync(socket);
    }
    if (!preserveRoot) privateDir(root, gid);
    const server = net.createServer((client) => {
        clients.add(client);
        client.on('close', () => clients.delete(client));
        client.on('error', () => client.destroy());
        if (disposed) { client.destroy(); return; }
        if (arbiter.active) { client.end('busy\n'); return; }
        let dir = null, released = false;
        function release(cancelled) {
            if (released) return;
            released = true;
            releases.delete(release);
            if (arbiter.active === client) arbiter.active = null;
            active = null; activeDir = null;
            if (dir) {
                removeTree(dir, device);
                // A disconnected receiver may finish late. Its random directory is never
                // reused. Sweep again after its save timeout in case it recreated the dir.
                if (cancelled) setTimeout(() => {
                    try { removeTree(dir, device); } catch (e) { console.error('[storage] cleanup:', e.message); }
                }, 60000).unref();
            }
        }
        try {
            verify();
            const token = crypto.randomBytes(16).toString('hex'), slot = next;
            next = 1 - next;
            dir = path.join(root, 'slot' + slot, token);
            fs.mkdirSync(dir, 0o700);
            privateDir(dir, gid);
            active = client; activeDir = dir;
            arbiter.active = client;
            releases.add(release);
            let request = '';
            client.setEncoding('ascii');
            client.setTimeout(120000, () => client.destroy());
            client.on('close', () => { try { release(true); } catch (e) { console.error('[storage] cleanup:', e.message); } });
            client.on('data', (data) => {
                request += data;
                if (request === 'done\n' || request === 'abort\n') {
                    try { release(request === 'abort\n'); client.end('ok\n'); }
                    catch (e) { client.destroy(); }
                } else if (request.length >= 6 || request.indexOf('\n') !== -1) client.destroy();
            });
            client.write('ready ' + slot + ' ' + token + '\n');
        } catch (e) {
            try { release(true); } catch (_) {}
            client.end('unavailable\n');
        }
    });
    // Restrictive umask also closes the brief listen/chmod interval.
    server.ready = new Promise((resolve, reject) => {
        server.on('error', reject);
        const old = process.umask(0o177);
        try { server.listen(socket, () => {
            try { fs.chownSync(socket, 0, gid); fs.chmodSync(socket, 0o660); resolve(); }
            catch (e) { reject(e); }
        }); } finally { process.umask(old); }
    });
    server.hasSlot = (dir) => !disposed && !!active && dir === activeDir;
    server.dispose = () => {
        if (closing) return closing;
        disposed = true;
        closing = new Promise((resolve) => {
            releases.forEach((release) => { try { release(true); } catch (e) { console.error('[storage] cleanup:', e.message); } });
            clients.forEach((client) => client.destroy());
            server.close(resolve);
        });
        return closing;
    };
    return server;
}
function publicDir(dir) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, 0o700);
    privateDir(dir, 0);
    fs.chmodSync(dir, 0o755);
}

function manage(options) {
    const o = options || {}, root = o.root || ROOT, checkRam = o.verify || ensureRam;
    const list = o.discover || discover, endpoints = new Map(), arbiter = {active:null};
    const volumeServe = o.volumeServe || require('./volume-daemon.js').serve;
    let wanted = new Set(), legacy = null, stopped = false, tail = Promise.resolve();
    function report(error) { if (o.log) o.log(error); else console.error('[storage] reconcile:', error.message); }
    checkRam();
    publicDir(root);
    publicDir(path.join(root, 'apps'));
    async function close(endpoint) {
        endpoint.live = false;
        await Promise.all([endpoint.stage.dispose(), endpoint.volume.dispose()]);
    }
    async function open(id, oldPath) {
        const dir = oldPath ? root : path.join(root, 'apps', String(id));
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, 0o700);
        const endpoint = {uid:id, live:true};
        const verify = () => {
            if (!endpoint.live || !wanted.has(id)) throw new Error('Изменилась регистрация видеорегистратора.');
            checkRam();
        };
        try {
            endpoint.stage = serve(dir, id, verify, arbiter, oldPath);
            endpoint.volume = volumeServe(dir, id, endpoint.stage.hasSlot, o.volumeOptions);
            await Promise.all([endpoint.stage.ready, endpoint.volume.ready]);
            return endpoint;
        } catch (e) {
            endpoint.live = false;
            await Promise.all([endpoint.stage && endpoint.stage.dispose(), endpoint.volume && endpoint.volume.dispose()]);
            throw e;
        }
    }
    async function reconcile() {
        if (stopped) return;
        let records;
        try { records = list(); }
        catch (e) { records = []; report(e); }
        wanted = new Set(records.map((r) => r.uid));
        const only = wanted.size === 1 ? wanted.values().next().value : null;
        // Old clients use root/slotN as well as root/*.sock. Keep the complete old
        // layout only for one registered storage UID, never an arbitrary first app.
        if (legacy && legacy.uid !== only) { await close(legacy); legacy = null; }
        for (const pair of endpoints) {
            if (!wanted.has(pair[0])) { await close(pair[1]); endpoints.delete(pair[0]); }
        }
        for (const id of wanted) if (!endpoints.has(id)) {
            try { endpoints.set(id, await open(id, false)); } catch (e) { report(e); }
        }
        if (only !== null && !legacy) {
            try { legacy = await open(only, true); } catch (e) { report(e); }
        }
    }
    function refresh() {
        const next = tail.then(reconcile);
        tail = next.catch(report);
        return next;
    }
    const ready = refresh();
    const timer = o.poll === false ? null : setInterval(() => { refresh().catch(() => {}); }, 5000);
    return {ready:ready, refresh:refresh, endpoints:endpoints, dispose:() => {
        stopped = true;
        if (timer) clearInterval(timer);
        return tail.then(async () => {
            wanted.clear();
            if (legacy) { await close(legacy); legacy = null; }
            for (const endpoint of endpoints.values()) await close(endpoint);
            endpoints.clear();
        });
    }};
}
if (require.main === module) {
    const manager = manage();
    manager.ready.catch((e) => console.error('[storage] start:', e.message));
    ['SIGTERM','SIGINT'].forEach((signal) => process.on(signal, () => {
        manager.dispose().then(() => process.exit(0), () => process.exit(1));
    }));
}
module.exports = { serve:serve, manage:manage, discover:discover, ramBacked:ramBacked };
