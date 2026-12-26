(() => {
  const VERSION = '0.8.1';
  const stage = document.getElementById('stage');
  const desktop = !!window.dudosEffect;
  const preview = new URLSearchParams(location.search).has('preview');
  if (preview) document.documentElement.classList.add('is-preview');
  const key = location.hash.slice(1);
  let compact = false;
  const inputCopy = {
    ru: { invert_wasd: 'Управление наоборот', invert_mouse: 'Мышь наоборот', keyboard: 'W ↔ S     A ↔ D', mouse: '← →     ↑ ↓' },
    uk: { invert_wasd: 'Керування навпаки', invert_mouse: 'Миша навпаки', keyboard: 'W ↔ S     A ↔ D', mouse: '← →     ↑ ↓' },
    en: { invert_wasd: 'Reversed controls', invert_mouse: 'Inverted mouse', keyboard: 'W ↔ S     A ↔ D', mouse: '← →     ↑ ↓' }
  };
  const copy = {
    ru: ['На вашем стриме возникла проблема. Ему нужно немножко пострадать.', 'Собираем немного хаоса. Скоро отпустим игру.', 'Проверка на стримера', 'Введите код и нажмите Enter', 'Клавиатура подозревается', 'Нажмите стрелки в указанном порядке', 'Не тот код', 'Игровой процесс временно не найден. Попробуйте пережить это.'],
    uk: ['На вашому стрімі виникла проблема. Йому потрібно трішки постраждати.', 'Збираємо трохи хаосу. Скоро відпустимо гру.', 'Перевірка на стримера', 'Введіть код і натисніть Enter', 'Клавіатура під підозрою', 'Натисніть стрілки у вказаному порядку', 'Неправильний код', 'Ігровий процес тимчасово не знайдено. Спробуйте це пережити.'],
    en: ['Your stream ran into a problem. It needs a little dramatic moment.', 'Collecting a little chaos. Your game will be released shortly.', 'Streamer verification', 'Enter the code and press Enter', 'Suspicious keyboard', 'Press the arrows in this order', 'Incorrect code', 'Game process temporarily not found. Please try to survive this.']
  };
  let current = null, timers = [], audio = null, audioUrl = null, audioContext = null, lastSuccess = Date.now(), progress = 0, generation = 0;
  let fullscreen = null;

  // Fill the display for fullscreen effects, but keep the two small panels proportional.
  function resize() {
    stage.style.width = compact ? '640px' : '';
    const x = Math.max(1, innerWidth) / (compact ? 640 : 1920);
    const y = compact ? x : Math.max(1, innerHeight) / 1080;
    const fit = Math.min(x, y);
    stage.style.transform = `scale(${x}, ${y})`;
    stage.style.setProperty('--panel-x', fit / x);
    stage.style.setProperty('--panel-y', fit / y);
  }
  addEventListener('resize', resize); resize();
  function node(tag, className, text) {
    const el = document.createElement(tag); el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function clear() {
    fullscreen?.stop(); fullscreen = null;
    generation++;
    timers.forEach(clearTimeout); timers = [];
    if (audio) { audio.pause(); audio.src = ''; audio = null; }
    if (audioUrl) { URL.revokeObjectURL(audioUrl); audioUrl = null; }
    if (audioContext) { void audioContext.close().catch(() => {}); audioContext = null; }
    stage.replaceChildren(); current = null; progress = 0;
  }
  async function sound(active) {
    if (preview || !active.volume || active.audioTarget === 'off' || (desktop && active.audioTarget === 'obs') || (!desktop && active.audioTarget === 'local')) return;
    const version = generation;
    if (active.sound) {
      try {
        let bytes;
        if (desktop) bytes = await window.dudosEffect.sound(active.eventId);
        else {
          const response = await fetch('/api/sound?event=' + encodeURIComponent(active.eventId), { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(2500) });
          if (!response.ok) return;
          bytes = await response.arrayBuffer();
        }
        if (version !== generation || !bytes) return;
        audioUrl = URL.createObjectURL(new Blob([bytes]));
        audio = new Audio(audioUrl); audio.volume = active.volume / 100;
        await audio.play();
      } catch {}
      return;
    }
    try {
      audioContext = new AudioContext(); await audioContext.resume();
      if (version !== generation || !audioContext) return;
      const ctx = audioContext;
      [440, 330, 220].forEach((frequency, i) => {
        const oscillator = ctx.createOscillator(), gain = ctx.createGain();
        oscillator.frequency.value = frequency;
        const at = ctx.currentTime + i * .1;
        gain.gain.setValueAtTime(active.volume / 100 * .16, at);
        gain.gain.exponentialRampToValueAtTime(.001, at + .1);
        oscillator.connect(gain).connect(ctx.destination); oscillator.start(at); oscillator.stop(at + .11);
      });
    } catch {}
  }
  // Preview has no deadline. Both live views use one tick for the label and meter.
  function countdown(panel, timer, active, unit) {
    const duration = active.duration * 1000;
    // Align updates to the event deadline, including after a reconnect.
    function tick() {
      const left = preview ? duration : Math.max(0, active.endsAt - Date.now());
      const value = Math.ceil(left / 1000) + unit;
      if (timer.textContent !== value) timer.textContent = value;
      panel.style.setProperty('--remaining', preview ? 1 : Math.min(1, left / duration));
      if (!preview && left > 0 && current?.eventId === active.eventId) timers.push(setTimeout(tick, (left % 1000 || 1000) + 1));
    }
    tick();
  }
  function render(active) {
    if (!active) { if (current) clear(); return; }
    stage.classList.toggle('is-lite', !!active.lite);
    if (active.eventId === current?.eventId) {
      if (fullscreen) { current = active; fullscreen.update(active); return; }
      if (!desktop) { current = active; paintCaptcha(); }
      return;
    }
    clear(); current = active;
    current.captcha = active.captcha || { text: '', progress: 0, error: false, solved: false };
    progress = current.captcha.progress;
    const t = copy[active.language] || copy.en;
    document.documentElement.lang = active.language || 'en';
    if (active.kind === 'fullscreen') {
      fullscreen = DudosFullscreen.mount(document.body, active, { desktop, preview,
        ready: value => window.dudosEffect.mediaReady(value), failed: id => { if (desktop) void window.dudosEffect.mediaFailed(id); } });
      return;
    }
    void sound(active);
    if (active.id === 'bsod') {
      const el = node('div', 'bsod');
      el.append(node('div', 'bsod__face', ':('), node('div', 'bsod__title', t[0]), node('div', 'bsod__detail', t[1]), node('div', 'bsod__detail', 'Stop code: DUDOS_DESK_INTERRUPTED'));
      stage.append(el);
    } else if (active.id === 'vignette') {
      const el = node('div', 'vignette');
      el.style.background = `radial-gradient(circle at ${active.x}% ${active.y}%, transparent 8%, #0006 12%, #000e 19%, #000f 28%)`;
      stage.append(el);
    } else if (active.id === 'error_flood') {
      let seed = active.seed || 1;
      const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
      const elapsed = preview ? 0 : Math.max(0, Date.now() - active.startedAt);
      const batches = new Map();
      for (let i = 0; i < active.errorCount; i++) {
        const left = Math.round(random() * 1280), top = Math.round(random() * 840);
        const at = Math.min(95, active.duration * 800 / active.errorCount) * i;
        const draw = () => {
          if (current?.eventId !== active.eventId) return;
          const el = node('div', 'error'); el.style.left = left + 'px'; el.style.top = top + 'px';
          const body = node('div', 'error__body'); body.append(node('div', 'error__icon', '!'), node('div', '', t[7]));
          el.append(node('div', 'error__bar', 'Dudos Desk'), body, node('div', 'error__ok', 'OK'));
          stage.append(el);
        };
        const deadline = active.lite ? Math.floor(at / 67) * 67 : at;
        if (deadline <= elapsed) draw();
        else {
          if (!batches.has(deadline)) batches.set(deadline, []);
          batches.get(deadline).push(draw);
        }
      }
      for (const [deadline, draws] of batches) timers.push(setTimeout(() => {
        for (const draw of draws) draw();
      }, deadline - elapsed));
    } else if (['invert_wasd', 'invert_mouse'].includes(active.id)) {
      const labels = inputCopy[active.language] || inputCopy.en;
      const banner = node('div', 'b-input-effect' + (active.id === 'invert_mouse' ? ' b-input-effect_mouse' : ''));
      if (desktop || preview) banner.classList.add('b-input-effect_compact');
      const timer = node('div', 'b-input-effect__time');
      banner.append(node('div', 'b-input-effect__title', labels[active.id]), node('div', 'b-input-effect__keys', labels[active.id === 'invert_wasd' ? 'keyboard' : 'mouse']), timer);
      countdown(banner, timer, active, active.language === 'en' ? ' s' : ' с');
      stage.append(banner);
    } else if (['text_captcha', 'arrow_captcha'].includes(active.id)) {
      const arrows = active.id === 'arrow_captcha';
      const card = node('div', 'captcha');
      const scale = Number.isFinite(active.captchaScale) ? Math.min(200, Math.max(50, active.captchaScale)) : 100;
      card.style.setProperty('--captcha-scale', scale / 100);
      card.append(node('div', 'captcha__title', t[arrows ? 4 : 2]), node('div', 'captcha__hint', t[arrows ? 5 : 3]));
      if (arrows) {
        const row = node('div', 'arrows');
        const symbols = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
        active.arrows.forEach(key => row.append(node('div', 'arrow', symbols[key]))); card.append(row);
      } else {
        card.append(node('div', 'captcha__code', active.code));
        const input = node('input', 'captcha__input'); input.maxLength = 6; input.autocomplete = 'off'; input.spellcheck = false; input.setAttribute('aria-label', t[2]);
        input.readOnly = !desktop;
        input.addEventListener('input', () => {
          if (!desktop || current?.eventId !== active.eventId || current.captcha.solved) return;
          current.captcha.text = input.value; current.captcha.error = false;
          paintCaptcha(); void publishCaptcha();
        });
        input.addEventListener('keydown', event => {
          if (!desktop || current?.eventId !== active.eventId || current.captcha.solved || event.key !== 'Enter') return;
          if (input.value.trim().toUpperCase() === active.code) finishCaptcha();
          else {
            current.captcha.text = ''; current.captcha.error = true;
            paintCaptcha(); void publishCaptcha();
          }
        });
        card.append(input, node('div', 'captcha__error', ''));
      }
      const footer = node('div', 'captcha__footer');
      const timer = node('div', 'countdown');
      const stopLabel = { ru: 'Стоп', uk: 'Стоп', en: 'Stop' };
      footer.append(node('span', 'captcha__stop', stopLabel[active.language] || stopLabel.en),
        node('kbd', 'captcha__keys', 'Ctrl + Shift + F12'), timer);
      countdown(card, timer, active, ' s');
      card.append(footer);
      stage.append(card);
      paintCaptcha();
      if (desktop) {
        card.tabIndex = -1;
        focusCaptcha();
        void window.dudosEffect.ready?.(active.eventId);
      }
    }
    if (!preview) timers.push(setTimeout(() => { if (current?.eventId === active.eventId) clear(); }, Math.max(0, active.endsAt - Date.now()) + 150));
  }
  // Update only input feedback, keeping focus, countdown and sound intact.
  function paintCaptcha() {
    const state = current?.captcha;
    if (!state) return;
    stage.querySelectorAll('.arrow').forEach((tile, index) => tile.classList.toggle('arrow--done', index < state.progress));
    const input = stage.querySelector('.captcha input');
    if (input) {
      if (input.value !== state.text) input.value = state.text;
      input.readOnly = !desktop || state.solved;
    }
    const error = stage.querySelector('.captcha__error');
    if (error) error.textContent = state.error ? (copy[current.language] || copy.en)[6] : '';
  }
  // The OBS page has no write endpoint; only the isolated desktop preload can send input.
  async function publishCaptcha() {
    if (!desktop || !current) return false;
    try {
      return await window.dudosEffect.progress({ eventId: current.eventId, text: current.captcha.text, progress, error: current.captcha.error });
    } catch { return false; }
  }
  function finishCaptcha() {
    const id = current.eventId;
    current.captcha.solved = true;
    paintCaptcha();
    void publishCaptcha().then(ok => { if (ok) return window.dudosEffect.complete(id); }).catch(() => {});
  }
  addEventListener('keydown', event => {
    if (!desktop || !current) return;
    if (event.key === 'F12' && event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      if (!event.repeat) void window.dudosEffect.stop();
      return;
    }
    if (current.id !== 'arrow_captcha' || current.captcha.solved || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === current.arrows[progress]) progress++;
    else progress = 0;
    current.captcha.progress = progress;
    paintCaptcha();
    if (progress === current.arrows.length) finishCaptcha();
    else void publishCaptcha();
  });
  // Restore the field within the window only, never take focus back from another app.
  function focusCaptcha() {
    if (!current?.captcha || current.captcha.solved) return;
    (stage.querySelector('.captcha__input') || stage.querySelector('.captcha'))?.focus({ preventScroll: true });
  }
  if (desktop) {
    window.dudosEffect.onFocus?.(focusCaptcha);
    window.addEventListener('focus', focusCaptcha);
    window.addEventListener('pointerdown', event => {
      if (!stage.querySelector('.captcha') || event.target.closest('.captcha__input')) return;
      event.preventDefault();
      focusCaptcha();
    });
    window.addEventListener('keydown', event => {
      if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && stage.querySelector('.captcha')) {
        event.preventDefault();
        focusCaptcha();
      }
    });
    if (window.dudosEffect.passive) {
      window.dudosEffect.onScene(async scene => {
        if (compact !== scene.compact) { compact = scene.compact; resize(); }
        render(scene.active);
        await window.renderFrost(scene.layers);
      });
      window.warmFrost();
    } else {
      window.dudosEffect.onState(render); void window.dudosEffect.state().then(render);
    }
  }
  else if (preview) {
    addEventListener('message', event => {
      if (event.source !== parent || event.data?.type !== 'preview') return;
      render(event.data.active);
    });
    parent.postMessage({ type: 'previewReady' }, '*');
  } else {
    // Polling reconnects after app or network restarts, without reloading OBS by hand.
    window.warmFrost();
    let since = '';
    const tick = async () => {
      let delay = 350;
      try {
        const response = await fetch('/api/state?version=' + VERSION + since, { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(2800) });
        if (response.status === 409) { clear(); location.reload(); return; }
        if (!response.ok) throw Error('offline');
        const data = await response.json(); lastSuccess = Date.now();
        window.renderFrost(data.frost);
        render(data.active);
        since = '&since=' + data.revision;
        delay = 40;
      } catch {
        since = '';
        if (Date.now() - lastSuccess > 3000) { clear(); window.renderFrost(); }
      }
      setTimeout(tick, delay);
    };
    void tick();
  }
})();
