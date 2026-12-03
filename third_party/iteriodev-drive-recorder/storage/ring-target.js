'use strict';
/*
MIT License

Copyright (c) 2026 BMWDriveCam contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
const fs = require('fs');
const path = require('path');

const mounts = () => parseMounts(fs.readFileSync('/proc/self/mountinfo', 'utf8'));
const unescapePath = (s) => s.replace(/\\([0-7]{3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
function parseMounts(text) {
    return text.trim().split('\n').map((line) => {
        const parts = line.split(' - ');
        if (parts.length !== 2) return null;
        const m = parts[0].split(' '), dev = parts[1].split(' ');
        return { id: m[0], device: m[2], mount: unescapePath(m[4]), writable: m[5].split(',').indexOf('rw') >= 0,
            type: dev[0], source: unescapePath(dev[1]) };
    }).filter(Boolean);
}
function usb(list) {
    return list.filter((m) => /^\/dev\/sd[a-z]+\d*$/.test(m.source) && /^\/media\/[^/]+$/.test(m.mount) &&
        /^(vfat|msdos|texfat|exfat|tntfs|ntfs|fuseblk|ext[234])$/.test(m.type));
}
// Adapted from Hexphase/BimmerVision v0.2.87, recorder/files/usb.js (MIT).
// The USB transport in sysfs distinguishes an actual removable device from an
// internal SCSI disk also named /dev/sd*. Keep its identity through every write.
function physicalUsb(device, io) {
    try {
        const real = io.realpathSync(device), st = io.statSync(real);
        if (!st.isBlockDevice()) return null;
        const sys = io.realpathSync('/sys/class/block/' + path.basename(real));
        return /\/usb[0-9]+\//.test(sys) ? [real, st.rdev, sys].join(':') : null;
    } catch (_) { return null; }
}
function eligibleUsb(list, io) {
    const sticks = usb(list);
    if (sticks.length !== 1 || !/^(vfat|msdos|exfat|texfat)$/.test(sticks[0].type)) return false;
    return !!physicalUsb(sticks[0].source, io);
}
function singleUsb() { try { return eligibleUsb(mounts(), fs); } catch (_) { return false; } }
module.exports = { singleUsb, parseMounts, eligibleUsb, physicalUsb };
