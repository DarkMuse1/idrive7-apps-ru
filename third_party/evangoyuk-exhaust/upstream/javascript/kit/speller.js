'use strict';
/**
 * speller.js - the HMI's own full-screen text speller (on-screen keyboard), opened as a use case.
 *
 *   const text = await spell(ctx.app, 'Name for memory 1');   // the text after OK, or null (left without OK)
 *
 * The speller is the free-text use case 02076b22-d19b-4aef-9e8c-0d7305d8b88c that BMW's own apps
 * start through the SDK's use case factory. Start parameter 4 is the title (about 22 characters
 * show); its notifications carry parameter 102 = the text typed so far (every keystroke) and
 * parameter 105 once OK was pressed; interactionState ABORTED / FAILED / COMPLETED ends it.
 * Needs the usecasemanagement proxies (UseCaseInstance, UseCaseProvider, UseCaseRegistry "*")
 * in manifest.json.
 */
const USE_CASE = '02076b22-d19b-4aef-9e8c-0d7305d8b88c';
const P_TITLE = 4, P_TEXT = 102, P_OK = 105;
const ENDED = ['ABORTED', 'FAILED', 'COMPLETED'];

function timeout(p, ms, what) {
    let t;
    return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(what + ' timed out')), ms); })])
        .then((v) => { clearTimeout(t); return v; }, (e) => { clearTimeout(t); throw e; });
}

async function spell(app, title) {
    const factory = await timeout(Promise.resolve(app.getUseCaseFactory()), 10000, 'use case factory');
    const inst = await factory.create(USE_CASE);
    await inst.proxy.init();
    await timeout(Promise.resolve(inst.proxy.waitUntilAvailable()), 10000, 'speller');
    let text = '', sub = null;
    const result = new Promise((resolve) => {
        const param = (n, k) => { const p = n && n.interactionParameters; return p && typeof p.has === 'function' && p.has(k) ? p.get(k) : undefined; };
        sub = inst.proxy.notify.subscribe((n) => {
            const typed = param(n, P_TEXT);
            if (typed !== undefined) text = String(typed);
            if (param(n, P_OK) !== undefined) resolve(text);
            else if (n && ENDED.includes(n.interactionState)) resolve(null);
        });
    });
    try {
        await sub;
        const state = await inst.proxy.interactionState.getValue();
        if (state !== 'READY') throw new Error('speller is ' + state);
        await inst.proxy.start({ token: inst.token, startParameters: new Map([[P_TITLE, String(title).slice(0, 22)]]) });
        return await result;
    } finally {
        Promise.resolve(sub).then((id) => id !== undefined && inst.proxy.notify.unsubscribe(id)).catch(() => {});
    }
}

module.exports = { spell, USE_CASE };
