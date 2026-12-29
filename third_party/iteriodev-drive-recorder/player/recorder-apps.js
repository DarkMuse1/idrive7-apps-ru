'use strict';

// App identity comes only from the shared native resolver. This adapter adds
// settings/flag handling for the shell helpers; it does not scan OAP packages.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

function discovered(binary) {
    const apps = JSON.parse(cp.execFileSync(binary, ['list'], {
        encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024
    }));
    if (!Array.isArray(apps)) throw new Error('discovery did not return an app list');
    apps.forEach((app) => {
        // These are output-format checks, not another app-identity policy.
        if (!app || typeof app.appId !== 'string' || !/^[A-Za-z0-9._-]+$/.test(app.appId) ||
            !Number.isInteger(app.uid) || app.uid < 1 || typeof app.home !== 'string' ||
            /[\r\n\t]/.test(app.home)) throw new Error('invalid discovery row');
    });
    return apps;
}

function autostart(apps, io) {
    io = io || fs;
    const candidates = [];
    let unreadable = 0;
    apps.forEach((app) => {
        let settings = {};
        try { settings = JSON.parse(io.readFileSync(path.join(app.home, 'data', 'driverec.json'), 'utf8')); }
        catch (e) {
            // A new installation has no settings yet, as in the author's helper.
            // A temporarily incomplete/unreadable file is tried again, not treated
            // as permission to start another copy whose preference is unknown.
            if (e.code !== 'ENOENT') { unreadable += 1; return; }
        }
        if (settings && settings.autoCam === false) return;
        candidates.push({ app, explicit: !!(settings && settings.autoCam === true) });
    });
    // Our deliberate policy: the native player has one active control client.
    // Start at most one enabled copy: our storage-capable package first, then an
    // explicit autoCam:true, then a stable identity order. Never edit preferences.
    candidates.sort((a, b) => Number(!!b.app.storageCapable) - Number(!!a.app.storageCapable) ||
        Number(b.explicit) - Number(a.explicit) ||
        (a.app.appId < b.app.appId ? -1 : a.app.appId > b.app.appId ? 1 : a.app.uid - b.app.uid));
    return { app: candidates.length ? candidates[0].app : null, retry: !apps.length || unreadable > 0 };
}

function usbWanted(apps, flagDir, now, io) {
    io = io || fs;
    const uids = new Set(apps.map((app) => app.uid));
    const flags = Array.from(uids).map((uid) => ({ file: 'oap-driverecorder-usb-' + uid, uid }));
    // Author's existing app still writes the unsuffixed flag. Accept it only
    // while its owner is a currently registered recorder returned by discovery.
    flags.push({ file: 'oap-driverecorder-usb', uid: null });
    return flags.some((flag) => {
        try {
            const st = io.lstatSync(path.join(flagDir, flag.file));
            if (!st.isFile() || st.isSymbolicLink() || !uids.has(st.uid) ||
                (flag.uid !== null && st.uid !== flag.uid)) return false;
            const age = now - st.mtime.getTime();
            return age >= 0 && age < 20000;
        } catch (e) { return false; }
    });
}

function main() {
    const apps = discovered(process.env.DR_DISCOVERY || path.join(__dirname, 'recorder-discovery'));
    switch (process.argv[2]) {
        case 'autostart': {
            const result = autostart(apps);
            if (result.app) process.stdout.write(result.app.appId + '\n');
            else process.exitCode = result.retry ? 4 : 3;
            break;
        }
        case 'usb-wanted':
            process.exitCode = usbWanted(apps, process.env.DR_USB_FLAGS || '/dev/shm', Date.now()) ? 0 : 1;
            break;
        case 'list':
            apps.forEach((app) => process.stdout.write([app.appId, app.uid, app.home].join('\t') + '\n'));
            break;
        default: throw new Error('expected autostart, usb-wanted or list');
    }
}

if (require.main === module) {
    try { main(); }
    catch (e) { process.stderr.write('recorder discovery: ' + e.message + '\n'); process.exitCode = 2; }
}
module.exports = { discovered, autostart, usbWanted };
