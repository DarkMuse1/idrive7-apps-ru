'use strict';
const G = require('./kit/gauges');
const COPY = {
    checking: ['Checking catalog', 'Please wait while we check the connection.'],
    not_connected: ['Catalog is not connected', 'Add music, video and other apps to MGU Store.'],
    connecting: ['Connecting catalog', 'Please wait. This may take a little time.'],
    connected: ['Catalog is connected', 'Open MGU Store and choose an app to install.'],
    connected_offline: ['Catalog is connected', 'An internet connection is needed to refresh the app list.'],
    connected_saved: ['Catalog is connected', 'The catalog is saved. Refresh the app list in MGU Store.'],
    connected_unknown: ['Catalog was connected', 'The current catalog status is unavailable. Refresh the status.'],
    offline: ['Catalog is offline', 'Check the internet connection and try again.'],
    unavailable: ['Connection service is unavailable', 'Install the connection service with this app in MGU Store.'],
    error: ['Could not confirm connection', 'Refresh the status or try connecting again.']
};
function controls(state) {
    const s = state.status;
    return {
        connect: state.connected !== true && !state.busy && ['connected', 'connected_unknown', 'connecting', 'unavailable', 'checking'].indexOf(s) < 0,
        refresh: !state.busy,
        label: state.connected === true || s === 'connected' ? 'Catalog connected' : s === 'connecting' ? 'Connecting...' :
            s === 'offline' || s === 'error' ? 'Try connecting again' : 'Connect catalog'
    };
}
function draw(cv, t, state, actions) {
    const key = state.status === 'connected' ? (state.sourceStatus === 'offline' ? 'connected_offline' :
        state.sourceStatus === 'unknown' ? 'connected_saved' : 'connected') : state.status;
    const copy = COPY[key] || COPY.error, buttons = controls(state);
    cv.clear(t.bg);
    cv.text('Additional apps', 72, 78, 42, t.text);
    cv.text('A separate catalog in MGU Store', 74, 120, 25, t.dim);
    cv.roundRect(72, 162, 1456, 215, 12, t.panelTop);
    cv.fillRect(72, 174, 5, 190, state.status === 'connected' ? '#4bce91' : state.status === 'offline' || state.status === 'error' ? t.warn : '#81c4ff');
    cv.text(copy[0], 108, 225, 34, t.text);
    cv.text(copy[1], 108, 276, 27, t.dim);
    cv.text('Apps are installed separately. Nothing is installed automatically.', 108, 329, 23, t.dim);
    G.button(cv, t, 72, 412, 660, 66, buttons.label, actions.connect, { primary: true, busy: !buttons.connect, key: 'connect-catalog', color: '#81c4ff' });
    G.button(cv, t, 756, 412, 430, 66, 'Refresh status', actions.refresh, { busy: !buttons.refresh, key: 'refresh-status' });
    return cv;
}
module.exports = { COPY, controls, draw };
