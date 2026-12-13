'use strict';
// Easy Bimmer display-only overlay. The author keeps settings/protocol/storage strings.
module.exports = function (ctx, appId) {
    const i18n = require('./kit/i18n');
    const t = function (value) {
        const text = i18n.t(value);
        if (appId !== 'aref_carcare' || typeof i18n.getLanguage !== 'function' || i18n.getLanguage() !== 'ru') return text;
        // The author's phrase matcher intentionally omits short words. Handle
        // these display-only units/conjunctions without changing any value.
        return text.replace(/\bmi\b/g, 'миль').replace(/\bkm\b/g, 'км')
            .replace(/\bor\b/g, 'или').replace(/\band\b/g, 'и');
    };
    const fonts = require('./kit/fonts');
    if (!fonts.utilityCyrillic) {
        const get = fonts.get;
        fonts.get = function (name, size, text) {
            return get.call(fonts, text && /[\u0400-\u04ff]/.test(String(text)) ? 'cyrillic' : name, size, text);
        };
        fonts.utilityCyrillic = true;
    }
    const canvas = ctx.canvas;
    if (!canvas || canvas.utilityDisplay) return;
    function translatedCanvas() {
        const c = canvas.apply(ctx, arguments);
        ['text', 'textWidth'].forEach(function (name) {
            const original = c[name];
            if (typeof original !== 'function') return;
            c[name] = function (value) {
                const args = Array.prototype.slice.call(arguments);
                const options = args[name === 'text' ? 5 : 2];
                // Lyrics, artist names and titles are author-marked literal.
                // Even a song named exactly like a UI label must stay intact.
                if (!(appId === 'aref_carlyrics' && options && options.literal)) args[0] = t(value);
                return original.apply(c, args);
            };
        });
        return c;
    }
    translatedCanvas.utilityDisplay = true;
    ctx.canvas = translatedCanvas;
};
