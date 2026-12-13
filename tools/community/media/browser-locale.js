'use strict';
// Additive Russian display layer; native language detection and keyboard stay upstream.
function install() {
    const cls = require('./browser_locale').BrowserLocale;
    if (cls.prototype._easyBimmerRu) return;
    const original = cls.prototype.text, words = require('./media-browser-ru.json');
    cls.prototype.text = function (value) {
        const english = original.call(this, value);
        if (!/^ru(?:[-_]|$)/i.test(this.language || '')) return english;
        return Object.prototype.hasOwnProperty.call(words, english) ? words[english] : english;
    };
    cls.prototype._easyBimmerRu = true;
}
module.exports = { install };
