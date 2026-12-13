'use strict';
// Display-only StringBundle transport. Control bindings, confirmations and patchd are upstream.
const words = /* DICTIONARY */ {};
const slots = new WeakMap();
function text(app, value) {
    let lang = 'en';
    try { lang = app.currentVehicleUnits.getLanguage() || 'en'; } catch (e) {}
    if (!/^ru(?:[-_]|$)/i.test(lang)) return value;
    return Object.prototype.hasOwnProperty.call(words, value) ? words[value] : value;
}
function set(app, comp, name, value) {
    const shown = text(app, value);
    if (!/[^\x20-\x7e]/.test(shown)) return comp.setValue(0, 'Text', shown, 'Text');
    let pool = slots.get(app);
    if (!pool) { pool = new Map(); slots.set(app, pool); }
    if (!pool.has(name)) {
        if (pool.size >= 256) return Promise.reject(new Error('Media display text pool exhausted'));
        pool.set(name, 'SID_MEDIA_DYNAMIC_' + ('0000' + pool.size).slice(-4));
    }
    const id = pool.get(name), table = {}; table[id] = shown;
    return comp.getStringBundle().setStrings(table).then(function () { return comp.setValue(0, 'Text', id, 'StringId'); });
}
module.exports = { set, text };
