// يشغّل اختبار التكامل داخل VS Code (يتطلب شاشة؛ على Linux بلا واجهة: xvfb-run)
import { downloadAndUnzipVSCode, runTests } from '@vscode/test-electron';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const version = process.env.VSCODE_VERSION || 'stable';
const work = mkdtempSync(join(tmpdir(), 'mdrtl-'));
const workspace = join(work, 'workspace');
const userData = join(work, 'user-data');
mkdirSync(workspace);
mkdirSync(join(userData, 'User'), { recursive: true });
writeFileSync(
  join(workspace, 'sample.md'),
  `# دليل الإضافة

هذا نص عربي يظهر من اليمين إلى اليسار تلقائياً.

English paragraphs stay left-to-right in the same file.

- عنصر أول
- عنصر ثانٍ

\`\`\`js
console.log("code stays LTR");
\`\`\`

| العمود | القيمة |
|---|---|
| أ | 1 |
`,
);
writeFileSync(
  join(userData, 'User', 'settings.json'),
  JSON.stringify({
    'window.newWindowDimensions': 'maximized',
    'workbench.startupEditor': 'none',
    'security.workspace.trust.enabled': false,
    'workbench.tips.enabled': false,
    'update.mode': 'none',
    'telemetry.telemetryLevel': 'off',
  }),
);

const vscodeExecutablePath = await downloadAndUnzipVSCode(version);
await runTests({
  vscodeExecutablePath,
  extensionDevelopmentPath: root,
  extensionTestsPath: join(root, 'test/integration/suite.js'),
  extensionTestsEnv: { SHOT_DIR: process.env.SHOT_DIR || '' },
  launchArgs: [workspace, '--disable-extensions', '--no-sandbox', '--disable-gpu', '--user-data-dir', userData, '--skip-welcome', '--skip-release-notes'],
});
