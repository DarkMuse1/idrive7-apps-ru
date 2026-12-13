'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * carlogsd.js - Car Logs' helper (adam-carlogs-d). Node 8, root, one process per connection: systemd listens on
 * /run/adam-carlogs-d/ctl.sock (adam-carlogs-d.socket, Accept=yes, MaxConnections=1) and starts
 * adam-carlogs-d@<n>-<pid>-<uid>.service for each connection, the connection as stdin and stdout. Idle there is no
 * process at all: nothing runs, polls or listens until the Car Logs app connects, and the process exits once the
 * share is over (off, done or error) or the app goes.
 *
 * Who may ask: the uid the kernel gives for the peer (SO_PEERCRED, which systemd puts in the instance name, passed as
 * argv[2] by %i) must be the uid MainApp's registry gives adam_carlogs (apps/adam_carlogs.json userId, the registry
 * trusted as RideTube's regOk). Anyone else gets one error line, and nothing else happens: no firewall call, no file.
 *
 * The work is RideTube Plus's carlogs.js Share (its collector modified for 0.2.0, the rest identical): collect read-only into one .tar.gz on /run,
 * serve it once to the phone on the car's hotspot (one-shot token, one firewall rule while served, 10 minutes at
 * most), under this helper's own folder, port and rule tag.
 * Protocol: JSON lines of at most 4096 bytes. App: {"cmd":"collect"|"off"|"state"}. Helper: Share's events
 * ({"ev":"carlogs","state":...}). The app closing the connection means off.
 *   node carlogsd.js <instance>
 */
const fs = require('fs');
const path = require('path');
const Share = require('./carlogs.js').Share;

/* -- copied verbatim from native/jap-ridetube-d/ytd.js and carlogs.js: test/adam_carlogs/sync.test.js -- */
const MAX_UID = 60000; // login.defs UID_MAX
const MAINAPPS = [{ root: '/usr/lib/oap-mainapp', hmi: 'HmiMain3D' }, { root: '/usr/lib/oap-mainapp21', hmi: 'Hmi8' }];
const lines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n'); } catch (e) { return []; } };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const list = (d) => { try { return fs.readdirSync(d); } catch (e) { return []; } };
const isId = (n) => n > 0 && n === Math.floor(n);
const inRanges = (cfg, u) => !!cfg && cfg.ranges.some((r) => u >= r.min && u <= r.max);
const OAP = '/var/opt/public/oap', MGR = OAP + '/oap_12201', REG = MGR + '/data/apps';

// MainApp's app uid ranges [{min,max}] and own uids, from the config of the MainApp the unit runs; null unknown
function mainappRanges(o) {
    const have = o.mainapps.filter((m) => fs.existsSync(path.join(m.root, 'config', 'base.json')));
    let m = have.length === 1 ? have[0] : null;
    if (have.length > 1) {
        const running = list(o.procDir).filter((n) => /^\d+$/.test(n)).map((n) => (lines(path.join(o.procDir, n, 'comm'))[0] || '').trim());
        const which = have.filter((x) => running.indexOf(x.hmi) >= 0);
        m = which.length === 1 ? which[0] : null;
    }
    const c = m && readJson(path.join(m.root, 'config', 'base.json'));
    if (!c) return null;
    const rse = c.usableUidsAndGidsRse || {};
    const ranges = [c.usableUidsAndGids].concat(Object.keys(rse).map((k) => rse[k]))
        .filter((r) => r && isId(Number(r.min)) && Number(r.max) >= Number(r.min)).map((r) => ({ min: Number(r.min), max: Number(r.max) }));
    return ranges.length ? { ranges: ranges, own: (Array.isArray(c.mainAppUids) ? c.mainAppUids : []).map(Number).filter(isId) } : null;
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
/* -- end of the copies -- */

const DEFAULTS = {
    root: '',                       // the unit's files under this prefix ('' on the car; tests: a copy)
    logsDir: '/run/adam-carlogs-d', // tmpfs (the socket's folder): never /var/opt
    logsPort: 8473,                 // (the Store's phone page 8470, RideTube's remote 8471, RideTube's logs 8472)
    tag: 'adam-carlogs-d',          // the firewall rule's comment: RideTube's rules are never ours
    appId: 'adam_carlogs',
    mgrUid: 12201,                  // MainApp: its registry must be its own or root's
    mainapps: MAINAPPS,
    procDir: '/proc',
    firstMs: 10000,                 // no command by then: exit
    lineMax: 4096,
    retryMax: 6                     // a rule removal that fails tried this many more times before the exit
};

// the peer's uid from the instance name systemd gives an Accept=yes AF_UNIX connection: <n>-<pid>-<uid>; else null
function peerUid(instance) {
    const m = /^(\d+)-(\d+)-(\d+)$/.exec(String(instance === undefined ? '' : instance));
    const u = m ? Number(m[3]) : NaN;
    return isId(u) ? u : null;
}
// the uid MainApp's registry gives the Car Logs app, null when it cannot be read or is not an app's (RideTube's rules)
function appUid(o) {
    const f = o.root + REG + '/' + o.appId + '.json';
    const e = regOk(o.root, f, o.mgrUid) ? readJson(f) : null;
    const v = e && e.userId;
    const u = typeof v === 'number' || typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
    const cfg = mainappRanges(o);
    return isId(u) && u <= MAX_UID && u !== o.mgrUid && (!cfg || inRanges(cfg, u)) ? u : null;
}

// io: {input, output, instance, log(line), exit(code)}
function run(opts, io) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const out = io.output;
    const log = io.log || ((l) => process.stderr.write(l + '\n'));
    const exit = io.exit || ((code) => process.exit(code));
    let ended = false, share = null, finishing = null, first = null;
    out.on('error', () => { /* the app went: input's end says so */ });
    const write = (ev) => { if (!ended && out.writable) out.write(JSON.stringify(ev) + '\n'); };
    const end = (code) => {
        if (ended) return;
        ended = true;
        const t = setTimeout(() => exit(code), 1000);
        try { out.end(() => { clearTimeout(t); exit(code); }); } catch (e) { exit(code); }
    };
    const refuse = (msg, why) => { log(why); write({ ev: 'carlogs', state: 'error', error: msg }); end(0); };

    const peer = peerUid(io.instance);
    if (peer === null) return refuse('the helper could not tell which app asked', 'refused: no peer uid in instance ' + JSON.stringify(String(io.instance)));
    const app = appUid(o);
    if (app === null || peer !== app) return refuse('only the Car Logs app may use this', 'refused uid ' + peer + ' (Car Logs is uid ' + (app === null ? 'unknown' : app) + ')');

    const finish = () => {
        if (finishing) return finishing;
        clearTimeout(first);
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        let tries = 0;
        const retry = () => (share.removeError && tries++ < o.retryMax ?
            sleep(share.o.remoteRetryMs).then(() => share.queued(() => share.removeRules())).then(retry) : null);
        finishing = share.close().then(retry).then(() => { if (share.removeError) log('rule left: ' + share.removeError); })
            .catch((e) => log('finish: ' + (e && e.message || e))).then(() => end(0));
        return finishing;
    };
    process.on('uncaughtException', (e) => {
        log('uncaught: ' + (e && e.stack || e));
        try { share.stop(); } catch (e2) { /* below */ }
        setTimeout(() => exit(1), 2000);
        Promise.resolve().then(() => share.close()).then(() => exit(1), () => exit(1));
    });
    share = new Share(Object.assign({ logsRoot: o.root }, o), {
        log,
        emit: (ev) => {
            write(ev);
            if (['off', 'done', 'error'].indexOf(ev.state) >= 0 && !share.job && !share.run) finish();
        },
        shared: () => false,
        uid: () => peer,
        known: () => ({}),
        cacheDir: null,
        trustUid: o.mgrUid
    });
    share.tag = o.tag;
    ['SIGTERM', 'SIGINT'].forEach((s) => process.on(s, () => { log(s + ': off'); finish(); }));
    log('uid ' + peer + ' connected');

    return share.cleanup().then(() => {
        if (finishing) return;
        first = setTimeout(() => { log('no command: off'); finish(); }, o.firstMs);
        let buf = '';
        const onLine = (line) => {
            clearTimeout(first);
            let m = null;
            try { m = JSON.parse(line); } catch (e) { /* below */ }
            const cmd = m && typeof m === 'object' ? m.cmd : null;
            if (cmd === 'collect') share.set(true);
            else if (cmd === 'off') share.set(false);
            else if (cmd === 'state') share.set(null);
            else log('ignored a line that is no command');
        };
        io.input.setEncoding('utf8');
        io.input.on('data', (d) => {
            if (finishing) return;
            buf += d;
            let i;
            while ((i = buf.indexOf('\n')) >= 0 && !finishing) {
                const line = buf.slice(0, i);
                buf = buf.slice(i + 1);
                if (line.length > o.lineMax) break;
                onLine(line);
            }
            if (buf.length > o.lineMax || (i >= 0 && !finishing)) {
                log('a line longer than ' + o.lineMax + ' bytes: off');
                buf = '';
                share.set(false);
                finish();
            }
        });
        const gone = () => { if (!finishing) share.set(false); };
        io.input.on('end', gone);
        io.input.on('close', gone);
        io.input.on('error', gone);
    });
}

module.exports = { run, peerUid, appUid, DEFAULTS };

if (require.main === module) run(DEFAULTS, { input: process.stdin, output: process.stdout, instance: process.argv[2] });
