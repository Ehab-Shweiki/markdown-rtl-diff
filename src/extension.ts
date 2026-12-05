import * as vscode from 'vscode';
import { EDITOR_VIEW_TYPE, PreviewManager, VIEW_TYPE } from './preview';
import { BaselineProvider, BaselineKind } from './baseline';
import { Direction } from './rtl';

export function activate(context: vscode.ExtensionContext): void {
  const baselines = new BaselineProvider();
  const previews = new PreviewManager(context, baselines);
  context.subscriptions.push(baselines, previews);

  /** المستند المستهدف: المحرر النشط إن كان Markdown، وإلا المستند المعروض في المعاينة. */
  const targetUri = (arg?: unknown): vscode.Uri | undefined => {
    if (arg instanceof vscode.Uri) return arg;
    const ed = vscode.window.activeTextEditor;
    if (!previews.isPreviewActive && ed && ed.document.languageId === 'markdown') return ed.document.uri;
    return previews.activeResource ?? ed?.document.uri;
  };

  const dirLabel = (d: Direction) =>
    d === 'auto' ? vscode.l10n.t('Auto') : d === 'rtl' ? vscode.l10n.t('RTL') : vscode.l10n.t('LTR');

  // ───── شريط الحالة ─────
  const status = vscode.window.createStatusBarItem('markdownRtl.direction', vscode.StatusBarAlignment.Right, 100);
  status.name = vscode.l10n.t('Markdown text direction');
  status.command = 'markdownRtl.setDirection';
  context.subscriptions.push(status);
  const updateStatus = async () => {
    const uri = targetUri();
    const ed = vscode.window.activeTextEditor;
    const relevant = previews.isPreviewActive || (ed && ed.document.languageId === 'markdown');
    if (!uri || !relevant) {
      status.hide();
      return;
    }
    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      const st = previews.effectiveDirection(doc);
      const icon = st.direction === 'rtl' ? '$(arrow-left)' : st.direction === 'ltr' ? '$(arrow-right)' : '$(arrow-swap)';
      status.text = `${icon} ${dirLabel(st.direction)}${previews.isDiffEnabled ? ' $(diff)' : ''}`;
      status.tooltip =
        vscode.l10n.t('Markdown preview direction: {0}', dirLabel(st.direction)) +
        (st.directionSource === 'frontmatter' ? ` (${vscode.l10n.t('set in file front matter')})` : '');
      status.show();
    } catch {
      status.hide();
    }
  };
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(updateStatus),
    previews.onDidChangeState(updateStatus),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('markdownRtl') && updateStatus()),
  );
  updateStatus();

  // ───── الأوامر ─────
  context.subscriptions.push(
    vscode.commands.registerCommand('markdownRtl.openPreview', (uri?: vscode.Uri) => {
      const u = targetUri(uri);
      if (u) previews.show(u, vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.Active);
    }),
    vscode.commands.registerCommand('markdownRtl.openPreviewToSide', (uri?: vscode.Uri) => {
      const u = targetUri(uri);
      if (u) previews.show(u, vscode.ViewColumn.Beside);
    }),
    vscode.commands.registerCommand('markdownRtl.setDirection', async (uri?: vscode.Uri) => {
      const u = targetUri(uri);
      if (!u) return;
      const current = previews.getManualDirection(u);
      type Item = vscode.QuickPickItem & { value: Direction | undefined };
      const items: Item[] = [
        { label: '$(arrow-swap) ' + vscode.l10n.t('Auto'), description: vscode.l10n.t('Detect per paragraph'), value: 'auto' },
        { label: '$(arrow-left) ' + vscode.l10n.t('RTL'), description: vscode.l10n.t('Right to left'), value: 'rtl' },
        { label: '$(arrow-right) ' + vscode.l10n.t('LTR'), description: vscode.l10n.t('Left to right'), value: 'ltr' },
        { label: '$(settings) ' + vscode.l10n.t('Use setting'), description: vscode.l10n.t('Remove the manual choice for this file'), value: undefined },
      ];
      for (const it of items) if (it.value === current && current) it.picked = true;
      const pick = await vscode.window.showQuickPick(items, { placeHolder: vscode.l10n.t('Text direction for this file') });
      if (pick) await previews.setManualDirection(u, pick.value);
    }),
    vscode.commands.registerCommand('markdownRtl.cycleDirection', async (uri?: vscode.Uri) => {
      const u = targetUri(uri);
      if (!u) return;
      const doc = await vscode.workspace.openTextDocument(u);
      const cur = previews.effectiveDirection(doc).direction;
      const next: Direction = cur === 'auto' ? 'rtl' : cur === 'rtl' ? 'ltr' : 'auto';
      await previews.setManualDirection(u, next);
      vscode.window.setStatusBarMessage(vscode.l10n.t('Markdown preview direction: {0}', dirLabel(next)), 2000);
    }),
    vscode.commands.registerCommand('markdownRtl.toggleDiff', () => {
      previews.setDiffEnabled(!previews.isDiffEnabled);
      const u = targetUri();
      if (u && previews.isDiffEnabled && !previews.activeResource) previews.show(u, vscode.ViewColumn.Beside);
    }),
    vscode.commands.registerCommand('markdownRtl.setDiffBaseline', async () => {
      type Item = vscode.QuickPickItem & { value: BaselineKind };
      const pick = await vscode.window.showQuickPick<Item>(
        [
          { label: 'Git HEAD', description: vscode.l10n.t('Changes since the last commit'), value: 'git' },
          { label: vscode.l10n.t('Saved file'), description: vscode.l10n.t('Unsaved changes only'), value: 'saved' },
        ],
        { placeHolder: vscode.l10n.t('Compare against') },
      );
      if (pick) previews.setBaseline(pick.value);
    }),
    vscode.commands.registerCommand('markdownRtl.showSource', () => previews.showSource()),
    // يظهر في قائمة «Open With…» و«Reopen Editor With…» لملفات Markdown
    vscode.window.registerCustomEditorProvider(EDITOR_VIEW_TYPE, previews, {
      webviewOptions: { enableFindWidget: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
      async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: { resource?: string } | undefined) {
        previews.restore(panel, state?.resource ? vscode.Uri.parse(state.resource) : undefined);
      },
    }),
  );
}

export function deactivate(): void {
  /* لا شيء */
}
