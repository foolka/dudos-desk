const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');

// Whole-machine deltas; never launch a driver utility during gameplay.
function counters() {
	let idle = 0, total = 0;
	for (const { times } of os.cpus()) {
		idle += times.idle;
		total += times.idle + times.user + times.nice + times.sys + times.irq;
	}
	return { idle, total };
}

// Use only fresh OBS counters, not the cumulative number of drops since launch.
function delta(current, previous, name) {
	if (!Number.isFinite(current?.[name]) || !Number.isFinite(previous?.[name])) return null;
	return Math.max(0, current[name] - previous[name]);
}

// Two consecutive critical samples are required before declining a new heavy effect.
function pressure(sample) {
	const missed = (sample.renderSkipped || 0) + (sample.encodeSkipped || 0);
	if (sample.freeMB < 512 || sample.lagMs > 750 || missed >= 30) return 'critical';
	if (sample.freeMB < 1536 || sample.cpu >= 90 || sample.lagMs > 120 || missed >= 2 || sample.renderMs >= 14) return 'lite';
	return 'normal';
}

class LoadMonitor {
	constructor(profile, socket) {
		this.file = path.join(profile, 'performance.jsonl');
		this.socket = socket;
		this.pending = Promise.resolve();
		this.active = new Map();
		this.after = [];
		this.coolUntil = 0;
		this.criticalCount = 0;
		this.last = { at: Date.now(), freeMB: Math.round(os.freemem() / 1048576) };
	}

	start() {
		this.previous = counters();
		this.timer = setInterval(() => this.tick(), 2000);
		this.timer.unref();
	}

	level() {
		if (this.criticalCount >= 2) return 'critical';
		return Date.now() < this.coolUntil ? 'lite' : 'normal';
	}

	// Share the existing authenticated socket; no new OBS connection or permissions.
	tick() {
		const at = Date.now();
		const current = counters();
		const total = current.total - this.previous.total;
		const cpu = total > 0 ? Math.round(100 * (1 - (current.idle - this.previous.idle) / total)) : null;
		this.previous = current;
		const obs = this.obs;
		this.obs = null;
		const sample = {
			at, cpu, freeMB: Math.round(os.freemem() / 1048576),
			lagMs: Math.max(0, at - this.last.at - 2000),
			renderSkipped: delta(obs, this.previousObs, 'renderSkippedFrames'),
			encodeSkipped: delta(obs, this.previousObs, 'outputSkippedFrames'),
			renderMs: Number.isFinite(obs?.averageFrameRenderTime) ? +obs.averageFrameRenderTime.toFixed(2) : null
		};
		this.previousObs = obs;
		this.last = sample;
		const level = pressure(sample);
		this.criticalCount = level === 'critical' ? this.criticalCount + 1 : 0;
		if (level !== 'normal') this.coolUntil = at + 10000;
		for (const effect of this.active.values()) this.record(effect, 'during');
		for (const effect of this.after.splice(0)) this.record(effect, 'after');
		const socket = this.socket();
		if (socket?.ready && !this.busy) {
			this.busy = true;
			socket.request('GetStats').then(result => {
				if (socket === this.socket()) this.obs = result;
			}).catch(() => {}).finally(() => { this.busy = false; });
		}
	}

	// Only local timing and resource counters, never chat, key presses or viewer names.
	track({ active, frost }) {
		const live = new Map();
		for (const item of active ? [...frost, active] : frost) {
			const effect = { id: item.eventId, kind: item.mediaKind || item.id || (item.full ? 'fullFrost' : 'frost'), lite: !!item.lite };
			live.set(effect.id, effect);
			if (!this.active.has(effect.id)) this.record(effect, 'before');
		}
		for (const [id, effect] of this.active) {
			if (!live.has(id)) {
				this.record(effect, 'end');
				this.after.push(effect);
			}
		}
		this.active = live;
	}

	// Bound disk use to two short logs. Filesystem failures do not block effects.
	record(effect, phase) {
		const line = JSON.stringify({ ...effect, phase, time: Date.now(), load: this.level(), sample: this.last }) + '\n';
		this.pending = this.pending.then(async () => {
			const info = await fs.stat(this.file).catch(() => null);
			if (info && info.size >= 1024 * 1024) await fs.rename(this.file, this.file + '.1');
			await fs.appendFile(this.file, line);
		}).catch(() => {});
	}

	close() {
		clearInterval(this.timer);
		return this.pending;
	}
}

module.exports = { LoadMonitor, pressure, delta };
