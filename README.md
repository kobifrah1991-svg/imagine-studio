# Imagine Studio · סקיטדרה מעבדות (Scitedra Labs)

אפליקציית Next.js בעברית (RTL) ליצירת תמונות ווידאו מתיאור טקסט, עם גלריה מקומית (IndexedDB).
האתר החי: [imagine-studio-beqb15.freebuff.site](https://imagine-studio-beqb15.freebuff.site)

## מה יש בפנים

- **תמונות** — יצירה מטקסט בעברית או באנגלית, בחירת יחס תמונה (1:1, 16:9, 9:16 ועוד) ושמירה בגלריה.
- **וידאו AI** — כשמוגדר `AGNES_API_KEY`, קליפ של 4–8 שניות ב-720p עם Agnes Video 2.5 Flash, בלי התחברות ובמכסה משותפת לכל המבקרים (`app/api/video/route.ts`, `lib/free-video.ts`). אחרת, או בבחירת המבקר, דרך Puter.js (`minimax-h3-lite`) בחשבון שלו. Agnes מקבל תמונה רק ככתובת ציבורית, ולכן הפריים הראשון נשמר זמנית באחסון של האתר (`lib/frames.ts`) ונמחק כשהסרטון מוכן.
- **וידאו מונפש** — תמונה שיצרת הופכת לקליפ עם תנועה (canvas + MediaRecorder).
- **מנוע תמונות מהיר** — Cloudflare Workers AI (`@cf/black-forest-labs/flux-1-schnell`) ראשון, עם נפילה חזרה ל-Pollinations החינמי.
- **איכות תמונה** — רגילה, HD, Full HD, 2K או 4K (`lib/quality.ts`). מ-HD ומעלה התמונה נוצרת עם `flux-2-klein-4b` בגודל המבוקש, עד 1920 פיקסלים בצלע (כ-104 נקודות למגה־פיקסל); 2K ו-4K הן הגדלה בדפדפן של תמונת Full HD. אם המנוע לא זמין, נוצרת תמונה באיכות רגילה.
- **תרגום** — פרומפט בעברית מתורגם לאנגלית לכל מבקר ובלי התחברות (`lib/translate.ts`): בשרת דרך Cloudflare Workers AI (אם הוגדר) או Pollinations, ואם המכסה של השרת מלאה, בדפדפן במכסה של המבקר.
- **עריכת קובץ** — מעלים תמונה או סרטון (כפתור, גרירה או הדבקה) וכותבים מה לשנות. ההנחיות הופכות לפרומפט מקצועי באנגלית לפי הקובץ (`lib/edit.ts`). כשמוגדר Cloudflare, תמונה נערכת כברירת מחדל בחינם ובלי התחברות (`app/api/edit/route.ts`, מודל `flux-2-klein-4b`, כ-126 נקודות מתוך 10,000 ביום, משותף לכל המבקרים; המודל מקבל עותק עד 511 פיקסלים). שאר העריכות, או בחירה במנוע "מדויק", דרך Puter בחשבון של המבקר: תמונה עם Nano Banana 2.1 (כ-240 נקודות מתוך 1,000 חינם בחודש), סרטון קיים עם Gemini Omni 1.2 (נדרשת יתרה של כ-4$), או סרטון חדש מהפריים הראשון עם MiniMax (כ-840 נקודות ל-4 שניות).
- **מכסת תמונות** — כשהמכסה החינמית של השרת מלאה, הדפדפן מבקש את התמונה ישירות מ-Pollinations במכסה של המבקר (`lib/generate-client.ts`), תמונה אחת בערך כל 45 שניות.
- **גלריה** — נשמרת בדפדפן (IndexedDB), בלי שרת ובלי מסד נתונים.

## הרצה מקומית

```bash
npm install
npm run dev
```

האפליקציה עולה בכתובת `http://localhost:3000`.

## משתני סביבה (אופציונליים)

האפליקציה עובדת גם בלי שום מפתח. כדי להפעיל את המנוע המהיר או מכסה גדולה יותר, העתיקו את `.env.example` ל-`.env.local` ומלאו:

| משתנה | תפקיד |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | חשבון Cloudflare — מפעיל את FLUX.1 schnell ואת העריכה החינמית (חינם, 10,000 נקודות ביום) |
| `CLOUDFLARE_API_TOKEN` | טוקן API עם הרשאת Workers AI |
| `AGNES_API_KEY` | מפתח מ-platform.agnes-ai.com — מפעיל וידאו AI חינמי. המודל חינמי במבצע לזמן מוגבל; במסלול החינמי Agnes עשויה לאמן מודלים על התוכן |
| `POLLINATIONS_API_KEY` | מפתח Pollinations אופציונלי (בלעדיו משתמשים במכסה החינמית) |

ב-Freebuff Sites משתנים אלה מוגדרים תחת Sites → Secrets. אין להעלות מפתחות לריפו.

## פריסה

- **Freebuff Sites** — `freebuff.open-next.config.ts` ו-`freebuff.wrangler.jsonc` נוצרים על ידי Freebuff Sites. הבנייה משתמשת ב-Next.js 16.4.6 כדי להתאים ל-`@opennextjs/cloudflare` 1.20.12.
- **סקריפטים** — `npm run build`, `npm run typecheck`, `npm run start`.

## מבנה הפרויקט

- `app/page.tsx` — המסך הראשי.
- `app/api/generate/route.ts` — יצירת תמונה (Cloudflare ואז Pollinations).
- `app/api/edit/route.ts` — עריכת תמונה חינמית (Cloudflare).
- `app/api/video/route.ts` — וידאו AI חינמי (Agnes): התחלה, התקדמות והורדה.
- `app/api/status/route.ts` — מידע על המנוע הפעיל.
- `components/` — תיבת הכתיבה, הגלריה והאייקונים.
- `lib/` — קריאות למנוע התמונות, וידאו AI, הנפשה, גלריה ותרגום.
