'use strict';
// Select the additional Cyrillic atlas only for text containing its glyphs.
const fonts = require('./kit/fonts');
const original = fonts.get;
fonts.get = function (family, size, text) {
    if (text && /[\u0400-\u04ff]/.test(String(text))) family = 'cyrillic';
    return original.call(this, family, size, text);
};
