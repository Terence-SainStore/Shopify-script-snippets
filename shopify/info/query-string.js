/**
 * =============================================================================
 * 脚本名称：query-string
 * 用途：可视化当前页 URL 的 query string（含重复 key、空值、hash）
 * 场景：核对 UTM / discount / variant / preview 等参数；复制或改写后再跳转
 * 用法：任意页面运行；支持增删改参数后「应用到地址栏」
 *   __toolbox.queryString.refresh()
 *   __toolbox.queryString.copy()
 *   __toolbox.queryString.apply()
 *   __toolbox.queryString.hide()
 *   __toolbox.queryString.report
 * =============================================================================
 */
(function queryString() {
  'use strict';

  const NS = 'queryString';
  const PANEL_ID = 'toolbox-query-string-panel';
  const LOG = '%c[Toolbox] query-string';
  const LOG_STYLE = 'color:#3b82f6;font-weight:bold';

  const panelPos = { left: null, top: null };
  let listening = false;

  /** @type {{ key: string, value: string }[]} */
  let draftPairs = [];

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

  function parseSearch(search) {
    const raw = String(search || '');
    const qs = raw.startsWith('?') ? raw.slice(1) : raw;
    const pairs = [];
    if (!qs) return pairs;
    for (const part of qs.split('&')) {
      if (part === '') continue;
      const eq = part.indexOf('=');
      let key;
      let value;
      if (eq === -1) {
        key = part;
        value = '';
      } else {
        key = part.slice(0, eq);
        value = part.slice(eq + 1);
      }
      try {
        key = decodeURIComponent(key.replace(/\+/g, ' '));
      } catch {
        /* keep raw */
      }
      try {
        value = decodeURIComponent(value.replace(/\+/g, ' '));
      } catch {
        /* keep raw */
      }
      pairs.push({ key, value });
    }
    return pairs;
  }

  function pairsToSearch(pairs) {
    const parts = pairs
      .filter((p) => p.key !== '')
      .map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`);
    return parts.length ? `?${parts.join('&')}` : '';
  }

  function pairsToObject(pairs) {
    const obj = {};
    for (const { key, value } of pairs) {
      if (!(key in obj)) {
        obj[key] = value;
        continue;
      }
      if (Array.isArray(obj[key])) obj[key].push(value);
      else obj[key] = [obj[key], value];
    }
    return obj;
  }

  function buildReport(pairs = draftPairs) {
    const url = new URL(location.href);
    const livePairs = parseSearch(location.search);
    return {
      href: location.href,
      origin: location.origin,
      pathname: location.pathname,
      search: location.search || '',
      hash: location.hash || '',
      count: livePairs.length,
      uniqueKeys: new Set(livePairs.map((p) => p.key)).size,
      pairs: livePairs,
      object: pairsToObject(livePairs),
      draftSearch: pairsToSearch(pairs),
      draftDirty: pairsToSearch(pairs) !== (location.search || ''),
      ts: Date.now(),
    };
  }

  function syncDraftFromLocation() {
    draftPairs = parseSearch(location.search).map((p) => ({ ...p }));
  }

  function readDraftFromPanel(root) {
    if (!root) return draftPairs;
    const rows = [...root.querySelectorAll('.pair-row')];
    draftPairs = rows.map((row) => ({
      key: row.querySelector('[data-field="key"]')?.value ?? '',
      value: row.querySelector('[data-field="value"]')?.value ?? '',
    }));
    return draftPairs;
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
    .tb-hd .tb-badge.dirty { color: #c2410c; }
    .tb-hd .tb-actions, .tb-hd button, .tb-hd input { cursor: pointer; user-select: auto; }
    .tb-actions { display: flex; flex-wrap: wrap; gap: 6px; flex-shrink: 0; justify-content: flex-end; }
    button {
      appearance: none; border: 1px solid #dde3d8; background: #fff; color: #1b1f1a;
      border-radius: 8px; padding: 6px 10px; cursor: pointer; font: 12px/1.2 inherit;
    }
    button:hover { border-color: #3b82f6; }
    button.primary { border-color: #3b82f6; background: #3b82f6; color: #fff; font-weight: 600; }
    button.danger:hover { border-color: #b42318; color: #b42318; }
    .tb-body { padding: 12px 14px 14px; background: #f6f7f4; }
    .card {
      background: #fff; border: 1px solid #dde3d8; border-radius: 10px;
      padding: 10px 12px; margin: 0 0 10px;
    }
    .url {
      margin: 0; word-break: break-all;
      font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: #1b1f1a;
    }
    .meta {
      display: flex; flex-wrap: wrap; gap: 8px 12px; margin-top: 8px;
      font-size: 12px; color: #5c6658;
    }
    .meta b { color: #1b1f1a; }
    .pair-row {
      display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr) auto;
      gap: 6px; align-items: center; margin: 0 0 6px;
    }
    .pair-row input {
      width: 100%; border: 1px solid #dde3d8; border-radius: 8px;
      padding: 7px 8px; background: #fff; color: #1b1f1a;
      font: 12px/1.3 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .pair-row input:focus { outline: 2px solid rgba(59,130,246,.35); border-color: #3b82f6; }
    .pair-row .del { padding: 6px 8px; min-width: 32px; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .hint { color: #5c6658; font-size: 12px; margin: 8px 0 0; }
    .empty { color: #7a8576; padding: 4px 0; }
    .preview {
      margin: 8px 0 0; padding: 8px 10px; border-radius: 8px; background: #f6f7f4;
      word-break: break-all;
      font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: #5c6658;
    }
    .preview b { color: #1b1f1a; font-weight: 600; }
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

  function renderPairRows(pairs) {
    if (!pairs.length) {
      return `<p class="empty">当前没有 query 参数</p>`;
    }
    return pairs
      .map(
        (p, i) => `
      <div class="pair-row" data-index="${i}">
        <input data-field="key" spellcheck="false" placeholder="key" value="${escapeHtml(p.key)}" />
        <input data-field="value" spellcheck="false" placeholder="value" value="${escapeHtml(p.value)}" />
        <button type="button" class="del danger" data-act="del" data-index="${i}" title="删除">×</button>
      </div>`
      )
      .join('');
  }

  function renderPanel(report) {
    const host = getPanelHost();
    const root = host.shadowRoot;
    const dirty = report.draftDirty;

    root.innerHTML = `
      <style>${PANEL_CSS}</style>
      <div class="tb-root">
        <div class="tb-hd">
          <div class="tb-hd-main">
            <strong>Query String</strong>
            <span class="tb-badge${dirty ? ' dirty' : ''}">${report.count} params · ${report.uniqueKeys} keys${dirty ? ' · 未应用' : ''}</span>
          </div>
          <div class="tb-actions">
            <button type="button" data-act="refresh">刷新</button>
            <button type="button" data-act="copy">复制</button>
            <button type="button" data-act="hide">关闭</button>
          </div>
        </div>
        <div class="tb-body">
          <div class="card">
            <p class="url">${escapeHtml(report.href)}</p>
            <div class="meta">
              <span>path <b>${escapeHtml(report.pathname)}</b></span>
              <span>hash <b>${escapeHtml(report.hash || '(none)')}</b></span>
            </div>
          </div>
          <div class="card">
            ${renderPairRows(draftPairs)}
            <div class="toolbar">
              <button type="button" data-act="add">+ 参数</button>
              <button type="button" data-act="clear">清空</button>
              <button type="button" data-act="reset">还原</button>
              <button type="button" class="primary" data-act="apply">应用到地址栏</button>
              <button type="button" data-act="copy-qs">复制 ?query</button>
            </div>
            <div class="preview"><b>preview</b> ${escapeHtml(report.pathname)}${escapeHtml(report.draftSearch || '')}${escapeHtml(report.hash || '')}</div>
          </div>
          <p class="hint">解码后展示；重复 key 会分多行。改完点「应用到地址栏」会 reload。UTM / discount / variant / preview_theme_id 等可在此核对。</p>
        </div>
      </div>
    `;

    const bump = () => {
      readDraftFromPanel(root);
      api.report = buildReport(draftPairs);
      renderPanel(api.report);
    };

    root.querySelectorAll('input[data-field]').forEach((input) => {
      input.addEventListener('change', bump);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          bump();
        }
      });
    });

    root.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.getAttribute('data-act');
        readDraftFromPanel(root);

        if (act === 'refresh') {
          api.refresh();
          return;
        }
        if (act === 'copy') {
          await api.copy();
          return;
        }
        if (act === 'copy-qs') {
          await copyText(pairsToSearch(draftPairs) || '(empty)');
          return;
        }
        if (act === 'add') {
          draftPairs.push({ key: '', value: '' });
          renderPanel(buildReport(draftPairs));
          const lastKey = getPanelHost().shadowRoot.querySelector('.pair-row:last-of-type input[data-field="key"]');
          lastKey?.focus();
          return;
        }
        if (act === 'del') {
          const i = Number(btn.getAttribute('data-index'));
          draftPairs.splice(i, 1);
          renderPanel(buildReport(draftPairs));
          return;
        }
        if (act === 'clear') {
          draftPairs = [];
          renderPanel(buildReport(draftPairs));
          return;
        }
        if (act === 'reset') {
          syncDraftFromLocation();
          renderPanel(buildReport(draftPairs));
          return;
        }
        if (act === 'apply') {
          api.apply();
          return;
        }
        if (act === 'hide') api.hide();
      });
    });

    bindPanelDrag(host, root);
  }

  function logReport(report) {
    console.group(LOG, LOG_STYLE);
    console.log(report.search || '(no query)');
    if (report.pairs.length) console.table(report.pairs);
    else console.log('无 query 参数');
    console.log('object →', report.object);
    console.log('完整报告 → window.__toolbox.queryString.report');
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

  function onUrlChange() {
    if (!document.getElementById(PANEL_ID)) return;
    api.refresh({ quiet: true });
  }

  function startListening() {
    if (listening) return;
    listening = true;
    window.addEventListener('popstate', onUrlChange);
    window.addEventListener('hashchange', onUrlChange);
  }

  function stopListening() {
    if (!listening) return;
    listening = false;
    window.removeEventListener('popstate', onUrlChange);
    window.removeEventListener('hashchange', onUrlChange);
  }

  const api = {
    report: null,
    refresh(opts = {}) {
      syncDraftFromLocation();
      const report = buildReport(draftPairs);
      api.report = report;
      renderPanel(report);
      startListening();
      if (!opts.quiet) logReport(report);
      return report;
    },
    apply() {
      const host = document.getElementById(PANEL_ID);
      if (host?.shadowRoot) readDraftFromPanel(host.shadowRoot);
      const next = new URL(location.href);
      next.search = pairsToSearch(draftPairs);
      const target = next.toString();
      console.info(LOG, LOG_STYLE, '跳转 →', target);
      location.assign(target);
      return target;
    },
    async copy() {
      const report = api.report || api.refresh();
      return copyText(JSON.stringify(report, null, 2));
    },
    hide() {
      stopListening();
      document.getElementById(PANEL_ID)?.remove();
    },
    off() {
      api.hide();
    },
  };

  window.__toolbox = window.__toolbox || {};
  window.__toolbox[NS] = api;
  api.refresh();
})();
