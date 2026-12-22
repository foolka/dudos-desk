const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('../core/store.cjs');

// Only the passive surface is enabled. Test mode suppresses show, hooks, auth and real OBS.
(async () => {
	const root = path.resolve(__dirname, '..');
	const profile = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dudos-layer-')));
	const store = new Store(profile);
	store.saveSettings({ acknowledged: true, audioTarget: 'off' });
	store.close();
	const executablePath = process.env.DUDOS_EXE;
	const app = await _electron.launch({
		executablePath, args: [...(executablePath ? [] : [root]), '--test-mode', '--hidden-layer-test'],
		env: { ...process.env, DUDOS_DESK_TEST_DATA: profile }
	});
	try {
		const panel = await app.firstWindow();
		await panel.locator('#effect-form').waitFor();
		const call = async (name, value) => {
			const result = await panel.evaluate(([method, input]) => window.desk[method](input), [name, value]);
			assert.equal(result.ok, true, result.error);
			return result.value;
		};
		const snapshot = await call('state');
		assert.ok(snapshot.test && snapshot.profile === profile);
		assert.equal(snapshot.awake, false);
		const update = await call('state', { statusOnly: true, activityVersion: snapshot.activityVersion });
		assert.equal(update.history, undefined);
		assert.equal(update.effects, undefined);
		assert.equal(update.purchases, undefined);
		const hidden = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every(w => !w.isVisible() && !w.isFocused()));
		assert.ok(await hidden());
		await panel.waitForFunction(() => !awake);
		const polls = await panel.evaluate(() => pollRevision);
		const nextWindow = app.waitForEvent('window');
		await call('test', 'frost');
		const layer = await nextWindow;
		await layer.locator('.b-frost__ice[data-count="1"]').waitFor();
		assert.ok(await hidden());
		assert.ok(await layer.evaluate(() => window.dudosEffect.passive));
		const bounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('overlay/index.html')).getContentBounds());
		// Test the same handoff that calls showInactive in production, but keep it hidden.
		const pixels = expected => app.evaluate(async ({ BrowserWindow }, count) => {
			const window = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('overlay/index.html'));
			const until = Date.now() + 3500;
			while (Date.now() < until) {
				if (window.isVisible() || window.isFocused()) throw Error('visible test window');
				if (window.testPaints >= count) {
					const image = await window.webContents.capturePage();
					const bitmap = image.toBitmap();
					let alpha = 0;
					for (let i = 3; i < bitmap.length; i += 64) if (bitmap[i] > 5) alpha++;
					if (alpha > 200) return alpha;
				}
				await new Promise(resolve => setTimeout(resolve, 50));
			}
			return 0;
		}, expected);
		const full = await bounds();
		assert.deepEqual(full, await app.evaluate(({ screen }) => screen.getPrimaryDisplay().bounds));
		assert.ok(await pixels(1), 'First frost did not reach presentation');
		await call('stop');
		await layer.locator('.b-frost__ice').waitFor({ state: 'detached' });
		await panel.waitForTimeout(2400);
		assert.equal(await panel.evaluate(() => pollRevision), polls);
		await call('test', 'invert_mouse');
		await layer.locator('.b-input-effect').waitFor({ timeout: 14000 });
		const box = await bounds();
		assert.ok(box.width * box.height < full.width * full.height / 8);
		assert.ok(await pixels(2), 'Inversion banner is blank');
		const banner = await layer.locator('.b-input-effect').boundingBox();
		assert.ok(banner.x >= 0 && banner.y >= 30 && banner.x + banner.width <= box.width && banner.y + banner.height <= box.height);
		await call('test', 'frost');
		await layer.locator('.b-frost__ice[data-count="1"]').waitFor();
		assert.deepEqual(await bounds(), full);
		assert.equal(await layer.locator('.b-input-effect').count(), 1);
		assert.ok(await pixels(3), 'Combined frame is blank');
		await call('stop');
		await layer.waitForFunction(() => !document.querySelector('.b-input-effect, canvas'));
		const timings = [];
		for (const n of [1, 2, 3, 4]) {
			const begin = Date.now();
			await call('test', 'frost');
			await layer.waitForFunction(expected => Number(document.querySelector('canvas')?.dataset.count) === expected, n === 4 ? 1 : n, { polling: 5 });
			timings.push(Date.now() - begin);
		}
		assert.equal(await layer.locator('canvas.is-frozen').count(), 1);
		assert.ok(await pixels(4), 'Full freeze is blank');
		await call('stop');
		await layer.locator('canvas').waitFor({ state: 'detached' });
		assert.ok(await hidden());
		assert.equal(app.windows().length, 2);
		assert.equal(await panel.evaluate(() => pollRevision), polls);
		console.log({ full, box, timings, trayPolls: await panel.evaluate(() => pollRevision) - polls });
		await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('ui/index.html')).webContents.send('desk:panel', true));
		await panel.waitForFunction(() => awake && state.history.some(row => row.code === 'stopped'));
	} finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
