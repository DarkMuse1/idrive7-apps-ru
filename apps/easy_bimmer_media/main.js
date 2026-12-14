'use strict';
const mgu = require('./kit/mgu');
const { CatalogModel } = require('./catalog-model');
const view = require('./view');

mgu.run({
    start(ctx) {
        let loop = null, stopped = false;
        const model = new CatalogModel({ changed: () => { if (loop) loop.kick(); } });
        const actions = { connect: () => model.connect(), refresh: () => model.refresh() };
        const render = () => {
            if (stopped) return Promise.resolve();
            const state = model.snapshot(), buttons = view.controls(state);
            ctx.ui.enabled('BTN_CONNECT', buttons.connect);
            ctx.ui.enabled('BTN_STATUS', buttons.refresh);
            return ctx.ui.image('MAIN_GFX', view.draw(ctx.canvas(1600, 520), ctx.theme(), state, actions));
        };
        ctx.ui.onClick('BTN_CONNECT', actions.connect);
        ctx.ui.onClick('BTN_STATUS', actions.refresh);
        if (ctx.hideButton) { ctx.hideButton('BTN_CONNECT'); ctx.hideButton('BTN_STATUS'); }
        ctx.ui.onVisible((screen, on) => { if (screen === 'MAIN') model.setVisible(on); });
        loop = ctx.loop('MAIN', 2, render);
        model.setVisible(ctx.ui.isVisible('MAIN'));
        const stop = () => {
            if (stopped) return;
            stopped = true; model.dispose(); if (loop) loop.stop();
            process.removeListener('exit', stop);
            if (ctx.app && ctx.app.removeListener) ctx.app.removeListener('shutdown', stop);
        };
        process.once('exit', stop);
        if (ctx.app && ctx.app.once) ctx.app.once('shutdown', stop);
    }
});
