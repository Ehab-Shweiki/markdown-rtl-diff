import * as vscode from 'vscode';
import { PreviewManager, VIEW_TYPE } from './preview';
import { BaselineProvider, BaselineKind } from './baseline';
import { BaselineSel, EDITOR_VIEW_TYPE, MarkdownEditorProvider } from './editorProvider';
import { enableInlineDiffs } from './proposedApi';
import { Direction } from './rtl';

export function activate(context: vscode.ExtensionContext) {
  const baselines = new BaselineProvider();
  const previews = new PreviewManager(context, baselines);
  const editors = new MarkdownEditorProvider(context, previews, baselines);
  context.subscriptions.push(baselines, previews, editors);

  const isMarkdownEditor = (ed: vscode.TextEditor | undefined): ed is vscode.TextEditor =>
    !!ed && ed.document.languageId === 'markdown';

  /** المستند المستهدف: المحرر المنسّق النشط، ثم محرر النص النشط، ثم المستند المعروض في المعاينة. */
  const targetUri = (arg?: unknown): vscode.Uri | undefined => {
    if (arg instanceof vscode.Uri) return arg;
    const session = editors.activeSession;
    if (session) return session.uri;
    const ed = vscode.window.activeTextEditor;
    if (!previews.isPreviewActive && isMarkdownEditor(ed)) return ed.document.uri;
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
    const session = editors.activeSession;
    const relevant = !!session || previews.isPreviewActive || isMarkdownEditor(vscode.window.activeTextEditor);
    const uri = targetUri();
    if (!uri || !relevant) {
      status.hide();
      return;
    }
    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      const st = previews.effectiveDirection(doc);
      const icon = st.direction === 'rtl' ? '$(arrow-left)' : st.direction === 'ltr' ? '$(arrow-right)' : '$(arrow-swap)';
      const diffOn = session ? session.diffOn : previews.isDiffEnabled;
      status.text = `${icon} ${dirLabel(st.direction)}${diffOn ? ' $(diff)' : ''}`;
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
    editors.onDidChangeActive(updateStatus),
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
    vscode.commands.registerCommand('markdownRtl.openEditor', (uri?: vscode.Uri) => {
      const u = targetUri(uri);
      if (u) return editors.open(u, { column: vscode.window.tabGroups.activeTabGroup.viewColumn });
    }),
    // من قائمة Source Control: تغييرات الملف في هذا المحرر — في نافذة مقارنة واحدة باسم Git المعتاد
    // إن توفرت الواجهة المقترحة، وإلا في المحرر نفسه بوضع الفروقات مقارنةً بـ HEAD
    vscode.commands.registerCommand('markdownRtl.openChangesInline', async (...args: unknown[]) => {
      type State = { resourceUri: vscode.Uri; leftUri?: unknown; rightUri?: unknown; command?: vscode.Command };
      const states = args.flat().filter((a): a is State => !!a && (a as State).resourceUri instanceof vscode.Uri);
      if (!states.length) {
        const u = targetUri();
        if (u) await editors.open(u, { diff: true });
        return;
      }
      for (const st of states) {
        if (editors.inlineDiffSupported) {
          // أمر Git الافتراضي للمورد يحمل الجهتين واسم التبويب كما يعرضه Git
          const [l, r, title] = st.command?.command === 'vscode.diff' ? (st.command.arguments ?? []) : [];
          const left = l instanceof vscode.Uri ? l : st.leftUri instanceof vscode.Uri ? st.leftUri : await baselines.gitUri(st.resourceUri, 'HEAD');
          const right = r instanceof vscode.Uri ? r : st.rightUri instanceof vscode.Uri ? st.rightUri : st.resourceUri;
          if (left) {
            const name = right.path.split('/').pop() ?? '';
            const label = typeof title === 'string' ? title : `${name} (${vscode.l10n.t('Working Tree')})`;
            await editors.openDiff(left, right, label);
            continue;
          }
        }
        await editors.open(st.resourceUri, { diff: true });
      }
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
    // التغييرات دائماً في نافذة واحدة: في المحرر المنسّق، أو في المعاينة إن كانت نشطة،
    // ومن محرر النص يُعاد فتح الملف في المحرر المنسّق في العمود نفسه بوضع الفروقات
    vscode.commands.registerCommand('markdownRtl.toggleDiff', async () => {
      const session = editors.activeSession;
      if (session) {
        session.setDiff(!session.diffOn);
        return;
      }
      if (previews.isPreviewActive) {
        previews.setDiffEnabled(!previews.isDiffEnabled);
        return;
      }
      const ed = vscode.window.activeTextEditor;
      if (isMarkdownEditor(ed)) {
        await editors.open(ed.document.uri, { column: ed.viewColumn, diff: true });
      }
    }),
    vscode.commands.registerCommand('markdownRtl.setDiffBaseline', async () => {
      const session = editors.activeSession;
      if (session) {
        // نفس خيارات قائمة المحرر: الجهة الأخرى للمقارنة وHEAD والملف المحفوظ وسجلّ commits الملف
        type Item = vscode.QuickPickItem & { value?: BaselineSel };
        const items: Item[] = [];
        let group: string | undefined;
        for (const o of await session.baselineOptions()) {
          if (o.group && o.group !== group) items.push({ label: o.group, kind: vscode.QuickPickItemKind.Separator });
          group = o.group;
          items.push({ label: o.label, detail: o.title?.split('\n').slice(1).join(' · '), value: o.value as BaselineSel, picked: o.value === session.selection });
        }
        const pick = await vscode.window.showQuickPick(items, { placeHolder: vscode.l10n.t('Compare against'), matchOnDetail: true });
        if (pick?.value) session.setBaseline(pick.value);
        return;
      }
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
    vscode.commands.registerCommand('markdownRtl.enableInlineDiffs', () => enableInlineDiffs(context, editors.inlineDiffSupported)),
    vscode.commands.registerCommand('markdownRtl.showSource', async () => {
      const session = editors.activeSession;
      if (session) await session.showSource();
      else await previews.showSource();
    }),
    // المحرر المنسّق: يظهر في «Open With…» و«Reopen Editor With…» لملفات Markdown
    vscode.window.registerCustomEditorProvider(EDITOR_VIEW_TYPE, editors, {
      webviewOptions: { enableFindWidget: true, retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
      async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: { resource?: string } | undefined) {
        previews.restore(panel, state?.resource ? vscode.Uri.parse(state.resource) : undefined);
      },
    }),
  );

  // واجهة صغيرة لاختبارات التكامل فقط
  return {
    _test: {
      activeDiffOn: (): boolean | undefined => editors.activeSession?.diffOn,
      inlineDiffSupported: (): boolean => editors.inlineDiffSupported,
      sessions: () =>
        editors.allSessions.map((s) => ({
          uri: s.uri.toString(),
          role: s.role,
          diffOn: s.diffOn,
          selection: s.selection,
          ref: s.refDocument?.uri.toString(),
          title: s.panel.title,
          active: s.panel.active,
          source: s.lastDiffSource,
        })),
      openTextDiff: () => editors.allSessions.find((s) => s.panel.active || s.role !== 'editor')?.openTextDiff(),
      setBaseline: (sel: BaselineSel) => editors.activeSession?.setBaseline(sel),
      baselineOptions: async () => (await editors.activeSession?.baselineOptions()) ?? [],
    },
  };
}

export function deactivate(): void {
  /* لا شيء */
}
