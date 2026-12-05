# سجل التغييرات / Changelog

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
