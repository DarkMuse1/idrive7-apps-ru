'use strict';
/**
 * ETA Bar 0.1 (probe): what the car's guidance services report while a route runs, so the next version
 * can put Apple Maps' arrival time in the cluster's bottom strip (between the clock and the drive mode),
 * where it shows a Waze route's ETA and Google Maps' street today.
 *
 * Watches CarPlay's guidance (ProjectedModeGuiding: waypoints = arrival, time and distance left, traffic;
 * currentRoad), BMW's navigation (Guidance: final / next / all destinations, state, provider, road) and
 * CarPlayManager's guidance flags. Every change goes to eta-probe.log in the data folder (the homelab
 * collects it); the screen shows the trip it would show and the raw values.
 *
 * 1.0: the ETA is drawn on the cluster itself, in the bottom strip's blank space (strip.js, through the Cluster
 * renderer tool), because BMW's strip shows no ETA for a CarPlay route and no guidance value changes that
 * (0.2-0.4 tested them). Nothing is written to or called on the car's services: they are only read.
 * Node 8 only (the car's version). Nothing may throw out of a callback: every callback goes through guard().
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const FS = require('./kit/fullscreen');
const R = require('./route');
const HW = require('./kit/homewidget');
const { Strip } = require('./strip');
const LOOK = require('./look');
const { setImage } = require('./kit/record');
const Car = require('./kit/car');
const SLOT = require('./slot');
// what's playing and its cover, for the second slot (Car Lyrics' modules, shared in app.json)
const NP = require('./nowplaying');
const ART = require('./artwork');
const http = require('./http');

const VERSION = (() => { try { return require('./kit/app-spec.json').version; } catch (e) { return 'dev'; } })();   // from the build (it said 1.25.0 on 1.26.0)
const W = 1600, H = 520;
const LOG_MAX = 512 * 1024;     // eta-probe.log is moved to .1 past this
const TESTS_MAX = 256 * 1024;   // eta-tests.log: only tests, marks and starts, so a route's data never pushes them out
const NOISY_MS = 30000;         // a value that changes every second during a route (time left) is logged at most this often
const NOISY = /waypoints|DestinationInfo|travelled/;
const ROUTE = /^(carplay\.waypoints|cpm\.)/;
const WATCH = [
    { iface: 'de.bmw.infotainment.navigation.projectedmodeguiding.ProjectedModeGuiding', inst: 'Main_Instance', tag: 'carplay',
        fields: ['waypoints', 'currentRoad', 'activeRouteChange'] },
    { iface: 'de.bmw.infotainment.navigation.guiding.Guidance', inst: 'Main_Instance', tag: 'bmw',
        fields: ['finalDestinationInfo', 'nextDestinationInfo', 'allDestinationsInfo', 'guidanceState', 'guidingProvider', 'currentRoad', 'travelledDistance', 'travelledTime'] },
    { iface: 'de.bmw.infotainment.a4a.carplay.CarPlayManager', inst: 'CarPlayManagerInst1', tag: 'cpm',
        fields: ['projectedGuidanceActive', 'projectedGuidanceMetadataAvailable'] },
];

mgu.run({
    async start(ctx) {
        const { ui, log } = ctx;
        // the kit's header, bar and sheets in Apple's dark colours on pure black (the HMI's own black: no seam)
        const base = require('./kit/themes').theme('m_tricolour');
        const CARPLAY = Object.assign({}, base, { name: 'CarPlay', bg: '#000000', panelTop: '#1c1c1e', panelBottom: '#1c1c1e', panelEdge: '#38383a',
            track: '#2c2c2e', tick: '#636366', text: '#ffffff', dim: '#98989f', accent: '#0a84ff', accent2: '#64d2ff', ok: '#30d158', warn: '#ff9f0a',
            crit: '#ff453a', sel: '#0a84ff', selText: '#ffffff', marker: '#0a84ff', glow: '#0a84ff40', stripes: ['#0a84ff'] });
        if (ctx.setTheme) ctx.setTheme(() => CARPLAY);
        const guard = (name, fn) => function () {
            try { return fn.apply(this, arguments); } catch (e) { log.error('error in ' + name + ': ' + (e && e.stack || e)); return undefined; }
        };
        try {
            const FILE = path.join(ctx.dataDir, 'eta-probe.log');
            const vals = {};              // 'tag.field' -> { v, at, n }
            const subs = [], proxies = {};
            const json = (v) => { try { return JSON.stringify(v); } catch (e) { return String(v); } };
            // every guidance value to eta-probe.log only when Settings > probe log is on (off: no disk writes while driving);
            // tests, marks and starts always go to eta-tests.log (note2)
            const write = (line, always) => {
                if (!always && !ctx.settings.get('probe_log')) return;
                try {
                    try { if (fs.statSync(FILE).size > LOG_MAX) fs.renameSync(FILE, FILE + '.1'); } catch (e) { /* none yet */ }
                    fs.appendFile(FILE, new Date().toISOString() + ' ' + line + '\n', () => {});     // (in the background: a busy disk held all of Car Hub)
                } catch (e) { /* full disk: the screen still shows it */ }
            };
            const TESTS = path.join(ctx.dataDir, 'eta-tests.log');
            const note2 = (line) => {     // tests, marks and starts: also in their own file and the app log
                write(line, true);
                try { log.info(line); } catch (e) { /* no log */ }
                try {
                    try { if (fs.statSync(TESTS).size > TESTS_MAX) fs.renameSync(TESTS, TESTS + '.1'); } catch (e) { /* none yet */ }
                    fs.appendFile(TESTS, new Date().toISOString() + ' ' + line + '\n', () => {});
                } catch (e) { /* full disk */ }
            };
            note2('start ' + VERSION);

            let onRoute = null;
            const put = (key, v) => {
                const s = json(v), old = vals[key];
                if (old && old.s === s) return;
                const now = Date.now();
                vals[key] = { v: v, s: s, at: now, n: (old ? old.n : 0) + 1, logged: old ? old.logged : 0 };
                if (ROUTE.test(key) && onRoute) onRoute();          // the cluster ETA follows each update at once (a reroute too)
                if (NOISY.test(key) && old && now - old.logged < NOISY_MS) return;   // shown on screen, logged every 30 s
                vals[key].logged = now;
                write(key + ' = ' + (s.length > 4000 ? s.slice(0, 4000) + '...(' + s.length + ')' : s));
            };
            WATCH.forEach((w) => {
                const handlers = {};
                w.fields.forEach((f) => { handlers[f] = guard(w.tag + '.' + f, (v) => put(w.tag + '.' + f, v)); });
                ctx.signals.watch(w.iface, w.inst, handlers, log, { pollMs: 15000 }).then((sub) => {
                    subs.push({ tag: w.tag, available: sub.available, error: sub.error });
                    if (sub.proxy) proxies[w.tag] = sub.proxy;
                    write('subscribed ' + w.tag + ': ' + (sub.available ? 'available' : 'not available') + (sub.error ? ' (' + sub.error + ')' : ''));
                }, (e) => { subs.push({ tag: w.tag, available: false, error: e.message }); write('subscribe ' + w.tag + ' failed: ' + e.message); });
            });

            const val = (k) => (vals[k] ? vals[k].v : undefined);
            const trip = () => R.pick({ waypoints: val('carplay.waypoints'), finalDestinationInfo: val('bmw.finalDestinationInfo'),
                nextDestinationInfo: val('bmw.nextDestinationInfo'), allDestinationsInfo: val('bmw.allDestinationsInfo') });
            // guiding, and the phone still sends the route: when Apple Maps stops sending it (metadata false) the last
            // ETA would go stale, so it hides rather than show an old one
            // (Dec 7: a route ran with the metadata flag false the whole time, and no ETA showed: route numbers that came
            // in the last 30 s count too)
            const fresh = () => { const w = vals['carplay.waypoints']; return !!(w && w.v && Date.now() - w.at < 30000); };
            const guiding = () => val('cpm.projectedGuidanceActive') === true && (val('cpm.projectedGuidanceMetadataAvailable') !== false || fresh());

            let page = 0;
            let diag = false;
            // Diagnostics opens the raw values and closes them again (its pages turn by themselves)
            ui.onClick('BTN_MORE', guard('diagnostics', () => { diag = !diag; page = 0; try { ui.text('BTN_MORE', diag ? 'Close diagnostics' : 'Diagnostics'); } catch (e) { /* */ } }));
            setInterval(() => { if (diag) page++; }, 6000);
            // the ETA on the cluster (strip.js)
            let note = null;
            const say = (text) => { note = { text: text, until: Date.now() + 6000 }; };
            const strip = new Strip(ctx, note2);
            strip.start();
            // the route the cluster shows, or null. Turning the car off doesn't always say so: CarPlay's signals just
            // stop (Nov 12: the ETA stayed up). A route whose numbers haven't moved for STALE_MS counts as gone.
            const STALE_MS = 90000;
            // traffic colour, guessed from the time and distance left (CarPlay never sends Apple Maps' delay)
            const tg = new R.TrafficGuess();
            let tgGone = 0, tgLevel = -1, tgParked = false;
            // what the waypoints hold, without places (no names, addresses or coordinates): their count and the last's
            // time, distance and flag fields, so a route that shows no ETA can be read from the log
            const wpSummary = (v) => {
                try {
                    if (v && !Array.isArray(v) && Array.isArray(v.elements)) v = v.elements;
                    if (!Array.isArray(v)) return 'waypoints ' + (v === undefined ? 'unset' : typeof v + ' keys ' + (v && typeof v === 'object' ? Object.keys(v).join(',') : ''));
                    const d = v[v.length - 1] || {}, keep = {};
                    ['travelTime', 'delayTime', 'delayStatus', 'isCheckeredFlag', 'stopOverNumber', 'formattedDistance', 'estimatedArrivalTime'].forEach((k) => { if (d[k] !== undefined) keep[k] = d[k]; });
                    return v.length + ' waypoint(s), last ' + JSON.stringify(keep).slice(0, 300) + ' keys ' + Object.keys(d).join(',');
                } catch (e) { return 'waypoints ?'; }
            };
            const stripRoute = () => {
                const r0 = trip(), w = vals['carplay.waypoints'], now = Date.now();
                const r = (w && now - w.at > STALE_MS) ? null : guiding() && r0 && r0.src === 'carplay' ? r0 : null;   // BMW's strip is blank only during a CarPlay route
                // why no ETA while CarPlay guides (once a minute): the flag, the route numbers and their age
                if (!r && val('cpm.projectedGuidanceActive') === true && now - (stripRoute.told || 0) > 60000) {
                    stripRoute.told = now;
                    note2('route: CarPlay guiding, no ETA: metadata ' + val('cpm.projectedGuidanceMetadataAvailable') + ', waypoints ' + (w ? Math.round((now - w.at) / 1000) + ' s old' : 'none') + ', trip ' + (r0 ? r0.src : 'none') + ', ' + wpSummary(w && w.v));
                }
                // in Park the trip starts fresh: time parked isn't traffic (Dec 19, Aref's ETA went red: parked 6:12-6:14 with
                // the route gone 108 s, under the 120 s that let go of it, and the next leg's 6:26 counted as 16 min slipped)
                let inPark = false;
                try { inPark = car.data().stage === 'P'; } catch (e) { /* (not made yet) */ }
                if (inPark && !tgParked) { tg.reset(); tgLevel = -1; note2('traffic guess: in Park, the trip starts fresh'); }
                tgParked = inPark;
                if (!r) { if (!tgGone) tgGone = now; else if (now - tgGone > 120000) { tg.reset(); tgLevel = -1; } return null; }
                tgGone = 0;
                const g = tg.apply(r, now);
                if (tg.last && tg.last.level !== tgLevel) {
                    tgLevel = tg.last.level;
                    note2('traffic guess ' + ['green', 'yellow', 'red'][tgLevel] + ': ' + Math.round(r.travelSec / 60) + ' min for ' + (r.rawDist ? (r.rawDist / 1609.34).toFixed(1) : '?') +
                        ' mi, arrival slipped ' + tg.last.slipMin + ' min, pace ' + tg.last.paceMin + ' min over open roads');
                }
                return g;
            };
            const style = () => {
                const g = (k, d) => { const v = ctx.settings.get(k); return v === undefined || v === null ? d : v; };
                const D = LOOK.DEFAULT_STYLE;
                return { street: !!g('street', false), preset: g('preset', 'bottom'), every: String(g('island_every', 'stay')), look: LOOK.lookOf(g('look', D.look)), layout: g('layout', D.layout), traffic: !!g('traffic', D.traffic), ampm: !!g('ampm', D.ampm),
                    arrival: !!g('show_arrival', D.arrival), minutes: !!g('show_minutes', D.minutes), distance: !!g('show_distance', D.distance) };
            };
            strip.setStyle(style());
            const font = () => strip.setFont(ctx.settings.get('font') === 'bmw' ? 'bmw' : 'apple');
            font();
            ctx.settings.onChange(guard('font', font));
            // a BMW Check Control message: the ETA steps aside for 8 s (the second slot stays)
            let ccSeen = false, ccUntil = 0;      // ccUntil: how long these messages hide it (a pop-up's own hold is left alone)
            ctx.signals.watch('de.bmw.infotainment.KombiInterface_2', '1', {
                newCCMessage: guard('cc', (v) => {
                    if (!ccSeen) { ccSeen = true; return; }          // the value held at start is no new message
                    ccUntil = Date.now() + 8000; strip.hideFor(8000);
                    note2('BMW message: ETA hidden 8 s ' + json(v).slice(0, 300));   // always logged (eta-tests.log)
                }),
            }, log).then((sub) => write('subscribed cc: ' + (sub.available ? 'available' : 'not available') + (sub.error ? ' (' + sub.error + ')' : '')),
                (e) => write('subscribe cc failed: ' + e.message));
            // the cluster's own list of the messages it shows: the ETA is back the moment the list is empty, not after a fixed
            // 8 s (Dec 26). A message can stay listed long after its pop-up went, so it hides the ETA CC_MAX_MS at most
            const CC_MAX_MS = 12000;
            let ccList = null;
            ctx.signals.watch('de.bmw.infotainment.KombiIF', '1', {
                statusMenuCCMessage: guard('cc list', (v) => {
                    const ids = [1, 2, 3].map((k) => v && v['numberCheckControlMessage' + k]).filter((n) => typeof n === 'number' && n > 0 && n < 65534);
                    const was = ccList; ccList = ids;
                    if (!was) return;                                // what was listed at start is no new message
                    if (ids.some((n) => was.indexOf(n) < 0)) { ccUntil = Date.now() + CC_MAX_MS; strip.hideFor(CC_MAX_MS); strip._changed(); note2('BMW message ' + ids.join(', ') + ': ETA steps aside'); }
                    else if (was.length && !ids.length) { if ((strip.hideUntil || 0) <= ccUntil) strip.hideUntil = 0; strip._changed(); note2('BMW message gone: ETA back'); }
                }),
            }, log).catch(() => {});
            ctx.settings.onChange(guard('style', () => strip.setStyle(style())));
            // the street you're on, for the island preset's bottom strip: BMW's own map-matched street
            // (NavigationStatus.currentLocation, which keeps it during a CarPlay route; only the street is kept here,
            // never the coordinates), else CarPlay's currentRoad (Apple Maps often sends it empty while guiding)
            let navStreet = null;
            ctx.signals.watch('de.bmw.infotainment.navigation.navigationstatus.NavigationStatus', '1', {
                currentLocation: guard('street', (v) => {
                    const a = v && v.address, st = a && a.street;
                    const s = st && st.valid !== false && st.text ? String(st.text) : null;
                    if (s !== navStreet) { navStreet = s; write('street = ' + (s || '-')); }
                }),
            }, log, { pollMs: 5000 }).then((sub) => write('subscribed street: ' + (sub.available ? 'available' : 'not available') + (sub.error ? ' (' + sub.error + ')' : '')),
                (e) => write('subscribe street failed: ' + e.message));
            const textOf = (v) => { const e = v && v.elements; return Array.isArray(e) && e.length ? e.map((x) => x && x.text).filter(Boolean).join(' ') || null : null; };
            const road = () => navStreet || textOf(val('carplay.currentRoad'));
            // the second slot: oil / gear / g / clock / music where BMW's widgets are, while the strip holds the panel
            const car = new Car(ctx, ['rpm', 'temps', 'gear', 'accel', 'program', 'drivemode'], { demo: false });
            const NP_IFACES = [   // (as Car Lyrics': only the fields the song, its time and play / pause come in)
                { iface: 'de.bmw.infotainment.a4a.carplay.CarPlayManager', instances: ['CarPlayManagerInst1'] },
                { iface: 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer', instances: ['CarPlayMedia', 'ExternalDeviceBtA', 'ExternalDeviceBtB'], only: true,
                    fields: ['currentItemMetadata', 'currentItemTime', 'currentItemId', 'playerState', 'playbackSpeed'] },
                { iface: 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState', instances: ['HMI_CID'], only: true, fields: ['mainMenuMetadata', 'playerMetadata', 'trackProgress'] },
            ];
            let np = null, artwork = null, fast = null;
            const slotKind = () => ctx.settings.get('second_slot') || 'off';
            const covers = {};          // artwork ver -> { px, n } (150 px)
            let lastCover = null;
            let slotSoon = null;
            const skip = { at: 0, title: null, covered: false };
            const coverFor = (t) => {
                if (!artwork || !t || !t.title) return null;
                const e = artwork.get({ title: t.title, artist: t.artist, album: t.album, cover: t.cover, own: t.own });   // cover: the car's own file
                // not ready yet: no cover and no backdrop (never the last song's), so the two always match
                // (while it loads, looked at again every 100 ms, so the cover shows the moment it's decoded)
                if (e.state !== 'ready') { if (e.state === 'loading') { clearTimeout(slotSoon); slotSoon = setTimeout(slotTick, 50); } return (lastCover = null); }
                if (!covers[e.ver]) {
                    // (Dec 30) the same picture as the one made for this song (the car rewrote its file, or its picture came after iTunes' one): the same
                    // object, so the widget doesn't send the cover to the cluster again (5 sends in one drive with no song change)
                    const was = lastCover;
                    if (was && was.title === t.title && was.look && ART.sameLook(was.look, e.look)) { covers[e.ver] = was; return (lastCover = was); }
                    Object.keys(covers).forEach((k) => delete covers[k]);
                    // a 150 px one for the HUD card, the 400 px one for the widget's cover and backdrop (the same object while the song plays)
                    covers[e.ver] = { px: ART.squareResample(e.cover, e.n, e.n, 150, 0).px, n: 150, ver: e.ver, big: { px: e.cover, n: e.n }, title: t.title, look: e.look };
                }
                return (lastCover = covers[e.ver]);
            };
            /**
             * What BMW shows on the right gauge now, for the numbers drawn on the cover (slot.js look.nums): true its numbers (engine
             * running, Comfort), 'off' none (engine off in Park), false another gauge (a drive mode not traced). Kept as it was while
             * another app has the cluster, so nothing is made again on the way back from Sport.
             */
            let gaugeNow = false, ran = false, carState = null;
            // (Dec 30, Aref's photos: with the engine off BMW hides the numbers only while the car is in "living" (state 5 and below: 15:36). With the
            // ignition on (7: 15:41, 23:22) all of them show, and the cover lay over them. So the car's own state decides, the engine only without it)
            const STATES = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5, PRUEFEN_ANALYSE_DIAGNOSE: 7, FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };
            const onState = (v) => { const x = v && v.statusConditionVehicle, n = typeof x === 'number' ? x : STATES[x]; if (n >= 1 && n <= 12 && n !== carState) { carState = n; note2('car state ' + n); } };
            ctx.signals.watch('de.bmw.infrastructure.VehicleCondition', '1', { VehicleCondition: guard('car state', onState), vehicleConditionNoCrc: guard('car state', onState) }, log).catch((e) => note2('car state: ' + e.message));
            const numbersOn = () => (carState === null ? null : carState >= 7);
            const gauge = () => {
                const d = car.data(), rpm = d.rpm;
                if (strip.foreign()) return gaugeNow;
                if (rpm > 300) ran = true;                                           // (0 at a light, start-stop: the numbers stay)
                else if (typeof rpm === 'number' && rpm < 50 && (!d.stage || d.stage === 'P')) ran = false;
                const was = gaugeNow;
                const on = numbersOn();
                if (on !== null) gaugeNow = !on ? 'off' : /^COMFORT/.test(String(strip.mode || '')) ? true : false;
                else gaugeNow = !ran && typeof rpm === 'number' ? 'off' : ran && /^COMFORT/.test(String(strip.mode || '')) ? true : false;
                if (was !== gaugeNow) note2('music widget: gauge ' + (gaugeNow === true ? 'with its numbers' : gaugeNow === 'off' ? 'off' : 'not known') + ' (' + (strip.mode || '?') + ', ' + rpm + ' rpm, ' + (d.stage || '?') + ', car state ' + carState + ')');
                return gaugeNow;
            };
            const slotTick = guard('slot', () => {
                if (!strip.slot) return;
                const kind = slotKind();
                if (kind === 'off' && !strip.slot.shown) return;        // idle: nothing to draw or hide
                strip.slot.setShape(ctx.settings.get('music_shape') || 'bmw');
                // each side's edge: Settings > Music backdrop top / bottom / left / right edge
                const EDGE = { sharp: 0.015, soft: 0.05, softer: 0.12, fade: 0.25, long: 0.45 };
                const edge = (k, d) => EDGE[ctx.settings.get('music_edge_' + k)] || EDGE[d];
                strip.slot.wantLook({ top: edge('top', 'soft'), bottom: edge('bottom', 'fade'), left: edge('left', 'soft'), right: edge('right', 'soft'),
                    opacity: (Number(ctx.settings.get('music_opacity')) || 100) / 100, blur: ({ none: 0, soft: 6, medium: 12, strong: 22 })[ctx.settings.get('music_blur') || 'medium'] || 0,
                    crop: ctx.settings.get('music_crop') === 'none' ? 1 : 0.9,
                    wax: ({ off: 0, light: 0.6, bmw: 1, strong: 1.6 })[ctx.settings.get('music_wax') || 'off'] || 0,
                    // Settings > Music backdrop zoom (Dec 17): as it was, 3 % out, or a blurred fill with the cover zoomed out
                    edges: ctx.settings.get('music_edges') || 'bmw', nums: ((g) => (g === true && carState !== null && carState < 10 ? 'key' : g))(gauge()),     // (Dec 31: which of BMW's numbers to let through: 'off' none, 'key' all with OFF, true all, false another gauge: soft edges)
                    zoom: ctx.settings.get('music_zoom') || 'full', zoomAmt: ctx.settings.get('music_zoom_blur') || '1.3' });   // (Dec 15: BMW's glossy coat)   // the art's top-left 90 %: the explicit badge's corner off
                if (kind === 'music' && !np) {          // started on first use: it subscribes to a lot
                    np = new NP.NowPlaying(ctx.signals, log, NP_IFACES, { any: true });      // (Dec 30, Aref: anything playing, YouTube too, as BMW's own widget)
                    np.start().catch((e) => log.warn('nowplaying: ' + e.message));
                    // a skip redraws at once, not at the next half-second tick (Dec 6, Aref: BMW's widget changes in ~1 s)
                    if (np.onChange) np.onChange(() => { if (fast) fast.changed(); if (!skip.at || Date.now() - skip.at > 1500) skip.at = Date.now(); clearTimeout(slotSoon); slotSoon = setTimeout(slotTick, 30); });
                    const net = http.client(ctx.dataDir);
                    artwork = new ART.Artwork((m, h, p, hd) => net.request(m, h, p, hd), log, undefined, { px: 400, blur: false, cache: 6, dir: path.join(ctx.dataDir, 'covers'), shared: '/tmp/aref_covers',
                        // (Dec 30) as Car Lyrics: a kept cover marked as the car's own (or this album's) isn't checked against the car's file again
                        // (that second decode of the car's file was ~0.2 s of every skip to a song played before)
                        trustReady: true,
                        // the car's cover file the moment it's this song's: the cluster tool decodes and shows it (Slot.showCarCover).
                        // Ours is decoded all the same (WebAssembly, ~20-50 ms): for the HUD card, and going back to the song
                        // (Dec 30: not when a known cover of this song is up natively already: a second change, the same picture)
                        onCarFile: (t, file) => {
                            const cur = np && np.track();
                            if (fast && fast.nativeUp(t.title)) return false;
                            if (strip.slot && cur && cur.title === t.title) strip.slot.showCarCover(t.title, file);
                            return false;
                        } });
                    // (Dec 30) a known cover (shared copy, or a kept one marked right) goes to the cluster tool by name on the song change, before any decode
                    fast = new ART.FastStart(artwork, () => strip.slot, log);
                }
                const t = kind === 'music' && np ? np.track() : null;
                // (Dec 30) the cover of this song handed to the cluster at once: our own decode waits (the HUD card's 150 px comes ~1.5 s later, once)
                const f = fast ? fast.tick(t) : null;
                const cov = f && f.defer ? null : coverFor(t), c = SLOT.content(kind, car.data(), Date.now(), t, cov);
                if (c && c.music && f) c.music.dir = f.dir;          // 1: on to the next song, -1: back (as Car Lyrics' songDir)
                // the HUD card's song (hudcard.js)
                strip.hudMusic = t && t.title ? { title: t.title, artist: t.artist || '', cover: cov ? { px: cov.px, n: cov.n } : null, ver: cov ? cov.ver + ':' + t.title : '' } : null;
                if (c && c.music && cov) c.music.bg = cov.big;
                const SIZE = { small: 110, medium: 140, large: 170, xl: 200 }, BAR = { short: 140, medium: 180, long: 240, full: 300 };
                const THICK = { thin: 3, medium: 6, thick: 9 };
                strip.slot.setMusic({ size: SIZE[ctx.settings.get('music_cover_size')] || 140, bar: BAR[ctx.settings.get('music_bar')] || 180,
                    thick: THICK[ctx.settings.get('music_bar_thick')] || 3, time: ctx.settings.get('music_time') === 'above' ? 'above' : 'right',
                    back: !!ctx.settings.get('music_bar_back'), textBack: !!ctx.settings.get('music_text_back'),
                    ends: ctx.settings.get('music_bar_ends') || 'round' });
                // a BMW message: the second slot fades out with the ETA and back after it, instead of blinking with the cluster's lock
                strip.slot.update(kind !== 'off' && strip.cfg.on && !strip.foreign(), c);
                if (fast && t) { let ae = null; try { ae = artwork.cache.get(ART.Artwork.key(t)); } catch (e) { /* none */ } fast.after(t, ae); }
                // how long a skip takes to show (measured from the car's first change event): the title, then the cover
                if (skip.at && c && c.music) {
                    if (c.music.title !== skip.title) { skip.title = c.music.title; skip.covered = false; log.info('skip: title on the cluster ' + (Date.now() - skip.at) + ' ms after the change'); }
                }   // off while another app draws on the cluster   // BMW's pop-ups and messages move only the ETA strip aside, not this (Nov 21)   // by itself, as BMW's own widget: not tied to the ETA or the map
            });
            // once (Dec 30, Aref: exactly like BMW's): the cover fills the gauge's face up to the ring, no blurred fill. Changed in Settings after, it stays
            if (!strip.cfg.bmwFace) {
                strip.cfg.bmwFace = true; strip.save();
                [['music_shape', 'bmw'], ['music_edges', 'bmw'], ['music_zoom', 'full']].forEach((x) => { if (ctx.settings.get(x[0]) !== x[1]) ctx.settings.set(x[0], x[1]); });
                note2('music backdrop: as BMW\'s own, the whole face');
            }
            setInterval(slotTick, 500);
            // (and when the cover comes in: artwork's ready callback, below)
            ui.onClick('BTN_TARGET', guard('target', () => {
                strip.moving = !strip.moving ? 'slot' : strip.moving === 'slot' ? 'backdrop' : null;
                const L = { slot: 'Moving: 2nd slot', backdrop: 'Moving: music backdrop' };
                try { ui.text('BTN_TARGET', L[strip.moving] || 'Moving: ETA'); } catch (e) { /* */ }
                say(strip.moving === 'slot' ? 'The buttons now move the second slot.' : strip.moving === 'backdrop'
                    ? 'The buttons now move only the music backdrop. Smaller pulls its bottom up off the tach.' : 'The buttons move the ETA again.');
            }));

            // Cluster Studio: a whole-cluster design the homelab copied here (eta/design.js)
            const designTick = guard('design', () => { if (strip.design) strip.design.tick(ctx.settings.get('design') !== false && !strip.foreign()); });
            setInterval(designTick, 4000);
            onRoute = guard('strip', () => { const r = stripRoute();
                strip.pendingRoute = !!r;                              // a route: the status is polled even while stepped aside
                if (!r && strip.idle && strip.idle()) return;          // idle: no route, nothing shown, no preview
                strip.update(r, r ? R.arrivalText(r, Date.now()) : null, road());
            });
            setInterval(onRoute, 1000);
            // Apple Maps' next turn and the arrival in one glass bar, the map running on down behind it (navglass.js); the strip stays when any of it is missing
            {
                const NG = require('./navglass');
                const ng = strip.navGlass = new NG.NavGlass({ cr: () => strip.cr, on: () => ctx.settings.get('nav_glass') !== false && strip.cfg.on && strip.style && strip.style.preset !== 'island',
                    route: () => { const q = stripRoute(), p = q && strip.routeParts; return p ? { eta: p } : null; },
                    mapShown: () => (strip.mapReal || strip.map.state) === 'shown', foreign: () => strip.foreign(), popup: () => Date.now() < (strip.hideUntil || 0), fonts: () => strip.fonts, owner: NG.ownerId(),
                    register: (o, l, cb) => require('./cluster_map_layouts').register(o, l, cb), note: note2, covering: () => onRoute() });
                setInterval(guard('nav glass', () => { ng.tick();
                    if (!ng.hosting() && strip.mapReal && strip.mapReal !== strip.map.state && Date.now() - ng.at > 2500) strip.map = { state: strip.mapReal, at: Date.now() };      // (gone while it was on the panel: known now)
                }), 500);
            }
            // another app's cluster coming or going: everything of ours follows at once, not on its next tick
            strip.onYield = () => { onRoute(); slotTick(); designTick(); };
            // Maps on cluster to the HUD while another app's cluster theme is up, back after (maphud.js)
            const mapHud = new (require('./maphud').MapHud)(ctx, strip.cfg, () => strip.save(), note2);
            // the renderer's whole status every 0.7 s only while it can matter for the HUD map: the map is on the HUD, or the
            // drive mode isn't one learned to have no cluster theme (Dec 6: it was read all the time, Comfort included)
            strip.wantsStatus = () => !!(strip.navGlass && strip.navGlass.hosting()) || !!strip.cfg.mapHudPrev || (mapHud.enabled() && (strip.cfg.themeModes || {})[strip.mode] !== false);
            let themeLink = null;                                   // Sport Themes' handover (eta/handover.js), made below
            strip.themeLinked = () => !!(themeLink && themeLink.active());
            if ((strip.cfg.themeModes || {}).COMFORT) { delete strip.cfg.themeModes.COMFORT; strip.save(); }       // (learned from Sport Themes' hidden copy, Dec 31: learned again if true)
            mapHud.onRefused = () => { if (strip.slot) strip.slot.trim(); };
            const mapTick = () => {
                // (Dec 30) with Sport Themes up: the map goes to the HUD when the theme covers the cluster and comes back the moment it
                // says it is leaving, at once both ways (the mode known to have a theme decides, as in maphud.js)
                if (themeLink && themeLink.active()) { const c = themeLink.covering(); mapHud.tick(c, strip.mode || 'handover', { [strip.mode || 'handover']: c }); return; }
                mapHud.tick(!!strip.foreignOn && Date.now() - (strip.foreignReadAt || 0) < 10000, strip.mode, strip.cfg.themeModes);
            };
            setInterval(guard('maphud', mapTick), 1000);
            // the song and the ETA on the HUD while the map is there (hudcard.js; Aref, Dec 4): shown once the renderer
            // says the map's layer is shown on the HUD, hidden the moment the map is sent back
            let hudCard = null;
            const HUD_PCT = { normal: 78, fit: 60, bigger: 70, big: 78, biggest: 85 };
            const hudPlace = () => {
                // 'fit' (the default since Dec 6): the HUD's visible window is about x 120-680, y 100-377 (Aref's grid
                // photo); the map at its top, the card in the bottom right, right of BMW's speed limit and speed
                const size = ctx.settings.get('map_hud_size') || 'fit';
                if (size === 'fit') return { x: 380, y: 318, w: 296, h: 54 };
                // the other sizes (Dec 9): the map at the top of the visible window (maphud.js HUD_Y); the card one line
                // high in the window under it when there's room (Bigger: 30 px), else over the map's bottom edge
                const V = { x0: 120, x1: 680, y0: 100, y1: 377 };
                const pct = HUD_PCT[size] || 78, w = 800 * pct / 100, h = w * 480 / 1088;
                const top = h <= V.y1 - V.y0 ? V.y0 : V.y0 + (V.y1 - V.y0 - h) / 2;
                const x = Math.round(Math.max(V.x0, (800 - w) / 2)), cw = Math.round(Math.min(V.x1, (800 + w) / 2)) - x;
                const free = V.y1 - (top + h);
                return { x: x, y: Math.round(free >= 30 ? top + h + 1 : V.y1 - 30), w: cw, h: 28 };
            };
            const hudTick = guard('hud card', () => {
                if (!strip.cr) return;
                if (!hudCard) hudCard = new (require('./hudcard').HudCard)(strip.cr, note2, strip.fonts);
                // Settings > "HUD test grid": a numbered grid over the whole HUD for 30 s (then the setting turns itself off)
                if (ctx.settings.get('hud_grid') === true) { ctx.settings.set('hud_grid', false); hudCard.grid(30000); }
                if (ctx.settings.get('cluster_grid') === true) { ctx.settings.set('cluster_grid', false); if (strip.slot) strip.slot.grid(60000); }
                const fresh = Date.now() - (strip.mapOnHudAt || 0) < 3000;
                const on = ctx.settings.get('hud_card') !== false && strip.cfg.on && !!strip.cfg.mapHudPrev && !!strip.mapOnHud && fresh;
                hudCard.update(on, { music: ctx.settings.get('hud_card_music') === false ? null : strip.hudMusic, parts: strip.hudParts }, hudPlace());
            });
            setInterval(hudTick, 250);
            strip.onHudMap = () => hudTick();
            strip.onSlotStatus = () => slotTick();     // the cluster refused a cover file: ours goes to it now
            if (strip.slot) { strip.slot.waiting = true; strip.slot.onLook = () => slotTick(); }     // (no cover before the first look is made)
            strip.onCover = (title) => {
                if (!skip.at || skip.covered || title !== skip.title) return;
                log.info('skip: cover fading in ' + (Date.now() - skip.at) + ' ms after the change'); skip.covered = true; skip.at = 0;
            };
            // the map sent to the HUD: the renderer's status read every 250 ms for 4 s, so the card appears with it; sent
            // back: the card goes at once
            mapHud.onSent = (toHud) => { strip.fastUntil = Date.now() + 4000; if (!toHud) { strip.mapOnHud = false; if (hudCard) hudCard.hide(); } };
            // the drive mode: the first hint that a cluster theme is about to come or go (strip.modeChanged)
            // (Dec 30: every 50 ms, not 200: the drive mode reached ETA Bar up to 0.2 s after the car said it, and the theme app at once)
            setInterval(guard('mode', () => { const m = car.data().driveMode; if (m !== strip.mode && !(themeLink && themeLink.active() && !m)) { strip.modeChanged(m); mapTick(); } }), 50);
            // a dark cross-fade when another app's cluster comes (Sport)
            const curtain = new (require('./curtain').Curtain)({ cr: () => strip.cr, note: note2 });
            // Going only (Dec 30, Aref: Sport is fine, back to Comfort got laggy, it was smoother before): on the way back the dark
            // held everything 0.3-0.45 s and then took 0.34 s to clear, over a map, cover and names that were there already
            strip.onThemeSwitch = (coming) => {
                strip.fastUntil = Date.now() + 4000;
                if (!coming) { curtain.there = true; curtain.lift(); return; }     // (still dark from a quick flip: clears now)
                if (ctx.settings.get('mode_fade') === false) return;
                curtain.there = false;
                curtain.draw(() => curtain.there, 0);
            };
            strip.onForeignShown = () => { curtain.there = true; };
            // Sport Themes (aref_themes) and ETA Bar switch as one motion (eta/handover.js): while its app is there, the theme
            // says when it covers the cluster, and no dark fade, learned drive mode or wait on the renderer's status is used. An
            // unknown drive mode (SIGNAL_UNBEFUELLT, INITIALISIERUNG at start and switch-off) changes nothing then: it used to
            // step ETA Bar aside for 2.5 s and show BMW's own layout (Dec 30 logs: "COMFORT -> ?: waiting 2.5 s").
            {
                const HO = require('./handover');
                const foreign0 = strip.foreign.bind(strip), modeChanged0 = strip.modeChanged.bind(strip);
                themeLink = new HO.ThemeHandover({ link: new HO.Link('eta'), note: note2, yielding: () => strip.yielding(),
                    changed: guard('handover', () => { strip._changed(); mapTick(); }),
                    // (Dec 30) for the theme app's warm copy: whether our layers hold the panel, and whether something is moving (a switch, a pop-up)
                    holds: () => !!(strip.shown || (strip.slot && strip.slot.shown) || (strip.design && strip.design.shown)),
                    busy: () => Date.now() < (strip.fastUntil || 0) || Date.now() < (strip.hideUntil || 0),
                    // the strip and the widget stay written behind the theme and show again at once; the map is asked for in parallel (mapTick on
                    // "leaving") and, if late, comes in by itself: the theme does not wait for either (Dec 30: it waited ~1.2 s for the map)
                    ready: (r) => r.elapsed >= HO.READY_MIN_MS });
                strip.foreign = () => (themeLink.active() && strip.yielding() ? themeLink.covering() : foreign0());
                strip.modeChanged = (m) => {
                    if (!themeLink.active()) return modeChanged0(m);
                    if (!m) return;                                  // (an unknown drive mode: nothing changes)
                    strip.mode = m; strip.modeAt = Date.now(); strip.fastUntil = Date.now() + 2000;
                };
                setInterval(guard('handover', () => themeLink.tick()), 40);
            }
            const watchButton = (iface, field, fn) => ctx.signals.watch(iface, '1', { [field]: guard(field, fn) }, log).then(
                (sub) => note2('subscribed ' + field + ': ' + (sub.available ? 'available' : 'not available') + (sub.error ? ' (' + sub.error + ')' : '')), (e) => note2('subscribe ' + field + ' failed: ' + e.message));
            // heated steering (Dec 30): the car's own signal comes ~0.1-0.3 s before the status read sees the pop-up; the strip steps aside on it
            // (strip.earlyPopup: back by itself when no pop-up follows). Only `heating` changing counts; the first value is the state at start.
            let swHeat = null;
            watchButton('de.bmw.body.steeringwheelcomfort.SteeringWheelClimate', 'heatingState', (v) => {
                const h = v && typeof v === 'object' ? !!v.heating : null;
                if (h === null) return;
                const was = swHeat; swHeat = h;
                if (was !== null && was !== h) strip.earlyPopup();
            });
            const placed = () => say('Moved. Showing a preview on the cluster for 30 seconds.');
            // the button says what it will do, so an accidental press is easy to see and undo
            const toggleLabel = () => { try { ui.text('BTN_TOGGLE', strip.cfg.on ? 'Turn ETA off' : 'Turn ETA on'); } catch (e) { /* */ } };
            toggleLabel();
            ui.onClick('BTN_TOGGLE', guard('toggle', () => { strip.toggle(); toggleLabel(); say(strip.cfg.on ? 'The ETA will show on the cluster during Apple Maps routes.' : 'The ETA is off. Press Turn ETA on to bring it back.'); }));
            ui.onClick('BTN_PREVIEW', guard('preview', () => { strip.preview(); say('Showing a preview on the cluster for 30 seconds.'); }));
            ui.onClick('BTN_UP', guard('up', () => { strip.move(0, -1); placed(); }));
            ui.onClick('BTN_DOWN', guard('down', () => { strip.move(0, 1); placed(); }));
            ui.onClick('BTN_LEFT', guard('left', () => { strip.move(-1, 0); placed(); }));
            ui.onClick('BTN_RIGHT', guard('right', () => { strip.move(1, 0); placed(); }));
            ui.onClick('BTN_BIGGER', guard('bigger', () => { strip.size(1); placed(); }));
            ui.onClick('BTN_SMALLER', guard('smaller', () => { strip.size(-1); placed(); }));
            ui.onClick('BTN_RESET', guard('reset place', () => { strip.reset(); placed(); }));

            const fit = (cv, s, size, w, opt) => {
                s = String(s || '');
                if (cv.textWidth(s, size, opt) <= w) return s;
                while (s.length > 1 && cv.textWidth(s + '...', size, opt) > w) s = s.slice(0, -1);
                return s + '...';
            };
            // the screen: Apple's dark look on pure black, so it meets the HMI's own black with no seam
            const C = { bg: '#000000', card: '#1c1c1e', card2: '#2c2c2e', edge: '#38383a', text: '#ffffff', dim: '#98989f', dim2: '#636366',
                green: '#30d158', orange: '#ff9f0a', red: '#ff453a', blue: '#0a84ff' };
            const LOOK_NAME = { black: 'Black', smoked: 'Smoked', glass: 'Glass', outline: 'Outline', plain: 'Plain text' };
            const EVERY = { stay: 'Pops out once, stays', 10: 'Every 10 s', 30: 'Every 30 s', 60: 'Every minute', 300: 'Every 5 min', change: 'When the ETA changes' };
            const IMG = 7101;
            let imgShown = null, sampleImg = null, sampleKey = null;
            const sample = () => {           // the sample route in the current look (redrawn only when the look changes)
                if (sampleKey !== strip.styleKey) { sampleKey = strip.styleKey; sampleImg = strip.sampleImage(); }
                return sampleImg;
            };
            const T = { literal: true }, B = { font: strip.fonts.bold, literal: true }, M = { font: strip.fonts.med, literal: true };
            const stateLine = () => {
                const s = strip.state;
                if (!strip.cr) return { c: C.orange, t: 'Install the Cluster renderer tool from the Store', d: s.client };
                if (!strip.ready) return { c: C.orange, t: 'Connecting to the cluster', d: s.client };
                if (!strip.cfg.on) return { c: C.dim2, t: 'Off', d: 'Turn it on with On / Off' };
                if (strip.showing()) return { c: C.green, t: Date.now() < strip.previewUntil && !stripRoute() ? 'Preview on the cluster' : 'On the cluster now', d: strip.style.preset === 'island' ? 'Island at the top' : 'Bottom strip' };
                if (strip.style.preset === 'island' && strip.map.state !== 'shown') return { c: C.orange, t: 'The island waits for the cluster map', d: 'It sits on Waze on cluster\'s map: turn that on (or switch to Bottom strip)' };
                if (guiding()) return { c: C.orange, t: 'Apple Maps is guiding, waiting for its arrival time', d: 'Some iPhones send it a few seconds after the route starts' };
                return { c: C.blue, t: 'Ready', d: 'Start a route in Apple Maps. The ETA appears on the cluster by itself.' };
            };
            // the page full screen (Dec 6, Aref: as Car Lyrics; inside Car Hub BMW's bar with these buttons is gone): the
            // status, the cluster preview and the trip as before, the bar's buttons on the page (touch and knob)
            const press = (name, fn) => () => { fn(); return null; };
            const openSettings = () => { try { const b = ui.rhmi && ui.rhmi.getByName('BTN_SETTINGS'); if (b && b.emit) b.emit('action', {}); } catch (e) { log.warn('settings: ' + e.message); } };
            const pill = (cv, key, x, y, w, h, label, run, on) => {
                cv.roundRect(x, y, w, h, h / 2, on ? '#0a84ff' : '#2c2c2e');
                const dir = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1] }[label];
                if (dir) {
                    // an arrow drawn as a triangle (the app's fonts have no arrow characters)
                    const cx = x + w / 2, cy = y + h / 2, a = 11, b = 9, px = -dir[1], py = dir[0];
                    cv.quad([[cx + dir[0] * a, cy + dir[1] * a], [cx - dir[0] * b + px * a, cy - dir[1] * b + py * a], [cx - dir[0] * b - px * a, cy - dir[1] * b - py * a], [cx - dir[0] * b - px * a, cy - dir[1] * b - py * a]], C.text);
                } else cv.text(label, x + w / 2, y + h / 2 + 8, 22, C.text, Object.assign({ align: 'center' }, B));
                FS.button(cv, key, x, y, w, h, run, { r: h / 2 });
            };
            const drawMain = (cv, now) => {
                const A = FS.area(cv);
                // status, left; on/off and Settings, right
                const st = stateLine();
                cv.circle(A.x + 14, A.y + 30, 8, st.c);
                cv.text(fit(cv, st.t, 30, A.w - 460, B), A.x + 34, A.y + 41, 30, C.text, B);
                if (st.d) cv.text(fit(cv, st.d, 20, A.w - 460, M), A.x + 34, A.y + 70, 20, C.dim, M);
                const on = !!strip.cfg.on, sw = 190, sx = A.right - 64 - 24 - sw;
                pill(cv, 'eta_onoff', sx, A.y + 10, sw, 56, on ? 'ETA on' : 'ETA off', press('toggle', () => { strip.toggle(); toggleLabel(); say(strip.cfg.on ? 'The ETA will show on the cluster during Apple Maps routes.' : 'The ETA is off.'); }), on);
                const mx = A.right - 64, my = A.y + 6;
                cv.roundRect(mx, my, 64, 64, 32, '#2c2c2e');
                for (let k = -1; k <= 1; k++) cv.circle(mx + 32 + k * 13, my + 32, 4, C.text);
                FS.button(cv, 'eta_settings', mx, my, 64, 64, () => { openSettings(); return null; }, { r: 32 });
                // the cluster preview: what the strip shows, on a strip of black glass
                const px = A.x, py = A.y + 92, pw = A.w, ph = 150;
                cv.card(px, py, pw, ph, 22, [[0, '#0b0b0d'], [1, '#050506']]);
                cv.strokeRoundRect(px, py, pw, ph, 22, 1.5, C.edge);
                const top = strip.style.preset === 'island';
                if (top) cv.roundRect(px + pw / 2 - 70, py - 10, 140, 28, 14, '#1c1c1e');      // the camera, above the cluster's top edge
                else {
                    cv.text('8:54', px + 120, py + ph / 2 + 11, 30, C.dim2, M);
                    cv.text('COMFORT', px + pw - 120, py + ph / 2 + 11, 26, C.dim2, Object.assign({ align: 'right' }, M));
                }
                const live = !!stripRoute() || now < strip.previewUntil;
                const im = live && strip.image ? strip.image : sample();
                if (im && im !== imgShown) { setImage(IMG, im.w, im.h, im.data); imgShown = im; }
                if (im) cv.image(IMG, px + (pw - im.w) / 2, top ? py + 22 - (im.h - 76) / 2 : py + (ph - im.h) / 2, im.w, im.h);
                cv.text(stripRoute() ? 'Live' : live ? 'Preview' : 'Sample', px + 22, py + 34, 18, C.dim, M);
                // the trip
                const r = trip(), ty = py + ph + 16, tw = (A.w - 32) / 3, th = 96;
                const tiles = r ? [['Arrival', R.arrivalText(r, now) || '--'], ['Time left', R.leftText(r.travelSec) || '--'], ['Distance', r.dist ? r.dist + ' ' + (r.unit || '') : '--']]
                    : strip.style.preset === 'island'
                        ? [['Preset', 'Island (top)'], ['Pops out', EVERY[strip.style.every] || strip.style.every], ['Layout', strip.style.layout === 'stacked' ? 'Stacked' : 'One row']]
                        : [['Preset', 'Bottom strip'], ['Look', LOOK_NAME[strip.style.look] || strip.style.look], ['Layout', strip.style.layout === 'stacked' ? 'Stacked' : 'One row']];
                tiles.forEach((tl, i) => {
                    const x = A.x + i * (tw + 16);
                    cv.roundRect(x, ty, tw, th, 20, C.card);
                    cv.text(tl[0], x + 26, ty + 34, 20, C.dim, M);
                    const c = r && i === 1 && r.traffic ? (r.traffic === 'red' ? C.red : r.traffic === 'yellow' ? C.orange : C.green) : C.text;
                    cv.text(fit(cv, tl[1], 38, tw - 52, B), x + 26, ty + 80, 38, c, B);
                });
                // the controls (the old bar's buttons): preview, what the arrows move, the arrows, size, reset, diagnostics
                const by = Math.min(A.bottom - 58, ty + th + 18), bh = 56, gap = 12;
                const target = strip.moving === 'slot' ? '2nd slot' : strip.moving === 'backdrop' ? 'Backdrop' : 'ETA';
                const row = [
                    ['eta_preview', 'Preview', 150, () => { strip.preview(); say('Showing a preview on the cluster for 30 seconds.'); }],
                    ['eta_target', 'Moving: ' + target, 230, () => { const b = ui.rhmi && ui.rhmi.getByName('BTN_TARGET'); if (b && b.emit) b.emit('action', {}); }],
                    ['eta_left', 'L', 64, () => { strip.move(-1, 0); placed(); }],
                    ['eta_up', 'U', 64, () => { strip.move(0, -1); placed(); }],
                    ['eta_down', 'D', 64, () => { strip.move(0, 1); placed(); }],
                    ['eta_right', 'R', 64, () => { strip.move(1, 0); placed(); }],
                    ['eta_smaller', 'Smaller', 130, () => { strip.size(-1); placed(); }],
                    ['eta_bigger', 'Bigger', 130, () => { strip.size(1); placed(); }],
                    ['eta_reset', 'Reset', 120, () => { strip.reset(); placed(); }],
                    ['eta_diag', 'Diagnostics', 170, () => { diag = true; page = 0; }],
                ];
                let x = A.x;
                row.forEach((b) => { pill(cv, b[0], x, by, b[2], bh, b[1], press(b[0], b[3])); x += b[2] + gap; });
                if (note && now < note.until) {
                    const w = Math.min(A.w, cv.textWidth(note.text, 20, M) + 48);
                    cv.roundRect(A.x + (A.w - w) / 2, by - 54, w, 44, 22, C.card2);
                    cv.text(note.text, A.x + A.w / 2, by - 25, 20, C.text, Object.assign({ align: 'center' }, M));
                }
            };
            const drawDiag = (cv) => {
                const A0 = FS.area(cv);
                pill(cv, 'eta_diag_back', A0.right - 160, A0.y + 6, 160, 56, 'Back', press('diag back', () => { diag = false; }));
                cv.text('Diagnostics', 40, 76, 30, C.text, B);
                cv.text('What the car\'s guidance services report. Every change is saved to eta-probe.log.', 40, 104, 18, C.dim, M);
                cv.text(fit(cv, 'Cluster: ' + strip.status(), 18, W - 80, M), 40, 130, 18, C.dim, M);
                const keys = Object.keys(vals).sort();
                const rows = keys.map((k) => k + ' = ' + vals[k].s + '  (' + vals[k].n + ')');
                subs.forEach((s) => { if (!s.available) rows.push(s.tag + ': not available' + (s.error ? ' - ' + s.error : '')); });
                if (!rows.length) rows.push('Waiting for the car...');
                const PER = 11, pages = Math.max(1, Math.ceil(rows.length / PER)), pg = page % pages;
                cv.roundRect(40, 146, W - 80, 330, 18, C.card);
                rows.slice(pg * PER, pg * PER + PER).forEach((s, i) => cv.text(fit(cv, s, 17, W - 130, T), 64, 178 + i * 28, 17, i % 2 ? C.dim : C.text, T));
                cv.text('Page ' + (pg + 1) + ' of ' + pages + (pages > 1 ? ' (turns every 6 s)' : ''), W - 40, 500, 16, C.dim2, { align: 'right', literal: true });
            };
            FS.setup(ctx);
            ctx.loop('MAIN', 2, guard('draw', async () => {
                const cv = ctx.canvas(W, H).clear(C.bg), now = Date.now();
                if (diag) drawDiag(cv); else drawMain(cv, now);
                await ui.image('MAIN_GFX', cv);
            }));

            HW.start(ctx, () => {
                const r = trip(), now = Date.now();
                if (!r) return { label: 'ETA', value: 'No route', sub: guiding() ? 'CarPlay sends no arrival data' : 'Start a route on CarPlay', small: ['ETA', 'No route'] };
                const a = R.arrivalText(r, now) || '--', left = [R.leftText(r.travelSec), r.dist ? r.dist + ' ' + (r.unit || '') : null].filter(Boolean).join(' · ');
                return { label: 'Arrival', value: a, sub: left, sub2: r.src === 'carplay' ? 'CarPlay' : 'BMW navigation',
                    tone: r.traffic === 'red' ? 'crit' : r.traffic === 'yellow' ? 'warn' : 'ok', small: ['Arrival ' + a, left] };
            });
            log.info('started ' + VERSION);
        } catch (e) {
            log.error('start: ' + (e && e.stack || e));
        }
    },
});
