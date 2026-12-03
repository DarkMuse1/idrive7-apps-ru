"""Package Evan's release with the catalog's display-language overlay and the head unit's SDK."""
import argparse
import gzip
import os
from pathlib import Path
import shutil
import sys
import tarfile
import tempfile

APP = Path(__file__).resolve().parent
ROOT = APP.parents[1]
sys.path.insert(0, str(ROOT / 'tools/auto-language'))
import auto_language as locale


def build(sdk, dist):
    spec = locale.read_json(APP / 'app.json')
    with tempfile.TemporaryDirectory(prefix='exhaust-flap-') as tmp:
        stage = Path(tmp)
        package = stage / 'source'
        shutil.copytree(str(APP / 'upstream'), str(package))
        sdk_dest = package / 'node_modules/oap-sdk'
        sdk_dest.mkdir(parents=True, exist_ok=True)
        for name in ('index.js', 'package.json'):
            shutil.copyfile(str(sdk / name), str(sdk_dest / name))
        shutil.copyfile(str(APP / 'LICENSE'), str(package / 'LICENSE'))
        shutil.copyfile(str(APP / 'SOURCE'), str(package / 'SOURCE'))
        words = locale.read_json(APP / 'ru.json')
        bundle = package / 'rhmiData/variantGroups/Common/texts/en_GB.json'
        russian = {key: words.get(value, value) for key, value in locale.read_json(bundle).items()}
        languages = {'en': {}, 'ru': words, 'zh-CN': locale.read_json(package / 'javascript/kit/locales/zh-CN.json')}
        locale.apply(stage, spec, languages, {'ru': russian})
        manifest = locale.read_json(package / 'package.json')
        manifest['mguAppStartType'] = 'autostart'
        manifest['mguHmi'] = spec['mguHmi']
        locale.write_json(package / 'package.json', manifest)
        dist.mkdir(parents=True, exist_ok=True)
        filename = spec['id'] + '@' + spec['version'] + '.tgz'
        with tempfile.NamedTemporaryFile(dir=str(dist), delete=False) as pending:
            temp_name = pending.name
        try:
            def normal(member):
                member.mtime = member.uid = member.gid = 0
                member.uname = member.gname = ''
                member.mode = 0o755 if member.isdir() else 0o644
                return member
            with open(temp_name, 'wb') as stream, gzip.GzipFile(filename='', mode='wb', fileobj=stream, mtime=0) as zipped:
                with tarfile.open(fileobj=zipped, mode='w') as archive:
                    archive.add(str(package), arcname='package', filter=normal)
            os.replace(temp_name, str(dist / filename))
        finally:
            if os.path.exists(temp_name):
                os.remove(temp_name)
        print(dist / filename)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sdk', type=Path, default=ROOT / 'oap-sdk')
    parser.add_argument('--dist', type=Path, default=ROOT / 'dist')
    args = parser.parse_args()
    build(args.sdk, args.dist)
