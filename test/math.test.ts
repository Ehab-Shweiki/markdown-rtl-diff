import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRenderer } from '../src/renderer';
import { renderDiff, tokenize } from '../src/diff';

const render = (src: string) => createRenderer({ allowHtml: true }).render(src, { direction: 'auto' });
const texOf = (html: string) => Array.from(html.matchAll(/data-tex="([^"]*)"/g)).map((m) => m[1]);

test('inline formulas: $...$ and $`...`$, the text kept in data-tex, left to right', () => {
  const html = render('الطاقة $E = mc^2$ والعلاقة $`a < b`$ معاً.');
  assert.deepEqual(texOf(html), ['E = mc^2', 'a &lt; b']);
  assert.match(html, /<span class="math math-inline" dir="ltr" data-tex="E = mc\^2">/);
});

test('money is not a formula: a space after the opening $, or a digit after the closing one', () => {
  assert.deepEqual(texOf(render('It costs $5 and $10 today.')), []);
  assert.deepEqual(texOf(render('Not $ x$ nor $x $.')), []);
  assert.deepEqual(texOf(render('An escaped \\$x$ stays text.')), []);
});

test('display formulas: $$ on its own lines, $$ on one line, and a math block, each with its lines', () => {
  const src = ['$$', '\\int_0^1 x\\,dx', '$$', '', '$$a^2 + b^2$$', '', '```math', 'x = \\frac{1}{2}', '```', ''].join('\n');
  const html = render(src);
  assert.deepEqual(texOf(html), ['\\int_0^1 x\\,dx', 'a^2 + b^2', 'x = \\frac{1}{2}']);
  const blocks = Array.from(html.matchAll(/<div class="code-line math math-display" dir="ltr" data-line="(\d+)" data-line-end="(\d+)"/g)).map((m) => [Number(m[1]), Number(m[2])]);
  assert.deepEqual(blocks, [[0, 3], [4, 5], [6, 9]]);
});

test('an open $$ that is never closed, or crosses an empty line, is plain text', () => {
  assert.deepEqual(texOf(render('$$\nx\n\ny$$\n')), []);
  assert.deepEqual(texOf(render('$$ alone\n')), []);
});

test('a mermaid block is kept as its text, to be drawn in the page', () => {
  const html = render('```mermaid\ngraph LR\n  A --> B\n```\n');
  assert.match(html, /<div class="code-line mermaid-block" dir="ltr" data-line="0" data-line-end="4"><pre class="mermaid-src">graph LR\n {2}A --&gt; B\n<\/pre><\/div>/);
});

test('in a diff an inline formula is one word, so a change replaces it whole', () => {
  assert.deepEqual(tokenize('a $x+1$ b'), ['a', ' ', '$x+1$', ' ', 'b']);
  const { html } = renderDiff(createRenderer({ allowHtml: true }), 'قيمة $x+1$ هنا.\n', 'قيمة $x+2$ هنا.\n', { direction: 'auto' });
  assert.match(html, /<del class="diff-del"><span class="math math-inline" dir="ltr" data-tex="x\+1">/);
  assert.match(html, /<ins class="diff-ins"><span class="math math-inline" dir="ltr" data-tex="x\+2">/);
});

test('a changed diagram or display formula is compared whole: the old one and the new one', () => {
  const md = createRenderer({ allowHtml: true });
  const { html } = renderDiff(md, '```mermaid\ngraph LR\n  A --> B\n```\n', '```mermaid\ngraph LR\n  A --> C\n```\n', { direction: 'auto' });
  assert.match(html, /diff-modified-split/);
  assert.equal((html.match(/mermaid-block/g) || []).length, 2);
  assert.doesNotMatch(html, /<ins|<del/, 'no marks inside the diagram text');
});
