const { randomUUID, randomInt } = require('node:crypto');

// Each cycle shares one layout. Reuse only a free region, never restart a neighbour.
class Frost {
  constructor(engine) {
    this.engine = engine;
    this.layers = [];
    this.timer = null;
  }

  // A delayed Twitch delivery can arrive after the full-screen timer has expired.
  blocked(at, rewardId) {
    if (this.layers.some(layer => layer.full && layer.endsAt > this.engine.now())) return true;
    if (!Number.isFinite(at)) return false;
    const recent = this.engine.store.meta('fullFrostWindows') || [];
    return recent.some(win => win.rewardId === rewardId && at >= win.startedAt && at < win.endsAt);
  }

  // A fourth purchase replaces all partial layers; they never return afterwards.
  add(key, user, rewardId, eventId = randomUUID()) {
    const { store, now } = this.engine;
    const startedAt = now();
    const live = this.layers.filter(layer => layer.endsAt > startedAt);
    if (live.some(layer => layer.full)) throw Error('frostFull');
    const free = [0, 1, 2].filter(slot => !live.some(layer => layer.slot === slot));
    const full = !free.length;
    const layer = { eventId, full, startedAt, endsAt: startedAt + (full ? 10000 : 30000),
      layout: live[0]?.layout ?? randomInt(65536), slot: full ? -1 : free[randomInt(free.length)] };
    if (this.engine.load() !== 'normal') layer.lite = true;
    const result = { ok: true, decision: 'accepted', eventId, effect: 'frost' };
    if (rewardId) {
      if (full) {
        const recent = store.meta('fullFrostWindows') || [];
        store.setMeta('fullFrostWindows', [...recent.slice(-63), { rewardId, startedAt, endsAt: layer.endsAt }]);
      }
      if (key) store.remember(key, result);
    }
    this.layers = full ? [layer] : [...live, layer];
    store.log('started', { effect: 'frost', user, eventId });
    this.schedule();
    return result;
  }

  // Always arm the nearest deadline, even when layers expire out of order.
  schedule() {
    const { clearTimer, setTimer, now } = this.engine;
    if (this.timer !== null) clearTimer(this.timer);
    this.timer = null;
    if (this.layers.length) {
      const end = Math.min(...this.layers.map(layer => layer.endsAt));
      this.timer = setTimer(() => {
        const time = now();
        for (const layer of this.layers) {
          if (layer.endsAt <= time) this.engine.store.log('timeout', { effect: 'frost', eventId: layer.eventId });
        }
        this.layers = this.layers.filter(layer => layer.endsAt > time);
        this.schedule();
        this.engine.changed();
        this.engine.pump();
      }, Math.max(0, end - now()));
    }
  }

  // A manual refund or emergency stop can end a full window early.
  clear(eventId) {
    const removed = this.layers.filter(layer => !eventId || layer.eventId === eventId);
    if (!removed.length) return;
    this.layers = this.layers.filter(layer => !removed.includes(layer));
    this.schedule();
    if (!removed[0].full) return;
    try {
      const { store, now } = this.engine;
      const recent = store.meta('fullFrostWindows') || [];
      const last = recent.at(-1);
      if (last?.startedAt === removed[0].startedAt && last.endsAt > now()) {
        last.endsAt = now();
        store.setMeta('fullFrostWindows', recent);
      }
    } catch {
      this.engine.store.log('historyUnavailable');
    }
  }
}
module.exports = { Frost };
