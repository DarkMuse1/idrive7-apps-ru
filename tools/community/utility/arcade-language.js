'use strict';
// Easy Bimmer display-only language adapter for iAbadia's unchanged game models.
const words = require('./utility_words.js');
const signals = require('./utility_signals.js');
const zlib = require('zlib');
const supplement = require('./utility_cyrillic.js');
let language = 'en', stopped = false, change = function () {};
const subscriptions = [];
function fromHmi(value) {
    if (value && typeof value === 'object') {
        if (value.currentDisplayLanguage !== undefined) return fromHmi(value.currentDisplayLanguage);
        if (value.value !== undefined) return fromHmi(value.value);
        return 'en';
    }
    return /^(ru(?:-|_|$)|russisch|russian)/i.test(String(value || '')) ? 'ru' : 'en';
}
function t(value) {
    const text = String(value);
    if (language !== 'ru') return text;
    if (Object.prototype.hasOwnProperty.call(words, text)) return words[text];
    if (text.indexOf('Press: ') === 0) return 'Нажать: ' + t(text.slice(7));
    if (text.indexOf('M Arcade could not start: ') === 0) return 'Не удалось запустить M Arcade: ' + text.slice(26);
    return text;
}
function setLanguage(value) {
    if (stopped) return;
    const next = fromHmi(value);
    if (next === language) return;
    language = next;
    change();
}
const fontCache = {};
function cyrillic(size) {
    const f = supplement.sizes.filter(function (x) { return x.size >= size; })[0] || supplement.sizes[supplement.sizes.length - 1];
    if (!fontCache[f.size]) fontCache[f.size] = Object.assign({}, f, {
        alpha: zlib.inflateSync(Buffer.from(f.alpha, 'base64')),
        key: 'easy-bimmer-noto-cyrillic-v1@' + f.size
    });
    return fontCache[f.size];
}
function install(onChange, logger) {
    change = onChange || function () {};
    const font = require('./kit_kit_fonts.js');
    if (!font.utilityLanguage) {
        const get = font.get;
        font.get = function (name, size, text) {
            return text && /[\u0400-\u04ff]/.test(String(text)) ? cyrillic(size) : get(name, size, text);
        };
        font.utilityLanguage = true;
        [require('./kit_kit_record.js').Recorder, require('./kit_kit_canvas.js').Canvas].forEach(function (Type) {
            ['text', 'textWidth'].forEach(function (name) {
                const original = Type.prototype[name];
                Type.prototype[name] = function (value) {
                    const args = Array.prototype.slice.call(arguments);
                    args[0] = t(value);
                    return original.apply(this, args);
                };
            });
        });
    }
    [['de.bmw.infotainment.hmi.hmicontext.HMIContext', 'HMI_CID'],
     ['de.bmw.infotainment.hmi.hmicontext2.HMIContext2', '1']].forEach(function (pair) {
        Promise.resolve().then(function () {
            if (stopped) return null;
            return signals.watch(pair[0], pair[1], {currentDisplayLanguage:setLanguage}, logger);
        }).then(function (sub) {
            if (!sub) return;
            if (stopped) sub.shutdown();
            else subscriptions.push(sub);
        }).catch(function () {});
    });
}
function shutdown() {
    stopped = true;
    subscriptions.splice(0).forEach(function (sub) { try { sub.shutdown(); } catch (e) {} });
    change = function () {};
}
module.exports = {install, shutdown, t, setLanguage, fromHmi};
