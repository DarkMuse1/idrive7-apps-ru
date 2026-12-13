'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * carlogs.js - Collect logs for Claude (this local fork, 2026-12, cap carlogs): the car gathers, read-only, the evidence
 * idrive7-apps' tools/car-logs.sh reads over root SSH (cluster-render's status, log, guard, settings and version, the
 * apps' logs and settings, the Store's logs, mgu-deploy's state, the journal, the processes, the head-unit sleep
 * sections) into ONE .tar.gz on /run (tmpfs), and serves that file once to a phone on the car's own Wi-Fi hotspot.
 * Nothing on the car changes but that file and, while it is served, one firewall rule. Node 8.
 *
 * In the daemon (root):  const share = new Share(opts, hooks)
 *   share.set(true)   collects (a child, below, under a deadline), then serves the file; a share already on goes first
 *                     (its file deleted, its token dead). Refused while ctl.sock is open to every app.
 *   share.set(false)  off: the collector or the server stopped, the file deleted, the rule removed
 *   share.set(<not a bool>)  only says the state
 *   share.cleanup()   at start: a rule and a file an earlier run left are removed.   share.close(): at exit, as off
 *   hooks: log(line), emit(ev) (to the app), shared() (ctl.sock open to every app), uid() (the web uid, remote.js's,
 *   throws when there is none), known() (what a log report must not carry: ytd.js Daemon.known), cacheDir, trustUid
 *   (MainApp's uid: its registry must be its own or root's)
 *   The app gets {"ev":"carlogs","state":"off"|"collecting"|"ready"|"done"|"error"}, ready with url (http://<hotspot
 *   address>:<port>/#<token>, null while the hotspot has no address), expires (seconds left), size and files; error
 *   with error (English, short). Off by itself 10 minutes after it is ready, or once downloaded (then done).
 *
 * The collector: `node carlogs.js collect` as root (env {}, cwd /): one JSON on stdin {out, root, known, salt, cacheDir,
 *   trustUid, path, local, budgetMs, probeMs}, one JSON line back {ok, size, files, skipped} or {error}. The archive is
 *   car-logs.sh's folder: <name>/files/<unit path>, <name>/files.txt, <name>/commands.txt.
 *   Files: car-logs.sh's list, each only when it is a plain regular file under a plain name (no symlink at its end,
 *   O_NOFOLLOW); an app's file only from that app's own folder (no link on the way, one name only), apps known only from
 *   a registry that is MainApp's (as ytd.js regOk); never the Store's settings or tokens. The newest FILE_MAX bytes of
 *   each, TOTAL_MAX of them all (commands.txt CMDS_MAX). Opened, read and closed at once: nothing stays open on /var/opt.
 *   Commands: car-logs.sh's read-only ones (never `cluster-render status`: its socket would start the service), without
 *   a shell (no file name is ever shell text), two at a time, each under probeMs and the whole under budgetMs: a hung
 *   one is killed and named, never holds the rest. Every text goes through ytd.js redactLog (send_logs' redaction:
 *   tokens, public addresses, VINs, e-mails, URL paths, video / playlist / channel ids, the account and cache) and
 *   MAC addresses are masked; the sleep sections' boot_id and uptime_s lines stay as they are (no secret there).
 *
 * The server: `node carlogs.js serve` as the web uid (no groups, env {}, cwd /), as remote.js's: 127.0.0.1 and the
 *   hotspot's IPv4 address only. GET / is the page (no external assets, CSP with its script's hash), which reads the
 *   token from the URL fragment; GET /car-logs.tar.gz with "Authorization: Bearer <token>" (constant-time compare) is
 *   the file, once: after one whole download every request for it is 404 and root turns the share off. 10 wrong tokens
 *   from an address: 429 until off (the right one always passes); one download at a time.
 *   stdin: {token, port, file, name} first, then {addr}; stdout: {listening}, {log}, {served}.
 * Firewall: remote.js's rule code under this share's own tag (TAG), so the phone remote and this never touch each
 *   other's rule: tagged rules are removed at every on, off, start and exit; the rule only while the server holds the
 *   port on the hotspot address.
 * Modified 2026-12-09 by Adam for Car Logs 0.2.0 (GPL-3.0 section 5a): fileList, sections and collect (evidence.js's
 *   files, sections, scrub and scrubJson; pidof cluster-render-idrive7; var-opt-ro.service whole; this header) differ from
 *   RideTube Plus's copy; the daemon, the server and the shared functions are unchanged (test/adam_carlogs/sync.test.js).
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const cp = require('child_process');
const readline = require('readline');
const Remote = require('./remote.js').Remote;

const TAG = 'jap-ridetube-d-logs';
const TOKEN_RE = /^Bearer ([0-9a-f]{32})$/;
const IFACE_RE = /^[A-Za-z0-9_.-]{1,15}$/;
const NAME_RE = /^[A-Za-z0-9_.\/-]+$/;   // car-logs.sh's plain names: nothing a shell could read as code
const FILE_RE = /^car-logs-\d{8}-\d{6}\.tar\.gz(\.part)?$/;
const FILE_PATH = '/car-logs.tar.gz';
const FAIL_MAX = 10;
const FILE_MAX = 4 << 20;    // the newest 4 MiB of a file
const TOTAL_MAX = 24 << 20;  // the files together, before gzip
const CMDS_MAX = 8 << 20;    // commands.txt (files.txt and it always go in)
const OUT_MAX = 2 << 20;     // one command's output kept
const BUDGET_MS = 90000;     // the whole collection
const PROBE_MS = 20000;      // one command
const AT_ONCE = 2;           // commands run together
const ERR_MAX = 120;

function defaults() {
    return {
        logsDir: '/run/jap-ridetube-d',  // tmpfs, never /var/opt: a file open there keeps /var/opt from its read-only remount at shutdown
        logsPort: 8472,                  // (the phone remote has 8471, the Store's phone page 8470)
        logsIface: 'wlan_bridge',        // the car's own hotspot
        logsMs: 10 * 60000,              // served this long after it is ready, then off
        logsCollectMs: 120000,           // the collector killed past this (its own budget is BUDGET_MS)
        logsDoneMs: 3000,                // after the one download: off this much later (the last bytes still on their way)
        logsPollMs: 5000,                // the hotspot's address looked at this often
        logsRuleMs: 30000,               // the rule checked this often
        logsRoot: '',                    // the unit's files under this prefix ('' on the car; tests: a copy)
        logsPath: '/usr/sbin:/usr/bin:/sbin:/bin',
        logsLocal: false,                // (tests) the unit's own commands left out, as car-logs.sh --local
        logsBudgetMs: BUDGET_MS,
        logsProbeMs: PROBE_MS,
        logsCollectCmd: [process.execPath, __filename, 'collect'],
        logsServeCmd: [process.execPath, __filename, 'serve'],
        nft: ['nft'],
        remoteRetryMs: 5000,             // (remote.js's rule code reads it) a failed rule removal tried again this often
        interfaces: () => os.networkInterfaces()
    };
}

const clip = (s) => String(s).replace(/[^\x20-\x7e]/g, '?').slice(0, ERR_MAX);
function del(f) { try { fs.unlinkSync(f); } catch (e) { /* none */ } }
// the collector and every command it started (its own process group): none outlives a stop
function killAll(child) { try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { try { child.kill('SIGKILL'); } catch (e2) { /* gone */ } } }
function list(dir) { try { return fs.readdirSync(dir).sort(); } catch (e) { return []; } }

/* ---- in the daemon (root) ----------------------------------------------------------------------------------- */

function Share(o, hooks) {
    this.o = Object.assign(defaults(), o || {});
    this.h = hooks;
    this.tag = TAG;        // remote.js's rule code: the rule's comment and the log's word
    this.name = 'logs';
    this.run = null;       // serving {token, uid, port, iface, addr, listening, child, timers, expiry, until, file, size, files, served, done}
    this.job = null;       // collecting {child, out, timer, why}
    this.last = { state: 'off' };   // said while neither runs: off, done or error
    this.q = Promise.resolve();
}
// the firewall rule and the hotspot's address: the phone remote's code, under this share's tag and word
['nft', 'handles', 'removeRules', 'ensureRule', 'queued', 'rule', 'addr'].forEach((k) => { Share.prototype[k] = Remote.prototype[k]; });

Share.prototype.state = function () {
    const r = this.run;
    if (this.job) return { ev: 'carlogs', state: 'collecting' };
    if (!r) return Object.assign({ ev: 'carlogs' }, this.last);
    if (r.served) return { ev: 'carlogs', state: 'done' };
    const served = r.addr && r.listening.indexOf(r.addr) >= 0;
    return { ev: 'carlogs', state: 'ready', url: served ? 'http://' + r.addr + ':' + r.port + '/#' + r.token : null,
        expires: Math.max(0, Math.round((r.until - Date.now()) / 1000)), size: r.size, files: r.files };
};
Share.prototype.say = function () { this.h.emit(this.state()); };

Share.prototype.set = function (on) {
    if (on === true) return this.collect();
    if (on === false) return this.off('turned off', { state: 'off' }, true);
    this.say();
    return this.q;
};
// why: logged; last: what the app is told after; quiet: said even when nothing ran
Share.prototype.off = function (why, last, always) {
    const was = !!(this.run || this.job);
    if (was) this.h.log('logs: off (' + why + ')');
    this.stop();
    if (was || always) { this.last = last || { state: 'off' }; this.say(); }
    return this.queued(() => this.removeRules());
};
Share.prototype.cleanup = function () {
    const dir = this.o.logsDir;
    list(dir).filter((n) => FILE_RE.test(n)).forEach((n) => { this.h.log('logs: ' + n + ' an earlier run left: deleted'); del(path.join(dir, n)); });
    return this.queued(() => this.removeRules());
};
Share.prototype.close = function () { this.stop(); clearTimeout(this.retry); return this.queued(() => this.removeRules()); };

// the collector or the server stopped, its file deleted (again once the collector is gone: it could still be renaming)
Share.prototype.stop = function () {
    const j = this.job, r = this.run;
    this.job = null;
    this.run = null;
    if (j) {
        clearTimeout(j.timer);
        j.why = j.why || 'stopped';
        killAll(j.child);
        del(j.out); del(j.out + '.part');
    }
    if (r) {
        r.timers.forEach(clearInterval);
        clearTimeout(r.expiry);
        clearTimeout(r.done);
        if (r.child) { try { r.child.stdin.end(); r.child.kill('SIGTERM'); } catch (e) { /* gone */ } }
        del(r.file);
    }
};

Share.prototype.collect = function () {
    if (this.job) { this.say(); return this.q; }   // one at a time
    if (this.run) { this.h.log('logs: off (collecting again)'); this.stop(); this.queued(() => this.removeRules()); }
    const o = this.o, h = this.h;
    const fail = (msg) => { h.log('logs: not collected: ' + msg); this.last = { state: 'error', error: clip(msg) }; this.say(); return this.q; };
    if (h.shared()) return fail('the control socket is open to every app');
    if (!IFACE_RE.test(String(o.logsIface)) || !(o.logsPort > 1023 && o.logsPort < 65536)) return fail('bad interface or port');
    let uid;
    try { uid = h.uid(); } catch (e) { return fail(e.message); }
    if (!(uid > 0)) return fail('no web uid');
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);   // 20261205-204701 (the car's clock, UTC)
    const name = 'car-logs-' + stamp + '.tar.gz', out = path.join(o.logsDir, name);
    let known = {};
    try { known = h.known() || {}; } catch (e) { h.log('logs: ' + e.message); }
    let child;
    try {
        child = cp.spawn(o.logsCollectCmd[0], o.logsCollectCmd.slice(1), { cwd: '/', env: {}, stdio: ['pipe', 'pipe', 'ignore'], detached: true });
    } catch (e) { return fail('the collector did not start'); }
    const j = this.job = { child, out, why: null };
    let text = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { text += d; if (text.length > 65536) { j.why = 'answered too much'; killAll(child); } });
    child.stdin.on('error', () => { /* gone: close says */ });
    child.on('error', () => { /* close follows */ });
    child.on('close', (code, sig) => {
        clearTimeout(j.timer);
        if (this.job !== j) { del(out); del(out + '.part'); return; }   // stopped meanwhile
        this.job = null;
        let res = null;
        try { res = JSON.parse(text.trim().split('\n').pop()); } catch (e) { /* below */ }
        if (j.why || !res || !res.ok) {
            del(out); del(out + '.part');
            fail(j.why || (res && res.error) || 'the collector stopped (' + (sig || 'exit ' + code) + ')');
            return;
        }
        this.serve(out, name, uid, res);
    });
    j.timer = setTimeout(() => { j.why = 'it took longer than ' + Math.round(o.logsCollectMs / 1000) + ' s'; killAll(child); }, o.logsCollectMs);
    child.stdin.end(JSON.stringify({ out, root: o.logsRoot, known, salt: crypto.randomBytes(16).toString('hex'), cacheDir: h.cacheDir || null,
        trustUid: h.trustUid, path: o.logsPath, local: !!o.logsLocal, budgetMs: o.logsBudgetMs, probeMs: o.logsProbeMs }));
    h.log('logs: collecting');
    this.say();
    return this.q;
};

// the file to the web uid (0400; the folder stays root's: it can neither remove nor replace it), then the server
Share.prototype.serve = function (file, name, uid, res) {
    const o = this.o, h = this.h, port = Number(o.logsPort), iface = String(o.logsIface);
    try { fs.chmodSync(file, 0o400); fs.chownSync(file, uid, 0); } catch (e) {
        del(file);
        this.last = { state: 'error', error: clip('the file: ' + e.message) };
        h.log('logs: not served: ' + e.message);
        this.say();
        return this.q;
    }
    const r = { token: crypto.randomBytes(16).toString('hex'), uid, port, iface, addr: null, listening: [], child: null, timers: [],
        expiry: null, until: Date.now() + o.logsMs, file, name, size: res.size, files: res.files, served: false, done: null };
    this.run = r;
    r.addr = this.addr(iface);
    if (!this.spawn(r)) return this.q;
    r.timers.push(setInterval(() => {
        const a = this.addr(iface);
        if (a === r.addr) return;
        r.addr = a;
        this.send(r, { addr: a });
        this.say();
        this.queued(() => this.rule(r));
    }, o.logsPollMs));
    r.timers.push(setInterval(() => this.queued(() => this.rule(r)), o.logsRuleMs));
    r.expiry = setTimeout(() => this.off('time is up'), o.logsMs);
    h.log('logs: ready, ' + res.size + ' bytes, ' + res.files + ' files' + (res.skipped ? ', ' + res.skipped + ' skipped' : '') +
        ', port ' + port + ' on ' + iface + (r.addr ? '' : ' (no address yet)'));
    this.say();
    return this.queued(() => this.removeRules()).then(() => this.queued(() => this.rule(r)));
};
Share.prototype.send = function (r, msg) {
    if (r.child && r.child.stdin.writable) r.child.stdin.write(JSON.stringify(msg) + '\n');
};
// the server as the web uid; it dying turns the share off (the app says so; Collect again makes a new one)
Share.prototype.spawn = function (r) {
    const cmd = this.o.logsServeCmd, ids = this.o.noSetuid ? {} : { uid: r.uid, gid: r.uid };
    let child;
    try { child = cp.spawn(cmd[0], cmd.slice(1), Object.assign(ids, { cwd: '/', env: {}, stdio: ['pipe', 'pipe', 'ignore'] })); } catch (e) {
        this.off('server: ' + e.message, { state: 'error', error: 'the server did not start' });
        return false;
    }
    r.child = child;
    child.stdin.on('error', () => { /* gone: exit follows */ });
    child.stdout.setEncoding('utf8');
    let buf = '';
    child.stdout.on('data', (d) => {
        buf += d;
        if (buf.length > 65536) { try { child.kill('SIGKILL'); } catch (e) { /* gone */ } return; }
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            let m;
            try { m = JSON.parse(line); } catch (e) { continue; }
            if (!m || typeof m !== 'object' || this.run !== r) continue;
            if (typeof m.log === 'string') this.h.log('logs: web: ' + clip(m.log));
            else if (m.served === true && !r.served) {
                r.served = true;
                this.h.log('logs: downloaded');
                this.say();
                r.done = setTimeout(() => { if (this.run === r) this.off('downloaded', { state: 'done' }); }, this.o.logsDoneMs);
            } else if (Array.isArray(m.listening)) {
                const before = JSON.stringify(this.state());
                r.listening = m.listening.filter((a) => typeof a === 'string');
                if (JSON.stringify(this.state()) !== before) { this.say(); this.queued(() => this.rule(r)); }
            }
        }
    });
    const gone = (why) => {
        if (r.child !== child) return;
        r.child = null;
        if (this.run !== r) return;
        this.off('the server stopped (' + why + ')', r.served ? { state: 'done' } : { state: 'error', error: 'the server stopped' });
    };
    child.on('error', (e) => gone(e.message));
    child.on('exit', (code, sig) => gone(sig || 'exit ' + code));
    this.send(r, { token: r.token, port: r.port, file: r.file, name: r.name });
    this.send(r, { addr: r.addr });
    return true;
};

/* ---- the collector (child, root) ---------------------------------------------------------------------------- */
const evidence = require('./evidence.js');   // Car Logs 0.2.0's additions

// car-logs.sh's list: cluster-render (its status, log, guard, settings, version through `current`), mgu-deploy; the
// apps' logs and settings from their own folders; the Store's logs, never its settings
const FILES = ['/run/cluster-render/status.txt', '/var/opt/cluster-render/log/cluster-render.log', '/var/opt/cluster-render/log/cluster-render.log.1',
    '/var/opt/cluster-render/state/guard.txt', '/var/opt/cluster-render/cluster-render.local.conf',
    '/var/opt/cluster-render/current/component.json', '/var/opt/cluster-render/current/cluster-render.conf',
    '/var/opt/mgu-deploy/state.json', '/var/opt/mgu-deploy/last-verify.json'];
const APPS = ['adam_mtrack', 'adam_shiftlights', 'adam_vitals', 'robertn_store'];
const STORE = 'robertn_store';
const OAP = '/var/opt/public/oap', MGR = OAP + '/oap_12201', REG = MGR + '/data/apps';
const MAC_RE = /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi;   // health.js clean()'s
const KEEP_RE = /^(?:boot_id [0-9a-f-]*|uptime_s [0-9.]*)$/gm;

// text -> what may leave the car: MACs masked (first: redactLog would take one for an IPv6 address), then redactLog
// (send_logs'); the boot_id and uptime_s lines kept whole
function redact(text, redactLog) {
    const kept = [];
    const s = String(text).replace(/\u0000/g, '').replace(KEEP_RE, (x) => { kept.push(x); return '\u0000' + (kept.length - 1) + '\u0000'; });
    return redactLog(s.replace(MAC_RE, '[mac]')).replace(/\u0000(\d+)\u0000/g, (x, i) => kept[Number(i)]);
}

// a plain regular file read whole (its newest max bytes): {buf, size, cut, mtime} or {error}. own: an app's folder, which
// the file must sit in directly, with no link on the way, and as its only name (a hard link would pull another in)
function readPlain(file, max, own) {
    if (!NAME_RE.test(file)) return { error: 'not a plain name' };
    let st;
    try { st = fs.lstatSync(file); } catch (e) { return { error: e.code || e.message, missing: e.code === 'ENOENT' }; }
    if (st.isSymbolicLink()) return { error: 'a symlink' };
    if (!st.isFile()) return { error: 'not a regular file' };
    if (own) {
        if (path.dirname(file) !== own.dir || !own.ok) return { error: 'its folder is a link' };
        if (st.nlink !== 1) return { error: 'a hard link' };
    }
    let fd;
    try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); } catch (e) {
        return { error: e.code === 'ELOOP' ? 'a symlink' : e.code || e.message };
    }
    try {
        const f = fs.fstatSync(fd);
        if (!f.isFile() || f.ino !== st.ino || f.dev !== st.dev) return { error: 'changed while read' };
        if (own && !opened(fd, file)) return { error: 'its folder is a link' };
        const len = Math.min(f.size, max), b = Buffer.alloc(len);
        let n = 0;
        while (n < len) { const k = fs.readSync(fd, b, n, len - n, f.size - len + n); if (!k) break; n += k; }
        return { buf: b.slice(0, n), size: f.size, cut: f.size > len, mtime: f.mtime };
    } catch (e) { return { error: e.code || e.message }; } finally { fs.closeSync(fd); }
}
// the kernel's name for what was opened (Linux: /proc) still ends in the app's folder and the file's name: the folder
// did not turn into a link after realDirs looked (a race the app could run). No /proc (the tests' Mac): not looked at
function opened(fd, file) {
    let real;
    try { real = fs.readlinkSync('/proc/self/fd/' + fd); } catch (e) { return e.code === 'ENOENT' && !fs.existsSync('/proc/self'); }
    const tail = '/' + file.split('/').slice(-3).join('/');
    return real.slice(-tail.length) === tail;
}
// a folder no link leads to (each part from top down a real folder): an app's own data folder, MainApp's registry
function realDirs(top, parts) {
    let cur = top;
    for (let i = 0; i < parts.length; i++) {
        cur = path.join(cur, parts[i]);
        let st;
        try { st = fs.lstatSync(cur); } catch (e) { return false; }
        if (!st.isDirectory()) return false;   // (lstat: a symlink is not a directory)
    }
    return true;
}
// MainApp's registry, trusted as ytd.js regOk: every part from oap_12201 down no symlink, MainApp's or root's, not
// world-writable (every app can write /var/opt/public/oap and could plant its own)
function regOk(root, file, trust) {
    const top = root + MGR, parts = path.relative(top, file).split(path.sep);
    let cur = top;
    for (let i = 0; i <= parts.length; i++) {
        if (i > 0) cur = path.join(cur, parts[i - 1]);
        let st;
        try { st = fs.lstatSync(cur); } catch (e) { return false; }
        if (st.isSymbolicLink() || (st.uid !== trust && st.uid !== 0) || (st.mode & 0o002)) return false;
    }
    return true;
}

// [{p: unit path, f: the file here, own, max, whole, json}]: the shutdown records, car-logs.sh's list in its order, then
// the rest of evidence.js's (each path once), and why some were left out
function fileList(root, trust, skipped, c) {
    const out = FILES.map((p) => ({ p, f: root + p }));
    const uids = {};
    APPS.forEach((id) => {
        const reg = root + REG + '/' + id + '.json';
        if (!fs.existsSync(reg)) return;
        if (!regOk(root, reg, trust)) { skipped.push(REG + '/' + id + '.json: not MainApp\'s registry'); return; }
        out.push({ p: REG + '/' + id + '.json', f: reg });
        let text = '';
        try { text = fs.readFileSync(reg, 'utf8'); } catch (e) { return; }
        const m = /"userId"[^0-9]*([0-9]+)/.exec(text);   // car-logs.sh's sed: the first userId's digits
        if (m) uids[id] = m[1];
    });
    const store = uids[STORE];
    APPS.forEach((id) => {
        const uid = uids[id];
        if (!uid) return;
        if (id !== STORE && uid === store) { skipped.push('oap_' + uid + ': ' + id + ' named the Store\'s folder'); return; }
        const d = OAP + '/oap_' + uid + '/data', own = { dir: root + d, ok: realDirs(root + OAP, ['oap_' + uid, 'data']) };
        const names = list(root + d);
        names.filter((n) => /\.log$/.test(n)).concat(names.filter((n) => /\.log\.1$/.test(n)))
            .forEach((n) => out.push({ p: d + '/' + n, f: root + d + '/' + n, own }));
        if (id !== STORE) out.push({ p: d + '/settings.json', f: root + d + '/settings.json', own });   // never the Store's settings
    });
    const ev = evidence.files(root, trust, skipped, { readPlain, realDirs, regOk, list, REG, OAP, STORE, APPS, NAME_RE,
        otherMax: (c || {}).otherMax, settingsMax: (c || {}).settingsMax }), seen = {};
    return ev.first.concat(out, ev.after).filter((x) => !seen[x.p] && (seen[x.p] = true));
}

// one command, no shell: its lines (stdout and stderr) through grep / grepNot, then head or tail, at most OUT_MAX
// bytes; killed past ms (and at the collection's end). -> text (never rejects)
function run(env, cmd, args, opt, ms, kids) {
    return new Promise((resolve) => {
        const kept = [], o = opt || {};
        let size = 0, why = null, child, done = false;
        if (kids.over) { resolve('(not run: the collection\'s time was up)\n'); return; }   // (a section's later command)
        try { child = cp.spawn(cmd, args, { cwd: '/', env, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { resolve(cmd + ': ' + e.message + '\n'); return; }
        // killed: its pipes closed here too, so nothing it left behind holds the section open
        const stop = (w) => { if (!why) why = w; try { child.kill('SIGKILL'); } catch (e) { /* gone */ } child.stdout.destroy(); child.stderr.destroy(); };
        const kid = { stop };
        kids.push(kid);
        const t = setTimeout(() => stop('killed after ' + Math.round(ms / 1000) + ' s'), ms);
        const line = (l) => {
            if (done || (o.grep && !o.grep.test(l)) || (o.grepNot && o.grepNot.test(l))) return;
            if (o.head && kept.length >= o.head) { stop(null); return; }
            size += l.length + 1;
            if (size > OUT_MAX) { stop('output past ' + (OUT_MAX >> 20) + ' MiB'); return; }
            kept.push(l);
            if (o.tail && kept.length > o.tail) size -= kept.shift().length + 1;
        };
        readline.createInterface({ input: child.stdout }).on('line', line);
        readline.createInterface({ input: child.stderr }).on('line', line);
        child.on('error', (e) => { why = e.code === 'ENOENT' ? cmd + ': not found' : cmd + ': ' + e.message; });
        child.on('close', () => {
            clearTimeout(t);
            done = true;
            kids.splice(kids.indexOf(kid), 1);
            resolve(kept.map((l) => l + '\n').join('') + (why ? '(' + why + ')\n' : ''));
        });
    });
}

// a file's lines matching re, its last n (a plain file only); '' when it is not there
function grepFile(f, re, n, own) {
    const r = readPlain(f, FILE_MAX, own);
    if (r.error) return r.missing ? '' : '(' + r.error + ')\n';
    return r.buf.toString('utf8').split('\n').filter((l) => re.test(l)).slice(-n).map((l) => l + '\n').join('');
}
const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };
const readlink = (f) => { try { return fs.readlinkSync(f); } catch (e) { return ''; } };

// every file open on /var/opt (car-logs.sh's sleep section, from /proc): WRITE or DELETED keeps /var/opt from its
// read-only remount at shutdown
function openOnVarOpt(root) {
    const out = [];
    let n = 0;
    list(root + '/proc').filter((x) => /^\d+$/.test(x)).sort((a, b) => a - b).forEach((pid) => {
        const p = root + '/proc/' + pid;
        const fds = list(p + '/fd').filter((x) => /^\d+$/.test(x)).sort((a, b) => a - b).map((fd) => [fd, readlink(p + '/fd/' + fd)])
            .filter((x) => x[1].indexOf('/var/opt/') === 0);
        const exe = readlink(p + '/exe'), gone = /^\/var\/opt\/.*\(deleted\)$/.test(exe);
        if (!fds.length && !gone) return;
        const cmd = readText(p + '/cmdline').replace(/\u0000/g, ' ').slice(0, 100);
        if (gone) { out.push('pid ' + pid + ' exe DELETED ' + exe + ' [' + cmd + ']'); n++; }
        fds.forEach((x) => {
            // fdinfo flags are octal; the last digit is the access mode: 1 write only, 2 read and write
            const fl = (/^flags:\s*([0-7]+)/m.exec(readText(p + '/fdinfo/' + x[0])) || [])[1] || '';
            const how = (/[12]$/.test(fl) ? 'WRITE' : 'read') + (/\(deleted\)$/.test(x[1]) ? ' DELETED' : '');
            out.push('pid ' + pid + ' fd ' + x[0] + ' ' + how + ' ' + x[1] + ' [' + cmd + ']');
            n++;
        });
    });
    return out.concat(n + ' open on /var/opt').join('\n') + '\n';
}

// car-logs.sh's commands and sleep sections, in its order: [title, () => text or a promise of it]
function sections(c, root, env, ms, kids) {
    const sh = (cmd, args, opt) => () => run(env, cmd, args, opt, ms, kids);
    const L = root + '/var/opt/cluster-render/log';
    const unit = !c.local;   // (car-logs.sh --local: not the unit, its own commands left out)
    const s = [['collected', () => new Date().toString() + '\n' + new Date().toISOString() + '\n']];
    if (unit) {
        s.push(['uptime', sh('uptime', [])],
            ['head-unit variant (kernel command line)', () => (readText(root + '/proc/cmdline').split(/\s+/).filter((x) => /^hwvariant=/.test(x)).join('\n') ||
                'no hwvariant= on the command line') + '\n'],
            ['systemctl status cluster-render', sh('systemctl', ['status', 'cluster-render.service', 'cluster-render.socket', '--no-pager', '-l'], { head: 80 })],
            ['systemctl show cluster-render', sh('systemctl', ['show', 'cluster-render.service', '-p', 'ActiveState', '-p', 'SubState', '-p', 'Result', '-p', 'NRestarts', '-p', 'ExecMainStartTimestamp'])],
            ['journal: cluster-render (the unit keeps only minutes)', sh('journalctl', ['-u', 'cluster-render', '--no-pager', '-o', 'short-iso'], { tail: 3000 })],
            ['journal: apps and the renderer (last 6000 lines, filtered)', sh('journalctl', ['--no-pager', '-o', 'short-iso', '-n', '6000'],
                { grep: /cluster-render|adam_|dcsm|ramses|mainapp|oap|kombi/i, tail: 2500 })],
            ['processes', () => run(env, 'ps', ['-ef'], { grep: /cluster-render|node|MainApp|oap/ }, ms, kids)
                .then((t) => (/[a-z]/i.test(t.replace(/\(.*\)\n$/, '')) ? t : run(env, 'ps', [], { grep: /cluster-render|node/ }, ms, kids)))],
            ['disk', sh('df', ['-h', root + '/var/opt'])]);
    }
    s.push(['cluster-render folders', sh('ls', ['-la', root + '/var/opt/cluster-render', root + '/var/opt/cluster-render/versions', L, root + '/run/cluster-render'])],
        ['app registry', () => run(env, 'ls', ['-la', root + REG], { grep: /adam_|robertn_/ }, ms, kids).then((t) => t || 'no adam_ or robertn_ app registered\n')],
        ['mapping guard and display link', () => {
            const g = readPlain(root + '/var/opt/cluster-render/state/guard.txt', FILE_MAX);
            const lines = [L + '/cluster-render.log.1', L + '/cluster-render.log'].map((f) => grepFile(f, /guard:|dcsm: Dcsm2/, 1e9).replace(/^\(.*\)\n$/, '')).join('').split('\n').filter(Boolean).slice(-80);
            return (g.error ? 'guard.txt: ' + g.error + '\n' : g.buf.toString('utf8')) + lines.map((l) => l + '\n').join('');
        }],
        ['head-unit sleep: this boot (boot_id is new at every cold boot and the same across a sleep; uptime counts the time asleep)', () => {
            const p = ['/sys/power/state', '/sys/power/mem_sleep'].concat(list(root + '/sys/power/suspend_stats').map((n) => '/sys/power/suspend_stats/' + n), ['/sys/kernel/debug/suspend_stats']);
            return 'boot_id ' + readText(root + '/proc/sys/kernel/random/boot_id').replace(/\n+$/, '') + '\nuptime_s ' + readText(root + '/proc/uptime').split(' ')[0].replace(/\n+$/, '') + '\n' +
                p.filter((f) => { try { return fs.statSync(root + f).isFile(); } catch (e) { return false; } }).map((f) => f + ': ' + readText(root + f).replace(/\n/g, ' ') + '\n').join('');
        }],
        ['head-unit sleep: files open on /var/opt (WRITE or DELETED fails the read-only remount of /var/opt at shutdown)', () => openOnVarOpt(root)],
        ['head-unit sleep: app starts and shutdowns (UTC; the kit\'s lifecycle lines and the Store\'s shutdown reason)', () => {
            const re = /starting [a-z0-9_]+ [0-9]|initialized \(start reason|shutdown requested by MainApp|exit code [0-9]+ rss=|shutting down \(/;
            const dirs = list(root + OAP).filter((d) => /^oap_[0-9]/.test(d));
            const all = (re2) => [].concat.apply([], dirs.map((d) => list(root + OAP + '/' + d + '/data').filter((n) => re2.test(n)).map((n) => [d, n])));
            return all(/\.log\.1$/).concat(all(/\.log$/)).map((x) => {
                const d = OAP + '/' + x[0] + '/data', own = { dir: root + d, ok: realDirs(root + OAP, [x[0], 'data']) };
                return '-- ' + d + '/' + x[1] + '\n' + grepFile(root + d + '/' + x[1], re, 40, own);
            }).join('');
        }],
        ['head-unit sleep: cluster-render starts and stops (start: with no stopped line before it = ended by a signal or by power)',
            () => [L + '/cluster-render.log.1', L + '/cluster-render.log'].map((f) => grepFile(f, / I (start: |stopped$)/, 40)).join('')]);
    s.push.apply(s, evidence.sections(c, root, env, ms, kids, { run, readPlain, realDirs, list, REG, OAP, NAME_RE }));
    if (unit) {
        const UNIT_RE = /var-opt|ro-force|nsm|nodestate|lifecycle|suspend|sleep|shutdown|poweroff/i;
        const SYSTEMD_RE = /^systemd-|^(sleep|suspend|hibernate|hybrid-sleep|suspend-then-hibernate|shutdown|poweroff)\.target$/;
        s.push(['head-unit sleep: /var/opt', () => readText(root + '/proc/mounts').split('\n').filter((l) => l.indexOf(' /var/opt ') >= 0).map((l) => l + '\n').join('')],
            ['head-unit sleep: renderer processes', () => run(env, 'pidof', ['cluster-render', 'cluster-render-idrive7', 'mgu-renderd', 'mgu-render'], null, ms, kids).then((t) => t || 'none running\n')],
            ['head-unit sleep: kernel power lines since this boot', sh('dmesg', [], { grep: /PM: |suspend|resum|freez|thaw|restarting tasks|s2idle/i, tail: 200 })],
            ['head-unit sleep: journal boots', sh('journalctl', ['--list-boots', '--no-pager'], { tail: 20 })],
            ['head-unit sleep: lifecycle lines in this boot\'s journal', sh('journalctl', ['-b', '--no-pager', '-o', 'short-iso'],
                { grep: /nsm|nodestate|lifecycle|shutdown|suspend|resum|recmgr|crashhandler|var-opt|force-final|sleep/i, tail: 400 })],
            ['head-unit sleep: failed units', sh('systemctl', ['--failed', '--no-pager'], { head: 40 })],
            ['head-unit sleep: lifecycle unit files (systemctl cat)', () => run(env, 'systemctl', ['list-unit-files', '--no-pager', '--no-legend'], null, ms, kids).then((t) => {
                const units = t.split('\n').map((l) => l.split(/\s+/)[0]).filter((u) => /^[\w@.:-]+$/.test(u) && UNIT_RE.test(u) && !SYSTEMD_RE.test(u));
                return units.reduce((p, u) => p.then((acc) => run(env, 'systemctl', ['cat', u], { head: u === 'var-opt-ro.service' ? 400 : 40 }, ms, kids).then((x) => acc + x)), Promise.resolve(''));
            })]);
    }
    return s;
}

// the sections, AT_ONCE at a time, each in its place; past the deadline the rest are not run and the running killed
function commands(c, root) {
    const env = { PATH: c.path || defaults().logsPath }, kids = [], ms = c.probeMs || PROBE_MS;
    const list2 = sections(c, root, env, ms, kids), out = list2.map(() => null);
    let next = 0, over = false;
    return new Promise((resolve) => {
        const end = setTimeout(() => {
            over = kids.over = true;
            kids.slice().forEach((k) => k.stop('killed: the collection\'s time was up'));
        }, c.budgetMs || BUDGET_MS);
        let running = 0;
        const pump = () => {
            while (running < AT_ONCE && next < list2.length) {
                const i = next++;
                if (over) { out[i] = '(not run: the collection\'s time was up)\n'; continue; }
                running++;
                Promise.resolve().then(list2[i][1]).then((t) => String(t), (e) => '(failed: ' + (e && e.message || e) + ')\n')
                    .then((t) => { out[i] = t; running--; pump(); });
            }
            if (!running && next >= list2.length) {
                clearTimeout(end);
                resolve(list2.map((x, i) => '\n===== ' + x[0] + '\n' + out[i]).join(''));
            }
        };
        pump();
    });
}

// ustar: name up to 100 bytes, or a prefix of up to 155 before the last fitting slash; null when it cannot be said
function tarHeader(name, size, mtime) {
    let pre = '', base = name;
    if (name.length > 100) {
        const i = name.lastIndexOf('/', 155);
        if (i < 0 || name.length - i - 1 > 100) return null;
        pre = name.slice(0, i);
        base = name.slice(i + 1);
    }
    const h = Buffer.alloc(512);
    const put = (s, at, len) => h.write(s, at, len, 'ascii');
    const oct = (n, len) => ('0'.repeat(len) + n.toString(8)).slice(-(len - 1)) + '\u0000';
    put(base, 0, 100);
    put('0000644\u0000', 100, 8);
    put('0000000\u0000', 108, 8);
    put('0000000\u0000', 116, 8);
    put(oct(size, 12), 124, 12);
    put(oct(Math.floor(mtime / 1000), 12), 136, 12);
    put('        ', 148, 8);
    put('0', 156, 1);
    put('ustar\u0000', 257, 6);
    put('00', 263, 2);
    put('root', 265, 32);
    put('root', 297, 32);
    put(pre, 345, 155);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += h[i];
    put(('000000' + sum.toString(8)).slice(-6) + '\u0000 ', 148, 8);
    return h;
}
// [{name, buf, mtime}] -> a .tar.gz at file (made new: never over another file or a link); its size
function writeTarGz(file, entries) {
    return new Promise((resolve, reject) => {
        let failed = false;
        const out = fs.createWriteStream(file, { flags: 'wx', mode: 0o600 });
        const gz = zlib.createGzip();
        const fail = (e) => { if (failed) return; failed = true; reject(e); };
        out.on('error', fail);
        gz.on('error', fail);
        out.on('close', () => { if (!failed) resolve(fs.statSync(file).size); });
        gz.pipe(out);
        entries.forEach((e) => {
            gz.write(e.head);
            gz.write(e.buf);
            if (e.buf.length % 512) gz.write(Buffer.alloc(512 - e.buf.length % 512));
        });
        gz.end(Buffer.alloc(1024));
    });
}

// the collection: the files, the commands, the archive (.part, then renamed into place) -> {ok, size, files, skipped}
async function collect(c) {
    const root = c.root || '', trust = typeof c.trustUid === 'number' ? c.trustUid : 12201;
    const fileMax = c.fileMax > 0 ? c.fileMax : FILE_MAX, totalMax = c.totalMax > 0 ? c.totalMax : TOTAL_MAX;   // (tests: smaller)
    const redactLog = require('./ytd.js').redactLog;
    const red = (t) => evidence.scrub(redact(evidence.cutRuns(t), (s) => redactLog(s, c.known || {}, c.salt || '', c.cacheDir || null)));
    const base = path.basename(c.out).replace(/\.tar\.gz$/, '');
    const entries = [], files = [], skipped = [];
    let total = 0;
    // capped: a collected file (they share totalMax); files.txt and commands.txt always go in
    const add = (rel, text, mtime, capped, json) => {
        const buf = Buffer.from(red(json ? evidence.scrubJson(text) : text), 'utf8'), head = tarHeader(base + '/' + rel, buf.length, mtime || Date.now());
        if (!head) return 'its name is too long';
        if (capped && total + buf.length > totalMax) return 'the archive is full (' + totalMax + ' bytes of files)';
        if (capped) total += buf.length;
        entries.push({ head, buf });
        return null;
    };
    fileList(root, trust, skipped, c).forEach((x) => {
        const max = x.max || fileMax, r = readPlain(x.f, max, x.own);
        if (r.missing) return;   // (as car-logs.sh: only the files that are there)
        if (r.error) { skipped.push(x.p + ': ' + r.error); return; }
        if (x.whole && r.cut) { skipped.push(x.p + ': larger than ' + max + ' bytes'); return; }
        const why = add('files' + x.p, r.buf.toString('utf8'), r.mtime.getTime(), true, x.json);
        if (why) { skipped.push(x.p + ': ' + why); return; }
        files.push(x.p + (r.cut ? ' (its newest ' + max + ' of ' + r.size + ' bytes)' : ''));
    });
    let cmds = await commands(c, root);
    if (cmds.length > CMDS_MAX) cmds = cmds.slice(0, CMDS_MAX) + '\n(cut at ' + (CMDS_MAX >> 20) + ' MiB)\n';
    const head = '===== collection\nadam-carlogs-d 0.2.0 collect (Car Logs), read-only; ' + files.length + ' files' +
        (skipped.length ? ', left out:\n' + skipped.map((s) => '  ' + s + '\n').join('') : '\n');
    add('files.txt', files.map((f) => f + '\n').join(''));
    add('commands.txt', head + cmds);
    del(c.out + '.part');
    const size = await writeTarGz(c.out + '.part', entries);
    fs.renameSync(c.out + '.part', c.out);
    return { ok: true, size, files: files.length, skipped: skipped.length };
}

function collectMain() {
    let input = '';
    const done = (r) => process.stdout.write(JSON.stringify(r) + '\n', () => process.exit(0));
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => { input += d; });
    process.stdin.on('end', () => {
        let c;
        try { c = JSON.parse(input); } catch (e) { done({ error: 'bad request' }); return; }
        if (!c || typeof c.out !== 'string' || !FILE_RE.test(path.basename(c.out))) { done({ error: 'bad request' }); return; }
        collect(c).then(done, (e) => { del(c.out + '.part'); done({ error: clip(e && e.message || e) }); });
    });
}

/* ---- the server (child, the web uid) ------------------------------------------------------------------------ */

const SCRIPT = [
    '(function () {',
    '  var token = location.hash.slice(1), s = document.getElementById("s"), b = document.getElementById("get");',
    '  if (!/^[0-9a-f]{32}$/.test(token)) { s.textContent = "Scan the code on the car\'s screen: this link has no access code."; b.disabled = true; return; }',
    '  b.onclick = function () {',
    '    b.disabled = true; s.textContent = "Downloading...";',
    '    fetch("' + FILE_PATH + '", { headers: { Authorization: "Bearer " + token } }).then(function (r) {',
    '      if (!r.ok) return r.json().then(function (j) { throw new Error(j.error || ("HTTP " + r.status)); }, function () { throw new Error("HTTP " + r.status); });',
    '      var name = (/filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "") || [])[1] || "car-logs.tar.gz";',
    '      return r.blob().then(function (blob) {',
    '        var a = document.createElement("a");',
    '        a.href = URL.createObjectURL(blob); a.download = name; a.className = "b";',
    '        a.textContent = "Save " + name + " (" + Math.ceil(blob.size / 1024) + " KB)";',
    '        b.style.display = "none";',
    '        s.textContent = "Downloaded: the car deleted its copy. Save the file, then send it to Claude.";',
    '        s.parentNode.insertBefore(a, s.nextSibling);',
    '        a.click();',
    '      });',
    '    }).catch(function (e) { s.textContent = e.message; b.disabled = false; });',
    '  };',
    '})();'].join('\n');
const PAGE = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Car logs</title><style>body{font:18px/1.45 -apple-system,system-ui,sans-serif;margin:24px;background:#0f0f0f;color:#f1f1f1}' +
    'button,a.b{display:inline-block;font:inherit;font-weight:600;padding:14px 24px;margin-top:8px;border-radius:26px;border:0;background:#cc0000;color:#fff;text-decoration:none}' +
    'button:disabled{opacity:.5}#s{margin:18px 0;color:#aaaaaa}</style></head><body>\n<h1>Car logs for Claude</h1>\n' +
    '<p>One file of the car\'s logs, collected read-only. It downloads once; then the car deletes it.</p>\n' +
    '<button id="get">Download the logs</button>\n<p id="s"></p>\n<script>' + SCRIPT + '</script>\n</body></html>\n';
const CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-" + crypto.createHash('sha256').update(SCRIPT).digest('base64') +
    "'; connect-src 'self'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function serveMain() {
    const emit = (o) => process.stdout.write(JSON.stringify(o) + '\n');
    const say = (l) => emit({ log: l });
    const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();
    let cfg = null, tokenHash = null, served = false, busy = false;
    const fails = new Map();   // address -> wrong tokens (this share: a new one has a new token)
    const key = (ip) => (fails.has(ip) || fails.size < 256 ? ip : '*');
    const lockedOut = (ip) => (fails.get(key(ip)) || 0) >= FAIL_MAX;
    const failed = (ip) => { const k = key(ip); fails.set(k, (fails.get(k) || 0) + 1); };
    const authorised = (req) => {
        const m = TOKEN_RE.exec(req.headers.authorization || '');
        return !!m && crypto.timingSafeEqual(hash(m[1]), tokenHash);
    };
    const HEAD = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' };
    const reply = (res, code, type, body, extra) => {
        res.writeHead(code, Object.assign({ 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) }, HEAD, extra || {}));
        res.end(body);
    };
    const json = (res, code, obj) => reply(res, code, 'application/json; charset=utf-8', JSON.stringify(obj));
    const handle = (req, res) => {
        const p = String(req.url || '').split('?')[0];
        if (p === '/' && (req.method === 'GET' || req.method === 'HEAD')) { reply(res, 200, 'text/html; charset=utf-8', PAGE, { 'Content-Security-Policy': CSP }); return; }
        if (p !== FILE_PATH) { json(res, 404, { error: 'Not found' }); return; }
        // the token first: the right one always passes (a flood of wrong ones never locks the phone out)
        if (!authorised(req)) {
            const ip = String(req.socket.remoteAddress);
            if (lockedOut(ip)) { json(res, 429, { error: 'Too many wrong codes: collect the logs again in the car' }); return; }
            if (req.headers.authorization) failed(ip);
            json(res, 401, { error: 'Scan the code on the car\'s screen' });
            return;
        }
        if (req.method !== 'GET') { json(res, 405, { error: 'Not allowed' }); return; }
        if (served) { json(res, 404, { error: 'Already downloaded: the file is gone from the car' }); return; }
        if (busy) { json(res, 429, { error: 'A download is under way' }); return; }
        let fd, size;
        try { fd = fs.openSync(cfg.file, 'r'); size = fs.fstatSync(fd).size; } catch (e) {
            if (fd !== undefined) fs.closeSync(fd);
            json(res, 404, { error: 'The file is gone from the car' });
            return;
        }
        busy = true;
        res.writeHead(200, Object.assign({ 'Content-Type': 'application/gzip', 'Content-Length': size, Connection: 'close',
            'Content-Disposition': 'attachment; filename="' + cfg.name + '"' }, HEAD));
        const rs = fs.createReadStream(cfg.file, { fd: fd });   // (closes fd at its end)
        rs.on('error', () => res.destroy());
        res.on('finish', () => { busy = false; if (!served) { served = true; say('downloaded, ' + size + ' bytes'); emit({ served: true }); } });
        res.on('close', () => { busy = false; rs.destroy(); });   // (the phone went before the end: not a download)
        rs.pipe(res);
    };

    /* -- listening: 127.0.0.1 always, the hotspot address while there is one (remote.js's) -- */
    const servers = new Map();   // host -> {server, up}
    let want = ['127.0.0.1'];
    const report = () => emit({ listening: want.filter((x) => servers.has(x) && servers.get(x).up) });
    const sync = () => {
        servers.forEach((s, host) => { if (want.indexOf(host) < 0) { servers.delete(host); s.server.close(); } });
        want.forEach((host) => {
            if (servers.has(host)) return;
            const server = http.createServer(handle), entry = { server, up: false };
            servers.set(host, entry);
            server.maxConnections = 32;
            server.keepAliveTimeout = 5000;
            server.setTimeout(30000);
            server.on('clientError', (e, s) => s.destroy());
            server.on('error', (e) => {
                if (servers.get(host) === entry) servers.delete(host);
                say('cannot listen on ' + host + ':' + cfg.port + ': ' + (e.code || e.message));
                report();
                setTimeout(() => { if (want.indexOf(host) >= 0 && !servers.has(host)) sync(); }, 5000);
            });
            server.listen({ host, port: cfg.port }, () => { entry.up = true; say('listening on ' + host + ':' + cfg.port); report(); });
        });
        report();
    };

    let input = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => {
        input += d;
        let i;
        while ((i = input.indexOf('\n')) >= 0) {
            const line = input.slice(0, i);
            input = input.slice(i + 1);
            let m;
            try { m = JSON.parse(line); } catch (e) { continue; }
            if (!m || typeof m !== 'object') continue;
            if (!cfg) {
                if (typeof m.token !== 'string' || typeof m.file !== 'string' || !/^[\w.-]{1,80}$/.test(String(m.name))) continue;
                cfg = m;
                tokenHash = hash(cfg.token);
                sync();
            } else if (m.addr !== undefined) {
                want = ['127.0.0.1'].concat(typeof m.addr === 'string' && net.isIPv4(m.addr) ? [m.addr] : []);
                sync();
            }
        }
    });
    process.stdin.on('end', () => process.exit(0));
}

module.exports = { Share, collect, redact, readPlain, tarHeader, TAG, FILE_PATH, FILE_MAX, TOTAL_MAX, PAGE, CSP, fileList };

if (require.main === module && process.argv[2] === 'collect') collectMain();
else if (require.main === module && process.argv[2] === 'serve') serveMain();
