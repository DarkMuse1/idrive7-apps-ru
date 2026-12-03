'use strict';
/**
 * Exhaust - open or close the exhaust flap in every driving mode, and switch auto start/stop (MSA)
 * off, through the head unit's diagnostic transport (TASU, kit/diag.js) to the DME (0x12). The
 * requests are the workshop tool's own STEUERN_ jobs, taken from the DME SGBDs:
 *
 *   older DMEs (SGBD DME8FF_x / DME_BX8)            newer DMEs (SGBD dme9ff_x)
 *   flap  EL_AGK  2F 60 FD 03 <duty u16 /100 %>     ELEKTRISCHE_ABGASKLAPPE_PWM  2F E6 93 03 00 <n>
 *         1000 (10 %) = open, 9000 (90 %) = closed  0 = Position Auf (10 %), 2 = Position Zu (90 %)
 *         (SGBD: "8-12 %: Auffahren, 88-92 %: Zufahren", other values set faults)
 *         read 22 64 FD (output duty, s16 / 100 %)  read 22 EB A0 (position, u16 / 163.84 %)
 *   MSA   MSA2_DEAK routine 31 01|02|03 F0 63        MSA2_DEAK routine 31 01|02|03 A1 C7
 *         (01 = deactivate, 02 = stop it = start/stop back to the car, 03 = result: 1 = deactivated)
 *   flap back to the car: 2F <did> 00 (returnControlToECU)
 *
 * Both need the extended session (10 03). The reads every round (22 / 31 03, all from sync(), one at a
 * time) keep it open - no separate tester present: TASU waits for a reply to 3E 80 that never comes and
 * turns every other request away meanwhile (APP_REQUEST_TEMPORARILY_NOT_ACCEPTED, seen on the car).
 * Never 10 03 while the session is already extended (22 F1 86 says which one is active): a session
 * request restarts the session and the DME ends the start/stop routine with it, so a new start of this
 * app at a red light let start/stop stop the engine before 31 01 came again (seen on the car). The
 * routine already running is taken over (31 03 first), and start/stop goes before the flap. The
 * DME ends both overrides by itself when the session ends (ignition off),
 * so the app puts the choices back when the DME answers again ("Keep my choices"). Back to the default
 * session (10 01) only once neither is wanted.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const { Diag, hex, NRC } = require('./kit/diag');

const DME = 0x12;
const FAMILIES = [
    { name: 'DME8FF', ctl: [0x60, 0xFD], open: [0x03, 0xE8], closed: [0x23, 0x28], msa: [0xF0, 0x63],
      read: [0x64, 0xFD], pos: (r) => ((r[3] << 8 | r[4]) << 16 >> 16) / 100, posLabel: 'flap drive' },
    { name: 'dme9ff', ctl: [0xE6, 0x93], open: [0x00, 0x00], closed: [0x00, 0x02], msa: [0xA1, 0xC7],
      read: [0xEB, 0xA0], pos: (r) => (r[3] << 8 | r[4]) / 163.84, posLabel: 'flap position' },
];
const REAPPLY_MS = 15000, POLL_MS = 2000;
const FLAP = { open: 'Open', closed: 'Closed', auto: 'Automatic' };
const SESSION_LOST = [0x7E, 0x7F];      // "not supported in this session": the extended session ended

mgu.run({
    async start(ctx) {
        const { ui, settings, log } = ctx;
        const diag = new Diag(ctx.signals, log);
        diag.quiet = true;
        await diag.init();

        let fam = null, busy = false, info = '', ext = false;
        let flap = 'auto', flapAt = 0, pos = null;          // what the DME has now
        let msaOff = false, msaAt = 0, msaRead = null;       // msaRead: the DME's own answer (31 03)
        // the choices: the list's own checkboxes, kept in the app's data folder
        const stateFile = path.join(ctx.dataDir || '.', 'choices.json');
        let choice = { mode: 'auto', msa: 'car' };
        try { Object.assign(choice, JSON.parse(fs.readFileSync(stateFile, 'utf8'))); } catch (e) { /* first start */ }
        const save = () => { try { fs.writeFileSync(stateFile, JSON.stringify(choice)); } catch (e) { log.warn('save: ' + e); } };
        const wantFlap = () => choice.mode;
        const wantMsaOff = () => choice.msa === 'off';
        const demo = () => settings.get('demo') === 'on' || (settings.get('demo') === 'auto' && !diag.available && !fam);
        const nrc = (r) => (!r ? 'no answer from the DME' : r[0] === 0x7F ? 'DME refused: ' + (NRC[r[2]] || '0x' + hex(r[2])) : 'unexpected reply ' + r.map((x) => hex(x)).join(' '));
        const ask = (sid, data, ms) => diag.physical(DME, sid, data, ms || 3000, (u) => u[0] === sid + 0x40 || u[0] === 0x7F && u[1] === sid);
        const ok = (r, sid) => r && r[0] === sid + 0x40;

        function show() {
            // the HMI's own checkbox rows: one ticked per group, like a radio list
            ui.checked('BTN_OPEN', wantFlap() === 'open');
            ui.checked('BTN_CLOSE', wantFlap() === 'closed');
            ui.checked('BTN_AUTO', wantFlap() === 'auto');
            ui.checked('BTN_MSA_OFF', wantMsaOff());
            ui.checked('BTN_MSA_CAR', !wantMsaOff());
            const p = pos === null ? '' : ', ' + (fam ? fam.posLabel : 'flap') + ' ' + Math.round(pos) + ' %';
            if (demo()) {
                ui.text('TXT_STATUS', 'Demo: flap ' + FLAP[wantFlap()].toLowerCase() + p);
                ui.text('TXT_MSA', 'Demo: start/stop ' + (wantMsaOff() ? 'off' : 'on'));
            } else if (!fam) {
                ui.text('TXT_STATUS', diag.p ? 'Looking for the DME...' : 'No diagnostic link');
                ui.text('TXT_MSA', '');
            } else {
                ui.text('TXT_STATUS', (flap === wantFlap() ? 'Flap ' + FLAP[flap].toLowerCase() : 'Setting flap ' + FLAP[wantFlap()].toLowerCase() + '...') + p);
                ui.text('TXT_MSA', msaOff !== wantMsaOff() ? 'Setting start/stop...'
                    : 'Start/stop ' + (msaRead === true ? 'off (DME confirms)' : msaRead === false ? 'on' : wantMsaOff() ? 'off' : 'on'));
            }
            ui.text('TXT_INFO', info || (fam ? 'DME: ' + fam.name : ''));
        }

        /** which of the DME's job sets this car answers */
        async function detect() {
            for (const f of FAMILIES) {
                const r = await ask(0x22, f.read);
                if (ok(r, 0x22)) { log.info('DME job set: ' + f.name); return f; }
                log.info(f.name + ': ' + nrc(r));
            }
            return null;
        }

        async function session() {
            // already extended (left open by this app before it was restarted): keep it, see above
            const a = await ask(0x22, [0xF1, 0x86]);
            if (ok(a, 0x22) && a.length >= 4 && a[3] === 0x03) { ext = true; return; }
            const s = await ask(0x10, [0x03]);
            if (!ok(s, 0x10)) throw new Error('extended session: ' + nrc(s));
            ext = true;
        }
        /** a request that needs the extended session: opens it (again) when the DME says it ended */
        async function inSession(sid, data) {
            if (!ext) await session();
            let r = await ask(sid, data);
            if (r && r[0] === 0x7F && SESSION_LOST.includes(r[2])) { ext = false; await session(); r = await ask(sid, data); }
            if (!ok(r, sid)) throw new Error(nrc(r));
            return r;
        }

        async function syncFlap() {
            const m = wantFlap();
            if (m === 'auto') {
                if (flap !== 'auto') {
                    const r = await ask(0x2F, fam.ctl.concat([0x00]));
                    if (!ok(r, 0x2F)) log.warn('flap back to the car: ' + nrc(r));
                    flap = 'auto';
                }
            } else if (m !== flap || Date.now() - flapAt > REAPPLY_MS) {
                await inSession(0x2F, fam.ctl.concat([0x03], fam[m]));
                if (m !== flap) log.info('flap ' + m);
                flap = m; flapAt = Date.now();
            }
            const r = await ask(0x22, fam.read);
            pos = ok(r, 0x22) && r.length >= 5 ? fam.pos(r) : null;
            // the DME dropped the override (session ended): put it back on the next round, not in 15 s
            if (m !== 'auto' && fam.posLabel === 'flap drive' && pos !== null && Math.abs(pos - (m === 'open' ? 10 : 90)) > 5) { flapAt = 0; ext = false; }
        }

        async function syncMsa() {
            if (wantMsaOff()) {
                if (!msaOff || Date.now() - msaAt > REAPPLY_MS) {
                    // ask first: starting the routine again while it runs may be refused (sequence error)
                    // (also on a new start: the DME may still run it from the last one)
                    const s = await ask(0x31, [0x03].concat(fam.msa));
                    const running = ok(s, 0x31) && s[4] === 1;
                    if (!running) await inSession(0x31, [0x01].concat(fam.msa));
                    if (!msaOff) log.info(running ? 'start/stop off (already)' : 'start/stop off');
                    msaOff = true; msaAt = Date.now();
                }
            } else if (msaOff !== false) {          // on, or unknown after an error: stop it
                const r = await ask(0x31, [0x02].concat(fam.msa));
                if (!ok(r, 0x31)) log.warn('start/stop back to the car: ' + nrc(r));
                msaOff = false;
                log.info('start/stop back to the car');
            }
            if (!msaOff) { msaRead = null; return; }   // never touched: leave the DME alone
            const r = await ask(0x31, [0x03].concat(fam.msa));
            msaRead = ok(r, 0x31) && r.length >= 5 ? r[4] === 1 : null;
            if (wantMsaOff() && msaRead === false) { msaOff = false; ext = false; }   // the DME ended it: again next round
        }

        async function sync() {
            if (busy) return;
            busy = true;
            try {
                if (demo()) { pos = { open: 10, closed: 90, auto: 50 }[wantFlap()]; return; }
                if (!diag.p) return;
                if (!fam) { fam = await detect(); if (!fam) { info = 'This DME answers none of the known jobs'; return; } }
                const errs = [];
                // start/stop first: it is the one that matters at a stop
                await syncMsa().catch((e) => { msaOff = null; errs.push('Start/stop: ' + (e.message || e)); });
                await syncFlap().catch((e) => { flap = '?'; errs.push('Flap: ' + (e.message || e)); });
                if (ext && wantFlap() === 'auto' && !wantMsaOff() && flap === 'auto' && msaOff === false) {
                    await ask(0x10, [0x01]);
                    ext = false;
                }
                info = errs.join('   ');
                if (info) log.warn(info);
            } catch (e) {
                info = String(e.message || e);
                log.warn('sync: ' + info);
            } finally { busy = false; show(); }
        }

        function choose(key, v) { choice[key] = v; save(); info = ''; show(); sync(); }
        ui.onClick('BTN_OPEN', () => choose('mode', 'open'));
        ui.onClick('BTN_CLOSE', () => choose('mode', 'closed'));
        ui.onClick('BTN_AUTO', () => choose('mode', 'auto'));
        ui.onClick('BTN_MSA_OFF', () => choose('msa', 'off'));
        ui.onClick('BTN_MSA_CAR', () => choose('msa', 'car'));
        settings.onChange(() => { show(); sync(); });
        if (ui.onFocus) ui.onFocus(() => { show(); sync(); });

        if (!settings.get('keep')) { choice = { mode: 'auto', msa: 'car' }; save(); }
        show();
        setInterval(sync, POLL_MS);
        sync();
    },
});
