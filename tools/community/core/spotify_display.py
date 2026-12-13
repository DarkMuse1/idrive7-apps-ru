"""Mark external Spotify content literal in the generated display entry only."""

def preserve_content(text):
    marker = '\nmgu.run({'
    if text.count(marker) != 1:
        raise ValueError('Review Spotify display entry')
    helpers = '''
// User/provider content is never a UI dictionary key, even when named "Play".
function fitLiteralText(cv, str, maxW, size, opts) {
    return fitText(cv, str, maxW, size, Object.assign({}, opts, { literal: true }));
}
function literalText(cv) {
    const args = Array.prototype.slice.call(arguments, 1);
    args[5] = Object.assign({}, args[5], { literal: true });
    return cv.text.apply(cv, args);
}
'''
    text = text.replace(marker, helpers + marker, 1)
    # Exact expressions/counts are pinned to this upstream commit. Preserve the
    # author's font, fit/ellipsis, layout and API behavior; only mark text literal.
    expressions = {
        'curTrk.title': 2,
        "curTrk.artist + (curTrk.album ? '  ·  ' + curTrk.album : '')": 1,
        'trk.title': 1,
        'metaText': 1,
        'pl.name': 1,
        'curPl.name': 1,
        'metaLine': 1,
        'devLabel': 2,
        'curTrk.artist': 1,
        'albumLine': 1,
        'nx.title': 1,
        "nx.artist + '  ·  in ' + fmtTime(inMs)": 1,
        'dev.name': 1,
    }
    for expression, count in expressions.items():
        old = 'cv.text(fitText(cv, ' + expression + ','
        if text.count(old) != count:
            raise ValueError('Review Spotify external display boundary: ' + expression)
        text = text.replace(old, 'literalText(cv, fitLiteralText(cv, ' + expression + ',')
    old = 'fitText(cv, r[1], lw - 160, rs)'
    if text.count(old) != 1:
        raise ValueError('Review Spotify account value boundary')
    text = text.replace(old, 'fitLiteralText(cv, r[1], lw - 160, rs)', 1)
    # Localize only the app-owned prefix before concatenating user description.
    old = "const metaLine = trackTotal + ' songs'"
    if text.count(old) != 1:
        raise ValueError('Review Spotify metadata prefix')
    text = text.replace(old, "const metaLine = require('./kit/i18n').t(trackTotal + ' songs')", 1)
    # The synthetic liked-playlist label belongs to the UI, ordinary names do not.
    text = text.replace('fitLiteralText(cv, pl.name,', "fitLiteralText(cv, isLikedPl ? require('./kit/i18n').t('Liked Songs') : pl.name,", 1)
    return text
