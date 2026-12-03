'use strict';

// Local Easy Bimmer extension. The receiver exports snapshots with clip-relative clocks.
// Match the compressed pictures before copying them into a new, independently timed TS.
// This module needs only Node 8 core modules. It never writes the receiver's source.
const fs = require('fs');
const crypto = require('crypto');
const TS = 188, CLOCK = 90000, WRAP = 8589934592, SEGMENT = 20 * CLOCK;
const MAX_PES = 8 * 1024 * 1024, MAX_FRAMES = 7200, CHUNK = TS * 2048;
const PREFIX = Buffer.from([0, 0, 1]), START = Buffer.from([0, 0, 0, 1]);
const VIDEO = 256, MAP = 4096;

function error(code, message) { const e = new Error(message); e.code = code; return e; }
function format(check, text) { if (!check) throw error('MEDIA_FORMAT', text); }
function gap(check, text) { if (!check) throw error('MEDIA_GAP', text); }
function delta(a, b) { return (b - a + WRAP) % WRAP; }
function crc(data, start, end) {
    let c = 0xffffffff;
    for (let i = start; i < end; i++) {
        c ^= data[i] << 24;
        for (let j = 0; j < 8; j++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
    }
    return c >>> 0;
}

function section(packet) {
    const body = Buffer.from(packet);
    const bytes = Buffer.alloc(body.length + 4);
    body.copy(bytes);
    bytes.writeUInt32BE(crc(body, 0, body.length), body.length);
    return bytes;
}
const PAT = section([0, 0xb0, 13, 0, 1, 0xc1, 0, 0, 0, 1, 0xe0 | (MAP >> 8), MAP & 255]);
const PMT = section([2, 0xb0, 18, 0, 1, 0xc1, 0, 0, 0xe1, 0, 0xf0, 0, 0x1b, 0xe1, 0, 0xf0, 0]);

function readTable(buf, p, end, isPat, layout) {
    p += 1 + buf[p]; // pointer_field
    format(p + 8 < end && buf[p] === (isPat ? 0 : 2), 'Неизвестная таблица MPEG-TS.');
    const finish = p + 3 + (buf.readUInt16BE(p + 1) & 4095);
    format(finish <= end && finish >= p + 12 && (buf[p + 5] & 1) && !buf[p + 6] && !buf[p + 7] &&
        crc(buf, p, finish) === 0, 'Повреждена или не поддерживается таблица MPEG-TS.');
    if (isPat) {
        let map = null;
        format((finish - p - 12) % 4 === 0, 'Неверная длина таблицы программ.');
        for (let q = p + 8; q < finish - 4; q += 4) {
            if (buf.readUInt16BE(q) === 0) continue;
            format(map === null, 'В снимке несколько программ.');
            map = buf.readUInt16BE(q + 2) & 8191;
        }
        format(map !== null && (layout.map === null || layout.map === map), 'Изменилась программа снимка.');
        layout.map = map;
    } else {
        let q = p + 12 + (buf.readUInt16BE(p + 10) & 4095);
        format(q + 5 <= finish - 4 && buf[q] === 0x1b, 'Требуется один видеопоток H.264.');
        const video = buf.readUInt16BE(q + 1) & 8191;
        q += 5 + (buf.readUInt16BE(q + 3) & 4095);
        format(q === finish - 4 && (layout.video === null || layout.video === video), 'Изменился состав потоков.');
        layout.video = video;
    }
}

function stamp(b, p, prefix) {
    format((b[p] >> 4) === prefix && (b[p] & b[p + 2] & b[p + 4] & 1), 'Повреждена метка времени PES.');
    return ((b[p] & 14) / 2) * 1073741824 + b[p + 1] * 4194304 + (b[p + 2] >> 1) * 32768 +
        b[p + 3] * 128 + (b[p + 4] >> 1);
}
function unpack(pes) {
    format(pes.length >= 14 && pes.readUIntBE(0, 3) === 1 && (pes[3] & 0xf0) === 0xe0 &&
        (pes[6] & 0xc0) === 0x80, 'Неизвестный видеопакет PES.');
    const n = pes.readUInt16BE(4), flags = pes[7] >> 6, header = 9 + pes[8];
    format((n === 0 || n + 6 === pes.length) && (flags === 2 || flags === 3) &&
        header >= (flags === 3 ? 19 : 14) && header < pes.length, 'Неполный видеопакет или метка времени.');
    const pts = stamp(pes, 9, flags);
    format(flags !== 3 || stamp(pes, 14, 1) === pts, 'Перестановка кадров H.264 не поддерживается.');
    return { pts: pts, data: pes.slice(header) };
}

function inspect(data, params) {
    let i = data.indexOf(PREFIX), pictures = 0, idr = false, sps = false, pps = false;
    format(i >= 0 && i < 2, 'Ожидался H.264 в формате Annex B.');
    const hash = crypto.createHash('sha256');
    while (i !== -1) {
        const start = i + 3, next = data.indexOf(PREFIX, start);
        let end = next < 0 ? data.length : next;
        while (end > start && data[end - 1] === 0) end--; // Annex B trailing_zero_8bits
        format(end > start && !(data[start] & 0x80), 'Повреждён заголовок блока H.264.');
        const type = data[start] & 31;
        if (type === 1 || type === 5) {
            format(end > start + 1, 'Неполный видеокадр.');
            // first_mb_in_slice == 0 has the single-bit Exp-Golomb representation 1.
            if (data[start + 1] & 0x80) pictures++;
            if (type === 5) idr = true;
            hash.update(START);
            hash.update(data.slice(start, end));
        } else if (type === 6) {
            hash.update(START); // preserve per-picture SEI, including camera metadata
            hash.update(data.slice(start, end));
        } else if (type === 7 || type === 8) {
            const name = type === 7 ? 'sps' : 'pps', nal = data.slice(start, end);
            format(nal.length <= 65536 && (!params[name] || params[name].equals(nal)), 'Изменилась конфигурация H.264.');
            if (!params[name]) params[name] = Buffer.from(nal);
            if (type === 7) sps = true; else pps = true;
        } else {
            format(type === 9 || type === 10 || type === 11 || type === 12, 'Неизвестный тип блока H.264.');
        }
        i = next;
    }
    format(pictures === 1, 'Ожидался один полный кадр H.264 на видеопакет.');
    return { hash: hash.digest('hex'), key: idr, inline: sps && pps, configured: !!(params.sps && params.pps) };
}

function readInto(fd, buf, size, offset) {
    return new Promise((resolve, reject) => {
        let used = 0;
        function read() {
            fs.read(fd, buf, used, size - used, offset + used, (err, got) => {
                if (err) return reject(err);
                if (!got) return reject(error('MEDIA_FORMAT', 'Снимок закончился раньше ожидаемого.'));
                used += got;
                if (used === size) resolve(); else read();
            });
        }
        read();
    });
}

// Reuse two buffers while reading. The slices given to receive() are valid only until it returns.
async function scan(fd, offset, end, layout, receive) {
    const chunk = Buffer.allocUnsafe(CHUNK);
    let pes = Buffer.allocUnsafe(256 * 1024), length = 0, first = -1, lastCounter = -1;
    function finish() { if (first >= 0) receive(first, unpack(pes.slice(0, length))); }
    for (let base = offset; base < end; base += CHUNK) {
        const size = Math.min(CHUNK, end - base);
        await readInto(fd, chunk, size, base);
        for (let i = 0; i < size; i += TS) {
            format(chunk[i] === 0x47 && !(chunk[i + 1] & 0x80), 'Повреждён транспортный пакет.');
            const pid = ((chunk[i + 1] & 31) << 8) | chunk[i + 2], head = !!(chunk[i + 1] & 64);
            if (pid !== 0 && pid !== layout.map && pid !== layout.video) continue;
            const ctl = (chunk[i + 3] >> 4) & 3, cc = chunk[i + 3] & 15, edge = i + TS;
            format(ctl && !(chunk[i + 3] & 0xc0), 'Зашифрованный или повреждённый MPEG-TS.');
            const p = i + 4 + ((ctl & 2) ? 1 + chunk[i + 4] : 0);
            format(p <= edge && (!(ctl & 1) || p < edge), 'Повреждена длина транспортного пакета.');
            if (!(ctl & 1)) continue;
            if (pid !== layout.video) {
                format(head, 'Многопакетная таблица MPEG-TS не поддерживается.');
                readTable(chunk, p, edge, pid === 0, layout);
                continue;
            }
            gap(lastCounter < 0 || cc === (lastCounter + 1) % 16, 'Потерян транспортный пакет видеопотока.');
            lastCounter = cc;
            if (head) { finish(); first = base + i; length = 0; }
            format(first >= 0, 'Снимок начался внутри видеокадра.');
            const needed = length + edge - p;
            format(needed <= MAX_PES, 'Видеокадр превышает допустимый размер.');
            if (needed > pes.length) {
                const bigger = Buffer.allocUnsafe(Math.min(MAX_PES, pes.length * 2));
                pes.copy(bigger, 0, 0, length);
                pes = bigger;
            }
            chunk.copy(pes, length, p, edge);
            length = needed;
        }
    }
    finish();
}

// The last old picture can occur at several offsets on a stationary/repeating scene.
// Test every candidate with the *whole* available overlap, including its relative clock.
function join(old, current) {
    const last = old.length - 1;
    let match = -1;
    for (let j = 2; j < current.length; j++) {
        if (current[j].hash !== old[last].hash) continue;
        const count = Math.min(old.length, j + 1);
        let k = 0, varied = false;
        for (; k < count; k++) {
            const a = old[last - k], b = current[j - k];
            if (a.hash !== b.hash || Math.abs((old[last].time - a.time) - (current[j].time - b.time)) > 2) break;
            if (a.hash !== old[last].hash) varied = true;
        }
        if (k === count && varied) {
            gap(match === -1, 'В перекрытии несколько одинаковых последовательностей кадров.');
            match = j;
        }
    }
    gap(match >= 0, 'Не удалось однозначно совместить соседние снимки.');
    gap(match + 1 < current.length, 'Приёмник повторил снимок без новых кадров.');
    return match;
}

function putPts(b, n) {
    b[9] = 0x21 | (Math.floor(n / 1073741824) & 7) * 2;
    b[10] = Math.floor(n / 4194304) & 255;
    b[11] = (Math.floor(n / 32768) & 127) * 2 + 1;
    b[12] = Math.floor(n / 128) & 255;
    b[13] = (n & 127) * 2 + 1;
}
function putPcr(b, i, n) {
    b[i] = Math.floor(n / 33554432) & 255;
    b[i + 1] = Math.floor(n / 131072) & 255;
    b[i + 2] = Math.floor(n / 512) & 255;
    b[i + 3] = Math.floor(n / 2) & 255;
    b[i + 4] = ((n & 1) << 7) | 0x7e;
    b[i + 5] = 0;
}

class Mux {
    constructor(output) {
        this.output = output;
        this.block = Buffer.allocUnsafe(TS * 352);
        this.used = 0; this.bytes = 0; this.tablesAt = -CLOCK;
        this.cc = {}; this.header = Buffer.from([0, 0, 1, 0xe0, 0, 0, 0x80, 0x80, 5, 0, 0, 0, 0, 0]);
    }
    flush() {
        if (this.used) this.output(this.block.slice(0, this.used));
        this.bytes += this.used;
        this.used = 0;
    }
    packet(pid, head, af) {
        if (this.used === this.block.length) this.flush();
        const i = this.used;
        this.used += TS;
        this.block[i] = 0x47;
        this.block[i + 1] = (head ? 64 : 0) | (pid >> 8);
        this.block[i + 2] = pid & 255;
        const counter = this.cc[pid] || 0;
        this.block[i + 3] = (af ? 0x30 : 0x10) | counter;
        this.cc[pid] = (counter + 1) & 15;
        return i;
    }
    table(pid, data) {
        const i = this.packet(pid, true, false), b = this.block;
        b[i + 4] = 0;
        data.copy(b, i + 5);
        b.fill(255, i + 5 + data.length, i + TS);
    }
    frame(data, ticks, key) {
        if (ticks - this.tablesAt >= CLOCK / 10) {
            this.table(0, PAT); this.table(MAP, PMT); this.tablesAt = ticks;
        }
        putPts(this.header, ticks + CLOCK);
        const total = data.length + this.header.length;
        let pos = 0;
        while (pos < total) {
            const first = pos === 0, n = Math.min(first ? 176 : 184, total - pos), adapt = 184 - n;
            const i = this.packet(VIDEO, first, adapt > 0), b = this.block;
            let p = i + 4;
            if (adapt) {
                b[p++] = adapt - 1;
                if (adapt >= 2) b[p++] = first ? (key ? 0x50 : 0x10) : 0;
                if (first) { putPcr(b, p, ticks + CLOCK - 9000); p += 6; }
                b.fill(255, p, i + 4 + adapt);
                p = i + 4 + adapt;
            }
            if (first) { this.header.copy(b, p); p += this.header.length; }
            data.copy(b, p, Math.max(0, pos - this.header.length), pos + n - this.header.length);
            pos += n;
        }
    }
}

class MediaRing {
    constructor(options) {
        this.io = options;
        this.half = options.quality === 'half-fps';
        // All-camera and front/rear layouts can interleave the two perspectives.
        // In each four pictures keep phase 0 and 3. Both views survive, timestamps are
        // unchanged, and an even-length segment retains its first and final picture.
        this.paired = options.view !== 1 && options.view !== 2;
        this.clear();
    }
    clear() {
        this.old = null; this.params = {}; this.segment = null; this.origin = null;
        this.mux = null; this.lastTime = 0;
    }
    reset() {
        if (this.busy) throw error('MEDIA_BUSY', 'Снимок ещё обрабатывается.');
        this.drop();
    }
    drop() {
        const active = this.segment !== null;
        this.clear();
        if (active && this.io.discard) this.io.discard();
    }
    accept(picture, data, time) {
        if (this.segment && time - this.segment.ticks >= SEGMENT) {
            this.mux.flush();
            const info = this.segment.info;
            info.durationMs = (time - this.segment.ticks) / 90;
            info.endMs = Math.round(this.origin + time / 90);
            info.bytes = this.mux.bytes;
            this.io.commit(info);
            this.segment = null;
        }
        if (!this.segment) {
            format(picture.key && picture.configured, 'На границе 20 секунд нет самостоятельного кадра IDR с параметрами H.264.');
            const startMs = Math.round(this.origin + time / 90);
            const info = { startMs: startMs, frames: 0 };
            this.segment = { ticks: time, count: 0, info: info };
            this.io.open(info);
            this.mux = new Mux((buffer) => this.io.write(buffer));
            if (!picture.inline) {
                data = Buffer.concat([START, this.params.sps, START, this.params.pps, data]);
            }
        }
        const phase = this.segment.count % 4;
        const keep = this.paired ? phase === 0 || phase === 3 : this.segment.count % 2 === 0;
        if (!this.half || keep) {
            this.mux.frame(data, time - this.segment.ticks, picture.key);
            this.segment.info.frames++;
        }
        this.segment.count++;
    }
    async ingest(file, snapshotEndMs) {
        if (this.busy) throw error('MEDIA_BUSY', 'Снимок ещё обрабатывается.');
        this.busy = true;
        let fd = null;
        try {
            fd = fs.openSync(file, 'r');
            const stat = fs.fstatSync(fd), size = stat.size;
            format(stat.isFile() && size > 0 && size % TS === 0, 'Неполный файл MPEG-TS.');
            const layout = { map: null, video: null }, frames = [];
            await scan(fd, 0, size, layout, (offset, pes) => {
                format(frames.length < MAX_FRAMES, 'В снимке слишком много кадров.');
                const frame = inspect(pes.data, this.params);
                format(!this.half || frame.key, 'Снижение частоты доступно только для потока из самостоятельных IDR-кадров.');
                const prev = frames[frames.length - 1];
                frame.step = prev ? delta(prev.pts, pes.pts) : 0;
                frame.time = prev ? prev.time + frame.step : 0;
                frame.pts = pes.pts; frame.offset = offset;
                frames.push(frame);
            });
            format(layout.video !== null && frames.length >= 4, 'В снимке недостаточно кадров H.264.');
            const steps = frames.slice(1).map((f) => f.step).sort((a, b) => a - b);
            const period = steps[Math.floor(steps.length / 2)];
            gap(period >= CLOCK / 120 && period <= CLOCK && steps[0] >= period * 0.5 &&
                steps[steps.length - 1] < period * 1.5, 'Нарушена последовательность меток времени видеокадров.');
            let start, shift;
            if (this.old) {
                start = join(this.old, frames);
                shift = this.lastTime - frames[start].time;
            } else {
                start = frames.findIndex((f) => f.key && f.configured);
                format(start >= 0 && start < frames.length - 1, 'В снимке нет самостоятельного начального кадра IDR.');
                format(Number.isFinite(snapshotEndMs), 'Не задано время окончания снимка.');
                this.origin = snapshotEndMs - (frames[frames.length - 1].time + period) / 90;
                shift = 0;
            }
            // The final PES may have length zero (unbounded). Hold it until the next snapshot
            // confirms that exact same compressed picture followed by another PES.
            const stop = frames.length - 1;
            let index = start;
            await scan(fd, frames[start].offset, frames[stop].offset, layout, (offset, pes) => {
                const f = frames[index++];
                format(f && f.offset === offset && f.pts === pes.pts, 'Снимок изменился во время чтения.');
                this.accept(f, pes.data, f.time + shift);
            });
            format(index === stop, 'Неполный повторный проход по снимку.');
            this.old = frames; this.lastTime = frames[stop].time + shift;
        } catch (e) {
            this.drop();
            throw e;
        } finally {
            this.busy = false;
            if (fd !== null) fs.closeSync(fd);
        }
    }
}
module.exports = MediaRing;
