/**
 * نافذة المعاينة (Webview): تتبع محرر Markdown النشط، وتعرض المستند مع دعم الاتجاه والفروقات المنسّقة.
 */
import * as vscode from 'vscode';
import { createRenderer, RenderEnv } from './renderer';
import { Direction, dominantDirection, Resolved, stripFrontMatter } from './rtl';
import { Granularity, renderDiff, DiffStats } from './diff';
import { BaselineKind, BaselineProvider } from './baseline';

export const VIEW_TYPE = 'markdownRtl.preview';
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

export interface PreviewState {
  /** مصدر الاتجاه الفعّال: من ترويسة الملف، أو اختيار يدوي للملف، أو الإعداد العام. */
  directionSource: 'frontmatter' | 'manual' | 'setting';
  direction: Direction;
}

export class PreviewManager implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private resource: vscode.Uri | undefined;
  private diffEnabled: boolean;
  private baselineOverride: BaselineKind | undefined;
  private renderTimer: NodeJS.Timeout | undefined;
  private renderSeq = 0;
  private lastRevealFromPreview = 0;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly _onDidChangeState = new vscode.EventEmitter<void>();
  readonly onDidChangeState = this._onDidChangeState.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly baselines: BaselineProvider,
  ) {
    this.diffEnabled = this.config().get<boolean>('diff.enabled', false);
    this.disposables.push(
      this._onDidChangeState,
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (this.resource && e.document.uri.toString() === this.resource.toString()) this.scheduleRender(120);
      }),
      vscode.window.onDidChangeActiveTextEditor((ed) => {
        if (this.panel && ed && isMarkdown(ed.document) && ed.document.uri.toString() !== this.resource?.toString()) {
          this.resource = ed.document.uri;
          this.updateTitle();
          this.scheduleRender(0);
          this._onDidChangeState.fire();
        }
      }),
      vscode.window.onDidChangeTextEditorVisibleRanges((e) => this.onEditorScroll(e)),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('markdownRtl')) this.scheduleRender(0);
      }),
      baselines.onDidChange(() => this.diffEnabled && this.scheduleRender(50)),
    );
  }

  private config() {
    return vscode.workspace.getConfiguration('markdownRtl', this.resource);
  }

  get activeResource(): vscode.Uri | undefined {
    return this.resource;
  }

  get isPreviewActive(): boolean {
    return !!this.panel?.active;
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
    this.scheduleRender(0);
    this._onDidChangeState.fire();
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
    this.scheduleRender(0);
    this._onDidChangeState.fire();
  }

  get baselineKind(): BaselineKind {
    return this.baselineOverride ?? this.config().get<BaselineKind>('diff.baseline', 'git');
  }

  setBaseline(kind: BaselineKind): void {
    this.baselineOverride = kind;
    this.scheduleRender(0);
  }

  // ───────────── النافذة ─────────────

  show(uri: vscode.Uri, column: vscode.ViewColumn): void {
    this.resource = uri;
    if (this.panel) {
      this.panel.reveal(column, true);
    } else {
      const panel = vscode.window.createWebviewPanel(VIEW_TYPE, '', { viewColumn: column, preserveFocus: true }, {
        enableScripts: true,
        enableFindWidget: true,
        retainContextWhenHidden: false,
        localResourceRoots: this.resourceRoots(uri),
      });
      this.attach(panel);
    }
    this.updateTitle();
    this.scheduleRender(0);
    this._onDidChangeState.fire();
  }

  /** استعادة النافذة بعد إعادة تشغيل VS Code. */
  restore(panel: vscode.WebviewPanel, resource: vscode.Uri | undefined): void {
    this.resource = resource ?? vscode.window.activeTextEditor?.document.uri;
    panel.webview.options = { enableScripts: true, localResourceRoots: this.resourceRoots(this.resource) };
    this.attach(panel);
    this.updateTitle();
    this.scheduleRender(0);
  }

  private resourceRoots(uri: vscode.Uri | undefined): vscode.Uri[] {
    const roots = [vscode.Uri.joinPath(this.context.extensionUri, 'media')];
    for (const f of vscode.workspace.workspaceFolders ?? []) roots.push(f.uri);
    if (uri && uri.scheme === 'file') roots.push(vscode.Uri.joinPath(uri, '..'));
    return roots;
  }

  private attach(panel: vscode.WebviewPanel): void {
    this.panel = panel;
    panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, 'media', 'icon.svg');
    panel.webview.html = this.shellHtml(panel.webview);
    panel.onDidDispose(() => {
      this.panel = undefined;
      vscode.commands.executeCommand('setContext', 'markdownRtl.previewFocus', false);
      this._onDidChangeState.fire();
    });
    panel.onDidChangeViewState(() => {
      vscode.commands.executeCommand('setContext', 'markdownRtl.previewFocus', panel.active);
      this._onDidChangeState.fire();
    });
    panel.webview.onDidReceiveMessage((msg) => this.onMessage(msg));
  }

  private updateTitle(): void {
    if (!this.panel || !this.resource) return;
    const name = this.resource.path.split('/').pop() ?? '';
    this.panel.title = vscode.l10n.t('Preview {0}', name);
  }

  private shellHtml(webview: vscode.Webview): string {
    const media = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', f));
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
<div id="toolbar" dir="${vscode.env.language.startsWith('ar') || vscode.env.language.startsWith('he') ? 'rtl' : 'ltr'}"></div>
<main id="content" class="markdown-body"></main>
<script nonce="${n}">window.__labels = ${JSON.stringify(labels)};</script>
<script nonce="${n}" src="${media('preview.js')}"></script>
</body>
</html>`;
  }

  // ───────────── العرض ─────────────

  scheduleRender(delay: number): void {
    if (!this.panel) return;
    clearTimeout(this.renderTimer);
    this.renderTimer = setTimeout(() => void this.render(), delay);
  }

  private async findDocument(): Promise<vscode.TextDocument | undefined> {
    if (!this.resource) return undefined;
    const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === this.resource!.toString());
    if (open) return open;
    try {
      return await vscode.workspace.openTextDocument(this.resource);
    } catch {
      return undefined;
    }
  }

  private async render(): Promise<void> {
    const panel = this.panel;
    if (!panel) return;
    const seq = ++this.renderSeq;
    const doc = await this.findDocument();
    if (!doc || seq !== this.renderSeq) return;

    const cfg = vscode.workspace.getConfiguration('markdownRtl', doc.uri);
    const docDir = vscode.Uri.joinPath(doc.uri, '..');
    const md = createRenderer({
      allowHtml: cfg.get<boolean>('preview.allowHtml', true),
      resolveResource: (src) => this.resolveResource(panel.webview, doc.uri, docDir, src),
    });

    const state = this.effectiveDirection(doc);
    const { body } = stripFrontMatter(doc.getText());
    const bodyDir: Resolved = state.direction === 'auto' ? dominantDirection(body) : state.direction;
    const env: RenderEnv = { direction: state.direction };

    let html: string;
    let stats: DiffStats | undefined;
    let baselineSource: string | undefined;
    if (this.diffEnabled) {
      const baseline = await this.baselines.get(doc, this.baselineKind);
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
      diff: this.diffEnabled ? { stats, source: baselineSource } : undefined,
      style: {
        fontFamily: cfg.get<string>('preview.fontFamily', ''),
        fontSize: cfg.get<number>('preview.fontSize', 14),
        lineHeight: cfg.get<number>('preview.lineHeight', 1.6),
      },
      line: this.currentEditorLine(doc.uri),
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

  private currentEditorLine(uri: vscode.Uri): number | undefined {
    const ed = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
    return ed?.visibleRanges[0]?.start.line;
  }

  private onEditorScroll(e: vscode.TextEditorVisibleRangesChangeEvent): void {
    if (!this.panel || !this.resource || e.textEditor.document.uri.toString() !== this.resource.toString()) return;
    if (!this.config().get<boolean>('preview.scrollSync', true)) return;
    if (Date.now() - this.lastRevealFromPreview < 300) return;
    const line = e.visibleRanges[0]?.start.line;
    if (line !== undefined) this.panel.webview.postMessage({ type: 'scrollToLine', line });
  }

  private async onMessage(msg: { type: string; [k: string]: unknown }): Promise<void> {
    const uri = this.resource;
    switch (msg.type) {
      case 'ready':
        this.scheduleRender(0);
        break;
      case 'setDirection':
        if (uri) await this.setManualDirection(uri, msg.dir as Direction);
        break;
      case 'toggleDiff':
        this.setDiffEnabled(!this.diffEnabled);
        break;
      case 'setBaseline':
        this.setBaseline(msg.baseline as BaselineKind);
        break;
      case 'didScroll': {
        if (!uri || !this.config().get<boolean>('preview.scrollSync', true)) break;
        const ed = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
        if (!ed) break;
        this.lastRevealFromPreview = Date.now();
        const line = Math.max(0, Math.min(Number(msg.line) || 0, ed.document.lineCount - 1));
        ed.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.AtTop);
        break;
      }
      case 'openLine': {
        if (!uri) break;
        const line = Number(msg.line) || 0;
        const doc = await vscode.workspace.openTextDocument(uri);
        const ed = await vscode.window.showTextDocument(doc, {
          viewColumn: vscode.window.visibleTextEditors.find((e) => e.document === doc)?.viewColumn ?? vscode.ViewColumn.One,
        });
        const pos = new vscode.Position(Math.min(line, doc.lineCount - 1), 0);
        ed.selection = new vscode.Selection(pos, pos);
        ed.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
        break;
      }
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
    this.panel?.dispose();
    this.disposables.forEach((d) => d.dispose());
  }
}
