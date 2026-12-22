const { loadSdk } = require('./twitch-auth.cjs');
const { refundText } = require('./refund-chat.cjs');
const CATEGORIES = ['normal', 'strong', 'frost'];

// Zero disables a Twitch limit; identifiers belong to the saved binding, not form input.
function rewardFields(category, input = {}) {
  if (!CATEGORIES.includes(category)) throw Error('invalidValue');
  if (category === 'frost') input = {
    title: 'Заморозить экран', cost: 500, color: '#338AC8',
    prompt: 'Круг инея примерно на 20% экрана на 30 секунд. Если уже замёрзли три участка, весь экран замёрзнет на 10 секунд, затем очистится. Покупки в эти 10 секунд вернутся баллами.',
    ...input
  };
  const title = String(input.title ?? (category === 'normal' ? 'Dudos' : 'Dudos Plus')).trim();
  const prompt = String(input.prompt ?? '').trim();
  if (!title || title.length > 45 || prompt.length > 200) throw Error('invalidValue');
  const result = { category, title, prompt, color: input.color ?? '#B83A5D', enabled: input.enabled !== false, paused: input.paused === true };
  if (!/^#[0-9a-f]{6}$/i.test(result.color)) throw Error('invalidValue');
  for (const [key, fallback, min, max] of [['cost', category === 'normal' ? 100 : 300, 1, 1000000000], ['cooldown', 0, 0, 604800], ['perStream', 0, 0, 1000000], ['perUser', 0, 0, 1000000]]) {
    const value = Number(input[key] ?? fallback);
    if (!Number.isSafeInteger(value) || value < min || value > max) throw Error('invalidValue');
    result[key] = value;
  }
  return result;
}

// Omit disabled numeric limits: Twitch accepts positive values only when enabled.
function twitchFields(r, creating = false) {
  return { title: r.title, prompt: r.prompt, cost: r.cost, background_color: r.color, is_enabled: r.enabled,
    is_user_input_required: false, should_redemptions_skip_request_queue: false,
    is_max_per_stream_enabled: r.perStream > 0, ...(r.perStream > 0 ? { max_per_stream: r.perStream } : {}),
    is_max_per_user_per_stream_enabled: r.perUser > 0, ...(r.perUser > 0 ? { max_per_user_per_stream: r.perUser } : {}),
    is_global_cooldown_enabled: r.cooldown > 0, ...(r.cooldown > 0 ? { global_cooldown_seconds: r.cooldown } : {}),
    ...(!creating ? { is_paused: r.paused } : {}) };
}

class Twitch {
  constructor({ auth, store, engine, sdk = loadSdk, fetchImpl = fetch, changed = () => {} }) {
    Object.assign(this, { auth, store, engine, sdk, fetchImpl, changed });
    this.epoch = 0; this.status = 'signed_out'; this.inflight = new Map(); this.writes = new Set(); this.waiting = new Map(); this.lastRewards = 0;
    this.onRetry = () => this.reconnect();
    this.backfill = new Map();
    auth.on('retry', this.onRetry);
  }
  account() { return this.auth.saved?.user.id || ''; }
  client() { return this.auth.saved?.clientId || ''; }
  owns(r) { return !!this.account() && r.account === this.account() && r.clientId === this.client(); }
  rewards() { const saved = this.store.meta('twitchRewards') || {}; return CATEGORIES.map(c => ({ ...rewardFields(c), ...saved[c] })); }
  view() { return { status: this.status, rewards: this.rewards(), pending: Object.keys(this.store.meta('twitchSettlements') || {}).length, chatPermission: this.auth.saved?.token?.scope?.includes('user:write:chat') === true }; }
  put(r) { this.store.setMeta('twitchRewards', { ...(this.store.meta('twitchRewards') || {}), [r.category]: r }); this.changed(); }
  purchases() { return this.store.purchases().map(p => ({ ...p, refundable: this.owns(p) && p.status === 'UNFULFILLED' && !p.desired })); }
  // Keep effect completion separate from Twitch settlement, including across restarts.
  async refund(key) {
    const purchase = this.store.purchase(key);
    if (!purchase || !this.owns(purchase)) throw Error('accountChanged');
    if (purchase.status !== 'UNFULFILLED' || purchase.desired) throw Error('refundUnavailable');
    const job = { ...purchase, desired: 'CANCELED', reason: 'manualRefund' };
    this.store.backup();
    this.store.savePurchase(key, job);
    this.store.setMeta('twitchSettlements', { ...(this.store.meta('twitchSettlements') || {}), [key]: job });
    this.engine.cancel(purchase.eventId);
    this.changed();
    await this.settle(key, job);
  }
  // Observe external pauses; resume only a pause that this application owns.
  async refreshRewards() {
    const result = await this.request('GET', 'channel_points/custom_rewards', { only_manageable_rewards: 'true' });
    for (const r of this.rewards().filter(r => r.remoteId && this.owns(r))) {
      const remote = result.data?.find(item => item.id === r.remoteId);
      if (!remote) continue;
      let autoPaused = r.autoPaused === true, paused = remote.is_paused;
      const shouldPause = this.store.settings().paused;
      const patch = {};
      if (remote.should_redemptions_skip_request_queue === true) patch.should_redemptions_skip_request_queue = false;
      if (shouldPause && !paused && remote.is_enabled) { patch.is_paused = true; autoPaused = true; }
      else if (!shouldPause && autoPaused && !r.paused) { patch.is_paused = false; autoPaused = false; }
      if (Object.keys(patch).length) {
        const updated = await this.request('PATCH', 'channel_points/custom_rewards', { id: r.remoteId }, patch);
        const saved = updated.data?.find(item => item.id === r.remoteId);
        if (!saved || (patch.is_paused !== undefined && saved.is_paused !== patch.is_paused)) throw Error('twitchRequestFailed');
        paused = saved.is_paused;
      }
      const observed = { enabled: remote.is_enabled, paused, inStock: remote.is_in_stock, cooldownUntil: remote.cooldown_expires_at || '', checkedAt: Date.now() };
      if (r.observed && (r.observed.paused !== paused || r.observed.enabled !== remote.is_enabled)) this.store.log('rewardStateChanged', { user: r.title, reason: paused ? 'paused' : remote.is_enabled ? 'ready' : 'off' });
      const latest = this.rewards().find(item => item.category === r.category);
      if (latest.remoteId === r.remoteId && this.owns(latest)) this.put({ ...latest, autoPaused, observed });
    }
    this.lastRewards = Date.now();
  }
  save(category, input) {
    const existing = this.rewards().find(r => r.category === category);
    if (this.writes.has(category) || existing?.sync === 'creating') throw Error('rewardBusy');
    const next = { ...existing, ...rewardFields(category, input) };
    this.store.backup(); this.put(next); return next;
  }
  async request(method, endpoint, params = {}, body) {
    const account = this.account(), client = this.client();
    if (!account || this.closed) throw Error('loginRequired');
    const provider = await this.auth.getProvider();
    const chat = endpoint === 'chat/messages';
    let token = await provider.getAccessTokenForUser(account, [chat ? 'user:write:chat' : 'channel:manage:redemptions']);
    const valid = () => { if (this.closed || account !== this.account() || client !== this.client()) throw Error('accountChanged'); };
    const send = access => {
      valid();
      return this.fetchImpl('https://api.twitch.tv/helix/' + endpoint + (chat ? '' : '?' + new URLSearchParams({ broadcaster_id: account, ...params })), {
        method, headers: { 'Client-Id': client, Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(15000)
      });
    };
    let response = await send(token.accessToken);
    if (response.status === 401) { token = await provider.refreshAccessTokenForUser(account); response = await send(token.accessToken); }
    valid();
    if (!response.ok) throw Object.assign(Error(response.status === 403 ? 'twitchDenied' : response.status === 429 ? 'twitchRateLimit' : 'twitchRequestFailed'), { status: response.status });
    const result = response.status === 204 ? {} : await response.json(); valid(); return result;
  }
  async publish(category) {
    if (this.writes.has(category)) throw Error('rewardBusy');
    this.writes.add(category);
    try {
      let r = this.rewards().find(r => r.category === category);
      if (!r) throw Error('invalidValue');
      if (!this.account()) throw Error('loginRequired');
      if (r.remoteId) {
        if (!this.owns(r)) throw Error('accountChanged');
        await this.request('PATCH', 'channel_points/custom_rewards', { id: r.remoteId }, twitchFields(r));
        this.put({ ...r, sync: 'synced' }); return;
      }
      const list = (await this.request('GET', 'channel_points/custom_rewards', { only_manageable_rewards: 'true' })).data;
      if (r.sync === 'creating') {
        if (!this.owns(r)) throw Error('accountChanged');
        const recovered = list.find(x => x.title === r.createTitle && !r.knownIds.includes(x.id));
        if (recovered) {
          r = { ...r, remoteId: recovered.id, sync: 'pending' }; this.put(r);
          await this.request('PATCH', 'channel_points/custom_rewards', { id: r.remoteId }, twitchFields(r));
          this.put({ ...r, sync: 'synced' }); return;
        }
      } else {
        if (list.some(x => x.title.toLowerCase() === r.title.toLowerCase())) throw Error('rewardTitleExists');
        r = { ...r, account: this.account(), clientId: this.client(), sync: 'creating', createTitle: r.title, knownIds: list.map(x => x.id) };
        this.store.backup(); this.put(r);
      }
      try {
        const result = await this.request('POST', 'channel_points/custom_rewards', {}, twitchFields(r, true));
        r = { ...r, remoteId: result.data[0].id, sync: 'synced' }; this.put(r);
        if (r.paused) await this.request('PATCH', 'channel_points/custom_rewards', { id: r.remoteId }, { is_paused: true });
      } catch (error) {
        if (!r.remoteId && error.status && error.status < 500) this.put({ ...r, sync: 'draft' });
        throw error;
      }
    } finally { this.writes.delete(category); }
  }
  async remove(category) {
    if (this.writes.has(category)) throw Error('rewardBusy');
    this.writes.add(category);
    try {
      const r = this.rewards().find(r => r.category === category);
      if (!r?.remoteId || !this.owns(r)) throw Error('accountChanged');
      const pending = await this.request('GET', 'channel_points/custom_rewards/redemptions', { reward_id: r.remoteId, status: 'UNFULFILLED', first: '1' });
      if (pending.data.length) throw Error('rewardHasPending');
      await this.request('DELETE', 'channel_points/custom_rewards', { id: r.remoteId });
      this.put(rewardFields(category, r));
    } finally { this.writes.delete(category); }
  }
  receive(event) {
    if (event.account !== this.account() || String(event.status).toLowerCase() !== 'unfulfilled') return Promise.resolve();
    const reward = this.rewards().find(r => r.remoteId === event.rewardId && this.owns(r));
    if (!reward) return Promise.resolve();
    const key = event.account + ':' + event.id;
    if (this.inflight.has(key)) return this.inflight.get(key);
    if (this.store.purchase(key)) return Promise.resolve();
    const epoch = this.epoch;
    const run = (async () => {
      const result = await this.engine.redeem({ category: reward.category, rewardId: reward.remoteId, redemptionId: event.id, user: event.user, redeemedAt: event.redeemedAt });
      if (epoch !== this.epoch || !this.owns(reward)) return;
      if (!['accepted', 'refund'].includes(result.decision)) {
        this.recordWaiting(key, result.reason, event.user);
        this.status = result.reason; this.changed(); return;
      }
      this.waiting.delete(key);
      const settlement = { key, at: Date.now(), account: reward.account, clientId: reward.clientId, rewardId: reward.remoteId, id: event.id, eventId: result.eventId, effect: result.effect, title: reward.title, status: 'UNFULFILLED', desired: result.decision === 'accepted' ? '' : 'CANCELED', reason: result.reason, user: event.user, language: this.store.settings().language };
      this.store.savePurchase(key, settlement);
      if (!settlement.desired) { this.status = 'twitchConnected'; this.changed(); return; }
      this.store.setMeta('twitchSettlements', { ...(this.store.meta('twitchSettlements') || {}), [key]: settlement });
      await this.settle(key, settlement);
      if (epoch === this.epoch) { this.status = 'twitchConnected'; this.changed(); }
    })().catch(() => {
      if (epoch !== this.epoch) return;
      this.recordWaiting(key, 'twitchRetry', event.user);
      this.status = 'twitchRetry'; this.changed();
    }).finally(() => this.inflight.delete(key));
    this.inflight.set(key, run); return run;
  }
  // Record a changed hold reason once, not on every reconciliation poll.
  recordWaiting(key, reason, user) {
    if (this.waiting.get(key) === reason) return;
    this.waiting.delete(key);
    this.waiting.set(key, reason);
    if (this.waiting.size > 300) this.waiting.delete(this.waiting.keys().next().value);
    this.store.log('hold', { reason, user });
  }
  async settle(key, job) {
    if (!this.owns(job)) return;
    const existing = await this.request('GET', 'channel_points/custom_rewards/redemptions', { reward_id: job.rewardId, id: job.id });
    let status = existing.data[0]?.status;
    if (!status) throw Error('twitchRequestFailed');
    if (status === 'UNFULFILLED') {
      // Old pending confirmations must not consume the new refund opportunity.
      if (job.desired === 'FULFILLED') {
        this.store.savePurchase(key, { ...job, key, at: job.at || Date.now(), status, desired: '' });
        const pending = this.store.meta('twitchSettlements') || {}; delete pending[key]; this.store.setMeta('twitchSettlements', pending);
        return;
      }
      const updated = await this.request('PATCH', 'channel_points/custom_rewards/redemptions', { reward_id: job.rewardId, id: job.id }, { status: job.desired });
      status = updated.data?.find(item => item.id === job.id)?.status;
      if (status !== job.desired) throw Error('twitchRequestFailed');
    }
    const pending = this.store.meta('twitchSettlements') || {}; delete pending[key]; this.store.setMeta('twitchSettlements', pending);
    const purchase = this.store.purchase(key);
    if (purchase) this.store.savePurchase(key, { ...purchase, status, desired: '' });
    if (job.reason === 'manualRefund') this.store.log(status === 'CANCELED' ? 'refunded' : 'refundUnavailable', { user: job.user, effect: job.effect, eventId: job.eventId });
    if (status === 'CANCELED' && job.desired === 'CANCELED') await this.notifyRefund(job);
    this.changed();
  }
  // Mark before sending: an ambiguous network response must not duplicate chat messages.
  async notifyRefund(job) {
    if (!this.owns(job)) return;
    const message = refundText(job);
    if (!message) return;
    const key = job.rewardId.toLowerCase() + ':' + job.id.toLowerCase();
    const receipt = this.store.redemption(key);
    if (!receipt || receipt.decision !== 'refund' || receipt.notificationAttempted) return;
    this.store.remember(key, { ...receipt, notificationAttempted: true });
    this.store.log('refunded', { reason: job.reason, user: job.user });
    if (!this.view().chatPermission) {
      this.store.log('refundChatFailed', { reason: 'chatPermissionRequired', user: job.user });
      return;
    }
    try {
      const result = await this.request('POST', 'chat/messages', {}, { broadcaster_id: job.account, sender_id: job.account, message });
      if (result.data?.[0]?.is_sent !== true) throw Error('chatNotSent');
      this.store.log('refundChatSent', { user: job.user });
    } catch {
      this.store.log('refundChatFailed', { reason: 'chatSendUnconfirmed', user: job.user });
    }
  }
  async tick() {
    if (this.busy || !this.account() || this.closed) return;
    const epoch = this.epoch; this.busy = true;
    try {
      await this.auth.validate();
      if (Date.now() - this.lastRewards >= 60000) await this.refreshRewards();
      for (const r of this.rewards().filter(r => r.remoteId && this.owns(r))) {
        let after = this.backfill.get(r.remoteId) || '';
        for (let page = 0; page < 10 && epoch === this.epoch; page++) {
          const result = await this.request('GET', 'channel_points/custom_rewards/redemptions', { reward_id: r.remoteId, status: 'UNFULFILLED', first: '50', sort: 'OLDEST', ...(after ? { after } : {}) });
          if (epoch !== this.epoch) return;
          for (const e of result.data) await this.receive({ account: r.account, id: e.id, rewardId: r.remoteId, user: e.user_name, status: e.status, redeemedAt: Date.parse(e.redeemed_at) });
          after = result.pagination?.cursor;
          if (after) this.backfill.set(r.remoteId, after);
          else this.backfill.delete(r.remoteId);
          if (!after) break;
        }
      }
      for (const [key, job] of Object.entries(this.store.meta('twitchSettlements') || {}).slice(0, 40)) {
        if (epoch !== this.epoch) return;
        if (this.inflight.has(key)) continue;
        await this.settle(key, job);
      }
    } catch { if (epoch === this.epoch) { this.backfill.clear(); this.status = 'twitchRetry'; this.changed(); } }
    finally { this.busy = false; }
  }
  async connect() {
    this.stop(); const epoch = this.epoch;
    if (!this.account() || this.closed) return;
    this.status = 'twitchConnecting'; this.changed();
    try {
      const sdk = await this.sdk(), authProvider = await this.auth.getProvider();
      if (epoch !== this.epoch) return;
      const listener = this.listener = new sdk.EventSubWsListener({ apiClient: new sdk.ApiClient({ authProvider }), logger: { minLevel: 'error' } });
      listener.onChannelRedemptionAdd(this.account(), e => { if (epoch === this.epoch) void this.receive({ account: e.broadcasterId, id: e.id, rewardId: e.rewardId, user: e.userDisplayName, status: e.status, redeemedAt: e.redemptionDate?.getTime() }); });
      listener.onChannelRedemptionUpdate(this.account(), e => {
        if (epoch !== this.epoch) return;
        const key = e.broadcasterId + ':' + e.id, p = this.store.purchase(key);
        const status = String(e.status).toUpperCase();
        if (!p || !this.owns(p) || !['CANCELED', 'FULFILLED'].includes(status)) return;
        this.store.savePurchase(key, { ...p, status, desired: '' });
        if (status === 'CANCELED') this.engine.cancel(p.eventId);
        this.changed();
      });
      listener.onChannelRewardUpdate(this.account(), () => { if (epoch === this.epoch) { this.lastRewards = 0; void this.tick(); } });
      listener.onSubscriptionCreateSuccess(() => { if (epoch === this.epoch) { this.status = 'twitchConnected'; this.changed(); } });
      listener.onSubscriptionCreateFailure(() => { if (epoch === this.epoch) this.reconnect(); });
      listener.onUserSocketDisconnect(() => { if (epoch === this.epoch) { this.status = 'twitchRetry'; this.changed(); } });
      listener.onUserSocketConnect(() => { if (epoch === this.epoch) { this.status = 'twitchConnected'; this.changed(); } });
      listener.onRevoke(() => { if (epoch === this.epoch) { this.auth.invalidate('reauthRequired'); this.stop(); } });
      listener.start(); this.timer = setInterval(() => void this.tick(), 15000); this.timer.unref(); void this.tick();
    } catch { if (epoch === this.epoch) this.reconnect(); }
  }
  reconnect() { this.stop(); this.status = 'twitchRetry'; this.changed(); if (!this.auth.invalid && !this.closed) { this.retry = setTimeout(() => void this.connect(), 15000); this.retry.unref(); } }
  stop() { this.epoch++; this.backfill.clear(); this.lastRewards = 0; clearInterval(this.timer); clearTimeout(this.retry); this.listener?.stop(); this.listener = null; this.status = 'signed_out'; }
  close() { this.closed = true; this.stop(); this.auth.off('retry', this.onRetry); }
}
module.exports = { Twitch, rewardFields, twitchFields };
