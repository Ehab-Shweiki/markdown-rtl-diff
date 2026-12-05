// اختبار تكامل يعمل داخل VS Code الحقيقي (عبر @vscode/test-electron)
const vscode = require('vscode');
const assert = require('assert');
const path = require('path');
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
const allTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs);

async function step(name, fn) {
  try {
    await fn();
    console.log(`  ✔ ${name}`);
  } catch (e) {
    console.log(`  ✘ ${name}: ${e.message}`);
    throw e;
  }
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
    for (let i = 0; i < 20 && !ext.isActive; i++) await sleep(250);
    assert.ok(ext.isActive, 'not activated');
    const cmds = await vscode.commands.getCommands(true);
    for (const c of ['markdownRtl.openPreviewToSide', 'markdownRtl.toggleDiff', 'markdownRtl.cycleDirection', 'markdownRtl.showSource'])
      assert.ok(cmds.includes(c), `missing command ${c}`);
  });

  await step('"Reopen Editor With…" list', async () => {
    vscode.commands.executeCommand('workbench.action.reopenWithEditor'); // لا ننتظر: تبقى القائمة مفتوحة
    await sleep(1500);
    shot('1-open-with-list');
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
    await sleep(300);
  });

  await step('side preview opens', async () => {
    await vscode.commands.executeCommand('markdownRtl.openPreviewToSide');
    await sleep(3000);
    const t = allTabs().find((t) => t.input instanceof vscode.TabInputWebview && t.input.viewType.includes('markdownRtl.preview'));
    assert.ok(t, 'preview tab not found');
    shot('2-side-preview');
  });

  await step('inline diff of unsaved edits', async () => {
    const edit = new vscode.WorkspaceEdit();
    edit.insert(uri, new vscode.Position(4, 0), 'فقرة جديدة **مضافة** للتجربة.\n\n');
    edit.replace(uri, new vscode.Range(2, 0, 2, 12), 'هذا نص تجريبي');
    assert.ok(await vscode.workspace.applyEdit(edit));
    await vscode.commands.executeCommand('markdownRtl.toggleDiff');
    await sleep(3000);
    shot('3-diff');
    await vscode.commands.executeCommand('markdownRtl.toggleDiff');
    await doc.save();
  });

  await step('opens with our custom editor (Open With…)', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('vscode.openWith', uri, 'markdownRtl.editor');
    await sleep(3000);
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    assert.ok(tab && tab.input instanceof vscode.TabInputCustom, 'active tab is not a custom editor');
    assert.equal(tab.input.viewType, 'markdownRtl.editor');
    shot('4-custom-editor');
  });

  await step('manual direction works inside the custom editor', async () => {
    await vscode.commands.executeCommand('markdownRtl.cycleDirection'); // auto → rtl
    await sleep(1500);
    shot('5-forced-rtl');
    await vscode.commands.executeCommand('markdownRtl.cycleDirection'); // rtl → ltr
    await vscode.commands.executeCommand('markdownRtl.cycleDirection'); // ltr → auto
  });

  await step('"Show Source" opens the text editor beside it', async () => {
    await vscode.commands.executeCommand('markdownRtl.showSource');
    await sleep(1000);
    const ed = vscode.window.activeTextEditor;
    assert.ok(ed && ed.document.uri.toString() === uri.toString(), 'source not shown');
  });
}

module.exports = { run };
