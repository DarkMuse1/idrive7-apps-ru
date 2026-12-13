"""Build selected utility apps using their pinned author kit plus display-only RU overlay."""
from pathlib import Path
import argparse
import json
import shutil
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
PROVIDERS = {'aref_carcare':'aref','aref_carwatch':'aref','aref_eta':'aref',
             'aref_carlyrics':'aref','adam_carlogs':'pingu','perea_mhd_flex':'perea'}

def carlyrics_labels(body):
    # Localize known UI call sites only. Literal track/artist/lyrics strings,
    # including those equal to UI labels, bypass the canvas translation hook.
    for label in ('Lyrics (not synced to the song)', 'Play a song on your phone',
                  'Apple Music over CarPlay, or any app over Bluetooth. The lyrics show up here.'):
        marker = "cv.text('" + label + "',"
        if body.count(marker) != 1:
            raise ValueError('Review Car Lyrics UI label: ' + label)
        body = body.replace(marker, "cv.text(require('./kit/i18n').t('" + label + "'),", 1)
    marker = '            function message(cv, Q, a, b) {'
    if body.count(marker) != 1:
        raise ValueError('Review Car Lyrics status message display')
    body = body.replace(marker, marker + "\n                a = require('./kit/i18n').t(a); b = require('./kit/i18n').t(b);", 1)
    marker = "if (state) cv.text(state,"
    if body.count(marker) != 1:
        raise ValueError('Review Car Lyrics playback status display')
    return body.replace(marker, "if (state) cv.text(require('./kit/i18n').t(state),", 1)

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('app', choices=sorted(PROVIDERS))
    p.add_argument('--sdk', default=str(ROOT / 'oap-sdk'))
    p.add_argument('--dist', default=str(ROOT / 'dist'))
    a = p.parse_args()
    source = ROOT / 'third_party/community/utility' / PROVIDERS[a.app]
    sys.path.insert(0, str(source / 'kit/tools'))
    import build as author
    author.SDK = str(Path(a.sdk).resolve())
    author.DIST = str(Path(a.dist).resolve())
    author.build(a.app, 'en')
    stage = Path(author.DIST) / a.app
    js = stage / 'source/javascript'
    entry = js / 'app.js'
    body = entry.read_text(encoding='utf-8')
    if a.app == 'aref_carlyrics':
        body = carlyrics_labels(body)
    import re
    markers = list(re.finditer(r'(?m)^([ \t]*)(?:async )?start\(ctx\) \{', body))
    if len(markers) != 1:
        raise ValueError('Review display hook for ' + a.app)
    at = markers[0].end()
    body = body[:at] + "\n" + markers[0].group(1) + "    require('./utility-display')(ctx, " + json.dumps(a.app) + ");" + body[at:]
    entry.write_text(body, encoding='utf-8', newline='\n')
    shutil.copyfile(HERE / 'utility-display.js', js / 'utility-display.js')
    shutil.copyfile(HERE / 'NOTICE.txt', js / 'UTILITY-NOTICE.txt')
    # Keep full author license texts in the installable payload, not only in the
    # source repository. Files remain byte-identical to their upstream originals.
    for label, directory in [('repository', source), ('application', source / 'apps' / a.app), ('kit', source / 'kit')]:
        for item in directory.iterdir():
            if item.is_file() and item.name.upper().startswith(('LICENSE', 'NOTICE', 'THIRD_PARTY', 'COPYING')):
                dest = js / 'utility-licenses' / label / item.name
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(item, dest)
    fonts = ROOT / 'tools/source-apps/localization'
    shutil.copyfile(HERE / 'fonts/LICENSE-UbuntuFont.txt', js / 'LICENSE-UbuntuFont.txt')
    spec = json.loads((source / 'apps' / a.app / 'app.json').read_text(encoding='utf-8'))
    sys.path.insert(0, str(ROOT / 'tools/auto-language'))
    import auto_language
    auto_language.configure_author_stage(author, a.app, spec, HERE / 'locales',
        {'cyrillic':fonts / 'assets/bimmer-kit/cyrillic-ru.json'})
    print('Utility display overlay applied; source tree and vehicle logic unchanged.')

if __name__ == '__main__':
    main()
