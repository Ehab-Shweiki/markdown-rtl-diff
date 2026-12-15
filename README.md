<div dir="rtl">

<img src="images/icon.png" width="96" alt="أيقونة الإضافة">

# محرر Markdown: دعم RTL والفروقات المنسّقة

إضافة مفتوحة المصدر (MIT) لـ VS Code فيها **محرر Markdown منسّق (WYSIWYG)** مبني على مكتبة [`@vscode/markdown-editor`](https://www.npmjs.com/package/@vscode/markdown-editor)، وهي المحرّك نفسه الذي يستخدمه **Markdown Editor** المدمج في VS Code 1.149. تضيف الإضافة إليه ميزتين غير موجودتين فيه:

1. **دعم الاتجاه من اليمين إلى اليسار (RTL)، تلقائياً ويدوياً.**
2. **عارض مقارنة منسّق:** يعرض التغييرات مضمّنةً بصيغة Markdown المنسّقة، مع أشرطة ملوّنة في الهامش وإبراز للكلمات المضافة والمحذوفة. تختاره لأي مقارنة (Source Control، Timeline، commit سابق) من «Reopen Editor With…»، **ويبقى اسم تبويب المقارنة كما هو**.

![مقارنة Source Control في نافذة واحدة، باسم التبويب نفسه](docs/screenshot-diff.png)

## المحرر المنسّق
- تحرّر المستند مباشرة في صورته المنسّقة. النص متزامن مع الملف، فيعمل الحفظ والتراجع/الإعادة وGit والمحررات الأخرى كالمعتاد.
- تظهر علامات Markdown (`#` و`-` و`>` و`1.`) عند وضع المؤشر في الكتلة، **في الهامش الأيمن للكتل العربية**.
- في الأسطر العربية: السهم الأيسر يتقدّم في النص والأيمن يرجع، وHome/End يذهبان إلى بداية السطر ونهايته منطقياً.
- الشيفرة والمعادلات (KaTeX) تبقى دائماً من اليسار إلى اليمين.

## عارض المقارنة
لا تستولي الإضافة على نوافذ المقارنة: تبقى مقارنة VS Code النصية هي الافتراضية، ويمكنك اختيار محرر آخر لها.

**لعرض مقارنة في المحرر المنسّق:** افتح المقارنة كالمعتاد (من Source Control أو Timeline أو غيرهما)، ثم من قائمة `…` في شريط عنوانها اختر **Reopen Editor With… ← Markdown Editor (RTL & Diff)**. يبقى اسم التبويب كما هو، مثل `sample.md (Working Tree)` أو `sample.md (HEAD~1) ↔ sample.md (HEAD)`.

| الحالة | العرض |
|---|---|
| **المقارنة في نافذة واحدة مفعّلة** (موصى به) | نافذة واحدة فيها النسخة الجديدة، والتغييرات مضمّنة مقارنةً بالجهة الأخرى. |
| غير مفعّلة | الجانبان منسّقان جنباً إلى جنب في التبويب نفسه. يُبرز الأيسر (**Original**) ما حُذف، ويعرض الأيمن التغييرات مضمّنة. |

### تفعيل المقارنة في نافذة واحدة (مرة واحدة)
يعتمد العرض في نافذة واحدة على واجهة VS Code المقترحة `customEditorDiffs` (منذ VS Code 1.149). لا يسمح VS Code للإضافات المثبّتة باستخدامها إلا إذا أذنتَ لها بالاسم:
1. شغّل الأمر **Markdown RTL: Enable One-Window Diffs**، أو اضغط **Enable** في الإشعار الذي يظهر عند أول مقارنة. يضيف الأمر إلى ملف `argv.json` (أمر **Preferences: Configure Runtime Arguments**) السطر التالي، ويحافظ على بقية الملف وتعليقاته:
</div>

```jsonc
"enable-proposed-api": ["open-source.markdown-rtl-diff"]
```

<div dir="rtl">

2. **أغلق VS Code كلياً ثم شغّله من جديد.** إعادة تحميل النافذة لا تكفي.

الواجهات المقترحة قد تتغيّر في إصدارات VS Code القادمة. إن تغيّرت هذه الواجهة تعود الإضافة تلقائياً إلى العرض جنباً إلى جنب دون أخطاء. للتراجع احذف السطر من `argv.json`.

![الجانبان منسّقان عندما لا تكون المقارنة في نافذة واحدة مفعّلة](docs/screenshot-side-by-side.png)

### داخل المحرر
| الأداة | الوظيفة |
|---|---|
| <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd> أو زر **± Changes** | تشغيل التغييرات وإيقافها. من محرر النص يُعاد فتح الملف في المحرر المنسّق في العمود نفسه. |
| قائمة **المقارنة مع** في شريط الأدوات | الجهة الأخرى للمقارنة، أو **Git HEAD**، أو **الملف المحفوظ**، أو **أي commit من سجلّ الملف** (الأقدم والأحدث، مع تتبّع إعادة التسمية). نسخة الملف الحالية والجهة الأخرى معلّمتان في القائمة. |
| ↑ ↓ | الانتقال بين التغييرات. شريط الأدوات ثابت أعلى النافذة أثناء التمرير. |
| **⇆ Text diff** | إعادة فتح المقارنة نفسها في محرر المقارنة النصي لـ VS Code، باسمها نفسه. |
| قائمة Source Control بالزر الأيمن | **Open Changes Inline (Rendered)**. |

- **شريط أخضر**: كتلة مضافة. **شريط أزرق**: كتلة معدّلة، مع إبراز الكلمات المضافة بالأخضر. **شريط أحمر**: كتلة محذوفة تظهر مشطوبة للقراءة فقط.
- يشمل ذلك ما داخل القوائم والاقتباسات والجداول. في الخلية المعدّلة تظهر الكلمات المحذوفة وحدها مشطوبة قبل النص الجديد.
- لإعادة فتح مقارنات Markdown النصية في هذا المحرر تلقائياً: `"markdownRtl.diff.openDiffsInline": true`.

![المقارنة مع commit سابق](docs/screenshot-commit.png)

## الاتجاه (RTL / LTR)
| الوضع | السلوك |
|---|---|
| **تلقائي** (الافتراضي) | يُحدَّد اتجاه كل فقرة وعنوان وعنصر قائمة وخلية **بأغلبية كلماتها**: عنوان عربي يبدأ بكلمة إنجليزية يبقى من اليمين. لا تُحتسب الشيفرة والروابط والمعادلات. تُحاذى الخلايا وفق اتجاه جدولها. |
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
- **معاينة جانبية** (للقراءة، مبنية على markdown-it): <kbd>Ctrl</kbd>+<kbd>K</kbd> <kbd>Ctrl</kbd>+<kbd>R</kbd>. فروقاتها تقارن الجدول صفاً بصف والقائمة بنداً ببند، وتقابل الكتلة المعدَّلة بأشبه كتلة في النسخة الأخرى. وفيها:
  - **جنباً إلى جنب أو في مكانها:** قائمة في شريط أدواتها تختار طريقة عرض التغييرات. «تلقائي» يعرضها جنباً إلى جنب حين تكون المعاينة عريضة (840 بكسل أو أكثر): النسخة القديمة في عمود وفيها ما حُذف، والجديدة بجانبها وفيها ما أُضيف.
  - **صف الجدول الذي تغيّر تنسيقه مع كلماته** (كلمة دخلت الخط الغامق مثلاً) يظهر قديماً وتحته الجديد، في كلٍّ كلماته المتغيرة، لا الجدول كله مرتين. والفقرة التي تغيّر تنسيقها تُعلَّم كلماتها في جهتيها.
  - **المعادلات** (`$...$` و`$$...$$` وكتلة ` ```math `، بصيغة GitHub) تُرسم بـ KaTeX، و**المخططات** (كتلة ` ```mermaid `) تُرسم بـ Mermaid. لا تُحمَّلان إلا حين يكون في الملف ما يحتاجهما، ومن ملفات الإضافة نفسها دون شبكة. إن تعذّر رسم مخطط بقي نصه مع سطر يقول لماذا.
  - **HTML الخام في المقارنة متوازن:** وسم لم يُغلق في كتلة (مثل `<div dir="rtl">` في أول كثير من ملفات README) لا يبتلع ما بعده.
- زر **{ }** يفتح نص الملف الخام بجانب المحرر.

## التثبيت

</div>

```bash
npm install
npm run package
code --install-extension markdown-rtl-diff-0.3.0.vsix
```

<div dir="rtl">

## الإعدادات

| الإعداد | الافتراضي | الوصف |
|---|---|---|
| `markdownRtl.direction` | `auto` | `auto` / `rtl` / `ltr` |
| `markdownRtl.diff.openDiffsInline` | `false` | إعادة فتح المقارنات النصية لملفات Markdown في المحرر المنسّق تلقائياً، مع الإبقاء على اسم التبويب |
| `markdownRtl.diff.enabled` | `false` | تفعيل التغييرات عند الفتح |
| `markdownRtl.diff.baseline` | `git` | `git` / `saved` |
| `markdownRtl.diff.granularity` | `word` | `word`: إبراز الكلمات، `block`: أشرطة الهامش فقط (في المحرر والمعاينة) |
| `markdownRtl.diff.layout` | `auto` | ترتيب التغييرات في المعاينة: `auto` (جنباً إلى جنب إن كان عرضها 840 بكسل أو أكثر)، `inline`، `sideBySide` |
| `markdownRtl.preview.fontFamily` | `""` | نوع الخط (في المحرر والمعاينة) |
| `markdownRtl.preview.fontSize` | `14` | حجم الخط (في المحرر والمعاينة) |
| `markdownRtl.preview.lineHeight` | `1.6` | ارتفاع السطر (في المحرر والمعاينة) |
| `markdownRtl.preview.allowHtml` | `true` | عرض HTML الخام في المعاينة (السكربتات محظورة دائماً) |
| `markdownRtl.preview.scrollSync` | `true` | مزامنة التمرير مع محرر النص |

## حل المشكلات

**«اختيار المحرر لمقارنة يعرض جانبين»**: هذا هو العرض عندما لا تكون المقارنة في نافذة واحدة مفعّلة. فعّلها بالأمر **Markdown RTL: Enable One-Window Diffs**، ثم أغلق VS Code كلياً وشغّله من جديد.

**«فتحُ مقارنة يفتح ملفاً منسّقاً باسم الملف بدل المقارنة»**: هذا سلوك الإصدار 0.2.0، وأُلغي في 0.3.0. لم تعد الإضافة تستبدل نوافذ المقارنة إلا إذا فعّلتَ `markdownRtl.diff.openDiffsInline`، وحينها تُبقي اسم التبويب.

**«المقارنة مع Git HEAD تُظهر الملف كله مضافاً»**: تعمل المقارنة الآن مع الملفات خارج المستودعات التي فتحتها إضافة Git، عبر الأمر `git` مباشرة، ومع نسخ الملف من commits (`git:`). إن لم يكن الملف ضمن مستودع Git تظهر علامة ⚠ بجانب القائمة.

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
- العرض في نافذة واحدة يعتمد على واجهة مقترحة (انظر «تفعيل المقارنة في نافذة واحدة»). لذلك لا يمكن نشر الإضافة في Marketplace بها، وتُثبَّت من ملف VSIX.

## التطوير

</div>

```bash
npm run watch
```

```bash
npm test
```

<div dir="rtl">

اختبار التكامل داخل VS Code الحقيقي. يُنزّل VS Code تلقائياً وينشئ مستودع Git تجريبياً بإيداعين وتعديلات. على Linux بلا واجهة استخدم `xvfb-run`.
- `MDRTL_PROPOSED=1` يشغّل VS Code مع المقارنة في نافذة واحدة، وبدونه يختبر العرض جنباً إلى جنب.
- `MDRTL_TYPE=1` يفعّل اختبار الكتابة الحقيقية بلوحة المفاتيح (يتطلب `xdotool`).

</div>

```bash
VSCODE_VERSION=1.149.0 xvfb-run -a -s "-screen 0 1600x1000x24" npm run test:vscode
```

```bash
MDRTL_PROPOSED=1 VSCODE_VERSION=1.149.0 xvfb-run -a -s "-screen 0 1600x1000x24" npm run test:vscode
```

<div dir="rtl">

| الملف | الوظيفة |
|---|---|
| `src/editorProvider.ts` | المحرر المنسّق: المزامنة مع المستند، الحفظ، التراجع، عارض المقارنة (نافذة واحدة أو جانبان مقترنان) |
| `src/proposedApi.ts` | أمر تفعيل المقارنة في نافذة واحدة (تعديل argv.json) |
| `src/types/` | تعريف واجهة VS Code المقترحة `customEditorDiffs` |
| `webview-src/editor.ts` | واجهة المحرر: الاتجاه لكل كتلة، مفاتيح الأسهم في RTL، التغييرات وشريط الأدوات |
| `webview-src/editor.css` | تخطيط المحرر، عكس العلامات في RTL، ألوان التغييرات |
| `src/preview.ts` | المعاينة الجانبية ومزامنة التمرير |
| `src/renderer.ts`، `src/diff.ts` | عرض markdown-it والفروقات للمعاينة الجانبية |
| `src/baseline.ts` | نسخة الأساس من Git HEAD أو أي commit أو القرص، وسجلّ commits الملف |
| `src/rtl.ts` | اكتشاف الاتجاه وقراءة الترويسة |
| `src/links.ts` | فتح الروابط من المحرر والمعاينة |

## شكر وتراخيص
المحرر مبني على `@vscode/markdown-editor` من Microsoft (رخصة MIT). قائمة الحزم المضمّنة وتراخيصها في [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

</div>

---

## English summary

An MIT-licensed VS Code extension providing a **WYSIWYG Markdown editor** built on `@vscode/markdown-editor`, the engine behind VS Code 1.149's built-in Markdown Editor, plus:

- **RTL support**: automatic per-block direction by the majority of words (code, links and math ignored), or manual RTL/LTR per file (toolbar, status bar, command, or `dir: rtl` front matter). Table cells follow their table's direction. Markdown markers (`#`, `-`, `>`) and arrow/Home/End keys behave correctly in RTL blocks.
- **A rendered diff viewer** that never hijacks diffs: pick it for any diff with **Reopen Editor With… → Markdown Editor (RTL & Diff)** and the tab keeps its name (e.g. `sample.md (Working Tree)`). With one-window diffs enabled it shows a single rendered view with gutter bars and word highlights (including lists, quotes and tables); otherwise it renders both sides side by side, the original side highlighting what was removed.
  - One-window diffs use VS Code's proposed `customEditorDiffs` API (VS Code 1.149+). Run **Markdown RTL: Enable One-Window Diffs** (it adds `"enable-proposed-api": ["open-source.markdown-rtl-diff"]` to `argv.json`), then quit and restart VS Code.
  - Inside the editor, compare against the other side of the diff, Git HEAD, the saved file, or any commit in the file's history (rename-aware), from the sticky toolbar. **⇆ Text diff** switches back to VS Code's text diff with the same name.
  - `markdownRtl.diff.openDiffsInline` (off by default) reopens Markdown text diffs in this viewer automatically.
- The font, size, line-height and diff-granularity settings apply to the editor as well as the side preview.
- A read-only side preview (markdown-it) is still available. Its diff compares a table row by row and a list item by item, and pairs a changed block with the most alike block of the other version. It also has:
  - **Side by side or inline**, chosen in its toolbar or with `markdownRtl.diff.layout`; *Auto* is side by side when the preview is at least 840 px wide.
  - A **table row whose formatting changed with its words** shown old then new under it, each with its changed words marked, instead of the whole table twice; a paragraph like that marked on both sides.
  - **Formulas** (`$...$`, `$$...$$`, ` ```math `) drawn with KaTeX and **diagrams** (` ```mermaid `) drawn with Mermaid, loaded from the extension only when a file has them.
  - **Raw HTML balanced** in a diff, so an unclosed `<div dir="rtl">` no longer swallows what follows it.
