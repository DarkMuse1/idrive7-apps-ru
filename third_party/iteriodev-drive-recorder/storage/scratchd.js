'use strict';
const fs = require('fs');
const net = require('net');
const crypto = require('crypto');
const path = require('path');
const ROOT = '/run/easy-bimmer-driverecorder-storage';
const OAP = '/var/opt/public/oap';
const APP = 'oap-driverecorder-next';
const CONFIGS = ['/usr/lib/oap-mainapp/config/base.json', '/usr/lib/oap-mainapp21/config/base.json'];

function appGid(file) {
    const app = JSON.parse(fs.readFileSync(file, 'utf8'));
    const id = Number(app.userId);
    if (!Number.isInteger(id) || id < 1000 || id >= 65534 || (app.appId && app.appId !== 'oap-driverecorder-next')) {
        throw new Error('В реестре MainApp отсутствует UID видеорегистратора.');
    }
    return id;
}
function findApp(oap, configs) {
    const managers = new Set();
    let problem = '';
    // Both firmware generations declare the HU MainApp UID at index 0.
    // Index 1 belongs to RSE. Arbitrary OAP folders are not a manager registry.
    (configs || CONFIGS).forEach((file) => {
        try {
            const config = JSON.parse(fs.readFileSync(file, 'utf8'));
            const id = config && Array.isArray(config.mainAppUids) && config.mainAppUids[0];
            if (Number.isInteger(id) && id >= 1000 && id < 65534) managers.add(id);
        } catch (e) {
            if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') {
                problem = 'Не удалось прочитать конфигурацию MainApp: ' + file + ' (' + (e.code || e.name) + ')';
            }
        }
    });
    if (!managers.size) return { uid: null, message: problem || 'Ожидание конфигурации MainApp (mainAppUids).' };
    const found = new Map();
    managers.forEach((manager) => {
        const file = path.join(oap, 'oap_' + manager, 'data', 'apps', APP + '.json');
        let id;
        try { id = appGid(file); }
        catch (e) {
            if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') {
                problem = 'Не удалось прочитать регистрацию: ' + file + ' (' + (e.code || e.name) + ')';
            }
            return;
        }
        // The manager's registration names the installed UID. Match its package
        // just as mgu-deploy installedApp() does; leftover source folders alone
        // are not evidence that an application is still installed.
        const pkgFile = path.join(oap, 'oap_' + id, 'source', 'package.json');
        try {
            const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
            if (!pkg || pkg.name !== APP) {
                problem = 'Ожидание установленного пакета видеорегистратора: ' + pkgFile;
                return;
            }
        } catch (e) {
            problem = 'Ожидание установленного пакета видеорегистратора: ' + pkgFile + ' (' + (e.code || e.name) + ')';
            return;
        }
        found.set(id, file);
    });
    if (found.size === 1) {
        const id = found.keys().next().value;
        return { uid: id, file: found.get(id) };
    }
    if (found.size > 1) return { uid: null, message: 'Найдено несколько регистраций видеорегистратора с разными UID: ' + Array.from(found.keys()).join(', ') };
    return { uid: null, message: problem || 'Ожидание регистрации видеорегистратора в OAP.' };
}
function waitForApp(ready, oap) {
    let last = '';
    function poll() {
        const app = findApp(oap);
        if (app.uid !== null) {
            clearInterval(timer);
            console.log('[storage] Видеорегистратор: UID ' + app.uid + ', ' + app.file);
            ready(app.uid);
        } else if (app.message !== last) {
            last = app.message;
            console.log('[storage] ' + last);
        }
    }
    // Tools are installed before apps. Keep the service alive until MainApp
    // writes the registration, including after a reinstall or a cold start.
    const timer = setInterval(poll, 5000);
    poll();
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
    waitForApp((id) => {
        const stage = serve(ROOT, id, () => {
            if (findApp(OAP).uid !== id) throw new Error('Изменилась регистрация видеорегистратора.');
            ensureRam();
        });
        require('./volume-daemon.js').serve(ROOT, id, stage.hasSlot);
        // Restart once to discard old sockets/permissions when the UID changes.
        // If the app was removed, the next process waits instead of crash-looping.
        setInterval(() => {
            const app = findApp(OAP);
            if (app.uid !== id) {
                console.log('[storage] Регистрация изменилась; перезапуск службы. ' + (app.message || 'Новый UID: ' + app.uid));
                process.exit(1);
            }
        }, 10000);
    }, OAP);
}
module.exports = { serve: serve, ramBacked: ramBacked, appGid: appGid, findApp: findApp };
