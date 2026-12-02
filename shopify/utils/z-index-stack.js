/**
 * =============================================================================
 * 脚本名称：z-index-stack
 * 用途：列出高 z-index 层叠元素，点击定位高亮；可选在页面上贴 z-index 标签
 * 场景：弹层/粘性头/第三方 app 挡住点击、遮罩关不掉、层叠顺序错乱
 * 用法：任意页面运行；默认扫 position≠static 且 z-index≠auto
 *   __toolbox.zIndexStack.refresh()
 *   __toolbox.zIndexStack.scrollTo(0)
 *   __toolbox.zIndexStack.toggleLabels()
 *   __toolbox.zIndexStack.hide()
 *   __toolbox.zIndexStack.report
 * =============================================================================
 */
(function zIndexStack() {
  'use strict';

  const NS = 'zIndexStack';
  const PANEL_ID = 'toolbox-z-index-stack-panel';
  const STYLE_ID = 'toolbox-z-index-stack-style';
  const LABEL_CLASS = 'toolbox-z-index-label';
  const FLASH_CLASS = 'toolbox-z-index-flash';
  const LOG = '%c[Toolbox] z-index-stack';
  const LOG_STYLE = 'color:#3b82f6;font-weight:bold';

  const panelPos = { left: null, top: null };
  const elements = [];
  const labelNodes = [];
  let labelListening = false;
  let labelRaf = 0;

  const state = {
    minZ: 1,
    onlyPositioned: true,
    onlyVisible: true,
    labels: false,
    limit: 80,
  };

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

  function shortSelector(el) {
    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : '';
    const cls = [...el.classList]
      .filter((c) => !c.startsWith('toolbox-z-index'))
      .slice(0, 3)
      .map((c) => `.${c}`)
      .join('');
    const sel = `${tag}${id}${cls}`;
    return sel.length > 72 ? `${sel.slice(0, 69)}…` : sel;
  }

  function isOurUi(el) {
    if (!el || el.nodeType !== 1) return true;
    if (el.id === PANEL_ID || el.id === STYLE_ID) return true;
    if (el.classList?.contains(LABEL_CLASS)) return true;
    if (el.closest?.(`#${PANEL_ID}`)) return true;
    return false;
  }

  function createsStackingContext(cs) {
    if (cs.zIndex !== 'auto' && cs.position !== 'static') return true;
    if (cs.position === 'fixed' || cs.position === 'sticky') return true;
    if (Number(cs.opacity) < 1) return true;
    if (cs.transform !== 'none') return true;
    if (cs.filter !== 'none') return true;
    if (cs.perspective !== 'none') return true;
    if (cs.isolation === 'isolate') return true;
    if (cs.willChange && cs.willChange !== 'auto') return true;
    if (cs.mixBlendMode && cs.mixBlendMode !== 'normal') return true;
    return false;
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .${FLASH_CLASS} {
        outline: 3px solid #ea580c !important;
        outline-offset: 2px !important;
        box-shadow: 0 0 0 4px rgba(234, 88, 12, 0.18) !important;
      }
      .${LABEL_CLASS} {
        position: fixed !important;
        z-index: 2147483645 !important;
        pointer-events: none !important;
        transform: translate(-50%, -100%) !important;
        margin-top: -4px !important;
        background: #ea580c !important;
        color: #fff !important;
        font: 700 10px/1.2 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important;
        padding: 3px 6px !important;
        border-radius: 4px !important;
        white-space: nowrap !important;
        box-shadow: 0 2px 8px rgba(27,31,26,.2) !important;
        will-change: left, top, opacity !important;
      }
      .${LABEL_CLASS}[data-off="1"] { opacity: 0 !important; visibility: hidden !important; }
    `;
    document.documentElement.appendChild(style);
  }

  function stopLabelTracking() {
    if (!labelListening) return;
    labelListening = false;
    window.removeEventListener('scroll', scheduleLabelSync, true);
    window.removeEventListener('resize', scheduleLabelSync);
    window.visualViewport?.removeEventListener('resize', scheduleLabelSync);
    window.visualViewport?.removeEventListener('scroll', scheduleLabelSync);
    if (labelRaf) {
      cancelAnimationFrame(labelRaf);
      labelRaf = 0;
    }
  }

  function startLabelTracking() {
    if (labelListening) return;
    labelListening = true;
    window.addEventListener('scroll', scheduleLabelSync, true);
    window.addEventListener('resize', scheduleLabelSync);
    window.visualViewport?.addEventListener('resize', scheduleLabelSync);
    window.visualViewport?.addEventListener('scroll', scheduleLabelSync);
  }

  function scheduleLabelSync() {
    if (labelRaf) return;
    labelRaf = requestAnimationFrame(() => {
      labelRaf = 0;
      syncLabelPositions();
    });
  }

  function placeLabel(label, el) {
    if (!label || !el || !document.contains(el)) {
      if (label) label.dataset.off = '1';
      return;
    }
    const rect = el.getBoundingClientRect();
    const off =
      rect.width < 2 ||
      rect.height < 2 ||
      rect.bottom < 0 ||
      rect.right < 0 ||
      rect.top > window.innerHeight ||
      rect.left > window.innerWidth;
    label.dataset.off = off ? '1' : '0';
    if (off) return;
    const x = Math.min(Math.max(rect.left + Math.min(rect.width, 40), 8), window.innerWidth - 8);
    const y = Math.min(Math.max(rect.top, 12), window.innerHeight - 8);
    label.style.left = `${Math.round(x)}px`;
    label.style.top = `${Math.round(y)}px`;
  }

  function syncLabelPositions() {
    if (!state.labels || !labelNodes.length) return;
    labelNodes.forEach(({ label, index }) => {
      placeLabel(label, elements[index]);
    });
  }

  function clearLabels() {
    stopLabelTracking();
    labelNodes.length = 0;
    document.querySelectorAll(`.${LABEL_CLASS}`).forEach((n) => n.remove());
  }

  function clearFlash() {
    document.querySelectorAll(`.${FLASH_CLASS}`).forEach((el) => {
      el.classList.remove(FLASH_CLASS);
    });
  }

  function collect() {
    elements.length = 0;
    const all = document.querySelectorAll('body *');
    const rows = [];

    all.forEach((el) => {
      if (isOurUi(el)) return;
      const cs = getComputedStyle(el);
      if (state.onlyPositioned && cs.position === 'static' && cs.zIndex === 'auto') return;

      const zRaw = cs.zIndex;
      if (zRaw === 'auto') return;
      const z = Number(zRaw);
      if (!Number.isFinite(z) || z < state.minZ) return;

      const rect = el.getBoundingClientRect();
      if (state.onlyVisible) {
        if (rect.width < 2 || rect.height < 2) return;
        if (cs.display === 'none' || cs.visibility === 'hidden') return;
        if (Number(cs.opacity) === 0) return;
      }

      const item = {
        el,
        z,
        position: cs.position,
        display: cs.display,
        opacity: cs.opacity,
        pointerEvents: cs.pointerEvents,
        stacking: createsStackingContext(cs),
        selector: shortSelector(el),
        top: Math.round(rect.top + window.scrollY),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        inViewport:
          rect.bottom > 0 &&
          rect.right > 0 &&
          rect.top < window.innerHeight &&
          rect.left < window.innerWidth,
      };
      rows.push(item);
    });

    rows.sort((a, b) => b.z - a.z || a.top - b.top);
    const limited = rows.slice(0, state.limit);
    limited.forEach((item, index) => {
      item.index = index;
      elements.push(item.el);
    });

    return {
      total: rows.length,
      shown: limited.length,
      minZ: state.minZ,
      onlyPositioned: state.onlyPositioned,
      onlyVisible: state.onlyVisible,
      maxZ: limited[0]?.z ?? 0,
      items: limited.map(({ el, ...rest }) => rest),
    };
  }

  function renderLabels(report) {
    clearLabels();
    if (!state.labels) return;
    ensureStyles();
    report.items.forEach((item) => {
      const el = elements[item.index];
      if (!el || !document.contains(el)) return;
      const label = document.createElement('div');
      label.className = LABEL_CLASS;
      label.textContent = `z=${item.z} ${item.position}`;
      label.dataset.index = String(item.index);
      document.documentElement.appendChild(label);
      labelNodes.push({ label, index: item.index });
      placeLabel(label, el);
    });
    startLabelTracking();
  }

  function scrollTo(index) {
    ensureStyles();
    const item = api.report?.items?.[index];
    const el = elements[index];
    if (!el || !document.contains(el)) {
      console.warn(LOG, LOG_STYLE, '元素已不在 DOM:', index);
      return null;
    }
    clearFlash();
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add(FLASH_CLASS);
    setTimeout(() => el.classList.remove(FLASH_CLASS), 2500);
    console.log(LOG, LOG_STYLE, `z=${item?.z}`, item?.selector, el);
    return el;
  }

  const PANEL_CSS = `
    :host {
      all: initial;
      display: block;
      position: fixed !important;
      top: 16px !important;
      right: 16px !important;
      z-index: 2147483646 !important;
      width: min(460px, calc(100vw - 24px));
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
    .tb-modes {
      display: flex; flex-wrap: wrap; gap: 8px; align-items: center;
      padding: 10px 14px; border-bottom: 1px solid #dde3d8; background: #f6f7f4;
    }
    .tb-modes label {
      display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #5c6658;
    }
    .tb-modes input[type="number"] {
      width: 64px; border: 1px solid #dde3d8; border-radius: 8px; padding: 5px 8px;
      font: 12px/1.2 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: #1b1f1a; background: #fff;
    }
    .tb-body { padding: 12px 14px 14px; background: #f6f7f4; }
    .summary {
      display: grid; grid-template-columns: 1fr 1fr; gap: 6px 12px;
      margin-bottom: 10px; padding: 10px 12px; border-radius: 10px;
      background: #fff7ed; color: #9a3412; font-size: 12px;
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
    .row:hover { background: #fff7ed; }
    .title { font-weight: 700; color: #1b1f1a; }
    .meta {
      margin-top: 3px; color: #5c6658; font-size: 11px; word-break: break-all;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .pill {
      display: inline-block; border-radius: 999px; padding: 1px 7px; margin-right: 6px;
      font-size: 10px; font-weight: 700; border: 1px solid #fdba74;
      color: #c2410c; background: #fff7ed;
    }
    .pill.pos { border-color: #bfdbfe; color: #1e3a8a; background: #eff6ff; }
    .pill.ctx { border-color: #bbf7d0; color: #15803d; background: #f0fdf4; }
    .pill.pe { border-color: #fecaca; color: #b42318; background: #fef3f2; }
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

  function renderPanel(report) {
    const host = getPanelHost();
    const root = host.shadowRoot;
    const list = report.items.length
      ? report.items
          .map(
            (item) => `
        <button type="button" class="row" data-index="${item.index}">
          <div class="title">
            <span class="pill">z=${item.z}</span>
            <span class="pill pos">${escapeHtml(item.position)}</span>
            ${item.stacking ? '<span class="pill ctx">stacking</span>' : ''}
            ${item.pointerEvents === 'none' ? '<span class="pill pe">pe:none</span>' : ''}
            ${escapeHtml(item.selector)}
          </div>
          <div class="meta">${item.width}×${item.height} · top ${item.top}px · opacity ${item.opacity}${item.inViewport ? '' : ' · offscreen'}</div>
        </button>`
          )
          .join('')
      : `<p class="muted">未找到符合条件的层叠元素</p>`;

    root.innerHTML = `
      <style>${PANEL_CSS}</style>
      <div class="tb-root">
        <div class="tb-hd">
          <div class="tb-hd-main">
            <strong>Z-Index Stack</strong>
            <span class="tb-badge">${report.shown} / ${report.total} · max ${report.maxZ}</span>
          </div>
          <div class="tb-actions">
            <button type="button" data-act="labels">${state.labels ? '隐藏标签' : '贴标签'}</button>
            <button type="button" data-act="refresh">刷新</button>
            <button type="button" data-act="copy">复制</button>
            <button type="button" data-act="hide">关闭</button>
          </div>
        </div>
        <div class="tb-modes">
          <label>min z <input type="number" data-field="minZ" value="${state.minZ}" min="0" step="1" /></label>
          <button type="button" class="chip${state.onlyVisible ? ' active' : ''}" data-toggle="onlyVisible">仅可见</button>
          <button type="button" class="chip${state.onlyPositioned ? ' active' : ''}" data-toggle="onlyPositioned">跳过 static+auto</button>
        </div>
        <div class="tb-body">
          <div class="summary">
            <div>shown: <b>${report.shown}</b></div>
            <div>total matched: <b>${report.total}</b></div>
            <div>max z-index: <b>${report.maxZ}</b></div>
            <div>min filter: <b>${report.minZ}</b></div>
          </div>
          <div class="card">${list}</div>
          <p class="hint">按 z-index 降序。橙色描边 = 当前定位项；「贴标签」在页面上标出 z 值。本面板 z-index 为最大，不会进列表。</p>
        </div>
      </div>
    `;

    root.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.getAttribute('data-act');
        if (act === 'refresh') api.refresh();
        if (act === 'copy') await api.copy();
        if (act === 'labels') api.toggleLabels();
        if (act === 'hide') api.hide();
      });
    });

    root.querySelectorAll('button[data-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-toggle');
        state[key] = !state[key];
        api.refresh();
      });
    });

    const minInput = root.querySelector('input[data-field="minZ"]');
    minInput?.addEventListener('change', () => {
      const n = Number(minInput.value);
      state.minZ = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 1;
      api.refresh();
    });

    root.querySelectorAll('button.row[data-index]').forEach((btn) => {
      btn.addEventListener('click', () => {
        scrollTo(Number(btn.getAttribute('data-index')));
      });
    });
    bindPanelDrag(host, root);
  }

  function logReport(report) {
    console.group(LOG, LOG_STYLE);
    console.log(`展示 ${report.shown}/${report.total} · max z=${report.maxZ}`);
    if (report.items.length) {
      console.table(
        report.items.map((i) => ({
          z: i.z,
          position: i.position,
          stacking: i.stacking,
          pe: i.pointerEvents,
          selector: i.selector,
          size: `${i.width}×${i.height}`,
        }))
      );
    }
    console.info('定位: __toolbox.zIndexStack.scrollTo(0)');
    console.groupEnd();
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      console.info(LOG, LOG_STYLE, '已复制到剪贴板');
      return true;
    } catch {
      console.warn(LOG, LOG_STYLE, '剪贴板不可用，改为打印 JSON');
      console.log(text);
      return false;
    }
  }

  const api = {
    report: null,
    refresh() {
      clearFlash();
      const report = collect();
      api.report = report;
      renderPanel(report);
      renderLabels(report);
      logReport(report);
      return report;
    },
    scrollTo,
    toggleLabels() {
      state.labels = !state.labels;
      if (!api.report) api.refresh();
      else {
        renderLabels(api.report);
        renderPanel(api.report);
      }
      console.info(LOG, LOG_STYLE, state.labels ? '已贴 z-index 标签' : '已隐藏标签');
      return state.labels;
    },
    async copy() {
      const report = api.report || api.refresh();
      return copyText(JSON.stringify(report, null, 2));
    },
    hide() {
      clearFlash();
      clearLabels();
      document.getElementById(STYLE_ID)?.remove();
      document.getElementById(PANEL_ID)?.remove();
      elements.length = 0;
      api.report = null;
    },
    off() {
      api.hide();
    },
  };

  window.__toolbox = window.__toolbox || {};
  window.__toolbox[NS] = api;
  api.refresh();
})();
