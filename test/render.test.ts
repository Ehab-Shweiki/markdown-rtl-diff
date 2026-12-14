import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRenderer, githubSlug } from '../src/renderer';
import { renderDiff, mergeWithMarkers, markersToHtml, splitBlocks } from '../src/diff';
import { firstStrongDirection, dominantDirection, majorityDirection, stripFrontMatter, stripNonProse } from '../src/rtl';

const md = () => createRenderer({ allowHtml: true });

test('first strong direction', () => {
  assert.equal(firstStrongDirection('123 مرحبا hello'), 'rtl');
  assert.equal(firstStrongDirection('  hello مرحبا'), 'ltr');
  assert.equal(firstStrongDirection('שלום'), 'rtl');
  assert.equal(firstStrongDirection('123 !!'), undefined);
  assert.equal(dominantDirection('مرحبا بالعالم hi'), 'rtl');
});

test('direction by majority of words', () => {
  // يبدأ بكلمة إنجليزية لكن أغلب الكلمات عربية
  assert.equal(majorityDirection('Cargo.toml بيان مساحة العمل وحقول الحزمة'), 'rtl');
  assert.equal(majorityDirection('Run the build command قبل'), 'ltr');
  assert.equal(majorityDirection('أول second'), 'rtl'); // التعادل يُحسم بأول حرف قوي
  assert.equal(majorityDirection('123 !!'), undefined);
  // الشيفرة والروابط لا تُحتسب
  assert.equal(stripNonProse('نص `serde_json thiserror anyhow` و [رابط](https://a.b/c d)').includes('serde'), false);
  assert.equal(dominantDirection('# دليل\n\n```rust\nfn main() { let x = vec![1, 2, 3]; println!("{x:?}"); }\n```\n\nفقرة عربية قصيرة.\n'), 'rtl');
});

test('heading starting with an English word is rtl when mostly Arabic', () => {
  const html = md().render('## Cargo.toml إعداد الحزمة والمشروع\n\n| العنصر | الغرض |\n|---|---|\n| Cargo.toml | بيان مساحة العمل |\n', { direction: 'auto' });
  assert.match(html, /<h2[^>]*dir="rtl"/);
  assert.match(html, /<table[^>]*dir="rtl"/);
});

test('front matter dir and line preservation', () => {
  const { body, frontMatter } = stripFrontMatter('---\ntitle: x\ndir: rtl\n---\n# عنوان\n');
  assert.equal(frontMatter.dir, 'rtl');
  assert.equal(frontMatter.lineCount, 4);
  assert.equal(body.split('\n')[4], '# عنوان');
});

test('auto direction per block, code always ltr', () => {
  const html = md().render('# مرحبا\n\nHello world\n\n- أول\n- second\n\n```js\nlet x\n```\n', { direction: 'auto' });
  assert.match(html, /<h1[^>]*dir="rtl"/);
  assert.match(html, /<p[^>]*dir="ltr"[^>]*>Hello/);
  assert.match(html, /<ul[^>]*dir="rtl"/);
  assert.match(html, /<li[^>]*dir="ltr"[^>]*>second/);
  assert.match(html, /<pre[^>]*dir="ltr"/);
});

test('link URL does not decide direction', () => {
  const html = md().render('[مرحبا](http://example.com)', { direction: 'auto' });
  assert.match(html, /<p[^>]*dir="rtl"/);
});

test('manual direction does not add per-block dir', () => {
  const html = md().render('Hello\n', { direction: 'rtl' });
  assert.doesNotMatch(html, /<p[^>]*dir=/);
});

test('data-line attributes', () => {
  const html = md().render('a\n\n# b\n', {});
  assert.match(html, /<p data-line="0"/);
  assert.match(html, /<h1 data-line="2"/);
});

test('task lists', () => {
  const html = md().render('- [x] تم\n- [ ] لا\n');
  assert.match(html, /checkbox[^>]*checked/);
});

test('split top-level blocks', () => {
  const blocks = splitBlocks(md(), '# t\n\npara\n\n- a\n- b\n');
  assert.deepEqual(blocks.map((b) => b.type), ['heading', 'paragraph', 'bullet_list']);
  assert.equal(blocks[2].src, '- a\n- b');
});

test('word-level inline diff renders inside formatted markdown', () => {
  const { html, stats } = renderDiff(md(), 'هذا نص **قديم** هنا.\n', 'هذا نص **جديد** هنا.\n', { direction: 'auto' });
  assert.equal(stats.modified, 1);
  assert.match(html, /<strong><del class="diff-del">قديم<\/del><ins class="diff-ins">جديد<\/ins><\/strong>/);
});

test('added and removed blocks', () => {
  const { html, stats } = renderDiff(md(), '# A\n\nold para\n\n# C\n', '# A\n\n# C\n\n## new heading\n', {});
  assert.equal(stats.removed, 1);
  assert.equal(stats.added, 1);
  assert.match(html, /diff-removed[^>]*><p[^>]*>old para/);
  assert.match(html, /diff-added[^>]*><h2[^>]*>new heading/);
});

test('added list item keeps list structure', () => {
  const { html } = renderDiff(md(), '- one\n- two\n', '- one\n- two\n- three\n', {});
  assert.match(html, /<li[^>]*><ins class="diff-ins">three<\/ins><\/li>/);
  assert.equal((html.match(/<ul/g) || []).length, 1);
});

test('broken structure falls back to block-level', () => {
  const merged = mergeWithMarkers('a **b c** d', 'a b c d');
  const rendered = md().render(merged);
  // إما أن يكون الدمج سليماً أو يُرفض — لا يُسمح أبداً بوسوم متقاطعة
  const out = markersToHtml(rendered);
  if (out !== undefined) assert.doesNotMatch(out, /<ins[^>]*>[^<]*<\/strong>/);
  const { html } = renderDiff(md(), 'a **b c** d\n', 'a b c d\n', {});
  assert.doesNotMatch(html, /[-]/);
});

test('code block diff', () => {
  const { html } = renderDiff(md(), '```\nlet a = 1\n```\n', '```\nlet a = 2\n```\n', {});
  assert.match(html, /<del class="diff-del">1<\/del><ins class="diff-ins">2<\/ins>/);
});

test('reference links resolve in per-block rendering', () => {
  const { html } = renderDiff(md(), 'see [x][r]\n\n[r]: http://a.b\n', 'see [x][r] now\n\n[r]: http://a.b\n', {});
  assert.match(html, /<a href="http:\/\/a.b">x<\/a>/);
});

test('different block types are not paired as modified', () => {
  const { stats } = renderDiff(md(), 'para\n', '> quote\n', {});
  assert.deepEqual(stats, { added: 1, removed: 1, modified: 0 });
});

test('no changes', () => {
  const { stats } = renderDiff(md(), '# a\n\nb\n', '# a\n\nb\n', {});
  assert.deepEqual(stats, { added: 0, removed: 0, modified: 0 });
});

test('changed image alt text does not leak diff markup into attributes', () => {
  const { html } = renderDiff(
    md(),
    '![التغييرات عند فتح ملف من Source Control](a.png)\n',
    '![التغييرات في نافذة واحدة باسم التبويب نفسه](a.png)\n',
    {},
  );
  const img = /<img[^>]*>/.exec(html)?.[0] ?? '';
  assert.ok(img, 'image rendered');
  assert.ok(!/diff-(ins|del)/.test(img), `no diff tags inside <img>: ${img}`);
  assert.ok(!/[\uE000-\uE003]/.test(html), 'no leftover private-use markers');
});

test('github-compatible heading slugs', () => {
  assert.equal(githubSlug('الإعداد الأولي للمشروع'), 'الإعداد-الأولي-للمشروع');
  assert.equal(githubSlug('Hello, World! (v2)'), 'hello-world-v2');
  assert.equal(githubSlug('snake_case  name'), 'snake_case--name');
  const html = createRenderer({ allowHtml: false }).render('## مُقدّمة: البداية\n');
  assert.match(html, /id="مُقدّمة-البداية"/);
});
