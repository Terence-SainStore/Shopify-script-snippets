/**
 * =============================================================================
 * 脚本名称：structured-data
 * 用途：提取并可视化页面结构化数据（JSON-LD，附带 Open Graph / Twitter）
 * 场景：核对 Product / BreadcrumbList / Organization；排查 JSON 解析失败或缺失字段
 * 用法：任意页面运行；点击条目可展开、复制、定位到 script 节点
 *   __toolbox.structuredData.refresh()
 *   __toolbox.structuredData.copy()
 *   __toolbox.structuredData.copyItem(0)
 *   __toolbox.structuredData.scrollTo(0)
 *   __toolbox.structuredData.hide()
 *   __toolbox.structuredData.report
 * =============================================================================
 */
(function structuredData() {
  'use strict';

  const NS = 'structuredData';
  const PANEL_ID = 'toolbox-structured-data-panel';
  const STYLE_ID = 'toolbox-structured-data-style';
  const FLASH_CLASS = 'toolbox-structured-data-flash';
  const LOG = '%c[Toolbox] structured-data';
  const LOG_STYLE = 'color:#3b82f6;font-weight:bold';

  const panelPos = { left: null, top: null };
  /** @type {HTMLScriptElement[]} */
  const scriptEls = [];
  /** @type {Set<number>} */
  const expanded = new Set([0]);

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

  function ensureFlashStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .${FLASH_CLASS} {
        outline: 3px solid #3b82f6 !important;
        outline-offset: 4px !important;
        background: rgba(59, 130, 246, 0.08) !important;
      }
    `;
    document.documentElement.appendChild(style);
  }

  function typeLabel(data) {
    if (data == null) return '(null)';
    if (Array.isArray(data)) {
      const types = data.map((item) => typeLabel(item));
      return `Array(${data.length}) · ${[...new Set(types)].join(', ')}`;
    }
    if (typeof data !== 'object') return typeof data;
    const t = data['@type'];
    if (Array.isArray(t)) return t.join(' + ');
    if (typeof t === 'string' && t) return t;
    if (data['@graph']) {
      const graphTypes = (Array.isArray(data['@graph']) ? data['@graph'] : [])
        .map((n) => (Array.isArray(n?.['@type']) ? n['@type'].join('+') : n?.['@type']))
        .filter(Boolean);
      const uniq = [...new Set(graphTypes)];
      return `@graph(${data['@graph'].length})${uniq.length ? ' · ' + uniq.join(', ') : ''}`;
    }
    return '(no @type)';
  }

  function collectJsonLd() {
    scriptEls.length = 0;
    const nodes = [...document.querySelectorAll('script[type="application/ld+json" i]')];
    return nodes.map((el, index) => {
      scriptEls.push(el);
      const raw = (el.textContent || '').trim();
      let data = null;
      let error = null;
      try {
        data = raw ? JSON.parse(raw) : null;
        if (!raw) error = 'empty script';
      } catch (err) {
        error = err?.message || String(err);
      }
      return {
        index,
        type: error ? 'INVALID' : typeLabel(data),
        error,
        bytes: raw.length,
        raw,
        data,
        inHead: !!(el.closest('head')),
      };
    });
  }

  function collectMeta(prefix) {
    const attrs = ['property', 'name'];
    const out = {};
    for (const attr of attrs) {
      document.querySelectorAll(`meta[${attr}^="${prefix}"]`).forEach((el) => {
        const key = el.getAttribute(attr);
        const content = el.getAttribute('content');
        if (!key) return;
        if (key in out) {
          if (Array.isArray(out[key])) out[key].push(content);
          else out[key] = [out[key], content];
        } else {
          out[key] = content;
        }
      });
    }
    return out;
  }

  function buildReport() {
    const jsonLd = collectJsonLd();
    const openGraph = collectMeta('og:');
    const twitter = collectMeta('twitter:');
    const types = {};
    for (const item of jsonLd) {
      if (item.error) {
        types.INVALID = (types.INVALID || 0) + 1;
        continue;
      }
      const label = item.type.split(' · ')[0];
      types[label] = (types[label] || 0) + 1;
    }
    return {
      href: location.href,
      count: jsonLd.length,
      invalid: jsonLd.filter((x) => x.error).length,
      types,
      jsonLd,
      openGraph,
      twitter,
      ogCount: Object.keys(openGraph).length,
      twitterCount: Object.keys(twitter).length,
      ts: Date.now(),
    };
  }

  const PANEL_CSS = `
    :host {
      all: initial;
      display: block;
      position: fixed !important;
      top: 16px !important;
      right: 16px !important;
      z-index: 2147483646 !important;
      width: min(520px, calc(100vw - 24px));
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
    .tb-hd .tb-badge.bad { color: #b42318; }
    .tb-hd .tb-actions, .tb-hd button, .tb-hd input { cursor: pointer; user-select: auto; }
    .tb-actions { display: flex; flex-wrap: wrap; gap: 6px; flex-shrink: 0; justify-content: flex-end; }
    button {
      appearance: none; border: 1px solid #dde3d8; background: #fff; color: #1b1f1a;
      border-radius: 8px; padding: 6px 10px; cursor: pointer; font: 12px/1.2 inherit;
    }
    button:hover { border-color: #3b82f6; }
    .tb-body { padding: 12px 14px 14px; background: #f6f7f4; }
    .summary {
      display: flex; flex-wrap: wrap; gap: 6px;
      margin-bottom: 10px;
    }
    .chip {
      display: inline-block; border-radius: 999px; padding: 3px 9px;
      font-size: 11px; font-weight: 700; border: 1px solid #bfdbfe;
      color: #1e3a8a; background: #eff6ff;
    }
    .chip.bad { border-color: #fecaca; color: #b42318; background: #fef3f2; }
    .card {
      background: #fff; border: 1px solid #dde3d8; border-radius: 10px;
      margin: 0 0 8px; overflow: hidden;
    }
    .card.err { border-color: #fecaca; }
    .item-hd {
      display: flex; align-items: flex-start; gap: 8px;
      width: 100%; text-align: left; border: 0; background: #fff;
      padding: 10px 12px; cursor: pointer; font: inherit; color: inherit;
    }
    .item-hd:hover { background: #eff6ff; }
    .item-hd .title { flex: 1; min-width: 0; font-weight: 700; color: #1b1f1a; word-break: break-word; }
    .item-hd .meta {
      margin-top: 3px; color: #5c6658; font-size: 11px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .item-actions { display: flex; flex-wrap: wrap; gap: 4px; flex-shrink: 0; }
    .item-actions button { padding: 4px 8px; font-size: 11px; }
    .pre {
      margin: 0; padding: 0 12px 12px; max-height: 280px; overflow: auto;
      white-space: pre-wrap; word-break: break-word;
      font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: #1b1f1a; background: #fff;
    }
    .pre.err { color: #b42318; }
    .sec-title {
      margin: 14px 0 8px; color: #5c6658; font-size: 11px; font-weight: 700;
      text-transform: uppercase; letter-spacing: .04em;
    }
    .kv {
      display: flex; gap: 8px; padding: 5px 0; border-bottom: 1px solid #eef2ea;
      font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .kv:last-child { border-bottom: 0; }
    .kv .k { width: 42%; flex-shrink: 0; color: #5c6658; word-break: break-all; }
    .kv .v { color: #1b1f1a; word-break: break-all; }
    .muted { color: #7a8576; padding: 8px 0; }
    .hint { color: #5c6658; font-size: 12px; margin: 8px 0 0; }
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

  function renderMetaCard(title, obj) {
    const entries = Object.entries(obj || {});
    if (!entries.length) {
      return `<div class="sec-title">${escapeHtml(title)}</div><p class="muted">无</p>`;
    }
    const rows = entries
      .map(([k, v]) => {
        const text = Array.isArray(v) ? v.join(' | ') : String(v ?? '');
        return `<div class="kv"><span class="k">${escapeHtml(k)}</span><span class="v">${escapeHtml(text)}</span></div>`;
      })
      .join('');
    return `
      <div class="sec-title">${escapeHtml(title)} · ${entries.length}</div>
      <div class="card" style="padding:8px 12px">${rows}</div>
    `;
  }

  function renderPanel(report) {
    const host = getPanelHost();
    const root = host.shadowRoot;
    const chips = Object.entries(report.types)
      .map(
        ([t, n]) =>
          `<span class="chip${t === 'INVALID' ? ' bad' : ''}">${escapeHtml(t)} · ${n}</span>`
      )
      .join('');

    const list = report.jsonLd.length
      ? report.jsonLd
          .map((item) => {
            const open = expanded.has(item.index);
            const pretty = item.error
              ? item.raw || item.error
              : JSON.stringify(item.data, null, 2);
            return `
        <div class="card${item.error ? ' err' : ''}">
          <div class="item-hd" data-toggle="${item.index}">
            <div style="flex:1;min-width:0">
              <div class="title">#${item.index} ${escapeHtml(item.type)}</div>
              <div class="meta">${item.bytes} bytes · ${item.inHead ? 'head' : 'body'}${item.error ? ` · ${escapeHtml(item.error)}` : ''}</div>
            </div>
            <div class="item-actions">
              <button type="button" data-act="copy-one" data-index="${item.index}">复制</button>
              <button type="button" data-act="goto" data-index="${item.index}">定位</button>
              <button type="button" data-toggle="${item.index}">${open ? '收起' : '展开'}</button>
            </div>
          </div>
          ${open ? `<pre class="pre${item.error ? ' err' : ''}">${escapeHtml(pretty)}</pre>` : ''}
        </div>`;
          })
          .join('')
      : `<p class="muted">未找到 application/ld+json</p>`;

    root.innerHTML = `
      <style>${PANEL_CSS}</style>
      <div class="tb-root">
        <div class="tb-hd">
          <div class="tb-hd-main">
            <strong>Structured Data</strong>
            <span class="tb-badge${report.invalid ? ' bad' : ''}">${report.count} JSON-LD${report.invalid ? ` · ${report.invalid} invalid` : ''}</span>
          </div>
          <div class="tb-actions">
            <button type="button" data-act="expand">全展开</button>
            <button type="button" data-act="refresh">刷新</button>
            <button type="button" data-act="copy">复制全部</button>
            <button type="button" data-act="hide">关闭</button>
          </div>
        </div>
        <div class="tb-body">
          <div class="summary">${chips || '<span class="chip">empty</span>'}</div>
          <div class="sec-title">JSON-LD</div>
          ${list}
          ${renderMetaCard('Open Graph', report.openGraph)}
          ${renderMetaCard('Twitter', report.twitter)}
          <p class="hint">优先看 Product / Offer / BreadcrumbList / Organization。解析失败的块会标红。</p>
        </div>
      </div>
    `;

    // stopPropagation via inline is unreliable in shadow; bind properly
    root.querySelectorAll('.item-actions').forEach((wrap) => {
      wrap.addEventListener('click', (e) => e.stopPropagation());
    });

    root.querySelectorAll('[data-toggle]').forEach((el) => {
      el.addEventListener('click', () => {
        const i = Number(el.getAttribute('data-toggle'));
        if (expanded.has(i)) expanded.delete(i);
        else expanded.add(i);
        renderPanel(api.report || buildReport());
      });
    });

    root.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const act = btn.getAttribute('data-act');
        const index = Number(btn.getAttribute('data-index'));
        if (act === 'refresh') api.refresh();
        if (act === 'copy') await api.copy();
        if (act === 'copy-one') await api.copyItem(index);
        if (act === 'goto') api.scrollTo(index);
        if (act === 'expand') {
          const reportNow = api.report || buildReport();
          reportNow.jsonLd.forEach((item) => expanded.add(item.index));
          renderPanel(reportNow);
        }
        if (act === 'hide') api.hide();
      });
    });

    bindPanelDrag(host, root);
  }

  function scrollTo(index) {
    ensureFlashStyle();
    const el = scriptEls[index];
    if (!el || !document.contains(el)) {
      console.warn(LOG, LOG_STYLE, 'script 节点不存在:', index);
      return null;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add(FLASH_CLASS);
    setTimeout(() => el.classList.remove(FLASH_CLASS), 2500);
    console.log(LOG, LOG_STYLE, `定位 JSON-LD #${index}`, el);
    return el;
  }

  function logReport(report) {
    console.group(LOG, LOG_STYLE);
    console.log(`${report.count} JSON-LD · invalid ${report.invalid}`);
    console.table(
      report.jsonLd.map((x) => ({
        index: x.index,
        type: x.type,
        bytes: x.bytes,
        error: x.error || '',
        where: x.inHead ? 'head' : 'body',
      }))
    );
    report.jsonLd.forEach((item) => {
      if (item.error) console.warn(`#${item.index}`, item.error, item.raw);
      else console.log(`#${item.index} ${item.type}`, item.data);
    });
    if (report.ogCount) console.log('Open Graph', report.openGraph);
    if (report.twitterCount) console.log('Twitter', report.twitter);
    console.log('完整报告 → window.__toolbox.structuredData.report');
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
    report: null,
    refresh() {
      const report = buildReport();
      api.report = report;
      if (!report.jsonLd.length) expanded.clear();
      else if (![...expanded].some((i) => report.jsonLd.some((x) => x.index === i))) {
        expanded.clear();
        expanded.add(0);
      }
      renderPanel(report);
      logReport(report);
      return report;
    },
    scrollTo,
    async copyItem(index) {
      const item = api.report?.jsonLd?.[index];
      if (!item) return false;
      const text = item.error ? item.raw : JSON.stringify(item.data, null, 2);
      return copyText(text || '');
    },
    async copy() {
      const report = api.report || api.refresh();
      const payload = {
        href: report.href,
        jsonLd: report.jsonLd.map((x) => (x.error ? { error: x.error, raw: x.raw } : x.data)),
        openGraph: report.openGraph,
        twitter: report.twitter,
      };
      return copyText(JSON.stringify(payload, null, 2));
    },
    hide() {
      document.querySelectorAll(`.${FLASH_CLASS}`).forEach((el) => el.classList.remove(FLASH_CLASS));
      document.getElementById(STYLE_ID)?.remove();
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
