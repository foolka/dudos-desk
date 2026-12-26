const assert = require('node:assert/strict');

// Decode the panel and its seasonal trim in the desktop view, preview iframe and OBS.
async function checkPanel(panel, preview = false) {
	const state = await panel.evaluate(async element => {
		const base = getComputedStyle(element);
		const rail = getComputedStyle(element, '::before');
		const meter = getComputedStyle(element, '::after');
		const trim = getComputedStyle(element.querySelector('.captcha__title, .b-input-effect__title'), '::after');
		const files = new Set();
		for (const style of [base, rail, meter, trim]) {
			for (const [, src] of style.backgroundImage.matchAll(/url\("([^"]+)"\)/g)) {
				const image = new Image();
				image.src = src;
				await image.decode();
				files.add(new URL(src).pathname.split('/').pop());
			}
		}
		const bounds = element.getBoundingClientRect();
		return {
			files: [...files].sort(),
			clear: parseFloat(rail.width) < parseFloat(base.paddingLeft) &&
				trim.pointerEvents === 'none' && parseFloat(trim.height) + parseFloat(trim.top) <= parseFloat(base.paddingTop) &&
				rail.pointerEvents === 'none' && meter.pointerEvents === 'none',
			proportional: Math.abs(bounds.width / element.offsetWidth - bounds.height / element.offsetHeight) < 0.01,
			fits: [...element.children].every(child => child.scrollWidth <= child.clientWidth),
			remaining: parseFloat(base.getPropertyValue('--remaining')),
			seconds: parseInt(element.querySelector('.countdown, .b-input-effect__time').textContent, 10)
		};
	});
	assert.deepEqual(state.files, ['clay.webp', 'ink.webp', 'meter.webp', 'ornament.webp', 'seal.webp', 'snow.webp']);
	assert.ok(state.clear && state.proportional && state.fits, JSON.stringify(state));
	assert.ok(state.remaining >= 0 && state.remaining <= 1 && Number.isFinite(state.seconds));
	if (preview) assert.equal(state.remaining, 1);
	return state;
}

module.exports = { checkPanel };
