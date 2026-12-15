/**
 * المعادلات بصيغة GitHub: `$...$` و `` $`...`$ `` داخل السطر، و `$$...$$` كتلةً، وكتلة ```math.
 * هنا يُعرَف موضعها في المستند فقط ويُترك لها عنصر يحمل نصها (data-tex)؛ رسمها بـ KaTeX
 * يجري في الصفحة بعد العرض، ولا يُحمَّل KaTeX إلا حين يكون في المستند معادلة.
 */
import type MarkdownIt from 'markdown-it';
import type StateInline from 'markdown-it/lib/rules_inline/state_inline.mjs';
import type StateBlock from 'markdown-it/lib/rules_block/state_block.mjs';

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** علامات المقارنة (منطقة الاستخدام الخاص) لا تدخل نص المعادلة إن وقعت فيه. */
const MARKERS = /[-]/g;

const isSpace = (c: string | undefined): boolean => c === undefined || /\s/.test(c);

/** `$...$` أو `` $`...`$ ``: لا مسافة بعد الفتح ولا قبل الإغلاق، ولا رقم بعده (فلا يُؤخذ «$5 و$10»). */
function mathInline(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  const start = state.pos;
  if (src.charCodeAt(start) !== 0x24 /* $ */) return false;
  let tex: string;
  let next: number;
  if (src[start + 1] === '`') {
    const end = src.indexOf('`$', start + 2);
    if (end < 0) return false;
    tex = src.slice(start + 2, end);
    next = end + 2;
  } else {
    if (src[start + 1] === '$' || isSpace(src[start + 1])) return false;
    let end = start + 1;
    for (;;) {
      end = src.indexOf('$', end);
      if (end < 0 || end >= state.posMax) return false;
      if (src[end - 1] !== '\\') break;
      end++;
    }
    if (isSpace(src[end - 1]) || /\d/.test(src[end + 1] ?? '')) return false;
    tex = src.slice(start + 1, end);
    next = end + 1;
  }
  if (!tex.trim()) return false;
  if (!silent) {
    const t = state.push('math_inline', 'span', 0);
    t.content = tex;
    t.markup = '$';
  }
  state.pos = next;
  return true;
}

/** `$$` في أول السطر حتى سطر ينتهي بـ `$$` (أو الاثنان في سطر واحد)، بلا سطر فارغ بينهما. */
function mathBlock(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  const lineText = (l: number) => state.src.slice(state.bMarks[l] + state.tShift[l], state.eMarks[l]);
  const first = lineText(startLine);
  if (!first.startsWith('$$')) return false;
  const rest = first.slice(2).trim();
  let tex = '';
  let last = startLine;
  if (rest.endsWith('$$') && rest.length > 2) tex = rest.slice(0, -2);
  else {
    if (rest.endsWith('$$')) return false;
    const lines = rest ? [rest] : [];
    let found = false;
    for (let l = startLine + 1; l < endLine; l++) {
      const text = lineText(l).trim();
      if (!text) return false;
      if (text.endsWith('$$')) {
        lines.push(text.slice(0, -2));
        last = l;
        found = true;
        break;
      }
      lines.push(text);
    }
    if (!found) return false;
    tex = lines.join('\n');
  }
  if (!tex.trim()) return false;
  if (silent) return true;
  const t = state.push('math_block', 'div', 0);
  t.block = true;
  t.content = tex.trim();
  t.markup = '$$';
  t.map = [startLine, last + 1];
  state.line = last + 1;
  return true;
}

/** سمات التوكن (data-line وغيرها) مع أصناف إضافية تُضمّ إلى صنفه. */
export function attrsWith(attrs: [string, string][] | null, cls: string): string {
  let joined = cls;
  const out: string[] = [];
  for (const [k, v] of attrs ?? []) {
    if (k === 'class') joined = `${v} ${cls}`;
    else if (k !== 'dir') out.push(` ${k}="${escapeHtml(v)}"`);
  }
  return ` class="${escapeHtml(joined)}" dir="ltr"${out.join('')}`;
}

/** كتلة معادلة: العنصر يحمل نصها، ويظهر النص نفسه إلى أن يرسمها KaTeX. */
export function mathBlockHtml(attrs: [string, string][] | null, tex: string): string {
  const t = tex.replace(MARKERS, '').trim();
  return `<div${attrsWith(attrs, 'math math-display')} data-tex="${escapeHtml(t)}"><pre class="math-src">${escapeHtml(t)}</pre></div>\n`;
}

/** كتلة مخطط Mermaid: يظهر نصه إلى أن يُرسم (ويبقى ظاهراً إن تعذّر الرسم). */
export function mermaidHtml(attrs: [string, string][] | null, src: string): string {
  return `<div${attrsWith(attrs, 'mermaid-block')}><pre class="mermaid-src">${escapeHtml(src.replace(MARKERS, ''))}</pre></div>\n`;
}

export function mathPlugin(md: MarkdownIt): void {
  md.inline.ruler.after('escape', 'math_inline', mathInline);
  md.block.ruler.before('fence', 'math_block', mathBlock, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
  md.renderer.rules.math_inline = (tokens, idx) => {
    const tex = tokens[idx].content.replace(MARKERS, '');
    return `<span class="math math-inline" dir="ltr" data-tex="${escapeHtml(tex)}">${escapeHtml(tex)}</span>`;
  };
  md.renderer.rules.math_block = (tokens, idx) => mathBlockHtml(tokens[idx].attrs, tokens[idx].content);
}

/** هل في HTML المعروض معادلة أو مخطط يحتاج الصفحة لرسمه؟ */
export const RICH_SELECTOR = '.math[data-tex], .mermaid-block';
