/**
 * مصدر «نسخة الأساس» التي يُقارَن بها المستند:
 * - git: آخر commit (HEAD)،
 * - saved: الملف المحفوظ على القرص،
 * - commit:<hash>: الملف كما كان في commit محدد من سجلّه.
 * يعمل عبر واجهة إضافة Git المدمجة، ومع أمر git مباشرة إن تعذّرت (مثل مستودع في مجلد أب لم تفتحه الإضافة).
 * ويدعم مستندات git: (نسخ الملف من commits) بتحويلها إلى مسار الملف الحقيقي.
 */
import { execFile } from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';

export type BaselineKind = 'git' | 'saved';
/** اختيار الأساس: النوعان العامّان أو commit محدد. */
export type BaselineRef = BaselineKind | `commit:${string}`;

export interface Baseline {
  text: string;
  /** المصدر الفعلي المستخدم (قد يختلف عن المطلوب عند عدم توفّر git). */
  source: 'git' | 'saved' | 'commit' | 'empty';
}

export interface CommitInfo {
  hash: string;
  short: string;
  date: string;
  author: string;
  subject: string;
  /** مسار الملف (نسبةً إلى جذر المستودع) في ذلك الـ commit، لمتابعة إعادة التسمية. */
  path: string;
}

// واجهة مصغّرة من API إضافة vscode.git (الإصدار 1)
interface GitRepository {
  rootUri: vscode.Uri;
  show(ref: string, path: string): Promise<string>;
  state: { HEAD?: { commit?: string }; onDidChange: vscode.Event<void> };
}
interface GitAPI {
  git?: { path: string };
  getRepository(uri: vscode.Uri): GitRepository | null;
  onDidOpenRepository: vscode.Event<GitRepository>;
}

/** المسار الحقيقي للملف والمرجع إن كان المستند نسخة من Git (git:/…?{"path":…,"ref":…}). */
export function resolveResource(uri: vscode.Uri): { fsPath: string; ref?: string } | undefined {
  if (uri.scheme === 'file') return { fsPath: uri.fsPath };
  if (uri.scheme === 'git') {
    try {
      const q = JSON.parse(uri.query) as { path?: string; ref?: string };
      return { fsPath: q.path ?? uri.fsPath, ref: q.ref };
    } catch {
      return { fsPath: uri.fsPath };
    }
  }
  return undefined;
}

export class BaselineProvider implements vscode.Disposable {
  private api: GitAPI | undefined;
  private gitInit: Promise<void> | undefined;
  private cache = new Map<string, Promise<Baseline>>();
  private historyCache = new Map<string, Promise<CommitInfo[]>>();
  private rootCache = new Map<string, Promise<string | undefined>>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly watched = new Set<GitRepository>();
  private readonly _onDidChange = new vscode.EventEmitter<void>();
  readonly onDidChange = this._onDidChange.event;

  constructor() {
    this.disposables.push(
      this._onDidChange,
      vscode.workspace.onDidSaveTextDocument((d) => this.invalidate(d.uri)),
    );
  }

  private async initGit(): Promise<void> {
    this.gitInit ??= (async () => {
      try {
        const ext = vscode.extensions.getExtension<{ getAPI(v: 1): GitAPI }>('vscode.git');
        if (!ext) return;
        const exports = ext.isActive ? ext.exports : await ext.activate();
        this.api = exports.getAPI(1);
        this.disposables.push(this.api.onDidOpenRepository(() => this.invalidateAll()));
      } catch {
        this.api = undefined;
      }
    })();
    return this.gitInit;
  }

  invalidate(uri: vscode.Uri): void {
    const prefix = uri.toString() + '|';
    for (const k of [...this.cache.keys()]) if (k.startsWith(prefix)) this.cache.delete(k);
    this._onDidChange.fire();
  }

  invalidateAll(): void {
    this.cache.clear();
    this.historyCache.clear();
    this._onDidChange.fire();
  }

  // ───────────── git ─────────────

  private run(args: string[], cwd: string): Promise<string> {
    const gitPath = this.api?.git?.path || 'git';
    return new Promise((resolve, reject) => {
      execFile(gitPath, args, { cwd, maxBuffer: 64 * 1024 * 1024, timeout: 15000, windowsHide: true }, (err, stdout) =>
        err ? reject(err) : resolve(stdout),
      );
    });
  }

  /** جذر المستودع الذي فيه الملف (أو undefined إن لم يكن ضمن مستودع). */
  private repoRoot(fsPath: string): Promise<string | undefined> {
    const dir = path.dirname(fsPath);
    let p = this.rootCache.get(dir);
    if (!p) {
      p = (async () => {
        await this.initGit();
        const repo = this.api?.getRepository(vscode.Uri.file(fsPath));
        if (repo) {
          this.watch(repo);
          return repo.rootUri.fsPath;
        }
        try {
          return (await this.run(['rev-parse', '--show-toplevel'], dir)).trim() || undefined;
        } catch {
          return undefined;
        }
      })();
      this.rootCache.set(dir, p);
    }
    return p;
  }

  private watch(repo: GitRepository): void {
    if (this.watched.has(repo)) return;
    this.watched.add(repo);
    // عند commit أو checkout يتغيّر HEAD فنعيد التحميل (لا عند كل تحديث لحالة المستودع)
    let head = repo.state.HEAD?.commit;
    this.disposables.push(
      repo.state.onDidChange(() => {
        const now = repo.state.HEAD?.commit;
        if (now === head) return;
        head = now;
        this.invalidateAll();
      }),
    );
  }

  private rel(root: string, fsPath: string): string {
    return path.relative(root, fsPath).split(path.sep).join('/');
  }

  /** محتوى الملف عند مرجع (HEAD، hash...)؛ يرمي خطأ إن لم يوجد فيه. */
  private async showAt(ref: string, fsPath: string, relPath?: string): Promise<string> {
    const root = await this.repoRoot(fsPath);
    if (!root) throw new Error('not in a git repository');
    const repo = this.api?.getRepository(vscode.Uri.file(fsPath));
    if (repo && !relPath) {
      try {
        return await repo.show(ref, fsPath);
      } catch {
        /* نجرّب الأمر مباشرة */
      }
    }
    return this.run(['show', `${ref}:${relPath ?? this.rel(root, fsPath)}`], root);
  }

  /** سجلّ commits الملف (الأحدث أولاً، مع متابعة إعادة التسمية). */
  history(uri: vscode.Uri): Promise<CommitInfo[]> {
    const res = resolveResource(uri);
    if (!res) return Promise.resolve([]);
    let p = this.historyCache.get(res.fsPath);
    if (!p) {
      p = (async () => {
        const root = await this.repoRoot(res.fsPath);
        if (!root) return [];
        const out = await this.run(
          ['log', '--follow', '-n', '100', '--date=short', '--name-only', '--format=%x1e%H%x1f%h%x1f%ad%x1f%an%x1f%s', '--', this.rel(root, res.fsPath)],
          root,
        );
        const commits: CommitInfo[] = [];
        for (const chunk of out.split('\x1e')) {
          const lines = chunk.split('\n').filter((l) => l.trim());
          if (!lines.length) continue;
          const [hash, short, date, author, subject] = lines[0].split('\x1f');
          if (!hash) continue;
          commits.push({ hash, short, date, author, subject: subject ?? '', path: lines[1] ?? this.rel(root, res.fsPath) });
        }
        return commits;
      })().catch(() => []);
      this.historyCache.set(res.fsPath, p);
    }
    return p;
  }

  /** الـ hash الكامل لمرجع نسخة git: (مثل HEAD~1)، لتعليم الـ commit الحالي في القائمة. */
  async resolveRef(uri: vscode.Uri): Promise<string | undefined> {
    const res = resolveResource(uri);
    if (!res?.ref || res.ref === '~' || res.ref === '') return undefined;
    const root = await this.repoRoot(res.fsPath);
    if (!root) return undefined;
    try {
      return (await this.run(['rev-parse', '--verify', '--quiet', `${res.ref}^{commit}`], root)).trim() || undefined;
    } catch {
      return undefined;
    }
  }

  /** عنوان git: لنسخة الملف عند مرجع (كما تبنيه إضافة Git)، لفتح المقارنة النصية. */
  async gitUri(uri: vscode.Uri, ref: string): Promise<vscode.Uri | undefined> {
    const res = resolveResource(uri);
    if (!res) return undefined;
    const root = await this.repoRoot(res.fsPath);
    if (!root) return undefined;
    // الملف ربما كان باسم آخر في ذلك الـ commit
    const info = (await this.history(uri)).find((c) => c.hash === ref);
    const fsPath = info ? path.join(root, ...info.path.split('/')) : res.fsPath;
    const file = vscode.Uri.file(fsPath);
    return file.with({ scheme: 'git', query: JSON.stringify({ path: file.fsPath, ref }) });
  }

  /**
   * ترتيب زمني تقريبي لنسخة ملف: نسخة commit بتاريخه، ثم الفهرس (Index)، ثم الملف نفسه.
   * يميّز الجهة الأصلية من المعدّلة في نافذة مقارنة.
   */
  async orderKey(uri: vscode.Uri): Promise<number> {
    if (uri.scheme !== 'git') return Number.MAX_SAFE_INTEGER;
    const res = resolveResource(uri);
    if (!res?.ref || res.ref === '~') return Number.MAX_SAFE_INTEGER - 1;
    const root = await this.repoRoot(res.fsPath);
    if (!root) return 0;
    try {
      return Number((await this.run(['show', '-s', '--format=%ct', res.ref], root)).trim()) || 0;
    } catch {
      return 0;
    }
  }

  // ───────────── الأساس ─────────────

  get(doc: vscode.TextDocument, ref: BaselineRef): Promise<Baseline> {
    const key = doc.uri.toString() + '|' + ref;
    let p = this.cache.get(key);
    if (!p) {
      p = this.load(doc, ref).catch(() => ({ text: '', source: 'empty' as const }));
      this.cache.set(key, p);
    }
    return p;
  }

  private async load(doc: vscode.TextDocument, ref: BaselineRef): Promise<Baseline> {
    const res = resolveResource(doc.uri);
    if (res && ref !== 'saved') {
      const root = await this.repoRoot(res.fsPath);
      if (root) {
        if (ref.startsWith('commit:')) {
          const hash = ref.slice('commit:'.length);
          const info = (await this.history(doc.uri)).find((c) => c.hash === hash);
          try {
            return { text: await this.showAt(hash, res.fsPath, info?.path), source: 'commit' };
          } catch {
            return { text: '', source: 'commit' }; // الملف لم يكن موجوداً في ذلك الـ commit
          }
        }
        try {
          return { text: await this.showAt('HEAD', res.fsPath), source: 'git' };
        } catch {
          // ملف جديد غير متتبَّع في git: كل محتواه إضافة
          return { text: '', source: 'git' };
        }
      }
    }
    if (doc.isUntitled) return { text: '', source: 'empty' };
    try {
      // لنسخة git: يُقرأ الملف الحالي على القرص
      const fileUri = res ? vscode.Uri.file(res.fsPath) : doc.uri;
      const bytes = await vscode.workspace.fs.readFile(fileUri);
      return { text: new TextDecoder('utf-8').decode(bytes), source: 'saved' };
    } catch {
      return { text: '', source: 'empty' };
    }
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
