import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRenderer } from '../src/renderer';
import { markSide, renderDiff } from '../src/diff';

const md = () => createRenderer({ allowHtml: true });
const MARK = /[-]/g;
/** الصفوف بجهتيها: نص كل جهة كما يُعرض، وهل هي فارغة. */
function rowsOf(html: string): { kind: string; old: string; new: string; oldVoid: boolean; newVoid: boolean; oldHtml: string; newHtml: string }[] {
  const out = [];
  const re = /<div class="sbs-row[^"]*" data-diff="(\w+)"[^>]*><div class="sbs-old([^"]*)">([\s\S]*?)<\/div><div class="sbs-new([^"]*)">([\s\S]*?)<\/div><\/div>/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const t = (h: string) => h.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    out.push({ kind: m[1], oldVoid: m[2].includes('sbs-void'), old: t(m[3]), oldHtml: m[3], newVoid: m[4].includes('sbs-void'), new: t(m[5]), newHtml: m[5] });
  }
  return out;
}

const OLD = ['# الدليل', '', 'الفقرة الأولى كما كانت.', '', 'فقرة ستُحذف.', '', '| الاسم | الدور |', '| --- | --- |', '| أحمد | مطوّر |', '| سلمى | مصممة |', ''].join('\n');
const NEW = ['# الدليل', '', 'الفقرة الأولى بعد التعديل.', '', '| الاسم | الدور |', '| --- | --- |', '| أحمد | مطوّر أول |', '| خالد | مدير |', '', 'فقرة جديدة.', ''].join('\n');

test('each side keeps its own text exactly, with only its own changes marked', () => {
  const o = 'الفقرة الأولى كما كانت.\n- بند';
  const n = 'الفقرة الأولى بعد التعديل.\n- بند\n- بند ثانٍ';
  const left = markSide(o, n, 'old');
  const right = markSide(o, n, 'new');
  assert.equal(left.replace(MARK, ''), o);
  assert.equal(right.replace(MARK, ''), n);
  assert.doesNotMatch(left, /[]/, 'no insertion marks on the old side');
  assert.doesNotMatch(right, /[]/, 'no deletion marks on the new side');
});

test('side by side: one row per block, the old on one side and the new on the other', () => {
  const inline = renderDiff(md(), OLD, NEW, { direction: 'rtl' });
  const { html, stats } = renderDiff(md(), OLD, NEW, { direction: 'rtl' }, 'word', 'split');
  assert.deepEqual(stats, inline.stats, 'the same changes are counted');
  const rows = rowsOf(html);
  assert.deepEqual(rows.map((r) => r.kind), ['eq', 'modified', 'removed', 'modified', 'added']);
  // كتلة لم تتغيّر: الجهتان سواء
  assert.equal(rows[0].old, 'الدليل');
  assert.equal(rows[0].new, 'الدليل');
  // فقرة معدّلة: المحذوف في القديمة وحدها، والمضاف في الجديدة وحدها
  assert.match(rows[1].oldHtml, /<del class="diff-del">كما كانت<\/del>/);
  assert.doesNotMatch(rows[1].oldHtml, /<ins/);
  assert.match(rows[1].newHtml, /<ins class="diff-ins">بعد التعديل<\/ins>/);
  assert.doesNotMatch(rows[1].newHtml, /<del/);
  // المحذوفة: جهة جديدة فارغة. المضافة: جهة قديمة فارغة
  assert.equal(rows[2].old, 'فقرة ستُحذف.');
  assert.ok(rows[2].newVoid);
  assert.ok(rows[4].oldVoid);
  assert.equal(rows[4].new, 'فقرة جديدة.');
});

test('only the new side carries source lines, so only it can be picked for a comment', () => {
  const { html } = renderDiff(md(), OLD, NEW, { direction: 'rtl' }, 'word', 'split');
  for (const r of rowsOf(html)) {
    assert.doesNotMatch(r.oldHtml, /data-line=/, `old side of a ${r.kind} row`);
    if (!r.newVoid) assert.match(r.newHtml, /data-line=/, `new side of a ${r.kind} row`);
  }
});

test('a changed table is two tables: the removed row on the old side, the added on the new', () => {
  const rows = rowsOf(renderDiff(md(), OLD, NEW, { direction: 'rtl' }, 'word', 'split').html);
  const t = rows[3];
  assert.match(t.oldHtml, /<tr[^>]*class="[^"]*diff-removed"[^>]*>[\s\S]*?سلمى/);
  assert.doesNotMatch(t.oldHtml, /خالد/);
  assert.match(t.newHtml, /<tr[^>]*class="[^"]*diff-added"[^>]*>[\s\S]*?خالد/);
  assert.doesNotMatch(t.newHtml, /سلمى/);
  // الصف المعدَّل في الجهتين، والكلمة المضافة في الجديدة وحدها
  assert.match(t.newHtml, /<ins class="diff-ins">أول<\/ins>/);
  assert.doesNotMatch(t.oldHtml, /<ins|أول/);
});
