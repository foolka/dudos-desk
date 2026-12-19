(() => {
  const root = document.querySelector('.js-frost');
  const visible = new Map();

  // Anchors in the 1920 x 1080 design space: centre, size, angle. Negative sizes mirror the spray.
  const groups = [
    [[248, 452, 918, 15], [332, 951, -770, -33], [196, 122, 642, 12], [480, 290, 750, 20]],
    [[836, 820, -830, 54], [1104, 207, -756, -18], [785, 355, 784, -8], [1145, 879, 516, 24]],
    [[1665, 509, -908, -8], [1610, 968, 800, -3], [1590, 88, -791, 15], [1416, 574, -736, -23]]
  ];

  // Use the same angles and positions for both displays and after reconnecting.
  function place(node, layout, index) {
    const parts = groups[index];
    for (const [i, [x, y, size, angle]] of parts.entries()) {
      const part = document.createElement('img');
      const seed = Math.imul(layout + index * 31 + i, 2654435761) >>> 0;
      const turn = angle + ((seed >> 8 & 255) - 128) / 6;
      const width = Math.abs(size);
      part.className = 'b-frost__spray';
      part.alt = '';
      part.src = i < 2 ? 'frost-cluster.webp' : 'frost-frond.webp';
      part.style.left = (x + (seed & 63) - 32 - width / 2) / 19.2 + '%';
      part.style.top = (y + (seed >> 16 & 63) - 32 - width / 2) / 10.8 + '%';
      part.style.width = width / 19.2 + '%';
      part.style.height = width / 10.8 + '%';
      part.style.transform = 'rotate(' + turn + 'deg) scaleX(' + Math.sign(size) + ')';
      node.append(part);
    }
  }

  // Preserve existing layers across polls; local deadlines also work when OBS disconnects.
  function render(layers = []) {
    const now = Date.now();
    const live = layers.filter(layer => layer.endsAt > now);
    for (const [id, entry] of visible) {
      if (live.some(layer => layer.eventId === id)) continue;
      clearTimeout(entry.timer);
      entry.node.remove();
      visible.delete(id);
    }
    for (const layer of live) {
      if (visible.has(layer.eventId)) continue;
      const node = document.createElement('div');
      node.className = 'b-frost__ice';
      if (layer.full) {
        node.classList.add('is-frozen');
        for (let i = 0; i < groups.length; i++) place(node, layer.layout, i);
      } else place(node, layer.layout, layer.slot);
      node.style.transform = 'scale(' + (layer.layout & 1 ? -1 : 1) + ',' + (layer.layout & 2 ? -1 : 1) + ')';
      if (now - layer.startedAt < 700 && !layer.full) node.classList.add('is-forming');
      root.append(node);
      const timer = setTimeout(() => {
        node.remove();
        visible.delete(layer.eventId);
      }, Math.max(0, layer.endsAt - Date.now()));
      visible.set(layer.eventId, { node, timer });
    }
  }

  window.renderFrost = render;
  window.frostDesktop?.subscribe(render);
})();
