/**
 * =============================================================================
 * 脚本名称：design-mode
 * 用途：一键开启 document.designMode，并拦截链接跳转 / 点击冒泡
 * 场景：快速在前台改文案做视觉稿、截图前微调文案位置
 * 用法：运行后默认开启；面板可关闭 / 再开
 *   __toolbox.designMode.enable()
 *   __toolbox.designMode.disable()
 *   __toolbox.designMode.toggle()
 *   __toolbox.designMode.hide()
 * =============================================================================
 */
(function designModeTool() {
  'use strict';

  const NS = 'designMode';
  const PANEL_ID = 'toolbox-design-mode-panel';
  const STYLE_ID = 'toolbox-design-mode-style';
  const RING_ID = 'toolbox-design-mode-ring';
  const ROOT_CLASS = 'toolbox-design-mode-on';
  const FOCUS_CLASS = 'toolbox-design-mode-focus';
  const LOG = '%c[Toolbox] design-mode';
  const LOG_STYLE = 'color:#3b82f6;font-weight:bold';

  const panelPos = { left: null, top: null };
  let enabled = false;
  let bound = false;
  let focusEl = null;
  let focusRaf = 0;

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

  const INTERACTIVE_SEL =
    'a[href], button, summary, label, input, select, textarea, option, [role="button"], [role="link"], [role="menuitem"], [onclick], [data-action], [data-toggle], [data-open], [data-close]';

  function isToolboxEvent(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    if (path.some((n) => n && n.id === PANEL_ID)) return true;
    const t = event.target;
    if (t && typeof t.closest === 'function' && t.closest(`#${PANEL_ID}`)) return true;
    return false;
  }

  function eventElement(event) {
    const t = event.target;
    if (t instanceof Element) return t;
    if (t && t.parentElement) return t.parentElement;
    return null;
  }

  function closestInteractive(el) {
    if (!el || typeof el.closest !== 'function') return null;
    return el.closest(INTERACTIVE_SEL);
  }

  // 捕获阶段统一拦事件：打断主题监听，但保留文字选区 / 光标
  function onGuardEvent(event) {
    if (!enabled) return;
    if (isToolboxEvent(event)) return;

    const type = event.type;

    // 打断向目标冒泡的主题/App 监听（不 preventDefault，避免选不中字）
    event.stopPropagation();

    // 点击类：阻止跳转、提交、按钮默认行为，并掐掉同节点后续监听
    if (type === 'click' || type === 'auxclick' || type === 'dblclick' || type === 'submit') {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }

    // 对控件再加一层 immediate，降低 mousedown 打开菜单/轮播的概率；仍不 preventDefault
    if (
      type === 'pointerdown' ||
      type === 'mousedown' ||
      type === 'touchstart' ||
      type === 'pointerup' ||
      type === 'mouseup' ||
      type === 'touchend'
    ) {
      if (closestInteractive(eventElement(event))) {
        event.stopImmediatePropagation();
      }
    }
  }

  function ensurePageStyle() {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      document.documentElement.appendChild(style);
    }
    style.textContent = `
      html.${ROOT_CLASS} {
        caret-color: #2563eb !important;
        cursor: text !important;
      }
      html.${ROOT_CLASS} body,
      html.${ROOT_CLASS} body * {
        user-select: text !important;
        -webkit-user-select: text !important;
      }
      html.${ROOT_CLASS} a,
      html.${ROOT_CLASS} button,
      html.${ROOT_CLASS} [role="button"],
      html.${ROOT_CLASS} label,
      html.${ROOT_CLASS} summary {
        cursor: text !important;
      }
      /* 透明全屏遮罩常见于抽屉/弹层：开启后允许点穿到文字 */
      html.${ROOT_CLASS} body [aria-hidden="true"],
      html.${ROOT_CLASS} body .modal-overlay,
      html.${ROOT_CLASS} body .Drawer__Overlay,
      html.${ROOT_CLASS} body .drawer__overlay,
      html.${ROOT_CLASS} body .Overlay,
      html.${ROOT_CLASS} body [data-overlay] {
        pointer-events: none !important;
      }
      html.${ROOT_CLASS} ::selection {
        background: rgba(37, 99, 235, 0.28) !important;
        color: inherit !important;
      }
      html.${ROOT_CLASS} ::-moz-selection {
        background: rgba(37, 99, 235, 0.28) !important;
        color: inherit !important;
      }
      html.${ROOT_CLASS} .${FOCUS_CLASS} {
        outline: 2px solid #2563eb !important;
        outline-offset: 3px !important;
        box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.18) !important;
      }
      #${RING_ID} {
        position: fixed !important;
        z-index: 2147483645 !important;
        pointer-events: none !important;
        border: 2px solid #2563eb !important;
        border-radius: 4px !important;
        box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.16), 0 8px 24px rgba(37, 99, 235, 0.12) !important;
        background: rgba(37, 99, 235, 0.04) !important;
        display: none !important;
        transition: top .05s linear, left .05s linear, width .05s linear, height .05s linear;
      }
      #${RING_ID}[data-on="1"] { display: block !important; }
      #${PANEL_ID}, #${PANEL_ID} * {
        user-select: auto !important;
        -webkit-user-select: auto !important;
        cursor: auto !important;
      }
    `;
  }

  function getRing() {
    let ring = document.getElementById(RING_ID);
    if (!ring) {
      ring = document.createElement('div');
      ring.id = RING_ID;
      document.documentElement.appendChild(ring);
    }
    return ring;
  }

  function clearFocusMark() {
    if (focusEl) {
      focusEl.classList.remove(FOCUS_CLASS);
      focusEl = null;
    }
    const ring = document.getElementById(RING_ID);
    if (ring) ring.dataset.on = '0';
  }

  function resolveFocusTarget() {
    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0) return null;

    let node = sel.focusNode || sel.anchorNode;
    if (!node) return null;
    if (node.nodeType === Node.TEXT_NODE) node = node.parentElement;
    if (!(node instanceof Element)) return null;
    if (node.id === PANEL_ID || node.id === RING_ID || node.closest?.(`#${PANEL_ID}`)) return null;

    // 优先落到有尺寸的块级 / 文本容器，避免只框到细碎 span
    let el = node;
    for (let i = 0; i < 6 && el && el !== document.body; i += 1) {
      const rect = el.getBoundingClientRect();
      if (rect.width >= 8 && rect.height >= 8) break;
      el = el.parentElement;
    }
    if (!el || el === document.documentElement || el === document.body) return node;
    return el;
  }

  function syncFocusHint() {
    if (!enabled) return;
    const el = resolveFocusTarget();
    const ring = getRing();

    if (!el) {
      clearFocusMark();
      return;
    }

    if (focusEl !== el) {
      focusEl?.classList.remove(FOCUS_CLASS);
      focusEl = el;
      focusEl.classList.add(FOCUS_CLASS);
    }

    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) {
      ring.dataset.on = '0';
      return;
    }

    const pad = 4;
    ring.style.top = `${Math.round(rect.top - pad)}px`;
    ring.style.left = `${Math.round(rect.left - pad)}px`;
    ring.style.width = `${Math.round(rect.width + pad * 2)}px`;
    ring.style.height = `${Math.round(rect.height + pad * 2)}px`;
    ring.dataset.on = '1';
  }

  function scheduleFocusHint() {
    if (focusRaf) return;
    focusRaf = requestAnimationFrame(() => {
      focusRaf = 0;
      syncFocusHint();
    });
  }

  const GUARD_EVENTS = [
    'click',
    'auxclick',
    'dblclick',
    'submit',
    'pointerdown',
    'pointerup',
    'mousedown',
    'mouseup',
    'touchstart',
    'touchend',
  ];

  function onPointerUpHint(event) {
    if (!enabled) return;
    if (isToolboxEvent(event)) return;
    scheduleFocusHint();
  }

  function bindGuards() {
    if (bound) return;
    const opts = { capture: true, passive: false };
    // 只挂 window 捕获，尽早打断；同事件勿重复绑定
    GUARD_EVENTS.forEach((type) => {
      window.addEventListener(type, onGuardEvent, opts);
    });
    document.addEventListener('selectionchange', scheduleFocusHint);
    document.addEventListener('mouseup', onPointerUpHint, true);
    document.addEventListener('keyup', scheduleFocusHint, true);
    window.addEventListener('scroll', scheduleFocusHint, true);
    window.addEventListener('resize', scheduleFocusHint);
    bound = true;
  }

  function unbindGuards() {
    if (!bound) return;
    const opts = { capture: true, passive: false };
    GUARD_EVENTS.forEach((type) => {
      window.removeEventListener(type, onGuardEvent, opts);
    });
    document.removeEventListener('selectionchange', scheduleFocusHint);
    document.removeEventListener('mouseup', onPointerUpHint, true);
    document.removeEventListener('keyup', scheduleFocusHint, true);
    window.removeEventListener('scroll', scheduleFocusHint, true);
    window.removeEventListener('resize', scheduleFocusHint);
    if (focusRaf) {
      cancelAnimationFrame(focusRaf);
      focusRaf = 0;
    }
    bound = false;
  }

  function enable() {
    ensurePageStyle();
    document.documentElement.classList.add(ROOT_CLASS);
    bindGuards();
    document.designMode = 'on';
    enabled = true;
    scheduleFocusHint();
    renderPanel();
    console.group(LOG, LOG_STYLE);
    console.log('designMode = on');
    console.log('已强制可选中文字，并拦截 click / pointer / touch（控件会 preventDefault）');
    console.info('关闭: __toolbox.designMode.disable()');
    console.groupEnd();
  }

  function disable() {
    document.designMode = 'off';
    unbindGuards();
    clearFocusMark();
    document.documentElement.classList.remove(ROOT_CLASS);
    document.getElementById(RING_ID)?.remove();
    document.getElementById(STYLE_ID)?.remove();
    enabled = false;
    renderPanel();
    console.info(LOG, LOG_STYLE, 'designMode = off，已移除点击拦截与焦点提示');
  }

  function toggle() {
    if (enabled) disable();
    else enable();
    return enabled;
  }

  const PANEL_CSS = `
    :host {
      all: initial;
      display: block;
      position: fixed !important;
      top: 16px !important;
      right: 16px !important;
      z-index: 2147483646 !important;
      width: min(360px, calc(100vw - 24px));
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
    .tb-hd .tb-badge { display: block; margin-top: 2px; font-size: 12px; font-weight: 600; color: #5c6658; }
    .tb-hd .tb-badge.on { color: #15803d; }
    .tb-hd .tb-actions, .tb-hd button { cursor: pointer; user-select: auto; }
    .tb-actions { display: flex; flex-wrap: wrap; gap: 6px; flex-shrink: 0; justify-content: flex-end; }
    button {
      appearance: none; border: 1px solid #dde3d8; background: #fff; color: #1b1f1a;
      border-radius: 8px; padding: 6px 10px; cursor: pointer; font: 12px/1.2 inherit;
    }
    button:hover { border-color: #3b82f6; }
    button.primary { border-color: #3b82f6; background: #3b82f6; color: #fff; font-weight: 600; }
    .tb-body { padding: 12px 14px 14px; background: #f6f7f4; }
    .card {
      background: #fff; border: 1px solid #dde3d8; border-radius: 10px;
      padding: 10px 12px; margin: 0 0 10px;
    }
    .row {
      display: flex; justify-content: space-between; gap: 8px;
      padding: 4px 0; border-bottom: 1px solid #eef2ea;
      font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .row:last-child { border-bottom: 0; }
    .k { color: #5c6658; }
    .v { color: #1b1f1a; font-weight: 600; text-align: right; }
    .v.on { color: #15803d; }
    .hint { color: #5c6658; font-size: 12px; margin: 0; }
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
    root.innerHTML = `
      <style>${PANEL_CSS}</style>
      <div class="tb-root">
        <div class="tb-hd">
          <div class="tb-hd-main">
            <strong>Design Mode</strong>
            <span class="tb-badge${enabled ? ' on' : ''}">${enabled ? 'ON · 可直接编辑页面' : 'OFF'}</span>
          </div>
          <div class="tb-actions">
            <button type="button" class="${enabled ? '' : 'primary'}" data-act="toggle">${enabled ? '关闭' : '开启'}</button>
            <button type="button" data-act="hide">关闭面板</button>
          </div>
        </div>
        <div class="tb-body">
          <div class="card">
            <div class="row"><span class="k">document.designMode</span><span class="v${enabled ? ' on' : ''}">${enabled ? 'on' : 'off'}</span></div>
            <div class="row"><span class="k">user-select</span><span class="v">${enabled ? 'force text' : 'off'}</span></div>
            <div class="row"><span class="k">event guard</span><span class="v">${enabled ? 'capture' : 'off'}</span></div>
            <div class="row"><span class="k">focus ring</span><span class="v">${enabled ? 'on' : 'off'}</span></div>
          </div>
          <div class="card">
            <p class="hint">已强制可选中；click 会阻止跳转/按钮默认行为。若仍有菜单点得开，多半是页面在更早的捕获阶段就监听了（刷新可恢复）。</p>
          </div>
        </div>
      </div>
    `;

    root.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.getAttribute('data-act');
        if (act === 'toggle') toggle();
        if (act === 'hide') api.hide();
      });
    });
    bindPanelDrag(host, root);
  }

  const api = {
    enable,
    disable,
    toggle,
    get enabled() {
      return enabled;
    },
    hide() {
      // 关闭面板时一并关掉 designMode，避免页面卡在可编辑态
      disable();
      document.getElementById(PANEL_ID)?.remove();
    },
    off() {
      api.hide();
    },
  };

  window.__toolbox = window.__toolbox || {};
  window.__toolbox[NS] = api;
  enable();
})();
