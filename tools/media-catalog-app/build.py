"""Build the media catalog helper UI with the existing kit and automatic language.
The normal source build runs on the head unit, retaining fit_to_unit and its SDK.
"""
from pathlib import Path
import argparse,json,shutil,sys
ROOT=Path(__file__).resolve().parents[2]
HERE=Path(__file__).resolve().parent
APP='easy_bimmer_media'
sys.path.insert(0,str(ROOT/'kit/tools'))
import build as author
import localize

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--sdk',default=str(ROOT/'oap-sdk'))
    p.add_argument('--dist',default=str(ROOT/'dist'))
    a=p.parse_args()
    localize.package_version=lambda version,language:version
    author.SDK=a.sdk;author.DIST=a.dist;author.discover_hmi_locales=lambda:{}
    author.build(APP,'en')
    spec=json.loads((ROOT/'apps'/APP/'app.json').read_text(encoding='utf-8'))
    sys.path.insert(0,str(ROOT/'tools/auto-language'))
    import auto_language
    auto_language.configure_author_stage(author,APP,spec,HERE/'locales')
    source=Path(author.DIST)/APP/'source'
    licenses=source/'licenses';licenses.mkdir(exist_ok=True)
    for f in [ROOT/'LICENSE',ROOT/'apps'/APP/'LICENSE',HERE/'LICENSE-UbuntuFont.txt']:
        name='LICENSE-Easy-Bimmer.txt' if f.parent.name==APP else f.name
        shutil.copyfile(f,licenses/name)
    for f in (ROOT/'kit/localization/fonts').glob('*.txt'):shutil.copyfile(f,licenses/f.name)
    auto_language.repack(source.parent,author.DIST)

if __name__=='__main__':main()
