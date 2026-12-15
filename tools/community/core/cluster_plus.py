"""Russian UI for the independent Cluster+ builder. Only its temporary input is changed."""
from pathlib import Path
import json
import os
import shutil
import tempfile

LOCAL = Path(__file__).resolve().parent
APP = 'cluster_metrics'


def write(path, text):
    with path.open('w', encoding='utf-8', newline='\n') as out:
        out.write(text)


def replace(path, changes):
    body = path.read_text(encoding='utf-8')
    for old, new, count in changes:
        if body.count(old) != count:
            raise ValueError('Check Cluster+ display adapter: %s (%s)' % (path.name, old[:40]))
        body = body.replace(old, new)
    write(path, body)


def localize(app):
    spec = json.loads((app / 'app.json').read_text(encoding='utf-8'))
    setting, = [e for e in spec['settings'] if e['key'] == 'language']
    if setting['default'] != 'auto' or any(e[0] == 'ru' for e in setting['options']):
        raise ValueError('Check Cluster+ language menu')
    setting['options'].append(['ru', 'Russian'])
    write(app / 'app.json', json.dumps(spec, ensure_ascii=False, indent=2) + '\n')
    shutil.copyfile(LOCAL / 'cluster-ru.json', app / 'locales/ru.json')
    for locale, name in [('es', 'Ruso'), ('zh-CN', '俄语')]:
        path = app / ('locales/' + locale + '.json')
        words = json.loads(path.read_text(encoding='utf-8'))
        words['rhmi']['Russian'] = name
        write(path, json.dumps(words, ensure_ascii=False, indent=2) + '\n')
    replace(app / 'i18n.js', [
        ("['en', 'es', 'zh-CN']", "['en', 'es', 'zh-CN', 'ru']", 1),
        ("en: 'English',", "en: 'English',\n    ru: 'Russian',", 1),
        ("sdkFile: 'ru_RU', appLang: 'en'", "sdkFile: 'ru_RU', appLang: 'ru'", 1),
        ("if (prefix === 'es')", "if (prefix === 'ru') return { raw: rawStr, enumName: 'RUSSISCH', locale: rawStr, sdkFile: 'ru_RU', appLang: 'ru', valid: true };\n    if (prefix === 'es')", 1),
        ("if (s === 'es' ||", "if (s === 'ru' || s === 'ru-ru') return 'ru';\n    if (s === 'es' ||", 2),
    ])
    # The upstream vector adapter forwards Russian strings to the bitmap
    # fallback. Its self-contained runtime has an empty default provider.
    replace(app / 'lib/fonts.js', [
        ('get(name, size, text) {', "get(name, size, text) {\n        if (name === 'cyrillic') return require('./cluster-fonts')(size);", 1)
    ])
    shutil.copyfile(LOCAL / 'cluster-fonts.js', app / 'lib/cluster-fonts.js')
    shutil.copyfile(LOCAL / 'fonts/cyrillic-ru.json', app / 'lib/cyrillic-ru.json')
    shutil.copyfile(LOCAL / 'fonts/LICENSE-UbuntuFont.txt', app / 'lib/LICENSE-UbuntuFont.txt')
    return spec['version']


def build(author, source, sdk, dist):
    dist.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='cluster-', dir=str(dist)) as tmp:
        root = Path(tmp)
        app = root / 'apps' / APP
        shutil.copytree(str(source / 'apps' / APP), str(app))
        shutil.copyfile(source / 'LICENSE', root / 'LICENSE')
        shutil.copytree(str(source / 'notices'), str(app / 'lib/notices'))
        version = localize(app)
        omit_sdk = os.environ.get('OAP_OMIT_SDK') == '1'
        if not omit_sdk:
            (root / 'oap-sdk').mkdir()
            for item in ('index.js', 'package.json'):
                shutil.copyfile(sdk / item, root / 'oap-sdk' / item)
        # Keep the author's fit_to_unit, UUIDs, autostart and package layout.
        author.build_app(str(root), APP, omit_sdk=omit_sdk)
        built = root / 'dist'
        for suffix in ('tgz', 'mgu'):
            name = APP + '@' + version + '.' + suffix
            if suffix == 'tgz' or (built / name).is_file():
                os.replace(str(built / name), str(dist / name))
        if (built / APP).is_dir():
            target = dist / APP
            if target.is_dir():
                if target.resolve() != dist / APP:
                    raise ValueError('Cluster+ stage must be inside dist')
                os.replace(str(target), str(root / 'previous-stage'))
            os.replace(str(built / APP), str(target))
