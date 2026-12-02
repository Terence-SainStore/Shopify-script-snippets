/**
 * =============================================================================
 * 脚本名称：find-dom
 * 用途：按 CSS 选择器查找 DOM；点选定位；探测可识别的 click 相关绑定
 * 场景：改样式却找不到节点；核对选择器；查按钮点了谁在响应
 * 用法：任意页面运行；列表点一项可看 click 探测结果
 *   __toolbox.findDom.query('.product-form')
 *   __toolbox.findDom.scrollTo(0)
 *   __toolbox.findDom.listeners(0)
 *   __toolbox.findDom.pick()
 *   __toolbox.findDom.hide()
 * 说明：原生监听需 SnippetBox ≥1.3.0（debugger 权限 + CDP 桥）。
 *       点列表项会自动拉取并展示完整 handler 源码。
 * =============================================================================
 */
(function findDom() {
  'use strict';

  const NS = 'findDom';
  const PANEL_ID = 'toolbox-find-dom-panel';
  const STYLE_ID = 'toolbox-find-dom-style';
  const FLASH_CLASS = 'toolbox-find-dom-flash';
  const HOVER_CLASS = 'toolbox-find-dom-hover';
  const MATCH_CLASS = 'toolbox-find-dom-match';
  const LOG = '%c[Toolbox] find-dom';
  const LOG_STYLE = 'color:#3b82f6;font-weight:bold';
  const LIMIT = 100;

  const panelPos = { left: null, top: null };
  /** @type {Element[]} */
  const elements = [];
  let pickBound = false;
  let hoverEl = null;

  const state = {
    selector: '',
    error: '',
    picking: false,
    showMatches: true,
    limit: LIMIT,
    selected: -1,
    /** @type {ReturnType<typeof probeClickBindings>|null} */
    listenerReport: null,
  };

  const CLICK_EVENTS = [
    'click',
    'auxclick',
    'dblclick',
    'mousedown',
    'mouseup',
    'pointerdown',
    'pointerup',
    'touchstart',
    'touchend',
  ];

  const REACT_CLICK_KEYS = [
    'onClick',
    'onClickCapture',
    'onMouseDown',
    'onMouseDownCapture',
    'onMouseUp',
    'onPointerDown',
    'onPointerDownCapture',
    'onPointerUp',
    'onTouchStart',
    'onTouchEnd',
  ];

  function applyPanelPos(host) {
    if (!host) return;
    if (panelPos.left == null || panelPos.top == null) return;
    host.style.setProperty('left', panelPos.left + 'px', 'important');
    host.style.setProperty('top', panelPos.top + 'px', 'important');
    host.style.setProperty('right', 'auto', 'important');
    host.style.setProperty('bottom', 'auto', 'important');
  }

  function bindPanelDrag(host, root) {
    if (!host || !root) return;
    applyPanelPos(host);
    const handle = root.querySelector('.tb-hd');
    if (!handle || handle.dataset.tbDragBound === '1') return;
    handle.dataset.tbDragBound = '1';
    handle.style.cursor = 'grab';
    handle.title = (handle.title ? handle.title + ' · ' : '') + '拖动标题栏可移动面板';

    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button, input, a, select, textarea, label, .tb-actions')) return;
      e.preventDefault();
      const rect = host.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const origLeft = rect.left;
      const origTop = rect.top;
      handle.setPointerCapture(e.pointerId);
      handle.style.cursor = 'grabbing';

      const onMove = (ev) => {
        const w = rect.width;
        let left = origLeft + (ev.clientX - startX);
        let top = origTop + (ev.clientY - startY);
        left = Math.min(Math.max(8 - w + 64, left), window.innerWidth - 64);
        top = Math.min(Math.max(0, top), window.innerHeight - 48);
        panelPos.left = Math.round(left);
        panelPos.top = Math.round(top);
        applyPanelPos(host);
      };
      const onUp = () => {
        try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
        handle.style.cursor = 'grab';
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onUp);
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
      handle.addEventListener('pointercancel', onUp);
    });
  }

  const escapeHtml = (str) =>
    String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  function isOurUi(el) {
    if (!el || el.nodeType !== 1) return true;
    if (el.id === PANEL_ID || el.id === STYLE_ID) return true;
    if (el.closest?.(`#${PANEL_ID}`)) return true;
    if (
      el.classList?.contains(FLASH_CLASS) ||
      el.classList?.contains(HOVER_CLASS) ||
      el.classList?.contains(MATCH_CLASS)
    ) {
      /* allow target elements that only carry our flash class */
    }
    return false;
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .${FLASH_CLASS} {
        outline: 3px solid #3b82f6 !important;
        outline-offset: 3px !important;
        box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.2) !important;
      }
      .${HOVER_CLASS} {
        outline: 2px dashed #f59e0b !important;
        outline-offset: 2px !important;
        cursor: crosshair !important;
      }
      .${MATCH_CLASS} {
        outline: 2px solid rgba(16, 185, 129, 0.85) !important;
        outline-offset: 1px !important;
      }
      html.toolbox-find-dom-picking,
      html.toolbox-find-dom-picking * {
        cursor: crosshair !important;
      }
    `;
    document.documentElement.appendChild(style);
  }

  function clearFlash() {
    document.querySelectorAll(`.${FLASH_CLASS}`).forEach((el) => {
      el.classList.remove(FLASH_CLASS);
    });
  }

  function clearHover() {
    if (hoverEl) {
      hoverEl.classList.remove(HOVER_CLASS);
      hoverEl = null;
    }
  }

  function clearMatchOutlines() {
    document.querySelectorAll(`.${MATCH_CLASS}`).forEach((el) => {
      el.classList.remove(MATCH_CLASS);
    });
  }

  function shortSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    const tag = el.tagName.toLowerCase();
    if (el.id) {
      const idSel = `#${CSS.escape(el.id)}`;
      try {
        if (document.querySelectorAll(idSel).length === 1) return idSel;
      } catch (_) {}
    }
    const classes = [...el.classList]
      .filter(
        (c) =>
          !c.startsWith('toolbox-find-dom') &&
          !c.startsWith('toolbox-') &&
          c.length < 40
      )
      .slice(0, 3);
    const cls = classes.map((c) => `.${CSS.escape(c)}`).join('');
    let sel = `${tag}${cls}`;
    if (sel.length > 80) sel = `${sel.slice(0, 77)}…`;
    return sel;
  }

  function uniquePath(el) {
    if (!el || el.nodeType !== 1) return '';
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
      if (cur.id === PANEL_ID) break;
      if (cur.id) {
        parts.unshift(`#${CSS.escape(cur.id)}`);
        break;
      }
      const tag = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const siblings = [...parent.children].filter((c) => c.tagName === cur.tagName);
      if (siblings.length === 1) {
        parts.unshift(tag);
      } else {
        const idx = siblings.indexOf(cur) + 1;
        parts.unshift(`${tag}:nth-of-type(${idx})`);
      }
      cur = parent;
      if (parts.length >= 8) break;
    }
    return parts.join(' > ');
  }

  function fnPreview(fn, max = 160) {
    if (typeof fn !== 'function') {
      return { name: '', preview: String(fn ?? ''), sourceCode: String(fn ?? ''), fn: null };
    }
    const name = fn.name || 'anonymous';
    let src = '';
    try {
      src = Function.prototype.toString.call(fn);
    } catch (_) {
      src = '[native code?]';
    }
    const oneLine = src.replace(/\s+/g, ' ').trim();
    const preview = oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
    return { name, preview, sourceCode: src, fn };
  }

  function requestNativeListeners(el, ancestors = 4) {
    const marker = `sb${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
    el.setAttribute('data-snippetbox-probe', marker);
    return new Promise((resolve) => {
      const requestId = marker;
      const timer = setTimeout(() => {
        window.removeEventListener('message', onMsg);
        el.removeAttribute('data-snippetbox-probe');
        resolve({
          ok: false,
          error: 'timeout',
          message:
            'SnippetBox 桥接超时。请确认已加载 SnippetBox ≥1.3.0，并重新从侧边栏运行 find-dom。',
        });
      }, 10000);

      function onMsg(e) {
        if (e.source !== window) return;
        const data = e.data;
        if (!data || data.__snippetboxRes !== true || data.requestId !== requestId) return;
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        el.removeAttribute('data-snippetbox-probe');
        resolve(data);
      }

      window.addEventListener('message', onMsg);
      window.postMessage(
        {
          __snippetboxReq: true,
          action: 'getEventListeners',
          requestId,
          marker,
          ancestors,
          types: CLICK_EVENTS,
        },
        '*'
      );
    });
  }

  function findOwnKey(obj, prefixes) {
    if (!obj) return null;
    try {
      return Object.keys(obj).find((k) => prefixes.some((p) => k.startsWith(p))) || null;
    } catch (_) {
      return null;
    }
  }

  function getReactProps(el) {
    const key = findOwnKey(el, ['__reactProps$', '__reactEventHandlers$']);
    return key ? { key, props: el[key] } : null;
  }

  function getReactFiber(el) {
    const key = findOwnKey(el, ['__reactFiber$', '__reactInternalInstance$']);
    return key ? { key, fiber: el[key] } : null;
  }

  function pushHit(hits, hit) {
    hits.push(hit);
  }

  function probeNodeClickBindings(el, depth) {
    const hits = [];
    if (!el || el.nodeType !== 1) return hits;
    const where = depth === 0 ? 'self' : `ancestor+${depth}`;
    const sel = shortSelector(el);

    for (const type of CLICK_EVENTS) {
      const attr = el.getAttribute(`on${type}`);
      if (attr) {
        pushHit(hits, {
          source: 'inline-attr',
          type,
          where,
          selector: sel,
          detail: attr.length > 160 ? `${attr.slice(0, 159)}…` : attr,
          sourceCode: attr,
          handler: null,
        });
      }
      const prop = el[`on${type}`];
      if (typeof prop === 'function') {
        const prev = fnPreview(prop);
        pushHit(hits, {
          source: 'dom-property',
          type,
          where,
          selector: sel,
          detail: `${prev.name}: ${prev.preview}`,
          sourceCode: prev.sourceCode,
          handler: prop,
        });
      }
    }

    const react = getReactProps(el);
    if (react?.props) {
      for (const key of REACT_CLICK_KEYS) {
        const val = react.props[key];
        if (typeof val === 'function') {
          const prev = fnPreview(val);
          pushHit(hits, {
            source: 'react-props',
            type: key,
            where,
            selector: sel,
            detail: `${prev.name}: ${prev.preview}`,
            sourceCode: prev.sourceCode,
            handler: val,
          });
        }
      }
    }

    const fiberInfo = getReactFiber(el);
    const fiberProps = fiberInfo?.fiber?.memoizedProps;
    if (fiberProps && typeof fiberProps === 'object') {
      for (const key of REACT_CLICK_KEYS) {
        const val = fiberProps[key];
        if (typeof val !== 'function') continue;
        const already = hits.some(
          (h) => h.source === 'react-props' && h.type === key && h.where === where
        );
        if (already) continue;
        const prev = fnPreview(val);
        pushHit(hits, {
          source: 'react-fiber',
          type: key,
          where,
          selector: sel,
          detail: `${prev.name}: ${prev.preview}`,
          sourceCode: prev.sourceCode,
          handler: val,
        });
      }
    }

    const jq = window.jQuery || window.$;
    if (jq && typeof jq._data === 'function') {
      try {
        const events = jq._data(el, 'events');
        if (events && typeof events === 'object') {
          for (const type of CLICK_EVENTS) {
            const list = events[type];
            if (!Array.isArray(list)) continue;
            list.forEach((entry, i) => {
              const handler = entry?.handler;
              const prev = typeof handler === 'function' ? fnPreview(handler) : null;
              pushHit(hits, {
                source: 'jquery',
                type,
                where,
                selector: sel,
                detail: prev
                  ? `#${i} ${prev.name}: ${prev.preview}`
                  : `#${i} ${entry?.selector || ''}`.trim(),
                sourceCode: prev?.sourceCode || '',
                handler: typeof handler === 'function' ? handler : null,
              });
            });
          }
        }
      } catch (_) {}
    }

    // Vue 3 parent component props / vnode props
    try {
      const parent = el.__vueParentComponent;
      const props = parent?.props || parent?.vnode?.props;
      if (props && typeof props === 'object') {
        for (const key of Object.keys(props)) {
          const lower = key.toLowerCase();
          if (!/^(onclick|onmousedown|onmouseup|onpointerdown|onpointerup|ontouchstart|ontouchend)/.test(lower) &&
              !/^onClick|^onMouseDown|^onPointerDown|^onTouchStart/.test(key)) {
            continue;
          }
          const val = props[key];
          if (typeof val !== 'function') continue;
          const prev = fnPreview(val);
          pushHit(hits, {
            source: 'vue',
            type: key,
            where,
            selector: sel,
            detail: `${prev.name}: ${prev.preview}`,
            sourceCode: prev.sourceCode,
            handler: val,
          });
        }
      }
      // Vue 2
      const vue2 = el.__vue__;
      if (vue2?.$options) {
        // instance may listen via native; mark presence
        if (vue2.$el === el) {
          pushHit(hits, {
            source: 'vue2-instance',
            type: 'component',
            where,
            selector: sel,
            detail: vue2.$options.name || vue2.$options._componentTag || 'anonymous Vue2',
            sourceCode: '',
            handler: null,
          });
        }
      }
    } catch (_) {}

    // Alpine hint
    if (el._x_dataStack || el.hasAttribute?.('x-data') || el.hasAttribute?.('@click') || el.hasAttribute?.('x-on:click')) {
      const alpineClick =
        el.getAttribute?.('@click') ||
        el.getAttribute?.('x-on:click') ||
        el.getAttribute?.('x-on:click.prevent') ||
        '';
      pushHit(hits, {
        source: 'alpine',
        type: 'click',
        where,
        selector: sel,
        detail: alpineClick
          ? alpineClick.length > 160
            ? `${alpineClick.slice(0, 159)}…`
            : alpineClick
          : '检测到 Alpine（原生监听见下方 native）',
        sourceCode: alpineClick || '',
        handler: null,
      });
    }

    return hits;
  }

  function clickabilityHints(el) {
    const hints = [];
    if (!el || el.nodeType !== 1) return hints;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a' && el.hasAttribute('href')) {
      hints.push({
        source: 'hint',
        type: 'navigation',
        where: 'self',
        selector: shortSelector(el),
        detail: `href=${el.getAttribute('href')}`,
        handler: null,
      });
    }
    if (tag === 'button' || el.getAttribute('role') === 'button') {
      hints.push({
        source: 'hint',
        type: 'button-semantics',
        where: 'self',
        selector: shortSelector(el),
        detail: tag === 'button' ? '<button>' : 'role=button',
        handler: null,
      });
    }
    for (const attr of ['data-action', 'data-toggle', 'data-open', 'data-close', 'aria-controls']) {
      if (el.hasAttribute(attr)) {
        hints.push({
          source: 'hint',
          type: attr,
          where: 'self',
          selector: shortSelector(el),
          detail: `${attr}=${el.getAttribute(attr)}`,
          handler: null,
        });
      }
    }
    try {
      if (getComputedStyle(el).cursor === 'pointer') {
        hints.push({
          source: 'hint',
          type: 'cursor',
          where: 'self',
          selector: shortSelector(el),
          detail: 'cursor:pointer（可能可点，但不代表有 JS 监听）',
          handler: null,
        });
      }
    } catch (_) {}
    return hints;
  }

  /**
   * 探测 click 相关绑定。原生 addEventListener 无法枚举。
   * @param {Element} el
   * @param {{ ancestors?: number }} [opts]
   */
  function probeClickBindings(el, opts = {}) {
    const ancestorDepth = opts.ancestors ?? 4;
    const hits = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth <= ancestorDepth) {
      if (!isOurUi(cur)) {
        hits.push(...probeNodeClickBindings(cur, depth));
      }
      cur = cur.parentElement;
      depth += 1;
    }
    const hints = clickabilityHints(el);
    const summary = {
      detectable: hits.length,
      bySource: hits.reduce((acc, h) => {
        acc[h.source] = (acc[h.source] || 0) + 1;
        return acc;
      }, /** @type {Record<string, number>} */ ({})),
      nativeNote:
        '点选列表项后会通过 SnippetBox CDP 自动拉取原生 addEventListener（需 ≥1.3.0）',
      nativeStatus: '',
      nativeError: '',
    };
    return {
      selector: shortSelector(el),
      path: uniquePath(el),
      hits,
      hints,
      summary,
    };
  }

  function describe(el, index) {
    const rect = el.getBoundingClientRect();
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const attrs = [];
    if (el.getAttribute('name')) attrs.push(`name=${el.getAttribute('name')}`);
    if (el.getAttribute('type')) attrs.push(`type=${el.getAttribute('type')}`);
    if (el.getAttribute('role')) attrs.push(`role=${el.getAttribute('role')}`);
    if (el.getAttribute('data-section-id')) {
      attrs.push(`section=${el.getAttribute('data-section-id')}`);
    }
    const probe = probeClickBindings(el, { ancestors: 3 });
    const clickCount = probe.hits.length;
    const sources = Object.keys(probe.summary.bySource);
    return {
      index,
      tag: el.tagName.toLowerCase(),
      id: el.id || '',
      selector: shortSelector(el),
      path: uniquePath(el),
      text,
      attrs: attrs.join(' · '),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      top: Math.round(rect.top + window.scrollY),
      inViewport:
        rect.bottom > 0 &&
        rect.right > 0 &&
        rect.top < window.innerHeight &&
        rect.left < window.innerWidth,
      visible:
        rect.width >= 1 &&
        rect.height >= 1 &&
        getComputedStyle(el).display !== 'none' &&
        getComputedStyle(el).visibility !== 'hidden',
      clickCount,
      clickSources: sources,
      clickHintCount: probe.hints.length,
    };
  }

  function applyMatchOutlines(list) {
    clearMatchOutlines();
    if (!state.showMatches) return;
    ensureStyles();
    list.forEach((el) => {
      if (!el || !document.contains(el) || isOurUi(el)) return;
      el.classList.add(MATCH_CLASS);
    });
  }

  function runQuery(selector) {
    const raw = String(selector ?? state.selector).trim();
    state.selector = raw;
    state.error = '';
    elements.length = 0;
    clearFlash();
    clearMatchOutlines();

    state.selected = -1;
    state.listenerReport = null;

    if (!raw) {
      api.matches = [];
      api.total = 0;
      renderPanel();
      return { total: 0, shown: 0, items: [], error: '' };
    }

    let nodes;
    try {
      nodes = [...document.querySelectorAll(raw)].filter((el) => !isOurUi(el));
    } catch (err) {
      state.error = err?.message || String(err);
      api.matches = [];
      api.total = 0;
      renderPanel();
      console.warn(LOG, LOG_STYLE, '选择器无效:', state.error);
      return { total: 0, shown: 0, items: [], error: state.error };
    }

    const total = nodes.length;
    const limited = nodes.slice(0, state.limit);
    limited.forEach((el) => elements.push(el));
    const items = limited.map((el, i) => describe(el, i));
    api.matches = items;
    api.total = total;
    applyMatchOutlines(limited);
    renderPanel();
    logMatches(total, items);
    return { total, shown: items.length, items, error: '' };
  }

  async function inspectListeners(index, { scroll = false, log = true } = {}) {
    const el = elements[index];
    if (!el || !document.contains(el)) {
      console.warn(LOG, LOG_STYLE, '元素已不在 DOM:', index);
      return null;
    }
    ensureStyles();
    if (scroll) {
      clearFlash();
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add(FLASH_CLASS);
      setTimeout(() => el.classList.remove(FLASH_CLASS), 2500);
    }

    const report = probeClickBindings(el, { ancestors: 4 });
    state.selected = index;
    state.listenerReport = report;
    report.summary.nativeStatus = 'loading';
    api.lastListeners = report;
    renderPanel();

    const native = await requestNativeListeners(el, 4);
    if (native?.ok && Array.isArray(native.listeners)) {
      const nativeHits = native.listeners.map((n) => ({
        source: 'native',
        type: n.type,
        where: n.where,
        selector: n.selector,
        detail: n.detail || '',
        sourceCode: n.sourceCode || '',
        handler: null,
        useCapture: n.useCapture,
        passive: n.passive,
        once: n.once,
      }));
      // native 放前面，便于优先查看
      report.hits = [...nativeHits, ...report.hits.filter((h) => h.source !== 'native')];
      report.summary.detectable = report.hits.length;
      report.summary.bySource = report.hits.reduce((acc, h) => {
        acc[h.source] = (acc[h.source] || 0) + 1;
        return acc;
      }, /** @type {Record<string, number>} */ ({}));
      report.summary.nativeStatus = 'ok';
      report.summary.nativeError = '';
      report.summary.nativeNote = `已通过 SnippetBox CDP 拉取原生监听（${nativeHits.length}）`;
    } else {
      report.summary.nativeStatus = 'error';
      report.summary.nativeError =
        native?.message || native?.error || '无法获取原生监听';
      report.summary.nativeNote = report.summary.nativeError;
    }

    state.listenerReport = report;
    api.lastListeners = report;
    renderPanel();

    if (log) {
      console.group(LOG, LOG_STYLE, `listeners #${index}`, report.selector);
      console.log(el);
      console.log(report.summary.nativeNote);
      if (report.hits.length) {
        console.table(
          report.hits.map((h) => ({
            source: h.source,
            type: h.type,
            where: h.where,
            selector: h.selector,
            detail: h.detail,
          }))
        );
        report.hits.forEach((h, i) => {
          if (h.handler) console.log(`handler[${i}] ${h.source}/${h.type}`, h.handler);
          if (h.sourceCode) console.log(`source[${i}] ${h.source}/${h.type}\n${h.sourceCode}`);
        });
      } else {
        console.info('未探测到 click 相关绑定');
      }
      if (report.hints.length) {
        console.log(
          'hints:',
          report.hints.map((h) => `${h.type}: ${h.detail}`)
        );
      }
      console.groupEnd();
    }
    return report;
  }

  async function scrollTo(index) {
    const report = await inspectListeners(index, { scroll: true, log: true });
    return report ? elements[index] : null;
  }

  function onPickMove(e) {
    if (!state.picking) return;
    const el = e.target;
    if (!(el instanceof Element) || isOurUi(el)) {
      clearHover();
      return;
    }
    if (hoverEl === el) return;
    clearHover();
    ensureStyles();
    hoverEl = el;
    hoverEl.classList.add(HOVER_CLASS);
  }

  function onPickClick(e) {
    if (!state.picking) return;
    const el = e.target;
    if (!(el instanceof Element) || isOurUi(el)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();

    const path = uniquePath(el);
    const short = shortSelector(el);
    stopPicking(false);
    state.selector = path || short;
    runQuery(state.selector);
    if (elements[0]) void scrollTo(0);
    console.info(LOG, LOG_STYLE, '已点选:', short, el);
    console.info(LOG, LOG_STYLE, 'path:', path);
  }

  function onPickKey(e) {
    if (!state.picking) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      stopPicking(true);
    }
  }

  function startPicking() {
    ensureStyles();
    stopPicking(false);
    state.picking = true;
    document.documentElement.classList.add('toolbox-find-dom-picking');
    if (!pickBound) {
      document.addEventListener('mousemove', onPickMove, true);
      document.addEventListener('click', onPickClick, true);
      document.addEventListener('keydown', onPickKey, true);
      pickBound = true;
    }
    renderPanel();
    console.info(LOG, LOG_STYLE, '点选模式：点击页面元素；Esc 取消');
  }

  function stopPicking(rerender) {
    state.picking = false;
    document.documentElement.classList.remove('toolbox-find-dom-picking');
    clearHover();
    if (pickBound) {
      document.removeEventListener('mousemove', onPickMove, true);
      document.removeEventListener('click', onPickClick, true);
      document.removeEventListener('keydown', onPickKey, true);
      pickBound = false;
    }
    if (rerender) renderPanel();
  }

  const PANEL_CSS = `
    :host {
      all: initial;
      display: block;
      position: fixed !important;
      top: 16px !important;
      right: 16px !important;
      z-index: 2147483646 !important;
      width: min(480px, calc(100vw - 24px));
      max-height: calc(100vh - 32px);
      color-scheme: light;
    }
    .tb-root {
      display: block; max-height: calc(100vh - 32px); overflow: auto;
      background: #fff; color: #1b1f1a; border: 1px solid #dde3d8;
      border-radius: 12px; box-shadow: 0 12px 32px rgba(27,31,26,.12);
      font: 13px/1.45 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    }
    * { box-sizing: border-box; }
    .tb-hd {
      display: flex; align-items: center; gap: 10px;
      padding: 10px 12px; border-bottom: 1px solid #dde3d8;
      position: sticky; top: 0; background: #fff; z-index: 2;
      cursor: grab; user-select: none; touch-action: none;
    }
    .tb-hd-main { flex: 1; min-width: 0; }
    .tb-hd strong { display: block; color: #1b1f1a; font-size: 15px; font-weight: 700; }
    .tb-hd .tb-badge { display: block; margin-top: 2px; font-size: 12px; color: #5c6658; font-weight: 600; }
    .tb-hd .tb-actions, .tb-hd button, .tb-hd input { cursor: pointer; user-select: auto; }
    .tb-actions { display: flex; flex-wrap: wrap; gap: 6px; flex-shrink: 0; justify-content: flex-end; }
    button, .chip {
      appearance: none; border: 1px solid #dde3d8; background: #fff; color: #1b1f1a;
      border-radius: 8px; padding: 6px 10px; cursor: pointer; font: 12px/1.2 inherit;
    }
    button:hover, .chip:hover { border-color: #3b82f6; }
    .chip.active { border-color: #3b82f6; background: #3b82f6; color: #fff; font-weight: 600; }
    .chip.pick.active { border-color: #d97706; background: #f59e0b; color: #fff; }
    .tb-search {
      display: flex; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #dde3d8;
      background: #f6f7f4; align-items: stretch;
    }
    .tb-search input {
      flex: 1; min-width: 0; border: 1px solid #dde3d8; border-radius: 8px;
      padding: 8px 10px; font: 12px/1.3 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: #1b1f1a; background: #fff;
    }
    .tb-search input:focus { outline: 2px solid rgba(59,130,246,.35); border-color: #3b82f6; }
    .tb-modes {
      display: flex; flex-wrap: wrap; gap: 8px; align-items: center;
      padding: 8px 12px; border-bottom: 1px solid #dde3d8; background: #fff;
    }
    .tb-body { padding: 12px 14px 14px; background: #f6f7f4; }
    .err {
      margin: 0 0 10px; padding: 8px 10px; border-radius: 8px;
      background: #fef2f2; color: #b91c1c; font-size: 12px; word-break: break-word;
    }
    .summary {
      display: grid; grid-template-columns: 1fr 1fr; gap: 6px 12px;
      margin-bottom: 10px; padding: 10px 12px; border-radius: 10px;
      background: #eff6ff; color: #1e40af; font-size: 12px;
    }
    .summary b { color: #1b1f1a; }
    .card {
      background: #fff; border: 1px solid #dde3d8; border-radius: 10px;
      padding: 0; margin: 0 0 8px; overflow: hidden;
    }
    .row {
      display: block; width: 100%; text-align: left; border: 0; background: #fff;
      padding: 10px 12px; cursor: pointer; font: inherit; color: inherit;
      border-bottom: 1px solid #eef2ea;
    }
    .row:last-child { border-bottom: 0; }
    .row:hover { background: #eff6ff; }
    .title { font-weight: 700; color: #1b1f1a; word-break: break-all; }
    .meta {
      margin-top: 3px; color: #5c6658; font-size: 11px; word-break: break-all;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .path {
      margin-top: 4px; color: #64748b; font-size: 10px; word-break: break-all;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .pill {
      display: inline-block; border-radius: 999px; padding: 1px 7px; margin-right: 6px;
      font-size: 10px; font-weight: 700; border: 1px solid #bfdbfe;
      color: #1e3a8a; background: #eff6ff;
    }
    .pill.off { border-color: #e5e7eb; color: #6b7280; background: #f9fafb; }
    .pill.click { border-color: #fcd34d; color: #92400e; background: #fffbeb; }
    .pill.ok { border-color: #bbf7d0; color: #15803d; background: #f0fdf4; }
    .row.active { background: #eff6ff; box-shadow: inset 3px 0 0 #3b82f6; }
    .listeners {
      margin: 0 0 10px; padding: 10px 12px; border-radius: 10px;
      background: #fffbeb; border: 1px solid #fde68a; color: #78350f;
    }
    .listeners h4 {
      margin: 0 0 6px; font-size: 12px; font-weight: 700; color: #1b1f1a;
    }
    .listeners .note {
      margin: 0 0 8px; font-size: 11px; color: #92400e; line-height: 1.4;
    }
    .listeners .hit {
      margin: 0 0 8px; padding: 8px 10px; border-radius: 8px;
      background: #fff; border: 1px solid #fde68a; font-size: 11px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      word-break: break-all;
    }
    .listeners .hit.native { border-color: #93c5fd; background: #f8fbff; }
    .listeners .hit b { color: #1b1f1a; font-family: inherit; }
    .listeners .hit .src {
      display: inline-block; margin-right: 6px; padding: 0 5px; border-radius: 999px;
      font-size: 10px; font-weight: 700; background: #fef3c7; color: #92400e;
    }
    .listeners .hit.native .src { background: #dbeafe; color: #1e40af; }
    .listeners .code {
      display: block; margin: 8px 0 0; padding: 8px 10px;
      max-height: 220px; overflow: auto; white-space: pre;
      background: #0f172a; color: #e2e8f0; border-radius: 8px;
      font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      tab-size: 2;
    }
    .listeners .loading { color: #92400e; font-size: 12px; margin: 0; }
    .hint { color: #5c6658; font-size: 12px; margin: 8px 0 0; }
    .muted { color: #7a8576; padding: 10px 12px; }
  `;

  function getPanelHost() {
    let host = document.getElementById(PANEL_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = PANEL_ID;
      document.documentElement.appendChild(host);
    }
    if (!host.shadowRoot) {
      host.innerHTML = '';
      host.attachShadow({ mode: 'open' });
    }
    applyPanelPos(host);
    return host;
  }

  function renderPanel() {
    const host = getPanelHost();
    const root = host.shadowRoot;
    const total = api.total || 0;
    const items = api.matches || [];
    const badge = state.picking
      ? '点选中… Esc 取消'
      : state.error
        ? '选择器无效'
        : state.selector
          ? `${items.length}${total > items.length ? ` / ${total}` : ''} matches`
          : '输入选择器或点选';

    const list = state.error
      ? `<p class="muted">修正选择器后重试</p>`
      : items.length
        ? items
            .map(
              (item) => `
        <button type="button" class="row${state.selected === item.index ? ' active' : ''}" data-index="${item.index}">
          <div class="title">
            <span class="pill">#${item.index}</span>
            ${item.clickCount ? `<span class="pill ok">click×${item.clickCount}</span>` : '<span class="pill click">click?</span>'}
            ${item.visible ? '' : '<span class="pill off">hidden</span>'}
            ${item.inViewport ? '' : '<span class="pill off">offscreen</span>'}
            ${escapeHtml(item.selector)}
          </div>
          <div class="meta">
            ${item.width}×${item.height} · top ${item.top}px
            ${item.clickSources?.length ? ` · ${escapeHtml(item.clickSources.join(','))}` : ''}
            ${item.attrs ? ` · ${escapeHtml(item.attrs)}` : ''}
            ${item.text ? ` · "${escapeHtml(item.text)}"` : ''}
          </div>
          <div class="path">${escapeHtml(item.path)}</div>
        </button>`
            )
            .join('')
        : `<p class="muted">${state.selector ? '无匹配' : '输入 CSS 选择器，或开「点选」点页面元素'}</p>`;

    const report = state.listenerReport;
    const listenerBlock =
      report && state.selected >= 0
        ? `<div class="listeners">
            <h4>Click 探测 · #${state.selected} ${escapeHtml(report.selector)}</h4>
            <p class="note">${escapeHtml(report.summary.nativeNote || '')}</p>
            ${
              report.summary.nativeStatus === 'loading'
                ? `<p class="loading">正在通过 SnippetBox 拉取原生 getEventListeners…</p>`
                : ''
            }
            ${
              report.hits.length
                ? report.hits
                    .map(
                      (h) => `
              <div class="hit${h.source === 'native' ? ' native' : ''}">
                <span class="src">${escapeHtml(h.source)}</span>
                <b>${escapeHtml(h.type)}</b> · ${escapeHtml(h.where)}
                ${h.where !== 'self' ? ` · ${escapeHtml(h.selector || '')}` : ''}
                ${h.detail ? `<br/>${escapeHtml(h.detail)}` : ''}
                ${
                  h.sourceCode
                    ? `<pre class="code">${escapeHtml(h.sourceCode)}</pre>`
                    : ''
                }
              </div>`
                    )
                    .join('')
                : report.summary.nativeStatus === 'loading'
                  ? ''
                  : `<p class="note" style="margin:0">未探测到 click 相关绑定（含原生）。可能监听在更上层祖先，或关闭 DevTools 后重试 CDP。</p>`
            }
            ${
              report.hints.length
                ? `<p class="note" style="margin-top:8px;margin-bottom:4px">可点线索：</p>` +
                  report.hints
                    .map(
                      (h) =>
                        `<div class="hit"><span class="src">hint</span><b>${escapeHtml(h.type)}</b> · ${escapeHtml(h.detail)}</div>`
                    )
                    .join('')
                : ''
            }
          </div>`
        : '';

    root.innerHTML = `
      <style>${PANEL_CSS}</style>
      <div class="tb-root">
        <div class="tb-hd">
          <div class="tb-hd-main">
            <strong>Find DOM</strong>
            <span class="tb-badge">${escapeHtml(badge)}</span>
          </div>
          <div class="tb-actions">
            <button type="button" data-act="copy">复制</button>
            <button type="button" data-act="hide">关闭</button>
          </div>
        </div>
        <div class="tb-search">
          <input type="text" data-field="selector" spellcheck="false"
            placeholder="CSS 选择器，如 .product-form / #MainContent"
            value="${escapeHtml(state.selector)}" />
          <button type="button" data-act="query">查找</button>
        </div>
        <div class="tb-modes">
          <button type="button" class="chip pick${state.picking ? ' active' : ''}" data-act="pick">
            ${state.picking ? '取消点选' : '点选'}
          </button>
          <button type="button" class="chip${state.showMatches ? ' active' : ''}" data-toggle="showMatches">描边匹配</button>
          <button type="button" data-act="clear">清空</button>
        </div>
        <div class="tb-body">
          ${state.error ? `<div class="err">${escapeHtml(state.error)}</div>` : ''}
          ${
            state.selector && !state.error
              ? `<div class="summary">
                  <div>matches: <b>${total}</b></div>
                  <div>shown: <b>${items.length}</b></div>
                  <div>limit: <b>${state.limit}</b></div>
                  <div>selector: <b>${escapeHtml(state.selector.slice(0, 48))}${state.selector.length > 48 ? '…' : ''}</b></div>
                </div>`
              : ''
          }
          ${listenerBlock}
          <div class="card">${list}</div>
          <p class="hint">点列表项：完整 handler 源码 + 自动 CDP 拉取原生 addEventListener（SnippetBox ≥1.3.0；请先关闭该页 DevTools）。</p>
        </div>
      </div>
    `;

    const input = root.querySelector('input[data-field="selector"]');
    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        api.query(input.value);
      }
    });

    root.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.getAttribute('data-act');
        if (act === 'query') api.query(input?.value ?? state.selector);
        if (act === 'pick') {
          if (state.picking) stopPicking(true);
          else startPicking();
        }
        if (act === 'clear') {
          state.selector = '';
          state.error = '';
          state.selected = -1;
          state.listenerReport = null;
          elements.length = 0;
          api.matches = [];
          api.total = 0;
          api.lastListeners = null;
          clearFlash();
          clearMatchOutlines();
          renderPanel();
        }
        if (act === 'copy') await api.copy();
        if (act === 'hide') api.hide();
      });
    });

    root.querySelectorAll('button[data-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-toggle');
        state[key] = !state[key];
        if (key === 'showMatches') {
          if (state.showMatches) applyMatchOutlines(elements);
          else clearMatchOutlines();
        }
        renderPanel();
      });
    });

    root.querySelectorAll('button.row[data-index]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void scrollTo(Number(btn.getAttribute('data-index')));
      });
    });

    bindPanelDrag(host, root);
    if (!state.picking) input?.focus();
  }

  function logMatches(total, items) {
    console.group(LOG, LOG_STYLE);
    console.log(`匹配 ${total} · 展示 ${items.length} · ${state.selector}`);
    if (items.length) {
      console.table(
        items.map((i) => ({
          i: i.index,
          selector: i.selector,
          clicks: i.clickCount,
          sources: (i.clickSources || []).join(','),
          size: `${i.width}×${i.height}`,
          text: i.text,
        }))
      );
    }
    console.info('定位+探测: __toolbox.findDom.scrollTo(0) / .listeners(0)');
    console.info('点选: __toolbox.findDom.pick()');
    console.groupEnd();
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      console.info(LOG, LOG_STYLE, '已复制到剪贴板');
      return true;
    } catch {
      console.warn(LOG, LOG_STYLE, '剪贴板不可用，改为打印');
      console.log(text);
      return false;
    }
  }

  const api = {
    matches: [],
    total: 0,
    lastListeners: null,
    query(selector) {
      return runQuery(selector ?? state.selector);
    },
    refresh() {
      return runQuery(state.selector);
    },
    scrollTo,
    listeners(index = 0) {
      return inspectListeners(index, { scroll: true, log: true });
    },
    /**
     * @param {Element|number} elOrIndex
     */
    async probe(elOrIndex) {
      if (typeof elOrIndex === 'number') {
        return inspectListeners(elOrIndex, { scroll: true, log: true });
      }
      const el = elOrIndex;
      if (!(el instanceof Element)) {
        console.warn(LOG, LOG_STYLE, 'probe 需要 Element 或匹配列表下标');
        return null;
      }
      const report = probeClickBindings(el, { ancestors: 4 });
      const native = await requestNativeListeners(el, 4);
      if (native?.ok && Array.isArray(native.listeners)) {
        report.hits = [
          ...native.listeners.map((n) => ({
            source: 'native',
            type: n.type,
            where: n.where,
            selector: n.selector,
            detail: n.detail || '',
            sourceCode: n.sourceCode || '',
            handler: null,
          })),
          ...report.hits,
        ];
        report.summary.nativeStatus = 'ok';
        report.summary.nativeNote = `已拉取原生监听（${native.listeners.length}）`;
      } else {
        report.summary.nativeStatus = 'error';
        report.summary.nativeNote = native?.message || native?.error || '原生监听不可用';
      }
      api.lastListeners = report;
      console.group(LOG, LOG_STYLE, 'probe', shortSelector(el));
      console.log(el, report);
      report.hits.forEach((h, i) => {
        if (h.handler) console.log(`handler[${i}]`, h.handler);
        if (h.sourceCode) console.log(`source[${i}]\n${h.sourceCode}`);
      });
      console.groupEnd();
      return report;
    },
    pick() {
      startPicking();
    },
    stopPick() {
      stopPicking(true);
    },
    async copy() {
      const payload = {
        selector: state.selector,
        total: api.total,
        shown: api.matches.length,
        matches: api.matches,
        listeners: state.listenerReport
          ? {
              ...state.listenerReport,
              hits: state.listenerReport.hits.map(({ handler, ...rest }) => rest),
            }
          : null,
      };
      return copyText(JSON.stringify(payload, null, 2));
    },
    hide() {
      stopPicking(false);
      clearFlash();
      clearMatchOutlines();
      document.getElementById(STYLE_ID)?.remove();
      document.getElementById(PANEL_ID)?.remove();
      elements.length = 0;
      api.matches = [];
      api.total = 0;
      api.lastListeners = null;
      state.selected = -1;
      state.listenerReport = null;
    },
    off() {
      api.hide();
    },
  };

  window.__toolbox = window.__toolbox || {};
  window.__toolbox[NS] = api;
  ensureStyles();
  renderPanel();
  console.group(LOG, LOG_STYLE);
  console.log('面板已打开：查找 / 点选；点列表项显示完整源码并自动拉取原生监听');
  console.info(
    'API: __toolbox.findDom.query(sel) / .listeners(i) / .probe(el) / .pick() / .hide()'
  );
  console.info('原生监听依赖 SnippetBox ≥1.3.0（debugger）；拉取时请先关闭该页 DevTools');
  console.groupEnd();
})();
