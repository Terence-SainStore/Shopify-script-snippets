/**
 * =============================================================================
 * 脚本名称：unlock-copy
 * 用途：绕过页面禁止选中 / 复制 / 右键的限制
 * 场景：主题或 App 禁了 copy、user-select:none、杀了右键菜单时，临时解锁方便拷文案
 * 用法：运行后默认开启；面板可关闭
 *   __toolbox.unlockCopy.enable()
 *   __toolbox.unlockCopy.disable()
 *   __toolbox.unlockCopy.copySelection()
 *   __toolbox.unlockCopy.hide()
 * =============================================================================
 */
(function unlockCopy() {
  'use strict';

  const NS = 'unlockCopy';
  const PANEL_ID = 'toolbox-unlock-copy-panel';
  const STYLE_ID = 'toolbox-unlock-copy-style';
  const ROOT_CLASS = 'toolbox-unlock-copy-on';
  const LOG = '%c[Toolbox] unlock-copy';
  const LOG_STYLE = 'color:#3b82f6;font-weight:bold';

  const BLOCKED_EVENTS = ['copy', 'cut', 'paste', 'contextmenu', 'selectstart', 'dragstart'];
  const INLINE_ATTRS = [
    'oncopy',
    'oncut',
    'onpaste',
    'oncontextmenu',
    'onselectstart',
    'ondragstart',
  ];

  const panelPos = { left: null, top: null };
  let enabled = false;
  let bound = false;
  let clearedInline = 0;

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

  function isToolboxEvent(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    if (path.some((n) => n && n.id === PANEL_ID)) return true;
    const t = event.target;
    if (t && typeof t.closest === 'function' && t.closest(`#${PANEL_ID}`)) return true;
    return false;
  }

  function ensurePageStyle() {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      document.documentElement.appendChild(style);
    }
    style.textContent = `
      html.${ROOT_CLASS},
      html.${ROOT_CLASS} body,
      html.${ROOT_CLASS} body * {
        user-select: text !important;
        -webkit-user-select: text !important;
        -moz-user-select: text !important;
        -ms-user-select: text !important;
      }
      html.${ROOT_CLASS} ::selection {
        background: rgba(37, 99, 235, 0.28) !important;
        color: inherit !important;
      }
      #${PANEL_ID}, #${PANEL_ID} * {
        user-select: auto !important;
        -webkit-user-select: auto !important;
      }
    `;
  }

  function clearInlineHandlers() {
    let count = 0;
    const roots = [document.documentElement, document.body].filter(Boolean);

    // 常见挂载点先清
    for (const node of [window, document, ...roots]) {
      for (const attr of INLINE_ATTRS) {
        try {
          if (node === window || node === document) {
            if (typeof node[attr] === 'function' || node[attr] === null) {
              if (node[attr]) count += 1;
              node[attr] = null;
            }
          } else if (node && node.hasAttribute?.(attr)) {
            node.removeAttribute(attr);
            count += 1;
          } else if (node && attr in node) {
            try {
              if (node[attr]) count += 1;
              node[attr] = null;
            } catch (_) {}
          }
        } catch (_) {}
      }
    }

    // 扫带 inline handler 的元素
    const selector = INLINE_ATTRS.map((a) => `[${a}]`).join(',');
    document.querySelectorAll(selector).forEach((el) => {
      if (el.id === PANEL_ID || el.closest?.(`#${PANEL_ID}`)) return;
      INLINE_ATTRS.forEach((attr) => {
        if (el.hasAttribute(attr)) {
          el.removeAttribute(attr);
          count += 1;
        }
      });
    });

    clearedInline = count;
    return count;
  }

  function selectedText() {
    const sel = document.getSelection();
    return (sel && String(sel)) || '';
  }

  function onBlockedEvent(event) {
    if (!enabled) return;
    if (isToolboxEvent(event)) return;

    // 打断页面监听，避免它们 preventDefault
    event.stopPropagation();
    event.stopImmediatePropagation();

    // copy/cut：自己写入剪贴板，彻底绕过页面禁复制
    if (event.type === 'copy' || event.type === 'cut') {
      const text = selectedText();
      if (text && event.clipboardData) {
        try {
          event.clipboardData.setData('text/plain', text);
          event.preventDefault();
        } catch (_) {}
      }
      return;
    }

    // contextmenu / selectstart / dragstart：不要 preventDefault，恢复浏览器默认
  }

  async function copySelection() {
    const text = selectedText();
    if (!text) {
      console.warn(LOG, LOG_STYLE, '当前没有选中文本');
      return false;
    }
    try {
      await navigator.clipboard.writeText(text);
      console.info(LOG, LOG_STYLE, `已复制 ${text.length} 字符`);
      return true;
    } catch {
      console.warn(LOG, LOG_STYLE, 'clipboard API 失败，文本如下：');
      console.log(text);
      return false;
    }
  }

  function bindGuards() {
    if (bound) return;
    const opts = { capture: true, passive: false };
    BLOCKED_EVENTS.forEach((type) => {
      window.addEventListener(type, onBlockedEvent, opts);
      document.addEventListener(type, onBlockedEvent, opts);
    });
    bound = true;
  }

  function unbindGuards() {
    if (!bound) return;
    const opts = { capture: true, passive: false };
    BLOCKED_EVENTS.forEach((type) => {
      window.removeEventListener(type, onBlockedEvent, opts);
      document.removeEventListener(type, onBlockedEvent, opts);
    });
    bound = false;
  }

  function enable() {
    ensurePageStyle();
    document.documentElement.classList.add(ROOT_CLASS);
    clearInlineHandlers();
    bindGuards();
    enabled = true;
    renderPanel();
    console.group(LOG, LOG_STYLE);
    console.log('已解锁选中 / 复制 / 右键');
    console.log('清除 inline handler:', clearedInline);
    console.info('手动复制选区: __toolbox.unlockCopy.copySelection()');
    console.groupEnd();
  }

  function disable() {
    unbindGuards();
    document.documentElement.classList.remove(ROOT_CLASS);
    document.getElementById(STYLE_ID)?.remove();
    enabled = false;
    renderPanel();
    console.info(LOG, LOG_STYLE, '已关闭解锁（刷新页面可彻底恢复站点原逻辑）');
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
      width: min(380px, calc(100vw - 24px));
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
            <strong>Unlock Copy</strong>
            <span class="tb-badge${enabled ? ' on' : ''}">${enabled ? 'ON · 可选中可复制' : 'OFF'}</span>
          </div>
          <div class="tb-actions">
            <button type="button" class="${enabled ? '' : 'primary'}" data-act="toggle">${enabled ? '关闭' : '开启'}</button>
            <button type="button" data-act="copy">复制选区</button>
            <button type="button" data-act="hide">关闭面板</button>
          </div>
        </div>
        <div class="tb-body">
          <div class="card">
            <div class="row"><span class="k">status</span><span class="v${enabled ? ' on' : ''}">${enabled ? 'unlocked' : 'off'}</span></div>
            <div class="row"><span class="k">user-select</span><span class="v">${enabled ? 'force text' : '-'}</span></div>
            <div class="row"><span class="k">inline cleared</span><span class="v">${clearedInline}</span></div>
            <div class="row"><span class="k">guards</span><span class="v">${BLOCKED_EVENTS.join(', ')}</span></div>
          </div>
          <div class="card">
            <p class="hint">强制可选中；拦截 copy/cut/右键/selectstart，并由脚本写入剪贴板。若仍失败，先选中文字再点「复制选区」。刷新页面恢复站点限制。</p>
          </div>
        </div>
      </div>
    `;

    root.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.getAttribute('data-act');
        if (act === 'toggle') toggle();
        if (act === 'copy') await copySelection();
        if (act === 'hide') api.hide();
      });
    });
    bindPanelDrag(host, root);
  }

  const api = {
    enable,
    disable,
    toggle,
    copySelection,
    get enabled() {
      return enabled;
    },
    hide() {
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
