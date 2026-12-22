(() => {
  const images = new Map();
  let timer, revision = 0, signature = '', canvas;
  // Pre-plan three non-touching circles: new orders never move the earlier ones.
  function circles(width, height, seed) {
    const long = Math.max(width, height), short = Math.min(width, height);
    const gap = short * .009;
    const edge = short * .004;
    const jitter = short * .018;
    let diameter = Math.min(short - 2 * (edge + jitter), Math.sqrt(width * height * .8 / Math.PI));
    let step;
    for (let pass = 0; pass < 128; pass++) {
      const dy = short - diameter - 2 * (edge + jitter);
      step = Math.max((diameter + gap) / 2, Math.sqrt(Math.max(0, (diameter + gap) ** 2 - dy ** 2)));
      if (diameter + 2 * (edge + step) <= long) break;
      diameter *= .993;
    }
    const radius = diameter / 2;
    const room = (long - diameter - 2 * (edge + step)) / 3;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const flip = random() < .5;
    return [0, 1, 2].map(index => {
      const x = radius + edge + index * (step + room) + random() * room;
      const y = radius + edge + random() * jitter;
      const across = (index === 1) === flip ? short - y : y;
      return { x: width >= height ? x : across, y: width >= height ? across : x, radius };
    });
  }

  if (typeof module !== 'undefined') {
    module.exports = { circles };
    return;
  }
  const root = document.querySelector('.js-frost');

  // Decode each bitmap once while the effect is active.
  function image(name) {
    if (!images.has(name)) {
      const img = new Image();
      img.src = name;
      images.set(name, img.decode().then(() => img, error => {
        images.delete(name);
        throw error;
      }));
    }
    return images.get(name);
  }

  // Decode sequentially between tasks, not on the critical path of a redemption.
  window.warmFrost = async () => {
    for (const name of ['frost-cluster.webp', 'frost-frond.webp', 'frost.webp', 'snow.webp', 'ornament.webp', 'snowflake.webp']) {
      await new Promise(resolve => setTimeout(resolve, 250));
      try { await image(name); } catch { /* A later redemption can retry. */ }
    }
  };

  // Compose once on a software canvas. Never allocate a surface per reward.
  function paint(ctx, layer, cluster, frond, frost) {
    const w = innerWidth, h = innerHeight;
    ctx.save();
    if (layer.full) {
      const size = Math.max(w / 2, h);
      ctx.drawImage(frost, w / 2 - size, (h - size) / 2, size, size);
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(frost, w / 2 - size, (h - size) / 2, size, size);
      ctx.drawImage(cluster, -h * .1, 0, h, h);
      ctx.drawImage(frond, w - h * .85, h * .05, h, h);
    } else {
      const { x, y, radius } = circles(w, h, layer.layout)[layer.slot];
      ctx.translate(x, y);
      ctx.rotate(layer.layout + layer.slot * 2.4);
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, 2 * Math.PI);
      ctx.clip();
      ctx.drawImage(cluster, -radius, -radius, 2 * radius, 2 * radius);
      ctx.rotate(Math.PI);
      ctx.drawImage(frond, -radius, -radius, 2 * radius, 2 * radius);
    }
    ctx.restore();
  }

  // Identical OBS polls cost no drawing. Expire on time even when the app disconnects.
  async function render(layers = []) {
    const live = layers.filter(layer => layer.endsAt > Date.now());
    const key = live.map(layer => layer.eventId).join(',');
    if (key === signature) return;
    signature = key;
    const current = ++revision;
    clearTimeout(timer);
    if (!live.length) {
      root.replaceChildren();
      canvas = null;
      return;
    }
    timer = setTimeout(() => render(live), Math.max(1, Math.min(...live.map(l => l.endsAt)) - Date.now()));
    const full = live.some(layer => layer.full);
    try {
      const assets = await Promise.all([image('frost-cluster.webp'), image('frost-frond.webp'),
        full ? image('frost.webp') : null]);
      if (revision !== current) return;
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.className = 'b-frost__ice';
        root.append(canvas);
      }
      const lite = live.some(layer => layer.lite);
      const width = Math.min(lite ? 1280 : 1920, Math.ceil(innerWidth * devicePixelRatio));
      const height = Math.min(lite ? 720 : 1080, Math.ceil(innerHeight * devicePixelRatio));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.setTransform(canvas.width / innerWidth, 0, 0, canvas.height / innerHeight, 0, 0);
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (const layer of live) paint(ctx, layer, ...assets);
      canvas.classList.toggle('is-frozen', full);
      canvas.dataset.count = live.length;
      canvas.dataset.revision = current;
    } catch {
      if (revision !== current) return;
      root.replaceChildren();
      images.clear();
      canvas = null;
      signature = '';
    }
  }

  // Reproject the same slots when the OBS source changes aspect ratio.
  let currentLayers = [];
  window.renderFrost = layers => render(currentLayers = layers || []);
  window.addEventListener('resize', () => {
    if (!currentLayers.length) return;
    signature = '';
    window.renderFrost(currentLayers);
  });
  window.frostDesktop?.subscribe(window.renderFrost);
})();
