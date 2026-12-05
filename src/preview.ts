/**
 * نوافذ العرض (Webview) بنوعيها:
 *  - «المعاينة»: نافذة جانبية تتبع محرر Markdown النشط.
 *  - «المحرر المخصص»: يظهر في قائمة «Open With…» ويعرض ملفاً واحداً بعينه.
 * كلاهما يستخدم الصنف MarkdownView نفسه للعرض ودعم الاتجاه والفروقات المنسّقة.
 */
import * as vscode from 'vscode';
import { createRenderer, RenderEnv } from './renderer';
import { Direction, dominantDirection, Resolved, stripFrontMatter } from './rtl';
import { Granularity, renderDiff, DiffStats } from './diff';
import { BaselineKind, BaselineProvider } from './baseline';

export const VIEW_TYPE = 'markdownRtl.preview';
export const EDITOR_VIEW_TYPE = 'markdownRtl.editor';
const DIR_KEY = 'markdownRtl.dir:';

function isMarkdown(doc: vscode.TextDocument | undefined): doc is vscode.TextDocument {
  return !!doc && doc.languageId === 'markdown';
}

function nonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 32; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}

const sameUri = (a: vscode.Uri | undefined, b: vscode.Uri | undefined) => !!a && !!b && a.toString() === b.toString();

export interface PreviewState {
  /** مصدر الاتجاه الفعّال: من ترويسة الملف، أو اختيار يدوي للملف، أو الإعداد العام. */
  directionSource: 'frontmatter' | 'manual' | 'setting';
  direction: Direction;
}

type ViewKind = 'preview' | 'editor';

/** نافذة عرض واحدة مرتبطة بمستند Markdown. */
class MarkdownView implements vscode.Disposable {
  private renderTimer: NodeJS.Timeout | undefined;
  private renderSeq = 0;
  private lastRevealFromPreview = 0;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly mgr: PreviewManager,
    readonly panel: vscode.WebviewPanel,
    public resource: vscode.Uri | undefined,
    readonly kind: ViewKind,
  ) {
    panel.webview.options = { enableScripts: true, localResourceRoots: mgr.resourceRoots(resource) };
    if (kind === 'preview') panel.iconPath = vscode.Uri.joinPath(mgr.extensionUri, 'media', 'icon.svg');
    panel.webview.html = this.shellHtml(panel.webview);
    this.disposables.push(
      panel.webview.onDidReceiveMessage((msg) => this.onMessage(msg)),
      panel.onDidChangeViewState(() => mgr.fireStateChange()),
    );
    panel.onDidDispose(() => {
      this.dispose();
      mgr.removeView(this);
    });
    this.updateTitle();
  }

  setResource(uri: vscode.Uri): void {
    this.resource = uri;
    this.panel.webview.options = { enableScripts: true, localResourceRoots: this.mgr.resourceRoots(uri) };
    this.updateTitle();
    this.scheduleRender(0);
  }

  private updateTitle(): void {
    // عنوان المحرر المخصص يديره VS Code (اسم الملف)
    if (this.kind !== 'preview' || !this.resource) return;
    const name = this.resource.path.split('/').pop() ?? '';
    this.panel.title = vscode.l10n.t('Preview {0}', name);
  }

  private shellHtml(webview: vscode.Webview): string {
    const media = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.mgr.extensionUri, 'media', f));
    const n = nonce();
    const csp = [
      `default-src 'none'`,
      `img-src ${webview.cspSource} https: data:`,
      `media-src ${webview.cspSource} https: data:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource} https: data:`,
      `script-src 'nonce-${n}'`,
    ].join('; ');
    const labels = {
      auto: vscode.l10n.t('Auto'),
      rtl: vscode.l10n.t('RTL'),
      ltr: vscode.l10n.t('LTR'),
      direction: vscode.l10n.t('Text direction'),
      diff: vscode.l10n.t('Changes'),
      diffTitle: vscode.l10n.t('Show inline changes'),
      prev: vscode.l10n.t('Previous change'),
      next: vscode.l10n.t('Next change'),
      git: vscode.l10n.t('vs Git HEAD'),
      saved: vscode.l10n.t('vs saved file'),
      empty: vscode.l10n.t('vs empty'),
      added: vscode.l10n.t('added'),
      removed: vscode.l10n.t('removed'),
      modified: vscode.l10n.t('modified'),
      noChanges: vscode.l10n.t('No changes'),
      fromFile: vscode.l10n.t('set in file front matter'),
    };
    const uiRtl = /^(ar|he|fa|ur)/.test(vscode.env.language);
    return `<!DOCTYPE html>
<html lang="${vscode.env.language}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${media('preview.css')}">
<link rel="stylesheet" href="${media('highlight.css')}">
<style id="user-style"></style>
</head>
<body>
<div id="toolbar" dir="${uiRtl ? 'rtl' : 'ltr'}"></div>
<main id="content" class="markdown-body"></main>
<script nonce="${n}">window.__labels = ${JSON.stringify(labels)};</script>
<script nonce="${n}" src="${media('preview.js')}"></script>
</body>
</html>`;
  }

  // ───────────── العرض ─────────────

  scheduleRender(delay: number): void {
    clearTimeout(this.renderTimer);
    this.renderTimer = setTimeout(() => void this.render(), delay);
  }

  private async findDocument(): Promise<vscode.TextDocument | undefined> {
    const uri = this.resource;
    if (!uri) return undefined;
    const open = vscode.workspace.textDocuments.find((d) => sameUri(d.uri, uri));
    if (open) return open;
    try {
      return await vscode.workspace.openTextDocument(uri);
    } catch {
      return undefined;
    }
  }

  private async render(): Promise<void> {
    const panel = this.panel;
    const seq = ++this.renderSeq;
    const doc = await this.findDocument();
    if (!doc || seq !== this.renderSeq) return;

    const cfg = vscode.workspace.getConfiguration('markdownRtl', doc.uri);
    const docDir = vscode.Uri.joinPath(doc.uri, '..');
    const md = createRenderer({
      allowHtml: cfg.get<boolean>('preview.allowHtml', true),
      resolveResource: (src) => this.resolveResource(panel.webview, doc.uri, docDir, src),
    });

    const state = this.mgr.effectiveDirection(doc);
    const { body } = stripFrontMatter(doc.getText());
    const bodyDir: Resolved = state.direction === 'auto' ? dominantDirection(body) : state.direction;
    const env: RenderEnv = { direction: state.direction };

    let html: string;
    let stats: DiffStats | undefined;
    let baselineSource: string | undefined;
    const diffEnabled = this.mgr.isDiffEnabled;
    if (diffEnabled) {
      const baseline = await this.mgr.baselines.get(doc, this.mgr.baselineKind);
      if (seq !== this.renderSeq) return;
      const oldBody = stripFrontMatter(baseline.text).body;
      const res = renderDiff(md, oldBody, body, env, cfg.get<Granularity>('diff.granularity', 'word'));
      html = res.html;
      stats = res.stats;
      baselineSource = baseline.source;
    } else {
      html = md.render(body, env);
    }

    panel.webview.postMessage({
      type: 'update',
      resource: doc.uri.toString(),
      html,
      dir: bodyDir,
      mode: state.direction,
      directionSource: state.directionSource,
      diff: diffEnabled ? { stats, source: baselineSource } : undefined,
      style: {
        fontFamily: cfg.get<string>('preview.fontFamily', ''),
        fontSize: cfg.get<number>('preview.fontSize', 14),
        lineHeight: cfg.get<number>('preview.lineHeight', 1.6),
      },
      line: this.sourceEditor()?.visibleRanges[0]?.start.line,
    });
  }

  private resolveResource(webview: vscode.Webview, docUri: vscode.Uri, docDir: vscode.Uri, src: string): string | undefined {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src)) return undefined; // عنوان مطلق أو data: أو مرساة
    let path: string;
    try {
      path = decodeURIComponent(src.split(/[?#]/)[0]);
    } catch {
      path = src.split(/[?#]/)[0];
    }
    let target: vscode.Uri;
    if (path.startsWith('/')) {
      const folder = vscode.workspace.getWorkspaceFolder(docUri);
      target = folder ? vscode.Uri.joinPath(folder.uri, path) : docUri.with({ path });
    } else {
      target = vscode.Uri.joinPath(docDir, path);
    }
    return webview.asWebviewUri(target).toString();
  }

  // ───────────── مزامنة التمرير والرسائل ─────────────

  /** محرر النص الظاهر لهذا المستند، إن وُجد. */
  private sourceEditor(): vscode.TextEditor | undefined {
    return vscode.window.visibleTextEditors.find((e) => sameUri(e.document.uri, this.resource));
  }

  onEditorScroll(e: vscode.TextEditorVisibleRangesChangeEvent): void {
    if (!sameUri(e.textEditor.document.uri, this.resource)) return;
    if (!vscode.workspace.getConfiguration('markdownRtl', this.resource).get<boolean>('preview.scrollSync', true)) return;
    if (Date.now() - this.lastRevealFromPreview < 300) return;
    const line = e.visibleRanges[0]?.start.line;
    if (line !== undefined) this.panel.webview.postMessage({ type: 'scrollToLine', line });
  }

  /** يفتح محرر النص لهذا المستند: في عموده الحالي إن كان ظاهراً، وإلا بجانب العرض أو في العمود الأول. */
  async showSource(line?: number): Promise<void> {
    if (!this.resource) return;
    const doc = await vscode.workspace.openTextDocument(this.resource);
    const column =
      this.sourceEditor()?.viewColumn ?? (this.kind === 'editor' ? vscode.ViewColumn.Beside : vscode.ViewColumn.One);
    const ed = await vscode.window.showTextDocument(doc, { viewColumn: column, preview: false });
    if (line !== undefined) {
      const pos = new vscode.Position(Math.max(0, Math.min(line, doc.lineCount - 1)), 0);
      ed.selection = new vscode.Selection(pos, pos);
      ed.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }
  }

  private async onMessage(msg: { type: string; [k: string]: unknown }): Promise<void> {
    const uri = this.resource;
    switch (msg.type) {
      case 'ready':
        this.scheduleRender(0);
        break;
      case 'setDirection':
        if (uri) await this.mgr.setManualDirection(uri, msg.dir as Direction);
        break;
      case 'toggleDiff':
        this.mgr.setDiffEnabled(!this.mgr.isDiffEnabled);
        break;
      case 'setBaseline':
        this.mgr.setBaseline(msg.baseline as BaselineKind);
        break;
      case 'didScroll': {
        if (!uri || !vscode.workspace.getConfiguration('markdownRtl', uri).get<boolean>('preview.scrollSync', true)) break;
        const ed = this.sourceEditor();
        if (!ed) break;
        this.lastRevealFromPreview = Date.now();
        const line = Math.max(0, Math.min(Number(msg.line) || 0, ed.document.lineCount - 1));
        ed.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.AtTop);
        break;
      }
      case 'openLine':
        await this.showSource(Number(msg.line) || 0);
        break;
      case 'openLink':
        await this.openLink(String(msg.href ?? ''));
        break;
    }
  }

  private async openLink(href: string): Promise<void> {
    if (!href || !this.resource) return;
    if (/^(https?|mailto):/i.test(href)) {
      await vscode.env.openExternal(vscode.Uri.parse(href));
      return;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return; // مخططات أخرى لا تُفتح لأسباب أمنية
    const [pathPart, fragment] = href.split('#');
    let path = pathPart;
    try {
      path = decodeURIComponent(pathPart);
    } catch {
      /* تجاهل */
    }
    let target: vscode.Uri;
    if (path.startsWith('/')) {
      const folder = vscode.workspace.getWorkspaceFolder(this.resource);
      target = folder ? vscode.Uri.joinPath(folder.uri, path) : this.resource.with({ path });
    } else {
      target = vscode.Uri.joinPath(this.resource, '..', path);
    }
    const lineMatch = /^L?(\d+)$/.exec(fragment ?? '');
    const options: vscode.TextDocumentShowOptions = {};
    if (lineMatch) {
      const l = Math.max(0, Number(lineMatch[1]) - 1);
      options.selection = new vscode.Range(l, 0, l, 0);
    }
    await vscode.commands.executeCommand('vscode.open', target, options);
  }

  dispose(): void {
    clearTimeout(this.renderTimer);
    this.disposables.forEach((d) => d.dispose());
  }
}

export class PreviewManager implements vscode.Disposable, vscode.CustomTextEditorProvider {
  /** نافذة المعاينة الجانبية التي تتبع المحرر النشط (واحدة فقط). */
  private dynamic: MarkdownView | undefined;
  private readonly views = new Set<MarkdownView>();
  private diffEnabled: boolean;
  private baselineOverride: BaselineKind | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly _onDidChangeState = new vscode.EventEmitter<void>();
  readonly onDidChangeState = this._onDidChangeState.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    readonly baselines: BaselineProvider,
  ) {
    this.diffEnabled = vscode.workspace.getConfiguration('markdownRtl').get<boolean>('diff.enabled', false);
    this.disposables.push(
      this._onDidChangeState,
      vscode.workspace.onDidChangeTextDocument((e) => {
        for (const v of this.views) if (sameUri(v.resource, e.document.uri)) v.scheduleRender(120);
      }),
      vscode.window.onDidChangeActiveTextEditor((ed) => {
        const d = this.dynamic;
        if (d && ed && isMarkdown(ed.document) && !sameUri(ed.document.uri, d.resource)) {
          d.setResource(ed.document.uri);
          this.fireStateChange();
        }
      }),
      vscode.window.onDidChangeTextEditorVisibleRanges((e) => {
        for (const v of this.views) v.onEditorScroll(e);
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('markdownRtl')) this.renderAll();
      }),
      baselines.onDidChange(() => this.diffEnabled && this.renderAll(50)),
    );
  }

  get extensionUri(): vscode.Uri {
    return this.context.extensionUri;
  }

  resourceRoots(uri: vscode.Uri | undefined): vscode.Uri[] {
    const roots = [vscode.Uri.joinPath(this.context.extensionUri, 'media')];
    for (const f of vscode.workspace.workspaceFolders ?? []) roots.push(f.uri);
    if (uri && uri.scheme === 'file') roots.push(vscode.Uri.joinPath(uri, '..'));
    return roots;
  }

  fireStateChange(): void {
    this._onDidChangeState.fire();
  }

  removeView(view: MarkdownView): void {
    this.views.delete(view);
    if (this.dynamic === view) this.dynamic = undefined;
    this.fireStateChange();
  }

  private renderAll(delay = 0): void {
    for (const v of this.views) v.scheduleRender(delay);
  }

  /** نافذة العرض النشطة (المحرر المخصص أو المعاينة)، أو المعاينة الجانبية إن لم تكن أي منها نشطة. */
  private get activeView(): MarkdownView | undefined {
    for (const v of this.views) if (v.panel.active) return v;
    return this.dynamic;
  }

  get activeResource(): vscode.Uri | undefined {
    return this.activeView?.resource;
  }

  get isPreviewActive(): boolean {
    for (const v of this.views) if (v.panel.active) return true;
    return false;
  }

  get isDiffEnabled(): boolean {
    return this.diffEnabled;
  }

  // ───────────── الاتجاه ─────────────

  getManualDirection(uri: vscode.Uri): Direction | undefined {
    return this.context.workspaceState.get<Direction>(DIR_KEY + uri.toString());
  }

  async setManualDirection(uri: vscode.Uri, dir: Direction | undefined): Promise<void> {
    await this.context.workspaceState.update(DIR_KEY + uri.toString(), dir);
    for (const v of this.views) if (sameUri(v.resource, uri)) v.scheduleRender(0);
    this.fireStateChange();
  }

  effectiveDirection(doc: vscode.TextDocument): PreviewState {
    const fm = stripFrontMatter(doc.getText()).frontMatter;
    if (fm.dir) return { direction: fm.dir, directionSource: 'frontmatter' };
    const manual = this.getManualDirection(doc.uri);
    if (manual) return { direction: manual, directionSource: 'manual' };
    return {
      direction: vscode.workspace.getConfiguration('markdownRtl', doc.uri).get<Direction>('direction', 'auto'),
      directionSource: 'setting',
    };
  }

  // ───────────── الفروقات ─────────────

  setDiffEnabled(on: boolean): void {
    this.diffEnabled = on;
    this.renderAll();
    this.fireStateChange();
  }

  get baselineKind(): BaselineKind {
    return this.baselineOverride ?? vscode.workspace.getConfiguration('markdownRtl').get<BaselineKind>('diff.baseline', 'git');
  }

  setBaseline(kind: BaselineKind): void {
    this.baselineOverride = kind;
    this.renderAll();
  }

  // ───────────── المعاينة الجانبية ─────────────

  show(uri: vscode.Uri, column: vscode.ViewColumn): void {
    if (this.dynamic) {
      this.dynamic.panel.reveal(column, true);
      if (!sameUri(this.dynamic.resource, uri)) this.dynamic.setResource(uri);
    } else {
      const panel = vscode.window.createWebviewPanel(VIEW_TYPE, '', { viewColumn: column, preserveFocus: true }, {
        enableScripts: true,
        enableFindWidget: true,
        localResourceRoots: this.resourceRoots(uri),
      });
      this.dynamic = this.addView(panel, uri, 'preview');
    }
    this.fireStateChange();
  }

  /** استعادة نافذة المعاينة بعد إعادة تشغيل VS Code. */
  restore(panel: vscode.WebviewPanel, resource: vscode.Uri | undefined): void {
    const uri = resource ?? vscode.window.activeTextEditor?.document.uri;
    this.dynamic?.panel.dispose();
    this.dynamic = this.addView(panel, uri, 'preview');
  }

  // ───────────── المحرر المخصص (قائمة Open With…) ─────────────

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    this.addView(panel, document.uri, 'editor');
    this.fireStateChange();
  }

  private addView(panel: vscode.WebviewPanel, uri: vscode.Uri | undefined, kind: ViewKind): MarkdownView {
    const view = new MarkdownView(this, panel, uri, kind);
    this.views.add(view);
    view.scheduleRender(0);
    return view;
  }

  /** فتح محرر النص للمستند المعروض في نافذة العرض النشطة. */
  async showSource(): Promise<void> {
    await this.activeView?.showSource();
  }

  dispose(): void {
    for (const v of [...this.views]) v.panel.dispose();
    this.disposables.forEach((d) => d.dispose());
  }
}
