'use strict';
const { HelperClient } = require('./helper-client');

class CatalogModel {
    constructor(options) {
        const o = options || {};
        this.client = o.client || new HelperClient();
        this.changed = o.changed || (() => {});
        this.setTimer = o.setTimeout || setTimeout;
        this.clearTimer = o.clearTimeout || clearTimeout;
        this.visible = false; this.disposed = false; this.busy = false;
        this.status = 'checking'; this.connected = null; this.sourceStatus = null; this.timer = null; this.epoch = 0;
    }
    snapshot() { return { status: this.status, connected: this.connected, sourceStatus: this.sourceStatus, busy: this.busy, visible: this.visible }; }
    emit() { if (!this.disposed) this.changed(this.snapshot()); }
    schedule() {
        if (this.timer !== null) this.clearTimer(this.timer);
        this.timer = null;
        if (this.visible && !this.disposed) this.timer = this.setTimer(() => {
            this.timer = null; this.refresh();
        }, this.status === 'connecting' ? 1500 : 5000);
    }
    setVisible(on) {
        if (this.disposed || this.visible === !!on) return;
        this.visible = !!on; this.epoch++;
        if (this.timer !== null) this.clearTimer(this.timer);
        this.timer = null; this.client.cancelAll(); this.busy = false;
        if (on) this.refresh();
    }
    refresh() { return this.perform('status'); }
    connect() {
        if (this.connected === true || this.status === 'connected' || this.status === 'connecting' || this.status === 'unavailable') return Promise.resolve();
        return this.perform('connect');
    }
    perform(op) {
        if (!this.visible || this.disposed || this.busy) return Promise.resolve();
        if (this.timer !== null) this.clearTimer(this.timer);
        this.timer = null; this.busy = true;
        const epoch = this.epoch;
        if (op === 'connect') this.status = 'connecting';
        this.emit();
        return this.client.request(op).then((result) => {
            if (this.disposed || !this.visible || epoch !== this.epoch || result.cancelled) return;
            this.busy = false;
            // unavailable/error/connecting cannot prove that a saved source vanished.
            if (result.connected === true) this.connected = true;
            else if (result.connected === false && ['not_connected', 'offline'].indexOf(result.status) >= 0) this.connected = false;
            this.sourceStatus = result.sourceStatus || null;
            this.status = this.connected === true && result.status !== 'connected' ? 'connected_unknown' : result.status;
            this.emit(); this.schedule();
        }).catch(() => {
            if (this.disposed || !this.visible || epoch !== this.epoch) return;
            this.busy = false; this.status = this.connected === true ? 'connected_unknown' : 'error'; this.emit(); this.schedule();
        });
    }
    dispose() {
        if (this.disposed) return;
        this.setVisible(false); this.disposed = true;
    }
}
module.exports = { CatalogModel };
