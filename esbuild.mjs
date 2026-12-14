import * as esbuild from 'esbuild';
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';

const watch = process.argv.includes('--watch');
const test = process.argv.includes('--test');

// mainFields: نسخ ESM من الحزم أولاً (نسخة UMD من jsonc-parser تستخدم require ديناميكياً لا يُجمَّع)
const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node18', sourcemap: true, logLevel: 'info', mainFields: ['module', 'main'] };

// واجهة المحرر المنسّق داخل الـ webview (متصفح، وحدات ES مع تقسيم للأجزاء التي تُحمَّل عند الحاجة)
const webview = {
  bundle: true,
  platform: 'browser',
  format: 'esm',
  splitting: true,
  target: 'es2022',
  entryPoints: ['webview-src/editor.ts'],
  outdir: 'dist/webview',
  external: ['node:*'],
  loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file' },
  minify: !watch,
  sourcemap: watch,
  logLevel: 'info',
};

// KaTeX و Mermaid للمعاينة: تُنسخ كما هي وتُحمَّل في الصفحة حين يكون في المستند معادلة أو مخطط
function copyVendor() {
  const out = 'dist/vendor';
  mkdirSync(`${out}/fonts`, { recursive: true });
  copyFileSync('node_modules/katex/dist/katex.min.js', `${out}/katex.min.js`);
  copyFileSync('node_modules/katex/dist/katex.min.css', `${out}/katex.min.css`);
  // المتصفح يأخذ woff2 أولاً، فالصيغ الأخرى لا تلزم
  for (const f of readdirSync('node_modules/katex/dist/fonts').filter((f) => f.endsWith('.woff2'))) {
    copyFileSync(`node_modules/katex/dist/fonts/${f}`, `${out}/fonts/${f}`);
  }
  copyFileSync('node_modules/@mermaid-js/tiny/dist/mermaid.tiny.js', `${out}/mermaid.tiny.js`);
  copyFileSync('node_modules/katex/LICENSE', `${out}/katex.LICENSE.txt`);
  copyFileSync('node_modules/@mermaid-js/tiny/LICENSE', `${out}/mermaid.LICENSE.txt`);
  copyFileSync('node_modules/@mermaid-js/tiny/THIRD_PARTY_NOTICES', `${out}/mermaid.THIRD_PARTY_NOTICES.txt`);
}

if (test) {
  const entryPoints = readdirSync('test').filter((f) => f.endsWith('.test.ts')).map((f) => `test/${f}`);
  await esbuild.build({ ...node, entryPoints, outdir: 'dist-test' });
} else {
  copyVendor();
  const contexts = [
    await esbuild.context({ ...node, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js', external: ['vscode'], minify: !watch }),
    await esbuild.context(webview),
  ];
  if (watch) await Promise.all(contexts.map((c) => c.watch()));
  else {
    await Promise.all(contexts.map((c) => c.rebuild()));
    await Promise.all(contexts.map((c) => c.dispose()));
  }
}
