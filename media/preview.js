// سكربت نافذة المعاينة (يعمل داخل الـ webview)
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const L = window.__labels || {};
  const content = document.getElementById('content');
  const toolbar = document.getElementById('toolbar');
  const userStyle = document.getElementById('user-style');
  // السكربتات التي تُحمَّل لاحقاً (KaTeX و Mermaid) تأخذ nonce هذا السكربت، وإلا ترفضها سياسة الأمان
  const scriptNonce = (document.currentScript && document.currentScript.nonce) || '';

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

      // طريقة العرض: تلقائي (بعرض المعاينة)، أو في مكانها، أو جنباً إلى جنب
      const lay = el('select', { title: L.layout, 'aria-label': L.layout });
      for (const [v, label] of [['auto', L.layoutAuto], ['inline', L.layoutInline], ['sideBySide', L.layoutSideBySide]]) {
        const o = el('option', { value: v }, label);
        if ((last.diff.choice || 'auto') === v) o.selected = true;
        lay.append(o);
      }
      lay.addEventListener('change', () => vscode.postMessage({ type: 'setLayout', layout: lay.value }));
      toolbar.append(lay);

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
    // في العرض جنباً إلى جنب كل تغيير صف
    const blocks = Array.from(content.querySelectorAll('.diff-block, .sbs-chg'));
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
      content.classList.toggle('sbs-mode', !!msg.diff && msg.diff.layout === 'split');
      const y = window.scrollY;
      content.innerHTML = msg.html;
      const seq = ++renderSeq;
      void enhance(content, () => seq === renderSeq);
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

  // ───────── عرض المعاينة: يحدد الترتيب التلقائي للمقارنة ─────────
  let resizeTimer;
  let lastWidth = window.innerWidth;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (window.innerWidth === lastWidth) return;
      lastWidth = window.innerWidth;
      vscode.postMessage({ type: 'viewport', width: lastWidth });
    }, 150);
  });

  // ───────── المعادلات (KaTeX) والمخططات (Mermaid) ─────────
  // لا تُحمَّل المكتبتان إلا حين يكون في المستند ما يحتاجهما، ومن ملفات الإضافة نفسها (لا شبكة).
  // إن تعذّر الرسم يبقى نص المعادلة أو المخطط ظاهراً.
  let renderSeq = 0;
  let diagrams = 0;
  const loaded = new Map();

  function load(file) {
    let p = loaded.get(file);
    if (!p) {
      p = new Promise((resolve, reject) => {
        const css = file.endsWith('.css');
        const e = document.createElement(css ? 'link' : 'script');
        if (css) {
          e.rel = 'stylesheet';
          e.href = `${window.__vendor}/${file}`;
        } else {
          e.nonce = scriptNonce;
          e.src = `${window.__vendor}/${file}`;
        }
        e.onload = () => resolve();
        e.onerror = () => {
          loaded.delete(file);
          reject(new Error(`${file} could not be loaded`));
        };
        document.head.appendChild(e);
      });
      loaded.set(file, p);
    }
    return p;
  }

  /** يمنع المخطط من أن يصغر عن نصف حجمه، فما كان أعرض يُمرَّر أفقياً ولا يضيع نصه. */
  function keepReadable(svg) {
    const width = svg && svg.viewBox && svg.viewBox.baseVal && svg.viewBox.baseVal.width;
    if (width) svg.style.minWidth = `${Math.round(width * 0.5)}px`;
  }

  /** سطر الخطأ، ثم تفصيله كما كتبه Mermaid بخط ثابت العرض. */
  function diagramError(message) {
    const [first, ...rest] = message.split('\n');
    const note = document.createElement('div');
    note.className = 'mermaid-error';
    note.textContent = `${L.diagramError || 'The diagram could not be drawn'}: ${first}`;
    const detail = rest.join('\n').trim();
    if (detail) {
      const pre = document.createElement('pre');
      pre.className = 'mermaid-error-detail';
      pre.dir = 'ltr';
      pre.textContent = detail;
      note.appendChild(pre);
    }
    return note;
  }

  const darkTheme = () => document.body.classList.contains('vscode-dark') || document.body.classList.contains('vscode-high-contrast');

  async function enhance(root, stillCurrent) {
    const math = Array.from(root.querySelectorAll('.math[data-tex]'));
    const charts = Array.from(root.querySelectorAll('.mermaid-block'));
    const jobs = [];
    if (math.length) {
      jobs.push(
        Promise.all([load('katex.min.js'), load('katex.min.css')])
          .then(() => {
            const katex = window.katex;
            if (!katex || !stillCurrent()) return;
            for (const m of math) {
              const display = m.classList.contains('math-display');
              const target = display ? m.querySelector('.math-src') || m : m;
              const box = display ? document.createElement('div') : target;
              katex.render(m.dataset.tex || '', box, { displayMode: display, throwOnError: false });
              if (box !== target) target.replaceWith(box);
              m.classList.add('math-done');
            }
          })
          .catch(() => math.forEach((m) => m.classList.add('math-failed'))),
      );
    }
    if (charts.length) {
      jobs.push(
        load('mermaid.tiny.js')
          .then(async () => {
            const mermaid = window.mermaid;
            if (!mermaid) throw new Error('mermaid did not start');
            mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: darkTheme() ? 'dark' : 'default', fontFamily: 'inherit' });
            for (const c of charts) {
              if (!stillCurrent()) return;
              const src = c.querySelector('.mermaid-src');
              if (!src) continue;
              try {
                const { svg } = await mermaid.render(`mmd-${++diagrams}`, src.textContent || '');
                if (!stillCurrent()) return;
                const box = document.createElement('div');
                box.className = 'mermaid-svg';
                box.innerHTML = svg;
                keepReadable(box.querySelector('svg'));
                src.replaceWith(box);
              } catch (e) {
                // Mermaid يترك عنصر الخطأ في الصفحة: يُزال، ويبقى النص مع سطر يقول لماذا
                const stray = document.getElementById(`dmmd-${diagrams}`);
                if (stray) stray.remove();
                c.appendChild(diagramError(String((e && e.message) || e)));
              }
            }
          })
          .catch(() => charts.forEach((c) => c.classList.add('mermaid-failed'))),
      );
    }
    await Promise.all(jobs);
  }

  vscode.postMessage({ type: 'ready', width: window.innerWidth });
})();
