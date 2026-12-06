/**
 * المحرر المنسّق (WYSIWYG) لملفات Markdown: يظهر في «Open With…» ويُحرَّر فيه المستند مباشرة.
 * - يزامن النص في الاتجاهين مع TextDocument (فيعمل الحفظ والتراجع والمحررات الأخرى كالمعتاد).
 * - يعرض الفروقات مضمّنة مقارنةً بـ Git HEAD أو الملف المحفوظ أو أي commit من سجلّ الملف.
 * - عارض مقارنة: عند اختياره لنافذة مقارنة («Reopen Editor With…») يعرض المقارنة في نافذة واحدة
 *   مع الإبقاء على اسم التبويب (عبر واجهة VS Code المقترحة customEditorDiffs إن كانت مفعّلة)،
 *   وإلا يربط الجانبين اللذين يُنشئهما VS Code: المعدّل بفروقه المضمّنة، والأصلي بما حُذف منه.
 * لا يستولي على نوافذ المقارنة النصية إلا إن فعّل المستخدم الإعداد markdownRtl.diff.openDiffsInline.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import { BaselineProvider, BaselineRef, resolveResource } from './baseline';
import { openMarkdownLink } from './links';
import { PreviewManager } from './preview';
import { dominantDirection, stripFrontMatter } from './rtl';

export const EDITOR_VIEW_TYPE = 'markdownRtl.editor';

const MARKDOWN_EXT = /\.(md|markdown|mdown|mkd|mkdn|mdwn|mdtxt|mdtext)$/i;
const HIDE_TIP_KEY = 'markdownRtl.hideInlineDiffTip';

/** اختيار نسخة الأساس: الجهة الأخرى للمقارنة ('ref') أو HEAD أو الملف المحفوظ أو commit محدد. */
export type BaselineSel = 'ref' | BaselineRef;

/**
 * editor: ملف مفتوح في المحرر؛ inlineDiff: نافذة مقارنة واحدة (الواجهة المقترحة)؛
 * diffModified / diffOriginal: جانبا مقارنة جنباً إلى جنب حين لا تتوفر الواجهة المقترحة.
 */
type Role = 'editor' | 'inlineDiff' | 'diffModified' | 'diffOriginal';

interface BaselineOption {
  value: string;
  label: string;
  title?: string;
  group?: string;
}

function nonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 32; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}

function diffKey(input: vscode.TabInputTextDiff): string {
  return `${input.original.toString()}|${input.modified.toString()}`;
}

function basename(uri: vscode.Uri): string {
  return path.posix.basename(uri.path);
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function isBaselineSel(v: unknown): v is BaselineSel {
  return typeof v === 'string' && (v === 'ref' || v === 'git' || v === 'saved' || /^commit:[0-9a-f]{7,64}$/i.test(v));
}

/** اسم مختصر لنسخة git: (HEAD، Index، أول 7 أحرف من الـ hash...). */
function refName(uri: vscode.Uri): string | undefined {
  if (uri.scheme !== 'git') return undefined;
  const ref = resolveResource(uri)?.ref ?? '';
  if (ref === '' || ref === '~') return vscode.l10n.t('Index');
  return /^[0-9a-f]{40,64}$/i.test(ref) ? ref.slice(0, 7) : ref;
}

/** جلسة تحرير واحدة: مستند + نافذة webview. */
class EditorSession implements vscode.Disposable {
  diffOn: boolean;
  role: Role;
  /** الجهة الأخرى للمقارنة (الأصلية، أو المعدّلة لجانب الأصل). */
  refDocument: vscode.TextDocument | undefined;
  /** الجانب الآخر في المقارنة جنباً إلى جنب. */
  partner: EditorSession | undefined;
  /** الأساس الذي اختاره المستخدم؛ undefined = الافتراضي. */
  baselineSel: BaselineSel | undefined;
  readonly created = Date.now();
  disposed = false;
  /** مصدر آخر أساس أُرسل للعرض (للاختبارات والتشخيص). */
  lastDiffSource: string | undefined;
  /** آخر نص أرسله المحرر وطبّقناه، لتجاهل صدى تعديلاتنا. */
  private webviewText: string;
  private queue: Promise<void> = Promise.resolve();
  private ready = false;
  private flushWaiters = new Map<number, () => void>();
  private flushSeq = 0;
  private refTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly provider: MarkdownEditorProvider,
    readonly document: vscode.TextDocument,
    readonly panel: vscode.WebviewPanel,
    init: { role: Role; refDocument?: vscode.TextDocument; diff?: boolean },
  ) {
    this.webviewText = document.getText();
    this.role = init.role;
    this.refDocument = init.refDocument;
    this.diffOn =
      init.role !== 'editor' || !!init.diff || vscode.workspace.getConfiguration('markdownRtl', document.uri).get<boolean>('diff.enabled', false);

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

  /** الأساس الفعلي: اختيار المستخدم، وإلا الجهة الأخرى للمقارنة، وإلا الإعداد العام. */
  get selection(): BaselineSel {
    if (this.baselineSel && (this.baselineSel !== 'ref' || this.refDocument)) return this.baselineSel;
    return this.refDocument ? 'ref' : this.provider.previews.baselineKind;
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

  /** وصف الجهة الأخرى للمقارنة في قائمة الأساس. */
  private refLabel(): string {
    const t = vscode.l10n.t;
    if (this.role === 'diffOriginal') return t('vs the modified version');
    const ref = this.refDocument!;
    return t('vs {0}', refName(ref.uri) ?? basename(ref.uri));
  }

  /** خيارات الأساس: الجهة الأخرى، HEAD، الملف المحفوظ، ثم سجلّ commits الملف (الأحدث أولاً). */
  async baselineOptions(): Promise<BaselineOption[]> {
    const t = vscode.l10n.t;
    const opts: BaselineOption[] = [];
    if (this.refDocument) opts.push({ value: 'ref', label: this.refLabel() });
    opts.push({ value: 'git', label: t('vs Git HEAD') });
    opts.push({ value: 'saved', label: this.document.uri.scheme === 'git' ? t('vs working tree file') : t('vs saved file') });
    const baselines = this.provider.baselines;
    const [commits, own, other] = await Promise.all([
      baselines.history(this.uri),
      baselines.resolveRef(this.uri),
      this.refDocument ? baselines.resolveRef(this.refDocument.uri) : Promise.resolve(undefined),
    ]);
    const group = t('Commits');
    for (const c of commits) {
      const tag = c.hash === own ? `  (${t('this version')})` : c.hash === other ? `  (${t('other side')})` : '';
      opts.push({
        value: `commit:${c.hash}`,
        label: `${c.short} · ${c.date} · ${truncate(c.subject, 60)}${tag}`,
        title: `${c.subject}\n${c.author} · ${c.date}\n${c.hash}`,
        group,
      });
    }
    const sel = this.selection;
    if (!opts.some((o) => o.value === sel)) opts.push({ value: sel, label: sel.replace(/^commit:/, '').slice(0, 7), group });
    return opts;
  }

  /** الجهة اليسرى للمقارنة النصية المكافئة (إن وُجدت). */
  private async textDiffLeft(): Promise<vscode.Uri | undefined> {
    const sel = this.selection;
    if (sel === 'ref') return this.role === 'diffOriginal' ? undefined : this.refDocument?.uri;
    if (sel === 'git') return this.provider.baselines.gitUri(this.uri, 'HEAD');
    if (sel.startsWith('commit:')) return this.provider.baselines.gitUri(this.uri, sel.slice('commit:'.length));
    // الملف المحفوظ: لنسخة git: هو الملف على القرص
    const res = resolveResource(this.uri);
    return this.uri.scheme === 'git' && res ? vscode.Uri.file(res.fsPath) : undefined;
  }

  private async viewState() {
    const t = vscode.l10n.t;
    const dirState = this.provider.previews.effectiveDirection(this.document);
    const body = stripFrontMatter(this.document.getText()).body;
    const sel = this.selection;
    let diff: { baseline: string; source: string } | null = null;
    let notice: string | undefined;
    if (this.diffOn) {
      if (sel === 'ref' && this.refDocument) {
        diff = { baseline: this.refDocument.getText(), source: 'ref' };
      } else {
        const b = await this.provider.baselines.get(this.document, sel as BaselineRef);
        diff = { baseline: b.text, source: b.source };
        const expected = sel.startsWith('commit:') ? 'commit' : sel;
        if (b.source !== expected) notice = t('Git is not available for this file') + (b.source === 'saved' ? ` — ${t('vs saved file')}` : '');
      }
    }
    this.lastDiffSource = diff?.source;
    const [options, left] = this.diffOn ? await Promise.all([this.baselineOptions(), this.textDiffLeft()]) : [[], undefined];
    return {
      mode: dirState.direction,
      directionSource: dirState.directionSource,
      dominant: dominantDirection(body),
      diff,
      baseline: sel,
      baselineOptions: options,
      notice,
      side: this.role === 'diffOriginal' ? 'original' : this.role === 'diffModified' ? 'modified' : undefined,
      readonly: this.readonly,
      textDiffAvailable: !!left || this.role !== 'editor',
      appearance: this.appearance(),
    };
  }

  /** إعدادات العرض القديمة (الخط وحجمه وارتفاع السطر ودقة الفروقات) تنطبق على المحرر أيضاً. */
  private appearance() {
    const cfg = vscode.workspace.getConfiguration('markdownRtl', this.document.uri);
    return {
      fontFamily: cfg.get<string>('preview.fontFamily', ''),
      fontSize: cfg.get<number>('preview.fontSize', 14),
      lineHeight: cfg.get<number>('preview.lineHeight', 1.6),
      granularity: cfg.get<'word' | 'block'>('diff.granularity', 'word'),
    };
  }

  async pushState(): Promise<void> {
    if (!this.ready || this.disposed) return;
    const state = await this.viewState();
    if (!this.disposed) this.panel.webview.postMessage({ type: 'state', state });
  }

  /** تغيّرت الجهة الأخرى للمقارنة (تعديل في الجانب المقابل). */
  onRefChanged(): void {
    if (this.refTimer) clearTimeout(this.refTimer);
    this.refTimer = setTimeout(() => this.selection === 'ref' && this.diffOn && void this.pushState(), 300);
  }

  setDiff(on: boolean): void {
    this.diffOn = on;
    void this.pushState();
    this.provider.fireActiveChange();
  }

  setBaseline(sel: BaselineSel): void {
    this.baselineSel = sel;
    this.diffOn = true;
    void this.pushState();
    this.provider.fireActiveChange();
  }

  /** يربط هذا الجانب بالجانب الآخر في مقارنة جنباً إلى جنب. */
  pairWith(partner: EditorSession, role: 'diffModified' | 'diffOriginal'): void {
    this.partner = partner;
    this.role = role;
    this.refDocument = partner.document;
    this.baselineSel = undefined;
    this.diffOn = true;
    void this.pushState();
  }

  unpair(): void {
    this.partner = undefined;
    if (this.role === 'diffOriginal') this.diffOn = false;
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
      case 'focus':
        this.provider.lastFocused = this;
        this.provider.fireActiveChange();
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
        if (isBaselineSel(msg.baseline)) this.setBaseline(msg.baseline);
        break;
      case 'showSource':
        await this.showSource();
        break;
      case 'openTextDiff':
        await this.openTextDiff();
        break;
    }
  }

  async showSource(): Promise<void> {
    await this.drain();
    await vscode.window.showTextDocument(this.document, { viewColumn: vscode.ViewColumn.Beside, preview: false });
  }

  /** يعرض المقارنة النصية المعتادة لـ VS Code لما يُعرض هنا. */
  async openTextDiff(): Promise<void> {
    await this.drain();
    const t = vscode.l10n.t;
    // نافذة المقارنة نفسها: إعادة فتحها بالمحرر النصي في مكانها، مع اسمها نفسه
    if (this.role !== 'editor' && this.selection === 'ref') {
      const modified = this.role === 'diffOriginal' && this.partner ? this.partner.uri : this.uri;
      this.provider.allowTextDiffFor(modified);
      await vscode.commands.executeCommand('workbench.action.reopenTextEditor');
      return;
    }
    const left = await this.textDiffLeft();
    if (!left) {
      // الملف المحفوظ: أمر VS Code المخصّص لذلك
      await vscode.window.showTextDocument(this.document, { viewColumn: this.panel.viewColumn, preview: false });
      await vscode.commands.executeCommand('workbench.files.action.compareWithSaved');
      return;
    }
    const name = basename(this.uri);
    const label = `${basename(left)} (${refName(left) ?? t('Working Tree')}) ↔ ${name}${this.uri.scheme === 'git' ? ` (${refName(this.uri)})` : ''}`;
    this.provider.allowTextDiffFor(this.uri);
    await vscode.commands.executeCommand('vscode.diff', left, this.uri, label, { viewColumn: this.panel.viewColumn, preview: false });
  }

  dispose(): void {
    this.disposed = true;
    if (this.refTimer) clearTimeout(this.refTimer);
    this.disposables.forEach((d) => d.dispose());
    for (const w of this.flushWaiters.values()) w();
  }
}

export class MarkdownEditorProvider implements vscode.CustomTextEditorProvider, vscode.Disposable {
  private readonly sessions = new Set<EditorSession>();
  /** طلبات فتح بوضع الفروقات تنتظر إنشاء المحرر. */
  private readonly pendingDiff = new Set<string>();
  /** مستندات طُلب لها عرض المقارنة النصية صراحةً، فلا نحوّلها. */
  private readonly allowTextDiff = new Set<string>();
  /** نوافذ مقارنة نصية تُركت عمداً (فلا نحوّلها عند تفعيلها لاحقاً). */
  private readonly keptTextDiffs = new Set<string>();
  /** نوافذ مقارنة يجري تحويلها الآن (لتجنّب المعالجة المزدوجة). */
  private readonly replacing = new Set<string>();
  /** محررات أُنشئت للتو قد تكون جانبَي مقارنة جنباً إلى جنب. */
  private pairCandidates: EditorSession[] = [];
  private tipShown = false;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly _onDidChangeActive = new vscode.EventEmitter<void>();
  readonly onDidChangeActive = this._onDidChangeActive.event;

  /** هل يعرض VS Code المقارنة في نافذة واحدة عبر هذا المحرر (الواجهة المقترحة customEditorDiffs مفعّلة)؟ */
  readonly inlineDiffSupported: boolean;

  constructor(
    private readonly context: vscode.ExtensionContext,
    readonly previews: PreviewManager,
    readonly baselines: BaselineProvider,
  ) {
    const proposals = (context.extension.packageJSON as { enabledApiProposals?: string[] }).enabledApiProposals ?? [];
    this.inlineDiffSupported = proposals.includes('customEditorDiffs');
    // بدون الواجهة المقترحة لا نعرّف الدالة كي لا يحاول VS Code استدعاءها
    if (!this.inlineDiffSupported) this.resolveCustomTextEditorInlineDiff = undefined;

    this.disposables.push(
      this._onDidChangeActive,
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (!e.contentChanges.length) return;
        for (const s of this.sessions) {
          if (s.document === e.document) s.onDocumentChanged();
          if (s.refDocument === e.document) s.onRefChanged();
        }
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
        for (const tab of [...e.opened, ...e.changed]) void this.maybeConvertDiffTab(tab);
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

  get allSessions(): EditorSession[] {
    return [...this.sessions];
  }

  /** آخر جلسة ركّز فيها المستخدم (لجانبَي المقارنة جنباً إلى جنب). */
  lastFocused: EditorSession | undefined;

  /** جلسة المحرر النشطة (إن كان المحرر المنسّق هو التبويب النشط). */
  get activeSession(): EditorSession | undefined {
    for (const s of this.sessions) if (s.panel.active) return s;
    // جانبا المقارنة جنباً إلى جنب لا يُعدّان نشطين في VS Code: آخر جانب نُقر فيه، وإلا الجانب المعدّل
    const group = vscode.window.tabGroups.activeTabGroup;
    if (group.activeTab && group.activeTab.input !== undefined) return undefined;
    const sides = [...this.sessions].filter((s) => s.partner && s.panel.visible && s.panel.viewColumn === group.viewColumn);
    return sides.find((s) => s === this.lastFocused) ?? sides.find((s) => s.role === 'diffModified') ?? sides[0];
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
      added: t('added'),
      removed: t('removed'),
      modified: t('modified'),
      noChanges: t('No changes'),
      fromFile: t('set in file front matter'),
      compareWith: t('Compare against'),
      originalSide: t('Original'),
      originalSideTitle: t('The original side: what the other side removed or changed is highlighted'),
      showSource: t('Show Source'),
      textDiff: t('Text diff'),
      textDiffTitle: t('Show this comparison in the text diff editor'),
      readonly: t('Read-only'),
      uiDir: /^(ar|he|fa|ur)/.test(vscode.env.language) ? 'rtl' : 'ltr',
    };
  }

  // ───────────── CustomTextEditorProvider ─────────────

  private addSession(document: vscode.TextDocument, panel: vscode.WebviewPanel, init: ConstructorParameters<typeof EditorSession>[3]): EditorSession {
    const session = new EditorSession(this, document, panel, init);
    this.sessions.add(session);
    panel.onDidDispose(() => {
      session.dispose();
      this.sessions.delete(session);
      if (this.lastFocused === session) this.lastFocused = undefined;
      if (session.partner) {
        session.partner.unpair();
        session.partner = undefined;
      }
      this.fireActiveChange();
    });
    this.fireActiveChange();
    return session;
  }

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const key = document.uri.toString();
    const diff = this.pendingDiff.delete(key);
    const session = this.addSession(document, panel, { role: 'editor', diff });
    this.considerDiffPair(session);
  }

  /** نافذة مقارنة واحدة (الواجهة المقترحة customEditorDiffs): اسم التبويب يبقى اسم المقارنة. */
  resolveCustomTextEditorInlineDiff?: (
    documents: { original: vscode.TextDocument; modified: vscode.TextDocument },
    panel: vscode.WebviewPanel,
  ) => void = (documents, panel) => {
    this.addSession(documents.modified, panel, { role: 'inlineDiff', refDocument: documents.original });
  };

  // ───────────── المقارنة جنباً إلى جنب (بدون الواجهة المقترحة) ─────────────

  /**
   * عند اختيار هذا المحرر لنافذة مقارنة بدون الواجهة المقترحة، يُنشئ VS Code محرّرَين منفصلين
   * في تبويب واحد (نوعه غير معروف للإضافات). نربطهما: الأحدث يعرض الفروقات مقارنةً بالأقدم.
   */
  private considerDiffPair(session: EditorSession): void {
    const now = Date.now();
    this.pairCandidates = this.pairCandidates.filter((s) => !s.disposed && !s.partner && now - s.created < 4000);
    this.pairCandidates.push(session);
    for (const delay of [150, 600, 1500]) setTimeout(() => void this.tryPair(), delay);
  }

  /** هل الجلسة جزء من تبويب مقارنة (وليست ملفاً مفتوحاً في المحرر)؟ */
  private isDiffSide(s: EditorSession): boolean {
    const group = vscode.window.tabGroups.all.find((g) => g.viewColumn === s.panel.viewColumn);
    if (!group) return false;
    const own = group.tabs.some(
      (t) => t.input instanceof vscode.TabInputCustom && t.input.viewType === EDITOR_VIEW_TYPE && t.input.uri.toString() === s.uri.toString(),
    );
    return !own && group.tabs.some((t) => t.input === undefined);
  }

  private async tryPair(): Promise<void> {
    const cands = this.pairCandidates.filter((s) => !s.disposed && !s.partner && s.role === 'editor' && this.isDiffSide(s));
    for (let i = 0; i < cands.length; i++) {
      for (let j = i + 1; j < cands.length; j++) {
        const a = cands[i];
        const b = cands[j];
        if (a.partner || b.partner || a.panel.viewColumn !== b.panel.viewColumn || a.uri.toString() === b.uri.toString()) continue;
        if (Math.abs(a.created - b.created) > 2500) continue;
        const [ka, kb] = await Promise.all([this.baselines.orderKey(a.uri), this.baselines.orderKey(b.uri)]);
        if (a.partner || b.partner || a.disposed || b.disposed) continue;
        const [original, modified] = kb < ka ? [b, a] : [a, b];
        modified.pairWith(original, 'diffModified');
        original.pairWith(modified, 'diffOriginal');
        this.pairCandidates = this.pairCandidates.filter((s) => s !== a && s !== b);
        void this.suggestInlineDiffApi();
      }
    }
  }

  /** اقتراح (مرة في الجلسة) تفعيل عرض المقارنة في نافذة واحدة. */
  private async suggestInlineDiffApi(): Promise<void> {
    if (this.inlineDiffSupported || this.tipShown || this.context.globalState.get<boolean>(HIDE_TIP_KEY)) return;
    this.tipShown = true;
    const t = vscode.l10n.t;
    const enable = t('Enable');
    const never = t("Don't Show Again");
    const pick = await vscode.window.showInformationMessage(
      t('Markdown Editor (RTL & Diff) is showing this comparison side by side. To show it in one window with inline changes, keeping the tab name, enable VS Code\'s custom diff editor API for this extension (one-time setup, then restart VS Code).'),
      enable,
      never,
    );
    if (pick === enable) await vscode.commands.executeCommand('markdownRtl.enableInlineDiffs');
    else if (pick === never) await this.context.globalState.update(HIDE_TIP_KEY, true);
  }

  // ───────────── فتح المحرر ─────────────

  /** يفتح الملف في المحرر المنسّق في العمود نفسه، اختيارياً بوضع الفروقات. */
  async open(uri: vscode.Uri, options: { column?: vscode.ViewColumn; preview?: boolean; diff?: boolean } = {}): Promise<void> {
    const key = uri.toString();
    if (options.diff) this.pendingDiff.add(key);
    await vscode.commands.executeCommand('vscode.openWith', uri, EDITOR_VIEW_TYPE, {
      viewColumn: options.column ?? vscode.ViewColumn.Active,
      preview: options.preview ?? false,
    });
    // إن كان المحرر مفتوحاً مسبقاً فلن يُنشأ من جديد: شغّل الفروقات في الجلسة الموجودة
    if (this.pendingDiff.delete(key)) {
      for (const s of this.sessions) if (s.uri.toString() === key && s.role === 'editor') s.setDiff(true);
    }
  }

  /** يفتح مقارنة بين نسختين في هذا المحرر مع اسم التبويب المعطى (نافذة واحدة إن توفرت الواجهة المقترحة). */
  async openDiff(original: vscode.Uri, modified: vscode.Uri, label: string, column?: vscode.ViewColumn, preview = false): Promise<void> {
    // الأمر الداخلي الذي يستدعيه vscode.diff، مع اختيار هذا المحرر (override)؛ أرقام الأعمدة فيه تبدأ من 0
    const group = column === undefined || column < 1 ? -1 : column - 1;
    await vscode.commands.executeCommand('_workbench.diff', original, modified, label, [group, { override: EDITOR_VIEW_TYPE, pinned: !preview, preview }]);
  }

  allowTextDiffFor(modified: vscode.Uri): void {
    const key = modified.toString();
    this.allowTextDiff.add(key);
    setTimeout(() => this.allowTextDiff.delete(key), 2000);
  }

  /**
   * اختياري (markdownRtl.diff.openDiffsInline): عند فتح مقارنة نصية لملف Markdown
   * تُعاد فتحها في هذا المحرر في مكانها، مع اسم تبويبها نفسه.
   */
  private async maybeConvertDiffTab(tab: vscode.Tab): Promise<void> {
    if (!(tab.input instanceof vscode.TabInputTextDiff)) return;
    const { original, modified } = tab.input;
    if (!MARKDOWN_EXT.test(modified.path)) return;
    const key = diffKey(tab.input);
    if (this.keptTextDiffs.has(key) || this.replacing.has(key)) return;
    if (
      this.allowTextDiff.has(modified.toString()) ||
      !vscode.workspace.getConfiguration('markdownRtl', modified).get<boolean>('diff.openDiffsInline', false)
    ) {
      this.keptTextDiffs.add(key);
      return;
    }
    this.replacing.add(key);
    try {
      const { label, isPreview } = tab;
      const column = tab.group.viewColumn;
      await this.openDiff(original, modified, label, column, isPreview);
      // يُغلق التبويب النصي بعد فتح البديل (إن بقي مفتوحاً)
      const still = vscode.window.tabGroups.all
        .flatMap((g) => g.tabs)
        .find((t) => t.input instanceof vscode.TabInputTextDiff && diffKey(t.input) === key);
      if (still) await vscode.window.tabGroups.close(still, true);
    } finally {
      this.replacing.delete(key);
    }
  }

  dispose(): void {
    for (const s of this.sessions) s.dispose();
    this.disposables.forEach((d) => d.dispose());
  }
}
