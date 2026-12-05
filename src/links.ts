import * as vscode from 'vscode';

/** يفتح رابطاً من مستند Markdown: الروابط الخارجية في المتصفح، والنسبية في VS Code (مع دعم #L10). */
export async function openMarkdownLink(href: string, resource: vscode.Uri): Promise<void> {
  if (!href) return;
  if (/^(https?|mailto):/i.test(href)) {
    await vscode.env.openExternal(vscode.Uri.parse(href));
    return;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return; // مخططات أخرى لا تُفتح لأسباب أمنية
  const [pathPart, fragment] = href.split('#');
  if (!pathPart) return; // مرساة داخل المستند نفسه
  let path = pathPart;
  try {
    path = decodeURIComponent(pathPart);
  } catch {
    /* تجاهل */
  }
  let target: vscode.Uri;
  if (path.startsWith('/')) {
    const folder = vscode.workspace.getWorkspaceFolder(resource);
    target = folder ? vscode.Uri.joinPath(folder.uri, path) : resource.with({ path });
  } else {
    target = vscode.Uri.joinPath(resource, '..', path);
  }
  const lineMatch = /^L?(\d+)$/.exec(fragment ?? '');
  const options: vscode.TextDocumentShowOptions = {};
  if (lineMatch) {
    const l = Math.max(0, Number(lineMatch[1]) - 1);
    options.selection = new vscode.Range(l, 0, l, 0);
  }
  await vscode.commands.executeCommand('vscode.open', target, options);
}
