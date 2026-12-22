const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../core/store.cjs');
const { Engine } = require('../core/engine.cjs');
const { Twitch, rewardFields, twitchFields } = require('../core/twitch.cjs');

// Exercise the production engine and store with deterministic time and no live effects.
function setup(t, options = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1700000000000 });
  const store = new Store(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'frost-'))));
  store.saveSettings({ acknowledged: true, guard: false });
  const engine = new Engine(store, options);
  const rewardId = randomUUID();
  const purchase = () => ({ category: 'frost', user: 'Viewer', rewardId, redemptionId: randomUUID() });
  t.after(() => { engine.dispose(); store.close(); });
  return { engine, store, purchase, rewardId };
}

test('video defers ice without consuming its timer; queue IDs survive cancellation', async t => {
  const { engine, purchase } = setup(t);
  engine.enqueue({ id: 'clip', eventId: 'clip', kind: 'fullscreen' });
  const order = purchase();
  const first = await engine.redeem(order);
  const second = await engine.redeem(purchase());
  assert.ok((await engine.redeem(order)).duplicate);
  assert.equal(engine.frost.layers.length, 0);
  engine.cancel(first.eventId);
  t.mock.timers.tick(6000);
  engine.finish('clip');
  const [layer] = engine.frost.layers;
  assert.equal(layer.eventId, second.eventId);
  assert.equal(layer.endsAt - Date.now(), 30000);
  engine.enqueue({ id: 'next', eventId: 'next', kind: 'fullscreen' });
  assert.equal(engine.active, null);
  t.mock.timers.tick(30000);
  assert.equal(engine.active.eventId, 'next');
});

test('four deferred frost purchases preserve the full freeze rule; fifth is refunded', async t => {
  const { engine, purchase } = setup(t);
  engine.enqueue({ id: 'clip', eventId: 'clip', kind: 'fullscreen' });
  const rows = await Promise.all(Array.from({ length: 5 }, () => engine.redeem(purchase())));
  assert.deepEqual(rows.map(r => r.decision), ['accepted', 'accepted', 'accepted', 'accepted', 'refund']);
  engine.finish('clip');
  assert.equal(engine.frost.layers[0].full, true);
  assert.equal(engine.frost.layers[0].eventId, rows[3].eventId);
  engine.stop();
  assert.deepEqual(engine.queue, []);
  assert.deepEqual(engine.frost.layers, []);
});

test('high pressure keeps the effect; sustained critical pressure refunds instead of starting', async t => {
  let level = 'lite';
  const { engine, purchase, store } = setup(t, { load: () => level });
  const order = purchase();
  await engine.redeem(order);
  assert.equal(engine.frost.layers[0].lite, true);
  engine.enqueue({ id: 'error_flood', eventId: 'fake', duration: 5, errorCount: 42 });
  assert.equal(engine.active.errorCount, 42);
  assert.equal(engine.active.lite, true);
  level = 'critical';
  const denied = purchase();
  assert.equal((await engine.redeem(denied)).decision, 'refund');
  assert.equal((await engine.redeem(denied)).duplicate, true);
  assert.equal(engine.frost.layers.length, 1);
  assert.equal(store.history().filter(row => row.data.reason === 'systemBusy').length, 1);
  engine.enqueue({ id: 'clip', eventId: 'clip', kind: 'fullscreen' });
  t.mock.timers.tick(31000);
  assert.equal(engine.active, null);
  level = 'normal';
  engine.pump();
  assert.equal(engine.active.eventId, 'clip');
});

test('frost is separate from roulette and each third keeps its own deadline', async t => {
  const { store, engine, purchase } = setup(t);
  const normal = await engine.redeem({ ...purchase(), category: 'normal' });
  const first = purchase();
  await engine.redeem(first);
  assert.equal((await engine.redeem(first)).duplicate, true);
  assert.equal(engine.active.eventId, normal.eventId);
  assert.equal(engine.queue.length, 0);
  assert.equal(store.meta('lastEffect:frost'), null);
  t.mock.timers.tick(4000);
  await engine.redeem(purchase());
  t.mock.timers.tick(6000);
  await engine.redeem(purchase());
  const layers = engine.view().frost;
  assert.equal(new Set(layers.map(v => v.slot)).size, 3);
  assert.equal(new Set(layers.map(v => v.layout)).size, 1);
  t.mock.timers.tick(20000);
  assert.deepEqual(engine.view().frost, layers.slice(1));
  await engine.redeem(purchase());
  assert.equal(engine.view().frost[2].slot, layers[0].slot);
  t.mock.timers.tick(10000);
  assert.equal(engine.view().frost.length, 1);
  t.mock.timers.tick(20000);
  assert.deepEqual(engine.view().frost, []);
});

test('four concurrent purchases replace all thirds, fifth refunds, no timer extension or resurrection', async t => {
  const { engine, purchase } = setup(t);
  const results = await Promise.all(Array.from({ length: 5 }, () => engine.redeem(purchase())));
  assert.deepEqual(results.map(r => r.decision), ['accepted','accepted','accepted','accepted','refund']);
  const [full] = engine.view().frost;
  assert.ok(full.full);
  assert.equal(full.endsAt, Date.now() + 10000);
  t.mock.timers.tick(9999);
  assert.equal((await engine.redeem(purchase())).decision, 'refund');
  assert.deepEqual(engine.view().frost, [full]);
  t.mock.timers.tick(1);
  assert.deepEqual(engine.view().frost, []);
  assert.equal((await engine.redeem({ ...purchase(), redeemedAt: full.endsAt - 1 })).decision, 'refund');
  assert.equal((await engine.redeem({ ...purchase(), redeemedAt: full.endsAt })).decision, 'accepted');
  engine.stop();
  t.mock.timers.tick(30000);
  assert.deepEqual(engine.view().frost, []);
});

test('pause, OBS readiness, guard, individual cancellation and emergency stop apply to frost', async t => {
  let ready = false;
  const { engine, store, purchase } = setup(t, { ready: () => ready, guard: async () => ({ decision:'refund', reason:'blockedSource' }) });
  assert.equal((await engine.redeem(purchase())).reason, 'obsNotReady');
  ready = true;
  engine.pause(true);
  assert.equal((await engine.redeem(purchase())).reason, 'paused');
  engine.pause(false);
  const part = await engine.redeem(purchase());
  await engine.redeem(purchase());
  engine.cancel(part.eventId);
  assert.equal(engine.view().frost.length, 1);
  store.saveSettings({ guard: true, pcSources: ['Game'] });
  assert.equal((await engine.redeem(purchase())).reason, 'blockedSource');
  engine.stop();
  assert.deepEqual(engine.view().frost, []);
});

test('Twitch creates an open reward with no limits, cancels only extra purchases once and retries a failed refund', async t => {
  const { store, engine, rewardId } = setup(t);
  const auth = new EventEmitter();
  auth.saved = { user: { id: '100' }, clientId: 'test' };
  auth.getProvider = async () => ({ getAccessTokenForUser: async () => ({ accessToken: 'test' }) });
  auth.validate = async () => {};
  let fail = true;
  const canceled = [];
  const twitch = new Twitch({ auth, engine, store, fetchImpl: async (url, opts) => {
    const id = new URL(url).searchParams.get('id');
    if (opts.method === 'PATCH') {
      assert.equal(JSON.parse(opts.body).status, 'CANCELED');
      if (fail) throw Error('network');
      canceled.push(id);
    }
    return Response.json({ data: id ? [{ id, status: canceled.includes(id) ? 'CANCELED' : 'UNFULFILLED' }] : [] });
  } });
  t.after(() => twitch.close());
  const r = rewardFields('frost');
  const fields = twitchFields(r, true);
  assert.equal(fields.cost, 500);
  assert.equal(fields.is_enabled, true);
  assert.equal(fields.should_redemptions_skip_request_queue, false);
  assert.equal(fields.is_global_cooldown_enabled, false);
  assert.equal('global_cooldown_seconds' in fields, false);
  twitch.put({ ...r, remoteId: rewardId, account: '100', clientId: 'test' });
  const events = Array.from({length: 5}, () => ({ id: randomUUID(), account:'100', user:'Viewer', status:'UNFULFILLED', rewardId }));
  for (const event of events) await twitch.receive(event);
  assert.equal(twitch.view().pending, 1);
  fail = false;
  t.mock.timers.tick(10000);
  await twitch.tick();
  await twitch.receive(events[4]);
  assert.deepEqual(canceled, [events[4].id]);
  assert.equal(twitch.view().pending, 0);
  assert.equal(twitch.purchases().filter(p => p.refundable).length, 4);
  assert.deepEqual(engine.view().frost, []);
});
