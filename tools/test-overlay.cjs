const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Store } = require('../core/store.cjs');
const { Engine } = require('../core/engine.cjs');
const { payload } = require('../core/model.cjs');
const { createServer } = require('../core/server.cjs');
const root = path.resolve(__dirname, '..');

// Read screenshot alpha with the browser's PNG decoder, not DOM visibility alone.
async function pixels(page, png) {
  return page.evaluate(async data => {
    const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
    const rgba = ctx.getImageData(0, 0, image.width, image.height).data;
    let visible = 0, density = 0;
    for (let i = 3; i < rgba.length; i += 4) {
      if (rgba[i] > 0) visible++;
      density += rgba[i];
    }
    return { visible, density, total: image.width * image.height };
  }, png.toString('base64'));
}
(async () => {
  const profile = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dudos-overlay-')));
  const store = new Store(profile); store.saveSettings({ acknowledged: true, audioTarget: 'off' });
  const engine = new Engine(store);
  let server = createServer({ store, engine, root, port: 0 });
  const port = await server.listen();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${port}/overlay#${store.meta('overlayKey')}`);
    await page.waitForTimeout(500);
    assert.equal((await pixels(page, await page.screenshot({ omitBackground: true }))).visible, 0);
    const selectors = { bsod: '.bsod', error_flood: '.error', vignette: '.vignette', text_captcha: '.captcha input', arrow_captcha: '.arrow', invert_wasd: '.b-input-effect', invert_mouse: '.b-input-effect' };
    for (const effect of store.effects()) {
      const active = payload({ ...effect, duration: 10 }, 'TEST', store.settings());
      engine.enqueue(active);
      await page.locator(selectors[effect.id]).first().waitFor();
      const alpha = await pixels(page, await page.screenshot({ omitBackground: true }));
      assert.ok(alpha.visible > 10000, effect.id + ' is blank');
      if (effect.id.endsWith('captcha')) assert.ok(alpha.visible < alpha.total / 2, effect.id + ' background is opaque');
      if (effect.id === 'text_captcha') assert.equal(await page.locator('input').getAttribute('readonly'), '');
      if (effect.id.startsWith('invert_')) {
        assert.ok(alpha.visible < alpha.total / 4);
        assert.equal(await page.locator('.captcha').count(), 0);
        const first = parseInt(await page.locator('.b-input-effect__time').textContent(), 10);
        await page.evaluate(() => { window.originalBanner = document.querySelector('.b-input-effect'); });
        await page.waitForTimeout(1100);
        assert.ok(parseInt(await page.locator('.b-input-effect__time').textContent(), 10) < first);
        assert.equal(await page.evaluate(() => window.originalBanner === document.querySelector('.b-input-effect')), true);
        if (process.env.DUDOS_OVERLAY_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.DUDOS_OVERLAY_SCREENSHOTS, effect.id + '-obs.png'), omitBackground: true });
      }
      engine.stop(); await page.waitForFunction(() => document.querySelector('#stage').children.length === 0);
    }
    // A previously opened source reloads before seeing work on a version mismatch.
    engine.enqueue(payload({ ...store.effects()[0], duration: 30 }, 'UPGRADE', store.settings()));
    engine.enqueue(payload({ ...store.effects()[1], duration: 30 }, 'QUEUED', store.settings()));
    const activeId = engine.active.eventId, queuedId = engine.queue[0].eventId;
    await page.route('**/api/state?*', route => route.fulfill({ status: 409, contentType: 'application/json', body: '{"error":"reload"}' }), { times: 1 });
    await page.waitForEvent('load');
    await page.locator('.bsod').waitFor();
    assert.equal(engine.active.eventId, activeId);
    assert.equal(engine.queue[0].eventId, queuedId);
    engine.stop();
    // A pair of undistorted raster strands must fit above both captcha titles.
    for (const viewport of [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }, { width: 1680, height: 720 }, { width: 960, height: 720 }]) {
      await page.setViewportSize(viewport);
      for (const id of ['text_captcha', 'arrow_captcha']) {
        let baseHeight;
        for (const scale of [100, 50, 200]) {
          const active = payload({ ...store.effects().find(e => e.id === id), captchaScale: scale }, 'SIZE', store.settings());
          engine.enqueue(active);
          await page.locator('.captcha').waitFor();
          const r = await page.locator('.captcha').boundingBox();
          if (scale === 100) baseHeight = r.height;
          assert.ok(Math.abs(r.width - 820 * scale / 100 * Math.min(viewport.width / 1920, viewport.height / 1080)) < 1);
          const intact = await page.locator('.captcha').evaluate(async card => {
            const strand = getComputedStyle(card, '::before');
            const img = new Image();
            img.src = strand.backgroundImage.split('"')[1];
            await img.decode();
            const height = parseFloat(strand.height);
            const width = parseFloat(strand.width) * parseFloat(strand.backgroundSize) / 100;
            const bounds = card.getBoundingClientRect();
            const fit = bounds.width / card.offsetWidth;
            return /^50%( auto)?$/.test(strand.backgroundSize) && strand.backgroundRepeat === 'repeat-x' &&
              Math.abs(width / height - img.naturalWidth / img.naturalHeight) < .01 &&
              Math.abs(fit - bounds.height / card.offsetHeight) < .01 &&
              height + parseFloat(strand.top) < parseFloat(getComputedStyle(card).paddingTop);
          });
          assert.ok(intact, 'Garland aspect ratio or panel scale is incorrect');
          assert.ok(Math.abs(r.height - baseHeight * scale / 100) < 1);
          assert.ok(Math.abs(r.x + r.width / 2 - viewport.width / 2) < 1);
          assert.ok(Math.abs(r.y + r.height / 2 - viewport.height * .48) < 1);
          assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= viewport.width && r.y + r.height <= viewport.height);
          const alpha = await pixels(page, await page.screenshot({ omitBackground: true }));
          assert.ok(alpha.visible > 1000 && alpha.visible < alpha.total);
          engine.stop(); await page.waitForFunction(() => document.querySelector('#stage').children.length === 0);
        }
      }
    }
    await page.setViewportSize({ width: 1920, height: 1080 });
    await new Promise(resolve => { server.server.once('close', resolve); server.close(); });
    await page.waitForTimeout(1000);
    server = createServer({ store, engine, root, port }); await server.listen();
    engine.enqueue(payload({ ...store.effects()[0], duration: 10 }, 'RECONNECT', store.settings()));
    await page.locator('.bsod').waitFor();
    engine.stop();
    // The desktop bridge is mocked: no real overlay or keyboard capture is created.
    for (const id of ['text_captcha', 'arrow_captcha']) {
      const active = payload({ ...store.effects().find(e => e.id === id), captchaScale: id === 'text_captcha' ? 75 : 150 }, 'TEST', store.settings());
      engine.enqueue(active);
      const desktop = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
      desktop.on('pageerror', error => errors.push(error.message));
      await desktop.exposeFunction('sendProgress', value => engine.updateCaptcha(value));
      await desktop.exposeFunction('sendComplete', value => engine.solveCaptcha(value));
      await desktop.addInitScript(value => {
        window.completed = null; window.stopped = false; window.readyId = null;
        window.dudosEffect = { state: async () => value, onState: () => {}, sound: async () => null,
          ready: async id => { window.readyId = id; }, onFocus: handler => { window.refocus = handler; },
          progress: value => window.sendProgress(value),
          complete: async id => { const solved = await window.sendComplete(id); if (solved) window.completed = id; return solved; },
          stop: async () => { window.stopped = true; } };
      }, engine.active);
      await desktop.goto(`http://127.0.0.1:${port}/overlay`);
      await desktop.waitForFunction(id => window.readyId === id, active.eventId);
      const focusSelector = id === 'text_captcha' ? '.captcha input' : '.captcha';
      assert.equal(await desktop.locator(focusSelector).evaluate(el => el === document.activeElement), true);
      await desktop.evaluate(() => { document.activeElement.blur(); window.refocus(); });
      assert.equal(await desktop.locator(focusSelector).evaluate(el => el === document.activeElement), true);
      await desktop.mouse.click(24, 24);
      await desktop.keyboard.press('Escape');
      assert.equal(await desktop.evaluate(() => window.stopped), false);
      assert.ok(await desktop.locator(focusSelector).evaluate(el => el === document.activeElement));
      assert.equal(await desktop.locator('.captcha__keys').textContent(), 'Ctrl + Shift + F12');
      await desktop.keyboard.press('Control+Shift+F12');
      assert.equal(await desktop.evaluate(() => window.stopped), true);
      await page.locator('.captcha').waitFor();
      assert.deepEqual(await page.locator('.captcha').boundingBox(), await desktop.locator('.captcha').boundingBox());
      await page.evaluate(() => { window.originalCard = document.querySelector('.captcha'); });
      const startedAt = engine.active.startedAt, endsAt = engine.active.endsAt;
      if (id === 'text_captcha') {
        await desktop.locator('input').fill('Ab23');
        await page.waitForFunction(() => document.querySelector('input')?.value === 'Ab23');
        await desktop.locator('input').press('Backspace');
        await page.waitForFunction(() => document.querySelector('input')?.value === 'Ab2');
        assert.equal(await page.locator('input').getAttribute('readonly'), '');
        await page.locator('input').press('Enter');
        assert.equal(engine.active.captcha.solved, false);
        await desktop.locator('input').fill('wrong'); await desktop.locator('input').press('Enter');
        await page.waitForFunction(() => document.querySelector('.captcha__error')?.textContent.length > 0);
        assert.equal(await page.locator('input').inputValue(), '');
        assert.equal(await desktop.evaluate(() => window.completed), null);
        await desktop.locator('input').fill(active.code.slice(0, 4));
        await page.waitForFunction(() => document.querySelector('.captcha__error')?.textContent === '');
        assert.equal(await page.evaluate(() => window.originalCard === document.querySelector('.captcha')), true);
        await page.reload();
        await page.waitForFunction(value => document.querySelector('input')?.value === value, active.code.slice(0, 4));
        if (process.env.DUDOS_OVERLAY_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.DUDOS_OVERLAY_SCREENSHOTS, 'captcha-text-obs.png'), omitBackground: true });
        await desktop.locator('input').fill(active.code);
        await desktop.locator('input').press('Enter');
        await page.waitForFunction(value => document.querySelector('input')?.value === value, active.code);
      } else {
        await desktop.locator('.arrow').first().waitFor();
        await desktop.keyboard.press(active.arrows[0]);
        await page.waitForFunction(() => document.querySelectorAll('.arrow--done').length === 1);
        const wrong = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].find(key => key !== active.arrows[1]);
        await desktop.keyboard.press(wrong);
        await page.waitForFunction(() => document.querySelectorAll('.arrow--done').length === 0);
        await desktop.keyboard.press(active.arrows[0]);
        await desktop.keyboard.press(active.arrows[1]);
        await page.waitForFunction(() => document.querySelectorAll('.arrow--done').length === 2);
        await page.keyboard.press(active.arrows[2]);
        assert.equal(engine.active.captcha.progress, 2);
        assert.equal(await page.evaluate(() => window.originalCard === document.querySelector('.captcha')), true);
        await page.reload();
        await page.waitForFunction(() => document.querySelectorAll('.arrow--done').length === 2);
        if (process.env.DUDOS_OVERLAY_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.DUDOS_OVERLAY_SCREENSHOTS, 'captcha-arrows-obs.png'), omitBackground: true });
        for (const arrow of active.arrows.slice(2)) await desktop.keyboard.press(arrow);
        await page.waitForFunction(() => document.querySelectorAll('.arrow--done').length === 6);
      }
      await desktop.waitForFunction(() => window.completed !== null);
      assert.equal(await desktop.evaluate(() => window.completed), active.eventId);
      assert.equal(engine.active.startedAt, startedAt); assert.equal(engine.active.endsAt, endsAt);
      assert.equal(engine.active.captcha.solved, true);

      await page.waitForFunction(() => document.querySelector('#stage').children.length === 0);
      assert.equal(engine.active, null);
      await desktop.close();
    }
    // Measure the actual transparent raster and check an in-progress refresh.
    const counts = [], density = [];
    for (let n = 1; n <= 4; n++) {
      engine.test('frost');
      await page.waitForFunction(num => Number(document.querySelector('.b-frost__ice')?.dataset.count) === num, n === 4 ? 1 : n);
      if (n === 2) {
        await page.reload();
        await page.waitForFunction(() => document.querySelector('.b-frost__ice')?.dataset.count === '2');
      }
      const ice = page.locator('.b-frost__ice');
      const revision = await ice.getAttribute('data-revision');
      await page.waitForTimeout(780);
      assert.equal(await ice.getAttribute('data-revision'), revision);
      assert.equal(await ice.count(), 1);
      assert.ok(await ice.evaluate(c => c.width <= 1920 && c.height <= 1080 && c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((x,i)=>i%4===3 && x>15)));
      const png = await page.screenshot({ omitBackground: true });
      const alpha = await pixels(page, png);
      counts.push(alpha.visible);
      density.push(alpha.density);
      if (process.env.DUDOS_OVERLAY_SCREENSHOTS) fs.writeFileSync(path.join(process.env.DUDOS_OVERLAY_SCREENSHOTS, 'frost-' + n + '.png'), png);
    }
    console.log('Frost visible pixels', counts);
    assert.ok(counts[3] > 500000);
    assert.ok(density[3] > 1.2 * density[2]);
    for (let i = 0; i < 3; i++) {
      const fraction = (counts[i] - (counts[i - 1] || 0)) / counts[3];
      assert.ok(fraction > .11 && fraction <= .205, 'Circular frost coverage: ' + fraction);
    }
    engine.stop();
    await page.waitForFunction(() => !document.querySelector('.b-frost__ice'));
    assert.equal((await pixels(page, await page.screenshot({ omitBackground: true }))).visible, 0);
    assert.deepEqual(errors, []);
    console.log('Overlay: 7 nonblank effects, input-effect countdowns without hooks, protocol reload preserves active/queued work, captcha scale/centering/bounds, read-only live mirror, transparent backgrounds, reconnect, Esc ignored and Ctrl+Shift+F12 verified without desktop activation.');
  } finally { await browser.close(); server.close(); engine.dispose(); store.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
