#!/usr/bin/env node
'use strict';
/**
 * Unit & integration test suite for chyiz/mgu-kit.
 */

const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BUILD_PY = path.join(ROOT, 'tools', 'build.py');
const { checkFiles } = require(path.join(ROOT, 'tools', 'check_es2017'));
const { SafeBoot } = require(path.join(ROOT, 'runtime', 'safeboot'));
const { HmiText } = require(path.join(ROOT, 'runtime', 'hmi_text'));
const carclock = require(path.join(ROOT, 'runtime', 'carclock'));
const { createToolbarIconSetter } = require(path.join(ROOT, 'runtime', 'toolbar_icon'));
const { headUnit } = require(path.join(ROOT, 'test', 'hu_mock'));

// Minimal 1x1 valid PNG
const TINY_PNG = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489' +
    '0000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
);

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mgu-kit-test-'));
process.on('exit', () => {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
});

const tests = [];
function test(name, fn) {
    tests.push({ name, fn });
}

test('Node 8.16.2 (ES2017) syntax check passes on all runtime/*.js and tools/oapgen/gen.js', () => {
    const rtFiles = fs.readdirSync(path.join(ROOT, 'runtime'))
        .filter((f) => f.endsWith('.js'))
        .map((f) => path.join(ROOT, 'runtime', f));
    rtFiles.push(path.join(ROOT, 'tools', 'oapgen', 'gen.js'));
    const errs = checkFiles(rtFiles);
    assert.deepStrictEqual(errs, [], 'ES2017 violations:\n' + errs.join('\n'));
});

test('upstream.py verify succeeds', () => {
    const r = cp.spawnSync('python3', [path.join(ROOT, 'tools', 'upstream.py'), 'verify'], {
        cwd: ROOT,
        encoding: 'utf8',
    });
    assert.strictEqual(r.status, 0, r.stderr || r.stdout);
});

test('SafeBoot enters safe mode after 2 failed starts and resets on ok()', () => {
    const dir = fs.mkdtempSync(path.join(tmpRoot, 'safeboot-'));
    const sb1 = new SafeBoot(dir, () => 1000);
    assert.strictEqual(sb1.begin().safe, false);
    sb1.fail(new Error('boom 1'));

    const sb2 = new SafeBoot(dir, () => 2000);
    assert.strictEqual(sb2.begin().safe, false);
    sb2.fail(new Error('boom 2'));

    const sb3 = new SafeBoot(dir, () => 3000);
    const st3 = sb3.begin();
    assert.strictEqual(st3.safe, true);
    assert.strictEqual(st3.fails, 2);

    sb3.ok();
    const sb4 = new SafeBoot(dir, () => 4000);
    assert.strictEqual(sb4.begin().safe, false);
});

test('HmiText routes ASCII directly and non-ASCII via StringBundle dynamic slots', async () => {
    const writes = [];
    const bundle = { strings: {}, setStrings: (patch) => { Object.assign(bundle.strings, patch); return Promise.resolve(); } };
    const comp = {
        getStringBundle: () => bundle,
        setValue: (r, c, v, t) => { writes.push({ r, c, v, t }); return Promise.resolve(); },
    };
    const ht = new HmiText();
    await ht.set(comp, 'LBL', 0, 'Text', 'Plain ASCII');
    await ht.set(comp, 'LBL', 0, 'Text', '22\u00b0C 中文');
    assert.deepStrictEqual(writes[0], { r: 0, c: 'Text', v: 'Plain ASCII', t: 'Text' });
    assert.strictEqual(writes[1].t, 'StringId');
    assert.strictEqual(bundle.strings[writes[1].v], '22\u00b0C 中文');
});

test('carclock computes valid timezone strings', () => {
    assert.strictEqual(carclock.tzOf(-480), 'CAR8');
    assert.strictEqual(carclock.tzOf(480), 'CAR-8');
    assert.strictEqual(carclock.tzOf(330), 'CAR-5:30');
});

test('toolbar_icon updates static ResourceId cleanly', async () => {
    const calls = [];
    const fakeComp = {
        getResourceBundle: () => ({ getResourceHandle: (k) => (k === 'tab_a.png' ? 7 : null) }),
        setValue: (cell, val, type) => { calls.push({ cell, val, type }); return Promise.resolve(); },
    };
    const setter = createToolbarIconSetter({
        appId: 'demo',
        ui: { comp: () => fakeComp },
        tmpDir: path.join(tmpRoot, 'tb-icons'),
    });
    await setter.setIcon('TB_A', 'tab_a.png');
    assert.deepStrictEqual(calls[0], { cell: 'ToolbarIcon', val: 'tab_a.png', type: 'ResourceId' });
    setter.dispose();
});

test('build.py packages all container kinds (player, toolBar, popUp, overlay, listWithPreview, videoPlayer, settings, locales) & runs in hu_mock', async () => {
    const appRepo = path.join(tmpRoot, 'sample-repo');
    const adir = path.join(appRepo, 'apps', 'demo_app');
    fs.mkdirSync(path.join(adir, 'toolbar_icons'), { recursive: true });
    fs.mkdirSync(path.join(adir, 'locales'), { recursive: true });
    fs.writeFileSync(path.join(adir, 'icon.png'), TINY_PNG);
    fs.writeFileSync(path.join(adir, 'toolbar_icons', 'tb_a.png'), TINY_PNG);
    fs.writeFileSync(path.join(adir, 'locales', 'zh-CN.json'), JSON.stringify({
        rhmi: { 'Demo App': '演示应用', 'Start': '开始' },
    }));
    fs.writeFileSync(path.join(adir, 'app.json'), JSON.stringify({
        id: 'demo_app',
        title: 'Demo App',
        description: 'Synthetic test app',
        version: '0.1.0',
        startType: 'manually',
        license: 'MIT',
        vendor: 'chyiz',
        loggingId: 'OA7T',
        mguHmi: ['ID7'],
        startUpGroups: [929],
        kitModules: ['toolbar_icon', 'readonly-diag'],
        settings: [
            { key: 'enabled', label: 'Enabled', type: 'bool', default: true },
            { key: 'offset', label: 'Offset', type: 'number', steps: [-1, 0, 1], default: 0, unit: 'px' },
            { key: 'mode', label: 'Mode', type: 'choice', options: [['a', 'A'], ['b', 'B']], default: 'a' },
        ],
        screens: [
            {
                name: 'MAIN',
                kind: 'player',
                toolbar: 'MAIN_TB',
                title: 'Demo App',
                items: [
                    ['header', 'HDR', 'Start'],
                    ['tworow', 'BTN_GO', 'Start'],
                    ['separator', 'SEP_1', ''],
                ],
            },
            {
                name: 'MAIN_TB',
                kind: 'toolBar',
                parentState: 'MAIN',
                toolbarItems: [
                    { name: 'TB_A', label: 'Tab A', icon: 'tb_a.png' },
                ],
            },
            {
                name: 'BROWSE',
                kind: 'listWithPreview',
                parentState: 'MAIN',
                previewName: 'BROWSE_PREV',
                items: [['tworow', 'ROW_0', 'Clip 0', { preview: true }]],
            },
            {
                name: 'PLAY',
                kind: 'videoPlayer',
                parentState: 'BROWSE',
                toolbar: 'MAIN_TB',
            },
            {
                name: 'CONFIRM',
                kind: 'popUp',
                touchClosable: true,
                items: [['popupbutton', 'BTN_OK', 'OK']],
            },
            {
                name: 'TOAST',
                kind: 'overlay',
                timeout: 2500,
                items: [['overlaytext', 'TOAST_TXT', 'Done']],
            },
            {
                name: 'SETTINGS',
                kind: 'menu',
                settings: true,
                title: 'Settings',
                items: [],
            },
        ],
    }, null, 2));

    fs.writeFileSync(path.join(adir, 'main.js'), [
        "'use strict';",
        "var mgu = require('./kit/mgu');",
        "var roDiag = require('./kit/readonly-diag');",
        "var tb = require('./kit/toolbar_icon');",
        "mgu.run({",
        "  start: function (ctx) {",
        "    ctx.ui.text('HDR', 'Ready ' + (typeof roDiag.check) + ' ' + (typeof tb.createToolbarIconSetter));",
        "    return { stop: function () {} };",
        "  }",
        "});",
    ].join('\n') + '\n');

    // 1. Build with --omit-sdk (MGU Store format)
    cp.execFileSync('python3', [BUILD_PY, '--app-root', appRepo, '--omit-sdk', 'demo_app'], { stdio: 'pipe' });
    const tgzPath = path.join(appRepo, 'dist', 'demo_app@0.1.0.tgz');
    assert(fs.existsSync(tgzPath), 'missing built .tgz');

    const listing = cp.execFileSync('tar', ['-tzf', tgzPath], { encoding: 'utf8' }).split(/\r?\n/);
    assert(!listing.some((l) => l.includes('oap-sdk')), 'omit-sdk must not bundle oap-sdk');
    assert(listing.includes('package/javascript/kit/mgu.js'), 'missing kit/mgu.js');
    assert(listing.includes('package/javascript/kit/toolbar_icon.js'), 'missing kit/toolbar_icon.js');
    assert(listing.includes('package/javascript/kit/readonly-diag.js'), 'missing kit/readonly-diag.js');
    assert(listing.includes('package/javascript/kit/diag.js'), 'missing transitive dep kit/diag.js');
    assert(listing.includes('package/javascript/kit/condition.js'), 'missing transitive dep kit/condition.js');
    assert(listing.includes('package/rhmiData/variantGroups/Common/images/tb_a.png'), 'missing toolbar icon PNG');

    const pkg = JSON.parse(cp.execFileSync('tar', ['-xOzf', tgzPath, 'package/package.json'], { encoding: 'utf8' }));
    assert.strictEqual(pkg.name, 'demo_app');
    assert.strictEqual(pkg.mguAppStartType, 'manually');
    assert.deepStrictEqual(pkg.oapAppSettings.startUpGroups, [929]);

    const xml = cp.execFileSync('tar', ['-xOzf', tgzPath, 'package/rhmiData/uiDescriptions/ID7/application.xml'], { encoding: 'utf8' });
    assert(xml.includes('LT_State_Wide_Player'), 'missing player layout');
    assert(xml.includes('type="toolBar"'), 'missing toolBar');
    assert(xml.includes('LT_PreviewTable_1Graphic'), 'missing listWithPreview');
    assert(xml.includes('LT_State_DriveRecorder_Playback'), 'missing videoPlayer');
    assert(xml.includes('LT_State_PopupSmall'), 'missing popUp');
    assert(xml.includes('LT_State_Overlay'), 'missing overlay');

    const zh = JSON.parse(cp.execFileSync('tar', ['-xOzf', tgzPath, 'package/rhmiData/variantGroups/Common/texts/zh_CN.json'], { encoding: 'utf8' }));
    assert(Object.values(zh).includes('演示应用'), 'missing zh_CN RHMI translation');

    // Verify custom SETTINGS screen without settings:true does not append duplicate SETTINGS container
    const appRepo2 = path.join(tmpRoot, 'custom-settings-repo');
    const adir2 = path.join(appRepo2, 'apps', 'custom_set');
    fs.mkdirSync(adir2, { recursive: true });
    fs.writeFileSync(path.join(adir2, 'icon.png'), TINY_PNG);
    fs.writeFileSync(path.join(adir2, 'app.json'), JSON.stringify({
        id: 'custom_set', title: 'Custom', version: '0.1.0', loggingId: 'OA7X',
        settings: [{ key: 'k', label: 'K', type: 'bool', default: false }],
        screens: [
            { name: 'MAIN', kind: 'menu', items: [['button', 'B', 'Go']] },
            { name: 'SETTINGS', kind: 'menu', items: [['button', 'S', 'Custom']] },
        ],
    }));
    fs.writeFileSync(path.join(adir2, 'main.js'), "'use strict';\nrequire('./kit/mgu').run({ start: function () {} });\n");
    cp.execFileSync('python3', [BUILD_PY, '--app-root', appRepo2, '--omit-sdk', 'custom_set'], { stdio: 'pipe' });
    const ui2 = JSON.parse(cp.execFileSync('tar', [
        '-xOzf', path.join(appRepo2, 'dist', 'custom_set@0.1.0.tgz'),
        'package/rhmiData/uiDescriptions/ID7/uiDescription.json',
    ], { encoding: 'utf8' }));
    assert.strictEqual(Object.keys(ui2.containers).length, 2, 'must not create duplicate SETTINGS container');

    // 2. Boot staged app inside hu_mock.js
    const dataDir = fs.mkdtempSync(path.join(tmpRoot, 'hu-data-'));
    const hu = headUnit(path.join(appRepo, 'dist', 'demo_app'), { dataDir });
    hu.start();
    await new Promise((r) => setTimeout(r, 30));
    assert.strictEqual(hu.ui.comp('HDR').cells['0:Text'], 'Ready function function');
    assert.strictEqual(pkg.oapAppSettings.priority, 'PRIO_LOW', 'default priority stays PRIO_LOW');
    assert.strictEqual(pkg.oapAppSettings.backgroundPriority, 200, 'default backgroundPriority stays 200');

    // 3. Optional priority / backgroundPriority override in app.json
    const appRepo3 = path.join(tmpRoot, 'prio-app-repo');
    const adir3 = path.join(appRepo3, 'apps', 'prio_app');
    fs.mkdirSync(adir3, { recursive: true });
    fs.writeFileSync(path.join(adir3, 'icon.png'), TINY_PNG);
    fs.writeFileSync(path.join(adir3, 'app.json'), JSON.stringify({
        id: 'prio_app', title: 'Prio', version: '0.1.0', loggingId: 'OA7P',
        autostart: true, priority: 'PRIO_MEDIUM', backgroundPriority: 150,
        screens: [{ name: 'MAIN', kind: 'menu', items: [['button', 'B', 'Go']] }],
    }));
    fs.writeFileSync(path.join(adir3, 'main.js'), "'use strict';\nrequire('./kit/mgu').run({ start: function () {} });\n");
    cp.execFileSync('python3', [BUILD_PY, '--app-root', appRepo3, '--omit-sdk', 'prio_app'], { stdio: 'pipe' });
    const pkg3 = JSON.parse(cp.execFileSync('tar', [
        '-xOzf', path.join(appRepo3, 'dist', 'prio_app@0.1.0.tgz'), 'package/package.json',
    ], { encoding: 'utf8' }));
    assert.strictEqual(pkg3.oapAppSettings.priority, 'PRIO_MEDIUM');
    assert.strictEqual(pkg3.oapAppSettings.backgroundPriority, 150);
});

test('signals.js nativeTick times out stalled cold-boot setup and unblocks queue', async () => {
    const signals = require(path.join(ROOT, 'runtime', 'signals'));
    let timedOut = false;
    const stalled = signals.nativeTick(() => new Promise(() => {}), false, 40)
        .catch((err) => { timedOut = /timed out/i.test(String(err && err.message || err)); });
    const next = signals.nativeTick(() => Promise.resolve('unblocked'), false, 200);
    await stalled;
    const res = await next;
    assert.strictEqual(timedOut, true, 'stalled setup call must reject on timeout');
    assert.strictEqual(res, 'unblocked', 'subsequent setup calls must run once stalled job times out');
});

test('diag.js sleep guard uses monotonic clock immune to cold-boot wall-clock jumps', async () => {
    const { Diag } = require(path.join(ROOT, 'runtime', 'diag'));
    const handlers = {};
    const mockSignals = {
        watch: (iface, inst, h) => {
            handlers[iface] = h;
            return Promise.resolve({ shutdown: () => Promise.resolve() });
        },
        proxy: () => Promise.reject(new Error('no native someip in test')),
    };
    const d = new Diag(mockSignals, { info() {}, warn() {}, error() {} });
    await d.init();
    const realDateNow = Date.now;
    try {
        // Simulate cold-boot transition: brief USER_OFF / parked state at 2023 epoch, then +3 year RTC jump
        Date.now = () => Date.UTC(2023, 0, 18, 8, 42, 21);
        handlers['de.bmw.infotainment.lifecycle.lifecycle.Lifecycle'].powerStateDetailed(50);
        handlers['de.bmw.infrastructure.VehicleCondition'].VehicleCondition({ statusConditionVehicle: 2 });
        assert.strictEqual(d.parked(), false, 'must not be parked immediately');
        Date.now = () => Date.UTC(2026, 11, 18, 8, 42, 21);
        assert.strictEqual(d.parked(), false, '3-year wall-clock RTC jump must NEVER falsely trip parked()');
    } finally {
        Date.now = realDateNow;
    }
});

(async () => {
    let passed = 0;
    for (const t of tests) {
        await t.fn();
        passed++;
        console.log('ok   ' + t.name);
    }
    console.log(`${passed}/${passed} passed`);
})().catch((err) => {
    console.error(err && err.stack || err);
    process.exit(1);
});
