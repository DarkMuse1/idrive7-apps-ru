'use strict';
const fs = require('fs');
const net = require('net');
const crypto = require('crypto');
const path = require('path');
const ROOT = '/run/easy-bimmer-driverecorder-storage';
const REGISTRY = '/var/opt/public/oap/oap_12201/data/apps/oap-driverecorder-next.json';

function appGid(file) {
    const app = JSON.parse(fs.readFileSync(file, 'utf8'));
    const id = Number(app.userId);
    if (!Number.isInteger(id) || id < 1000 || id >= 65534 || (app.appId && app.appId !== 'oap-driverecorder-next')) {
        throw new Error('В реестре MainApp отсутствует UID видеорегистратора.');
    }
    return id;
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
function serve(root, gid, verify) {
    verify();
    const device = fs.lstatSync(root).dev;
    const socket = path.join(root, 'stage.sock');
    let active = null, activeDir = null, next = 0;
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
    privateDir(root, gid);
    const server = net.createServer((client) => {
        client.on('error', () => client.destroy());
        if (active) { client.end('busy\n'); return; }
        let dir = null, released = false;
        function release(cancelled) {
            if (released) return;
            released = true;
            active = null; activeDir = null;
            if (dir) {
                removeTree(dir, device);
                // A disconnected receiver may finish late. Its random directory is never
                // reused. Sweep again after its save timeout in case it recreated the dir.
                if (cancelled) setTimeout(() => removeTree(dir, device), 60000).unref();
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
            let request = '';
            client.setEncoding('ascii');
            client.setTimeout(120000, () => client.destroy());
            client.on('close', () => release(true));
            client.on('data', (data) => {
                request += data;
                if (request === 'done\n' || request === 'abort\n') {
                    release(request === 'abort\n');
                    client.end('ok\n');
                } else if (request.length >= 6 || request.indexOf('\n') !== -1) client.destroy();
            });
            client.write('ready ' + slot + ' ' + token + '\n');
        } catch (e) { release(true); client.end('unavailable\n'); }
    });
    // Restrictive umask also closes the brief listen/chmod interval.
    const old = process.umask(0o177);
    try { server.listen(socket, () => { fs.chownSync(socket, 0, gid); fs.chmodSync(socket, 0o660); }); }
    finally { process.umask(old); }
    server.hasSlot = (dir) => !!active && dir === activeDir;
    return server;
}
if (require.main === module) {
    const id = appGid(REGISTRY);
    const stage = serve(ROOT, id, () => {
        if (appGid(REGISTRY) !== id) throw new Error('Изменилась регистрация видеорегистратора.');
        ensureRam();
    });
    require('./volume-daemon.js').serve(ROOT, id, stage.hasSlot);
    // The app may receive a new uid when reinstalled. Restart to replace permissions.
    setInterval(() => { if (appGid(REGISTRY) !== id) process.exit(1); }, 10000);
}
module.exports = { serve: serve, ramBacked: ramBacked, appGid: appGid };
