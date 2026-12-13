'use strict';
// Author canvas views mark UI labels literal. Translate only known full labels,
// using the same measurement path; signal names, settings and service traffic are untouched.
function install() {
    const proto = require('./kit/record').Recorder.prototype;
    if (proto._easyBimmerRu) return;
    const i18n = require('./kit/i18n');
    ['text', 'textWidth'].forEach(function (name) {
        const original = proto[name];
        if (typeof original !== 'function') return;
        proto[name] = function () {
            const args = Array.prototype.slice.call(arguments), label = String(args[0]);
            if (i18n.getLanguage() === 'ru') {
                if (Object.prototype.hasOwnProperty.call(i18n.dict, label)) args[0] = i18n.dict[label];
                else {
                    const count = /^(\d+) (games?|gamepads?)$/.exec(label);
                    if (count) {
                        const one = count[2].indexOf('gamepad') === 0 ? 'gamepad' : 'game';
                        args[0] = count[1] + ' ' + i18n.plural(Number(count[1]), one, one + 's');
                    }
                }
            }
            return original.apply(this, args);
        };
    });
    proto._easyBimmerRu = true;
}
module.exports = { install };
