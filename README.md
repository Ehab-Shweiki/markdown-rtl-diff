<div dir="rtl">

<img src="images/icon.png" width="96" alt="أيقونة الإضافة">

# معاينة Markdown: دعم RTL وعرض الفروقات المنسّق

إضافة مفتوحة المصدر (MIT) لـ VS Code تقدّم معاينة Markdown مبنية على المحرّك نفسه الذي تستخدمه معاينة VS Code المدمجة (**markdown-it**)، مع ميزتين غير موجودتين فيها:

1. **دعم الاتجاه من اليمين إلى اليسار (RTL)، تلقائياً ويدوياً.**
2. **عرض الأسطر المعدّلة مضمّنةً (inline diff) بصيغة Markdown المنسّقة** وليس كنص خام.

![لقطة شاشة](docs/screenshot-diff.png)

## الميزات

### الاتجاه (RTL / LTR)
| الوضع | السلوك |
|---|---|
| **تلقائي** (الافتراضي) | يُحدَّد اتجاه كل فقرة وعنوان وقائمة وجدول وخلية من أول حرف «قوي» فيها، فتظهر الفقرات العربية من اليمين والإنجليزية من اليسار في المستند نفسه. روابط URL والشيفرة لا تؤثر في الحكم. |
| **يمين ← يسار** | فرض RTL على المستند كله. |
| **يسار → يمين** | فرض LTR على المستند كله. |

- كتل الشيفرة تبقى دائماً LTR.
- القوائم والاقتباسات والجداول تنقلب تلقائياً (CSS منطقي: `padding-inline-start`...).
- طرق الضبط اليدوي (بالأولوية):
  1. ترويسة الملف: `dir: rtl` (أو `direction: rtl`).
  2. اختيار يدوي لكل ملف من شريط أدوات المعاينة أو شريط الحالة أو الأمر `Markdown RTL: Set Text Direction…` (يُحفظ لكل ملف في مساحة العمل).
  3. الإعداد العام `markdownRtl.direction`.
- اختصار التبديل السريع: <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>R</kbd>.

### الفروقات المنسّقة
- زر **± التغييرات** في المعاينة أو <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd>.
- المقارنة مع **Git HEAD** (آخر commit) أو مع **الملف المحفوظ** (التعديلات غير المحفوظة فقط).
- يُقسَّم المستند إلى كتل (فقرة، عنوان، قائمة، جدول، شيفرة...) وتُقارن الكتل، ثم تُقارن الكلمات داخل الكتل المعدّلة:
  - الكتل المضافة: خلفية خضراء وشريط جانبي.
  - الكتل المحذوفة: خلفية حمراء ونص مشطوب.
  - الكتل المعدّلة: الكلمات المحذوفة `<del>` والمضافة `<ins>` داخل النص المنسّق نفسه (داخل الخط العريض والروابط والقوائم وكتل الشيفرة).
  - إن كان دمج الكلمات سيكسر بنية Markdown (مثل حذف `**`) أو كانت الكتلة جدولاً، تُعرض الكتلة القديمة مشطوبة ثم الجديدة.
- عدّاد للتغييرات وأزرار للانتقال إلى التغيير السابق/التالي.
- يتحدّث العرض مباشرة أثناء الكتابة، وعند الحفظ وعند الـ commit.

### أخرى
- مزامنة التمرير بين المحرر والمعاينة في الاتجاهين، والنقر المزدوج للانتقال إلى السطر.
- تلوين الشيفرة (highlight.js)، وقوائم المهام، والروابط المرجعية، والصور النسبية، وروابط `#عنوان`.
- واجهة عربية كاملة عند تشغيل VS Code باللغة العربية.
- يتوافق مع السمات الفاتحة والداكنة.

## التثبيت

</div>

```bash
npm install
npm run package
code --install-extension markdown-rtl-diff-0.1.0.vsix
```

<div dir="rtl">

## طرق الفتح
- **معاينة جانبية:** افتح أي ملف `.md` واضغط زر المعاينة في شريط العنوان، أو <kbd>Ctrl</kbd>+<kbd>K</kbd> <kbd>Ctrl</kbd>+<kbd>R</kbd>. تتبع المعاينة المحرر النشط وتزامن التمرير معه.
- **من قائمة «فتح باستخدام»:** انقر بزر الفأرة الأيمن على ملف `.md` واختر **Open With…** (أو من لوحة الأوامر: **Reopen Editor With…**)، ثم اختر **Markdown Preview (RTL & Diff)**.
- **جعلها الطريقة الافتراضية:** من القائمة نفسها اختر **Configure default editor for '*.md'…** ثم اختر الإضافة، فتُفتح ملفات Markdown بها مباشرة. زر **Show Source** في شريط العنوان يفتح النص للتحرير بجانبها.

## التطوير

</div>

```bash
npm run watch
```

```bash
npm test
```

<div dir="rtl">

اختبار التكامل داخل VS Code الحقيقي (يُنزّل VS Code تلقائياً؛ على Linux بلا واجهة استخدم `xvfb-run`):

</div>

```bash
npm run test:vscode
```

<div dir="rtl">

اضغط <kbd>F5</kbd> في VS Code لتشغيل نسخة تجريبية من المحرر مع الإضافة.

| الملف | الوظيفة |
|---|---|
| `src/rtl.ts` | اكتشاف الاتجاه وقراءة الترويسة |
| `src/renderer.ts` | إعداد markdown-it: أرقام الأسطر، الاتجاه لكل كتلة، الشيفرة، الصور |
| `src/diff.ts` | تقسيم الكتل، مقارنة الكتل والكلمات، دمج العلامات وتحويلها إلى `<ins>/<del>` |
| `src/baseline.ts` | جلب نسخة الأساس من إضافة Git المدمجة أو من القرص |
| `src/preview.ts` | نافذة المعاينة، الرسائل، مزامنة التمرير |
| `media/` | سكربت المعاينة وأنماطها |

## الإعدادات

| الإعداد | الافتراضي | الوصف |
|---|---|---|
| `markdownRtl.direction` | `auto` | `auto` / `rtl` / `ltr` |
| `markdownRtl.diff.enabled` | `false` | تفعيل الفروقات عند فتح المعاينة |
| `markdownRtl.diff.baseline` | `git` | `git` / `saved` |
| `markdownRtl.diff.granularity` | `word` | `word` / `block` |
| `markdownRtl.preview.fontFamily` | `""` | نوع الخط |
| `markdownRtl.preview.fontSize` | `14` | حجم الخط |
| `markdownRtl.preview.lineHeight` | `1.6` | ارتفاع السطر |
| `markdownRtl.preview.allowHtml` | `true` | عرض HTML الخام (السكربتات محظورة دائماً عبر CSP) |
| `markdownRtl.preview.scrollSync` | `true` | مزامنة التمرير |

## حل المشكلات

**الخطأ `Could not register service worker: InvalidStateError`** عند فتح أي معاينة (حتى معاينة VS Code المدمجة): سببه ذاكرة مؤقتة تالفة في VS Code نفسه، لا هذه الإضافة. الحل:
1. أغلق VS Code بالكامل (كل النوافذ).
2. احذف مجلد `Service Worker` من مجلد بيانات VS Code:
   - ويندوز: `%APPDATA%\Code\Service Worker`
   - ماك: `~/Library/Application Support/Code/Service Worker`
   - لينكس: `~/.config/Code/Service Worker`
3. أعد تشغيل VS Code.

## ملاحظة حول محرر النص
محرر النص في VS Code نفسه لا يدعم تخطيط RTL (هذا قيد في Monaco)، لذلك تعمل الإضافة على **المعاينة**. أما النص العربي داخل المحرر فيُعرض بخوارزمية Unicode Bidi كالمعتاد.

</div>

---

## English summary

An MIT-licensed VS Code Markdown preview (built on markdown-it, the same engine as VS Code's built-in preview) adding:

- **RTL support**: automatic per-block direction detection, or manual RTL/LTR per file (toolbar, status bar, command, or `dir: rtl` front matter).
- **Rendered inline diff**: shows changes against Git HEAD or the saved file *inside the rendered Markdown*: block-level added/removed, word-level `<ins>/<del>` inside modified blocks, with a safe block-level fallback.
