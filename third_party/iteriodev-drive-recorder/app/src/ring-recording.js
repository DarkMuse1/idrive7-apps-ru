'use strict';

const choices = { enabled: [false, true], target: ['internal', 'usb'], camera: ['current', 'front'],
    quality: ['original', 'half-fps'], limitGB: [0.5, 1, 2, 3.5] };
const defaults = { enabled: false, target: 'usb', camera: 'current', quality: 'original', limitGB: 3.5 };
const messages = {
    WAIT: ['Waiting for the selected camera buffer', 'Ожидание буфера выбранных камер'],
    FIRST: ['Collecting the first 20-second segment', 'Собирается первый сегмент длительностью 20 секунд'],
    FRONT: ['Front camera view is unavailable', 'Передняя камера недоступна'],
    SAVED: ['Protection set for the selected time interval', 'Для выбранного интервала включена защита'],
    EMPTY: ['No recording available to protect', 'Нет записи, которую можно защитить'],
    SAVE: ['Could not save settings', 'Не удалось сохранить настройки'],
    USB: ['Connect one writable USB drive', 'Подключите один доступный для записи USB-накопитель'],
    STORAGE: ['Storage unavailable', 'Хранилище недоступно'], TARGET_CHANGED: ['Storage disconnected or changed', 'Носитель отключён или заменён'],
    PROTECTED_FULL: ['Protected clips fill the archive. Unlock a clip.', 'Архив занят защищёнными записями. Снимите защиту с одного из сегментов.'],
    NO_SPACE: ['Insufficient free space on the selected drive', 'На выбранном носителе недостаточно свободного места'],
    QUOTA: ['Storage quota reached', 'Исчерпана квота записи на этом носителе'],
    EACCES: ['Write access denied on this volume', '?????? ?? ???? ???????? ??????????'],
    CAMERA_CHANGE: ['Camera changed. Waiting for a fresh buffer.', 'Камера сменилась. Ожидание свежего буфера.'],
    MEDIA_GAP: ['Frame continuity lost. Starting a new sequence.', 'Нарушена непрерывность кадров. Начинается новая серия.'],
    MEDIA_FORMAT: ['Unsupported camera stream for this mode', 'Формат потока камер не поддерживает выбранный режим'],
    SCRATCH: ['Temporary RAM storage unavailable', 'Временное хранилище в оперативной памяти недоступно'],
    BUSY: ['Archive in use', 'Архив занят'], LOCK_UNAVAILABLE: ['Drive does not support archive locking', 'На носителе недоступна блокировка архива'],
    ARCHIVE_CONFLICT: ['Archive files could not be verified', 'Не удалось подтвердить целостность архива'],
    ERR: ['Could not write or read the archive', 'Не удалось записать или прочитать архив']
};
function options(raw) {
    const cfg = {};
    Object.keys(choices).forEach((key) => { cfg[key] = raw && choices[key].indexOf(raw[key]) >= 0 ? raw[key] : defaults[key]; });
    return cfg;
}
function code(e) {
    if (e && /^(EPERM|EROFS)$/.test(e.code)) return 'EACCES';
    if (e && (e.errno === -122 || e.code === 'EDQUOT' || e.code === 'Unknown system error -122')) return 'QUOTA';
    if (e && /^(ENOSPC|LIMIT)$/.test(e.code)) return 'NO_SPACE';
    if (e && /SCRATCH/.test(e.code)) return 'SCRATCH';
    return e && messages[e.code] ? e.code : 'ERR';
}
class Recording {
    constructor(io) {
        this.io = io; this.cfg = options(io.settings.ring);
        this.epoch = 0; this.due = io.now() + 8000; this.nextRead = 0;
        this.groups = []; this.bytes = 0; this.rate = 0;
        this.peer = null; this.ready = null; this.work = null; this.view = null; this.cameraEpoch = null;
        this.canProtect = false; this.stopped = false;
        this.note(this.cfg.enabled ? 'waiting' : 'off', this.cfg.enabled ? 'WAIT' : '');
    }
    note(status, reason) { this.status = status; this.reason = reason; }
    snapshot(ru) {
        const text = messages[this.reason];
        return Object.assign({}, this.cfg, { status: this.status, message: text ? text[ru ? 1 : 0] : '',
            canProtect: this.canProtect || this.groups.length > 0, groups: this.groups, bytes: this.bytes, rateBps: this.rate });
    }
    read(state, epoch) {
        if (epoch !== this.epoch || this.stopped) return;
        if (!state || !Array.isArray(state.groups) || !Number.isFinite(state.bytes)) throw new Error('Invalid volume state');
        this.groups = state.groups.map((g) => ({ key: String(g.hourMs), hourMs: g.hourMs, clips: g.segments.map((r) =>
            ({ id: r.id, startMs: r.startMs, endMs: r.endMs, bytes: r.bytes, protected: !!r.locked, incomplete: !!r.incomplete })) }));
        this.bytes = state.bytes; this.rate = state.rateBps || 0;
    }
    detach() {
        const peer = this.peer; this.peer = null; this.ready = null; this.canProtect = false;
        this.view = null; this.cameraEpoch = null; this.rate = 0;
        if (peer) peer.cancel();
    }
    invalidate() { this.epoch++; this.detach(); this.nextRead = 0; this.due = this.io.now() + 8000; }
    async volume(epoch, readOnly) {
        if (epoch !== this.epoch || this.stopped) throw new Error('Recording cancelled');
        if (!this.peer) {
            const p = this.io.connect(); this.peer = p;
            this.ready = p.request({ op: 'initialize', target: this.cfg.target, limitGB: this.cfg.limitGB, readOnly })
                .then((s) => { this.read(s, epoch); return p; });
        }
        return this.ready;
    }
    async browse() {
        if (this.peer || this.work || this.io.now() < this.nextRead || this.stopped) return;
        this.nextRead = this.io.now() + 10000;
        const epoch = this.epoch, p = this.io.connect();
        try {
            this.read(await p.request({ op: 'initialize', target: this.cfg.target, limitGB: this.cfg.limitGB, readOnly: true }), epoch);
        } catch (_) { if (epoch === this.epoch && !this.peer) { this.groups = []; this.bytes = 0; } }
        finally { p.cancel(); }
    }
    configure(key, value) {
        if (!Object.prototype.hasOwnProperty.call(choices, key) || choices[key].indexOf(value) < 0 ||
            (key !== 'enabled' && !this.cfg.enabled) || this.cfg[key] === value) return false;
        const prev = this.io.settings.ring;
        const next = Object.assign({}, this.cfg, { [key]: value }); this.io.settings.ring = next;
        if (!this.io.persist()) { this.io.settings.ring = prev; this.note(this.status, 'SAVE'); return false; }
        this.cfg = next; this.invalidate();
        if (key === 'target') { this.groups = []; this.bytes = 0; }
        if (key === 'enabled' || key === 'camera') this.io.applyView();
        this.note(next.enabled ? 'waiting' : 'off', next.enabled ? 'WAIT' : '');
        return true;
    }
    async edit(command) {
        const epoch = this.epoch, temporary = !this.peer;
        const p = temporary ? this.io.connect() : this.peer;
        try {
            if (temporary) await p.request({ op: 'initialize', target: this.cfg.target, limitGB: this.cfg.limitGB, readOnly: false });
            else await this.ready;
            if (epoch !== this.epoch || this.stopped) return false;
            this.read(await p.request(command), epoch);
            return epoch === this.epoch;
        } catch (e) {
            if (epoch === this.epoch) { this.note(this.status, code(e)); this.io.log('ring:', e.code, e.message); }
            return false;
        } finally { if (temporary) p.cancel(); }
    }
    async lock(id, on) {
        if (typeof on !== 'boolean' || !this.groups.some((g) => g.clips.some((c) => c.id === id))) return false;
        const saved = await this.edit({ op: 'lock', id, on });
        if (saved && !on && this.status === 'paused') this.due = 0;
        return saved;
    }
    remove(id) {
        if (!this.groups.some((g) => g.clips.some((c) => c.id === id && !c.protected))) return false;
        return this.edit({ op: 'remove', id });
    }
    async save() {
        if (!this.cfg.enabled) {
            if (this.work) await this.work;
            return this.cfg.enabled || this.stopped ? false : this.io.rec.save();
        }
        if (!this.canProtect && !this.groups.length) { this.note(this.status, 'EMPTY'); return false; }
        const s = this.io.rec.status(), now = this.io.now(), epoch = this.epoch;
        const ok = await this.edit({ op: 'protect', from: now - s.before * 1000, to: now + s.after * 1000 });
        if (ok && epoch === this.epoch) this.note(this.status, 'SAVED');
        return ok;
    }
    canRecord(s) {
        const wanted = this.cfg.camera === 'front' ? 1 : s.view;
        return wanted !== null && s.camView === wanted && s.camOk && !s.checking && s.vb === 'RECORDING' && s.filled >= 8;
    }
    async capture(epoch, s) {
        let snap;
        try {
            const p = await this.volume(epoch, false);
            if (epoch !== this.epoch) return;
            snap = await this.io.capture(this.io.rec);
            if (epoch !== this.epoch) return;
            const current = this.io.rec.status();
            if (!this.canRecord(current) || s.camView !== current.camView || current.cameraEpoch !== s.cameraEpoch) {
                const e = new Error('Camera stream changed'); e.code = 'CAMERA_CHANGE'; throw e;
            }
            this.view = s.camView; this.cameraEpoch = s.cameraEpoch;
            const state = await p.request({ op: 'ingest', slot: snap.slot, quality: this.cfg.quality, view: this.view, endMs: snap.endMs });
            if (epoch !== this.epoch) return;
            this.read(state, epoch); this.canProtect = true;
            this.note(this.rate ? 'recording' : 'waiting', this.rate ? '' : 'FIRST');
        } catch (e) {
            if (epoch === this.epoch) {
                this.io.log('ring:', e.code || '', e.message); this.detach();
                this.note('paused', code(e)); this.due = this.io.now() + 15000;
            }
        } finally {
            if (snap) { try { await snap.release(); } catch (e) { this.io.log('ring scratch:', e.message); } }
        }
    }
    tick() {
        if (!this.cfg.enabled || this.stopped || this.work) return this.work;
        const now = this.io.now(), s = this.io.rec.status();
        if (this.due > now && this.due - now <= 15000) return null;
        if (!this.canRecord(s)) {
            if (this.peer) this.invalidate();
            this.note('waiting', this.cfg.camera === 'front' && !s.views.some((v) => v.req === 1) ? 'FRONT' : 'WAIT'); return null;
        }
        if (this.peer && this.view !== null && (this.view !== s.camView || this.cameraEpoch !== s.cameraEpoch)) {
            this.invalidate(); this.note('waiting', 'CAMERA_CHANGE'); return null;
        }
        this.due = now + 4000;
        this.work = this.capture(this.epoch, s).then(() => { this.work = null; });
        return this.work;
    }
    stop() { this.stopped = true; this.invalidate(); return this.work || Promise.resolve(); }
}
module.exports = { Recording, options };
