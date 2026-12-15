"""Build official sources with automatic HU language or a fixed Russian locale."""
from pathlib import Path
import argparse,json,sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'kit/tools'))
import build as official
import localize

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('app')
    parser.add_argument('--language',choices=['auto','ru'],default='auto')
    parser.add_argument('--preview-only',action='store_true')
    parser.add_argument('--sdk',default=str(ROOT/'oap-sdk'))
    parser.add_argument('--dist',default=str(ROOT/'dist'))
    args=parser.parse_args()
    if args.app == 'dtc_scanner':
        required = ('apps/dtc_scanner/dtc_db.pack', 'kit/localization/diagnostic-full.ru.json',
                    'kit/localization/diagnostic-full.zh-CN.json')
        for asset in required:
            if not (ROOT/asset).is_file():
                raise SystemExit('Missing ' + asset + '. Refresh this source and retry with the latest MGU Updater.')
    # The source catalog requires x.y.z and the exact dist/<id>@<version>.tgz path.
    # Translation, application code, runtime and RHMI generation remain upstream's.
    localize.package_version=lambda version,language:version
    official.SDK=args.sdk
    official.DIST=args.dist
    if args.language == 'auto':
        # The catalog's multilingual overlay owns language subscriptions and
        # complete RU/EN/KO/ZH resources. Do not initialize a second, partial
        # author HMI locale table before applying that overlay to the stage.
        official.discover_hmi_locales=lambda:{}
    official.build(args.app,'en' if args.language == 'auto' else 'ru',preview_only=args.preview_only)
    if args.language == 'auto':
        sys.path.insert(0,str(ROOT/'tools/auto-language'))
        import auto_language
        spec=json.loads((ROOT/'apps'/args.app/'app.json').read_text(encoding='utf-8'))
        auto_language.configure_author_stage(official,args.app,spec)

if __name__=='__main__':main()
