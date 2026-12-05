// سكربت نافذة المعاينة (يعمل داخل الـ webview)
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const L = window.__labels || {};
  const content = document.getElementById('content');
  const toolbar = document.getElementById('toolbar');
  const userStyle = document.getElementById('user-style');

  let state = vscode.getState() || {};
  let last = null;
  let ignoreScrollUntil = 0;
  let firstUpdate = true;
  let changeIndex = -1;

  // ───────── شريط الأدوات ─────────
  function el(tag, attrs, children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'onclick') e.addEventListener('click', v);
      else if (v !== undefined && v !== false) e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of [].concat(children || [])) e.append(c);
    return e;
  }

  function renderToolbar() {
    if (!last) return;
    toolbar.textContent = '';
    const fromFile = last.directionSource === 'frontmatter';
    const seg = el('div', { class: 'segmented', role: 'group', 'aria-label': L.direction, title: fromFile ? L.fromFile : L.direction });
    for (const d of ['auto', 'rtl', 'ltr']) {
      seg.append(
        el('button', {
          class: last.mode === d ? 'active' : '',
          'aria-pressed': String(last.mode === d),
          disabled: fromFile,
          onclick: () => vscode.postMessage({ type: 'setDirection', dir: d }),
        }, L[d]),
      );
    }
    toolbar.append(seg);

    const diffOn = !!last.diff;
    toolbar.append(
      el('button', {
        class: 'toggle' + (diffOn ? ' active' : ''),
        'aria-pressed': String(diffOn),
        title: L.diffTitle,
        onclick: () => vscode.postMessage({ type: 'toggleDiff' }),
      }, '± ' + L.diff),
    );

    if (diffOn) {
      const sel = el('select', { title: L.diffTitle });
      for (const b of ['git', 'saved']) {
        const o = el('option', { value: b }, L[b]);
        if (last.diff.source === b) o.selected = true;
        sel.append(o);
      }
      if (last.diff.source === 'empty') sel.append(el('option', { value: '', selected: true, disabled: true }, L.empty));
      sel.addEventListener('change', () => vscode.postMessage({ type: 'setBaseline', baseline: sel.value }));
      toolbar.append(sel);

      const s = last.diff.stats || { added: 0, removed: 0, modified: 0 };
      const total = s.added + s.removed + s.modified;
      if (total === 0) {
        toolbar.append(el('span', { class: 'stat' }, L.noChanges));
      } else {
        toolbar.append(
          el('span', { class: 'stat stat-added' }, `+${s.added} ${L.added}`),
          el('span', { class: 'stat stat-modified' }, `~${s.modified} ${L.modified}`),
          el('span', { class: 'stat stat-removed' }, `−${s.removed} ${L.removed}`),
          el('button', { title: L.prev, 'aria-label': L.prev, onclick: () => gotoChange(-1) }, '↑'),
          el('button', { title: L.next, 'aria-label': L.next, onclick: () => gotoChange(1) }, '↓'),
        );
      }
    }
  }

  function gotoChange(delta) {
    const blocks = Array.from(content.querySelectorAll('.diff-block'));
    if (!blocks.length) return;
    changeIndex = (changeIndex + delta + blocks.length) % blocks.length;
    const b = blocks[changeIndex];
    b.scrollIntoView({ block: 'center', behavior: 'smooth' });
    b.classList.remove('flash');
    void b.offsetWidth;
    b.classList.add('flash');
  }

  // ───────── مزامنة التمرير ─────────
  function lineElements() {
    return Array.from(content.querySelectorAll('[data-line]')).map((e) => ({ el: e, line: Number(e.getAttribute('data-line')) }));
  }

  function scrollToLine(line) {
    const els = lineElements();
    if (!els.length) return;
    let prev = els[0];
    let next;
    for (const e of els) {
      if (e.line <= line) prev = e;
      else {
        next = e;
        break;
      }
    }
    const prevTop = prev.el.getBoundingClientRect().top + window.scrollY;
    let y = prevTop;
    if (next && next.line > prev.line) {
      const nextTop = next.el.getBoundingClientRect().top + window.scrollY;
      y = prevTop + ((line - prev.line) / (next.line - prev.line)) * (nextTop - prevTop);
    }
    ignoreScrollUntil = Date.now() + 200;
    window.scrollTo(0, Math.max(0, y - toolbar.offsetHeight - 4));
  }

  function topVisibleLine() {
    const offset = toolbar.offsetHeight;
    const els = lineElements();
    for (let i = 0; i < els.length; i++) {
      const r = els[i].el.getBoundingClientRect();
      if (r.bottom > offset) {
        if (r.top >= offset || r.height === 0) return els[i].line;
        const next = els[i + 1];
        const span = next ? next.line - els[i].line : 1;
        const frac = (offset - r.top) / r.height;
        return els[i].line + Math.floor(frac * span);
      }
    }
    return undefined;
  }

  let scrollTimer;
  window.addEventListener('scroll', () => {
    if (Date.now() < ignoreScrollUntil) return;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      const line = topVisibleLine();
      if (line !== undefined) vscode.postMessage({ type: 'didScroll', line });
    }, 50);
  }, { passive: true });

  // ───────── التفاعل ─────────
  document.addEventListener('dblclick', (e) => {
    const target = e.target.closest && e.target.closest('[data-line]');
    if (target) vscode.postMessage({ type: 'openLine', line: Number(target.getAttribute('data-line')) });
  });

  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href');
    e.preventDefault();
    if (href.startsWith('#')) {
      let id = href.slice(1);
      try { id = decodeURIComponent(id); } catch (_) { /* تجاهل */ }
      const t = document.getElementById(id) || document.getElementById(id.toLowerCase());
      if (t) t.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    vscode.postMessage({ type: 'openLink', href });
  });

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (msg.type === 'update') {
      const resourceChanged = state.resource !== msg.resource;
      last = msg;
      content.setAttribute('dir', msg.dir);
      content.classList.toggle('diff-mode', !!msg.diff);
      const y = window.scrollY;
      content.innerHTML = msg.html;
      const s = msg.style || {};
      userStyle.textContent =
        `.markdown-body{font-size:${Number(s.fontSize) || 14}px;line-height:${Number(s.lineHeight) || 1.6};` +
        (s.fontFamily ? `font-family:${String(s.fontFamily).replace(/[;{}<>]/g, '')};` : '') + '}';
      renderToolbar();
      changeIndex = -1;
      if ((firstUpdate || resourceChanged) && typeof msg.line === 'number') scrollToLine(msg.line);
      else {
        ignoreScrollUntil = Date.now() + 100;
        window.scrollTo(0, y);
      }
      firstUpdate = false;
      state = { resource: msg.resource };
      vscode.setState(state);
    } else if (msg.type === 'scrollToLine') {
      scrollToLine(msg.line);
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
