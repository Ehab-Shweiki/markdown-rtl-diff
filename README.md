<div dir="rtl">

<img src="images/icon.png" width="96" alt="أيقونة الإضافة">

# محرر Markdown: دعم RTL والفروقات المنسّقة

إضافة مفتوحة المصدر (MIT) لـ VS Code فيها **محرر Markdown منسّق (WYSIWYG)** مبني على مكتبة [`@vscode/markdown-editor`](https://www.npmjs.com/package/@vscode/markdown-editor)، وهي المحرّك نفسه الذي يستخدمه **Markdown Editor** المدمج في VS Code 1.149. تضيف الإضافة إليه ميزتين غير موجودتين فيه:

1. **دعم الاتجاه من اليمين إلى اليسار (RTL)، تلقائياً ويدوياً.**
2. **عرض التغييرات مضمّنةً في نافذة واحدة بصيغة Markdown المنسّقة:** أشرطة ملوّنة في الهامش وإبراز للكلمات المضافة والمحذوفة. هذا يشمل فتح الملف من **Source Control** والمقارنة مع **commit سابق**.

![التغييرات في نافذة واحدة عند فتح ملف من Source Control](docs/screenshot-diff.png)

## المحرر المنسّق
- تحرّر المستند مباشرة في صورته المنسّقة. النص متزامن مع الملف، فيعمل الحفظ والتراجع/الإعادة وGit والمحررات الأخرى كالمعتاد.
- تظهر علامات Markdown (`#` و`-` و`>` و`1.`) عند وضع المؤشر في الكتلة، **في الهامش الأيمن للكتل العربية**.
- في الأسطر العربية: السهم الأيسر يتقدّم في النص والأيمن يرجع، وHome/End يذهبان إلى بداية السطر ونهايته منطقياً.
- الشيفرة والمعادلات (KaTeX) تبقى دائماً من اليسار إلى اليمين.

## التغييرات في نافذة واحدة
| من أين | ماذا يحدث |
|---|---|
| النقر على ملف `.md` في **Source Control** أو «Open Changes» | بدلاً من المقارنة النصية جنباً إلى جنب، يُفتح الملف في المحرر المنسّق في **تبويب واحد** مقارناً بالجهة الأصلية للمقارنة. |
| **Timeline** أو المقارنة مع commit سابق (`HEAD~1 ↔ HEAD`) | تبويب واحد للقراءة فقط يعرض ما تغيّر في ذلك الـ commit. |
| <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd> أو زر **± التغييرات** | تشغيل التغييرات وإيقافها في المحرر نفسه، مقارنةً بـ **Git HEAD** أو بـ**الملف المحفوظ**. من محرر النص يُعاد فتح الملف في المحرر المنسّق في العمود نفسه. |
| قائمة Source Control بالزر الأيمن | **Open Changes Inline (Rendered)**. |

- **شريط أخضر**: كتلة مضافة. **شريط أزرق**: كتلة معدّلة، مع إبراز الكلمات المضافة بالأخضر. **شريط أحمر**: كتلة محذوفة تظهر مشطوبة للقراءة فقط.
- يشمل ذلك ما داخل القوائم والاقتباسات والجداول. في الجداول تظهر القيمة القديمة مشطوبة داخل الخلية نفسها.
- عدّاد للتغييرات، وزرّا ↑ ↓ للانتقال بينها.
- زر **⇆ Text diff** يفتح مقارنة VS Code النصية المعتادة عند الحاجة. لإيقاف الاستبدال كلياً: `"markdownRtl.diff.openDiffsInline": false`.

![المقارنة مع commit سابق](docs/screenshot-commit.png)

## الاتجاه (RTL / LTR)
| الوضع | السلوك |
|---|---|
| **تلقائي** (الافتراضي) | يُحدَّد اتجاه كل فقرة وعنوان وعنصر قائمة وخلية من أول حرف «قوي» فيها، فتظهر الفقرات العربية من اليمين والإنجليزية من اليسار في المستند نفسه. |
| **RTL** | فرض اتجاه من اليمين إلى اليسار على المستند كله. |
| **LTR** | فرض اتجاه من اليسار إلى اليمين على المستند كله. |

طرق الضبط اليدوي (بالأولوية):
1. ترويسة الملف: `dir: rtl` (أو `direction: rtl`).
2. اختيار يدوي لكل ملف من شريط الأدوات أو شريط الحالة أو الأمر `Markdown RTL: Set Text Direction…` (يُحفظ لكل ملف). اختصار التبديل: <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>R</kbd>.
3. الإعداد العام `markdownRtl.direction`.

## طرق الفتح
- **Open With…**: انقر بزر الفأرة الأيمن على ملف `.md` واختر **Open With…** (أو من لوحة الأوامر **Reopen Editor With…**)، ثم **Markdown Editor (RTL & Diff)**.
- **جعله الطريقة الافتراضية**: من القائمة نفسها اختر **Configure default editor for '*.md'…** ثم اختر الإضافة.
- **زر في شريط عنوان محرر النص**: **Open in Markdown Editor (RTL & Diff)**.
- **معاينة جانبية** (للقراءة، مبنية على markdown-it): <kbd>Ctrl</kbd>+<kbd>K</kbd> <kbd>Ctrl</kbd>+<kbd>R</kbd>.
- زر **{ }** يفتح نص الملف الخام بجانب المحرر.

## التثبيت

</div>

```bash
npm install
npm run package
code --install-extension markdown-rtl-diff-0.2.0.vsix
```

<div dir="rtl">

## الإعدادات

| الإعداد | الافتراضي | الوصف |
|---|---|---|
| `markdownRtl.direction` | `auto` | `auto` / `rtl` / `ltr` |
| `markdownRtl.diff.openDiffsInline` | `true` | فتح مقارنات ملفات Markdown (Source Control، Timeline، Open Changes) في المحرر المنسّق بنافذة واحدة |
| `markdownRtl.diff.enabled` | `false` | تفعيل التغييرات عند الفتح |
| `markdownRtl.diff.baseline` | `git` | `git` / `saved` |
| `markdownRtl.diff.granularity` | `word` | للمعاينة الجانبية: `word` / `block` |
| `markdownRtl.preview.fontFamily` | `""` | نوع خط المعاينة الجانبية |
| `markdownRtl.preview.fontSize` | `14` | حجم الخط |
| `markdownRtl.preview.lineHeight` | `1.6` | ارتفاع السطر |
| `markdownRtl.preview.allowHtml` | `true` | عرض HTML الخام في المعاينة (السكربتات محظورة دائماً) |
| `markdownRtl.preview.scrollSync` | `true` | مزامنة التمرير مع محرر النص |

## حل المشكلات

**«فُتحت نافذتان عند عرض التغييرات»**: في الإصدارات 0.1.x كان <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd> من محرر النص يفتح المعاينة بجانبه، وكان Source Control يفتح مقارنة VS Code النصية جنباً إلى جنب. منذ 0.2.0 يُفتح الاثنان في المحرر المنسّق في نافذة واحدة.

**الخطأ `Could not register service worker: InvalidStateError`** عند فتح أي webview (حتى معاينة VS Code المدمجة): سببه ذاكرة مؤقتة تالفة في VS Code نفسه. الحل:
1. أغلق VS Code بالكامل.
2. احذف مجلد `Service Worker`:
   - ويندوز: `%APPDATA%\Code\Service Worker`
   - ماك: `~/Library/Application Support/Code/Service Worker`
   - لينكس: `~/.config/Code/Service Worker`
3. أعد تشغيل VS Code.

## حدود معروفة
- `@vscode/markdown-editor` إصدار تجريبي (مثبّت على `0.0.2-193`). بعض ميزات المحرر المدمج تعتمد على واجهات VS Code مقترحة غير متاحة للإضافات المنشورة، فلا تتوفر هنا، مثل التعليقات وتلوين الشيفرة بقواعد VS Code ومعاينات الروابط.
- الملفات المفتوحة من commit سابق تُعرض للقراءة فقط.

## التطوير

</div>

```bash
npm run watch
```

```bash
npm test
```

<div dir="rtl">

اختبار التكامل داخل VS Code الحقيقي. يُنزّل VS Code تلقائياً وينشئ مستودع Git تجريبياً بإيداعين وتعديلات. على Linux بلا واجهة استخدم `xvfb-run`. يفعّل `MDRTL_TYPE=1` اختبار الكتابة الحقيقية بلوحة المفاتيح (يتطلب `xdotool`):

</div>

```bash
VSCODE_VERSION=1.149.0 xvfb-run -a -s "-screen 0 1600x1000x24" npm run test:vscode
```

<div dir="rtl">

| الملف | الوظيفة |
|---|---|
| `src/editorProvider.ts` | المحرر المنسّق: المزامنة مع المستند، الحفظ، التراجع، استبدال نوافذ المقارنة بنافذة واحدة |
| `webview-src/editor.ts` | واجهة المحرر: الاتجاه لكل كتلة، مفاتيح الأسهم في RTL، التغييرات وشريط الأدوات |
| `webview-src/editor.css` | تخطيط المحرر، عكس العلامات في RTL، ألوان التغييرات |
| `src/preview.ts` | المعاينة الجانبية ومزامنة التمرير |
| `src/renderer.ts`، `src/diff.ts` | عرض markdown-it والفروقات للمعاينة الجانبية |
| `src/baseline.ts` | جلب نسخة الأساس من Git HEAD أو من القرص |
| `src/rtl.ts` | اكتشاف الاتجاه وقراءة الترويسة |
| `src/links.ts` | فتح الروابط من المحرر والمعاينة |

## شكر وتراخيص
المحرر مبني على `@vscode/markdown-editor` من Microsoft (رخصة MIT). قائمة الحزم المضمّنة وتراخيصها في [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

</div>

---

## English summary

An MIT-licensed VS Code extension providing a **WYSIWYG Markdown editor** built on `@vscode/markdown-editor`, the engine behind VS Code 1.149's built-in Markdown Editor, plus:

- **RTL support**: automatic per-block direction detection, or manual RTL/LTR per file (toolbar, status bar, command, or `dir: rtl` front matter). Markdown markers (`#`, `-`, `>`) and arrow/Home/End keys behave correctly in RTL blocks.
- **Inline rendered diffs in one window**: Markdown diffs opened from Source Control, Timeline or a previous-commit comparison open as one tab in the rendered editor, with gutter bars (added/modified/removed) and word highlights, including inside lists, quotes and tables. Toggle with <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd> against Git HEAD or the saved file. Set `markdownRtl.diff.openDiffsInline` to `false` to keep VS Code's side-by-side text diff.
- A read-only side preview (markdown-it) is still available.
