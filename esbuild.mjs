import * as esbuild from 'esbuild';
import { readdirSync } from 'node:fs';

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

if (test) {
  const entryPoints = readdirSync('test').filter((f) => f.endsWith('.test.ts')).map((f) => `test/${f}`);
  await esbuild.build({ ...node, entryPoints, outdir: 'dist-test' });
} else {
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
