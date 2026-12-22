const { test } = require('node:test');
const assert = require('node:assert/strict');
const { circles } = require('../overlay/frost.js');

test('frost slots stay within the display, separated, stable and at most one fifth each', () => {
  for (const [w, h] of [[1920,1080],[2560,1440],[3440,1440],[1080,1920],[640,480],[500,500]]) {
    for (let seed = 0; seed < 65536; seed += 37) {
      const slots = circles(w, h, seed);
      assert.deepEqual(slots, circles(w, h, seed));
      for (const [index, a] of slots.entries()) {
        const area = Math.PI * a.radius ** 2 / (w * h);
        assert.ok(area <= .20001 && area > .14);
        assert.ok(a.radius < Math.min(a.x, a.y, w - a.x, h - a.y));
        for (const b of slots.slice(index + 1)) {
          assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > a.radius + b.radius);
        }
      }
    }
  }
});
