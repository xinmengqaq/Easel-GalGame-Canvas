(() => {
  document.documentElement.classList.add('js');

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  /* Header: pins while scrolling, tightens past the fold, relaxes back at the top */
  const head = document.querySelector('.site-head');

  if (head) {
    const TIGHT_AT = 48;
    const RELAX_AT = 12;
    let tight = false;
    let frame = 0;

    const paintHead = () => {
      frame = 0;
      const y = window.scrollY;
      const next = tight ? y > RELAX_AT : y > TIGHT_AT;
      if (next === tight) return;
      tight = next;
      head.classList.toggle('is-tight', tight);
    };

    const queueHead = () => {
      if (!frame) frame = window.requestAnimationFrame(paintHead);
    };

    window.addEventListener('scroll', queueHead, { passive: true });
    paintHead();
  }

  /* Hero collage: pointer parallax */
  const collage = document.querySelector('.collage');

  if (collage && !reduced.matches) {
    const shots = Array.from(collage.querySelectorAll('.shot'));
    let frame = 0;
    let x = 0;
    let y = 0;

    const paint = () => {
      frame = 0;
      shots.forEach((shot) => {
        const depth = Number(shot.dataset.depth) || 10;
        shot.style.setProperty('--mx', `${(x * depth).toFixed(2)}px`);
        shot.style.setProperty('--my', `${(y * depth).toFixed(2)}px`);
      });
    };

    const requestPaint = () => {
      if (!frame) frame = window.requestAnimationFrame(paint);
    };

    const onPointerMove = (event) => {
      if (event.pointerType && event.pointerType !== 'mouse') return;
      const rect = collage.getBoundingClientRect();
      x = (event.clientX - rect.left) / rect.width - 0.5;
      y = (event.clientY - rect.top) / rect.height - 0.5;
      requestPaint();
    };

    const reset = () => {
      x = 0;
      y = 0;
      requestPaint();
    };

    collage.addEventListener('pointermove', onPointerMove, { passive: true });
    collage.addEventListener('pointerleave', reset);
    collage.addEventListener('pointercancel', reset);
  }

  /* 01 — canvas settles with scroll, cards drift with the pointer */
  const arrange = document.querySelector('[data-stage="arrange"]');

  if (arrange) {
    let inView = false;
    let ticking = false;

    const paintScroll = () => {
      ticking = false;
      const rect = arrange.getBoundingClientRect();
      const vh = window.innerHeight || 0;
      const start = vh * 0.92;
      const end = vh * 0.3;
      const p = clamp((start - rect.top) / (start - end), 0, 1);
      arrange.style.setProperty('--p', p.toFixed(3));
    };

    const requestPaint = () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(paintScroll);
      }
    };

    if (reduced.matches) {
      arrange.style.setProperty('--p', '1');
    } else {
      arrange.style.setProperty('--p', '0');
      arrange.classList.add('is-live');

      const observer = new IntersectionObserver((entries) => {
        inView = entries[0].isIntersecting;
        arrange.classList.toggle('is-animating', inView);
        if (inView) requestPaint();
      }, { rootMargin: '25% 0px 25% 0px' });

      observer.observe(arrange);
      window.addEventListener('scroll', () => {
        if (inView) requestPaint();
      }, { passive: true });
      window.addEventListener('resize', requestPaint, { passive: true });

      arrange.addEventListener('pointermove', (event) => {
        if (event.pointerType && event.pointerType !== 'mouse') return;
        const rect = arrange.getBoundingClientRect();
        const x = (event.clientX - rect.left) / rect.width - 0.5;
        const y = (event.clientY - rect.top) / rect.height - 0.5;
        arrange.style.setProperty('--lx', `${((x + 0.5) * 100).toFixed(1)}%`);
        arrange.style.setProperty('--ly', `${((y + 0.5) * 100).toFixed(1)}%`);
      }, { passive: true });

      const resetPointer = () => {
        arrange.style.setProperty('--lx', '50%');
        arrange.style.setProperty('--ly', '44%');
      };

      arrange.addEventListener('pointerleave', resetPointer);
      arrange.addEventListener('pointercancel', resetPointer);
      requestPaint();
    }
  }

  /* Act heads + CTA reveal */
  if (!reduced.matches) {
    /* One-shot reveal: once seen, stay seen; scrolling back never replays it. */
    const watch = (selector, cls, options) => {
      const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting && entry.boundingClientRect.bottom > 0) return;
          entry.target.classList.add(cls);
          observer.unobserve(entry.target);
        });
      }, options);
      document.querySelectorAll(selector).forEach((el) => observer.observe(el));
      return observer;
    };

    watch('.act', 'is-inview', { rootMargin: '0px 0px -10% 0px', threshold: 0.01 });
    watch('.reveal', 'is-inview', { rootMargin: '0px 0px -8% 0px', threshold: 0 });

    /* First-screen cards rise in once they actually enter the viewport. */
    watch('.rise', 'is-inview', {
      rootMargin: '0px 0px -14% 0px', threshold: 0.06
    });

    /* The two bars under the hero wait until they are pulled up past mid-screen. */
    watch('.rise-panel', 'is-inview', {
      rootMargin: '0px 0px -30% 0px', threshold: 0.04
    });

    /* The arrange stage itself lifts up before its cards fade in with scroll. */
    const stageArrange = document.querySelector('.stage-arrange');
    if (stageArrange) {
      const stageObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting && entry.boundingClientRect.bottom > 0) return;
          entry.target.classList.add('is-seen');
          stageObserver.unobserve(entry.target);
        });
      }, { rootMargin: '0px 0px -2% 0px', threshold: 0.02 });
      stageObserver.observe(stageArrange);

      /* Each card appears on its own as it rises into view. */
      watch('.stage-arrange .card', 'is-in', {
        rootMargin: '0px 0px -8% 0px', threshold: 0.01
      });
    }
  }

  /* 03 — approve once, then undo */
  document.querySelectorAll('[data-approve]').forEach((root) => {
    const button = root.querySelector('[data-approve-btn]');
    const reset = root.querySelector('[data-approve-reset]');
    const status = root.querySelector('[data-status]');

    if (!button || !reset || !status) return;

    const setAccepted = (accepted) => {
      root.classList.toggle('is-accepted', accepted);
      button.hidden = accepted;
      reset.hidden = !accepted;
      status.textContent = accepted ? '已写入 · 可回滚' : '候选区 · 未写入';
      (accepted ? reset : button).focus({ preventScroll: true });
    };

    button.addEventListener('click', () => setAccepted(true));
    reset.addEventListener('click', () => setAccepted(false));
  });

  /* Feature index: one panel at a time, arrows/Home/End, live loops only in view */
  const featureIndex = document.querySelector('[data-feature-index]');

  if (featureIndex) {
    const tablist = featureIndex.querySelector('[role="tablist"]');
    const tabs = Array.from(featureIndex.querySelectorAll('[role="tab"]'));
    const panels = tabs.map((tab) => document.getElementById(tab.getAttribute('aria-controls')));
    const wide = window.matchMedia('(min-width: 981px)');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const videos = Array.from(featureIndex.querySelectorAll('[data-feature-video]'));
    let active = Math.max(0, tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true'));

    const syncVideos = ({ restart = false } = {}) => {
      const live = featureIndex.classList.contains('is-live') && !reduceMotion.matches;

      videos.forEach((video) => {
        const panel = video.closest('.fi-panel');
        const on = live && panel === panels[active];

        if (!on) {
          if (!video.paused) video.pause();
          if (restart || !live) {
            try { video.currentTime = 0; } catch (error) { /* metadata may not be ready */ }
          }
          return;
        }

        if (restart) {
          try { video.currentTime = 0; } catch (error) { /* metadata may not be ready */ }
        }

        const started = video.play();
        if (started && typeof started.catch === 'function') started.catch(() => {});
      });
    };

    const syncOrientation = () => {
      if (!tablist) return;
      tablist.setAttribute('aria-orientation', wide.matches ? 'vertical' : 'horizontal');
    };

    const activate = (next, { focus = false } = {}) => {
      active = (next + tabs.length) % tabs.length;

      tabs.forEach((tab, i) => {
        const on = i === active;
        tab.setAttribute('aria-selected', String(on));
        tab.tabIndex = on ? 0 : -1;
      });

      panels.forEach((panel, i) => {
        if (!panel) return;
        const on = i === active;
        panel.hidden = !on;
        panel.classList.toggle('is-active', on);
      });

      syncVideos({ restart: true });

      if (focus) tabs[active].focus({ preventScroll: true });
    };

    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => activate(i));
      tab.addEventListener('keydown', (event) => {
        const horizontal = tablist && tablist.getAttribute('aria-orientation') === 'horizontal';
        const prevKey = horizontal ? 'ArrowLeft' : 'ArrowUp';
        const nextKey = horizontal ? 'ArrowRight' : 'ArrowDown';

        if (event.key === prevKey) {
          event.preventDefault();
          activate(active - 1, { focus: true });
        } else if (event.key === nextKey) {
          event.preventDefault();
          activate(active + 1, { focus: true });
        } else if (event.key === 'Home') {
          event.preventDefault();
          activate(0, { focus: true });
        } else if (event.key === 'End') {
          event.preventDefault();
          activate(tabs.length - 1, { focus: true });
        }
      });
    });

    syncOrientation();
    if (wide.addEventListener) wide.addEventListener('change', syncOrientation);
    else wide.addListener(syncOrientation);

    if (reduceMotion.addEventListener) reduceMotion.addEventListener('change', () => syncVideos({ restart: true }));
    else reduceMotion.addListener(() => syncVideos({ restart: true }));

    if ('IntersectionObserver' in window) {
      const live = new IntersectionObserver((entries) => {
        featureIndex.classList.toggle('is-live', entries[0].isIntersecting);
        syncVideos();
      }, { rootMargin: '18% 0px' });
      live.observe(featureIndex);
    } else {
      featureIndex.classList.add('is-live');
      syncVideos();
    }

    activate(active);
  }

  /* FAQ accordion */
  document.querySelectorAll('.faq-q').forEach((button) => {
    button.addEventListener('click', () => {
      const item = button.closest('.faq-item');
      if (!item) return;
      const open = item.classList.toggle('is-open');
      button.setAttribute('aria-expanded', String(open));
    });
  });

  /* Installer download: accelerated mirrors first, official direct link fallback */
  const downloadLinks = Array.from(document.querySelectorAll('[data-download-installer]'));

  if (downloadLinks.length) {
    const RELEASE_VERSION = '0.4.0';
    const RELEASE_FILE = `galgasel-canvas-${RELEASE_VERSION}-setup.exe`;
    const OFFICIAL_DOWNLOAD_URL = `https://github.com/xinmengqaq/Easel-GalGame-Canvas/releases/download/v${RELEASE_VERSION}/${RELEASE_FILE}`;
    const MIRROR_PREFIXES = ['https://gh-proxy.org/', 'https://gh-proxy.com/'];
    const PROBE_TIMEOUT = 1500;
    const RESOLVE_TTL = 5 * 60 * 1000;

    let resolvedUrl = '';
    let resolvedAt = 0;
    let resolvePromise = null;

    const applyDownloadUrl = (url) => {
      resolvedUrl = url;
      resolvedAt = Date.now();
      downloadLinks.forEach((link) => {
        link.href = url;
      });
    };

    const probeMirror = (prefix) => new Promise((resolve, reject) => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => {
        controller.abort();
        reject(new Error('timeout'));
      }, PROBE_TIMEOUT);

      fetch(prefix + OFFICIAL_DOWNLOAD_URL, {
        method: 'HEAD',
        mode: 'cors',
        cache: 'no-store',
        signal: controller.signal
      }).then((response) => {
        window.clearTimeout(timer);
        if (response.ok) resolve(prefix + OFFICIAL_DOWNLOAD_URL);
        else reject(new Error(`status ${response.status}`));
      }).catch((error) => {
        window.clearTimeout(timer);
        reject(error);
      });
    });

    const resolveDownloadUrl = () => {
      if (resolvedUrl && Date.now() - resolvedAt < RESOLVE_TTL) {
        return Promise.resolve(resolvedUrl);
      }
      if (resolvePromise) return resolvePromise;

      resolvePromise = new Promise((resolve) => {
        let settled = false;
        let failed = 0;
        const finish = (url) => {
          if (settled) return;
          settled = true;
          resolvePromise = null;
          applyDownloadUrl(url);
          resolve(url);
        };

        MIRROR_PREFIXES.forEach((prefix) => {
          probeMirror(prefix)
            .then((url) => finish(url))
            .catch(() => {
              failed += 1;
              if (failed === MIRROR_PREFIXES.length) finish(OFFICIAL_DOWNLOAD_URL);
            });
        });
      });
      return resolvePromise;
    };

    downloadLinks.forEach((link) => {
      link.href = OFFICIAL_DOWNLOAD_URL;
      link.removeAttribute('target');
      link.removeAttribute('rel');

      link.addEventListener('click', (event) => {
        if (event.defaultPrevented || event.button !== 0) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (resolvedUrl && Date.now() - resolvedAt < RESOLVE_TTL) return;

        event.preventDefault();
        resolveDownloadUrl().then((url) => {
          window.location.assign(url);
        });
      });
    });

    resolveDownloadUrl();
  }

  /* Footer year */
  const year = document.querySelector('[data-year]');
  if (year) year.textContent = String(new Date().getFullYear());

  /* Anchor scrolling */
  document.querySelectorAll('a[href^="#"]').forEach((link) => {
    link.addEventListener('click', (event) => {
      const id = link.getAttribute('href');
      if (!id || id === '#') return;
      const target = document.querySelector(id);
      if (!target) return;

      event.preventDefault();
      target.scrollIntoView({
        behavior: reduced.matches ? 'auto' : 'smooth',
        block: 'start'
      });
      window.history.pushState(null, '', id);
    });
  });

  document.documentElement.setAttribute('data-intro-ready', '');
})();
