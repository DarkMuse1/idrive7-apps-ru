"""Build selected community apps with their frozen, unchanged author kits.

Only generated display resources are localized. Vehicle code and native services
remain upstream bytes; SDK is supplied by the Store on the head unit.
"""
from pathlib import Path
import argparse
import importlib.util
import json
import shutil
import sys

ROOT = Path(__file__).resolve().parents[3]
LOCAL = Path(__file__).resolve().parent
PROVIDERS = {
    'sys_monitor': 'hexlay-monitor',
    'spotify': 'hexlay-custom',
    'm_copilot': 'hexlay-custom',
    'dpf_monitor': 'namelsmissing',
    'equalizer': 'namelsmissing',
    'gif_home': 'namelsmissing',
    'cluster_metrics': 'cluster-plus',
}


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('app', choices=sorted(PROVIDERS))
    parser.add_argument('--language', choices=['auto'], default='auto')
    parser.add_argument('--sdk', default=str(ROOT / 'oap-sdk'))
    parser.add_argument('--dist', default=str(ROOT / 'dist'))
    args = parser.parse_args()
    provider = PROVIDERS[args.app]
    source = ROOT / 'third_party/community/core' / provider
    required = {'cluster_metrics': 'cjk_gothic.pack', 'm_copilot': 'dtc_db.pack'}.get(args.app)
    if required and not (source / 'apps' / args.app / required).is_file():
        raise SystemExit('Missing ' + required + '. Refresh this source and retry with the latest MGU Updater.')
    if provider == 'cluster-plus':
        adapter = load('community_cluster', LOCAL / 'cluster_plus.py')
        author = load('cluster_author', source / 'vendor/mgu-kit/tools/build.py')
        adapter.build(author, source, Path(args.sdk).resolve(), Path(args.dist).resolve())
        return
    kit = source / 'kit'
    sys.path.insert(0, str(kit / 'tools'))
    author = load('community_author', kit / 'tools/build.py')
    author.ROOT = str(source)
    author.APPS = str(source / 'apps')
    author.SDK = str(Path(args.sdk).resolve())
    author.DIST = str(Path(args.dist).resolve())
    author.build(args.app, 'en')
    stage = Path(author.DIST) / args.app
    js = stage / 'source/javascript'
    spec = json.loads((source / 'apps' / args.app / 'app.json').read_text(encoding='utf-8'))
    package_path = stage / 'source/package.json'
    package = json.loads(package_path.read_text(encoding='utf-8'))
    package['author'] = {'hexlay-custom':'hexlay','hexlay-monitor':'hexlay','namelsmissing':'NamelsMissing','cluster-plus':'chyiz'}[provider]
    if provider == 'namelsmissing':
        # README licenses this author's work GPL-3.0-only; the generic kit
        # otherwise emits UNLICENSED because app.json omits this metadata.
        package['license'] = 'GPL-3.0-only'
    package_path.write_text(json.dumps(package, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    if args.app == 'gif_home':
        # Preserve the author's required source-package widget layout.
        load('gif_widget_packaging', source / 'tools/build_gif_home.py').package_widget(stage)
    if args.app == 'dpf_monitor':
        # This author marks all drawn labels literal; translate at the canvas
        # display boundary, without changing stored settings/diagnostic data.
        shutil.copyfile(LOCAL / 'display.js', js / 'community-display.js')
        entry = js / 'app.js'
        body = entry.read_bytes()
        marker = b'    async start(ctx) {'
        if body.count(marker) != 1:
            raise ValueError('Review DPF display entry against frozen source')
        entry.write_bytes(body.replace(marker, marker + b"\n        require('./community-display')(ctx);", 1))
    if args.app == 'equalizer':
        # Localize before the author's ellipsis loop: otherwise it measures
        # Russian text but truncates the original German lookup key.
        view = js / 'view.js'
        text = view.read_text(encoding='utf-8')
        marker = "let s = String(text).replace(/ß/g, 'ss');"
        if text.count(marker) != 1:
            raise ValueError('Review Equalizer display fit against frozen source')
        view.write_text(text.replace(marker, "let s = require('./kit/i18n').t(String(text)).replace(/ß/g, 'ss');"), encoding='utf-8')
    if args.app in ('spotify', 'm_copilot'):
        entry = js / 'app.js'
        text = entry.read_text(encoding='utf-8')
        marker = "function fitText(cv, str, maxW, size, opts) {\n    str = String(str || '');"
        if text.count(marker) != 1:
            raise ValueError('Review display ellipsis against frozen source: ' + args.app)
        text = text.replace(marker, marker + "\n    if (!(opts && opts.literal)) str = require('./kit/i18n').t(str);")
        if args.app == 'spotify':
            text = load('spotify_display', LOCAL / 'spotify_display.py').preserve_content(text)
        entry.write_text(text, encoding='utf-8')
    sys.path.insert(0, str(ROOT / 'tools/auto-language'))
    import auto_language
    fonts = {'cyrillic': LOCAL / 'fonts/cyrillic-ru.json'}
    auto_language.configure_author_stage(author, args.app, spec, LOCAL / 'locales', fonts)
    # Older independent kits know CJK but do not select a Cyrillic atlas.
    # Adapt their exported font selector, leaving author font code intact.
    shutil.copyfile(LOCAL / 'fonts.js', js / 'community-fonts.js')
    entry = js / 'app.js'
    body = entry.read_bytes()
    if not body.startswith(b"'use strict';"):
        raise ValueError('Review font preload entry against frozen source')
    entry.write_bytes(body.replace(b"'use strict';", b"'use strict';\nrequire('./community-fonts');", 1))
    if args.app == 'spotify':
        shutil.copyfile(LOCAL / 'spotify-text.js', js / 'community-spotify-text.js')
        entry.write_bytes(entry.read_bytes().replace(b"require('./community-fonts');", b"require('./community-fonts');\nrequire('./community-spotify-text');", 1))
    shutil.copyfile(LOCAL / 'fonts/LICENSE-UbuntuFont.txt', js / 'LICENSE-Community-UbuntuFont.txt')
    # Keep complete license notices in the installable source package too.
    for name in ('LICENSE', 'LICENSE.MIT', 'THIRD_PARTY_NOTICES.md'):
        if (source / name).is_file():
            shutil.copyfile(source / name, stage / 'source' / name)
    auto_language.repack(stage, author.DIST)
    print('Community source build: %s %s; automatic HU language; original author logic.' % (args.app, spec['version']))


if __name__ == '__main__':
    main()
