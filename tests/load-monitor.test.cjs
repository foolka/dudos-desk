const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { LoadMonitor, pressure, delta } = require('../core/load-monitor.cjs');
const { layerBounds } = require('../core/passive-layer.cjs');

test('compact bounds keep the inversion centered on negative coordinates', () => {
	const bounds = { x: -2560, y: -320, width: 2560, height: 1440 };
	const box = layerBounds(bounds, true);
	assert.equal(box.width, 854);
	assert.equal(box.height, 307);
	assert.equal(box.x + box.width / 2, -1280);
	assert.equal(box.y, -320);
	assert.deepEqual(layerBounds(bounds, false), bounds);
});

test('OBS counter resets and missing stats do not count as overload', () => {
	assert.equal(delta({ n: 2 }, { n: 1040 }, 'n'), 0);
	assert.equal(delta(null, { n: 1040 }, 'n'), null);
	assert.equal(pressure({ freeMB: 4096, cpu: 98 }), 'lite');
	assert.equal(pressure({ freeMB: 4096, cpu: 20, renderSkipped: 60 }), 'critical');
	assert.equal(pressure({ freeMB: 4096, cpu: 20 }), 'normal');
});

test('only repeated overload blocks work and logs exclude private activity', async t => {
	t.mock.timers.enable({ apis: ['Date','setInterval'], now: 1700000000000 });
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dudos-load-'));
	const monitor = new LoadMonitor(root, () => null);
	monitor.start();
	monitor.track({ active: { id: 'text_captcha', eventId: 'event', user: 'private', code: 'private' }, frost: [] });
	monitor.previousObs = { renderSkippedFrames: 100 };
	monitor.obs = { renderSkippedFrames: 150 };
	t.mock.timers.tick(2000);
	assert.equal(monitor.level(), 'lite');
	monitor.obs = { renderSkippedFrames: 200 };
	t.mock.timers.tick(2000);
	assert.equal(monitor.level(), 'critical');
	monitor.track({ active: null, frost: [] });
	t.mock.timers.tick(2000);
	assert.notEqual(monitor.level(), 'critical');
	await monitor.close();
	const log = fs.readFileSync(monitor.file, 'utf8');
	assert.ok(!log.includes('private'));
	assert.deepEqual(log.trim().split('\n').map(line => JSON.parse(line).phase), ['before','during','during','end','after']);
});
