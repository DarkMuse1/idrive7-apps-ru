'use strict';
// An autostart may receive RHMI after the application has started. Keep the same Ui,
// settings and application instance when the head unit supplies its screen.
async function wait(ctx, impl) {
    const { app, ui, log } = ctx;
    const methods = ['onClick', 'text', 'checked'];
    const writes = new Map(), handlers = new Map();
    methods.forEach((name) => {
        ui[name] = function () {
            const args = Array.prototype.slice.call(arguments), key = name + '/' + args[0];
            (name === 'onClick' ? handlers : writes).set(key, { name, args });
            return Promise.resolve();
        };
    });
    let entry = null, resolve;
    const ready = new Promise((done) => { resolve = done; });
    const check = () => { if (app.rhmiApplication) resolve(); };
    const capture = (uuid) => { entry = uuid; check(); };
    app.on('entryPointExecute', capture);
    const poll = setInterval(check, 1000);
    try {
        await app.initialized();
        Promise.resolve().then(() => impl.start(ctx)).catch((error) => log.error('app start', error));
        check();
        await ready;
        ui.rhmi = app.rhmiApplication;
        methods.forEach((name) => { delete ui[name]; });
        handlers.forEach((op) => ui[op.name].apply(ui, op.args));
        await Promise.all(Array.from(writes.values(), (op) => ui[op.name].apply(ui, op.args)));
    } catch (error) {
        app.removeListener('entryPointExecute', capture);
        throw error;
    } finally { clearInterval(poll); }
    return () => { app.removeListener('entryPointExecute', capture); return entry; };
}
module.exports = { wait };
