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

  const t = () => ext.exports._test;
  const proposed = !!process.env.MDRTL_PROPOSED;
  const activeTab = () => vscode.window.tabGroups.activeTabGroup.activeTab;
  const diffSessions = () => t().sessions().filter((s) => s.role !== 'editor');
  const describe = () => JSON.stringify({ tabs: allTabs().map((x) => [x.label, x.input && x.input.constructor.name]), sessions: t().sessions() });

  await step(`one-window diff API detected = ${proposed}`, async () => {
    assert.equal(t().inlineDiffSupported(), proposed);
  });

  await step('Source Control "Open Changes" keeps VS Code\'s text diff (no hijack by default)', async () => {
    await closeAll();
    await vscode.commands.executeCommand('git.openChange', uri);
    await waitFor(() => isTextDiff(activeTab()), 8000, 'text diff');
    await sleep(1500);
    assert.ok(isTextDiff(activeTab()), 'the text diff was replaced: ' + describe());
    assert.ok(!allTabs().some(isOurEditor));
    assert.equal(diffSessions().length, 0);
  });

  /** يتحقق من عرض المقارنة في هذا المحرر مع بقاء اسم التبويب. */
  async function expectOurDiff(label, modifiedUri, shotName) {
    await waitFor(() => (proposed ? diffSessions().length === 1 : diffSessions().length === 2), 10000, 'diff sessions');
    await waitFor(() => diffSessions().every((s) => s.source), 6000, 'diff rendered');
    await sleep(1500);
    assert.equal(activeTab().label, label, 'tab name changed: ' + describe());
    assert.equal(allTabs().length, 1, describe());
    assert.equal(vscode.window.tabGroups.all.length, 1);
    const ss = diffSessions();
    if (proposed) {
      assert.equal(ss[0].role, 'inlineDiff');
      assert.equal(ss[0].uri, modifiedUri.toString());
      assert.equal(ss[0].selection, 'ref');
      assert.equal(ss[0].source, 'ref');
      assert.ok(ss[0].diffOn);
    } else {
      const mod = ss.find((s) => s.role === 'diffModified');
      const orig = ss.find((s) => s.role === 'diffOriginal');
      assert.ok(mod && orig, 'sides not paired: ' + describe());
      assert.equal(mod.uri, modifiedUri.toString());
      assert.equal(mod.ref, orig.uri);
      assert.equal(orig.ref, mod.uri);
      assert.ok(mod.diffOn && orig.diffOn);
    }
    shot(shotName);
  }

  let scmLabel;
  await step('"Reopen Editor With → Markdown Editor (RTL & Diff)" on that diff compares in place, keeping the tab name', async () => {
    scmLabel = activeTab().label;
    await vscode.commands.executeCommand('reopenActiveEditorWith', 'markdownRtl.editor');
    await expectOurDiff(scmLabel, uri, proposed ? '03-scm-diff-one-window' : '03-scm-diff-side-by-side');
  });

  if (process.env.MDRTL_TYPE && proposed) {
    await step('typing inside the one-window diff edits and saves the file (tab name kept)', async () => {
      const before = doc.getText();
      const win = xdo('search --onlyvisible --name "Visual Studio Code"').trim().split('\n')[0];
      const geo = Object.fromEntries(xdo(`getwindowgeometry --shell ${win}`).trim().split('\n').map((l) => l.split('=')));
      xdo(`mousemove ${Number(geo.X) + Math.round(Number(geo.WIDTH) * 0.6)} ${Number(geo.Y) + Number(process.env.MDRTL_H1_Y || 150)} click 1`);
      await sleep(400);
      xdo('key End');
      xdo('type --delay 60 " QD"');
      await waitFor(() => doc.getText().includes('# دليل الإضافة QD'), 5000, 'typed text in the document');
      xdo('key ctrl+s');
      await waitFor(() => !doc.isDirty, 5000, 'save');
      assert.ok(fs.readFileSync(uri.fsPath, 'utf8').includes('# دليل الإضافة QD'), 'not saved to disk');
      assert.equal(activeTab().label, scmLabel);
      await sleep(1200);
      shot('03b-typed-in-diff');
      const edit = new vscode.WorkspaceEdit();
      edit.replace(uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), before);
      await vscode.workspace.applyEdit(edit);
      await doc.save();
    });
  }

  await step('"Text diff" returns to VS Code\'s text diff with the same name', async () => {
    await t().openTextDiff();
    await waitFor(() => isTextDiff(activeTab()), 8000, 'text diff again');
    await sleep(800);
    assert.equal(activeTab().label, scmLabel);
    assert.equal(allTabs().length, 1, describe());
  });

  await step('compare with the previous commit (HEAD~1 ↔ HEAD) in this editor; commits are listed', async () => {
    await closeAll();
    const left = gitApi.toGitUri(uri, 'HEAD~1');
    const right = gitApi.toGitUri(uri, 'HEAD');
    const label = 'sample.md (HEAD~1) ↔ sample.md (HEAD)';
    // مثل «Reopen Editor With…»: الأمر الذي يستدعيه vscode.diff مع اختيار هذا المحرر
    await vscode.commands.executeCommand('_workbench.diff', left, right, label, [-1, { override: 'markdownRtl.editor' }]);
    await expectOurDiff(label, right, proposed ? '04-commit-diff-one-window' : '04-commit-diff-side-by-side');
    const opts = await (async () => {
      const s = diffSessions().find((x) => x.role !== 'diffOriginal');
      assert.ok(s);
      return t().baselineOptions();
    })();
    const commits = opts.filter((o) => o.value.startsWith('commit:'));
    assert.equal(commits.length, 2, JSON.stringify(opts));
  });

  await step('setting markdownRtl.diff.openDiffsInline=true reopens text diffs here, keeping the name', async () => {
    await closeAll();
    const cfg = vscode.workspace.getConfiguration('markdownRtl');
    await cfg.update('diff.openDiffsInline', true, vscode.ConfigurationTarget.Global);
    try {
      await vscode.commands.executeCommand('git.openChange', uri);
      await expectOurDiff(scmLabel, uri, '05-auto-open-diffs');
      assert.ok(!allTabs().some(isTextDiff), 'a text diff tab is still open');
    } finally {
      await cfg.update('diff.openDiffsInline', undefined, vscode.ConfigurationTarget.Global);
    }
  });

  if (!proposed) {
    await step('"Enable One-Window Diffs" adds the extension to argv.json (comments kept)', async () => {
      const argv = path.join(require('os').homedir(), '.vscode', 'argv.json');
      const backup = fs.existsSync(argv) ? fs.readFileSync(argv, 'utf8') : undefined;
      try {
        // لا ننتظر الأمر: ينتظر هو زر «Quit VS Code» في الإشعار
        vscode.commands.executeCommand('markdownRtl.enableInlineDiffs');
        await waitFor(() => fs.existsSync(argv) && fs.readFileSync(argv, 'utf8').includes('open-source.markdown-rtl-diff'), 10000, 'argv.json updated');
        const text = fs.readFileSync(argv, 'utf8');
        assert.match(text, /"enable-proposed-api":\s*\[\s*"open-source\.markdown-rtl-diff"\s*\]/);
        if (backup) {
          assert.ok(text.includes('// This configuration file allows'), 'comments were lost');
          for (const k of ['enable-crash-reporter', 'crash-reporter-id']) if (backup.includes(`"${k}"`)) assert.ok(text.includes(`"${k}"`), `${k} lost`);
        }
        await sleep(800);
        shot('05b-argv-enabled');
      } finally {
        // إعادة الملف كما كان (يُقرأ عند تشغيل VS Code، فلا يؤثر في هذه الجلسة)
        if (backup !== undefined) fs.writeFileSync(argv, backup);
        else if (fs.existsSync(argv)) fs.unlinkSync(argv);
        await vscode.commands.executeCommand('notifications.clearAll');
        await closeAll();
      }
    });
  }

  await step('editor: "vs Git HEAD" and older commits load from git', async () => {
    await closeAll();
    await vscode.commands.executeCommand('vscode.openWith', uri, 'markdownRtl.editor');
    await waitFor(() => isOurEditor(activeTab()), 8000, 'our editor');
    await waitFor(() => t().sessions().length === 1, 4000, 'session');
    t().setBaseline('git');
    await waitFor(() => t().sessions()[0].source === 'git', 6000, 'git baseline: ' + describe());
    const opts = await t().baselineOptions();
    const commits = opts.filter((o) => o.value.startsWith('commit:'));
    assert.equal(commits.length, 2, JSON.stringify(opts));
    t().setBaseline(commits[1].value); // الأقدم
    await waitFor(() => t().sessions()[0].source === 'commit' && t().sessions()[0].selection === commits[1].value, 6000, 'commit baseline');
    await sleep(2000);
    shot('06-editor-vs-first-commit');
  });

  // ───── التحرير ─────
  await step('opens with our editor (Open With…) and manual direction works', async () => {
    await closeAll();
    await vscode.commands.executeCommand('vscode.openWith', uri, 'markdownRtl.editor');
    await waitFor(() => isOurEditor(vscode.window.tabGroups.activeTabGroup.activeTab), 8000, 'our editor');
    await sleep(2500);
    shot('07-editor');
    await vscode.commands.executeCommand('markdownRtl.cycleDirection'); // auto → rtl
    await sleep(1200);
    shot('08-forced-rtl');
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
      shot('09-typed');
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
      shot('10-after-undo');
    });

    await step('Ctrl+Alt+D pressed inside the editor toggles the inline changes', async () => {
      const t = ext.exports._test;
      assert.equal(t.activeDiffOn(), false);
      xdo('key ctrl+alt+d');
      await waitFor(() => t.activeDiffOn() === true, 4000, 'diff on');
      await sleep(2000);
      shot('11-editor-diff');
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
    shot('12-side-preview');
  });
}

module.exports = { run };
