'use strict';

// Node 8 on Linux. Only this index grants ownership of a segment. Legacy clips and unrelated
// files are never discovered by scanning for extensions, names or ages. One writer per directory.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const child = require('child_process');

const DIRECTORY = 'EasyBimmer-Dashcam', INDEX = '.easybimmer-ring-v1.json';
const FORMAT = 'easybimmer.dashcam.ring/1';
const ID = /^[0-9a-f]{32}$/, HASH = /^[0-9a-f]{64}$/;
const isId = (s) => typeof s === 'string' && ID.test(s);
const C = fs.constants, DIR_FLAGS = C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW;
const HOUR = 3600000, BATCH = 1024 * 1024;
const TAG_SIZE = 55; // "EBDR1:" + random 32 hex characters + ":" + 16 decimal digits
const uid = () => crypto.randomBytes(16).toString('hex');
const uint = (n) => Number.isSafeInteger(n) && n >= 0;
const extOK = (s) => s === 'ts' || s === 'h264';
const overlaps = (s, e, from, to) => s < to && e > from;
const sum = (rows) => rows.reduce((n, r) => n + r.bytes, 0);
const byTime = (a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id);
const same = (a, b) => !!a && !!b && a.dev === b.dev && a.ino === b.ino;
const identity = (s) => ({ dev: s.dev, ino: s.ino });

function failure(code, message) {
    const e = new Error(message);
    e.code = code;
    return e;
}
function conflict() { return failure('ARCHIVE_CONFLICT', 'Не подтверждена принадлежность файлов кольцевому архиву'); }
function targetError() { return failure('TARGET_CHANGED', 'Носитель недоступен или заменён'); }
function statIfPresent(name) {
    try { return fs.lstatSync(name); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
function validIndex(m) {
    if (!m || m.format !== FORMAT || !isId(m.owner) || !Array.isArray(m.segments) || !Array.isArray(m.windows)) return false;
    const ids = new Set();
    function file(r) {
        return r && isId(r.id) && !ids.has(r.id) && extOK(r.ext) && uint(r.startMs) &&
            r.file && Number.isFinite(r.file.dev) && Number.isFinite(r.file.ino) && ids.add(r.id);
    }
    function finished(r) {
        return uint(r.bytes) && r.bytes > 0 && uint(r.endMs) &&
            (r.endMs > r.startMs || (r.incomplete === true && r.endMs === r.startMs)) &&
            typeof r.locked === 'boolean' && typeof r.sha256 === 'string' && HASH.test(r.sha256);
    }
    return m.segments.every((r) => file(r) && finished(r)) &&
        (m.pending === null || (file(m.pending) && isId(m.pending.token) &&
            (m.pending.ready === false || (m.pending.ready === true && finished(m.pending))))) &&
        m.windows.every((w) => Array.isArray(w) && uint(w[0]) && uint(w[1]) && w[0] < w[1]);
}
function diskFree(parent) {
    const output = child.execFileSync('df', ['-Pk', parent], { encoding: 'utf8', timeout: 3000 });
    const line = output.trim().split('\n').pop().match(/^.*?\s+\d+\s+\d+\s+(\d+)\s+\d+%\s+/);
    if (!line) throw failure('NO_SPACE', 'Не удалось определить свободное место');
    return Number(line[1]) * 1024;
}
function lockDirectory(fd) {
    // flock locks the OPEN FILE DESCRIPTION inherited as fd 3. Our directory descriptor keeps
    // that lock after the helper exits. The kernel releases it on exit, even after SIGKILL.
    const options = { stdio: ['ignore', 'ignore', 'pipe', fd], timeout: 3000 };
    let r = child.spawnSync('flock', ['-n', '3'], options);
    if (r.error && r.error.code === 'ENOENT') r = child.spawnSync('busybox', ['flock', '-n', '3'], options);
    if (r.error || r.status !== 0) {
        if (!r.error && r.status === 1 && !String(r.stderr || '').trim()) throw failure('BUSY', 'Архив занят другой записью');
        throw failure('LOCK_UNAVAILABLE', 'Недоступна блокировка файловой системы');
    }
}
function hashFile(name, expected, length) {
    const fd = fs.openSync(name, C.O_RDONLY | C.O_NOFOLLOW);
    try {
        const st = fs.fstatSync(fd);
        if (!st.isFile() || !same(st, expected)) throw conflict();
        const hash = crypto.createHash('sha256'), buf = Buffer.allocUnsafe(128 * 1024);
        let left = length === undefined ? st.size : length;
        while (left > 0) {
            const n = fs.readSync(fd, buf, 0, Math.min(buf.length, left), null);
            if (!n) throw conflict();
            hash.update(buf.slice(0, n)); left -= n;
        }
        if (st.size !== fs.fstatSync(fd).size) throw conflict();
        return hash.digest('hex');
    } finally { fs.closeSync(fd); }
}
function writeAll(fd, buf, length, offset) {
    let pos = 0;
    while (pos < length) {
        const n = fs.writeSync(fd, buf, pos, length - pos, offset + pos);
        if (!n) throw failure('EIO', 'Не удалось записать видеоданные');
        pos += n;
    }
}
function tag(token, size) {
    return Buffer.from('EBDR1:' + token + ':' + ('0000000000000000' + size).slice(-16));
}
function markedLength(fd, token) {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size < TAG_SIZE) throw conflict();
    const tail = Buffer.alloc(TAG_SIZE), offset = st.size - TAG_SIZE;
    if (fs.readSync(fd, tail, 0, tail.length, offset) !== TAG_SIZE) throw conflict();
    const length = Number(tail.toString('ascii', 39));
    if (!uint(length) || length > offset || !tail.equals(tag(token, length))) throw conflict();
    return length;
}

class Archive {
    constructor(parent, options) {
        const o = options || {};
        if (!path.isAbsolute(parent)) throw targetError();
        this.parent = path.resolve(parent);
        this.path = path.join(this.parent, DIRECTORY);
        this.readOnly = !!o.readOnly;
        this.limitBytes = o.limitBytes;
        this.reserveBytes = o.reserveBytes;
        this.extension = o.extension || 'h264';
        this.validateTarget = o.validateTarget;
        this.freeBytes = o.freeBytes || diskFree;
        if (typeof this.validateTarget !== 'function') throw targetError();
        if (!this.readOnly && (!uint(this.limitBytes) || !this.limitBytes || !uint(this.reserveBytes) || !extOK(this.extension))) {
            throw failure('LIMIT', 'Неверные параметры кольцевого архива');
        }
        this.blockSize = Math.min(BATCH, this.limitBytes || BATCH);
        this.ledger = { format: FORMAT, owner: uid(), segments: [], windows: [], pending: null };
        this.active = null;
        this.parentFd = this.dirFd = null;
        try {
            this.checkTarget();
            this.parentFd = fs.openSync(this.parent, DIR_FLAGS);
            this.parentIdentity = fs.fstatSync(this.parentFd);
            // Directory fds anchor all mutations to the original mount even during lazy unmount.
            const dir = path.join('/proc/self/fd/' + this.parentFd, DIRECTORY);
            this.checkTarget();
            if (!this.readOnly) {
                try { fs.mkdirSync(dir, 0o700); fs.fsyncSync(this.parentFd); }
                catch (e) { if (e.code !== 'EEXIST') throw e; }
            }
            try { this.dirFd = fs.openSync(dir, DIR_FLAGS); }
            catch (e) { if (this.readOnly && e.code === 'ENOENT') return; throw e; }
            this.dirIdentity = fs.fstatSync(this.dirFd);
            this.base = '/proc/self/fd/' + this.dirFd;
            this.checkTarget();
            if (!this.readOnly) lockDirectory(this.dirFd);
            const indexName = this.name(INDEX);
            this.indexIdentity = statIfPresent(indexName);
            if (this.indexIdentity) {
                if (!this.indexIdentity.isFile() || this.indexIdentity.nlink !== 1) throw conflict();
                const fd = fs.openSync(indexName, C.O_RDONLY | C.O_NOFOLLOW);
                try {
                    if (!same(fs.fstatSync(fd), this.indexIdentity)) throw conflict();
                    this.ledger = JSON.parse(fs.readFileSync(fd, 'utf8'));
                } catch (e) { if (e instanceof SyntaxError) throw conflict(); throw e; }
                finally { fs.closeSync(fd); }
                if (!validIndex(this.ledger)) throw conflict();
            } else {
                if (fs.readdirSync(this.base).length) throw conflict();
                if (!this.readOnly) this.persist(this.ledger);
            }
            this.recover();
        } catch (e) { this.release(); throw e; }
    }

    name(leaf) { return path.join(this.base, leaf); }
    leaf(r, part) { return this.ledger.owner + '-' + r.id + (part ? '.part' : '.' + r.ext); }
    checkTarget() {
        if (this.closed || this.broken) throw targetError();
        try {
            if (this.validateTarget(this.parent) !== true) throw targetError();
            if (this.parentIdentity && !same(fs.lstatSync(this.parent), this.parentIdentity)) throw targetError();
            if (this.dirIdentity && !same(fs.lstatSync(this.path), this.dirIdentity)) throw targetError();
        } catch (e) { throw targetError(); }
    }
    writable() {
        this.checkTarget();
        if (this.readOnly) throw failure('READ_ONLY', 'Архив открыт для просмотра');
        const current = statIfPresent(this.name(INDEX));
        if (this.indexIdentity ? (!same(current, this.indexIdentity) || current.size !== this.indexIdentity.size ||
            current.mtimeMs !== this.indexIdentity.mtimeMs) : current !== null) throw conflict();
    }
    persist(next) {
        this.writable();
        const temp = this.name('.index-' + uid() + '.tmp');
        const fd = fs.openSync(temp, 'wx', 0o600);
        let published = false;
        try {
            fs.writeFileSync(fd, JSON.stringify(next));
            fs.fsyncSync(fd);
            this.writable();
            fs.renameSync(temp, this.name(INDEX));
            published = true;
            this.indexIdentity = fs.fstatSync(fd);
            fs.fsyncSync(this.dirFd);
            this.ledger = next;
        } catch (e) {
            if (published) this.broken = true;
            else {
                this.checkTarget();
                if (same(statIfPresent(temp), fs.fstatSync(fd))) fs.unlinkSync(temp);
            }
            throw e;
        } finally { fs.closeSync(fd); }
    }
    update(fields) { this.persist(Object.assign({}, this.ledger, fields)); }

    begin(startMs) {
        this.writable();
        if (this.active || this.ledger.pending) throw failure('BUSY', 'Сегмент ещё открыт');
        if (!uint(startMs)) throw new RangeError('Неверное время начала');
        this.makeRoom(1, false, TAG_SIZE);
        this.makeRoom(0, true, TAG_SIZE);
        const r = { id: uid(), token: uid(), ext: this.extension, startMs, ready: false };
        const part = this.name(this.leaf(r, true));
        const fd = fs.openSync(part, 'wx+', 0o600);
        try {
            r.file = identity(fs.fstatSync(fd));
            writeAll(fd, tag(r.token, 0), TAG_SIZE, 0);
            fs.fsyncSync(fd);
            this.update({ pending: r });
        } catch (e) { fs.closeSync(fd); throw e; }
        this.active = { fd, bytes: 0, buffered: 0, buf: Buffer.allocUnsafe(this.blockSize), hash: crypto.createHash('sha256') };
        return r.id;
    }
    makeRoom(bytes, evict, overhead) {
        const free = this.freeBytes(this.parent);
        if (!uint(free)) throw failure('NO_SPACE', 'Не удалось определить свободное место');
        const rows = this.ledger.segments, active = this.active ? this.active.bytes : 0;
        if (active + bytes > this.limitBytes) throw failure('LIMIT', 'Один сегмент превышает предел архива');
        const quota = sum(rows) + active + bytes - this.limitBytes;
        const physical = this.reserveBytes + bytes + (overhead || 0) - free;
        let need = Math.max(quota, physical);
        if (need <= 0) return;
        const candidates = rows.filter((s) => !s.locked).sort(byTime);
        const available = sum(candidates);
        if (quota > available) throw failure('PROTECTED_FULL', 'Защищённые записи заняли доступный предел');
        if (physical > available) {
            if (physical <= sum(rows)) throw failure('PROTECTED_FULL', 'Свободное место занято защищёнными записями');
            throw failure('NO_SPACE', 'Достигнут резерв свободного места');
        }
        if (!evict) return;
        const victims = [];
        for (const r of candidates) {
            const name = this.name(this.leaf(r, false));
            victims.push({ id: r.id, name, stat: this.verify(name, r) });
            need -= r.bytes;
            if (need <= 0) break;
        }
        const removed = new Set();
        for (const v of victims) {
            this.writable();
            if (!same(v.stat, fs.lstatSync(v.name))) throw conflict();
            fs.unlinkSync(v.name); removed.add(v.id);
        }
        this.update({ segments: rows.filter((r) => !removed.has(r.id)) });
        const remaining = this.freeBytes(this.parent);
        if (!uint(remaining) || remaining < this.reserveBytes + bytes + (overhead || 0)) throw failure('NO_SPACE', 'Достигнут резерв свободного места');
    }
    write(buf) {
        if (!Buffer.isBuffer(buf)) throw new TypeError('Ожидался буфер видеоданных');
        const a = this.active;
        if (!a) throw failure('NO_SEGMENT', 'Нет открытого сегмента');
        if (a.bytes + a.buffered + buf.length > this.limitBytes) throw failure('LIMIT', 'Один сегмент превышает предел архива');
        let pos = 0;
        while (pos < buf.length) {
            const n = Math.min(buf.length - pos, a.buf.length - a.buffered);
            buf.copy(a.buf, a.buffered, pos, pos + n);
            pos += n; a.buffered += n;
            if (a.buffered === a.buf.length) this.flush();
        }
    }
    flush() {
        const a = this.active;
        if (!a || !a.buffered) return;
        this.writable();
        this.makeRoom(a.buffered, true);
        this.checkTarget();
        try {
            // Until publication, the file has an ownership token at its tail. Move the token
            // before overwriting the old one. A killed writer leaves a recoverable byte count.
            const token = this.ledger.pending.token, next = a.bytes + a.buffered;
            writeAll(a.fd, tag(token, a.bytes), TAG_SIZE, next);
            writeAll(a.fd, a.buf, a.buffered, a.bytes);
            writeAll(a.fd, tag(token, next), TAG_SIZE, next);
        } catch (e) { this.broken = true; throw e; }
        a.bytes += a.buffered;
        a.hash.update(a.buf.slice(0, a.buffered));
        a.buffered = 0;
    }
    complete(endMs) {
        const p = this.ledger.pending, a = this.active;
        if (!a || !uint(endMs) || endMs <= p.startMs) throw new RangeError('Неверное время окончания');
        this.flush();
        if (!a.bytes) throw failure('EMPTY', 'Нет видеоданных для сохранения');
        this.writable();
        fs.fsyncSync(a.fd);
        const digest = a.hash.digest('hex');
        fs.closeSync(a.fd);
        this.active = null;
        const locked = this.ledger.windows.some((w) => overlaps(p.startMs, endMs, w[0], w[1]));
        const ready = Object.assign({}, p, { endMs, bytes: a.bytes, locked, sha256: digest, ready: true });
        this.update({ pending: ready });
        this.publish(ready, true);
        return this.describe(ready);
    }
    verify(name, r) {
        const st = fs.lstatSync(name);
        if (!st.isFile() || st.nlink !== 1 || st.size !== r.bytes || hashFile(name, st) !== r.sha256) throw conflict();
        return st;
    }
    publish(r, fresh) {
        this.writable();
        const part = this.name(this.leaf(r, true)), final = this.name(this.leaf(r, false));
        const ps = statIfPresent(part), dest = statIfPresent(final);
        if (ps && !dest) {
            if (!ps.isFile() || ps.nlink !== 1 || (fresh && !same(ps, r.file))) throw conflict();
            if (ps.size !== r.bytes) {
                const fd = fs.openSync(part, C.O_RDWR | C.O_NOFOLLOW);
                try {
                    if (!same(fs.fstatSync(fd), ps) || markedLength(fd, r.token) !== r.bytes ||
                        (!fresh && hashFile(part, ps, r.bytes) !== r.sha256)) throw conflict();
                    this.checkTarget();
                    fs.ftruncateSync(fd, r.bytes);
                    fs.fsyncSync(fd);
                } finally { fs.closeSync(fd); }
            } else this.verify(part, r);
            this.checkTarget();
            fs.renameSync(part, final);
            fs.fsyncSync(this.dirFd);
        } else if (dest && !ps) this.verify(final, r);
        else throw conflict();
        const entry = Object.assign({}, r);
        delete entry.ready; delete entry.token;
        this.update({ pending: null, segments: this.ledger.segments.concat(entry),
            windows: this.ledger.windows.filter((w) => w[1] > r.endMs) });
    }
    recover() {
        // A stopped writer can leave an index referencing a file already removed. A reader
        // immediately shows the surviving files. Only a writer updates the index on disk.
        const rows = this.ledger.segments.filter((r) => statIfPresent(this.name(this.leaf(r, false))));
        if (this.readOnly) {
            this.ledger.segments = rows;
            return;
        }
        if (rows.length !== this.ledger.segments.length) this.update({ segments: rows });
        const p = this.ledger.pending;
        if (!p) return;
        if (p.ready) this.publish(p, false);
        else this.discardOrKeep(p);
    }
    discardOrKeep(p) {
        this.writable();
        const name = this.name(this.leaf(p, true)), st = statIfPresent(name);
        if (st) {
            if (!st.isFile() || st.nlink !== 1) throw conflict();
            const fd = fs.openSync(name, C.O_RDONLY | C.O_NOFOLLOW);
            let bytes;
            try { if (!same(fs.fstatSync(fd), st)) throw conflict(); bytes = markedLength(fd, p.token); }
            finally { fs.closeSync(fd); }
            // A manual save could cover the last, interrupted segment. Its end time is unknown.
            // Keep the bytes locked and mark the duration unknown instead of guessing at it.
            if (bytes && this.ledger.windows.some((w) => p.startMs < w[1])) {
                const r = Object.assign({}, p, { endMs: p.startMs, bytes, locked: true,
                    incomplete: true, ready: true, sha256: hashFile(name, st, bytes) });
                this.update({ pending: r });
                this.publish(r, false);
                return;
            }
            this.checkTarget();
            fs.unlinkSync(name);
        }
        this.update({ pending: null });
    }
    abort() {
        if (this.active) {
            const a = this.active;
            // A normal stop can preserve even the last buffered block of a protected segment.
            if (!this.broken && this.ledger.windows.some((w) => this.ledger.pending.startMs < w[1])) {
                try { this.flush(); } finally { fs.closeSync(a.fd); this.active = null; }
            } else { fs.closeSync(a.fd); this.active = null; }
        }
        if (!this.ledger.pending) return;
        this.recover();
    }
    protect(startMs, endMs) {
        this.writable();
        if (!uint(startMs) || !uint(endMs) || endMs <= startMs) throw new RangeError('Неверный интервал защиты');
        const source = this.ledger.windows.concat([[startMs, endMs]]).sort((a, b) => a[0] - b[0]);
        const windows = [];
        for (const w of source) {
            const last = windows[windows.length - 1];
            if (last && last[1] >= w[0]) last[1] = Math.max(last[1], w[1]);
            else windows.push(w.slice());
        }
        const segments = this.ledger.segments.map((r) => overlaps(r.startMs, r.endMs, startMs, endMs) ?
            Object.assign({}, r, { locked: true }) : r);
        this.update({ segments, windows });
        return segments.filter((r) => r.locked && overlaps(r.startMs, r.endMs, startMs, endMs)).length;
    }
    setLocked(id, on) {
        this.writable();
        if (typeof on !== 'boolean' || !this.ledger.segments.some((r) => r.id === id)) throw failure('NO_SEGMENT', 'Запись не найдена');
        this.update({ segments: this.ledger.segments.map((r) => r.id === id ? Object.assign({}, r, { locked: on }) : r) });
    }
    remove(id) {
        this.writable();
        const row = this.ledger.segments.find((r) => r.id === id);
        if (!row) throw failure('NO_SEGMENT', 'Запись не найдена');
        if (row.locked) throw failure('PROTECTED', 'Перед удалением снимите защиту с записи');
        const name = this.name(this.leaf(row, false)), verified = this.verify(name, row);
        this.writable();
        const current = fs.lstatSync(name);
        if (!same(verified, current) || current.nlink !== 1 || current.size !== verified.size ||
            current.mtimeMs !== verified.mtimeMs || current.ctimeMs !== verified.ctimeMs) throw conflict();
        fs.unlinkSync(name);
        try {
            fs.fsyncSync(this.dirFd);
            this.update({ segments: this.ledger.segments.filter((r) => r.id !== id) });
        } catch (e) {
            // Refuse subsequent operations on this stale in-memory copy. Opening the directory
            // again reconciles an already unlinked file, including for a read-only viewer.
            this.broken = true;
            throw e;
        }
        return true;
    }
    describe(r) {
        return { id: r.id, startMs: r.startMs, endMs: r.endMs, bytes: r.bytes, locked: r.locked,
            incomplete: !!r.incomplete, path: path.join(this.path, this.leaf(r, false)) };
    }
    list() {
        this.checkTarget();
        return this.ledger.segments.slice().sort((a, b) => byTime(b, a)).map((r) => this.describe(r));
    }
    groups() {
        const groups = [];
        for (const r of this.list()) {
            const hourMs = Math.floor(r.startMs / HOUR) * HOUR;
            let g = groups[groups.length - 1];
            if (!g || g.hourMs !== hourMs) { g = { hourMs, segments: [], bytes: 0, locked: 0 }; groups.push(g); }
            g.segments.push(r); g.bytes += r.bytes; if (r.locked) g.locked++;
        }
        return groups;
    }
    state() {
        this.checkTarget();
        const rows = this.ledger.segments;
        return { bytes: sum(rows), lockedBytes: sum(rows.filter((r) => r.locked)), count: rows.length,
            limitBytes: this.limitBytes, reserveBytes: this.reserveBytes };
    }
    release() {
        if (this.active) { fs.closeSync(this.active.fd); this.active = null; }
        if (this.dirFd !== null) fs.closeSync(this.dirFd);
        if (this.parentFd !== null) fs.closeSync(this.parentFd);
        this.dirFd = this.parentFd = null;
        this.closed = true;
    }
    close() {
        if (this.closed) return;
        try { if (this.active) this.abort(); } finally { this.release(); }
    }
}

module.exports = { Archive, DIRECTORY };
