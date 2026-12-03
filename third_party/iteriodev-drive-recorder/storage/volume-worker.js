'use strict';
// The service starts this fixed entry point. Drop every inherited group and all root
// credentials before loading archive/media code, inspecting slots or opening a volume.
if (require.main === module) {
    const uid = Number(process.env.DR_UID), gid = Number(process.env.DR_GID), app = Number(process.env.DR_APP);
    if (![uid,gid,app].every((v) => Number.isInteger(v) && v > 0 && v <= 65534)) process.exit(1);
    process.setgroups([app]); process.setgid(gid); process.setuid(uid);
    if (process.getuid() !== uid || process.getgid() !== gid || process.getgroups().indexOf(0) >= 0) process.exit(1);
    process.umask(0o077);
}
const { Archive } = require('./ring-archive.js');
const fs = require('fs');
const MediaRing = require('./ring-media.js');
const scratch = require('./ring-scratch.js');
const { systemVolume } = require('./volume-daemon.js');

function failure(code, message) { const e = new Error(message); e.code = code; return e; }
function report(e) {
    const code = e.errno === -122 || String(e.code).indexOf('-122') >= 0 ? 'EDQUOT' : e.code || 'STORAGE';
    const sys = { EACCES:'Нет прав на выбранный носитель.', EPERM:'Нет прав на выбранный носитель.',
        ENOSPC:'На носителе закончилось место.', EDQUOT:'Исчерпана квота носителя.', EROFS:'Носитель доступен только для чтения.' };
    return {ok:false, code:code, message:sys[code] || (/^[A-Z_]+$/.test(code) && code[0] !== 'E' ? e.message : 'Операция с архивом не выполнена.')};
}
function session(options) {
    const o = options || {}, select = o.select || systemVolume;
    let archive, media, mode, empty = false, rateBps = 0, stopped = false;
    function guard() { if (stopped) throw failure('CANCELLED', 'Сеанс записи закрыт.'); }
    function state() {
        if (empty) return {groups:[],bytes:0,rateBps:0};
        return { groups:archive.groups().map((g) => Object.assign({}, g, {segments:g.segments.map((r) => ({
            id:r.id,startMs:r.startMs,endMs:r.endMs,bytes:r.bytes,locked:r.locked,incomplete:r.incomplete
        }))})), bytes:archive.state().bytes, rateBps:rateBps };
    }
    function clear() {
        try { if (media) media.reset(); } finally { if (archive) archive.close(); media = null; archive = null; }
    }
    async function run(q, target) {
        guard();
        if (q.op === 'initialize') {
            if (archive || !target) throw failure('PROTOCOL', 'Сеанс уже открыт.');
            const type = q.target;
            if (q.readOnly && type === 'internal') {
                try { fs.lstatSync(target.parent); } catch (e) {
                    if (e.code !== 'ENOENT') throw e;
                    empty = true; return state();
                }
            }
            archive = new Archive(target.parent, {readOnly:q.readOnly, limitBytes:Math.round(q.limitGB * 1e9),
                reserveBytes:target.reserve, extension:'ts', validateTarget:() => {
                    // abort/close may run after disconnect. Keep mount validation available
                    // to the archive journal while rejecting every new frame through guard().
                    const current = select(type);
                    return current.parent === target.parent && current.identity === target.identity &&
                        current.readOK !== false && (q.readOnly || (current.mount.writable && current.writeOK !== false));
                }});
        } else if (empty) {
            if (q.op === 'status' || q.op === 'close') return state();
            throw failure('READ_ONLY', 'Архив открыт для просмотра.');
        } else if (!archive) throw failure('PROTOCOL', 'Сначала необходимо открыть архив.');
        else if (q.op === 'ingest') {
            if (archive.readOnly) throw failure('READ_ONLY', 'Архив открыт для просмотра.');
            const key = q.quality + '/' + q.view;
            if (media && key !== mode) { media.reset(); media = null; rateBps = 0; }
            if (!media) {
                mode = key;
                media = new MediaRing({quality:q.quality, view:q.view,
                    open:(i) => { guard(); archive.begin(i.startMs); },
                    write:(buf) => { guard(); archive.write(buf); },
                    commit:(i) => { guard(); archive.complete(i.endMs); rateBps = i.bytes * 1000 / i.durationMs; },
                    discard:() => archive.abort()});
            }
            if (!scratch.validSlot(q.slot)) throw failure('SCRATCH', 'Недопустимый слот снимка.');
            await media.ingest(scratch.video(q.slot),q.endMs);
            guard();
        } else if (q.op === 'protect') archive.protect(q.from,q.to);
        else if (q.op === 'lock') archive.setLocked(q.id,q.on);
        else if (q.op === 'remove') archive.remove(q.id);
        else if (q.op === 'close') {
            if (media) { media.reset(); media = null; }
            const last = state();
            clear(); return last;
        } else if (q.op !== 'status') throw failure('PROTOCOL', 'Неизвестный запрос к архиву.');
        return state();
    }
    return {run:run, cancel:() => {stopped = true;}, clear:clear};
}
if (require.main === module) {
    const api = session();
    let busy = false, disconnected = false;
    function close() {
        disconnected = true; api.cancel();
        if (!busy) { try { api.clear(); } finally { process.exit(0); } }
    }
    process.on('disconnect', close);
    process.on('SIGTERM', close);
    process.on('message', async (msg) => {
        if (busy || disconnected) { close(); return; }
        busy = true;
        let reply;
        try { reply = {ok:true, state:await api.run(msg.q,msg.target)}; } catch (e) { reply = report(e); }
        finally { busy = false; }
        if (!process.connected || disconnected) { close(); return; }
        if (Buffer.byteLength(JSON.stringify(reply)) > 4 * 1048576) {
            reply = report(failure('LIMIT', 'Список записей превышает допустимый размер.'));
        }
        process.send(reply, (err) => { if (err) close(); });
    });
}
module.exports = { session, report };
