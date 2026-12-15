/**
 * محرّك العرض: markdown-it (المحرّك نفسه الذي يستخدمه VS Code في معاينة Markdown)
 * مع إضافات: أرقام الأسطر لمزامنة التمرير، واتجاه كل كتلة (RTL/LTR)، وتلوين الشيفرة.
 */
import MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';
import hljs from 'highlight.js/lib/common';
import { mathPlugin, mathBlockHtml, mermaidHtml } from './math';
import { Direction, majorityDirection, Resolved } from './rtl';

export interface RenderEnv {
  /** إزاحة أرقام الأسطر عند عرض كتلة منفردة من المستند. */
  lineOffset?: number;
  /** وضع الاتجاه الفعّال. */
  direction?: Direction;
  /** لا تضع data-line (للكتل المحذوفة التي لا وجود لها في المستند الحالي). */
  noLines?: boolean;
  /** تعريفات الروابط المرجعية من المستند الكامل. */
  references?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface RendererOptions {
  allowHtml: boolean;
  /** تحويل مسار صورة/رابط نسبي إلى عنوان يمكن للـ webview تحميله. */
  resolveResource?: (src: string) => string | undefined;
}

const DIR_BLOCKS = new Set([
  'paragraph_open',
  'heading_open',
  'blockquote_open',
  'bullet_list_open',
  'ordered_list_open',
  'list_item_open',
  'table_open',
  'th_open',
  'td_open',
]);

/** يجمع النص «الحقيقي» (بلا روابط URL ولا شيفرة) لمجموعة توكنات inline. */
function inlineText(tok: Token): string {
  if (!tok.children) return tok.content;
  let out = '';
  for (const c of tok.children) {
    if (c.type === 'text') out += c.content;
    else if (c.type === 'image') out += c.content; // النص البديل
  }
  return out;
}

/**
 * يحدد اتجاه كتلة بأغلبية الكلمات في محتواها حتى توكن الإغلاق المقابل.
 * الشيفرة لا تُحتسب، ولا تُحتسب القوائم المتداخلة داخل عنصر قائمة (لها اتجاهها الخاص).
 */
function blockDirection(tokens: Token[], openIdx: number): Resolved | undefined {
  const open = tokens[openIdx];
  const isItem = open.type === 'list_item_open';
  let depth = 0;
  let nestedLists = 0;
  let text = '';
  for (let i = openIdx; i < tokens.length; i++) {
    const t = tokens[i];
    if (isItem && i > openIdx && (t.type === 'bullet_list_open' || t.type === 'ordered_list_open')) nestedLists++;
    if (isItem && (t.type === 'bullet_list_close' || t.type === 'ordered_list_close')) nestedLists--;
    if (t.type === 'inline' && nestedLists === 0) text += ' ' + inlineText(t);
    if (t.tag === open.tag && t.nesting === 1) depth++;
    if (t.tag === open.tag && t.nesting === -1) {
      depth--;
      if (depth === 0) break;
    }
  }
  return majorityDirection(text);
}

/**
 * معرّف العنوان بطريقة GitHub (github-slugger) حتى تعمل روابط #عنوان المكتوبة لـ GitHub:
 * أحرف صغيرة، حذف علامات الترقيم (مع إبقاء _ و-)، وكل مسافة تصبح «-».
 */
export function githubSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\p{Pc}\s-]/gu, '')
    .replace(/ /g, '-');
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function createRenderer(opts: RendererOptions): MarkdownIt {
  const md: MarkdownIt = new MarkdownIt({
    html: opts.allowHtml,
    linkify: true,
    typographer: false,
    breaks: false,
    highlight: (code, lang) => {
      const l = (lang || '').trim().split(/\s+/)[0];
      if (l && hljs.getLanguage(l)) {
        try {
          return hljs.highlight(code, { language: l, ignoreIllegals: true }).value;
        } catch {
          /* تجاهل */
        }
      }
      return escapeHtml(code);
    },
  });

  // قاعدة أساسية: أرقام الأسطر + الاتجاه
  md.core.ruler.push('rtl_and_lines', (state) => {
    const env = state.env as RenderEnv;
    const offset = env.lineOffset ?? 0;
    const mode = env.direction ?? 'auto';
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.map && t.nesting >= 0 && !env.noLines) {
        t.attrSet('data-line', String(t.map[0] + offset));
        // نهاية الكتلة (خارجة): تُعرف بها سطور الكتلة كلها
        t.attrSet('data-line-end', String(t.map[1] + offset));
        t.attrJoin('class', 'code-line');
      }
      if (t.type === 'fence' || t.type === 'code_block') {
        t.attrSet('dir', 'ltr');
        continue;
      }
      if (mode === 'auto' && DIR_BLOCKS.has(t.type)) {
        const d = blockDirection(tokens, i);
        if (d) t.attrSet('dir', d);
      }
    }
  });

  // المعادلات: $...$ و$$...$$ (وكتلة ```math أدناه)؛ تُرسم في الصفحة بعد العرض
  md.use(mathPlugin);

  // كتل الشيفرة: تحتفظ بالسمات (data-line, dir) وتضيف صنف اللغة
  md.renderer.rules.fence = (tokens, idx, options) => {
    const t = tokens[idx];
    const info = t.info ? t.info.trim() : '';
    const lang = info.split(/\s+/)[0];
    if (lang === 'math') return mathBlockHtml(t.attrs, t.content);
    if (lang === 'mermaid') return mermaidHtml(t.attrs, t.content);
    const body = options.highlight ? options.highlight(t.content, lang, '') : escapeHtml(t.content);
    const attrs = (t.attrs || []).map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join('');
    const cls = lang ? ` class="hljs language-${escapeHtml(lang)}"` : ' class="hljs"';
    return `<pre${attrs}><code${cls}>${body}</code></pre>\n`;
  };
  md.renderer.rules.code_block = (tokens, idx) => {
    const t = tokens[idx];
    const attrs = (t.attrs || []).map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join('');
    return `<pre${attrs}><code>${escapeHtml(t.content)}</code></pre>\n`;
  };

  // الصور: تحويل المسارات النسبية إلى عناوين webview
  const defaultImage = md.renderer.rules.image!;
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const t = tokens[idx];
    const src = t.attrGet('src');
    if (src && opts.resolveResource) {
      const r = opts.resolveResource(src);
      if (r) t.attrSet('src', r);
    }
    t.attrSet('loading', 'lazy');
    return defaultImage(tokens, idx, options, env, self);
  };

  // قوائم المهام: - [ ] و - [x]
  md.core.ruler.after('inline', 'task_lists', (state) => {
    const tokens = state.tokens;
    for (let i = 2; i < tokens.length; i++) {
      const inline = tokens[i];
      if (inline.type !== 'inline' || tokens[i - 1].type !== 'paragraph_open' || tokens[i - 2].type !== 'list_item_open') continue;
      const first = inline.children?.[0];
      if (!first || first.type !== 'text') continue;
      const m = /^\[([ xX])\]\s/.exec(first.content);
      if (!m) continue;
      first.content = first.content.slice(m[0].length);
      const box = new state.Token('html_inline', '', 0);
      box.content = `<input type="checkbox" class="task-list-item-checkbox" disabled${m[1] !== ' ' ? ' checked' : ''}> `;
      inline.children!.unshift(box);
      tokens[i - 2].attrJoin('class', 'task-list-item');
    }
  });

  // معرّفات العناوين لدعم روابط #anchor
  md.core.ruler.push('heading_ids', (state) => {
    const tokens = state.tokens;
    const env = state.env as RenderEnv & { slugs?: Map<string, number> };
    env.slugs ??= new Map();
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== 'heading_open') continue;
      const text = inlineText(tokens[i + 1]);
      let slug = githubSlug(text);
      const n = env.slugs.get(slug) ?? 0;
      env.slugs.set(slug, n + 1);
      if (n > 0) slug += `-${n}`;
      tokens[i].attrSet('id', slug);
    }
  });

  return md;
}
