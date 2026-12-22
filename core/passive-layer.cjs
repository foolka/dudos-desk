const { createDesktopWindow } = require('./desktop-window.cjs');
const { INPUT_EFFECTS } = require('./model.cjs');

// Keep the banner at the same size and position as in the full OBS scene.
function layerBounds(bounds, compact) {
	if (!compact) return bounds;
	const scale = Math.min(bounds.width / 1920, bounds.height / 1080);
	const width = Math.ceil(640 * scale);
	return { x: bounds.x + Math.floor((bounds.width - width) / 2), y: bounds.y, width, height: Math.ceil(230 * scale) };
}

// Only click-through visuals share this renderer. It never owns keyboard focus.
class PassiveLayer {
	constructor({ BrowserWindow, display, preload, url, secure, failed, reveal = window => window.showInactive() }) {
		Object.assign(this, { BrowserWindow, display, preload, url, secure, failed, reveal });
		this.serial = 0;
		this.retryAt = 0;
		this.visible = false;
		this.layers = [];
		this.idleSince = Date.now();
	}

	// Warm the renderer at a small size. Reuse it while a stream is connected.
	warm() {
		if (this.window || Date.now() < this.retryAt) return;
		try {
			const bounds = layerBounds(this.display().bounds, true);
			const window = createDesktopWindow(this.BrowserWindow, { bounds }, false, this.preload, true);
			this.window = window;
			this.secure(window, this.url);
			const fail = () => { if (this.window === window) this.failure(); };
			window.once('closed', fail);
			window.once('unresponsive', fail);
			window.webContents.once('render-process-gone', fail);
			window.loadURL(this.url).then(() => {
				if (this.window !== window) return;
				this.loaded = true;
				this.send();
			}).catch(fail);
		} catch { this.failure(); }
	}

	// A stalled passive layer must never leave input inversion active without its banner.
	failure() {
		const id = this.active?.eventId;
		this.destroy();
		this.retryAt = Date.now() + 5000;
		this.failed(id);
	}

	// Recompute bounds only on a new effect, monitor or layout, not each input event.
	update(active, layers) {
		if (active?.eventId === this.active?.eventId && active?.mediaStartedAt === this.active?.mediaStartedAt &&
			active?.lite === this.active?.lite && this.layers === layers) return;
		this.active = active;
		this.layers = layers;
		if (!active && !layers.length) this.idleSince = Date.now();
		if (!this.window && (active || layers.length)) {
			this.retryAt = 0;
			this.warm();
		}
		if (this.loaded) {
			try { this.send(); } catch { this.failure(); }
		}
	}

	// Clear stale video and hide before resizing. Never bring back an expired frame.
	send() {
		const window = this.window;
		const { active, layers } = this;
		const compact = !layers.length && (!active || INPUT_EFFECTS.includes(active.id));
		const bounds = layerBounds(this.display().bounds, compact);
		const serial = ++this.serial;
		if (this.visible && ((!active && !layers.length) || compact !== this.compact)) {
			window.hide();
			this.visible = false;
		}
		if (this.compact !== compact || this.bounds?.x !== bounds.x || this.bounds?.y !== bounds.y ||
			this.bounds?.width !== bounds.width || this.bounds?.height !== bounds.height) {
			window.setBounds(bounds);
			this.bounds = bounds;
			this.compact = compact;
		}
		window.webContents.send('effect:scene', { serial, active, layers, compact });
	}

	// A delayed decode may finish after a refund, stop or replacement.
	painted(sender, serial) {
		if (!this.loaded || sender !== this.window.webContents || serial !== this.serial || this.visible) return;
		if (!(this.active?.endsAt > Date.now()) && !this.layers.some(layer => layer.endsAt > Date.now())) return;
		try {
			this.reveal(this.window);
			this.visible = true;
		} catch { this.failure(); }
	}

	// Drop the warm process after OBS disconnects instead of keeping it in the tray.
	maintain(connected) {
		if (connected) {
			this.idleSince = Date.now();
			this.warm();
		} else if (!this.active && !this.layers.length && this.window && Date.now() - this.idleSince > 60000) {
			this.destroy();
		}
	}

	destroy() {
		const window = this.window;
		this.window = this.bounds = this.active = null;
		this.layers = [];
		this.serial++;
		this.visible = this.loaded = false;
		if (window && !window.isDestroyed()) window.destroy();
	}
}

module.exports = { PassiveLayer, layerBounds };
