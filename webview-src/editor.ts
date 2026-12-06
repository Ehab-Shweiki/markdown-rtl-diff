/**
 * المحرر المنسّق (WYSIWYG) داخل الـ webview.
 * مبني على مكتبة @vscode/markdown-editor (MIT) — المحرّك نفسه الذي يستخدمه «Markdown Editor» المدمج في VS Code —
 * ويضيف: الاتجاه التلقائي/اليدوي لكل كتلة، تصحيح الأسهم وHome/End في فقرات RTL،
 * وعرض الفروقات مضمّنة في النافذة نفسها مع علامات ملوّنة في الهامش.
 */
import {
  EditorController,
  EditorModel,
  EditorView,
  OffsetRange,
  Selection,
  StringEdit,
  StringReplacement,
  StringValue,
} from '@vscode/markdown-editor';
import { autorun } from '@vscode/observables';
import { majorityDirection, stripNonProse } from '../src/rtl';
import 'katex/dist/katex.min.css';
import '@vscode/markdown-editor/editor.css';
import '@vscode/markdown-editor/themes/vscode-default.css';
import './editor.css';

type Direction = 'auto' | 'rtl' | 'ltr';
type Resolved = 'rtl' | 'ltr';

interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

interface ViewState {
  mode: Direction;
  dominant: Resolved;
  directionSource: 'frontmatter' | 'manual' | 'setting';
  diff: { baseline: string; source: string } | null;
  /** الأساس المختار: ref | git | saved | commit:<hash> */
  baseline: string;
  baselineOptions: { value: string; label: string; title?: string; group?: string }[];
  /** تنبيه (مثل عدم توفّر git لهذا الملف). */
  notice?: string;
  /** جانب في مقارنة جنباً إلى جنب. */
  side?: 'original' | 'modified';
  readonly: boolean;
  textDiffAvailable: boolean;
  appearance?: { fontFamily: string; fontSize: number; lineHeight: number; granularity: 'word' | 'block' };
}

interface InitMessage extends ViewState {
  type: 'init';
  text: string;
  labels: Record<string, string>;
}

const vscode = acquireVsCodeApi();
const post = (m: unknown) => vscode.postMessage(m);

// ───────────── اكتشاف الاتجاه ─────────────

/** عناصر لا يدل نصها على لغة الكتابة: الشيفرة والمعادلات وعلامات Markdown (ومنها عناوين الروابط). */
const NON_PROSE = 'code, pre, kbd, samp, .katex, .md-inline-math, .md-math-block, .md-marker, .md-glue, .md-code-block-container, .md-diff-decoration';

/** نص الكتلة «الخاص» بها لتحديد اتجاهها: بلا الشيفرة والعلامات، وبلا القوائم المتداخلة داخل عنصر قائمة. */
function blockText(el: Element): string {
  let out = '';
  const isItem = el.matches('li');
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = n.parentElement;
    if (!parent) continue;
    const skip = parent.closest(NON_PROSE);
    if (skip && skip !== el && el.contains(skip)) {
      out += ' ';
      continue;
    }
    if (isItem) {
      const nested = parent.closest('ul, ol');
      if (nested && el.contains(nested)) {
        out += ' ';
        continue;
      }
    }
    out += n.textContent ?? '';
  }
  return out;
}

/** بادئة صياغة السطر (عنوان، قائمة، اقتباس، مربع مهمة) التي لا يُبدأ منها النص الفعلي. */
const LINE_PREFIX = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+|#{1,6}[ \t]+|>[ \t]?)*(?:\[[ xX]\][ \t]+)?/;

// ───────────── الحالة ─────────────

let model: EditorModel;
let view: EditorView;
let labels: Record<string, string> = {};
let state: ViewState;
/** آخر نص نعلم أن المضيف يملكه (لتجنّب الإرسال المكرر). */
let hostText = '';
let applyingHostText = false;
let sendTimer: number | undefined;
let changeIndex = -1;

const toolbar = document.getElementById('toolbar')!;
const host = document.getElementById('host')!;

// ───────────── المزامنة مع المضيف ─────────────

function currentText(): string {
  return model.sourceText.get().value;
}

/** يرسل النص الحالي فوراً إن تغيّر (يُستدعى قبل الحفظ والتراجع وعند فقد التركيز). */
function flush(): void {
  clearTimeout(sendTimer);
  sendTimer = undefined;
  const text = currentText();
  if (text === hostText) return;
  hostText = text;
  post({ type: 'edit', text });
}

/** تجميع الكتابة المتتابعة في تعديل واحد حتى يتراجع «تراجع» عن كلمة/عبارة لا عن حرف. */
function scheduleSend(): void {
  clearTimeout(sendTimer);
  sendTimer = window.setTimeout(flush, 250);
}

/** يطبّق نصاً قادماً من المضيف (تعديل خارجي، تراجع، إعادة تحميل) مع الحفاظ على موضع المؤشر. */
function applyHostText(text: string): void {
  clearTimeout(sendTimer);
  sendTimer = undefined;
  hostText = text;
  const old = currentText();
  if (old === text) return;
  let start = 0;
  const max = Math.min(old.length, text.length);
  while (start < max && old.charCodeAt(start) === text.charCodeAt(start)) start++;
  let endOld = old.length;
  let endNew = text.length;
  while (endOld > start && endNew > start && old.charCodeAt(endOld - 1) === text.charCodeAt(endNew - 1)) {
    endOld--;
    endNew--;
  }
  const edit = new StringEdit([StringReplacement.replace(OffsetRange.fromTo(start, endOld), text.slice(start, endNew))]);
  applyingHostText = true;
  try {
    model.replaceSourceText(new StringValue(text), edit);
  } finally {
    applyingHostText = false;
  }
}

// ───────────── الاتجاه ─────────────

let dirFrame = 0;
function scheduleApplyDirection(): void {
  if (dirFrame) return;
  dirFrame = requestAnimationFrame(() => {
    dirFrame = 0;
    applyDirection();
  });
}

function applyDirection(): void {
  const root = view.element;
  const manual = state.mode !== 'auto';
  let changed = false;
  const setDir = (el: HTMLElement, d: string | null) => {
    if (el.getAttribute('dir') === d) return;
    if (d) el.setAttribute('dir', d);
    else el.removeAttribute('dir');
    changed = true;
  };
  setDir(root, manual ? state.mode : state.dominant);
  root.classList.toggle('mdrtl-manual', manual);
  root.querySelectorAll<HTMLElement>('.md-block, li, th, td').forEach((el) => {
    if (el.matches('.md-code-block, .md-code-block-container, pre, .md-math-block')) setDir(el, 'ltr');
    else if (manual) setDir(el, null);
    else setDir(el, majorityDirection(blockText(el)) ?? null);
  });
  if (decorateTableDiffs(root)) changed = true;
  // تغيّر الاتجاه يحرّك الكلمات دون أن يتغيّر حجم المحتوى، فنعيد رسم إبراز الفروقات
  if (changed) refreshDiffHighlights();
  markNestedChanges(root);
  updateStats();
}

/** مجموع عرض أسطر النص الظاهر داخل عنصر (بلا حدود العناصر نفسها). */
function textWidth(el: Element): number {
  let w = 0;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent?.trim()) continue;
    range.selectNodeContents(n);
    for (const r of Array.from(range.getClientRects())) w += r.width;
  }
  return w;
}

/**
 * المكتبة تعلّم الكتل العليا المتغيّرة فقط؛ أما داخل القوائم والجداول والاقتباسات فترسم إبراز الكلمات وحده.
 * نستنتج هنا الكتل الداخلية التي يمسّها الإبراز ونعلّمها (مضافة/معدّلة) لتظهر لها أشرطة الهامش
 * وتدخل في العدّاد والتنقل بين التغييرات.
 */
function markNestedChanges(root: HTMLElement): void {
  const docEl = root.querySelector<HTMLElement>('.md-document');
  const docBox = state.diff && docEl ? docEl.getBoundingClientRect() : undefined;
  const boxes = (sel: string) => (docBox ? Array.from(root.querySelectorAll(sel), (r) => r.getBoundingClientRect()) : []);
  const ins = boxes('.md-diff-ins-rect');
  const del = boxes('.md-diff-del-rect');
  root.querySelectorAll<HTMLElement>('.md-paragraph, .md-heading, .md-code-block, tr').forEach((el) => {
    let kind: '' | 'added' | 'modified' = '';
    if (docBox && el.parentElement !== docEl && !el.closest('.md-diff-added, .md-diff-modified, .md-diff-decoration')) {
      const box = el.getBoundingClientRect();
      const hit = (r: DOMRect) => r.top < box.bottom - 1 && r.bottom > box.top + 1 && r.left < box.right + 1 && r.right > box.left - 1;
      const insW = ins.filter(hit).reduce((sum, r) => sum + r.width, 0);
      const delHit = del.some(hit) || (el.matches('tr') && !!el.querySelector('[data-mdrtl-old]'));
      if (insW > 0 || delHit) {
        const tw = textWidth(el);
        kind = !delHit && tw > 0 && insW >= tw * 0.9 ? 'added' : 'modified';
      }
    }
    el.classList.toggle('mdrtl-added', kind === 'added');
    el.classList.toggle('mdrtl-modified', kind === 'modified');
    if (kind && docBox && !el.matches('tr')) {
      // موضع الشريط: على مسافة ثابتة من بداية المستند (اليمين في RTL)، محاذياً لأشرطة الكتل العليا
      const b = el.getBoundingClientRect();
      const offset = getComputedStyle(el).direction === 'rtl' ? docBox.right - b.right : b.left - docBox.left;
      el.style.setProperty('--mdrtl-bar-offset', `${Math.round(offset + 38)}px`);
    }
  });
}

/** نص خلية بلا علامات Markdown (| والمسافات الملحقة بها). */
function cellText(cell: Element): string {
  const clone = cell.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('.md-glue, .md-marker').forEach((g) => g.remove());
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** الكلمات المحذوفة من القيمة القديمة للخلية (مقارنة كلمات بأطول تتابع مشترك)، مجمّعة بـ «…». */
export function deletedWords(oldText: string, newText: string): string {
  const a = oldText.split(' ').filter(Boolean);
  const b = newText.split(' ').filter(Boolean);
  if (!a.length) return '';
  if (a.length * b.length > 250_000) return oldText; // خلية ضخمة: القيمة القديمة كاملة
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const runs: string[][] = [];
  let run: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length) {
    if (j < b.length && a[i] === b[j]) {
      if (run.length) runs.push(run), (run = []);
      i++, j++;
    } else if (j < b.length && lcs[i][j + 1] >= lcs[i + 1][j]) {
      j++;
    } else {
      run.push(a[i++]);
    }
  }
  if (run.length) runs.push(run);
  return runs.map((r) => r.join(' ')).join(' … ');
}

/**
 * في الجداول تضع المكتبة الخلية القديمة كخلية إضافية قبل الخلية المعدّلة فتنكسر أعمدة الصف.
 * نخفي تلك الخلية ونعرض الكلمات المحذوفة منها فقط، مشطوبة داخل الخلية الجديدة نفسها
 * (الكلمات المضافة يبرزها الإبراز الأخضر المعتاد).
 */
function decorateTableDiffs(root: HTMLElement): boolean {
  let changed = false;
  const seen = new Set<Element>();
  root.querySelectorAll<HTMLElement>('tr > .md-diff-decoration').forEach((dec) => {
    const cell = dec.nextElementSibling;
    const orig = dec.querySelector('td, th');
    if (!cell || !orig || !cell.matches('td, th')) return;
    const removed = deletedWords(cellText(orig), cellText(cell));
    seen.add(cell);
    if (cell.getAttribute('data-mdrtl-old') !== removed) {
      cell.setAttribute('data-mdrtl-old', removed);
      changed = true;
    }
  });
  root.querySelectorAll('[data-mdrtl-old]').forEach((cell) => {
    if (seen.has(cell)) return;
    cell.removeAttribute('data-mdrtl-old');
    changed = true;
  });
  return changed;
}

/**
 * تعيد المكتبة رسم مستطيلات إبراز الكلمات فقط عند تغيّر حجم المحتوى.
 * بعد تحميل الخطوط أو تغيير الاتجاه تتحرك الكلمات دون تغيّر الحجم، فنغيّر الارتفاع بكسلاً واحداً ثم نعيده.
 */
let refreshPending = false;
function refreshDiffHighlights(): void {
  if (refreshPending || !state?.diff || !view) return;
  const content = view.element.querySelector<HTMLElement>('.md-editor-content');
  if (!content) return;
  refreshPending = true;
  requestAnimationFrame(() => {
    const prev = content.style.minHeight;
    content.style.minHeight = `${content.getBoundingClientRect().height + 1}px`;
    requestAnimationFrame(() => {
      content.style.minHeight = prev;
      refreshPending = false;
    });
  });
}

/**
 * نص الفقرة المحيطة بالسطر: إن كان سطر فقرة عادياً تُضم إليه الأسطر المجاورة غير الفارغة التي بلا بادئة،
 * فيتطابق اتجاه المؤشر مع اتجاه الفقرة المعروضة (المحسوب بأغلبية كلماتها).
 */
function paragraphAround(text: string, start: number, end: number): string {
  const lines = text.split('\n');
  let idx = text.slice(0, start).split('\n').length - 1;
  const plain = (l: string | undefined) => l !== undefined && l.trim() !== '' && (LINE_PREFIX.exec(l)?.[0].length ?? 0) === 0 && !/^\s*(\||```|~~~)/.test(l);
  if (!plain(lines[idx])) return text.slice(start, end);
  let a = idx;
  let b = idx;
  while (plain(lines[a - 1])) a--;
  while (plain(lines[b + 1])) b++;
  return lines.slice(a, b + 1).join('\n');
}

/** اتجاه السطر الذي فيه المؤشر (من النص المصدر، فلا يعتمد على بنية الصفحة). */
function caretLine(): { start: number; end: number; contentStart: number; dir: Resolved } | undefined {
  const sel = model.selection.get();
  if (!sel) return undefined;
  const text = currentText();
  const offset = sel.active;
  const start = text.lastIndexOf('\n', offset - 1) + 1;
  let end = text.indexOf('\n', offset);
  if (end < 0) end = text.length;
  const line = text.slice(start, end);
  const prefix = LINE_PREFIX.exec(line)?.[0].length ?? 0;
  const dir: Resolved =
    state.mode !== 'auto' ? state.mode : majorityDirection(stripNonProse(paragraphAround(text, start, end))) ?? state.dominant;
  return { start, end, contentStart: start + prefix, dir };
}

/**
 * المكتبة تفترض اتجاهاً من اليسار إلى اليمين في التنقل بالأسهم وHome/End.
 * في فقرة RTL نقلب السهمين (السهم الأيسر يتقدّم منطقياً) ونجعل Home/End لبداية السطر ونهايته منطقياً.
 */
function installRtlKeyboardFix(): void {
  const swap: Record<string, string> = { ArrowLeft: 'ArrowRight', ArrowRight: 'ArrowLeft' };
  view.element.addEventListener(
    'keydown',
    (e: KeyboardEvent & { __mdrtl?: boolean }) => {
      if (e.__mdrtl || e.isComposing) return;
      const isArrow = e.key in swap;
      const isHomeEnd = (e.key === 'Home' || e.key === 'End') && !e.ctrlKey && !e.metaKey && !e.altKey;
      if (!isArrow && !isHomeEnd) return;
      const line = caretLine();
      if (!line || line.dir !== 'rtl') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (isHomeEnd) {
        const sel = model.selection.get()!;
        const target = e.key === 'Home' ? (sel.active === line.contentStart ? line.start : line.contentStart) : line.end;
        const next = e.shiftKey ? sel.withActive(target) : Selection.collapsed(target);
        model.selection.set(next, undefined);
        return;
      }
      const ev = new KeyboardEvent('keydown', {
        key: swap[e.key],
        code: swap[e.key],
        shiftKey: e.shiftKey,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        metaKey: e.metaKey,
        bubbles: true,
        cancelable: true,
      }) as KeyboardEvent & { __mdrtl?: boolean };
      ev.__mdrtl = true;
      (e.target as HTMLElement).dispatchEvent(ev);
    },
    true,
  );
}

// ───────────── الفروقات ─────────────

function diffBlocks(): HTMLElement[] {
  return Array.from(view.element.querySelectorAll<HTMLElement>('.md-diff-added, .md-diff-modified, .md-diff-decoration, .mdrtl-added, .mdrtl-modified'))
    .filter((el) => !el.closest('.md-diff-decoration')?.isSameNode(el) || el.querySelector('.md-diff-removed'))
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
}

function updateStats(): void {
  const el = document.getElementById('stats');
  if (!el || !state.diff) return;
  const added = view.element.querySelectorAll('.md-diff-added, .mdrtl-added').length;
  const modified = view.element.querySelectorAll('.md-diff-modified, .mdrtl-modified').length;
  const removed = view.element.querySelectorAll('.md-diff-decoration .md-diff-removed').length;
  const original = state.side === 'original';
  const text =
    added + modified + removed === 0
      ? labels.noChanges
      : original
        ? `−${added} ${labels.removed}  ~${modified} ${labels.modified}`
        : `+${added} ${labels.added}  ~${modified} ${labels.modified}  −${removed} ${labels.removed}`;
  if (el.textContent !== text) el.textContent = text;
}

function gotoChange(delta: number): void {
  const blocks = diffBlocks();
  if (!blocks.length) return;
  changeIndex = (changeIndex + delta + blocks.length) % blocks.length;
  const b = blocks[changeIndex];
  b.scrollIntoView({ block: 'center', behavior: 'smooth' });
  b.classList.remove('mdrtl-flash');
  void b.offsetWidth;
  b.classList.add('mdrtl-flash');
}

/** الخط وحجمه وارتفاع السطر من إعدادات الإضافة (متغيرات سمة المكتبة)، ودقة الفروقات. */
function applyAppearance(): void {
  const a = state.appearance;
  const root = document.documentElement.style;
  if (!a) return;
  if (a.fontFamily) root.setProperty('--markdown-font-family', a.fontFamily);
  else root.removeProperty('--markdown-font-family');
  root.setProperty('--markdown-font-size', `${a.fontSize}px`);
  root.setProperty('--markdown-line-height', String(a.lineHeight));
  document.body.classList.toggle('mdrtl-block-granularity', a.granularity === 'block');
}

function applyReadonly(): void {
  model.readonlyMode.set(state.readonly, undefined);
}

function applyDiffState(): void {
  model.baseline.set(state.diff ? new StringValue(state.diff.baseline) : undefined, undefined);
  document.body.classList.toggle('mdrtl-diff', !!state.diff);
  document.body.classList.toggle('mdrtl-original-side', state.side === 'original');
  changeIndex = -1;
  scheduleApplyDirection();
  setTimeout(refreshDiffHighlights, 400);
}

// ───────────── شريط الأدوات ─────────────

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean | undefined>, ...children: (string | Node)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...children);
  return e;
}

function renderToolbar(): void {
  toolbar.textContent = '';
  const fromFile = state.directionSource === 'frontmatter';
  const seg = el('div', { class: 'segmented', role: 'group', 'aria-label': labels.direction, title: fromFile ? labels.fromFile : labels.direction });
  for (const d of ['auto', 'rtl', 'ltr'] as const) {
    const b = el('button', { class: state.mode === d ? 'active' : undefined, 'aria-pressed': String(state.mode === d), disabled: fromFile }, labels[d]);
    b.addEventListener('click', () => post({ type: 'setDirection', dir: d }));
    seg.append(b);
  }
  toolbar.append(seg);

  const diffBtn = el('button', { class: 'toggle' + (state.diff ? ' active' : ''), 'aria-pressed': String(!!state.diff), title: labels.diffTitle }, '± ' + labels.diff);
  diffBtn.addEventListener('click', () => post({ type: 'toggleDiff' }));
  toolbar.append(diffBtn);

  if (state.diff) {
    if (state.side === 'original') toolbar.append(el('span', { class: 'note side', title: labels.originalSideTitle }, labels.originalSide));
    const sel = el('select', { title: labels.compareWith, 'aria-label': labels.compareWith });
    let group: HTMLOptGroupElement | undefined;
    for (const o of state.baselineOptions) {
      const opt = el('option', { value: o.value, title: o.title, selected: o.value === state.baseline }, o.label);
      if (o.group) {
        if (group?.label !== o.group) sel.append((group = el('optgroup', { label: o.group })));
        group.append(opt);
      } else {
        group = undefined;
        sel.append(opt);
      }
    }
    sel.addEventListener('change', () => post({ type: 'setBaseline', baseline: sel.value }));
    toolbar.append(sel);
    if (state.notice) toolbar.append(el('span', { class: 'note', title: state.notice }, '⚠'));
    toolbar.append(el('span', { id: 'stats', class: 'stat' }));
    const prev = el('button', { title: labels.prev, 'aria-label': labels.prev }, '↑');
    prev.addEventListener('click', () => gotoChange(-1));
    const next = el('button', { title: labels.next, 'aria-label': labels.next }, '↓');
    next.addEventListener('click', () => gotoChange(1));
    toolbar.append(prev, next);
    if (state.textDiffAvailable) {
      const td = el('button', { title: labels.textDiffTitle }, '⇆ ' + labels.textDiff);
      td.addEventListener('click', () => post({ type: 'openTextDiff' }));
      toolbar.append(td);
    }
  }
  if (state.readonly) toolbar.append(el('span', { class: 'note' }, '🔒 ' + labels.readonly));
  const src = el('button', { class: 'end', title: labels.showSource }, '{ }');
  src.addEventListener('click', () => {
    flush();
    post({ type: 'showSource' });
  });
  toolbar.append(src);
  updateStats();
}

// ───────────── الإنشاء ─────────────

function start(init: InitMessage): void {
  labels = init.labels;
  state = init;
  hostText = init.text;
  toolbar.setAttribute('dir', labels.uiDir || 'ltr');

  model = new EditorModel();
  model.sourceText.set(new StringValue(init.text), undefined);
  view = new EditorView(model, {
    classNames: ['md-theme-vscode-default'],
    presentation: 'editing',
    highlightActiveBlock: false,
    diffDecorationsActive: true,
    showReadonlyToggle: false,
    onOpenLink: (url: string) => {
      flush();
      post({ type: 'openLink', href: url });
    },
    onToggleCheckbox: (item, checked) => model.setTaskCheckboxChecked(item, checked),
  });
  host.appendChild(view.element);
  new EditorController(model, view, {
    historyStrategy: {
      undo: () => {
        flush();
        post({ type: 'history', command: 'undo' });
      },
      redo: () => {
        flush();
        post({ type: 'history', command: 'redo' });
      },
    },
  });

  // كل تغيير في النص من المستخدم يُرسل (مجمّعاً) إلى المضيف
  autorun((reader) => {
    model.sourceText.read(reader);
    if (!applyingHostText) scheduleSend();
  });

  new MutationObserver(scheduleApplyDirection).observe(view.element, { subtree: true, childList: true, characterData: true });
  // الخطوط التي تُحمَّل بعد الرسم الأول تغيّر مواضع الكلمات
  document.fonts.addEventListener('loadingdone', refreshDiffHighlights);
  void document.fonts.ready.then(refreshDiffHighlights);
  installRtlKeyboardFix();

  // الحفظ: أرسل التعديلات المعلّقة قبل أن يعالج VS Code الاختصار
  window.addEventListener(
    'keydown',
    (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) flush();
    },
    true,
  );
  window.addEventListener('blur', flush);
  // لجانبَي المقارنة جنباً إلى جنب: يعرف المضيف أيّ جانب تعمل عليه أوامر المحرر
  window.addEventListener('focus', () => post({ type: 'focus' }));
  document.addEventListener('visibilitychange', flush);

  renderToolbar();
  applyAppearance();
  applyReadonly();
  applyDiffState();
  if (!state.readonly) view.focus();
}

window.addEventListener('message', (event: MessageEvent) => {
  const msg = event.data;
  switch (msg?.type) {
    case 'init':
      if (!model) start(msg as InitMessage);
      break;
    case 'update':
      if (model) applyHostText(msg.text);
      break;
    case 'state': {
      if (!model) break;
      const diffChanged = JSON.stringify(state.diff) !== JSON.stringify(msg.state.diff);
      state = msg.state;
      renderToolbar();
      applyAppearance();
      applyReadonly();
      if (diffChanged) applyDiffState();
      else scheduleApplyDirection();
      break;
    }
    case 'flush':
      if (model) flush();
      post({ type: 'flushed', id: msg.id });
      break;
  }
});

post({ type: 'ready' });
