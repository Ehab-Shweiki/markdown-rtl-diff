/**
 * مصدر «نسخة الأساس» التي يُقارَن بها المستند: git HEAD (عبر إضافة git المدمجة) أو الملف المحفوظ على القرص.
 */
import * as vscode from 'vscode';

export type BaselineKind = 'git' | 'saved';

export interface Baseline {
  text: string;
  /** المصدر الفعلي المستخدم (قد يختلف عن المطلوب عند عدم توفّر git). */
  source: 'git' | 'saved' | 'empty';
}

// واجهة مصغّرة من API إضافة vscode.git (الإصدار 1)
interface GitRepository {
  rootUri: vscode.Uri;
  show(ref: string, path: string): Promise<string>;
  state: { onDidChange: vscode.Event<void> };
}
interface GitAPI {
  getRepository(uri: vscode.Uri): GitRepository | null;
  onDidOpenRepository: vscode.Event<GitRepository>;
}

export class BaselineProvider implements vscode.Disposable {
  private git: GitAPI | undefined;
  private gitInit: Promise<void> | undefined;
  private cache = new Map<string, Promise<Baseline>>();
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
        this.git = exports.getAPI(1);
        this.disposables.push(this.git.onDidOpenRepository(() => this.invalidateAll()));
      } catch {
        this.git = undefined;
      }
    })();
    return this.gitInit;
  }

  invalidate(uri: vscode.Uri): void {
    for (const kind of ['git', 'saved']) this.cache.delete(uri.toString() + '|' + kind);
    this._onDidChange.fire();
  }

  invalidateAll(): void {
    this.cache.clear();
    this._onDidChange.fire();
  }

  get(doc: vscode.TextDocument, kind: BaselineKind): Promise<Baseline> {
    const key = doc.uri.toString() + '|' + kind;
    let p = this.cache.get(key);
    if (!p) {
      p = this.load(doc, kind).catch(() => ({ text: '', source: 'empty' as const }));
      this.cache.set(key, p);
    }
    return p;
  }

  private async load(doc: vscode.TextDocument, kind: BaselineKind): Promise<Baseline> {
    if (kind === 'git' && doc.uri.scheme === 'file') {
      await this.initGit();
      const repo = this.git?.getRepository(doc.uri);
      if (repo) {
        if (!this.watched.has(repo)) {
          this.watched.add(repo);
          // عند commit أو checkout يتغيّر HEAD فنعيد التحميل
          this.disposables.push(repo.state.onDidChange(() => this.invalidateAll()));
        }
        try {
          return { text: await repo.show('HEAD', doc.uri.fsPath), source: 'git' };
        } catch {
          // ملف جديد غير متتبَّع في git: كل محتواه إضافة
          return { text: '', source: 'git' };
        }
      }
    }
    if (doc.isUntitled) return { text: '', source: 'empty' };
    try {
      const bytes = await vscode.workspace.fs.readFile(doc.uri);
      return { text: new TextDecoder('utf-8').decode(bytes), source: 'saved' };
    } catch {
      return { text: '', source: 'empty' };
    }
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
