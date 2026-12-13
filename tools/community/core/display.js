'use strict';
// Display-only adapter for DPF Monitor's literal canvas labels.
const i18n = require('./kit/i18n');
module.exports = function (ctx) {
    const make = ctx.canvas;
    ctx.canvas = function (w, h) {
        const cv = make.call(ctx, w, h);
        if (cv._communityDisplay) return cv;
        cv._communityDisplay = true;
        const text = cv.text, width = cv.textWidth;
        cv.text = function (s, x, y, size, colour, options) {
            return text.call(this, options && options.literal ? i18n.t(s) : s, x, y, size, colour, options);
        };
        cv.textWidth = function (s, size, options) {
            return width.call(this, options && options.literal ? i18n.t(s) : s, size, options);
        };
        return cv;
    };
};
