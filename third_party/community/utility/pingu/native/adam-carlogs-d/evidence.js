'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * evidence.js - Car Logs 0.2.0, by Adam, 2026-12: what the collector (carlogs.js) gathers beyond car-logs.sh's list, to
 * tell how each stop of the head unit ended (a clean shutdown mark, a power-on reset, a failed suspend) and what the
 * Store changed. Read-only like the rest: no command here but `dmesg` and one `systemctl show`, every file through
 * carlogs.js readPlain (a plain regular file, no link at its end, from its own folder with no link on the way, one
 * name only, opened, read and closed at once) or readSys below (/proc and /sys: a regular file, opened non-blocking).
 * Node 8.
 *   files(root, trust, skipped, h)   -> {first: [entries], after: [entries]} ({p, f, own, max, whole, json})
 *   sections(c, root, env, ms, kids, h) -> [[title, () => text]]
 *   cutRuns(text)                    before carlogs.js redact: very long word runs shortened (redactLog is quadratic on them)
 *   scrub(text), scrubJson(text)     the redaction on top of carlogs.js redact (Wi-Fi passwords, tokens, cookies,
 *                                     coordinates and addresses)
 * h: carlogs.js's own readPlain, realDirs, regOk, list, run and consts, passed in (never copied).
 */
const fs = require('fs');
const path = require('path');

const OTHER_MAX = 512 << 10;   // the newest 512 KiB of every other app's, tool's or journal file
const SET_MAX = 64 << 10;      // a settings or status file: whole, or named and left out
const SYS_MAX = 64 << 10;      // one /proc or /sys file
const TOOL_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const REGNAME_RE = /^[A-Za-z0-9_.-]{1,80}\.json$/;
const SETTINGS_RE = /^[\w.-]*(settings|config|prefs?|preferences)[\w.-]*\.(json|conf|ini|cfg)$/i;
const DEV_RE = /^[\w.-]{1,32}$/;
const LOGS_ONLY = ['mgu-updater', 'mgu-uplink'];   // their conf and status hold sources and tokens: never
const MGR_UID = '12201';
const VO = '/var/opt';
const RECORDS = ['/var/opt/mgu-deploy/last-shutdown', '/var/opt/mgu-deploy/safe-mode-count', '/var/opt/mgu-deploy/safe-mode-crashes',
    '/var/opt/mgu-deploy/restart-requested', '/var/opt/mgu-deploy/safe-mode',
    '/var/opt/mgu-render/hmi-shutdown', '/var/opt/mgu-render/hmi-boot', '/var/opt/mgu-render/status.json',
    '/var/opt/waze-on-cluster/shutdown', '/var/opt/waze-on-cluster/shutdown-aapd', '/var/opt/waze-on-cluster/boot-recovery.json',
    '/var/opt/public/sin/recmgr/restartInfo.xml', '/var/opt/public/sin/crashhandler/restartInfo.xml', '/run/mgu-render/trace.log'];
const JOURNAL = '/var/opt/waze-on-cluster/journal', RING = '/run/waze-on-cluster-journal';

/* ---- the redaction ------------------------------------------------------------------------------------------- */

const SECRET_K = 'psk|wpa_?passphrase|passphrase|password|passwd|pwd|secret|client_secret|api_?key|private_?key|token|\\w+_token|cookie|session_?id|ssid';
const LOC_K = 'lat|lon|lng|latitude|longitude|coords?|coordinates|position|gps|location';
const ADDR_K = 'address|addr|street|street_?name|city|town|zip|zip_?code|post_?code|postal_?code|destination|dest_?name|place_?name|' +
    'poi(?:_?name)?|road(?:_?name)?|house_?number|formatted_?address|home|work';
const SUFFIX = 'St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Ct|Court|Way|Pl|Place|Pkwy|Parkway|Hwy|Highway|Ter|Terrace|Cir|Circle';
// key=value, key: value, "key": "value" (the key whole: never the tail of another word); the value is the whole quoted
// string, else by key group: one token (up to a space, comma, semicolon, ampersand or bracket, or a mask redactLog
// already put there), a coordinate key's number list (40.7, -74.0 / [40.7 -74.0]), or an ssid's or address key's free
// text to the end of the line (an unquoted value with spaces would otherwise keep all but its first word)
const TOKEN = '\\[\\w+\\]|[^\\s,;&}\\]]+';
const NUM = '-?\\d[\\d.]*';
const NUMS = '[\\[(]?[ \\t]*' + NUM + '(?:(?:[ \\t]*[,;/][ \\t]*|[ \\t]+)' + NUM + ')*(?:[ \\t]*[\\])])?|' + TOKEN;
const LINE = '[^\\n]+';
const kv = (keys, val) => new RegExp('(["\']?\\b(?:' + keys + ')["\']?[ \\t]*[:=][ \\t]*)("[^"\\n]*"|\'[^\'\\n]*\'|' + (val || TOKEN) + ')', 'gi');
const KV = [[kv(SECRET_K), '[secret]'], [kv('ssid', LINE), '[secret]'], [kv(LOC_K, NUMS), '[location]'], [kv(ADDR_K, LINE), '[address]']];
const keyIs = (keys) => new RegExp('^(?:' + keys + ')$', 'i');
const KEYS = [[keyIs(SECRET_K), '[secret]'], [keyIs(LOC_K), '[location]'], [keyIs(ADDR_K), '[address]']];
const STREET = '(?:[A-Z][\\w\'.-]*[ \\t]+){1,4}(?:' + SUFFIX + ')\\b\\.?';
const RES = [
    [/\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[secret]'],
    [/(\bcode\W{1,3})[A-Z0-9]{4}-[A-Z0-9]{4}\b/g, '$1[secret]'],
    [/-?\b\d{1,3}\.\d{4,}[ \t]*[,;/ ][ \t]*-?\d{1,3}\.\d{4,}\b/g, '[coords]'],
    [new RegExp('\\b(onto|toward|towards|via)[ \\t]+(?:(?:[A-Z][\\w\'.-]*[ \\t]+){0,4}(?:' + SUFFIX + ')\\b\\.?|(?:I|US)-\\d+\\b|Route \\d+\\b)', 'g'), '$1 [address]'],
    [new RegExp('\\b\\d{1,6}[ \\t]+' + STREET, 'g'), '[address]'],
    [/\b[A-Z]{2}[ \t]+\d{5}(?:-\d{4})?\b/g, '[address]']
];

// a run of 256 or more word characters (a base64 blob, a data URL, a key) -> '[<n> characters]', BEFORE carlogs.js
// redact: ytd.js redactLog's e-mail pattern backtracks over such a run in quadratic time (60 KB of one run: 6 s, a
// 200 KB blob over a minute), which would push the collection past the daemon's 120 s; real log lines hold none
function cutRuns(text) {
    return String(text).replace(/[\w.+-]{256,}/g, (m) => '[' + m.length + ' characters]');
}
// text -> the same with secrets, coordinates and addresses masked (runs after carlogs.js redact; every pattern linear)
function scrub(text) {
    let s = String(text);
    KV.forEach((x) => { s = s.replace(x[0], (m, k, v) => k + (/^["']/.test(v) ? v[0] + x[1] + v[0] : x[1])); });
    RES.forEach((x) => { s = s.replace(x[0], x[1]); });
    return s;
}
// a JSON settings file: the values under a secret, location or address key masked at any depth, then scrub; text
// that is not JSON gets scrub alone
function scrubJson(text) {
    let v;
    try { v = JSON.parse(text); } catch (e) { return scrub(text); }
    const walk = (o) => {
        if (Array.isArray(o)) return o.map(walk);
        if (!o || typeof o !== 'object') return o;
        const out = {};
        Object.keys(o).forEach((k) => {
            const hit = KEYS.filter((x) => x[0].test(k))[0];
            out[k] = hit ? hit[1] : walk(o[k]);
        });
        return out;
    };
    return scrub(JSON.stringify(walk(v)));
}

/* ---- /proc and /sys ------------------------------------------------------------------------------------------ */

// a /proc or /sys file: a regular file only (never a FIFO or a device), opened non-blocking, at most SYS_MAX bytes ->
// its text, '(missing)', or '(<errno>)'; never throws
function readSys(f) {
    let st;
    try { st = fs.statSync(f); } catch (e) { return e.code === 'ENOENT' ? '(missing)' : '(' + (e.code || e.message) + ')'; }
    if (!st.isFile()) return '(not a regular file)';
    let fd;
    try { fd = fs.openSync(f, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK); } catch (e) { return '(' + (e.code || e.message) + ')'; }
    try {
        const b = Buffer.alloc(SYS_MAX);
        let n = 0, k;
        while (n < SYS_MAX && (k = fs.readSync(fd, b, n, SYS_MAX - n, null)) > 0) n += k;
        return b.slice(0, n).toString('utf8');
    } catch (e) { return '(' + (e.code || e.message) + ')'; } finally { fs.closeSync(fd); }
}
const sysOk = (t) => !/^\((missing|not a regular file|E[A-Z]+)\)$/.test(t);
const iso = (d) => { try { return d.toISOString(); } catch (e) { return '?'; } };
function lst(f) { try { return fs.lstatSync(f); } catch (e) { return { error: e.code || e.message }; } }
const times = (st) => (st.error ? '(' + st.error + ')' : 'mtime ' + iso(st.mtime) + ' ctime ' + iso(st.ctime));
const kind = (st) => (st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other');

/* ---- the files ----------------------------------------------------------------------------------------------- */

// mgu-deploy's state.json (root's), parsed; {} when it is not there or not JSON
function deployState(root, h) {
    const r = h.readPlain(root + VO + '/mgu-deploy/state.json', 1 << 20);
    if (r.error) return {};
    try { const s = JSON.parse(r.buf.toString('utf8')); return s && typeof s === 'object' ? s : {}; } catch (e) { return {}; }
}
// the tools: state.json's and every /var/opt/<id> with a real versions/ folder, ids of a plain shape only
function toolIds(root, h, st) {
    const ids = Object.keys(st.tools && typeof st.tools === 'object' ? st.tools : {})
        .concat(h.list(root + VO).filter((d) => h.realDirs(root + VO, [d, 'versions'])));
    return Array.from(new Set(ids.filter((id) => TOOL_RE.test(id)))).sort();
}
// MainApp's registry, every entry it holds that can be trusted -> {id: uid} (the first userId's digits, car-logs.sh's)
function registry(root, trust, skipped, h, out) {
    const uids = {};
    h.list(root + h.REG).filter((n) => REGNAME_RE.test(n)).forEach((n) => {
        const id = n.slice(0, -5), reg = root + h.REG + '/' + n;
        if (!h.regOk(root, reg, trust)) { if (h.APPS.indexOf(id) < 0) skipped.push(h.REG + '/' + n + ': not MainApp\'s registry'); return; }
        if (h.APPS.indexOf(id) < 0) out.push({ p: h.REG + '/' + n, f: reg, max: SET_MAX });
        const r = h.readPlain(reg, SET_MAX);
        const m = r.buf && /"userId"[^0-9]*([0-9]+)/.exec(r.buf.toString('utf8'));
        if (m && m[1] !== MGR_UID) uids[id] = m[1];
    });
    return uids;
}

// what 0.2.0 adds to car-logs.sh's list: first the shutdown records (before everything, so a full archive still has
// them), after car-logs.sh's list every other app, the journals, the tools, pstore and the updater's log
function files(root, trust, skipped, h) {
    const omax = h.otherMax > 0 ? h.otherMax : OTHER_MAX, smax = h.settingsMax > 0 ? h.settingsMax : SET_MAX;
    const own = (dir, top, parts) => ({ dir: root + dir, ok: h.realDirs(root + top, parts) });
    const dirOf = (p) => path.dirname(p), partsOf = (p, top) => path.relative(top, dirOf(p)).split('/');
    const first = RECORDS.map((p) => {
        const top = p.indexOf('/run/') === 0 ? '/run' : VO;
        return { p, f: root + p, own: own(dirOf(p), top, partsOf(p, top)), max: omax };
    });
    const after = [];
    const jo = own(JOURNAL, VO, ['waze-on-cluster', 'journal']);
    h.list(root + JOURNAL).filter((n) => /^journal-[\w.:+-]+\.log$/.test(n)).reverse()
        .forEach((n) => after.push({ p: JOURNAL + '/' + n, f: root + JOURNAL + '/' + n, own: jo, max: omax }));
    const ro = own(RING, '/run', ['waze-on-cluster-journal']);
    ['journal.log', 'journal.log.1'].forEach((n) => after.push({ p: RING + '/' + n, f: root + RING + '/' + n, own: ro, max: omax }));
    // every other app MainApp's registry names: its logs; its settings only while the Store's folder is known (never
    // the Store's, nor from a folder an app shares with the Store)
    const uids = registry(root, trust, skipped, h, after), store = uids[h.STORE];
    Object.keys(uids).filter((id) => h.APPS.indexOf(id) < 0).sort().forEach((id) => {
        const uid = uids[id];
        if (uid === store) { skipped.push('oap_' + uid + ': ' + id + ' named the Store\'s folder'); return; }
        const d = h.OAP + '/oap_' + uid + '/data', o = own(d, h.OAP, ['oap_' + uid, 'data']);
        if (!o.ok) return;
        const names = h.list(root + d);
        names.filter((n) => /\.log$/.test(n)).concat(names.filter((n) => /\.log\.1$/.test(n)))
            .forEach((n) => after.push({ p: d + '/' + n, f: root + d + '/' + n, own: o, max: omax }));
        if (!store) return;
        names.filter((n) => SETTINGS_RE.test(n)).forEach((n) => after.push({ p: d + '/' + n, f: root + d + '/' + n, own: o, max: smax, whole: true, json: true }));
    });
    if (!store) skipped.push('every other app\'s settings: the Store\'s registry entry is missing or not MainApp\'s');
    // every tool: its log/*.log and *.log.1, its <id>.local.conf and status.json (never mgu-updater's or mgu-uplink's)
    toolIds(root, h, deployState(root, h)).forEach((id) => {
        const L = VO + '/' + id + '/log', lo = own(L, VO, [id, 'log']), names = h.list(root + L);
        names.filter((n) => /\.log$/.test(n)).concat(names.filter((n) => /\.log\.1$/.test(n)))
            .forEach((n) => after.push({ p: L + '/' + n, f: root + L + '/' + n, own: lo, max: omax }));
        if (LOGS_ONLY.indexOf(id) >= 0) return;
        const to = own(VO + '/' + id, VO, [id]);
        [id + '.local.conf', 'status.json'].forEach((n) => after.push({ p: VO + '/' + id + '/' + n, f: root + VO + '/' + id + '/' + n, own: to, max: smax, whole: true, json: true }));
    });
    const po = own('/sys/fs/pstore', '/sys', ['fs', 'pstore']);
    h.list(root + '/sys/fs/pstore').filter((n) => /^[\w.-]{1,80}$/.test(n)).forEach((n) => after.push({ p: '/sys/fs/pstore/' + n, f: root + '/sys/fs/pstore/' + n, own: po, max: omax }));
    // /tmp: sticky and world-writable, and /tmp/x is too short for carlogs.js opened(): root's own file with one name only
    const tmp = root + '/tmp/mgu-updater.log', ts = lst(tmp);
    if (!ts.error && (ts.uid !== 0 || ts.nlink !== 1)) skipped.push('/tmp/mgu-updater.log: not root\'s own file with one name');
    else after.push({ p: '/tmp/mgu-updater.log', f: tmp, max: omax });
    return { first, after };
}

/* ---- the sections -------------------------------------------------------------------------------------------- */

// the Store's installs: every tool's versions with their times, every app's folder, the drop-ins, the snapshots
function installed(root, h) {
    const st = deployState(root, h), out = [];
    const ls = (dir, withSize) => {
        const names = h.list(dir);
        if (!names.length) return ['  (' + (lst(dir).error || 'empty') + ')'];
        return names.map((n) => { const s = lst(dir + '/' + n); return '  ' + n + (s.error ? ' (' + s.error + ')' : ' ' + kind(s) + (withSize ? ' size ' + s.size : '') + ' ' + times(s)); });
    };
    out.push('-- tools (state.json and /var/opt/<id>/versions)');
    toolIds(root, h, st).forEach((id) => {
        const d = root + VO + '/' + id, t = st.tools && st.tools[id];
        out.push(id + (t && typeof t.version === 'string' ? ' state.json ' + t.version : '') + ' folder ' + times(lst(d)));
        out.push('  current -> ' + (() => { try { return fs.readlinkSync(d + '/current'); } catch (e) { return '(' + e.code + ')'; } })());
        h.list(d + '/versions').forEach((v) => out.push('  versions/' + v + ' ' + times(lst(d + '/versions/' + v))));
    });
    out.push('-- apps (state.json, the registry, oap_<uid>)');
    const apps = st.apps && typeof st.apps === 'object' ? st.apps : {}, named = {};
    Object.keys(apps).filter((id) => /^[\w.-]{1,80}$/.test(id)).sort().forEach((id) => {
        const a = apps[id] || {}, uid = /^\d{1,7}$/.test(String(a.uid)) ? String(a.uid) : null;
        out.push(id + ' uid ' + (uid || '?') + ' version ' + (typeof a.version === 'string' ? a.version : '?') + ' registry ' + times(lst(root + h.REG + '/' + id + '.json')));
        if (!uid) return;
        named['oap_' + uid] = true;
        const o = root + h.OAP + '/oap_' + uid;
        out.push.apply(out, ls(o, false));
        out.push('  data/:');
        out.push.apply(out, ls(o + '/data', true));
    });
    named['oap_' + MGR_UID] = true;
    h.list(root + h.OAP).filter((d) => /^oap_\d+$/.test(d) && !named[d]).forEach((d) => out.push(d + ': no app in state.json names it, folder ' + times(lst(root + h.OAP + '/' + d))));
    out.push('-- systemd drop-ins mgu-deploy made (state.json created_dirs)');
    (Array.isArray(st.created_dirs) ? st.created_dirs : []).filter((p) => typeof p === 'string' && p.indexOf('/etc/systemd/system/') === 0 &&
        h.NAME_RE.test(p) && p.split('/').indexOf('..') < 0).forEach((p) => { out.push(p + ' ' + times(lst(root + p))); out.push.apply(out, ls(root + p, false)); });
    out.push('-- mgu-deploy snapshots (backups/<name>/manifest.json)');
    const B = VO + '/mgu-deploy/backups';
    h.list(root + B).filter((n) => /^[\w.-]{1,80}$/.test(n) && h.realDirs(root + B, [n])).forEach((n) => {
        const dir = root + B + '/' + n, r = h.readPlain(dir + '/manifest.json', 1 << 20, { dir, ok: true });
        let m = null;
        try { m = r.buf && JSON.parse(r.buf.toString('utf8')); } catch (e) { /* below */ }
        if (!m || typeof m !== 'object') { out.push(n + ' (' + (r.error || 'not JSON') + ') ' + times(lst(dir))); return; }
        const s = (x) => (typeof x === 'string' ? x : JSON.stringify(x === undefined ? null : x)).slice(0, 200);
        out.push(n + ' created ' + s(m.created) + ' command ' + s(m.command) + ' firmware ' + s(m.firmware) + ' entries ' + (Array.isArray(m.entries) ? m.entries.length : Object.keys(m.entries || {}).length));
    });
    out.push('-- /var/opt/mgu-deploy');
    out.push.apply(out, ls(root + VO + '/mgu-deploy', true));
    out.push('-- /var/opt/mgu-updater/state');
    out.push.apply(out, ls(root + VO + '/mgu-updater/state', true));
    return out.join('\n') + '\n';
}

// the kernel command line's reset fields, the boot time, this boot, the /var/opt journal's error counters, watchdogs
function resetReason(root, h) {
    const cmd = readSys(root + '/proc/cmdline'), out = [];
    const f = (sysOk(cmd) ? cmd : '').split(/\s+/).filter((x) => /^(ABL\.reset|ABL\.status|ABL\.boot|bootmode|hwvariant)=/.test(x));
    out.push.apply(out, f.length ? f : ['none of ABL.reset/bootmode on the command line' + (sysOk(cmd) ? '' : ' ' + cmd)]);
    const bt = (/^btime (\d+)$/m.exec(readSys(root + '/proc/stat')) || [])[1];
    out.push('btime ' + (bt ? bt + ' ' + new Date(Number(bt) * 1000).toISOString() : '(none)'));
    const id = readSys(root + '/proc/sys/kernel/random/boot_id'), up = readSys(root + '/proc/uptime');
    out.push('boot_id ' + (sysOk(id) ? id.replace(/\s+$/, '') : ''), 'uptime_s ' + (sysOk(up) ? up.split(' ')[0].replace(/\s+$/, '') : ''));
    const mounts = readSys(root + '/proc/mounts'), line = (sysOk(mounts) ? mounts : '').split('\n').filter((l) => l.split(' ')[1] === VO)[0];
    const dev = line && DEV_RE.test(path.basename(line.split(' ')[0])) ? path.basename(line.split(' ')[0]) : 'mmcblk0p10';
    ['errors_count', 'first_error_time', 'last_error_time'].forEach((n) => out.push('/sys/fs/ext4/' + dev + '/' + n + ': ' + readSys(root + '/sys/fs/ext4/' + dev + '/' + n).replace(/\s+$/, '')));
    h.list(root + '/sys/class/watchdog').filter((n) => /^[\w.-]+$/.test(n)).forEach((n) => out.push('/sys/class/watchdog/' + n + '/bootstatus: ' + readSys(root + '/sys/class/watchdog/' + n + '/bootstatus').replace(/\s+$/, '')));
    const ps = h.list(root + '/sys/fs/pstore');
    out.push('pstore: ' + (ps.length ? ps.map((n) => { const s = lst(root + '/sys/fs/pstore/' + n); return n + (s.error ? ' (' + s.error + ')' : ' ' + s.size + ' ' + iso(s.mtime)); }).join(', ') : 'empty or not there'));
    return out.join('\n') + '\n';
}

const WAKE = ['active_count', 'event_count', 'wakeup_count', 'expire_count', 'active_time_ms', 'total_time_ms', 'max_time_ms', 'last_change_ms', 'prevent_suspend_time_ms'];
// who held the unit awake: the per-source counters (never /sys/power/wakeup_count: a read of it blocks)
function wakeups(root, h) {
    const W = root + '/sys/class/wakeup', out = [];
    h.list(W).filter((n) => /^[\w.:-]+$/.test(n)).forEach((n) => {
        let st;
        try { st = fs.statSync(W + '/' + n); } catch (e) { out.push(n + ' (' + e.code + ')'); return; }   // (stat: the kernel's links)
        if (!st.isDirectory()) return;
        const v = (k) => readSys(W + '/' + n + '/' + k).replace(/\s+$/, '');
        out.push(n + ' ' + v('name') + ' ' + WAKE.map((k) => k + '=' + v(k)).join(' '));
    });
    if (!out.length) out.push('/sys/class/wakeup: none');
    const dbg = readSys(root + '/sys/kernel/debug/wakeup_sources');
    out.push('-- /sys/kernel/debug/wakeup_sources' + (sysOk(dbg) ? '' : ': ' + dbg));
    if (sysOk(dbg)) out.push.apply(out, dbg.replace(/\s+$/, '').split('\n').slice(0, 200));
    ['pm_wakeup_irq', 'autosleep', 'wake_lock', 'wake_unlock'].forEach((k) => {
        const t = readSys(root + '/sys/power/' + k);
        if (t !== '(missing)') out.push('/sys/power/' + k + ': ' + t.replace(/\s+$/, '').replace(/\n/g, ' '));
    });
    out.push('/sys/power/wakeup_count: not read (a read blocks while wakeup events are in progress)');
    return out.join('\n') + '\n';
}

// 0.2.0's sections, after car-logs.sh's sleep sections (the last two: the unit's commands, left out with --local)
function sections(c, root, env, ms, kids, h) {
    const sh = (cmd, args, opt) => () => h.run(env, cmd, args, opt, ms, kids);
    const s = [['installed: tools, apps and when each changed (UTC; mtime and ctime of the folders, never their contents)', () => installed(root, h)],
        ['head-unit start: reset reason, boot time, filesystem', () => resetReason(root, h)],
        ['filesystem mounts (/proc/mounts)', () => readSys(root + '/proc/mounts')],
        ['wakeup sources', () => wakeups(root, h)]];
    if (!c.local) {
        s.push(['head-unit start: kernel filesystem and reset lines', sh('dmesg', [], { grep: /EXT4-fs|mmcblk0p10|recover|orphan|watchdog|reset|panic|Oops/i, tail: 200 })],
            ['systemd: the shutdown units in this boot', sh('systemctl', ['show', 'var-opt-ro.service', 'var-opt-rw.service', 'var-opt-ro-force.service',
                'var-opt-ro-force-final.service', 'mgu-poweroff.service', 'nodestatemanager-daemon.service', 'recovery-var-opt.service',
                '-p', 'Id', '-p', 'ActiveState', '-p', 'Result', '-p', 'ExecMainStartTimestamp', '-p', 'InactiveEnterTimestamp', '-p', 'NRestarts'])]);
    }
    return s;
}

module.exports = { files, sections, cutRuns, scrub, scrubJson, readSys, OTHER_MAX, SET_MAX, RECORDS };
