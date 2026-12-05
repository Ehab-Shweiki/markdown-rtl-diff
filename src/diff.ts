/**
 * عرض الفروقات «المنسّقة»: يقارن المستند الحالي بنسخة أساس (git HEAD أو الملف المحفوظ)
 * على مستوى كتل Markdown، ثم على مستوى الكلمات داخل الكتل المعدّلة، ويُخرج HTML معروضاً
 * (وليس نصاً خاماً) تظهر فيه الإضافات والحذوفات مضمّنة في مكانها.
 */
import type MarkdownIt from 'markdown-it';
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
const WORD_RE = /[\p{L}\p{N}\p{M}_\u200C\u200D]+|\n|[^\S\n]+|[^\p{L}\p{N}\p{M}\s]/gu;
function tokenize(s: string): string[] {
  return s.match(WORD_RE) ?? [];
}

export function mergeWithMarkers(oldSrc: string, newSrc: string): string {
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

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'wbr', 'col', 'area', 'source']);

/**
 * يستبدل العلامات بوسوم <ins>/<del> بعد العرض. يعيد undefined إذا تقاطعت علامة مع حدود وسم HTML
 * (أي أن الدمج كسر البنية) ليُستعمل حينها العرض على مستوى الكتلة.
 */
export function markersToHtml(html: string): string | undefined {
  const re = /[-]|<\/?([a-zA-Z][\w-]*)[^>]*?(\/?)>/g;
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
  return html
    .replace(new RegExp(INS_S, 'g'), '<ins class="diff-ins">')
    .replace(new RegExp(INS_E, 'g'), '</ins>')
    .replace(new RegExp(DEL_S, 'g'), '<del class="diff-del">')
    .replace(new RegExp(DEL_E, 'g'), '</del>');
}

const BLOCK_LEVEL_ONLY = /^(table|html_block|hr)$/;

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
): DiffRenderResult {
  // نحلل المستندين كاملين أولاً لجمع تعريفات الروابط المرجعية
  const oldEnv: RenderEnv = { ...env };
  md.parse(oldText, oldEnv);
  const newEnv: RenderEnv = { ...env };
  md.parse(newText, newEnv);

  const oldBlocks = splitBlocks(md, oldText, env);
  const newBlocks = splitBlocks(md, newText, env);

  const renderBlock = (b: Block, refs: RenderEnv['references'], extra: Partial<RenderEnv> = {}) =>
    md.render(b.src, { ...env, references: { ...(refs || {}) }, lineOffset: b.start, ...extra });

  const changes = diffArrays(
    oldBlocks.map((b) => normalize(b.src)),
    newBlocks.map((b) => normalize(b.src)),
  );

  const stats: DiffStats = { added: 0, removed: 0, modified: 0 };
  const out: string[] = [];
  let oi = 0;
  let ni = 0;

  const emitRemoved = (b: Block) => {
    stats.removed++;
    out.push(`<div class="diff-block diff-removed" data-diff="removed">${renderBlock(b, oldEnv.references, { noLines: true })}</div>`);
  };
  const emitAdded = (b: Block) => {
    stats.added++;
    out.push(`<div class="diff-block diff-added" data-diff="added" data-line="${b.start}">${renderBlock(b, newEnv.references)}</div>`);
  };
  const emitModified = (o: Block, n: Block) => {
    stats.modified++;
    if (granularity === 'word' && o.type === n.type && !BLOCK_LEVEL_ONLY.test(n.type)) {
      const merged = mergeWithMarkers(o.src, n.src);
      const html = md.render(merged, {
        ...env,
        references: { ...(oldEnv.references || {}), ...(newEnv.references || {}) },
        lineOffset: n.start,
      });
      const withTags = markersToHtml(html);
      if (withTags !== undefined) {
        out.push(`<div class="diff-block diff-modified" data-diff="modified" data-line="${n.start}">${withTags}</div>`);
        return;
      }
    }
    // احتياطي: عرض الكتلة القديمة محذوفة ثم الجديدة مضافة
    out.push(
      `<div class="diff-block diff-modified diff-modified-split" data-diff="modified" data-line="${n.start}">` +
        `<div class="diff-removed">${renderBlock(o, oldEnv.references, { noLines: true })}</div>` +
        `<div class="diff-added">${renderBlock(n, newEnv.references)}</div></div>`,
    );
  };

  for (let c = 0; c < changes.length; c++) {
    const ch = changes[c];
    const count = ch.count ?? ch.value.length;
    if (!ch.added && !ch.removed) {
      for (let k = 0; k < count; k++) out.push(renderBlock(newBlocks[ni++], newEnv.references));
      oi += count;
      continue;
    }
    // نجمع سلسلة حذف/إضافة متجاورة ونزاوج عناصرها ككتل «معدّلة»
    const removed: Block[] = [];
    const added: Block[] = [];
    while (c < changes.length && (changes[c].added || changes[c].removed)) {
      const cc = changes[c];
      const n = cc.count ?? cc.value.length;
      for (let k = 0; k < n; k++) {
        if (cc.removed) removed.push(oldBlocks[oi++]);
        else added.push(newBlocks[ni++]);
      }
      c++;
    }
    c--;
    // مزاوجة الكتل من النوع نفسه بالترتيب؛ ما تبقّى يُعرض حذفاً أو إضافةً
    let r = 0;
    for (const a of added) {
      const j = removed.findIndex((o, idx) => idx >= r && o.type === a.type);
      if (j === -1) {
        emitAdded(a);
        continue;
      }
      while (r < j) emitRemoved(removed[r++]);
      emitModified(removed[r++], a);
    }
    while (r < removed.length) emitRemoved(removed[r++]);
  }

  return { html: out.join('\n').replace(MARKERS, ''), stats };
}
