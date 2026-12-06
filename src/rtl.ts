/**
 * أدوات اكتشاف اتجاه النص (RTL / LTR) — بلا أي اعتماد على vscode حتى يمكن اختبارها.
 */
export type Direction = 'auto' | 'rtl' | 'ltr';
export type Resolved = 'rtl' | 'ltr';

// نطاقات الكتابات من اليمين إلى اليسار: العبرية، العربية، السريانية، الثانة، نكو، السامرية، المندائية،
// العربية الممتدة، أشكال العرض العربية (A و B)، وبعض نطاقات المستوى الأعلى.
const RTL_CHAR =
  /[֐-׿؀-ۿ܀-ݏݐ-ݿހ-޿߀-߿ࠀ-࠿ࡀ-࡟ࡠ-ࣿיִ-﷿ﹰ-﻿]|\uD802[\uDC00-\uDFFF]|\uD803[\uDC00-\uDE7F]|\uD83A[\uDC00-\uDFFF]|\uD83B[\uDC00-\uDEFF]/;
const STRONG_CHAR = /\p{L}/u;

/** اتجاه أول حرف «قوي» في النص (على طريقة dir="auto" في المتصفحات)، أو undefined إن لم يوجد. */
export function firstStrongDirection(text: string): Resolved | undefined {
  for (const ch of text) {
    if (RTL_CHAR.test(ch)) return 'rtl';
    if (STRONG_CHAR.test(ch)) return 'ltr';
  }
  return undefined;
}

/**
 * اتجاه النص بحسب أغلبية الكلمات: تُعدّ الكلمات التي فيها حروف عربية/عبرية مقابل الكلمات اللاتينية وغيرها.
 * عند التعادل يُحسم بأول حرف قوي. يعيد undefined إن لم يكن في النص حروف.
 */
export function majorityDirection(text: string): Resolved | undefined {
  let rtl = 0;
  let ltr = 0;
  for (const word of text.split(/\s+/)) {
    if (!word) continue;
    if (RTL_CHAR.test(word)) rtl++;
    else if (STRONG_CHAR.test(word)) ltr++;
  }
  if (rtl > ltr) return 'rtl';
  if (ltr > rtl) return 'ltr';
  return firstStrongDirection(text);
}

/** يحذف من نص Markdown ما لا يدل على لغة الكتابة: كتل الشيفرة والشيفرة المضمّنة والروابط والوسوم والمعادلات. */
export function stripNonProse(markdown: string): string {
  return markdown
    .replace(/^(\s*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1\2[ \t]*$/gm, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/`+[^`\n]*`+/g, ' ')
    .replace(/\]\([^)\s]*(?:\s+"[^"]*")?\)/g, ']')
    .replace(/<[^>\n]+>/g, ' ')
    .replace(/\bhttps?:\/\/\S+/g, ' ')
    .replace(/\$[^$\n]+\$/g, ' ');
}

/** الاتجاه الغالب على المستند كله بحسب أغلبية الكلمات (بلا الشيفرة والروابط). */
export function dominantDirection(text: string): Resolved {
  return majorityDirection(stripNonProse(text)) ?? 'ltr';
}

export interface FrontMatter {
  /** عدد أسطر الترويسة (يُستبدل بأسطر فارغة للحفاظ على أرقام الأسطر). */
  lineCount: number;
  dir?: Direction;
}

const FM_DIR = /^(?:dir|direction)\s*:\s*["']?(rtl|ltr|auto)["']?\s*$/im;

/**
 * يكتشف ترويسة YAML في أول المستند ويستبدلها بأسطر فارغة بالعدد نفسه.
 * يدعم المفتاح `dir: rtl` أو `direction: rtl` لضبط الاتجاه يدوياً من داخل الملف.
 */
export function stripFrontMatter(text: string): { body: string; frontMatter: FrontMatter } {
  const m = /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { body: text, frontMatter: { lineCount: 0 } };
  const block = m[0];
  const lineCount = block.split(/\r?\n/).length - (block.endsWith('\n') ? 1 : 0);
  const dirMatch = FM_DIR.exec(m[1]);
  const body = '\n'.repeat(lineCount) + text.slice(block.length);
  return {
    body,
    frontMatter: { lineCount, dir: dirMatch ? (dirMatch[1].toLowerCase() as Direction) : undefined },
  };
}
