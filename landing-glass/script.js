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

  /* Download dialog: every download CTA opens the same chooser.
     网盘分享链接与提取码填进 NETDISK_LINKS；url 留空时该项保持禁用且不生成链接。 */
  const NETDISK_LINKS = {
    quark: {
      url: 'https://pan.quark.cn/s/1adc1fb463e9',
      code: 'LACx'
    },
    baidu: {
      url: 'https://pan.baidu.com/s/1dKB8BdrpEeHaqvifpKJFoQ?pwd=83tu',
      code: '83tu'
    }
  };

  const downloadDialog = document.getElementById('download-dialog');

  if (downloadDialog) {
    const RELEASE_VERSION = '0.4.0';
    const RELEASE_FILE = `galgasel-canvas-${RELEASE_VERSION}-setup.exe`;
    const OFFICIAL_DOWNLOAD_URL = `https://github.com/xinmengqaq/Easel-GalGame-Canvas/releases/download/v${RELEASE_VERSION}/${RELEASE_FILE}`;
    const MIRROR_PREFIXES = ['https://gh-proxy.org/', 'https://gh-proxy.com/'];
    const PROBE_TIMEOUT = 1500;
    const RESOLVE_TTL = 5 * 60 * 1000;

    const triggers = Array.from(document.querySelectorAll('[data-download-open]'));
    const closeButton = downloadDialog.querySelector('[data-download-close]');
    const downloadLink = downloadDialog.querySelector('[data-download-official]');
    const downloadStatus = downloadDialog.querySelector('[data-download-status]');
    const downloadDetail = downloadStatus ? downloadStatus.textContent : '';

    downloadDialog.querySelectorAll('[data-release-version]').forEach((label) => {
      label.textContent = `v${RELEASE_VERSION}`;
    });
    downloadLink.href = OFFICIAL_DOWNLOAD_URL;

    let lastTrigger = null;
    let dialogSession = 0;
    let dialogTrackedOpen = false;
    let resolvedUrl = '';
    let resolvedAt = 0;
    let resolvePromise = null;
    let pendingDownloadClick = false;

    const setPageLocked = (locked) => {
      const root = document.documentElement;
      if (locked) {
        root.style.setProperty('--download-scrollbar', `${window.innerWidth - root.clientWidth}px`);
      } else {
        root.style.removeProperty('--download-scrollbar');
      }
      root.classList.toggle('download-dialog-open', locked);
    };

    const clearKeyboardFocus = () => {
      downloadDialog.querySelectorAll('.is-focus-visible').forEach((el) => el.classList.remove('is-focus-visible'));
    };

    const syncKeyboardFocus = () => {
      if (!downloadDialog.classList.contains('is-keyboard-nav')) return;
      clearKeyboardFocus();
      const active = document.activeElement;
      if (active && active !== downloadDialog && downloadDialog.contains(active)) {
        active.classList.add('is-focus-visible');
        if (active.matches('.download-option-open')) {
          const card = active.closest('.download-option-card');
          if (card) card.classList.add('is-focus-visible');
        }
      }
    };

    const releaseDialog = () => {
      if (!dialogTrackedOpen) return;
      dialogTrackedOpen = false;
      dialogSession += 1;
      pendingDownloadClick = false;
      downloadDialog.classList.remove('is-keyboard-nav');
      clearKeyboardFocus();
      downloadLink.removeAttribute('aria-busy');
      if (downloadStatus) downloadStatus.textContent = downloadDetail;
      setPageLocked(false);
      if (lastTrigger && document.contains(lastTrigger)) {
        lastTrigger.focus({ preventScroll: true });
      }
      lastTrigger = null;
    };

    const closeDownloadDialog = () => {
      if (downloadDialog.open) downloadDialog.close();
      releaseDialog();
    };

    let keyboardIntent = false;
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Tab' || event.key === 'Enter' || event.key === ' ') keyboardIntent = true;
    }, true);
    document.addEventListener('pointerdown', () => {
      keyboardIntent = false;
    }, true);

    triggers.forEach((trigger) => {
      trigger.addEventListener('click', () => {
        if (downloadDialog.open) return;
        lastTrigger = trigger;
        dialogSession += 1;
        dialogTrackedOpen = true;
        const keyboardOpen = keyboardIntent;
        downloadDialog.classList.toggle('is-keyboard-nav', keyboardOpen);
        if (!keyboardOpen) clearKeyboardFocus();
        setPageLocked(true);
        downloadDialog.showModal();
        if (keyboardOpen) {
          syncKeyboardFocus();
          window.requestAnimationFrame(syncKeyboardFocus);
        }
      });
    });

    closeButton.addEventListener('click', closeDownloadDialog);

    downloadDialog.addEventListener('click', (event) => {
      if (event.target === downloadDialog) closeDownloadDialog();
    });

    downloadDialog.addEventListener('pointerdown', () => {
      downloadDialog.classList.remove('is-keyboard-nav');
      clearKeyboardFocus();
    });

    downloadDialog.addEventListener('focusin', syncKeyboardFocus);

    downloadDialog.addEventListener('focusout', (event) => {
      if (event.target && event.target.classList) event.target.classList.remove('is-focus-visible');
    });

    downloadDialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDownloadDialog();
        return;
      }
      if (event.key !== 'Tab') return;
      downloadDialog.classList.add('is-keyboard-nav');
      const focusable = Array.from(downloadDialog.querySelectorAll('a[href], button:not([disabled])'))
        .filter((el) => el.getClientRects().length > 0);
      if (!focusable.length) return;
      const index = focusable.indexOf(document.activeElement);
      if (event.shiftKey) {
        if (index <= 0) {
          event.preventDefault();
          focusable[focusable.length - 1].focus();
        }
      } else if (index === -1 || index === focusable.length - 1) {
        event.preventDefault();
        focusable[0].focus();
      }
      syncKeyboardFocus();
      window.requestAnimationFrame(syncKeyboardFocus);
    });

    downloadDialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeDownloadDialog();
    });

    downloadDialog.addEventListener('close', releaseDialog);

    const copyStatus = downloadDialog.querySelector('[data-copy-status]');

    const writeClipboard = async (text) => {
      if (navigator.clipboard && window.isSecureContext) {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch (error) {
          /* fall through to the selection-based fallback */
        }
      }
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.setAttribute('readonly', '');
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.appendChild(helper);
      helper.select();
      let copied = false;
      try {
        copied = document.execCommand('copy');
      } catch (error) {
        copied = false;
      }
      helper.remove();
      return copied;
    };

    downloadDialog.querySelectorAll('.download-option-netdisk').forEach((row) => {
      const key = row.getAttribute('data-netdisk');
      const config = key ? NETDISK_LINKS[key] : null;
      const url = config && typeof config.url === 'string' ? config.url.trim() : '';
      const code = config && typeof config.code === 'string' ? config.code.trim() : '';
      const name = row.querySelector('.download-option-name')?.textContent || '';
      const link = row.querySelector('[data-netdisk-open]');
      const copyButton = row.querySelector('[data-netdisk-copy]');
      const detail = row.querySelector('.download-option-detail');
      const codeLabel = row.querySelector('[data-netdisk-code]');

      if (!/^https?:\/\//i.test(url)) {
        row.classList.add('is-disabled');
        if (link) {
          link.removeAttribute('href');
          link.removeAttribute('aria-label');
          link.tabIndex = -1;
        }
        if (detail) detail.hidden = true;
        if (copyButton) copyButton.hidden = true;
        return;
      }

      row.classList.add('is-ready');
      if (link) {
        link.href = url;
        link.setAttribute('aria-label', `打开${name}分享（新窗口打开）`);
      }
      if (codeLabel) codeLabel.textContent = code;
      if (detail) detail.hidden = !code;
      if (!copyButton) return;
      if (!code) {
        copyButton.hidden = true;
        return;
      }

      copyButton.setAttribute('aria-label', `复制${name}提取码 ${code}`);
      let resetTimer = 0;
      copyButton.addEventListener('click', async () => {
        const copied = await writeClipboard(code);
        copyButton.textContent = copied ? '已复制' : '请手动复制';
        copyButton.classList.toggle('is-copied', copied);
        if (copyStatus) {
          copyStatus.textContent = copied
            ? `已复制${name}提取码 ${code}`
            : `${name}提取码复制失败，请手动选择 ${code}`;
        }
        window.clearTimeout(resetTimer);
        resetTimer = window.setTimeout(() => {
          copyButton.textContent = '复制提取码';
          copyButton.classList.remove('is-copied');
          if (copyStatus) copyStatus.textContent = '';
        }, 1800);
      });
    });

    const applyDownloadUrl = (url) => {
      resolvedUrl = url;
      resolvedAt = Date.now();
      downloadLink.href = url;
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

    downloadLink.addEventListener('click', (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (resolvedUrl && Date.now() - resolvedAt < RESOLVE_TTL) {
        closeDownloadDialog();
        return;
      }

      event.preventDefault();
      if (pendingDownloadClick) return;
      pendingDownloadClick = true;
      const session = dialogSession;
      downloadLink.setAttribute('aria-busy', 'true');
      if (downloadStatus) downloadStatus.textContent = '正在准备下载…';

      resolveDownloadUrl().then((url) => {
        pendingDownloadClick = false;
        downloadLink.removeAttribute('aria-busy');
        if (!downloadDialog.open || session !== dialogSession) return;
        closeDownloadDialog();
        window.location.assign(url);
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
