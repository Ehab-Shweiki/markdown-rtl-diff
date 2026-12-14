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

test('the header can change too', () => {
  const next = OLD.replace('الحالة', 'الوضع');
  const { html } = renderDiff(md(), OLD, next, { direction: 'rtl' });
  assert.match(rowsOf(html)[0] ?? '', /<del class="diff-del">الحالة<\/del><ins class="diff-ins">الوضع<\/ins>/);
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

test('a row replaced entirely shows the new row and the old one directly under it', () => {
  const next = OLD.replace('| سلمى | مصممة | نشطة |', '| منى | محاسبة | موقوفة |');
  const { html } = renderDiff(md(), OLD, next, { direction: 'rtl' });
  const rows = rowsOf(html);
  assert.match(rows[2], /diff-added/);
  assert.match(rows[2], /data-line="3"/);
  assert.match(rows[3], /diff-removed/);
  assert.doesNotMatch(rows[3], /data-line/);
  assert.match(rows[4], /data-line="4"/, 'the next row keeps its own line');
});
