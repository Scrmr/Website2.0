(() => {
  'use strict';
  const canvas = document.getElementById('game');
  const loading = document.getElementById('loading');
  const bar = loading.querySelector('progress');
  const full = document.getElementById('full');
  const root = document.documentElement;
  if (document.fullscreenEnabled && root.requestFullscreen) {
    full.hidden = false;
    full.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await root.requestFullscreen();
      } catch { full.hidden = true; }
    });
    document.addEventListener('fullscreenchange', () => {
      const name = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
      full.title = name;
      full.setAttribute('aria-label', name);
      if (loading.hidden) canvas.focus({preventScroll: true});
    });
  }
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', e => e.preventDefault(), {passive: false});
  canvas.addEventListener('pointerdown', () => canvas.focus({preventScroll: true}));

  function unavailable(message) {
    const p = document.createElement('p');
    p.textContent = message;
    const again = document.createElement('a');
    again.href = './';
    again.textContent = 'Try again';
    bar.replaceWith(p, again);
    loading.hidden = false;
  }

  const build = './Build/Vesper';
  const version = '0.8.0';
  const asset = suffix => build + suffix + '?v=' + version;
  const loader = document.createElement('script');
  loader.src = asset('.loader.js');
  loader.onerror = () => unavailable('Vesper couldn’t load. Check your connection and try again.');
  loader.onload = async () => {
    try {
      await createUnityInstance(canvas, {
        dataUrl: asset('.data.unityweb'),
        frameworkUrl: asset('.framework.js.unityweb'),
        codeUrl: asset('.wasm.unityweb'),
        companyName: 'Vesper Preview',
        productName: 'Vesper',
        productVersion: version,
        autoSyncPersistentDataPath: true,
        devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        showBanner: (message, type) => {
          if (type === 'error') console.error(message);
          else console.warn(message);
        }
      }, fraction => { bar.value = fraction; });
      loading.hidden = true;
    } catch (error) {
      console.error(error);
      unavailable('Vesper couldn’t start. Try reloading or opening it in another browser.');
    }
  };
  document.head.append(loader);
})();
