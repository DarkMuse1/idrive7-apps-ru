'use strict';
// Display-only: do not translate words inside titles supplied by Spotify.
const i18n = require('./kit/i18n');
const original = i18n.t;
let folded = Object.create(null);
function refresh() {
    folded = Object.create(null);
    Object.keys(i18n.dict).forEach(key => { folded[key.toLowerCase()] = i18n.dict[key]; });
}
const setLanguage = i18n.setLanguage;
i18n.setLanguage = function () { const value = setLanguage.apply(this, arguments); refresh(); return value; };
refresh();
i18n.t = function (value) {
    if (i18n.getLanguage() !== 'ru') return original(value);
    const text = String(value == null ? '' : value), key = text.trim();
    if (Object.prototype.hasOwnProperty.call(i18n.dict, key)) return text.replace(key, i18n.dict[key]);
    const exact = folded[key.toLowerCase()];
    if (exact) return text.replace(key, exact);
    return text.replace(/^(\d+) songs\b/, '$1 треков');
};
