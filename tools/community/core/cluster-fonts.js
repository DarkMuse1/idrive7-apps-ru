'use strict';
// Bitmap fallback used by the built-in Cluster+ Cyrillic font selector.
const zlib = require('zlib');
const sizes = require('./cyrillic-ru.json').sizes;

module.exports = function cyrillic(size) {
    const font = sizes.find((entry) => entry.size >= size) || sizes[sizes.length - 1];
    if (typeof font.alpha === 'string') {
        font.alpha = zlib.inflateSync(Buffer.from(font.alpha, 'base64'));
        font.family = 'cyrillic';
    }
    return font;
};
