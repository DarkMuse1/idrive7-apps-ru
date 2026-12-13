"""Regenerate SDK-free localized M Arcade unit source. Original upstream stays unchanged."""
from pathlib import Path
import json, shutil, hashlib, difflib

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]
SRC=ROOT/'third_party/community/utility/arcade/apps/iabadia_m_arcade'
OUT=HERE/'arcade-package'
def write(path,body):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(body,encoding='utf-8',newline='\n')
def main():
    mf=json.loads((SRC/'mgu-app.json').read_text(encoding='utf-8'))
    for folder in ('package-src',mf['tree']):
        shutil.copytree(SRC/folder,OUT/folder,dirs_exist_ok=True)
    (OUT/'assets').mkdir(parents=True,exist_ok=True)
    shutil.copyfile(SRC/'assets/icon.png',OUT/'assets/icon.png')
    for name in ('LICENSE','LICENSE-kit.txt','LICENSE-Inter.txt','README.md'):
        if (SRC/name).exists(): shutil.copyfile(SRC/name,OUT/name)
    js=OUT/'package-src'
    original=(js/'app.js').read_text(encoding='utf-8')
    body=original.replace("const STATE = 'ST_OnlineApps_MArcade';", "const utilityLanguage = require('./utility_language.js');\nconst STATE = 'ST_OnlineApps_MArcade';",1)
    marker="        this.gpu = new RenderClient('iabadia_m_arcade', logger, {"
    assert body.count(marker)==1
    body=body.replace(marker,"        utilityLanguage.install(() => this.render(), logger);\n"+marker,1)
    marker="        this.on('shutdown', () => this.shutdown());"
    assert body.count(marker)==1
    body=body.replace(marker,"        this.on('shutdown', () => { utilityLanguage.shutdown(); this.shutdown(); });",1)
    # Translate native status strings as well as canvas labels.
    marker='    status(text) {'
    assert body.count(marker)==1
    body=body.replace(marker,marker+'\n        text = utilityLanguage.t(text);',1)
    write(js/'app.js',body)
    write(OUT/'DISPLAY-OVERLAY.diff',''.join(difflib.unified_diff(original.splitlines(True),body.splitlines(True),fromfile='upstream/package-src/app.js',tofile='localized/package-src/app.js')))
    shutil.copyfile(HERE/'arcade-language.js',js/'utility_language.js')
    signals=(ROOT/'third_party/community/utility/aref/kit/runtime/signals.js').read_text(encoding='utf-8')
    signals=signals.replace("path.resolve(__dirname, '..', '..', '..')", "path.resolve(__dirname, '..', '..')",1)
    signals=signals.replace("path.join(__dirname, '..', '..', 'someipdefs')", "path.join(__dirname, '..', 'someipdefs')",1)
    # someip is the head unit's native binding, not a donor SDK module. Leave it
    # resolved by the bundle's host require (the unit linker resolves static app
    # and SDK dependencies only). The original try/catch remains fail-soft.
    signals=signals.replace("let someip = null;", "const nativeRequire = require; // native HU binding, outside the JS donor bundle\nlet someip = null;",1)
    signals=signals.replace("require('someip')", "nativeRequire('someip')",1)
    write(js/'utility_signals.js',signals)
    shutil.copyfile(ROOT/'third_party/community/utility/aref/LICENSE',OUT/mf['tree']/'LICENSE-signals-MIT.txt')
    dictionary=json.loads((HERE/'locales/ru.json').read_text(encoding='utf-8'))
    write(js/'utility_words.js',"'use strict';\nmodule.exports = "+json.dumps(dictionary,ensure_ascii=False,separators=(',',':'))+';\n')
    font=ROOT/'tools/source-apps/localization/assets/bimmer-kit/cyrillic-ru.json'
    write(js/'utility_cyrillic.js',"'use strict';\nmodule.exports = "+font.read_text(encoding='utf-8')+';\n')
    shutil.copyfile(HERE/'fonts/LICENSE-UbuntuFont.txt',OUT/mf['tree']/'LICENSE-UbuntuFont.txt')
    shutil.copyfile(HERE/'NOTICE.txt',OUT/mf['tree']/'UTILITY-NOTICE.txt')
    for name in ('utility_language.js','utility_signals.js','utility_words.js','utility_cyrillic.js'):
        mf['modules'].append('package-src/'+name)
    write(OUT/'mgu-app.json',json.dumps(mf,ensure_ascii=False,indent=2)+'\n')
    manifest=OUT/mf['tree']/'manifest.json'
    m=json.loads(manifest.read_text(encoding='utf-8'))
    for name,instance in [('de.bmw.infotainment.hmi.hmicontext.HMIContext','HMI_CID'),('de.bmw.infotainment.hmi.hmicontext2.HMIContext2','1')]:
        m['proxies'][name]={'instances':instance,'attributes':{'currentDisplayLanguage':'rs'}}
    write(manifest,json.dumps(m,indent=2)+'\n')
    package=OUT/mf['tree']/'package.json'
    m=json.loads(package.read_text(encoding='utf-8'))
    m['files'].extend(['LICENSE-signals-MIT.txt','LICENSE-UbuntuFont.txt','UTILITY-NOTICE.txt'])
    write(package,json.dumps(m,indent=2)+'\n')
    print('M Arcade SDK-free unit source prepared,',len(mf['modules']),'modules')
if __name__=='__main__': main()
