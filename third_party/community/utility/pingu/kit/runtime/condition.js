'use strict';
/**
 * condition.js - the car's own state and the head unit's power mode, for the diagnostic link's sleep guard
 * (kit/runtime/diag.js) and for apps. Adapted from cauliflowermossgrape/idrive7-apps 91a8036 (MIT, kit/LICENSE).
 *
 * The car's state, de.bmw.infrastructure.VehicleCondition statusConditionVehicle:
 *   1-3   parked: PARKEN_BN_NIO, PARKEN_BN_IO, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG (locked and left, nobody in it)
 *   5     WOHNEN (someone in the car, the ignition off)      7  PRUEFEN_ANALYSE_DIAGNOSE (ignition on)
 *   8     FAHRBEREITSCHAFT_HERSTELLEN (starting)  10  FAHREN (ready to drive)  12  FAHRBEREITSCHAFT_BEENDEN (switching off)
 * The car sends it twice, VehicleCondition and vehicleConditionNoCrc, and some cars only the copy without a CRC.
 * Without the state field a value names the partial networks it keeps awake instead (KOM_PARKEN... = 1-3, no
 * communication = parked); strict ignores that guess. Apps that use the guard declare both fields "_optional".
 *
 *   watchCondition(signals, log, (n) => ..., { strict: true })   // n: 1..12, on each change; resolves to the watch or null
 *
 * The head unit's power mode, de.bmw.infotainment.lifecycle.lifecycle.Lifecycle powerStateDetailed, instance Front
 * (declared for every app by kit/tools/build.py PLATFORM_PROXIES): on for someone (FULL_ON_USER_ON, the welcome and
 * goodbye screens ...) or off and on its way to sleep (every *_USER_OFF mode, sleep delay, power down, sleep).
 *
 *   watchPower(signals, log, (on, raw) => ...)   // on: true / false, on each change; 255 or unknown: no call
 *
 * Neither watcher ever throws; each resolves to the subscription or null.
 */
const CONDITIONS = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5,
    PRUEFEN_ANALYSE_DIAGNOSE: 7, FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };
const IFACE = 'de.bmw.infrastructure.VehicleCondition';
const FIELDS = ['VehicleCondition', 'vehicleConditionNoCrc'];

const conditionOf = (x) => { const n = typeof x === 'number' ? x : CONDITIONS[x]; return n >= 1 && n <= 12 ? n : undefined; };

/** a VehicleCondition value (either copy) -> 1..12, or undefined; strict: the state field only */
function fromValue(v, strict) {
    const n = conditionOf(v && v.statusConditionVehicle);
    if (n !== undefined || strict) return n;
    const p = v && v.controlBasePartialNetworks;
    if (p === 0 || p === 'KEINE_KOMMUNIKATION') return 1;
    return conditionOf(typeof p === 'string' ? p.replace(/^KOM_/, '') : p);
}
const isParked = (n) => n !== undefined && n >= 1 && n <= 3;

const warn = (log, what, e) => { if (log) log.warn(what + ': ' + (e && e.message || e)); };

/** Watch both copies of the car's state; onState(n) on each change. */
function watchCondition(signals, log, onState, opts) {
    const strict = !!(opts && opts.strict);
    if (!signals || typeof signals.watch !== 'function') return Promise.resolve(null);
    let last;
    const on = (v) => {
        const n = fromValue(v, strict);
        if (n === undefined || n === last) return;
        last = n;
        try { onState(n); } catch (e) { warn(log, 'vehicle state', e); }
    };
    const handlers = {};
    FIELDS.forEach((f) => { handlers[f] = on; });
    return Promise.resolve().then(() => signals.watch(IFACE, '1', handlers, log))
        .then((sub) => sub || null, (e) => { warn(log, 'vehicle state', e); return null; });
}

const POWER_IFACE = 'de.bmw.infotainment.lifecycle.lifecycle.Lifecycle';
const POWER = { SLEEP_MODE_ALL_OFF: 0, POWERDOWN_MODE_USER_OFF: 7, FLASH_MODE_USER_OFF: 8, SLEEPDELAY_MODE_USER_OFF: 9,
    RESET_MODE_USER_OFF: 15, SHUTDOWN_MODE_USER_OFF: 34, TEMPSHUTDOWN_USER_OFF: 47, COMMUNICATION_MODE_USER_OFF: 50,
    ICONIC_EXPERIENCE_MODE: 60, FETRAWE_USER_OFF: 70, FOND_LOCK: 80, WELCOME_SCREEN: 90, GOODBYE_SCREEN: 92,
    FULL_ON_USER_ON: 99, ENTERTAINMENT_MODE_USER_ON: 100 };
const POWER_ON = [60, 80, 90, 92, 99, 100];

/** a powerStateDetailed value (name, number or struct) -> true (in use), false (off / going to sleep), undefined (invalid) */
function powerOn(v) {
    const x = v && typeof v === 'object' ? (v.powerStateDetailed !== undefined ? v.powerStateDetailed : v.value) : v;
    const n = typeof x === 'number' ? x : POWER[x];
    if (typeof n !== 'number' || n === 255) return undefined;
    if (POWER_ON.indexOf(n) >= 0) return true;
    return Object.keys(POWER).some((k) => POWER[k] === n) ? false : undefined;
}

/** Watch the head unit's power mode; onPower(on, raw) on each change of on / off. */
function watchPower(signals, log, onPower) {
    if (!signals || typeof signals.watch !== 'function') return Promise.resolve(null);
    let last;
    const on = (v) => {
        const o = powerOn(v);
        if (o === undefined || o === last) return;
        last = o;
        try { onPower(o, v && typeof v === 'object' ? JSON.stringify(v) : String(v)); } catch (e) { warn(log, 'power mode', e); }
    };
    return Promise.resolve().then(() => signals.watch(POWER_IFACE, 'Front', { powerStateDetailed: on }, log))
        .then((sub) => sub || null, (e) => { warn(log, 'power mode', e); return null; });
}

module.exports = { CONDITIONS, IFACE, FIELDS, conditionOf, fromValue, isParked, watchCondition, POWER, POWER_IFACE, powerOn, watchPower };
