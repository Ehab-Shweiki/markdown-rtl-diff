import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRenderer } from '../src/renderer';
import { balanceHtml, renderDiff } from '../src/diff';

const md = () => createRenderer({ allowHtml: true });

/** عمق `div` عند فتح كل عنصر يحمل الفئة، وعمقه في آخر النص (الصفر إن توازن). */
function divDepths(html: string, cls: string): { opens: number[]; end: number; min: number } {
  const opens: number[] = [];
  let depth = 0;
  let min = 0;
  for (const m of html.matchAll(/<(\/?)div\b([^>]*)>/g)) {
    if (m[1]) min = Math.min(min, --depth);
    else {
      if (new RegExp(`class="${cls}[ "]`).test(m[2])) opens.push(depth);
      depth++;
    }
  }
  return { opens, end: depth, min };
}

// مثل README كثيرة: الملف كله داخل <div dir="rtl"> وأسطر فارغة بينها وبين ما فيها
const wrapped = (...paras: string[]) => ['<div dir="rtl">', '', ...paras.flatMap((p) => [p, '']), '</div>', ''].join('\n');

test('a block is balanced: an unclosed tag is closed at its end and a stray closing tag dropped', () => {
  assert.equal(balanceHtml('<div dir="rtl">\n').html, '<div dir="rtl">\n</div>');
  assert.equal(balanceHtml('</div>\n').html, '\n');
  assert.equal(balanceHtml('<div><p>a</div>').html, '<div><p>a</p></div>', 'closing an outer tag closes what is inside it');
  assert.equal(balanceHtml('<p>a<br><img src="x.png" alt="a > b"><x-y/></p>').html, '<p>a<br><img src="x.png" alt="a > b"><x-y/></p>');
  assert.equal(balanceHtml('<!-- <div> -->text').html, '<!-- <div> -->text', 'a comment is not a tag');
  assert.equal(balanceHtml('<style>div > p { x: "<div>" }</style><p>a').html, '<style>div > p { x: "<div>" }</style><p>a</p>');
  assert.equal(balanceHtml('<ul><li>a<li>b</ul>').html, '<ul><li>a<li>b</li></ul>', 'an item ends where the next begins');
  assert.equal(balanceHtml('<p>a<div>b</div>').html, '<p>a<div>b</div>', 'a paragraph ends where a block begins');
});

test('a wrapper left open is carried to the next block of its side; details is not', () => {
  const first = balanceHtml('<div dir="rtl" id="top">\n<details><summary>s</summary>\n');
  assert.equal(first.html, '<div dir="rtl" id="top">\n<details><summary>s</summary>\n</details></div>');
  assert.deepEqual(first.open, [{ name: 'div', open: '<div dir="rtl">' }], 'reopened without its id, which must stay unique');
  const second = balanceHtml('<p>middle</p>\n', first.open);
  assert.equal(second.html, '<div dir="rtl"><p>middle</p>\n</div>');
  const last = balanceHtml('</div>\n', second.open);
  assert.equal(last.html, '<div dir="rtl"></div>\n');
  assert.deepEqual(last.open, [], 'its closing tag ends the carrying');
});

test('side by side: a file wrapped in <div dir="rtl"> keeps one row per block, each in two columns', () => {
  const oldText = wrapped('# الدليل', 'الفقرة الأولى كما كانت.', 'فقرة ثانية.');
  const newText = wrapped('# الدليل', 'الفقرة الأولى بعد التعديل.', 'فقرة ثانية.', 'فقرة جديدة.');
  const { html, stats } = renderDiff(md(), oldText, newText, { direction: 'rtl' }, 'word', 'split');
  assert.deepEqual(stats, { added: 1, removed: 0, modified: 1 });
  const d = divDepths(html, 'sbs-row');
  // قبل الإصلاح: الصف الأول يفتح <div dir="rtl"> ولا يغلقه، فتتداخل الصفوف التالية فيه
  assert.equal(d.opens.length, 6, "the wrapper, heading, changed, same, added paragraphs and the closing tag");
  assert.deepEqual(d.opens, d.opens.map(() => 1), 'every row sits directly in the grid');
  assert.equal(d.end, 0);
  assert.equal(d.min, 0);
  // ما بعد الحاوية يبقى باتجاهها في جهتيه
  const cells = html.match(/<div class="sbs-(old|new)[^"]*">[\s\S]*?(?=<div class="sbs-(?:old|new)|<div class="sbs-row|$)/g) ?? [];
  const para = cells.filter((c) => c.includes('فقرة ثانية'));
  assert.equal(para.length, 2);
  for (const c of para) assert.match(c, /^<div class="sbs-(old|new)[^"]*"><div dir="rtl">/);
});

test('inline: a wrapper added in the new version does not swallow the rest into its added block', () => {
  const oldText = ['# الدليل', '', 'فقرة.', ''].join('\n');
  const newText = wrapped('# الدليل', 'فقرة.');
  const { html } = renderDiff(md(), oldText, newText, { direction: 'rtl' });
  const d = divDepths(html, 'diff-block');
  assert.equal(d.opens.length, 2, 'the opening and the closing of the wrapper, each an added block');
  assert.deepEqual(d.opens, [0, 0], 'the second added block is not inside the first');
  assert.equal(d.end, 0);
  assert.equal(d.min, 0);
});

test('inline: blocks that did not change keep their raw HTML as in the file', () => {
  const text = wrapped('# الدليل', 'فقرة.');
  const { html } = renderDiff(md(), text, text.replace('فقرة.', 'فقرة معدّلة.'), { direction: 'rtl' });
  assert.match(html, /^<div dir="rtl">/, 'the wrapper opens around everything, as in the plain view');
  const d = divDepths(html, 'diff-block');
  assert.deepEqual(d.opens, [1]);
  assert.equal(d.end, 0);
});
