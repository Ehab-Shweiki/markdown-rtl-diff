/**
 * عرض الفروقات «المنسّقة»: يقارن المستند الحالي بنسخة أساس (git HEAD أو الملف المحفوظ)
 * على مستوى كتل Markdown، ثم على مستوى الكلمات داخل الكتل المعدّلة، ويُخرج HTML معروضاً
 * (وليس نصاً خاماً) تظهر فيه الإضافات والحذوفات مضمّنة في مكانها.
 * الكتلة المعدَّلة تُزاوَج بأشبه كتلة من نوعها في النسخة الأخرى، والجدول يُقارَن صفاً بصف،
 * والقائمة بنداً ببند. منقولة من نسخة النواة في تطبيق أندرويد (docs-rtl-reader-android).
 */
import type MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';
import { diffArrays } from 'diff';
import { RenderEnv } from './renderer';

export interface Block {
  type: string;
  /** أول سطر (يبدأ من 0) */
  start: number;
  /** السطر التالي لآخر سطر */
  end: number;
  src: string;
}

export interface DiffStats {
  added: number;
  removed: number;
  modified: number;
}

export type Granularity = 'word' | 'block';

/** موحّد: التغييرات في مكانها من المستند الجديد. جنباً إلى جنب: القديم في عمود والجديد في آخر. */
export type DiffLayout = 'inline' | 'split';

// محارف من «منطقة الاستخدام الخاص» في يونيكود تُستعمل علامات مؤقتة داخل نص Markdown.
const INS_S = '';
const INS_E = '';
const DEL_S = '';
const DEL_E = '';
const MARKERS = /[-]/g;

/** يقسم المستند إلى كتل المستوى الأعلى (فقرة، عنوان، قائمة كاملة، جدول، كتلة شيفرة...). */
export function splitBlocks(md: MarkdownIt, text: string, env: RenderEnv = {}): Block[] {
  const lines = text.split(/\r?\n/);
  const tokens = md.parse(text, { ...env });
  const blocks: Block[] = [];
  for (const t of tokens) {
    if (t.level !== 0 || !t.map || t.nesting === -1) continue;
    const [start, end] = t.map;
    blocks.push({ type: t.type.replace(/_open$/, ''), start, end, src: lines.slice(start, end).join('\n') });
  }
  return blocks;
}

function normalize(src: string): string {
  return src.replace(/[ \t]+$/gm, '');
}

/** بادئة صياغة الكتلة في أول السطر (قائمة، عنوان، اقتباس، مربع مهمة) يجب ألا تُلفّ بالعلامات. */
const LINE_PREFIX = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+|#{1,6}[ \t]+|>[ \t]?)*(?:\[[ xX]\][ \t]+)?/;

/**
 * يلفّ مقطعاً من النص بعلامتي البداية والنهاية، سطراً سطراً، مع إبقاء بادئات الصياغة خارج العلامات
 * حتى لا تنكسر بنية القوائم والعناوين.
 */
function wrap(text: string, s: string, e: string, atLineStart: boolean): string {
  const parts = text.split('\n');
  return parts
    .map((line, i) => {
      if (!line) return line;
      let prefix = '';
      if (i > 0 || atLineStart) {
        const m = LINE_PREFIX.exec(line);
        if (m) {
          prefix = m[0];
          line = line.slice(prefix.length);
        }
      }
      if (!line.trim()) return prefix + line;
      // المسافات الطرفية تبقى خارج العلامات حتى لا تُفسد قواعد التأكيد (** و _)
      const lead = /^\s*/.exec(line)![0];
      const trail = /\s*$/.exec(line)![0];
      const core = line.slice(lead.length, line.length - trail.length);
      return prefix + lead + s + core + e + trail;
    })
    .join('\n');
}

/** يبني نص Markdown مدمجاً تُعلَّم فيه الكلمات المضافة والمحذوفة. */
/**
 * تقسيم إلى كلمات يدعم كل لغات يونيكود (العربية والعبرية وغيرهما) بما فيها علامات التشكيل،
 * على عكس مقسّم مكتبة diff الذي يعامل الحروف غير اللاتينية كعلامات ترقيم منفصلة.
 */
// المعادلة داخل السطر ($...$ و $`...`$) كلمة واحدة: تغيير فيها يستبدلها كلها، فلا تقع علامة داخلها
const WORD_RE = /\$`[^`\n]*`\$|\$(?=[^\s$])(?:[^$\n]*?[^\s\\$])?\$(?!\d)|[\p{L}\p{N}\p{M}_\u200C\u200D]+|\n|[^\S\n]+|[^\p{L}\p{N}\p{M}\s]/gu;
export function tokenize(s: string): string[] {
  return s.match(WORD_RE) ?? [];
}

/** أجزاء المقارنة بين نصين كلمةً كلمة، مع دمج المسافة المنفردة بين تغييرين ليظهرا عبارة واحدة. */
function changeParts(oldSrc: string, newSrc: string): { added?: boolean; removed?: boolean; value: string }[] {
  const parts = diffArrays(tokenize(oldSrc), tokenize(newSrc));
  // دمج المسافات المنفردة المتساوية بين تغييرين متتاليين حتى يظهر التغيير كعبارة واحدة
  const merged: { added?: boolean; removed?: boolean; value: string }[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const value = p.value.join('');
    const prev = parts[i - 1];
    const next = parts[i + 1];
    if (!p.added && !p.removed && /^[^\S\n]+$/.test(value) && prev && next && (prev.added || prev.removed) && (next.added || next.removed)) {
      merged.push({ removed: true, value }, { added: true, value });
      continue;
    }
    merged.push({ added: p.added, removed: p.removed, value });
  }
  return merged;
}

export function mergeWithMarkers(oldSrc: string, newSrc: string): string {
  const merged = changeParts(oldSrc, newSrc);
  // ترتيب كل سلسلة تغييرات: المحذوف أولاً ثم المضاف
  let out = '';
  for (let i = 0; i < merged.length; ) {
    if (!merged[i].added && !merged[i].removed) {
      out += merged[i++].value;
      continue;
    }
    let del = '';
    let ins = '';
    while (i < merged.length && (merged[i].added || merged[i].removed)) {
      if (merged[i].removed) del += merged[i].value;
      else ins += merged[i].value;
      i++;
    }
    if (del) out += wrap(del, DEL_S, DEL_E, out === '' || out.endsWith('\n'));
    if (ins) out += wrap(ins, INS_S, INS_E, out === '' || out.endsWith('\n'));
  }
  return out;
}

/**
 * نص جهة واحدة للعرض جنباً إلى جنب: القديم بكلماته المحذوفة معلَّمةً، أو الجديد بالمضافة.
 * النص هو نص تلك الجهة نفسه حرفاً بحرف، فلا تنكسر بنية قائمة أو فقرة.
 */
export function markSide(oldSrc: string, newSrc: string, side: 'old' | 'new'): string {
  const [s, e] = side === 'old' ? [DEL_S, DEL_E] : [INS_S, INS_E];
  let out = '';
  // سلسلة التغيير كلها تُعلَّم مرة واحدة، فتظهر العبارة المحذوفة (أو المضافة) وسماً واحداً
  let run = '';
  const flush = () => {
    if (run) out += wrap(run, s, e, out === '' || out.endsWith('\n'));
    run = '';
  };
  for (const p of changeParts(oldSrc, newSrc)) {
    if (!p.added && !p.removed) {
      flush();
      out += p.value;
    } else if (side === 'old' ? p.removed : p.added) run += p.value;
  }
  flush();
  return out;
}

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'wbr', 'col', 'area', 'source']);

/**
 * يستبدل العلامات بوسوم <ins>/<del> بعد العرض. يعيد undefined إذا تقاطعت علامة مع حدود وسم HTML
 * (أي أن الدمج كسر البنية) ليُستعمل حينها العرض على مستوى الكتلة.
 * مع `split` لا يفشل التقاطع: تُغلق العلامة قبل الوسم الذي يعبر حدّها وتُفتح بعده، فتبقى البنية
 * سليمة ويبقى ما تغيّر معلَّماً (كلمات دخلت مع تغييرها في تنسيق غامق، أو خرجت منه).
 */
export function markersToHtml(html: string, split = false): string | undefined {
  const strict = strictMarkers(html);
  return strict === undefined && split ? splitMarkers(html) : strict;
}

const MARK_OR_TAG = /[-]|<\/?([a-zA-Z][\w-]*)[^>]*?(\/?)>/g;

function strictMarkers(html: string): string | undefined {
  const re = new RegExp(MARK_OR_TAG.source, 'g');
  let open: string | undefined;
  let stack: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const tok = m[0];
    if (tok === INS_S || tok === DEL_S) {
      if (open) return undefined;
      open = tok;
      stack = [];
    } else if (tok === INS_E || tok === DEL_E) {
      if (!open || (tok === INS_E) !== (open === INS_S) || stack.length) return undefined;
      open = undefined;
    } else if (open) {
      const name = m[1].toLowerCase();
      if (VOID_TAGS.has(name) || m[2] === '/') continue;
      if (tok.startsWith('</')) {
        if (stack.pop() !== name) return undefined;
      } else stack.push(name);
    }
  }
  if (open) return undefined;
  return convertMarkers(html);
}

/** العلامات وسوماً؛ ما وقع منها داخل وسم (مثل نص alt لصورة تغيّر وصفها) يُحذف: تحويله يكسر الخاصية. */
function convertMarkers(html: string): string {
  const markers = new RegExp(`[${INS_S}${INS_E}${DEL_S}${DEL_E}]`, 'g');
  const tags: Record<string, string> = {
    [INS_S]: '<ins class="diff-ins">',
    [INS_E]: '</ins>',
    [DEL_S]: '<del class="diff-del">',
    [DEL_E]: '</del>',
  };
  return html.replace(new RegExp(`<[^>]*>|${markers.source}`, 'g'), (tok) =>
    tok.length > 1 ? tok.replace(markers, '') : tags[tok],
  );
}

/**
 * كـ strictMarkers، لكن الوسم الذي يعبر حدّ علامة (فُتح قبلها وأُغلق داخلها، أو العكس) تُغلق العلامة
 * قبله وتُفتح بعده. ما فُتح وأُغلق داخل العلامة يبقى ملفوفاً كله. يعيد undefined إن لم تتوازن الوسوم
 * نفسها أو العلامات.
 */
function splitMarkers(html: string): string | undefined {
  const re = new RegExp(MARK_OR_TAG.source, 'g');
  const toks: { at: number; end: number; mark?: string; name?: string; close?: boolean; partner?: number }[] = [];
  const stack: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[0].length === 1) {
      toks.push({ at: m.index, end: re.lastIndex, mark: m[0] });
      continue;
    }
    const name = m[1].toLowerCase();
    if (VOID_TAGS.has(name) || m[2] === '/') continue;
    const k = toks.push({ at: m.index, end: re.lastIndex, name, close: m[0].startsWith('</') }) - 1;
    if (!toks[k].close) stack.push(k);
    else {
      const o = stack.pop();
      if (o === undefined || toks[o].name !== name) return undefined;
      toks[o].partner = k;
      toks[k].partner = o;
    }
  }
  if (stack.length) return undefined;
  let out = '';
  let last = 0;
  let open: { at: number; end: number; mark: string } | undefined;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.mark === INS_S || t.mark === DEL_S) {
      if (open) return undefined;
      let end = i + 1;
      while (end < toks.length && !toks[end].mark) end++;
      open = { at: i, end, mark: t.mark };
    } else if (t.mark) {
      if (!open || (t.mark === INS_E) !== (open.mark === INS_S)) return undefined;
      open = undefined;
    } else if (open) {
      // يعبر الحد إن كان قرينه قبل بداية العلامة أو بعد نهايتها
      const p = t.partner!;
      if (p < open.at || p > open.end) {
        const [s, e] = open.mark === INS_S ? [INS_S, INS_E] : [DEL_S, DEL_E];
        out += html.slice(last, t.at) + e + html.slice(t.at, t.end) + s;
        last = t.end;
      }
    }
  }
  if (open) return undefined;
  out += html.slice(last);
  // ما بقي من علامة فارغة، أو مسافات بين وسمين تفصلها أسطر، لا يُلفّ
  return convertMarkers(out).replace(/<(ins|del) class="diff-(?:ins|del)">(\s*)<\/\1>/g, (_m, _t, ws: string) => (ws.includes('\n') || !ws ? ws : _m));
}


// ───────── الجداول: مقارنة صفاً بصف وخلية بخلية ─────────

/** خلايا صف جدول (بلا الشرطتين الخارجيتين)؛ الشرطة المهرّبة \| تبقى داخل خليتها. */
function splitRow(line: string): string[] {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '\\' && i + 1 < t.length) {
      cur += c + t[i + 1];
      i++;
    } else if (c === '|') {
      cells.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

/** هل الصفان صف واحد عُدِّل؟ نصف خلاياهما على الأقل متطابق، أو خليتهما الأولى (المفتاح) متطابقة. */
function sameRow(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  let eq = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i]) eq++;
  return eq > 0 && (eq * 2 >= a.length || (a[0] === b[0] && a[0] !== ''));
}

type RowKind = 'eq' | 'mod' | 'added' | 'removed';
interface MergedRow {
  cells: string[];
  /** خلايا الصف القديم لصف معدَّل (والرأس)، لتُعلَّم الكلمات المتغيرة في أي جهة. */
  old?: string[];
  kind: RowKind;
  /** رقم السطر داخل الجدول الجديد؛ undefined للصف المحذوف (لا وجود له فيه). */
  line?: number;
  /**
   * صف معدَّل لم تُدمج كلماته في صف واحد: يُعرض القديم (old) ثم الجديد (new) تحته، كلٌّ بكلماته
   * المتغيرة؛ other خلايا الصف الآخر منهما.
   */
  pair?: { side: 'old' | 'new'; other: string[] };
}

const wrapCell = (cell: string, s: string, e: string) => (cell ? wrap(cell, s, e, false) : cell);

/**
 * يدمج جدولين في جدول واحد: الصف الذي لم يتغيّر يبقى كما هو، والصف المعدَّل يُعرض مرة واحدة
 * وتُعلَّم فيه الكلمات المتغيرة وحدها، والصف المحذوف يبقى في مكانه (تحت الصف الذي قبله)
 * لا في آخر الجدول، والمضاف يُعلَّم. في العرض الموحّد يأتي القديم من صفوف التغيير فوق الجديد،
 * والصف المعدَّل الذي لا تُدمج كلماته في صف واحد دون كسر تنسيقه يُعرض القديم ثم الجديد تحته.
 * يعيد undefined إن اختلف عدد الأعمدة أو لم تتوازن وسومه، فيُعرض الجدولان كاملين.
 */
function renderTableDiff(
  md: MarkdownIt,
  o: Block,
  n: Block,
  env: RenderEnv,
  refs: RenderEnv['references'],
  words: boolean,
  side?: 'old' | 'new',
): string | undefined {
  const oLines = o.src.split('\n');
  const nLines = n.src.split('\n');
  if (oLines.length < 2 || nLines.length < 2) return undefined;
  const oHead = splitRow(oLines[0]);
  const nHead = splitRow(nLines[0]);
  if (oHead.length !== nHead.length) return undefined;
  const cols = nHead.length;

  const rows: MergedRow[] = [];
  // خلايا صف معدَّل كما تُعرض: مدمجة في العرض الموحّد، أو جهة واحدة جنباً إلى جنب
  const mergeCells = (a: string[], b: string[]) =>
    (side === 'old' ? a : b).map((cell, i) =>
      a[i] === b[i] || !words ? cell : side ? markSide(a[i] ?? '', b[i] ?? '', side) : mergeWithMarkers(a[i], b[i]),
    );
  // تُدمج كلمات الخلية إن بقيت علاماتها داخل حدود تنسيقها؛ كلمات دخلت مع تغييرها في ** أو خرجت منه لا تُدمج
  const inlineEnv = { ...env, references: { ...(refs || {}) } };
  const fits = (cell: string) => markersToHtml(md.renderInline(cell, inlineEnv)) !== undefined;
  const changedRow = (old: string[], cells: string[], line: number): MergedRow[] =>
    side || !words || mergeCells(old, cells).every(fits)
      ? [{ cells, old, kind: 'mod', line }]
      : [
          { cells: old, kind: 'removed', pair: { side: 'old', other: cells } },
          { cells, kind: 'added', line, pair: { side: 'new', other: old } },
        ];
  const header = nHead.some((c, i) => c !== oHead[i]);
  rows.push({ cells: nHead, old: oHead, kind: header ? 'mod' : 'eq', line: 0 });

  const oBody = oLines.slice(2).map((l) => normalize(l.trim()));
  const nBody = nLines.slice(2).map((l) => normalize(l.trim()));
  const changes = diffArrays(oBody, nBody);
  let oi = 0;
  let ni = 0;
  for (let c = 0; c < changes.length; c++) {
    const ch = changes[c];
    const count = ch.count ?? ch.value.length;
    if (!ch.added && !ch.removed) {
      for (let k = 0; k < count; k++, ni++) rows.push({ cells: splitRow(nLines[2 + ni]), kind: 'eq', line: 2 + ni });
      oi += count;
      continue;
    }
    const removed: string[][] = [];
    const added: { cells: string[]; line: number }[] = [];
    while (c < changes.length && (changes[c].added || changes[c].removed)) {
      const cc = changes[c];
      const k = cc.count ?? cc.value.length;
      for (let i = 0; i < k; i++) {
        if (cc.removed) removed.push(splitRow(oLines[2 + oi++]));
        else {
          added.push({ cells: splitRow(nLines[2 + ni]), line: 2 + ni });
          ni++;
        }
      }
      c++;
    }
    c--;
    // الصف المضاف يُزاوَج بأول صف محذوف يشبهه؛ ما قبله من المحذوفات يبقى في مكانه فوقه، والمضاف
    // الذي لا يشبه محذوفاً ينتظر تحت المحذوفات التي قبل المزاوجة التالية: القديم فوق والجديد تحته
    let r = 0;
    const waiting: MergedRow[] = [];
    for (const a of added) {
      const j = removed.findIndex((old, idx) => idx >= r && sameRow(old, a.cells));
      if (j === -1) {
        waiting.push({ cells: a.cells, kind: 'added', line: a.line });
        continue;
      }
      while (r < j) rows.push({ cells: removed[r++], kind: 'removed' });
      rows.push(...waiting.splice(0), ...changedRow(removed[r++], a.cells, a.line));
    }
    while (r < removed.length) rows.push({ cells: removed[r++], kind: 'removed' });
    rows.push(...waiting);
  }

  // جنباً إلى جنب: الجهة القديمة بلا الصفوف المضافة، والجديدة بلا المحذوفة
  const shown = rows.filter((r, i) => i === 0 || !(side === 'old' && r.kind === 'added') && !(side === 'new' && r.kind === 'removed'));
  // صف من زوج: كلماته المحذوفة (القديم) أو المضافة (الجديد) وحدها معلَّمة
  const pairCells = (r: MergedRow, p: NonNullable<MergedRow['pair']>) =>
    r.cells.map((cell, i) => {
      const other = p.other[i] ?? '';
      if (cell === other) return cell;
      return p.side === 'old' ? markSide(cell, other, 'old') : markSide(other, cell, 'new');
    });
  const cellsOf = (r: MergedRow) =>
    r.pair ? pairCells(r, r.pair) : r.kind === 'mod' || (r.kind === 'eq' && r.old) ? mergeCells(r.old!, r.cells) : r.cells;
  // نص Markdown المدمج: الصف المحذوف كل خلاياه بعلامة الحذف، والمضاف كل خلاياه بعلامة الإضافة
  const src = [
    '| ' + cellsOf(rows[0]).join(' | ') + ' |',
    side === 'old' ? oLines[1] : nLines[1],
    ...shown.slice(1).map((r) => {
      const cells = cellsOf(r).slice(0, cols);
      while (cells.length < cols) cells.push('');
      const text = r.pair
        ? cells
        : r.kind === 'removed'
          ? cells.map((x) => wrapCell(x, DEL_S, DEL_E))
          : r.kind === 'added' && words
            ? cells.map((x) => wrapCell(x, INS_S, INS_E))
            : cells;
      return '| ' + text.join(' | ') + ' |';
    }),
  ].join('\n');
  // علامة تعبر حدّ تنسيق في جهة واحدة (جنباً إلى جنب، أو صف من زوج) تُقسم عنده ولا يسقط الجدول
  const html = markersToHtml(
    md.render(src, { ...env, references: { ...(refs || {}) }, lineOffset: n.start, noLines: side === 'old' }),
    true,
  );
  if (html === undefined) return undefined;
  if (side === 'old') {
    let k = 0;
    return html.replace(/<tr([^>]*)>/g, (m, attrs: string) => {
      const row = shown[k++];
      const cls = row?.kind === 'removed' ? 'diff-removed' : row?.kind === 'mod' ? 'diff-mod' : '';
      if (!cls) return m;
      return /\sclass="/.test(attrs) ? `<tr${attrs.replace(/\sclass="([^"]*)"/, (_c, x: string) => ` class="${x} ${cls}"`)}>` : `<tr${attrs} class="${cls}">`;
    });
  }

  // صفوف <tr> بالترتيب: الرأس ثم الأجسام. تُصحَّح أرقام أسطرها وتُوسَم بما حدث لها
  let k = 0;
  const fixed = html.replace(/<tr([^>]*)>/g, (_m, attrs: string) => {
    const row = shown[k++];
    if (!row) return _m;
    let a = attrs.replace(/\sdata-line(?:-end)?="\d+"/g, '').replace(/\sclass="([^"]*)"/, (_c, cls: string) => ` class="${cls}"`);
    const cls = row.kind === 'removed' ? 'diff-removed' : row.kind === 'added' ? 'diff-added' : row.kind === 'mod' ? 'diff-mod' : '';
    if (cls) a = /\sclass="/.test(a) ? a.replace(/\sclass="([^"]*)"/, (_c, x: string) => ` class="${x} ${cls}"`) : `${a} class="${cls}"`;
    if (row.line !== undefined) a += ` data-line="${n.start + row.line}" data-line-end="${n.start + row.line + 1}"`;
    return `<tr${a}>`;
  });
  // نهاية الجدول كما في المستند الجديد (الصفوف المحذوفة لا تحسب)
  return fixed.replace(/(<table[^>]*?)data-line-end="\d+"/, `$1data-line-end="${n.end}"`);
}

// ───────── المزاوجة: أي محذوف هو المضاف نفسه بعد تعديله ─────────

/** كلمات نص (ما فيه حرف أو رقم، بلا صياغة ولا مسافات) وعدد مرات كل منها. */
function wordBag(src: string): Map<string, number> {
  const bag = new Map<string, number>();
  for (const w of tokenize(src)) {
    if (!/[\p{L}\p{N}]/u.test(w)) continue;
    const k = w.toLowerCase();
    bag.set(k, (bag.get(k) ?? 0) + 1);
  }
  return bag;
}

/** شبه نصين بكلماتهما، من 0 إلى 1: ضعف الكلمات المشتركة على مجموع كلماتهما (معامل دايس). */
export function likeness(a: string, b: string): number {
  return bagLikeness(wordBag(a), wordBag(b));
}

function bagLikeness(a: Map<string, number>, b: Map<string, number>): number {
  let na = 0;
  let nb = 0;
  for (const v of a.values()) na += v;
  for (const v of b.values()) nb += v;
  if (!na || !nb) return 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  let common = 0;
  for (const [w, v] of small) common += Math.min(v, big.get(w) ?? 0);
  return (2 * common) / (na + nb);
}

/** نصّان يشتركان في نصف كلماتهما على الأقل نصٌّ واحد عُدِّل. */
const ALIKE = 0.5;
/** فوق هذا العدد من الأزواج الممكنة في سلسلة تغييرات واحدة لا تُوازَن الكلمات (تبقى المزاوجة في المكان). */
const MAX_PAIRS = 40000;

/** خطوة من المقارنة: r رقم العنصر في القديم، و a رقمه في الجديد. */
export type Step =
  | { kind: 'eq'; r: number; a: number }
  | { kind: 'pair'; r: number; a: number }
  | { kind: 'added'; a: number }
  | { kind: 'removed'; r: number };

export interface Side {
  /** ما يُقارَن به التطابق التام */
  keys: string[];
  /** ما تُوازَن به الكلمات */
  texts: string[];
  /** نوع العنصر: لا يُزاوَج إلا عنصران من نوع واحد */
  kinds: string[];
}

/**
 * يرتّب سلسلة متجاورة من المحذوفات والمضافات. كل مضاف يُزاوَج بأشبه محذوف من نوعه (أكبر مجموع
 * للشبه، بلا تقاطع فيبقى ترتيب المستندين)، لا بالمحذوف التالي في الترتيب. وما بقي بين زوجين:
 * إن كان له الشكل نفسه في الجهتين (inPlace) فهو كُتب في مكانه عنصراً بعنصر، وإلا فهو حذف وإضافة،
 * المضاف أولاً ثم المحذوف تحته.
 */
function alignRun(o: Side, n: Side, rs: number[], as: number[], inPlace: boolean): Step[] {
  const nr = rs.length;
  const na = as.length;
  const pairs: [number, number][] = [];
  if (nr && na && nr * na <= MAX_PAIRS) {
    const bagsR = rs.map((i) => wordBag(o.texts[i]));
    const bagsA = as.map((j) => wordBag(n.texts[j]));
    const w = new Float64Array(nr * na);
    for (let i = 0; i < nr; i++)
      for (let j = 0; j < na; j++) {
        const s = o.kinds[rs[i]] === n.kinds[as[j]] ? bagLikeness(bagsR[i], bagsA[j]) : 0;
        w[i * na + j] = s >= ALIKE ? s : -1;
      }
    // أكبر مجموع للشبه بأزواج لا تتقاطع (كأطول تسلسل مشترك، بوزن)
    const W = na + 1;
    const dp = new Float64Array((nr + 1) * W);
    for (let i = 1; i <= nr; i++)
      for (let j = 1; j <= na; j++) {
        let best = Math.max(dp[(i - 1) * W + j], dp[i * W + j - 1]);
        const s = w[(i - 1) * na + j - 1];
        if (s > 0) best = Math.max(best, dp[(i - 1) * W + j - 1] + s);
        dp[i * W + j] = best;
      }
    let i = nr;
    let j = na;
    while (i > 0 && j > 0) {
      const s = w[(i - 1) * na + j - 1];
      if (s > 0 && dp[i * W + j] === dp[(i - 1) * W + j - 1] + s) {
        pairs.push([i - 1, j - 1]);
        i--;
        j--;
      } else if (dp[i * W + j] === dp[(i - 1) * W + j]) i--;
      else j--;
    }
    pairs.reverse();
  }

  const steps: Step[] = [];
  let r = 0;
  let a = 0;
  const gap = (rEnd: number, aEnd: number) => {
    const same =
      inPlace && rEnd - r === aEnd - a && rEnd > r && rs.slice(r, rEnd).every((x, k) => o.kinds[x] === n.kinds[as[a + k]]);
    if (same) for (let k = 0; k < rEnd - r; k++) steps.push({ kind: 'pair', r: rs[r + k], a: as[a + k] });
    else {
      for (let k = a; k < aEnd; k++) steps.push({ kind: 'added', a: as[k] });
      for (let k = r; k < rEnd; k++) steps.push({ kind: 'removed', r: rs[k] });
    }
    r = rEnd;
    a = aEnd;
  };
  for (const [pr, pa] of pairs) {
    gap(pr, pa);
    steps.push({ kind: 'pair', r: rs[pr], a: as[pa] });
    r = pr + 1;
    a = pa + 1;
  }
  gap(nr, na);
  return steps;
}

/** يقارن تسلسلين: المتطابق تماماً يبقى، وكل سلسلة تغييرات بينهما تُرتَّب بـ alignRun. */
export function alignSteps(o: Side, n: Side, inPlace: boolean): Step[] {
  const steps: Step[] = [];
  let oi = 0;
  let ni = 0;
  const changes = diffArrays(o.keys, n.keys);
  for (let c = 0; c < changes.length; c++) {
    const ch = changes[c];
    if (!ch.added && !ch.removed) {
      for (let k = 0; k < ch.value.length; k++) steps.push({ kind: 'eq', r: oi++, a: ni++ });
      continue;
    }
    const rs: number[] = [];
    const as: number[] = [];
    while (c < changes.length && (changes[c].added || changes[c].removed)) {
      const cc = changes[c];
      for (let k = 0; k < cc.value.length; k++) {
        if (cc.removed) rs.push(oi++);
        else as.push(ni++);
      }
      c++;
    }
    c--;
    steps.push(...alignRun(o, n, rs, as, inPlace));
  }
  return steps;
}

const blockSide = (blocks: Block[]): Side => ({
  keys: blocks.map((b) => normalize(b.src)),
  texts: blocks.map((b) => b.src),
  kinds: blocks.map((b) => b.type),
});

// ───────── القوائم: مقارنة بنداً ببند ─────────

interface ListItem {
  /** أول سطر للبند داخل كتلة القائمة، والسطر التالي لآخر سطر فيه (بلا الأسطر الفارغة بعده) */
  start: number;
  end: number;
  /** مربع المهمة كما كُتب مع المسافة بعده ([ ] أو [x])، أو فارغ */
  box: string;
  /** نص البند بلا علامته، وأسطره التالية بلا إزاحة البند */
  body: string[];
}

interface ListParts {
  ordered: boolean;
  /** علامة البنود: - أو * أو +، أو . أو ) بعد الرقم */
  markup: string;
  /** رقم البند الأول في القائمة المرقّمة */
  first: number;
  /** بين بنودها أسطر فارغة (فقرات) */
  loose: boolean;
  items: ListItem[];
}

const LIST_BLOCK = /^(bullet_list|ordered_list)$/;
const ITEM_START = /^( {0,3})([-*+]|\d{1,9}[.)])( *)(.*)$/;
const TASK_BOX = /^\[[ xX]\][ \t]+/;

/** بنود قائمة من المستوى الأعلى؛ undefined إن لم تُفهم (إزاحة بمحرف جدولة مثلاً) فتُقارَن القائمة كتلةً. */
function listParts(md: MarkdownIt, b: Block, env: RenderEnv): ListParts | undefined {
  const tokens = md.parse(b.src, { ...env, noLines: true });
  const top = tokens.filter((t) => t.level === 0 && t.nesting === 1);
  if (top.length !== 1 || !LIST_BLOCK.test(top[0].type.replace(/_open$/, ''))) return undefined;
  const lines = b.src.split('\n');
  const items: ListItem[] = [];
  let markup = '';
  for (const t of tokens) {
    if (t.type !== 'list_item_open' || t.level !== 1 || !t.map) continue;
    markup = t.markup;
    const start = t.map[0];
    let end = t.map[1];
    while (end > start + 1 && !lines[end - 1].trim()) end--;
    const own = lines.slice(start, end);
    if (own.some((l) => /^ *\t/.test(l))) return undefined;
    const m = ITEM_START.exec(own[0]);
    if (!m) return undefined;
    // بداية نص البند كما يحسبها CommonMark: بعد العلامة ومسافاتها، أو بعد مسافة واحدة لشيفرة مزاحة أو سطر فارغ
    const pad = !m[4] || m[3].length > 4 ? 1 : m[3].length;
    const width = m[1].length + m[2].length + pad;
    let first = own[0].slice(width);
    const box = TASK_BOX.exec(first)?.[0] ?? '';
    first = first.slice(box.length);
    const rest = own.slice(1).map((l) => l.slice(Math.min(width, /^ */.exec(l)![0].length)));
    items.push({ start, end, box, body: [first, ...rest] });
  }
  if (!items.length) return undefined;
  return {
    ordered: top[0].type === 'ordered_list_open',
    markup,
    first: Number(top[0].attrGet('start') ?? 1),
    loose: tokens.some((t) => t.type === 'paragraph_open' && t.level === 2 && !t.hidden),
    items,
  };
}

const itemSide = (items: ListItem[]): Side => ({
  keys: items.map((i) => normalize(i.box + i.body.join('\n'))),
  texts: items.map((i) => i.body.join('\n')),
  kinds: items.map(() => 'item'),
});

interface ShownItem {
  kind: 'eq' | 'mod' | 'added' | 'removed';
  box: string;
  body: string[];
  num: number;
  /** البند في المستند الجديد (لأرقام الأسطر)؛ لا يوجد للمحذوف */
  line?: ListItem;
}

/**
 * يدمج قائمتين في قائمة واحدة كما يُدمج الجدول: البند الذي لم يتغيّر يبقى، والمعدَّل يُعرض مرة واحدة
 * بكلماته المتغيرة معلَّمة، والمحذوف في مكانه، والمضاف موسوماً. side: جهة واحدة للعرض جنباً إلى جنب.
 * يعيد undefined إن لم تُفهم القائمتان أو انكسرت البنية، فتُقارَن القائمة كتلةً كما كانت.
 */
function renderListDiff(
  md: MarkdownIt,
  o: Block,
  n: Block,
  env: RenderEnv,
  refs: RenderEnv['references'],
  words: boolean,
  side?: 'old' | 'new',
): string | undefined {
  const op = listParts(md, o, env);
  const np = listParts(md, n, env);
  if (!op || !np || op.ordered !== np.ordered) return undefined;
  // البند المضاف أو المحذوف كله تُعلَّم كلماته كصف الجدول، إن كان نصاً لا تكسره العلامات (لا سياج ولا HTML ولا شيفرة مزاحة)
  const mark = (body: string[], s: string, e: string) =>
    words && !body.some((l) => /^\s*(?:`{3,}|~{3,}|\$\$|<)|^ {4,}\S/.test(l)) ? wrap(body.join('\n'), s, e, true).split('\n') : body;
  const shown: ShownItem[] = [];
  for (const s of alignSteps(itemSide(op.items), itemSide(np.items), false)) {
    const oi = s.kind === 'added' ? undefined : op.items[s.r];
    const ni = s.kind === 'removed' ? undefined : np.items[s.a];
    const oNum = s.kind === 'added' ? 0 : op.first + s.r;
    const nNum = s.kind === 'removed' ? 0 : np.first + s.a;
    if (side === 'old' ? !oi : side === 'new' ? !ni : false) continue;
    if (s.kind === 'pair') {
      const a = oi!.body.join('\n');
      const b = ni!.body.join('\n');
      const body = !words ? (side === 'old' ? a : b) : side ? markSide(a, b, side) : mergeWithMarkers(a, b);
      shown.push({ kind: 'mod', box: side === 'old' ? oi!.box : ni!.box, body: body.split('\n'), num: side === 'old' ? oNum : nNum, line: ni });
    } else if (s.kind === 'removed') {
      shown.push({ kind: 'removed', box: oi!.box, body: mark(oi!.body, DEL_S, DEL_E), num: oNum });
    } else if (s.kind === 'added') {
      shown.push({ kind: 'added', box: ni!.box, body: mark(ni!.body, INS_S, INS_E), num: nNum, line: ni });
    } else if (side === 'old') {
      shown.push({ kind: 'eq', box: oi!.box, body: oi!.body, num: oNum });
    } else {
      shown.push({ kind: 'eq', box: ni!.box, body: ni!.body, num: nNum, line: ni });
    }
  }

  // نص القائمة المدمجة بعلامة واحدة لكل البنود (علامتان مختلفتان تقسمان القائمة في CommonMark)
  const own = side === 'old' ? op : np;
  const src: string[] = [];
  const starts: number[] = [];
  for (const item of shown) {
    if (own.loose && src.length) src.push('');
    starts.push(src.length);
    const prefix = own.ordered ? `${item.num}${own.markup} ` : `${own.markup} `;
    const pad = ' '.repeat(prefix.length);
    item.body.forEach((l, k) => src.push(k === 0 ? prefix + item.box + l : l ? pad + l : l));
  }

  const renderEnv: RenderEnv = { ...env, references: { ...(refs || {}) }, noLines: true };
  const tokens = md.parse(src.join('\n'), renderEnv);
  const items = tokens.filter((t) => t.type === 'list_item_open' && t.level === 1);
  if (items.length !== shown.length || tokens.filter((t) => t.level === 0 && t.nesting === 1).length !== 1) return undefined;
  const setLines = (t: Token, start: number, end: number) => {
    t.attrSet('data-line', String(start));
    t.attrSet('data-line-end', String(end));
    t.attrJoin('class', 'code-line');
  };
  let k = -1;
  for (const t of tokens) {
    if (t.type === 'list_item_open' && t.level === 1) {
      const item = shown[++k];
      const cls = item.kind === 'removed' ? 'diff-removed' : item.kind === 'added' ? 'diff-added' : item.kind === 'mod' ? 'diff-mod' : '';
      if (cls) t.attrJoin('class', cls);
      // في القائمة المدمجة المرقّمة: المحذوف برقمه القديم، وما سواه برقمه في الجديد
      if (own.ordered && !side) t.attrSet('value', String(item.num));
    }
    if (side === 'old' || !t.map || t.nesting < 0) continue;
    if (t.level === 0) {
      setLines(t, n.start, n.end);
      continue;
    }
    const line = shown[k]?.line;
    if (!line) continue;
    // سطر داخل البند المعروض ← سطره في البند الجديد (البند المعدَّل المدمج قد يزيد أسطراً: تُحسب على آخر سطر)
    const last = line.end - line.start - 1;
    const at = (x: number) => n.start + line.start + Math.max(0, Math.min(last, x - starts[k]));
    setLines(t, at(t.map[0]), at(t.map[1] - 1) + 1);
  }
  return markersToHtml(md.renderer.render(tokens, md.options, renderEnv));
}

const BLOCK_LEVEL_ONLY = /^(table|html_block|hr|math_block)$/;
/** كتلة معادلة أو مخطط: تُقارَن كاملةً (القديمة والجديدة)، لا كلمةً كلمة داخل نصها. */
const RICH_FENCE = /^\s*(?:`{3,}|~{3,})\s*(?:math|mermaid)\b/;
const wholeBlock = (b: Block): boolean => BLOCK_LEVEL_ONLY.test(b.type) || (b.type === 'fence' && RICH_FENCE.test(b.src));

export interface DiffRenderResult {
  html: string;
  stats: DiffStats;
}

/**
 * يعرض المستند الحالي مع إبراز الفروقات مقارنةً بالأساس.
 * @param env بيئة العرض (الاتجاه، تعريفات الروابط المرجعية...)
 */
export function renderDiff(
  md: MarkdownIt,
  oldText: string,
  newText: string,
  env: RenderEnv,
  granularity: Granularity = 'word',
  layout: DiffLayout = 'inline',
): DiffRenderResult {
  if (layout === 'split') return renderSplit(md, oldText, newText, env, granularity);
  // نحلل المستندين كاملين أولاً لجمع تعريفات الروابط المرجعية
  const oldEnv: RenderEnv = { ...env };
  md.parse(oldText, oldEnv);
  const newEnv: RenderEnv = { ...env };
  md.parse(newText, newEnv);

  const oldBlocks = splitBlocks(md, oldText, env);
  const newBlocks = splitBlocks(md, newText, env);

  const renderBlock = (b: Block, refs: RenderEnv['references'], extra: Partial<RenderEnv> = {}) =>
    md.render(b.src, { ...env, references: { ...(refs || {}) }, lineOffset: b.start, ...extra });

  const stats: DiffStats = { added: 0, removed: 0, modified: 0 };
  const out: string[] = [];
  // ما يُلفّ في كتلة تغيير يُوازَن، فلا يبتلع وسمٌ لم يُغلق ما بعده؛ الكتل التي لم تتغيّر تبقى كما هي
  const bal = (html: string) => balanceHtml(html).html;

  const emitRemoved = (b: Block) => {
    stats.removed++;
    out.push(`<div class="diff-block diff-removed" data-diff="removed">${bal(renderBlock(b, oldEnv.references, { noLines: true }))}</div>`);
  };
  const emitAdded = (b: Block) => {
    stats.added++;
    out.push(`<div class="diff-block diff-added" data-diff="added" data-line="${b.start}">${bal(renderBlock(b, newEnv.references))}</div>`);
  };
  const emitModified = (o: Block, n: Block) => {
    stats.modified++;
    // جدول: صفاً بصف، فلا يُحذف ويُضاف ما لم يتغيّر
    if (o.type === 'table' && n.type === 'table') {
      const refs = { ...(oldEnv.references || {}), ...(newEnv.references || {}) };
      const table = renderTableDiff(md, o, n, env, refs, granularity === 'word');
      if (table !== undefined) {
        out.push(`<div class="diff-block diff-modified" data-diff="modified" data-line="${n.start}">${table}</div>`);
        return;
      }
    }
    // قائمة: بنداً ببند، فالبند المحذوف والمضاف يُقرآن كذلك لا كلماتٍ تغيّرت عبر البنود
    if (LIST_BLOCK.test(o.type) && o.type === n.type) {
      const refs = { ...(oldEnv.references || {}), ...(newEnv.references || {}) };
      const list = renderListDiff(md, o, n, env, refs, granularity === 'word');
      if (list !== undefined) {
        out.push(`<div class="diff-block diff-modified" data-diff="modified" data-line="${n.start}">${list}</div>`);
        return;
      }
    }
    if (granularity === 'word' && o.type === n.type && !wholeBlock(n)) {
      const merged = mergeWithMarkers(o.src, n.src);
      const html = md.render(merged, {
        ...env,
        references: { ...(oldEnv.references || {}), ...(newEnv.references || {}) },
        lineOffset: n.start,
      });
      const withTags = markersToHtml(html);
      if (withTags !== undefined) {
        out.push(`<div class="diff-block diff-modified" data-diff="modified" data-line="${n.start}">${bal(withTags)}</div>`);
        return;
      }
    }
    // احتياطي: الكتلة القديمة ثم الجديدة تحتها، وفي كلٍّ كلماتها المحذوفة أو المضافة ما أمكن
    // (لم تُدمج لأن تغييرها عبر حدود تنسيق، فتُعلَّم في كل جهة وتُقسم العلامة عند تلك الحدود)
    const sides = granularity === 'word' && o.type === n.type && !wholeBlock(n);
    const side = (b: Block, which: 'old' | 'new', refs: RenderEnv['references'], extra: Partial<RenderEnv> = {}) =>
      (sides && markersToHtml(md.render(markSide(o.src, n.src, which), { ...env, references: { ...(refs || {}) }, lineOffset: b.start, ...extra }), true)) ||
      renderBlock(b, refs, extra);
    out.push(
      `<div class="diff-block diff-modified diff-modified-split" data-diff="modified" data-line="${n.start}">` +
        `<div class="diff-removed">${bal(side(o, 'old', oldEnv.references, { noLines: true }))}</div>` +
        `<div class="diff-added">${bal(side(n, 'new', newEnv.references))}</div></div>`,
    );
  };

  // كل كتلة معدَّلة تُزاوَج بأشبه كتلة من نوعها في الجهة الأخرى، لا بالتالية في الترتيب
  for (const s of alignSteps(blockSide(oldBlocks), blockSide(newBlocks), true)) {
    if (s.kind === 'eq') out.push(renderBlock(newBlocks[s.a], newEnv.references));
    else if (s.kind === 'pair') emitModified(oldBlocks[s.r], newBlocks[s.a]);
    else if (s.kind === 'added') emitAdded(newBlocks[s.a]);
    else emitRemoved(oldBlocks[s.r]);
  }

  return { html: out.join('\n').replace(MARKERS, ''), stats };
}

// ───────── توازن وسوم HTML الخام ─────────

/** عناصر لا إغلاق لها. */
const VOID_ELEMENTS = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;
/** عناصر نصها خام لا وسوم فيه. */
const RAW_TAGS = /^(script|style|textarea|title|xmp)$/;
/**
 * حاويات تُحمل إلى الكتل التالية في جهتها، فيبقى ما بعدها باتجاهها ومحاذاتها كما في الملف.
 * غيرها يُغلق في كتلته: `details` مثلاً لو فُتح من جديد في كل كتلة لطوى ما فيها من تغييرات.
 */
const CARRIED_TAGS = /^(div|section|article|center|main|header|footer|aside|nav)$/;
/** ما يُغلق ضمناً بفتح وسم (بحسب المتصفح): الفقرة بحاوية، والبند ببند... */
const IMPLIED_END: Record<string, RegExp> = {
  p: /^(address|article|aside|blockquote|details|div|dl|fieldset|figure|footer|form|h[1-6]|header|hr|main|nav|ol|p|pre|section|table|ul)$/,
  li: /^li$/,
  dt: /^(dt|dd)$/,
  dd: /^(dt|dd)$/,
  option: /^option$/,
};
/** تعليق، أو تعريف، أو وسم فتح أو إغلاق (القيم بين علامتي اقتباس قد تحوي «>»). */
const TAG_RE = /<!--[\s\S]*?-->|<![^>]*>|<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

/** وسم مفتوح: اسمه، ونصه ليُفتح من جديد في الكتلة التالية. */
export interface OpenTag {
  name: string;
  open: string;
}

/**
 * يوازن HTML كتلة واحدة: يُسقط وسم إغلاق لا فتح له، ويغلق ما بقي مفتوحاً في آخرها،
 * فلا تبتلع كتلةٌ كـ`<div dir="rtl">` في أول ملف (كثير من ملفات README) ما بعدها من صفوف المقارنة
 * وكتلها، فيظهر كل شيء في عمود واحد.
 * @param carried حاويات بقيت مفتوحة من الكتل السابقة في الجهة نفسها: تُفتح أولاً، وإغلاقها إن جاء يغلقها.
 * @returns HTML متوازناً، والحاويات التي بقيت مفتوحة في آخره لتحملها الكتلة التالية.
 */
export function balanceHtml(html: string, carried: readonly OpenTag[] = []): { html: string; open: OpenTag[] } {
  const stack: OpenTag[] = [...carried];
  const out: string[] = carried.map((t) => t.open);
  const closeFrom = (i: number) => {
    for (let k = stack.length - 1; k >= i; k--) out.push(`</${stack[k].name}>`);
    stack.length = i;
  };
  let last = 0;
  const re = new RegExp(TAG_RE.source, 'g');
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[2] === undefined) continue; // تعليق أو تعريف
    const name = m[2].toLowerCase();
    out.push(html.slice(last, m.index));
    last = re.lastIndex;
    if (m[1]) {
      const i = stack.map((t) => t.name).lastIndexOf(name);
      if (i < 0) continue; // إغلاق بلا فتح: يُسقط
      closeFrom(i + 1);
      stack.pop();
      out.push(m[0]);
      continue;
    }
    const top = stack[stack.length - 1];
    if (top && IMPLIED_END[top.name]?.test(name)) stack.pop();
    out.push(m[0]);
    if (VOID_ELEMENTS.test(name) || /\/\s*$/.test(m[3])) continue;
    if (RAW_TAGS.test(name)) {
      const end = html.toLowerCase().indexOf(`</${name}`, last);
      const close = end < 0 ? -1 : html.indexOf('>', end);
      if (close < 0) {
        stack.push({ name, open: m[0] });
        break;
      }
      re.lastIndex = close + 1; // نصه وإغلاقه يُنسخان كما هما مع ما بعده
      continue;
    }
    stack.push({ name, open: m[0] });
  }
  out.push(html.slice(last));
  const open = stack.filter((t) => CARRIED_TAGS.test(t.name)).map((t) => ({ name: t.name, open: t.open.replace(/\sid\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, '') }));
  closeFrom(0);
  return { html: out.join(''), open };
}

// ───────── جنباً إلى جنب ─────────

/** صف من عمودين: الجهة القديمة (بلا أرقام أسطر، فلا تُختار للتعليق) والجديدة. */
function sbsRow(kind: 'eq' | 'added' | 'removed' | 'modified', oldHtml?: string, newHtml?: string, newLine?: number): string {
  const cell = (cls: string, html: string | undefined, mark: string) =>
    html === undefined ? `<div class="${cls} sbs-void"></div>` : `<div class="${cls}${mark}">${html}</div>`;
  const chg = kind === 'eq' ? '' : ` sbs-chg sbs-${kind}`;
  const line = newLine !== undefined ? ` data-sbs-line="${newLine}"` : '';
  return (
    `<div class="sbs-row${chg}" data-diff="${kind}"${line}>` +
    cell('sbs-old', oldHtml, kind === 'eq' ? '' : ' sbs-del') +
    cell('sbs-new', newHtml, kind === 'eq' ? '' : ' sbs-add') +
    '</div>'
  );
}

/**
 * المقارنة جنباً إلى جنب: الكتل بالمطابقة نفسها، كل كتلة صف؛ في الكتلة المعدّلة تُعلَّم الكلمات
 * المحذوفة في جهتها القديمة والمضافة في الجديدة، والجدول المعدَّل جدولان يُعلَّم في كلٍّ صفوفه،
 * والقائمة المعدَّلة قائمتان يُعلَّم في كلٍّ بنوده.
 */
function renderSplit(md: MarkdownIt, oldText: string, newText: string, env: RenderEnv, granularity: Granularity): DiffRenderResult {
  const oldEnv: RenderEnv = { ...env };
  md.parse(oldText, oldEnv);
  const newEnv: RenderEnv = { ...env };
  md.parse(newText, newEnv);
  const oldBlocks = splitBlocks(md, oldText, env);
  const newBlocks = splitBlocks(md, newText, env);
  const both = { ...(oldEnv.references || {}), ...(newEnv.references || {}) };
  const render = (src: string, refs: RenderEnv['references'], extra: Partial<RenderEnv>) =>
    md.render(src, { ...env, references: { ...(refs || {}) }, ...extra });
  const oldHtml = (b: Block) => render(b.src, oldEnv.references, { lineOffset: b.start, noLines: true });
  const newHtml = (b: Block) => render(b.src, newEnv.references, { lineOffset: b.start });

  const stats: DiffStats = { added: 0, removed: 0, modified: 0 };
  const out: string[] = [];
  // كل خلية تُوازَن، والحاوية المفتوحة في جهةٍ (`<div dir="rtl">` في أول الملف) تُحمل إلى خلايا جهتها التالية
  const carried: Record<'old' | 'new', OpenTag[]> = { old: [], new: [] };
  const bal = (side: 'old' | 'new', html: string | undefined) => {
    if (html === undefined) return undefined;
    const r = balanceHtml(html, carried[side]);
    carried[side] = r.open;
    return r.html;
  };
  const row = (kind: Parameters<typeof sbsRow>[0], left: string | undefined, right?: string, line?: number) =>
    sbsRow(kind, bal('old', left), bal('new', right), line);
  const modified = (o: Block, n: Block) => {
    stats.modified++;
    const words = granularity === 'word';
    if (o.type === 'table' && n.type === 'table') {
      const left = renderTableDiff(md, o, n, env, both, words, 'old');
      const right = renderTableDiff(md, o, n, env, both, words, 'new');
      if (left !== undefined && right !== undefined) return out.push(row('modified', left, right, n.start));
    }
    if (LIST_BLOCK.test(o.type) && o.type === n.type) {
      const left = renderListDiff(md, o, n, env, both, words, 'old');
      const right = renderListDiff(md, o, n, env, both, words, 'new');
      if (left !== undefined && right !== undefined) return out.push(row('modified', left, right, n.start));
    }
    if (words && o.type === n.type && !wholeBlock(n)) {
      // علامة تعبر حدّ تنسيق (كلمات دخلت مع تغييرها في ** أو خرجت منه) تُقسم عنده
      const left = markersToHtml(render(markSide(o.src, n.src, 'old'), both, { lineOffset: o.start, noLines: true }), true);
      const right = markersToHtml(render(markSide(o.src, n.src, 'new'), both, { lineOffset: n.start }), true);
      if (left !== undefined && right !== undefined) return out.push(row('modified', left, right, n.start));
    }
    out.push(row('modified', oldHtml(o), newHtml(n), n.start));
  };

  for (const s of alignSteps(blockSide(oldBlocks), blockSide(newBlocks), true)) {
    if (s.kind === 'eq') out.push(row('eq', oldHtml(oldBlocks[s.r]), newHtml(newBlocks[s.a])));
    else if (s.kind === 'pair') modified(oldBlocks[s.r], newBlocks[s.a]);
    else if (s.kind === 'added') {
      stats.added++;
      out.push(row('added', undefined, newHtml(newBlocks[s.a]), newBlocks[s.a].start));
    } else {
      stats.removed++;
      out.push(row('removed', oldHtml(oldBlocks[s.r])));
    }
  }
  return { html: `<div class="sbs">${out.join('\n').replace(MARKERS, '')}</div>`, stats };
}
