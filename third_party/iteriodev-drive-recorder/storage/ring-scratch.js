'use strict';
const fs = require('fs');
const net = require('net');
const path = require('path');
const root = () => '/run/easy-bimmer-driverecorder-storage/apps/' + process.getuid();
const validSlot = (dir) => typeof dir === 'string' && /^\/run\/easy-bimmer-driverecorder-storage\/(?:apps\/[1-9][0-9]*\/)?slot[01]\/[a-f0-9]{32}$/.test(dir);
function fail(message) { const e = new Error(message); e.code = 'RING_SCRATCH'; return e; }

// Both observed receiver layouts are accepted: a TS directly in its output directory
// or one level below it in an event directory. A multi-part save needs multiple
// timelines, so it must not be reduced to the first file.
function video(slot) {
    const root = fs.lstatSync(slot);
    if (!root.isDirectory() || root.uid !== 0 || (root.mode & 0o027)) throw fail('Небезопасный каталог временного буфера.');
    const files = [];
    function walk(dir, depth) {
        fs.readdirSync(dir).forEach((name) => {
            const file = path.join(dir, name), st = fs.lstatSync(file);
            if (st.dev !== root.dev || st.uid !== 0 || (st.mode & 0o022) || st.isSymbolicLink()) throw fail('Неожиданный тип временного файла.');
            if (st.isDirectory()) {
                if (depth >= 1) throw fail('Неизвестная структура снимка приёмника.');
                walk(file, depth + 1);
            } else if (st.isFile() && /\.ts$/i.test(name)) {
                if (!st.size || st.size % 188 !== 0) throw fail('Приёмник записал неполный снимок.');
                files.push(file);
            }
        });
    }
    walk(slot, 0);
    if (files.length !== 1) throw fail('Ожидался один видеопоток в снимке приёмника.');
    return files[0];
}

function lease(root) {
    return new Promise((resolve, reject) => {
        const client = net.connect(path.join(root, 'stage.sock'));
        let line = '', granted = false, finish = null, closed = false, timer;
        const error = (e) => { if (!granted) reject(e); if (finish) finish(e); };
        function arm() {
            clearTimeout(timer);
            timer = setTimeout(() => {
                error(fail('Служба временного буфера не ответила.'));
                client.destroy();
            }, 4000);
        }
        arm();
        client.setEncoding('ascii');
        client.on('error', () => error(fail('Закрытый буфер в оперативной памяти недоступен.')));
        client.on('close', () => {
            clearTimeout(timer);
            closed = true;
            error(fail('Закрыто соединение с временным буфером.'));
        });
        client.on('data', (data) => {
            line += data;
            if (line.length > 64) { client.destroy(); return; }
            if (line.indexOf('\n') < 0) return;
            clearTimeout(timer);
            if (!granted) {
                const match = /^ready ([01]) ([a-f0-9]{32})\n$/.exec(line);
                if (!match) {
                    reject(fail(line === 'busy\n' ? 'Временный буфер занят.' : 'Служба временного буфера недоступна.'));
                    client.destroy(); return;
                }
                granted = true; line = '';
                let releasing = null;
                resolve({ dir: path.join(root, 'slot' + match[1], match[2]), release: (aborted) => {
                    if (releasing) return releasing;
                    if (closed) return Promise.reject(fail('Соединение с временным буфером потеряно.'));
                    releasing = new Promise((yes, no) => {
                        finish = (e) => { finish = null; if (e) no(e); else yes(); };
                        arm();
                        client.write(aborted ? 'abort\n' : 'done\n');
                    });
                    return releasing;
                } });
            } else if (finish) {
                finish(line === 'ok\n' ? null : fail('Служба не подтвердила очистку буфера.'));
                client.end();
            } else client.destroy();
        });
    });
}
async function capture(rec) {
    const hold = await lease(root());
    try {
        const endMs = Date.now();
        const result = await rec.snapshot(hold.dir);
        if (!result || !result.ok) throw fail(result && result.text || 'Снимок приёмника недоступен.');
        if (result.segs !== 1) throw fail('Приёмник не подтвердил ровно одну часть снимка.');
        const file = video(hold.dir);
        return { file: file, slot: hold.dir, endMs: endMs, release: () => hold.release(false) };
    } catch (e) {
        await hold.release(true).catch(() => {});
        throw e;
    }
}
module.exports = { capture: capture, validSlot: validSlot, video: video };
