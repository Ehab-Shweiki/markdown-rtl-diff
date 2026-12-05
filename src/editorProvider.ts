/**
 * المحرر المنسّق (WYSIWYG) لملفات Markdown: يظهر في «Open With…» ويُحرَّر فيه المستند مباشرة.
 * - يزامن النص في الاتجاهين مع TextDocument (فيعمل الحفظ والتراجع والمحررات الأخرى كالمعتاد).
 * - يعرض الفروقات مضمّنة في النافذة نفسها مقارنةً بـ Git HEAD أو الملف المحفوظ أو الجهة الأصلية لنافذة مقارنة.
 * - يستبدل نوافذ المقارنة النصية لملفات Markdown (من Source Control والخط الزمني) بنافذة واحدة منسّقة.
 */
import * as vscode from 'vscode';
import { BaselineKind, BaselineProvider } from './baseline';
import { openMarkdownLink } from './links';
import { PreviewManager } from './preview';
import { dominantDirection, stripFrontMatter } from './rtl';

export const EDITOR_VIEW_TYPE = 'markdownRtl.editor';

const MARKDOWN_EXT = /\.(md|markdown|mdown|mkd|mkdn|mdwn|mdtxt|mdtext)$/i;

function nonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 32; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}

function diffKey(input: vscode.TabInputTextDiff): string {
  return `${input.original.toString()}|${input.modified.toString()}`;
}

interface DiffRequest {
  /** الجهة الأصلية لنافذة مقارنة (مثل git:/…?ref=HEAD) — تتقدّم على نوع الأساس العام. */
  baselineUri?: vscode.Uri;
}

/** جلسة تحرير واحدة: مستند + نافذة webview. */
class EditorSession implements vscode.Disposable {
  diffOn: boolean;
  baselineUri: vscode.Uri | undefined;
  baselineKind: BaselineKind | undefined;
  /** آخر نص أرسله المحرر وطبّقناه، لتجاهل صدى تعديلاتنا. */
  private webviewText: string;
  private queue: Promise<void> = Promise.resolve();
  private ready = false;
  private flushWaiters = new Map<number, () => void>();
  private flushSeq = 0;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly provider: MarkdownEditorProvider,
    readonly document: vscode.TextDocument,
    readonly panel: vscode.WebviewPanel,
    diff: DiffRequest | undefined,
  ) {
    this.webviewText = document.getText();
    this.diffOn = !!diff || vscode.workspace.getConfiguration('markdownRtl', document.uri).get<boolean>('diff.enabled', false);
    this.baselineUri = diff?.baselineUri;

    const docDir = vscode.Uri.joinPath(document.uri, '..');
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(provider.extensionUri, 'dist', 'webview'),
        ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri),
        ...(document.uri.scheme === 'file' ? [docDir] : []),
      ],
    };
    panel.webview.html = this.html(docDir);
    this.disposables.push(
      panel.webview.onDidReceiveMessage((m) => this.onMessage(m)),
      panel.onDidChangeViewState(() => provider.fireActiveChange()),
    );
  }

  get uri(): vscode.Uri {
    return this.document.uri;
  }

  get readonly(): boolean {
    return this.document.uri.scheme !== 'file' && this.document.uri.scheme !== 'untitled' && this.document.uri.scheme !== 'vscode-userdata';
  }

  private html(docDir: vscode.Uri): string {
    const webview = this.panel.webview;
    const asset = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.provider.extensionUri, 'dist', 'webview', f));
    const n = nonce();
    const csp = [
      `default-src 'none'`,
      `img-src ${webview.cspSource} https: data: blob:`,
      `media-src ${webview.cspSource} https: data: blob:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource} data:`,
      `script-src 'nonce-${n}' ${webview.cspSource}`,
    ].join('; ');
    // <base> يجعل مسارات الصور النسبية تُحمَّل من مجلد المستند
    const base = this.document.uri.scheme === 'file' ? `<base href="${webview.asWebviewUri(docDir)}/">` : '';
    return `<!DOCTYPE html>
<html lang="${vscode.env.language}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${base}
<link rel="stylesheet" href="${asset('editor.css')}">
</head>
<body>
<div id="toolbar"></div>
<div id="host"></div>
<script type="module" nonce="${n}" src="${asset('editor.js')}"></script>
</body>
</html>`;
  }

  // ───────────── الحالة ─────────────

  private get effectiveBaselineKind(): BaselineKind {
    return this.baselineKind ?? this.provider.previews.baselineKind;
  }

  private async viewState() {
    const dirState = this.provider.previews.effectiveDirection(this.document);
    const body = stripFrontMatter(this.document.getText()).body;
    let diff: { baseline: string; source: string } | null = null;
    if (this.diffOn) {
      if (this.baselineUri) {
        try {
          const base = await vscode.workspace.openTextDocument(this.baselineUri);
          diff = { baseline: base.getText(), source: 'ref' };
        } catch {
          diff = { baseline: '', source: 'empty' };
        }
      } else {
        const b = await this.provider.baselines.get(this.document, this.effectiveBaselineKind);
        diff = { baseline: b.text, source: b.source };
      }
    }
    return {
      mode: dirState.direction,
      directionSource: dirState.directionSource,
      dominant: dominantDirection(body),
      diff,
      baselineKind: this.baselineUri ? 'ref' : this.effectiveBaselineKind,
      readonly: this.readonly,
      textDiffAvailable: !!this.baselineUri,
    };
  }

  async pushState(): Promise<void> {
    if (!this.ready) return;
    this.panel.webview.postMessage({ type: 'state', state: await this.viewState() });
  }

  setDiff(on: boolean): void {
    this.diffOn = on;
    void this.pushState();
    this.provider.fireActiveChange();
  }

  setBaselineKind(kind: BaselineKind): void {
    this.baselineUri = undefined;
    this.baselineKind = kind;
    this.diffOn = true;
    void this.pushState();
  }

  // ───────────── المزامنة ─────────────

  /** يطبّق نص المحرر على المستند بأصغر تعديل ممكن (بالتسلسل). */
  private applyText(text: string): Promise<void> {
    this.queue = this.queue.then(async () => {
      const doc = this.document;
      const old = doc.getText();
      this.webviewText = text;
      if (old === text || this.readonly) return;
      let start = 0;
      const max = Math.min(old.length, text.length);
      while (start < max && old.charCodeAt(start) === text.charCodeAt(start)) start++;
      let endOld = old.length;
      let endNew = text.length;
      while (endOld > start && endNew > start && old.charCodeAt(endOld - 1) === text.charCodeAt(endNew - 1)) {
        endOld--;
        endNew--;
      }
      const edit = new vscode.WorkspaceEdit();
      edit.replace(doc.uri, new vscode.Range(doc.positionAt(start), doc.positionAt(endOld)), text.slice(start, endNew));
      await vscode.workspace.applyEdit(edit);
    });
    return this.queue;
  }

  /** ينتظر تطبيق كل ما في الطابور. */
  drain(): Promise<void> {
    return this.queue;
  }

  /** يطلب من المحرر إرسال أي تعديل معلّق ثم ينتظر تطبيقه (قبل الحفظ). */
  async flushFromWebview(timeoutMs = 600): Promise<void> {
    if (!this.ready) return;
    const id = ++this.flushSeq;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.flushWaiters.delete(id);
        resolve();
      }, timeoutMs);
      this.flushWaiters.set(id, () => {
        clearTimeout(timer);
        resolve();
      });
      this.panel.webview.postMessage({ type: 'flush', id });
    });
    await this.drain();
  }

  /** تغيّر المستند من خارج هذا المحرر (محرر نصي، تراجع، Git...). */
  onDocumentChanged(): void {
    if (!this.ready) return;
    const text = this.document.getText();
    if (text === this.webviewText) return;
    this.webviewText = text;
    this.panel.webview.postMessage({ type: 'update', text });
  }

  private async onMessage(msg: { type: string; [k: string]: unknown }): Promise<void> {
    switch (msg.type) {
      case 'ready': {
        this.ready = true;
        this.webviewText = this.document.getText();
        this.panel.webview.postMessage({
          type: 'init',
          text: this.webviewText,
          labels: this.provider.labels(),
          ...(await this.viewState()),
        });
        break;
      }
      case 'edit':
        await this.applyText(String(msg.text ?? ''));
        break;
      case 'flushed':
        this.flushWaiters.get(Number(msg.id))?.();
        this.flushWaiters.delete(Number(msg.id));
        break;
      case 'history':
        await this.drain();
        if (this.panel.active && (msg.command === 'undo' || msg.command === 'redo')) {
          await vscode.commands.executeCommand(msg.command);
        }
        break;
      case 'openLink':
        await this.drain();
        await openMarkdownLink(String(msg.href ?? ''), this.document.uri);
        break;
      case 'setDirection':
        await this.provider.previews.setManualDirection(this.document.uri, msg.dir as 'auto' | 'rtl' | 'ltr');
        break;
      case 'toggleDiff':
        this.setDiff(!this.diffOn);
        break;
      case 'setBaseline':
        this.setBaselineKind(msg.baseline as BaselineKind);
        break;
      case 'showSource':
        await this.showSource();
        break;
      case 'openTextDiff':
        await this.provider.openTextDiff(this);
        break;
    }
  }

  async showSource(): Promise<void> {
    await this.drain();
    await vscode.window.showTextDocument(this.document, { viewColumn: vscode.ViewColumn.Beside, preview: false });
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
    for (const w of this.flushWaiters.values()) w();
  }
}

export class MarkdownEditorProvider implements vscode.CustomTextEditorProvider, vscode.Disposable {
  private readonly sessions = new Set<EditorSession>();
  /** طلبات فتح بوضع الفروقات تنتظر إنشاء المحرر. */
  private readonly pendingDiff = new Map<string, DiffRequest>();
  /** مستندات طُلب لها عرض المقارنة النصية صراحةً، فلا نستبدلها. */
  private readonly allowTextDiff = new Set<string>();
  /** نوافذ مقارنة نصية تُركت عمداً مفتوحة (فلا نستبدلها عند تفعيلها لاحقاً). */
  private readonly keptTextDiffs = new Set<string>();
  /** نوافذ مقارنة يجري استبدالها الآن (لتجنّب المعالجة المزدوجة). */
  private readonly replacing = new Set<string>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly _onDidChangeActive = new vscode.EventEmitter<void>();
  readonly onDidChangeActive = this._onDidChangeActive.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    readonly previews: PreviewManager,
    readonly baselines: BaselineProvider,
  ) {
    this.disposables.push(
      this._onDidChangeActive,
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (!e.contentChanges.length) return;
        for (const s of this.sessions) if (s.document === e.document) s.onDocumentChanged();
      }),
      vscode.workspace.onWillSaveTextDocument((e) => {
        const pending = [...this.sessions].filter((s) => s.document === e.document);
        if (pending.length) e.waitUntil(Promise.all(pending.map((s) => s.flushFromWebview())).then(() => []));
      }),
      // تغيّر الاتجاه (يدوياً أو من الإعدادات) أو نسخة الأساس
      previews.onDidChangeState(() => this.pushAll()),
      baselines.onDidChange(() => this.pushAll(true)),
      vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('markdownRtl') && this.pushAll()),
      vscode.window.tabGroups.onDidChangeTabs((e) => {
        for (const tab of e.closed) if (tab.input instanceof vscode.TabInputTextDiff) this.keptTextDiffs.delete(diffKey(tab.input));
        for (const tab of [...e.opened, ...e.changed]) void this.maybeReplaceDiffTab(tab);
      }),
    );
  }

  get extensionUri(): vscode.Uri {
    return this.context.extensionUri;
  }

  fireActiveChange(): void {
    this._onDidChangeActive.fire();
  }

  private pushAll(onlyDiff = false): void {
    for (const s of this.sessions) if (!onlyDiff || s.diffOn) void s.pushState();
  }

  /** جلسة المحرر النشطة (إن كان المحرر المنسّق هو التبويب النشط). */
  get activeSession(): EditorSession | undefined {
    for (const s of this.sessions) if (s.panel.active) return s;
    return undefined;
  }

  labels(): Record<string, string> {
    const t = vscode.l10n.t;
    return {
      auto: t('Auto'),
      rtl: t('RTL'),
      ltr: t('LTR'),
      direction: t('Text direction'),
      diff: t('Changes'),
      diffTitle: t('Show inline changes'),
      prev: t('Previous change'),
      next: t('Next change'),
      git: t('vs Git HEAD'),
      saved: t('vs saved file'),
      empty: t('vs empty'),
      ref: t('vs the compared version'),
      added: t('added'),
      removed: t('removed'),
      modified: t('modified'),
      noChanges: t('No changes'),
      fromFile: t('set in file front matter'),
      compareWith: t('Compare against'),
      fallbackNote: t('Git is not available for this file'),
      showSource: t('Show Source'),
      textDiff: t('Text diff'),
      textDiffTitle: t('Open the side-by-side text diff'),
      readonly: t('Read-only'),
      uiDir: /^(ar|he|fa|ur)/.test(vscode.env.language) ? 'rtl' : 'ltr',
    };
  }

  // ───────────── CustomTextEditorProvider ─────────────

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const key = document.uri.toString();
    const diff = this.pendingDiff.get(key);
    this.pendingDiff.delete(key);
    const session = new EditorSession(this, document, panel, diff);
    this.sessions.add(session);
    panel.onDidDispose(() => {
      session.dispose();
      this.sessions.delete(session);
      this.fireActiveChange();
    });
    this.fireActiveChange();
  }

  // ───────────── فتح المحرر ─────────────

  /** يفتح الملف في المحرر المنسّق في العمود نفسه، اختيارياً بوضع الفروقات. */
  async open(uri: vscode.Uri, options: { column?: vscode.ViewColumn; preview?: boolean; diff?: DiffRequest } = {}): Promise<void> {
    const key = uri.toString();
    if (options.diff) this.pendingDiff.set(key, options.diff);
    await vscode.commands.executeCommand('vscode.openWith', uri, EDITOR_VIEW_TYPE, {
      viewColumn: options.column ?? vscode.ViewColumn.Active,
      preview: options.preview ?? false,
    });
    // إن كان المحرر مفتوحاً مسبقاً فلن يُنشأ من جديد: طبّق طلب الفروقات على الجلسة الموجودة
    const pending = this.pendingDiff.get(key);
    if (pending) {
      this.pendingDiff.delete(key);
      for (const s of this.sessions) {
        if (s.uri.toString() === key) {
          s.baselineUri = pending.baselineUri;
          s.setDiff(true);
        }
      }
    }
  }

  /**
   * عند فتح نافذة مقارنة نصية لملف Markdown (من Source Control أو الخط الزمني أو «Open Changes»)
   * نغلقها ونفتح المحرر المنسّق في العمود نفسه بوضع الفروقات، مقارنةً بالجهة الأصلية للمقارنة.
   */
  private async maybeReplaceDiffTab(tab: vscode.Tab): Promise<void> {
    if (!(tab.input instanceof vscode.TabInputTextDiff)) return;
    const { original, modified } = tab.input;
    if (!MARKDOWN_EXT.test(modified.path)) return;
    const key = diffKey(tab.input);
    if (this.keptTextDiffs.has(key) || this.replacing.has(key)) return;
    if (
      this.allowTextDiff.has(modified.toString()) ||
      !vscode.workspace.getConfiguration('markdownRtl', modified).get<boolean>('diff.openDiffsInline', true)
    ) {
      this.keptTextDiffs.add(key);
      return;
    }
    this.replacing.add(key);
    try {
      const column = tab.group.viewColumn;
      const preview = tab.isPreview;
      await vscode.window.tabGroups.close(tab, true);
      await this.open(modified, { column, preview, diff: { baselineUri: original } });
    } finally {
      this.replacing.delete(key);
    }
  }

  /** يفتح مقارنة VS Code النصية المعتادة (جنباً إلى جنب) دون أن نستبدلها. */
  async openTextDiff(session: EditorSession): Promise<void> {
    if (!session.baselineUri) return;
    const key = session.uri.toString();
    this.allowTextDiff.add(key);
    try {
      const name = session.uri.path.split('/').pop() ?? '';
      await vscode.commands.executeCommand('vscode.diff', session.baselineUri, session.uri, `${name} ↔`, {
        viewColumn: session.panel.viewColumn,
      });
    } finally {
      setTimeout(() => this.allowTextDiff.delete(key), 1500);
    }
  }

  dispose(): void {
    for (const s of this.sessions) s.dispose();
    this.disposables.forEach((d) => d.dispose());
  }
}
