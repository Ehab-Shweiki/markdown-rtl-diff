// اختبار تكامل يعمل داخل VS Code الحقيقي (عبر @vscode/test-electron)
// MDRTL_TYPE=1 يفعّل اختبار الكتابة الحقيقية بلوحة المفاتيح (يتطلب xdotool وشاشة X).
const vscode = require('vscode');
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (name) => {
  if (!process.env.SHOT_DIR) return;
  try {
    execSync(`import -window root "${path.join(process.env.SHOT_DIR, name)}.png"`);
  } catch (e) {
    console.log('screenshot failed:', e.message);
  }
};
const xdo = (args) => execSync(`xdotool ${args}`, { encoding: 'utf8' });
const allTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs);
const isOurEditor = (t) => t && t.input instanceof vscode.TabInputCustom && t.input.viewType === 'markdownRtl.editor';
const isTextDiff = (t) => t && t.input instanceof vscode.TabInputTextDiff;
async function waitFor(cond, ms = 8000, what = 'condition') {
  for (let i = 0; i < ms / 100; i++) {
    if (await cond()) return;
    await sleep(100);
  }
  throw new Error(`timeout waiting for ${what}`);
}

async function step(name, fn) {
  try {
    await fn();
    console.log(`  ✔ ${name}`);
  } catch (e) {
    console.log(`  ✘ ${name}: ${e.message}`);
    throw e;
  }
}

async function closeAll() {
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await sleep(500);
}

async function run() {
  const ext = vscode.extensions.getExtension('open-source.markdown-rtl-diff');
  const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, 'sample.md');
  let doc;

  await step('extension is installed and declares the custom editor', async () => {
    assert.ok(ext, 'extension not found');
    const ce = ext.packageJSON.contributes.customEditors;
    assert.equal(ce[0].viewType, 'markdownRtl.editor');
  });

  await step('activates when a Markdown file opens', async () => {
    doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc);
    await waitFor(() => ext.isActive, 5000, 'activation');
    const cmds = await vscode.commands.getCommands(true);
    for (const c of ['markdownRtl.openEditor', 'markdownRtl.openChangesInline', 'markdownRtl.toggleDiff', 'markdownRtl.cycleDirection', 'markdownRtl.showSource'])
      assert.ok(cmds.includes(c), `missing command ${c}`);
    await vscode.commands.executeCommand('workbench.action.closeSidebar');
    await vscode.commands.executeCommand('workbench.action.closePanel');
  });

  await step('"Reopen Editor With…" lists our editor', async () => {
    vscode.commands.executeCommand('workbench.action.reopenWithEditor'); // لا ننتظر: تبقى القائمة مفتوحة
    await sleep(1500);
    shot('01-open-with-list');
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
    await sleep(300);
  });

  await step('Ctrl+Alt+D in the text editor → one tab in the WYSIWYG editor with inline changes', async () => {
    await vscode.commands.executeCommand('markdownRtl.toggleDiff');
    await waitFor(() => isOurEditor(vscode.window.tabGroups.activeTabGroup.activeTab), 8000, 'our editor');
    assert.equal(vscode.window.tabGroups.all.length, 1, 'must stay in one editor group');
    await sleep(2500);
    shot('02-toggle-diff-one-window');
  });

  // ───── نوافذ المقارنة من Git ─────
  const gitApi = vscode.extensions.getExtension('vscode.git').exports.getAPI(1);
  await step('git sees the uncommitted change', async () => {
    await waitFor(() => gitApi.repositories.length > 0, 15000, 'git repository');
    const repo = gitApi.repositories[0];
    await repo.status();
    await waitFor(() => repo.state.workingTreeChanges.some((c) => c.uri.fsPath === uri.fsPath), 10000, 'working tree change');
  });

  await step('Source Control "Open Changes" → replaced by ONE WYSIWYG tab (no side-by-side diff)', async () => {
    await closeAll();
    await vscode.commands.executeCommand('git.openChange', uri);
    await waitFor(() => isOurEditor(vscode.window.tabGroups.activeTabGroup.activeTab), 8000, 'our editor replacing the diff');
    await sleep(800);
    assert.ok(!allTabs().some(isTextDiff), 'a text diff tab is still open');
    assert.equal(allTabs().length, 1, `expected one tab, got ${allTabs().map((t) => t.label).join(', ')}`);
    assert.equal(vscode.window.tabGroups.all.length, 1);
    await sleep(2000);
    shot('03-scm-open-changes-inline');
  });

  await step('compare with the previous commit (HEAD~1 ↔ HEAD) → one read-only WYSIWYG tab', async () => {
    await closeAll();
    const left = gitApi.toGitUri(uri, 'HEAD~1');
    const right = gitApi.toGitUri(uri, 'HEAD');
    await vscode.commands.executeCommand('vscode.diff', left, right, 'sample.md (HEAD~1 ↔ HEAD)');
    await waitFor(() => isOurEditor(vscode.window.tabGroups.activeTabGroup.activeTab), 8000, 'our editor replacing the commit diff');
    await sleep(800);
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    assert.equal(tab.input.uri.scheme, 'git');
    assert.ok(!allTabs().some(isTextDiff), 'a text diff tab is still open');
    assert.equal(allTabs().length, 1);
    await sleep(2000);
    shot('04-previous-commit-inline');
  });

  await step('setting markdownRtl.diff.openDiffsInline=false keeps the normal text diff', async () => {
    await closeAll();
    const cfg = vscode.workspace.getConfiguration('markdownRtl');
    await cfg.update('diff.openDiffsInline', false, vscode.ConfigurationTarget.Global);
    try {
      await vscode.commands.executeCommand('git.openChange', uri);
      await sleep(2000);
      assert.ok(allTabs().some(isTextDiff), 'text diff was replaced although the setting is off');
      assert.ok(!allTabs().some(isOurEditor));
    } finally {
      await cfg.update('diff.openDiffsInline', undefined, vscode.ConfigurationTarget.Global);
    }
    // تفعيل تبويب المقارنة المتروك عمداً لا يستبدله لاحقاً
    await vscode.commands.executeCommand('workbench.action.nextEditor');
    await sleep(1000);
    assert.ok(allTabs().some(isTextDiff), 'kept text diff was replaced later');
  });

  // ───── التحرير ─────
  await step('opens with our editor (Open With…) and manual direction works', async () => {
    await closeAll();
    await vscode.commands.executeCommand('vscode.openWith', uri, 'markdownRtl.editor');
    await waitFor(() => isOurEditor(vscode.window.tabGroups.activeTabGroup.activeTab), 8000, 'our editor');
    await sleep(2500);
    shot('05-editor');
    await vscode.commands.executeCommand('markdownRtl.cycleDirection'); // auto → rtl
    await sleep(1200);
    shot('06-forced-rtl');
    await vscode.commands.executeCommand('markdownRtl.cycleDirection'); // rtl → ltr
    await vscode.commands.executeCommand('markdownRtl.cycleDirection'); // ltr → auto
    await sleep(800);
  });

  if (process.env.MDRTL_TYPE) {
    const before = doc.getText();
    const win = xdo('search --onlyvisible --name "Visual Studio Code"').trim().split('\n')[0];
    const geo = Object.fromEntries(
      xdo(`getwindowgeometry --shell ${win}`)
        .trim()
        .split('\n')
        .map((l) => l.split('=')),
    );
    const gx = Number(geo.X);
    const gy = Number(geo.Y);
    const gw = Number(geo.WIDTH);
    console.log(`    window geometry: ${gx},${gy} ${gw}x${geo.HEIGHT}`);

    await step('typing in the WYSIWYG editor updates the TextDocument', async () => {
      // نقر على العنوان العربي ثم End (نهاية منطقية) ثم الكتابة
      xdo(`mousemove ${gx + Math.round(gw * 0.6)} ${gy + Number(process.env.MDRTL_H1_Y || 150)} click 1`);
      await sleep(400);
      xdo('key End');
      xdo('type --delay 60 " QA"');
      await waitFor(() => doc.getText().includes('# دليل الإضافة QA'), 5000, 'typed text in the document');
      assert.ok(doc.isDirty, 'document should be dirty');
      shot('07-typed');
    });

    await step('Ctrl+S right after typing saves the pending text (flush before save)', async () => {
      xdo('type --delay 30 "Z"');
      xdo('key ctrl+s'); // قبل انقضاء مهلة الإرسال
      await waitFor(() => !doc.isDirty, 5000, 'save');
      const disk = fs.readFileSync(uri.fsPath, 'utf8');
      assert.ok(disk.includes('# دليل الإضافة QAZ'), `saved file lacks the last keystroke: ${disk.split('\n')[0]}`);
    });

    await step('Ctrl+Z inside the editor undoes through VS Code', async () => {
      xdo('key ctrl+z');
      await waitFor(() => !doc.getText().includes('QAZ'), 5000, 'undo');
      await sleep(600);
      shot('08-after-undo');
    });

    await step('Ctrl+Alt+D pressed inside the editor toggles the inline changes', async () => {
      const t = ext.exports._test;
      assert.equal(t.activeDiffOn(), false);
      xdo('key ctrl+alt+d');
      await waitFor(() => t.activeDiffOn() === true, 4000, 'diff on');
      await sleep(2000);
      shot('09-editor-diff');
      xdo('key ctrl+alt+d');
      await waitFor(() => t.activeDiffOn() === false, 4000, 'diff off');
    });

    await step('restore the original text', async () => {
      const edit = new vscode.WorkspaceEdit();
      edit.replace(uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), before);
      await vscode.workspace.applyEdit(edit);
      await doc.save();
    });
  }

  await step('"Show Source" opens the text editor beside it', async () => {
    await vscode.commands.executeCommand('markdownRtl.showSource');
    await sleep(1000);
    const ed = vscode.window.activeTextEditor;
    assert.ok(ed && ed.document.uri.toString() === uri.toString(), 'source not shown');
  });

  await step('side preview still works', async () => {
    await closeAll();
    await vscode.window.showTextDocument(doc);
    await vscode.commands.executeCommand('markdownRtl.openPreviewToSide');
    await sleep(2500);
    const t = allTabs().find((t) => t.input instanceof vscode.TabInputWebview && t.input.viewType.includes('markdownRtl.preview'));
    assert.ok(t, 'preview tab not found');
    shot('10-side-preview');
  });
}

module.exports = { run };
