import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRenderer } from '../src/renderer';
import { renderDiff } from '../src/diff';

const md = () => createRenderer({ allowHtml: true });
const rowsOf = (html: string) => html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? [];
const text = (row: string) => row.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

const OLD = ['| الاسم | الدور | الحالة |', '| --- | --- | --- |', '| أحمد | مطوّر | نشط |', '| سلمى | مصممة | نشطة |', '| خالد | مدير | نشط |', ''].join('\n');

test('a table changed in one cell is shown once, with that cell\'s words marked', () => {
  const next = OLD.replace('مصممة', 'مصممة أولى');
  const { html, stats } = renderDiff(md(), OLD, next, { direction: 'rtl' });
  assert.equal(stats.modified, 1);
  assert.equal((html.match(/<table/g) || []).length, 1, 'one table, not the old and the new');
  // الصفوف التي لم تتغيّر تظهر مرة واحدة فقط
  for (const name of ['أحمد', 'خالد']) assert.equal((html.match(new RegExp(name, 'g')) || []).length, 1, name);
  const row = rowsOf(html).find((r) => r.includes('سلمى'))!;
  assert.match(row, /<ins class="diff-ins">أولى<\/ins>/);
  assert.doesNotMatch(row, /<del/);
  assert.doesNotMatch(rowsOf(html).find((r) => r.includes('أحمد'))!, /<ins|<del/);
});

test('a removed row stays where it was, not at the end of the table', () => {
  const next = ['| الاسم | الدور | الحالة |', '| --- | --- | --- |', '| أحمد | مطوّر | نشط |', '| خالد | مدير | نشط |', ''].join('\n');
  const { html } = renderDiff(md(), OLD, next, { direction: 'rtl' });
  const rows = rowsOf(html).map(text);
  assert.deepEqual(rows, ['الاسم الدور الحالة', 'أحمد مطوّر نشط', 'سلمى مصممة نشطة', 'خالد مدير نشط']);
  const removed = rowsOf(html)[2];
  assert.match(removed, /class="[^"]*diff-removed/);
  assert.match(removed, /<del class="diff-del">سلمى<\/del>/);
  assert.doesNotMatch(removed, /data-line/, 'a removed row has no line in the new file');
  // الصف الذي بعده يحمل رقم سطره في الملف الجديد (الجدول يبدأ في السطر 0: الرأس 0، الفاصل 1، أحمد 2، خالد 3)
  assert.match(rowsOf(html)[3] ?? '', /data-line="3"/);
});

test('an added row is marked and gets its own line number', () => {
  const next = OLD.replace('| خالد | مدير | نشط |', '| ليلى | محللة | نشطة |\n| خالد | مدير | نشط |');
  const { html } = renderDiff(md(), OLD, next, { direction: 'rtl' });
  const rows = rowsOf(html);
  assert.equal(rows.length, 5);
  assert.match(rows[3], /diff-added/);
  assert.match(rows[3], /data-line="4"/);
  assert.match(rows[3], /<ins class="diff-ins">ليلى<\/ins>/);
  assert.match(rows[4], /data-line="5"/);
  assert.doesNotMatch(rows[4], /diff-added|<ins/);
});

test('the header can change too, and the table keeps its end line', () => {
  const next = OLD.replace('الحالة', 'الوضع');
  const { html } = renderDiff(md(), OLD, next, { direction: 'rtl' });
  assert.match(rowsOf(html)[0] ?? '', /<del class="diff-del">الحالة<\/del><ins class="diff-ins">الوضع<\/ins>/);
  assert.match(html, /<table[^>]*data-line-end="5"/);
});

test('a different number of columns falls back to the old and the new table', () => {
  const next = ['| الاسم | الدور |', '| --- | --- |', '| أحمد | مطوّر |', ''].join('\n');
  const { html } = renderDiff(md(), OLD, next, { direction: 'rtl' });
  assert.match(html, /diff-modified-split/);
  assert.equal((html.match(/<table/g) || []).length, 2);
});

test('with margin bars only the changed row is barred and no words are marked', () => {
  const next = OLD.replace('مصممة', 'مصممة أولى');
  const { html } = renderDiff(md(), OLD, next, { direction: 'rtl' }, 'block');
  assert.doesNotMatch(html, /<ins|<del/);
  assert.match(rowsOf(html).find((r) => r.includes('سلمى'))!, /diff-mod/);
});

test('a row replaced entirely shows the old row and the new one directly under it', () => {
  const next = OLD.replace('| سلمى | مصممة | نشطة |', '| منى | محاسبة | موقوفة |');
  const { html } = renderDiff(md(), OLD, next, { direction: 'rtl' });
  const rows = rowsOf(html);
  assert.match(rows[2], /diff-removed/);
  assert.doesNotMatch(rows[2], /data-line/);
  assert.match(rows[3], /diff-added/);
  assert.match(rows[3], /data-line="3"/);
  assert.match(rows[4], /data-line="4"/, 'the next row keeps its own line');
});

test('rows replaced around a changed row: the old ones above, the new ones under them', () => {
  // سلمى حُذفت، وخالد عُدِّل، وأُضيفت منى قبله: سلمى (القديم) ثم منى ثم خالد مدمجاً
  const next = OLD.replace('| سلمى | مصممة | نشطة |\n| خالد | مدير | نشط |', '| منى | محاسبة | موقوفة |\n| خالد | مدير عام | نشط |');
  const { html } = renderDiff(md(), OLD, next, { direction: 'rtl' });
  const rows = rowsOf(html);
  assert.deepEqual(rows.map(text), ['الاسم الدور الحالة', 'أحمد مطوّر نشط', 'سلمى مصممة نشطة', 'منى محاسبة موقوفة', 'خالد مدير عام نشط']);
  assert.match(rows[2], /diff-removed/);
  assert.match(rows[3], /diff-added/);
  assert.match(rows[4], /diff-mod/);
});

// جدول تعريفات كما في عقد: كلمات تغيّرت ودخلت مع تغييرها في تنسيق غامق
const TERMS = ['| المصطلح | تعريفه |', '| --- | --- |', '| "**أمر العمل**" | اتفاق التشغيل حسب النموذج المرفق كملحق أ للعقد; |', '| "**المشروع**" | كما يحدده أمر العمل; |', '| "**المهندس**" | من تعيّنه الشركة مهندساً لها; |', ''].join('\n');
const TERMS_NEXT = TERMS.replace('حسب النموذج المرفق كملحق أ للعقد', 'حسب النموذج المرفق ك**ملحق أ** للعقد').replace('مهندساً لها', 'مهندساً للمشروع');

test('a changed row whose words cross bold shows the old row and the new one under it, not two tables', () => {
  const { html, stats } = renderDiff(md(), TERMS, TERMS_NEXT, { direction: 'rtl' });
  assert.equal(stats.modified, 1);
  assert.equal((html.match(/<table/g) || []).length, 1, 'one table, not the old and the new');
  assert.doesNotMatch(html, /diff-modified-split/);
  const rows = rowsOf(html);
  assert.equal(rows.length, 5, 'header, the old row, the new row, two rows');
  // القديم فوق، بلا سطر في الملف الجديد، كلماته المحذوفة وحدها مشطوبة
  assert.match(rows[1], /class="[^"]*diff-removed/);
  assert.doesNotMatch(rows[1], /data-line/);
  assert.match(rows[1], /<del class="diff-del">كملحق<\/del> أ للعقد/);
  assert.doesNotMatch(rows[1], /<ins/);
  // الجديد تحته بسطره، بتنسيقه، وكلماته المضافة وحدها معلَّمة
  assert.match(rows[2], /class="[^"]*diff-added/);
  assert.match(rows[2], /data-line="2"/);
  assert.match(rows[2], /<ins class="diff-ins">ك<\/ins><strong><ins class="diff-ins">ملحق<\/ins> أ<\/strong> للعقد/);
  assert.doesNotMatch(rows[2], /<del/);
  // صف تغيّرت كلماته دون تنسيق يبقى مرة واحدة مدمجاً كما كان
  assert.match(rows[3], /المشروع/);
  assert.doesNotMatch(rows[3], /diff-/);
  assert.match(rows[4], /class="[^"]*diff-mod/);
  assert.match(rows[4], /<del class="diff-del">لها<\/del><ins class="diff-ins">للمشروع<\/ins>/);
});

test('side by side, the same change marks its words in each table instead of showing the whole tables', () => {
  const { html } = renderDiff(md(), TERMS, TERMS_NEXT, { direction: 'rtl' }, 'word', 'split');
  assert.equal((html.match(/<table/g) || []).length, 2, 'one table on each side');
  const [oldSide, newSide] = html.split('<div class="sbs-new');
  const row = (side: string) => rowsOf(side).find((r) => r.includes('أمر العمل') && r.includes('للعقد'))!;
  assert.match(row(oldSide), /diff-mod/);
  assert.match(row(oldSide), /<del class="diff-del">كملحق<\/del>/);
  assert.match(row(newSide), /<ins class="diff-ins">ك<\/ins><strong><ins class="diff-ins">ملحق<\/ins> أ<\/strong>/);
});
