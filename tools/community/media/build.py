#!/usr/bin/env python3
"""Reproducible, display-only overlays over hash-pinned upstream MGU app packages.

No target executable, SDK, installation script or network service is executed.
Run from any directory: python tools/community/media/build.py --cache PATH.
Tools remain the author's exact archives referenced by the generated schema-2 catalog.
"""
import argparse, copy, gzip, hashlib, importlib.util, io, json, pathlib, re, shutil, subprocess, tarfile, tempfile

HERE=pathlib.Path(__file__).resolve().parent
ROOT=HERE.parents[2]
DEST=ROOT/'third_party/community/media'
LOCK=DEST/'source-lock.json'
RAW='https://raw.githubusercontent.com/DarkMuse1/idrive7-apps-ru/v1.10.0/'

def read(p): return json.loads(pathlib.Path(p).read_text('utf-8-sig'))
def write(p,v):
    p=pathlib.Path(p);p.parent.mkdir(parents=True,exist_ok=True)
    p.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n','utf-8')
def digest(b):return hashlib.sha256(b).hexdigest()
def members(blob):
    result={}
    with tarfile.open(fileobj=io.BytesIO(blob),mode='r:gz') as t:
        for item in t.getmembers():
            path=pathlib.PurePosixPath(item.name)
            if path.is_absolute() or '..' in path.parts or '\\' in item.name or ':' in item.name:
                raise ValueError('Unsafe archive path '+item.name)
            if item.issym() or item.islnk():raise ValueError('Unexpected app archive link '+item.name)
            if not item.isfile():continue
            if any(part=='node_modules' or part=='oap-sdk' for part in path.parts):
                raise ValueError('SDK or bundled dependencies require explicit review: '+item.name)
            if item.name in result:raise ValueError('Duplicate archive entry '+item.name)
            result[item.name]=(t.extractfile(item).read(),item.mode)
    return result
def pack(files):
    out=io.BytesIO()
    with gzip.GzipFile(fileobj=out,mode='wb',mtime=0,filename='') as gz:
        with tarfile.open(fileobj=gz,mode='w',format=tarfile.PAX_FORMAT) as t:
            for name,(data,mode) in sorted(files.items()):
                info=tarfile.TarInfo(name);info.size=len(data);info.mode=mode;info.mtime=0
                info.uid=info.gid=0;info.uname=info.gname='root'
                t.addfile(info,io.BytesIO(data))
    return out.getvalue()
def replace_once(text,old,new):
    if text.count(old)!=1:raise ValueError('Upstream changed: '+old[:90])
    return text.replace(old,new,1)
def translator(words,value):return words.get(value,value)
def json_bytes(v):return (json.dumps(v,ensure_ascii=False,indent=2)+'\n').encode()

def localize_kit(spec,files,words,work):
    key=next(n for n in files if n.endswith('javascript/app.js'))
    prefix=key[:-len('javascript/app.js')]
    stage=work/spec['id'];source=stage/'source'
    extras={}
    for name,(data,mode) in files.items():
        if not name.startswith(prefix):
            if pathlib.PurePosixPath(name).name.startswith('._'):
                extras[name]=(data,mode);continue
            raise ValueError('Unexpected app root '+name)
        dest=source/name[len(prefix):];dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(data)
    js=source/'javascript'; kit=js/'kit'
    tables=source/'rhmiData/variantGroups/Common/texts'
    en=read(tables/'en_GB.json');ru={k:translator(words,v) for k,v in en.items()}
    if spec['id']=='jap_ridetube':
        # This current author release already supplies Auto/English/Russian/Chinese.
        # Keep its own language selector, font atlases and runtime entirely intact.
        own=read(kit/'locales/ru.json');own.update(words);write(kit/'locales/ru.json',own)
        ru={k:own.get(v,v) for k,v in en.items()};write(tables/'ru_RU.json',ru)
    elif spec['id']=='mgu_browser':
        # Native BrowserLocale follows CurrentVehicleUnits; intercept display text only.
        write(js/'media-browser-ru.json',words)
        shutil.copyfile(HERE/'browser-locale.js',js/'media-browser-locale.js')
        app=(js/'app.js').read_text('utf-8')
        app=replace_once(app,"'use strict';","'use strict';\nrequire('./media-browser-locale').install();")
        (js/'app.js').write_text(app,'utf-8');write(tables/'ru_RU.json',ru)
    else:
        module_path=ROOT/'tools/auto-language/auto_language.py'
        modspec=importlib.util.spec_from_file_location('media_auto_language',module_path)
        auto=importlib.util.module_from_spec(modspec);modspec.loader.exec_module(auto)
        auto.apply(stage,spec=spec,strings_by_language={'en':{},'ru':words},rhmi_strings={'en':en,'ru':ru},default_language='en')
        # Literal labels used by the author canvas need the same display translation.
        shutil.copyfile(HERE/'literal-labels.js',js/'media-literal-labels.js')
        app=(js/'app.js').read_text('utf-8')
        app=replace_once(app,"require('./auto-language').install();","require('./auto-language').install();\nrequire('./media-literal-labels').install();")
        (js/'app.js').write_text(app,'utf-8')
        if spec['id']=='jap_moonride':
            view=(js/'view.js').read_text('utf-8')
            for name in ('fit','wrap2','wrap'):
                marker='function '+name+'(cv, s, '
                start=view.index(marker);end=view.index('{',start)+1
                view=view[:end]+"\n    s = require('./kit/i18n').t(s);"+view[end:]
            (js/'view.js').write_text(view,'utf-8')
    if spec['id']!='jap_ridetube':
        for family in ('label','bold'):
            font=ROOT/'tools/source-apps/localization/assets/cluster-kit'/f'{family}.json'
            shutil.copyfile(font,kit/'fonts'/f'{family}.json')
        shutil.copyfile(ROOT/'tools/source-apps/localization/fonts/OFL-NotoSans.txt',source/'OFL-NotoSans.txt')
    if not (source/'LICENSE').exists():
        license_file=DEST/'licenses'/spec['repo'].replace('/','--')/'LICENSE'
        if license_file.exists():shutil.copyfile(license_file,source/'LICENSE')
    notice={'upstream':spec['sourceUrl'],'upstreamArtifactSha256':spec['artifact']['sha256'],
            'scope':'Russian display strings and fonts; author operation, consent, driving guards and service protocols retained.',
            'translationAuthor':'DarkMuse1 / Easy Bimmer community translation','sourceVersion':spec['version']}
    write(source/'EASY-BIMMER-TRANSLATION.json',notice)
    result=dict(extras)
    for path in source.rglob('*'):
        if not path.is_file():continue
        name=prefix+path.relative_to(source).as_posix()
        result[name]=(path.read_bytes(),files.get(name,(b'',0o644))[1])
    return result

def localize_waze(spec,files,words):
    result=copy.deepcopy(files);meta=read_bytes(result['mgu-app.json'][0]);prefix=meta['tree']+'/'
    ui_path=prefix+'rhmiData/uiDescriptions/ID7/uiDescription.json'
    ui=read_bytes(result[ui_path][0]);en_path=prefix+'rhmiData/variantGroups/Common/texts/en_GB.json'
    en=read_bytes(result[en_path][0]);ru=dict(en);static=0
    def convert(node):
        nonlocal static
        if isinstance(node,dict):
            if node.get('type')=='Text' and isinstance(node.get('value'),str) and node['value']:
                key='SID_MEDIA_STATIC_%03d'%static;static+=1
                val=node['value'];en[key]=val;ru[key]=words.get(val,val);node['value']=key;node['type']='StringId'
            else:
                for v in node.values():convert(v)
        elif isinstance(node,list):
            for v in node:convert(v)
    convert(ui)
    for i in range(256):en['SID_MEDIA_DYNAMIC_%04d'%i]=ru['SID_MEDIA_DYNAMIC_%04d'%i]=''
    for k,v in list(ru.items()):ru[k]=words.get(v,v)
    result[ui_path]=(json_bytes(ui),0o644);result[en_path]=(json_bytes(en),0o644)
    result[prefix+'rhmiData/variantGroups/Common/texts/ru_RU.json']=(json_bytes(ru),0o644)
    helper=(HERE/'waze-locale.js').read_text('utf-8').replace('/* DICTIONARY */ {}',json.dumps(words,ensure_ascii=False))
    result['src/media-locale.js']=(helper.encode(),0o644);meta['modules'].append('src/media-locale.js')
    result['mgu-app.json']=(json_bytes(meta),result['mgu-app.json'][1])
    name='src/jap_waze_cluster.js';text=result[name][0].decode()
    text=replace_once(text,"Promise.resolve(this._components[name].setValue(0, 'Text', text, 'Text'))","Promise.resolve(require('./media-locale').set(this, this._components[name], name, text))")
    text=replace_once(text,"this._components[POP_TEXT].setValue(0, 'Text', POP_MESSAGE, 'Text')","require('./media-locale').set(this, this._components[POP_TEXT], POP_TEXT, POP_MESSAGE)")
    result[name]=(text.encode(),result[name][1])
    result[prefix+'EASY-BIMMER-TRANSLATION.json']=(json_bytes({'source':spec['sourceUrl'],'scope':'display labels and Unicode StringBundle transport only','upstreamArtifactSha256':spec['artifact']['sha256']}),0o644)
    return result
def read_bytes(data):return json.loads(data.decode('utf-8-sig'))

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--cache',type=pathlib.Path,required=True);ap.add_argument('--fetch',action='store_true');ap.add_argument('--output',type=pathlib.Path);args=ap.parse_args()
    lock=read(LOCK);components=[];audit=[];out=args.output or DEST/'packages';out.mkdir(parents=True,exist_ok=True)
    basewords=read(HERE/'locales/ru.json');browser=read(HERE/'locales/browser-ru.json');labels=read(HERE/'catalog-ru.json')
    with tempfile.TemporaryDirectory(prefix='easy-bimmer-media-') as tmp:
        for original in lock['components']:
            spec=copy.deepcopy(original);pin=spec['artifact'];path=args.cache/pin['name']
            if not path.exists() and args.fetch:
                path.parent.mkdir(parents=True,exist_ok=True)
                subprocess.run(['curl.exe' if shutil.which('curl.exe') else 'curl','-fsSL','--retry','2','--max-time','240',pin['url'],'-o',str(path)],check=True)
            blob=path.read_bytes()
            if len(blob)!=pin['size'] or digest(blob)!=pin['sha256']:raise ValueError('Upstream checksum/size mismatch: '+spec['id'])
            entry={k:v for k,v in spec.items() if k not in ('repo','sourceCommit','sourceUrl','icon','iconSha256')}
            entry.update(labels[spec['id']]);entry['artifact'].pop('upstreamApiUrl',None)
            if spec['id']=='apm_airplay':entry['requires']['mgu-render']='0.6.11'
            if spec['id']=='marku_rutube':entry['requires']['jap-ridetube-d']='0.4.7'
            if spec['kind']=='app':
                src=members(blob);words=browser if spec['id']=='mgu_browser' else basewords
                localized=localize_waze(spec,src,words) if spec['id']=='jap_waze_cluster' else localize_kit(spec,src,words,pathlib.Path(tmp))
                final=pack(localized);target=out/pin['name'];target.write_bytes(final)
                changed=[n for n in sorted(localized) if n not in src or localized[n][0]!=src[n][0]]
                removed=[n for n in src if n not in localized]
                if removed:raise ValueError('Author file removed: '+str(removed))
                entry['artifact']={'name':pin['name'],'size':len(final),'sha256':digest(final),'url':RAW+'third_party/community/media/packages/'+pin['name']}
                audit.append({'id':spec['id'],'upstreamSha256':pin['sha256'],'sha256':digest(final),'size':len(final),'changedFiles':changed,'removedFiles':removed,'authorFiles':len(src),'packagedFiles':len(localized)})
            components.append(entry)
    write(DEST/'catalog.json',{'schema':2,'title':'Дополнительные медиа — Easy Bimmer','version':'1.10.0','components':components})
    write(DEST/'build-audit.json',{'schema':1,'apps':audit,'targetBinariesExecuted':False})
    print(json.dumps({'apps':len(audit),'tools':len(components)-len(audit),'appPackageBytes':sum(a['size'] for a in audit)},ensure_ascii=False))

if __name__=='__main__':main()
