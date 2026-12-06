# سجل التغييرات / Changelog

## 0.3.0

- **عارض مقارنة لا يستولي على المقارنات:** لم تعد الإضافة تستبدل نوافذ المقارنة النصية بملف منسّق باسم الملف. تختار المحرر لأي مقارنة من **Reopen Editor With…** فيبقى **اسم التبويب كما هو**، ويمكن اختيار أي عارض آخر.
  - **في نافذة واحدة** عبر واجهة VS Code المقترحة `customEditorDiffs`. يفعّلها الأمر الجديد **Enable One-Window Diffs**، الذي يضيف الإضافة إلى `enable-proposed-api` في `argv.json` ويحافظ على تعليقاته، ثم يلزم إعادة تشغيل VS Code.
  - **بدون التفعيل** يُربط الجانبان اللذان يُنشئهما VS Code: الأيمن يعرض التغييرات مضمّنة، والأيسر (**Original**) يُبرز ما حُذف. كان الجانبان قبل ذلك بلا مقارنة.
  - زر **⇆ Text diff** يعيد المقارنة نفسها إلى المحرر النصي باسمها نفسه.
  - `markdownRtl.diff.openDiffsInline` أصبح معطّلاً افتراضياً. عند تفعيله تُعاد فتح المقارنات النصية في هذا المحرر مع الإبقاء على اسم التبويب.
- **إصلاح المقارنة مع Git HEAD:**
  - تعمل لملفات المستودعات التي لم تفتحها إضافة Git، عبر الأمر `git` مباشرة؛
  - تعمل لنسخ الملف من commits (`git:`)؛
  - تظهر علامة ⚠ عند عدم توفّر git.
- **قائمة commits الملف** (السابقة واللاحقة، مع تتبّع إعادة التسمية) في قائمة «المقارنة مع» وفي أمر **Compare Changes Against…**، مع تعليم النسخة الحالية والجهة الأخرى.
- **الاتجاه التلقائي بأغلبية الكلمات** في كل فقرة وعنوان وعنصر قائمة وخلية، بدلاً من أول حرف. العناوين العربية التي تبدأ بكلمة إنجليزية تبقى من اليمين، ولا تُحتسب الشيفرة والروابط والمعادلات.
- **الجداول:** في الوضع التلقائي ووضع RTL تُحاذى الخلايا وفق اتجاه الجدول، في المحرر والمعاينة. في الخلية المعدّلة تظهر الكلمات المحذوفة وحدها مشطوبة.
- **شريط الأدوات ثابت** أعلى المحرر أثناء التمرير، فيبقى زرّا ↑ ↓ في المتناول.
- **الإعدادات القديمة تعمل في المحرر:**
  - `markdownRtl.preview.fontFamily` و`fontSize` و`lineHeight`؛
  - `markdownRtl.diff.granularity` (القيمة `block` تعرض أشرطة الهامش فقط).

---

- **A diff viewer that doesn't hijack diffs:** Markdown text diffs are no longer replaced by a file tab. Pick **Markdown Editor (RTL & Diff)** for any diff via **Reopen Editor With…** and the tab keeps its name; other viewers stay available.
  - One window via VS Code's proposed `customEditorDiffs` API, enabled by the new **Enable One-Window Diffs** command (adds the extension to `enable-proposed-api` in `argv.json`, keeping comments; restart required).
  - Without it, the two side-by-side panes VS Code creates are paired: the right side shows inline changes and the left (**Original**) highlights removals. They used to show no comparison.
  - **⇆ Text diff** reopens the same diff in the text diff editor with the same name.
  - `markdownRtl.diff.openDiffsInline` now defaults to off; when on, it reopens text diffs in this viewer keeping the tab name.
- **Fixed "vs Git HEAD":** it works for repositories the Git extension hasn't opened (falls back to the `git` CLI) and for `git:` versions of a file, and shows ⚠ when git is unavailable.
- **The file's commit history** (older and newer, rename-aware) in the "Compare against" list and the **Compare Changes Against…** command, with the current version and the other side marked.
- **Auto direction by majority of words** per paragraph, heading, list item and cell (code, links and math ignored), so Arabic headings starting with an English word stay RTL.
- **Tables:** cells follow the table's direction in auto/RTL modes (editor and preview), and modified cells show only the deleted words struck through.
- **Sticky toolbar** so ↑/↓ stay reachable while scrolling.
- **Existing settings now apply to the editor:** font family, size, line height, and `diff.granularity` (`block` shows gutter bars only).

## 0.2.0

- **محرر Markdown منسّق قابل للتحرير (WYSIWYG)** مبني على `@vscode/markdown-editor`، محرّك محرر Markdown المدمج في VS Code، بدلاً من العرض للقراءة فقط. يظهر باسم **Markdown Editor (RTL & Diff)** في «Open With…».
- **التغييرات في نافذة واحدة:** مقارنات ملفات Markdown من Source Control وTimeline و«Open Changes» والمقارنة مع commit سابق تُفتح في تبويب واحد منسّق، مع أشرطة ملوّنة في الهامش وإبراز للكلمات بدلاً من نافذتين جنباً إلى جنب. يمكن إيقاف ذلك بالإعداد `markdownRtl.diff.openDiffsInline`، وزر **⇆ Text diff** يفتح المقارنة النصية عند الحاجة.
- <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd> من محرر النص يعيد فتح الملف في المحرر المنسّق في العمود نفسه، بدلاً من فتح معاينة بجانبه.
- دعم RTL داخل المحرر:
  - اتجاه لكل كتلة؛
  - علامات `#` و`-` و`>` و`1.` في الهامش الأيمن للكتل العربية؛
  - الأسهم وHome/End تعمل منطقياً في الأسطر العربية؛
  - الجداول تُحاذى وفق اتجاهها.
- التغييرات داخل القوائم والاقتباسات والجداول تُعلَّم وتُعدّ ويمكن التنقل إليها. في الجداول تظهر القيمة القديمة مشطوبة داخل الخلية نفسها.
- إصلاح انزياح إبراز الكلمات بعد تحميل الخطوط أو تغيير الاتجاه.
- الأمر **Open Changes Inline (Rendered)** في قائمة Source Control.
- ملف `THIRD_PARTY_NOTICES.md` بتراخيص الحزم المضمّنة.

---

- **Editable WYSIWYG Markdown editor** built on `@vscode/markdown-editor` (the engine of VS Code's built-in Markdown Editor), listed as **Markdown Editor (RTL & Diff)** in Open With….
- **Diffs in one window:** Markdown diffs from Source Control, Timeline, Open Changes and previous-commit comparisons open as a single rendered tab with gutter bars and word highlights instead of a side-by-side text diff. Opt out with `markdownRtl.diff.openDiffsInline`; the **⇆ Text diff** button opens the text diff on demand.
- <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd> from the text editor reopens the file in the rendered editor in the same column (no side preview).
- RTL inside the editor: per-block direction, Markdown markers in the right gutter for RTL blocks, logical arrow/Home/End keys, tables aligned by their own direction.
- Changes inside lists, quotes and tables are marked, counted and navigable; modified table cells show the old value struck through in place.
- Fixed word highlights drifting after fonts load or the direction changes.
- **Open Changes Inline (Rendered)** in the Source Control context menu.
- `THIRD_PARTY_NOTICES.md` with the licenses of bundled packages.

## 0.1.1

- أيقونة للإضافة (MD | RTL) وأيقونة مطابقة لتبويب المعاينة.
- الإضافة تظهر الآن في قائمة **Open With… / Reopen Editor With…** لملفات Markdown، ويمكن جعلها الطريقة الافتراضية لفتحها.
- زر **Show Source** يفتح نص الملف بجانب العرض.
- شريط أدوات المعاينة أوضح قبل تمرير المؤشر عليه.
- اختبار تكامل يعمل داخل VS Code الحقيقي (`npm run test:vscode`).

---

- Extension icon (MD | RTL) and matching preview tab icon.
- Now listed in **Open With… / Reopen Editor With…** for Markdown files, and can be set as the default editor.
- **Show Source** opens the text beside the rendered view.
- Clearer preview toolbar.
- Integration test running inside real VS Code (`npm run test:vscode`).

## 0.1.0

- الإصدار الأول: معاينة Markdown مع دعم RTL تلقائياً ويدوياً، وعرض الفروقات المنسّق.
- First release: Markdown preview with automatic/manual RTL and rendered inline diff.
