/**
 * تفعيل واجهة VS Code المقترحة customEditorDiffs لهذه الإضافة، كي تُعرض المقارنة في نافذة واحدة.
 * VS Code لا يسمح للإضافات المثبّتة باستخدام الواجهات المقترحة إلا إذا أُدرج معرّفها في
 * "enable-proposed-api" داخل ملف argv.json (أمر «Preferences: Configure Runtime Arguments»)،
 * ثم أُعيد تشغيل VS Code بالكامل.
 */
import { applyEdits, modify, parse, ParseError } from 'jsonc-parser';
import * as vscode from 'vscode';

const ARGV_KEY = 'enable-proposed-api';

export async function enableInlineDiffs(context: vscode.ExtensionContext, alreadyEnabled: boolean): Promise<void> {
  const t = vscode.l10n.t;
  const id = context.extension.id;
  if (alreadyEnabled) {
    void vscode.window.showInformationMessage(t('One-window diffs are already enabled.'));
    return;
  }

  // يفتح VS Code ملف argv.json (وينشئه إن لم يوجد)
  await vscode.commands.executeCommand('workbench.action.configureRuntimeArguments');
  const isArgv = (d: vscode.TextDocument | undefined) => !!d && /\/argv\.json$/i.test(d.uri.path);
  let doc = vscode.window.activeTextEditor?.document;
  if (!isArgv(doc)) doc = vscode.workspace.textDocuments.find(isArgv);
  if (!doc) {
    void vscode.window.showErrorMessage(t('Could not open argv.json. Run "Preferences: Configure Runtime Arguments" and add "{0}": ["{1}"].', ARGV_KEY, id));
    return;
  }

  const text = doc.getText();
  const errors: ParseError[] = [];
  const tree = (parse(text, errors, { allowTrailingComma: true }) ?? {}) as Record<string, unknown>;
  const current = Array.isArray(tree[ARGV_KEY]) ? (tree[ARGV_KEY] as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  if (!current.some((x) => x.toLowerCase() === id.toLowerCase())) {
    const indent = /^( +)"/m.exec(text)?.[1];
    const edits = modify(text, [ARGV_KEY], [...current, id], {
      formattingOptions: { insertSpaces: !!indent, tabSize: indent?.length ?? 4, eol: text.includes('\r\n') ? '\r\n' : '\n' },
    });
    const updated = applyEdits(text, edits);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(text.length)), updated);
    if (!(await vscode.workspace.applyEdit(edit)) || !(await doc.save())) {
      void vscode.window.showErrorMessage(t('Could not update argv.json. Add "{0}": ["{1}"] to it manually.', ARGV_KEY, id));
      return;
    }
  }

  const quit = t('Quit VS Code');
  const pick = await vscode.window.showInformationMessage(
    t('Added this extension to "{0}" in argv.json. Quit VS Code completely and start it again (reloading the window is not enough) to show diffs in one window.', ARGV_KEY),
    quit,
  );
  if (pick === quit) await vscode.commands.executeCommand('workbench.action.quit');
}
