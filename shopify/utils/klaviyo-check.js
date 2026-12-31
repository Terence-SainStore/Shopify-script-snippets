/**
 * =============================================================================
 * 脚本名称：klaviyo-check
 * 用途：扫描当前页 Klaviyo（KLV）SDK、嵌入表单、弹窗触发、BIS、Cookie 同意
 * 场景：活动页/PDP/页脚表单没出来、form id 对不上、CMP 拦住营销脚本时排查
 * 用法：任意前台页
 *   __toolbox.klaviyoCheck.refresh()
 *   __toolbox.klaviyoCheck.highlight()
 *   __toolbox.klaviyoCheck.clearMarks()
 *   __toolbox.klaviyoCheck.copy()
 *   __toolbox.klaviyoCheck.hide()
 *   __toolbox.klaviyoCheck.report
 * =============================================================================
 */
(function klaviyoCheck() {
  'use strict';

  try {
    window.__toolbox?.klaviyoCheck?.hide?.();
  } catch (_) {}

  const NS = 'klaviyoCheck';
  const PANEL_ID = 'toolbox-klaviyo-check-panel';
  const STYLE_ID = 'toolbox-klaviyo-check-style';
  const MARK_CLASS = 'toolbox-klaviyo-mark';
  const LOG = '%c[Toolbox] klaviyo-check';
  const LOG_STYLE = 'color:#3b82f6;font-weight:bold';
  const FORM_ID_RE = /^[A-Za-z0-9]{6}$/;
  const FORM_TESTID_RE = /^klaviyo-form-([A-Za-z0-9]{6})$/;
  // Klaviyo 组件 class，不是 form id。button 刚好 6 位，容易被误判。
  const FORM_ID_BLOCKLIST = new Set(['button', 'submit', 'inputs']);
  const WAIT_MS = 4500;
  const WAIT_STEP = 250;

  const panelPos = { left: null, top: null };
  const runtime = {
    disposed: false,
    waitTimer: null,
    events: [],
    onKlaviyoForms: null,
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
        try {
          handle.releasePointerCapture(e.pointerId);
        } catch (_) {}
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

  function wait(ms) {
    return new Promise((resolve) => {
      runtime.waitTimer = window.setTimeout(resolve, ms);
    });
  }

  function asFormId(value) {
    const id = String(value || '').trim();
    if (!FORM_ID_RE.test(id)) return '';
    if (FORM_ID_BLOCKLIST.has(id.toLowerCase())) return '';
    return id;
  }

  function formIdFromClassList(el) {
    if (!el?.classList) return '';
    for (const cls of el.classList) {
      const match = cls.match(/^klaviyo-form-([A-Za-z0-9]{6})$/);
      const formId = match ? asFormId(match[1]) : '';
      if (formId) return formId;
    }
    return '';
  }

  function isEmbedSlot(el, formId) {
    if (!el || !formId) return false;
    if (el.matches('button, a, input, select, textarea, label, span, svg')) return false;
    if (el.classList.contains('klaviyo-form-button')) return false;
    if (el.classList.contains('klaviyo-form')) return true;
    return el.tagName === 'DIV' && el.classList.contains(`klaviyo-form-${formId}`);
  }

  function cssEscape(value) {
    if (window.CSS?.escape) return CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  }

  function isVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function shortSelector(el) {
    if (!el || !(el instanceof Element)) return '';
    if (el.id) return `#${el.id}`;
    const cls = Array.from(el.classList)
      .filter((name) => !name.startsWith('toolbox-'))
      .slice(0, 3)
      .join('.');
    const tag = el.tagName.toLowerCase();
    return cls ? `${tag}.${cls}` : tag;
  }

  function closestSection(el) {
    const section = el?.closest?.('[id^="shopify-section-"], .shopify-section, section');
    return section?.id || section?.className || '';
  }

  function companyIdFromUrl(url) {
    try {
      const parsed = new URL(url, location.href);
      return parsed.searchParams.get('company_id') || '';
    } catch (_) {
      const match = String(url || '').match(/[?&]company_id=([A-Za-z0-9]+)/);
      return match ? match[1] : '';
    }
  }

  function collectScripts() {
    const scripts = [];
    document.querySelectorAll('script[src]').forEach((el) => {
      const src = el.getAttribute('src') || '';
      if (!/klaviyo\.com/i.test(src)) return;
      scripts.push({
        src,
        companyId: companyIdFromUrl(src),
        async: !!el.async,
        defer: !!el.defer,
        type: el.getAttribute('type') || '',
      });
    });
    return scripts;
  }

  function collectResources() {
    const entries = [];
    try {
      performance.getEntriesByType('resource').forEach((entry) => {
        if (!/klaviyo\.com/i.test(entry.name)) return;
        entries.push({
          name: entry.name,
          initiatorType: entry.initiatorType || '',
          duration: Math.round(entry.duration || 0),
          transferSize: entry.transferSize ?? null,
        });
      });
    } catch (_) {}
    return entries;
  }

  function collectGlobals() {
    const keys = [
      '_learnq',
      'klaviyo',
      '_klOnsite',
      'klaviyoModulesObject',
      '__klKey',
    ];
    const found = {};
    keys.forEach((key) => {
      found[key] = typeof window[key] !== 'undefined';
    });
    let identified = null;
    try {
      if (typeof window.klaviyo?.isIdentified === 'function') {
        identified = !!window.klaviyo.isIdentified();
      }
    } catch (_) {}
    return {
      ...found,
      identified,
      learnqIsArray: Array.isArray(window._learnq),
      klOnsiteIsArray: Array.isArray(window._klOnsite),
    };
  }

  function categoryAllowed(value) {
    if (value === true || value === 'true' || value === 'allow' || value === 'yes' || value === 1) {
      return true;
    }
    if (value === false || value === 'false' || value === 'deny' || value === 'no' || value === 0) {
      return false;
    }
    return null;
  }

  function readPandectesFlag(raw, keys) {
    if (!raw) return null;
    const allowed = raw.allowedCategories;
    if (Array.isArray(allowed)) {
      return keys.some((key) => allowed.includes(key));
    }
    const bag = raw.categories || raw;
    for (const key of keys) {
      if (bag && Object.prototype.hasOwnProperty.call(bag, key)) {
        const flag = categoryAllowed(bag[key]);
        if (flag != null) return flag;
      }
    }
    return null;
  }

  function readConsent() {
    const cookieScript = document.getElementById('cookie-consent-klaviyo');
    const result = {
      provider: cookieScript?.getAttribute('data-consent-provider') || null,
      companyId: cookieScript?.getAttribute('data-company-id') || null,
      pandectes: null,
      shopify: null,
      marketingAllowed: null,
    };

    try {
      if (typeof window.Pandectes?.getCurrentConsent === 'function') {
        const raw = window.Pandectes.getCurrentConsent();
        result.pandectes = {
          targeting: readPandectesFlag(raw, ['targeting', 'marketing', 'C0003', 'Targeting']),
          analytics: readPandectesFlag(raw, ['analytics', 'performance', 'C0002', 'Performance']),
          functional: readPandectesFlag(raw, ['functional', 'functionality', 'C0001', 'Functionality']),
        };
        result.marketingAllowed = result.pandectes.targeting;
      }
    } catch (_) {}

    try {
      const privacy = window.Shopify?.customerPrivacy;
      if (privacy) {
        const visitor = typeof privacy.currentVisitorConsent === 'function'
          ? privacy.currentVisitorConsent()
          : null;
        result.shopify = {
          marketingAllowed:
            typeof privacy.marketingAllowed === 'function' ? !!privacy.marketingAllowed() : null,
          analyticsAllowed:
            typeof privacy.analyticsProcessingAllowed === 'function'
              ? !!privacy.analyticsProcessingAllowed()
              : null,
          visitor,
        };
        if (result.marketingAllowed == null) {
          result.marketingAllowed =
            result.shopify.marketingAllowed ??
            (visitor?.marketing === 'yes' ? true : visitor?.marketing === 'no' ? false : null);
        }
      }
    } catch (_) {}

    return result;
  }

  function collectSlots() {
    const slots = [];
    const seen = new Set();
    document.querySelectorAll('[class*="klaviyo-form-"]').forEach((el) => {
      const formId = formIdFromClassList(el);
      if (!formId || !isEmbedSlot(el, formId)) return;
      if (seen.has(el)) return;
      seen.add(el);
      const renderedForm =
        el.querySelector(`form[data-testid="klaviyo-form-${cssEscape(formId)}"]`) ||
        el.querySelector('form');
      const rendered = !!(renderedForm || el.childElementCount > 0);
      slots.push({
        kind: 'embed',
        formId,
        selector: shortSelector(el),
        section: closestSection(el),
        empty: el.childElementCount === 0,
        rendered,
        visible: isVisible(el) || isVisible(renderedForm),
        hasEmail: !!renderedForm?.querySelector('input[type="email"], input[name*="email" i]'),
        checkboxCount: renderedForm
          ? renderedForm.querySelectorAll('input[type="checkbox"]').length
          : 0,
        radioCount: renderedForm ? renderedForm.querySelectorAll('input[type="radio"]').length : 0,
        submitText:
          renderedForm?.querySelector('button[type="submit"], button.klaviyo-form-button, button')
            ?.textContent?.replace(/\s+/g, ' ')
            .trim() || '',
        el,
      });
    });
    return slots;
  }

  function collectRenderedForms() {
    const forms = [];
    document.querySelectorAll('form[data-testid^="klaviyo-form-"], form.klaviyo-form').forEach((form) => {
      const testId = form.getAttribute('data-testid') || '';
      const match = testId.match(FORM_TESTID_RE);
      const formId = asFormId(match ? match[1] : form.getAttribute('data-form-id'));
      forms.push({
        formId: formId || testId || '(unknown)',
        testId: testId || null,
        visible: isVisible(form),
        hasEmail: !!form.querySelector('input[type="email"], input[name*="email" i]'),
        fields: Array.from(form.querySelectorAll('input, select, textarea'))
          .map((input) => ({
            tag: input.tagName.toLowerCase(),
            type: input.getAttribute('type') || '',
            name: input.getAttribute('name') || '',
            required: !!input.required,
          }))
          .slice(0, 20),
        submitText:
          form.querySelector('button[type="submit"], button.klaviyo-form-button, button')?.textContent
            ?.replace(/\s+/g, ' ')
            .trim() || '',
        selector: shortSelector(form),
        el: form,
      });
    });
    return forms;
  }

  function collectTriggers() {
    const triggers = [];
    const attrNames = [
      'data-klaviyo-form-id',
      'data-klaviyo-pc',
      'data-klaviyo-mb',
      'data-klaviyo-form',
      'data-form-id',
    ];
    document.querySelectorAll(attrNames.map((name) => `[${name}]`).join(',')).forEach((el) => {
      attrNames.forEach((attr) => {
        const raw = el.getAttribute(attr);
        if (raw == null) return;
        const formId = asFormId(raw);
        if (!formId && attr === 'data-form-id') return;
        if (!formId && !String(raw).trim()) {
          triggers.push({
            attr,
            formId: '',
            raw: '',
            selector: shortSelector(el),
            section: closestSection(el),
            text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
            visible: isVisible(el),
            empty: true,
            el,
          });
          return;
        }
        if (!formId) return;
        triggers.push({
          attr,
          formId,
          raw: String(raw).trim(),
          selector: shortSelector(el),
          section: closestSection(el),
          text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
          visible: isVisible(el),
          empty: false,
          el,
        });
      });
    });
    return triggers;
  }

  function collectOpenFormCalls() {
    const ids = new Set();
    document.querySelectorAll('script:not([src])').forEach((el) => {
      const text = el.textContent || '';
      if (!/klaviyo|_klOnsite|openForm|klaviyo-form-/i.test(text)) return;
      const re = /openForm['"\s,\]]+['"]([A-Za-z0-9]{6})['"]/g;
      let match;
      while ((match = re.exec(text))) {
        const formId = asFormId(match[1]);
        if (formId) ids.add(formId);
      }
      const classRe = /klaviyo-form-([A-Za-z0-9]{6})/g;
      while ((match = classRe.exec(text))) {
        const formId = asFormId(match[1]);
        if (formId) ids.add(formId);
      }
    });
    return Array.from(ids);
  }

  function collectBis() {
    const nodes = Array.from(
      document.querySelectorAll(
        '.klaviyo-bis-trigger, #klaviyo-bis-button-container, [data-klaviyo-bis-slot], [data-klaviyo-bis-original], [data-klaviyo-bis-clone]'
      )
    );
    return nodes.map((el) => ({
      selector: shortSelector(el),
      text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
      visible: isVisible(el),
      el,
    }));
  }

  function uniqueIds(list) {
    return Array.from(new Set(list.filter(Boolean)));
  }

  function buildIssues(report) {
    const issues = [];
    if (!report.sdk.loaded) {
      issues.push({
        level: 'error',
        code: 'sdk-missing',
        message: '未检测到 Klaviyo SDK（script / _learnq / 资源请求）',
      });
    }
    if (report.sdk.companyIds.length > 1) {
      issues.push({
        level: 'warn',
        code: 'multi-company',
        message: `页面出现多个 company_id：${report.sdk.companyIds.join(', ')}`,
      });
    }
    if (report.consent.marketingAllowed === false) {
      issues.push({
        level: 'warn',
        code: 'consent-blocked',
        message: '营销/targeting 未同意，Klaviyo 表单或请求可能被 CMP 拦住',
      });
    }

    report.slots.forEach((slot) => {
      if (!slot.rendered) {
        issues.push({
          level: 'error',
          code: 'slot-empty',
          message: `嵌入位 .klaviyo-form-${slot.formId} 尚未渲染出表单`,
          formId: slot.formId,
        });
      } else if (!slot.visible) {
        issues.push({
          level: 'warn',
          code: 'slot-hidden',
          message: `表单 ${slot.formId} 已渲染，但当前不可见`,
          formId: slot.formId,
        });
      }
    });

    report.triggers.forEach((trigger) => {
      if (trigger.empty) {
        issues.push({
          level: 'error',
          code: 'trigger-empty',
          message: `${trigger.selector} 的 ${trigger.attr} 为空`,
        });
        return;
      }
      const hasEmbed = report.slots.some((slot) => slot.formId === trigger.formId);
      const hasForm = report.forms.some((form) => form.formId === trigger.formId);
      if (!hasEmbed && !hasForm) {
        issues.push({
          level: 'info',
          code: 'trigger-popup',
          message: `${trigger.attr}=${trigger.formId} 在页面上没有对应嵌入位（多为弹窗表单）`,
          formId: trigger.formId,
        });
      }
    });

    const lotteryRoot = document.querySelector('[data-klaviyo-form-id]');
    if (lotteryRoot) {
      const formId = asFormId(lotteryRoot.getAttribute('data-klaviyo-form-id'));
      if (formId) {
        const slot = report.slots.find((item) => item.formId === formId);
        if (!slot) {
          issues.push({
            level: 'error',
            code: 'lottery-slot-missing',
            message: `抽奖模块配置了 form ${formId}，但找不到 .klaviyo-form-${formId}`,
            formId,
          });
        }
      }
    }

    report.slots.forEach((slot) => {
      const dup = report.slots.filter((item) => item.formId === slot.formId);
      if (dup.length > 1 && dup[0] === slot) {
        issues.push({
          level: 'info',
          code: 'duplicate-slot',
          message: `form ${slot.formId} 出现 ${dup.length} 个嵌入位`,
          formId: slot.formId,
        });
      }
    });

    return issues;
  }

  function collectReport(meta = {}) {
    const scripts = collectScripts();
    const resources = collectResources();
    const globals = collectGlobals();
    const consent = readConsent();
    const slots = collectSlots();
    const forms = collectRenderedForms();
    const triggers = collectTriggers();
    const scriptFormIds = collectOpenFormCalls();
    const bis = collectBis();

    const companyIds = uniqueIds([
      ...scripts.map((item) => item.companyId),
      ...resources.map((item) => companyIdFromUrl(item.name)),
      consent.companyId,
    ]);

    const sdkLoaded = Boolean(
      scripts.length ||
        resources.some((item) => /klaviyo\.js|onsite\.js|static\.klaviyo\.com/i.test(item.name)) ||
        globals._learnq ||
        globals.klaviyo ||
        globals._klOnsite
    );

    const formIds = uniqueIds([
      ...slots.map((item) => item.formId),
      ...forms.map((item) => item.formId),
      ...triggers.map((item) => item.formId),
      ...scriptFormIds,
    ]);

    const report = {
      collectedAt: new Date().toISOString(),
      url: location.href,
      shop: window.Shopify?.shop || null,
      sdk: {
        loaded: sdkLoaded,
        companyIds,
        scripts,
        resources: resources.slice(0, 30),
        globals,
      },
      consent,
      formIds,
      slots: slots.map(({ el, key, ...rest }) => rest),
      forms: forms.map(({ el, ...rest }) => rest),
      triggers: triggers.map(({ el, ...rest }) => rest),
      scriptFormIds,
      bis: bis.map(({ el, ...rest }) => rest),
      events: runtime.events.slice(-12),
      lastAction: meta.lastAction || null,
      error: meta.error || null,
      waitedMs: meta.waitedMs ?? null,
    };
    report.issues = buildIssues({ ...report, slots, forms, triggers });
    report._els = { slots, forms, triggers, bis };
    return report;
  }

  function publicReport(report) {
    if (!report) return null;
    const { _els, ...rest } = report;
    return rest;
  }

  function ensureMarkStyle() {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      document.documentElement.appendChild(style);
    }
    style.textContent = `
      .${MARK_CLASS} {
        outline: 3px solid #2563eb !important;
        outline-offset: 3px !important;
        box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.18) !important;
        position: relative !important;
      }
      .${MARK_CLASS}[data-toolbox-klv-kind="empty"] {
        outline-color: #dc2626 !important;
        box-shadow: 0 0 0 4px rgba(220, 38, 38, 0.18) !important;
      }
      .${MARK_CLASS}[data-toolbox-klv-kind="trigger"] {
        outline-color: #7c3aed !important;
        box-shadow: 0 0 0 4px rgba(124, 58, 237, 0.18) !important;
      }
      .${MARK_CLASS}::after {
        content: attr(data-toolbox-klv-label);
        position: absolute;
        top: 0;
        left: 0;
        transform: translateY(-100%);
        z-index: 2147483645;
        max-width: 240px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        padding: 2px 6px;
        border-radius: 4px 4px 0 0;
        background: #2563eb;
        color: #fff;
        font: 600 10px/1.3 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        pointer-events: none;
      }
      .${MARK_CLASS}[data-toolbox-klv-kind="empty"]::after { background: #dc2626; }
      .${MARK_CLASS}[data-toolbox-klv-kind="trigger"]::after { background: #7c3aed; }
    `;
  }

  function clearMarks() {
    document.querySelectorAll(`.${MARK_CLASS}`).forEach((el) => {
      el.classList.remove(MARK_CLASS);
      el.removeAttribute('data-toolbox-klv-label');
      el.removeAttribute('data-toolbox-klv-kind');
    });
  }

  function markEl(el, label, kind) {
    if (!el || !(el instanceof Element)) return;
    el.classList.add(MARK_CLASS);
    el.setAttribute('data-toolbox-klv-label', label);
    el.setAttribute('data-toolbox-klv-kind', kind || 'ok');
  }

  function highlight(report) {
    ensureMarkStyle();
    clearMarks();
    const live = report?._els || collectReport()._els;
    live.slots.forEach((slot) => {
      markEl(
        slot.el,
        `${slot.formId}${slot.rendered ? '' : ' · 未渲染'}`,
        slot.rendered ? 'ok' : 'empty'
      );
    });
    live.triggers.forEach((trigger) => {
      if (trigger.el?.classList?.contains(MARK_CLASS)) return;
      markEl(trigger.el, `${trigger.attr}=${trigger.formId || '空'}`, trigger.empty ? 'empty' : 'trigger');
    });
    live.bis.forEach((item) => {
      markEl(item.el, 'BIS', 'trigger');
    });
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
    .tb-hd .tb-actions, .tb-hd button { cursor: pointer; user-select: auto; }
    .tb-actions { display: flex; flex-wrap: wrap; gap: 6px; flex-shrink: 0; justify-content: flex-end; }
    button {
      appearance: none; border: 1px solid #dde3d8; background: #fff; color: #1b1f1a;
      border-radius: 8px; padding: 6px 10px; cursor: pointer; font: 12px/1.2 inherit;
    }
    button:hover { border-color: #3b82f6; }
    button:disabled { opacity: .55; cursor: not-allowed; }
    .tb-body { padding: 12px 14px 14px; background: #f6f7f4; }
    .summary {
      display: grid; grid-template-columns: 1fr 1fr; gap: 6px 12px;
      margin-bottom: 12px; padding: 10px 12px; border-radius: 10px;
      background: #eff6ff; color: #1e3a8a; font-size: 12px;
    }
    .summary.ok { background: #f0fdf4; color: #166534; }
    .summary.warn { background: #fff7ed; color: #9a3412; }
    .summary.empty, .summary.bad { background: #fef3f2; color: #b42318; }
    .summary b { color: #1b1f1a; word-break: break-all; }
    .err { color: #b42318; padding: 8px 0; margin: 0; }
    .copied { color: #166534; font-weight: 600; margin: 0 0 10px; }
    .sec-title {
      margin: 12px 0 8px; font-size: 11px; font-weight: 700; letter-spacing: .04em;
      text-transform: uppercase; color: #5c6658;
    }
    .sec-title:first-of-type { margin-top: 0; }
    .list { display: flex; flex-direction: column; gap: 8px; }
    .item {
      border: 1px solid #dde3d8; border-radius: 10px; padding: 10px 12px; background: #fff;
      text-align: left; width: 100%;
    }
    button.item { cursor: pointer; }
    button.item:hover { border-color: #3b82f6; background: #eff6ff; }
    .item .name { font-weight: 700; color: #1b1f1a; }
    .item .sub {
      margin-top: 4px; color: #5c6658; font-size: 11px; word-break: break-all;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .tag {
      display: inline-block; padding: 1px 6px; border-radius: 999px;
      background: #f3f4f6; color: #374151; font-size: 10px; font-weight: 700; margin-left: 4px;
    }
    .tag.ok { background: #dcfce7; color: #166534; }
    .tag.bad { background: #fee2e2; color: #b42318; }
    .tag.warn { background: #ffedd5; color: #9a3412; }
    .muted { color: #7a8576; margin: 0; }
    .hint { color: #5c6658; font-size: 11px; margin: 10px 0 0; }
    .issue { font-size: 12px; }
    .issue.error { color: #b42318; }
    .issue.warn { color: #9a3412; }
    .issue.info { color: #1e3a8a; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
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

  function yn(v) {
    if (v == null) return '—';
    return v ? '是' : '否';
  }

  function badgeText(report) {
    if (report.error) return '出错';
    const errors = report.issues.filter((item) => item.level === 'error').length;
    if (!report.sdk.loaded) return 'SDK 未加载';
    if (errors) return `${errors} 个问题 · ${report.formIds.length} 个 form`;
    if (!report.formIds.length) return '未发现表单';
    return `${report.formIds.length} 个 form · ${report.forms.length} 已渲染`;
  }

  function summaryClass(report) {
    if (report.error || !report.sdk.loaded) return 'bad';
    if (report.issues.some((item) => item.level === 'error')) return 'bad';
    if (report.issues.some((item) => item.level === 'warn')) return 'warn';
    if (!report.formIds.length) return 'empty';
    return 'ok';
  }

  function renderPanel(report) {
    const host = getPanelHost();
    const root = host.shadowRoot;
    const busy = !!api.busy;

    root.innerHTML = `
      <style>${PANEL_CSS}</style>
      <div class="tb-root">
        <div class="tb-hd">
          <div class="tb-hd-main">
            <strong>Klaviyo Check</strong>
            <span class="tb-badge">${escapeHtml(badgeText(report))}</span>
          </div>
          <div class="tb-actions">
            <button type="button" data-act="refresh" ${busy ? 'disabled' : ''}>${
              busy ? '扫描中…' : '刷新'
            }</button>
            <button type="button" data-act="highlight" ${busy ? 'disabled' : ''}>高亮</button>
            <button type="button" data-act="copy" ${busy || report.error ? 'disabled' : ''}>复制</button>
            <button type="button" data-act="hide">关闭</button>
          </div>
        </div>
        <div class="tb-body">
          ${
            report.error
              ? `<p class="err">${escapeHtml(report.error)}</p>`
              : `
            ${api.copiedAt ? '<p class="copied">已复制 JSON</p>' : ''}
            <div class="summary ${summaryClass(report)}">
              <div>SDK: <b>${escapeHtml(report.sdk.loaded ? '已加载' : '未加载')}</b></div>
              <div>company: <b>${escapeHtml(report.sdk.companyIds.join(', ') || '—')}</b></div>
              <div>同意营销: <b>${escapeHtml(yn(report.consent.marketingAllowed))}</b></div>
              <div>已识别: <b>${escapeHtml(yn(report.sdk.globals.identified))}</b></div>
              <div>嵌入位: <b>${escapeHtml(report.slots.length)}</b></div>
              <div>已渲染: <b>${escapeHtml(report.forms.length)}</b></div>
            </div>

            <h4 class="sec-title">问题</h4>
            ${
              report.issues.length
                ? `<div class="list">${report.issues
                    .map(
                      (item) =>
                        `<div class="item issue ${escapeHtml(item.level)}">${escapeHtml(item.message)}</div>`
                    )
                    .join('')}</div>`
                : '<p class="muted">没有发现问题</p>'
            }

            <h4 class="sec-title">嵌入表单</h4>
            ${
              report.slots.length
                ? `<div class="list">${report.slots
                    .map(
                      (slot, index) => `<button type="button" class="item" data-slot="${index}">
                      <div class="name">${escapeHtml(slot.formId)}
                        <span class="tag ${slot.rendered ? 'ok' : 'bad'}">${
                          slot.rendered ? '已渲染' : '未渲染'
                        }</span>
                        ${slot.visible ? '' : '<span class="tag warn">不可见</span>'}
                      </div>
                      <div class="sub">${escapeHtml(
                        [slot.selector, slot.section, slot.submitText].filter(Boolean).join(' · ')
                      )}</div>
                    </button>`
                    )
                    .join('')}</div>`
                : '<p class="muted">没有 .klaviyo-form-XXXXXX 嵌入位</p>'
            }

            <h4 class="sec-title">触发 / 配置</h4>
            ${
              report.triggers.length
                ? `<div class="list">${report.triggers
                    .map(
                      (trigger, index) => `<button type="button" class="item" data-trigger="${index}">
                      <div class="name">${escapeHtml(trigger.formId || '（空）')}
                        <span class="tag">${escapeHtml(trigger.attr)}</span>
                      </div>
                      <div class="sub">${escapeHtml(
                        [trigger.selector, trigger.section, trigger.text].filter(Boolean).join(' · ')
                      )}</div>
                    </button>`
                    )
                    .join('')}</div>`
                : '<p class="muted">没有 data-klaviyo-* 触发配置</p>'
            }

            <h4 class="sec-title">BIS / 到货通知</h4>
            ${
              report.bis.length
                ? `<div class="list">${report.bis
                    .map(
                      (item) => `<div class="item">
                      <div class="name">${escapeHtml(item.text || item.selector)}</div>
                      <div class="sub">${escapeHtml(item.selector)} · ${item.visible ? '可见' : '隐藏'}</div>
                    </div>`
                    )
                    .join('')}</div>`
                : '<p class="muted">没有 Back in Stock 按钮</p>'
            }

            <h4 class="sec-title">最近 klaviyoForms</h4>
            ${
              report.events.length
                ? `<div class="list">${report.events
                    .slice()
                    .reverse()
                    .map(
                      (event) => `<div class="item">
                      <div class="name">${escapeHtml(event.type || 'event')} · ${escapeHtml(
                        event.formId || '—'
                      )}</div>
                      <div class="sub">${escapeHtml(event.at)}</div>
                    </div>`
                    )
                    .join('')}</div>`
                : '<p class="muted">打开/提交表单后会出现在这里</p>'
            }

            <p class="hint">只读扫描，不提交表单 · 完整报告 → <code>window.__toolbox.klaviyoCheck.report</code></p>`
          }
        </div>
      </div>`;

    root.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.getAttribute('data-act');
        if (act === 'refresh') await api.refresh();
        if (act === 'highlight') api.highlight();
        if (act === 'copy') await api.copy();
        if (act === 'hide') api.hide();
      });
    });

    root.querySelectorAll('[data-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const index = Number(btn.getAttribute('data-slot'));
        const slot = api._live?.slots?.[index];
        if (!slot?.el) return;
        highlight(api._live ? { _els: api._live } : collectReport());
        slot.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });

    root.querySelectorAll('[data-trigger]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const index = Number(btn.getAttribute('data-trigger'));
        const trigger = api._live?.triggers?.[index];
        if (!trigger?.el) return;
        highlight(api._live ? { _els: api._live } : collectReport());
        trigger.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });

    bindPanelDrag(host, root);
  }

  function logReport(report) {
    console.group(LOG, LOG_STYLE);
    if (report.error) {
      console.warn(report.error);
    } else {
      console.log(
        `SDK ${report.sdk.loaded ? 'on' : 'off'} · company ${
          report.sdk.companyIds.join(', ') || '—'
        } · forms ${report.formIds.join(', ') || '—'}`
      );
      if (report.slots.length) {
        console.table(
          report.slots.map((slot) => ({
            formId: slot.formId,
            rendered: slot.rendered,
            visible: slot.visible,
            selector: slot.selector,
          }))
        );
      }
      if (report.issues.length) console.table(report.issues);
      console.log('完整报告 → window.__toolbox.klaviyoCheck.report');
    }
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

  function bindEvents() {
    if (runtime.onKlaviyoForms) return;
    runtime.onKlaviyoForms = (event) => {
      const detail = event?.detail || {};
      runtime.events.push({
        at: new Date().toISOString(),
        type: detail.type || '',
        formId: detail.formId || '',
        hasEmail: !!detail.metaData?.$email,
      });
      if (runtime.events.length > 30) runtime.events.shift();
      if (!runtime.disposed && api.report && !api.busy) {
        api.report.events = runtime.events.slice(-12);
        renderPanel(api.report);
      }
    };
    window.addEventListener('klaviyoForms', runtime.onKlaviyoForms);
  }

  function unbindEvents() {
    if (!runtime.onKlaviyoForms) return;
    window.removeEventListener('klaviyoForms', runtime.onKlaviyoForms);
    runtime.onKlaviyoForms = null;
  }

  async function scanWithWait() {
    const started = Date.now();
    let report = collectReport();
    const needsWait =
      report.slots.some((slot) => !slot.rendered) ||
      (report.slots.length > 0 && report.forms.length === 0);
    if (!needsWait) return collectReport({ waitedMs: 0 });

    while (Date.now() - started < WAIT_MS) {
      if (runtime.disposed) return report;
      await wait(WAIT_STEP);
      report = collectReport({ waitedMs: Date.now() - started });
      if (report.slots.length && report.slots.every((slot) => slot.rendered)) {
        return report;
      }
    }
    return collectReport({ waitedMs: Date.now() - started });
  }

  function commitReport(report) {
    api._live = report._els || null;
    api.report = publicReport(report);
    return api.report;
  }

  const api = {
    report: null,
    _live: null,
    busy: false,
    copiedAt: null,
    async refresh() {
      if (api.busy) return api.report;
      api.busy = true;
      api.copiedAt = null;
      if (api.report) renderPanel(api.report);
      try {
        const report = await scanWithWait();
        if (runtime.disposed) return publicReport(report);
        api.busy = false;
        commitReport(report);
        renderPanel(api.report);
        logReport(api.report);
        return api.report;
      } catch (err) {
        const report = collectReport({ error: err?.message || String(err) });
        api.busy = false;
        commitReport(report);
        renderPanel(api.report);
        logReport(api.report);
        return api.report;
      }
    },
    highlight() {
      highlight(api._live ? { _els: api._live } : collectReport());
      return api.report;
    },
    clearMarks() {
      clearMarks();
    },
    async copy() {
      const report = api.report || (await api.refresh());
      const ok = await copyText(JSON.stringify(report, null, 2));
      if (ok) {
        api.copiedAt = Date.now();
        if (api.report) renderPanel(api.report);
      }
      return ok;
    },
    hide() {
      runtime.disposed = true;
      api.busy = false;
      api._live = null;
      if (runtime.waitTimer) {
        window.clearTimeout(runtime.waitTimer);
        runtime.waitTimer = null;
      }
      unbindEvents();
      clearMarks();
      document.getElementById(STYLE_ID)?.remove();
      document.getElementById(PANEL_ID)?.remove();
    },
  };

  window.__toolbox = window.__toolbox || {};
  window.__toolbox[NS] = api;
  bindEvents();
  api.refresh();
})();
