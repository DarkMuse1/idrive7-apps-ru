'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Car Logs (adam_carlogs): park, press Collect, scan the QR code with the phone on the car's Wi-Fi hotspot, download
 * one .tar.gz of the car's logs; the car deletes it after the download or 10 minutes. The work is the helper's
 * (adam-carlogs-d, a root component the Store installs with this app): this app only connects to it, says what it
 * says and draws the code. Nothing here depends on RideTube Plus.
 * Node 8 only. Nothing may throw out of a callback (the car wipes, then uninstalls, an app that crashes): guard().
 */
const mgu = require('./kit/mgu');
const QR = require('./qr');
const Page = require('./page').Page;
const Client = require('./client').Client;

const SOCK = '/run/adam-carlogs-d/ctl.sock';

mgu.run({
    async start(ctx) {
        const { ui, log } = ctx;
        const guard = (name, fn) => function () {
            try { return fn.apply(this, arguments); } catch (e) { log.error('error in ' + name + ': ' + (e && e.stack || e)); return undefined; }
        };
        try {
            const page = new Page({ QR });
            let shown = '', loop = null;
            const sync = guard('buttons', () => {
                const b = page.buttons(), key = page.state() + ':' + b.BTN_COLLECT + b.BTN_OFF;
                if (key === shown) return;
                if (shown.split(':')[0] !== page.state()) log.info('state ' + page.state());
                shown = key;
                ui.visible('BTN_COLLECT', b.BTN_COLLECT);
                ui.visible('BTN_OFF', b.BTN_OFF);
                if (loop) loop.kick();
            });
            const client = new Client(SOCK, guard('helper event', (ev) => {
                if (ev.state === 'error') log.warn('helper: ' + ev.error);
                page.event(ev);
                sync();
            }), (l) => log.info(l));
            ui.onClick('BTN_COLLECT', guard('collect', () => {
                if (!page.canCollect() || !client.collect()) return;
                page.collecting();
                sync();
            }));
            ui.onClick('BTN_OFF', guard('turn off', () => { client.off(); }));
            loop = ctx.loop('MAIN', 2, guard('draw', async () => {
                sync();
                const t = ctx.theme(), cv = ctx.canvas(1600, 520).clear(t.bg);
                page.draw(cv, t);
                await ui.image('MAIN_GFX', cv);
            }));
            // MainApp stops the app: the connection goes, and with it the share (the helper deletes the file and the rule)
            if (ctx.app && typeof ctx.app.on === 'function') ctx.app.on('shutdown', guard('shutdown', () => client.close()));
            sync();
            log.info('started');
        } catch (e) {
            log.error('start: ' + (e && e.stack || e));
        }
    },
});
