// يشغّل اختبار التكامل داخل VS Code (يتطلب شاشة؛ على Linux بلا واجهة: xvfb-run)
// ينشئ مساحة عمل فيها مستودع Git بإيداعين وتعديلات غير مودعة، لاختبار نوافذ المقارنة من Source Control.
// MDRTL_PROPOSED=1 يفعّل واجهة المقارنة في نافذة واحدة (customEditorDiffs)، وبدونه تُختبر المقارنة جنباً إلى جنب.
import { downloadAndUnzipVSCode, runTests } from '@vscode/test-electron';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const version = process.env.VSCODE_VERSION || 'stable';
const work = mkdtempSync(join(tmpdir(), 'mdrtl-'));
const workspace = join(work, 'workspace');
const userData = join(work, 'user-data');
mkdirSync(workspace);
mkdirSync(join(userData, 'User'), { recursive: true });

const sample = (v) => `# دليل الإضافة

${v >= 2 ? 'هذا نص عربي يظهر من اليمين إلى اليسار تلقائياً في كل فقرة.' : 'هذا نص عربي يظهر من اليمين إلى اليسار تلقائياً.'}
${v >= 3 ? '\nفقرة جديدة **مضافة** لتجربة عرض الفروقات المضمّنة.\n' : ''}
English paragraphs ${v >= 3 ? 'remain' : 'stay'} left-to-right in the same file.

- عنصر أول
- ${v >= 3 ? 'عنصر ثانٍ بعد التعديل' : 'عنصر ثانٍ'}
${v >= 2 ? '- عنصر ثالث\n' : ''}
\`\`\`js
console.log("code stays LTR");
\`\`\`

| العمود | القيمة |
|---|---|
| أ | ${v >= 2 ? 2 : 1} |
`;

const git = (...args) => execFileSync('git', args, { cwd: workspace, stdio: 'pipe' });
git('init', '-q', '-b', 'main');
git('config', 'user.name', 'Test');
git('config', 'user.email', 'test@example.invalid');
writeFileSync(join(workspace, 'sample.md'), sample(1));
git('add', '.');
git('commit', '-q', '-m', 'first');
writeFileSync(join(workspace, 'sample.md'), sample(2));
git('commit', '-q', '-am', 'second');
writeFileSync(join(workspace, 'sample.md'), sample(3)); // تعديلات غير مودعة

writeFileSync(
  join(userData, 'User', 'settings.json'),
  JSON.stringify({
    'window.newWindowDimensions': 'maximized',
    'workbench.startupEditor': 'none',
    'security.workspace.trust.enabled': false,
    'workbench.tips.enabled': false,
    'update.mode': 'none',
    'telemetry.telemetryLevel': 'off',
    'git.autoRepositoryDetection': true,
    'git.openRepositoryInParentFolders': 'always',
  }),
);

const vscodeExecutablePath = await downloadAndUnzipVSCode(version);
await runTests({
  vscodeExecutablePath,
  extensionDevelopmentPath: root,
  extensionTestsPath: join(root, 'test/integration/suite.js'),
  extensionTestsEnv: { SHOT_DIR: process.env.SHOT_DIR || '', MDRTL_TYPE: process.env.MDRTL_TYPE || '', MDRTL_PROPOSED: process.env.MDRTL_PROPOSED || '' },
  launchArgs: [
    workspace,
    '--disable-extensions',
    '--no-sandbox',
    '--disable-gpu',
    '--user-data-dir',
    userData,
    '--skip-welcome',
    '--skip-release-notes',
    // MDRTL_PROPOSED=1: كما لو أضاف المستخدم الإضافة إلى "enable-proposed-api" في argv.json
    ...(process.env.MDRTL_PROPOSED ? ['--enable-proposed-api', 'open-source.markdown-rtl-diff'] : []),
  ],
});
