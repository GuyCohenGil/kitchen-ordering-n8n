<div dir="rtl">

# מבנה Airtable

בסיס מרכזי אחד (Directory) לכל המסעדות, ובסיס נפרד לכל מסעדה. ה-workflows פונים לטבלאות ולשדות לפי שם.

## הבסיס המרכזי (Directory)

### Restaurants

מסעדות במערכת. Code מופיע בקישורים (r=). Base ID הוא הבסיס של המסעדה.

| שדה | סוג |
| --- | --- |
| Code | `singleLineText` |
| Name | `singleLineText` |
| Base ID | `singleLineText` |
| Active | `checkbox` |
| Notes | `multilineText` |
| Phones | `multipleRecordLinks` |

### Phones

כל טלפון שרשאי לכתוב למספר הוואטסאפ, ולאיזו מסעדה הוא שייך. טלפון אחד = מסעדה אחת. השם והתפקיד נמצאים ב-Staff של המסעדה.

| שדה | סוג |
| --- | --- |
| Phone | `singleLineText` |
| Name | `singleLineText` |
| Notes | `multilineText` |
| Restaurant | `multipleRecordLinks` |
| Restaurant Code | `multipleLookupValues` |
| Base ID | `multipleLookupValues` |
| Restaurant Active | `multipleLookupValues` |

### Config

הגדרות של כל המערכת. שורה אחת.

| שדה | סוג |
| --- | --- |
| Name | `singleLineText` |
| WhatsApp Phone Number ID | `singleLineText` |
| Alert Chat ID | `singleLineText` |
| n8n Base URL | `url` |
| Notes | `multilineText` |

### Log

אירועים חריגים במספר המשותף: שולח לא מוכר, הודעה שלא נמסרה, חריגת קצב. בלי תוכן הודעות.

| שדה | סוג |
| --- | --- |
| Event | `singleLineText` |
| Type | `singleSelect` |
| Restaurant | `singleLineText` |
| Detail | `multilineText` |

### Holidays

לוח חגים ישראלי (R5 שלב 0), משותף לכל המסעדות. נטען מ-Hebcal (לוח ישראל) ע"י R5a, upsert לפי Key. אפשר להוסיף ידנית אירוע ארצי (Source = Manual). משמש לחיזוי ביקוש בלבד.

| שדה | סוג |
| --- | --- |
| Holiday | `singleLineText` |
| Key | `singleLineText` |
| Date | `date` |
| Hebrew | `singleLineText` |
| Title | `singleLineText` |
| Type | `singleSelect` |
| Source | `singleSelect` |
| Notes | `multilineText` |
| Default Impact | `singleSelect` |
| Impact Override | `singleSelect` |
| Impact | `formula` |

## בסיס של מסעדה

### Suppliers

ספקים: ימי הזמנה, ימי אספקה ושעת סגירה.

| שדה | סוג |
| --- | --- |
| Supplier | `singleLineText` |
| Category | `singleSelect` |
| Order Days | `multipleSelects` |
| Lead Days | `number` |
| Cutoff | `singleLineText` |
| Channel | `singleSelect` |
| Contact Phone | `phoneNumber` |
| Contact Email | `email` |
| Active | `checkbox` |
| Items | `multipleRecordLinks` |
| Orders | `multipleRecordLinks` |
| Record ID | `formula` |
| Invoices | `multipleRecordLinks` |
| Tax ID | `singleLineText` |
| Invoice Mode | `singleSelect` |
| Clean Approvals | `number` |
| Proposed Suppliers | `multipleRecordLinks` |
| Price Log | `multipleRecordLinks` |
| Credit Requests | `multipleRecordLinks` |
| Unbilled Days | `number` |

### Items

פריטים: ספק, מקום אחסון, יחידות, צריכה יומית ומלאי ביטחון.

| שדה | סוג |
| --- | --- |
| Item | `singleLineText` |
| Aliases | `multilineText` |
| Storage | `singleSelect` |
| Count Unit | `singleSelect` |
| Pack Name | `singleLineText` |
| Pack Size | `number` |
| Daily Usage | `number` |
| Safety Stock | `number` |
| Sort | `number` |
| Active | `checkbox` |
| Supplier | `multipleRecordLinks` |
| Counts | `multipleRecordLinks` |
| Order Lines | `multipleRecordLinks` |
| Supplier Name | `multipleLookupValues` |
| Supplier ID | `multipleLookupValues` |
| Invoice Lines | `multipleRecordLinks` |
| Last Unit Price | `currency` |
| Last Price Date | `date` |
| Usage Suggestions | `multipleRecordLinks` |
| Usage History | `multipleRecordLinks` |
| Price Mode | `singleSelect` |
| Agreed Price | `currency` |
| Agreed Unit | `singleLineText` |
| Agreed Since | `date` |
| Agreed Until | `date` |
| Range Min | `currency` |
| Range Max | `currency` |
| Current Cost | `currency` |
| Current Cost Date | `date` |
| Price Log | `multipleRecordLinks` |
| Credit Requests | `multipleRecordLinks` |
| Usage per Guest | `number` |
| Qty Tolerance % | `number` |

### Counts

ספירה של פריט ביום. Count Key = תאריך|פריט, כדי שספירה חוזרת תעדכן ולא תכפיל.

| שדה | סוג |
| --- | --- |
| Count | `singleLineText` |
| Date | `date` |
| Qty | `number` |
| Counted By | `singleLineText` |
| Source | `singleSelect` |
| Count Key | `singleLineText` |
| Item | `multipleRecordLinks` |

### Orders

הזמנות לספקים: טיוטה, אישור, נשלח. Order Key = ספק|תאריך, הזמנה אחת לספק ביום.

| שדה | סוג |
| --- | --- |
| Order | `singleLineText` |
| Order Date | `date` |
| Delivery Date | `date` |
| Status | `singleSelect` |
| Message | `multilineText` |
| Not Counted | `multilineText` |
| Order Key | `singleLineText` |
| Token | `singleLineText` |
| Approved By | `singleLineText` |
| Approved At | `dateTime` |
| Sent At | `dateTime` |
| Supplier | `multipleRecordLinks` |
| Order Lines | `multipleRecordLinks` |
| Counted By | `singleLineText` |
| Updated At | `lastModifiedTime` |
| Invoices | `multipleRecordLinks` |

### Order Lines

שורות הזמנה: מחושבות מספירה או ידניות. Line Key = הזמנה|פריט.

| שדה | סוג |
| --- | --- |
| Line | `singleLineText` |
| On Hand | `number` |
| Coverage Days | `number` |
| Suggested Packs | `number` |
| Final Packs | `number` |
| Source | `singleSelect` |
| Reason | `singleSelect` |
| Note | `singleLineText` |
| Line Key | `singleLineText` |
| Order | `multipleRecordLinks` |
| Item | `multipleRecordLinks` |
| Shortage Credits | `multipleRecordLinks` |

### Staff

מי מורשה לשלוח ספירות ולאשר הזמנות. מספר בפורמט 972XXXXXXXXX.

| שדה | סוג |
| --- | --- |
| Name | `singleLineText` |
| Phone | `singleLineText` |
| Role | `singleSelect` |
| Active | `checkbox` |

### Log

אירועים חריגים: שולח לא מוכר, שגיאה, חריגת קצב. בלי תוכן הודעות.

| שדה | סוג |
| --- | --- |
| Event | `singleLineText` |
| Type | `singleSelect` |
| Detail | `multilineText` |

### Invoices

מסמכי ספק שצולמו (חשבונית מס, תעודת משלוח, קבלה). נשלפים אוטומטית, נבדקים, ומאושרים ע"י אדם או אוטומטית לפי רמת האמון בספק. Dedupe Key = ספק|סוג|מספר.

| שדה | סוג |
| --- | --- |
| Invoice | `singleLineText` |
| Doc Type | `singleSelect` |
| Status | `singleSelect` |
| Supplier | `multipleRecordLinks` |
| Supplier Name Read | `singleLineText` |
| Supplier Tax ID Read | `singleLineText` |
| Doc Number | `singleLineText` |
| Doc Date | `date` |
| Subtotal | `currency` |
| VAT | `currency` |
| Total | `currency` |
| Issues | `multilineText` |
| Confidence | `percent` |
| Image | `multipleAttachments` |
| Source | `singleSelect` |
| Sent By | `singleLineText` |
| Received At | `dateTime` |
| Reviewed By | `singleLineText` |
| Reviewed At | `dateTime` |
| Corrected | `checkbox` |
| Exported At | `dateTime` |
| Dedupe Key | `singleLineText` |
| Token | `singleLineText` |
| Raw JSON | `multilineText` |
| Invoice Lines | `multipleRecordLinks` |
| Order | `multipleRecordLinks` |
| Order Name | `multipleLookupValues` |
| Priced At | `dateTime` |
| Price Log | `multipleRecordLinks` |
| Credit Requests | `multipleRecordLinks` |
| Delivery Note Numbers Read | `singleLineText` |
| Covers Delivery Notes | `multipleRecordLinks` |
| Billed By | `multipleRecordLinks` |
| Match Status | `singleSelect` |
| Matched At | `dateTime` |
| Credit Period Read | `singleLineText` |
| Match Issues | `multilineText` |
| Credited Requests | `multipleRecordLinks` |

### Invoice Lines

שורות שנקראו מהמסמך. שורה לכל שורה במסמך.

| שדה | סוג |
| --- | --- |
| Line | `singleLineText` |
| Invoice | `multipleRecordLinks` |
| Item | `multipleRecordLinks` |
| Line No | `number` |
| Description Read | `singleLineText` |
| Item Code Read | `singleLineText` |
| Qty | `number` |
| Unit | `singleLineText` |
| Unit Price | `currency` |
| Discount % | `percent` |
| Line Total | `currency` |
| Last Unit Price | `currency` |
| Price Change | `percent` |
| Issue | `multipleSelects` |
| Line Key | `singleLineText` |
| Ordered | `singleLineText` |
| Price Log | `multipleRecordLinks` |
| Received Qty | `number` |
| Door Note | `singleLineText` |
| Delivered Qty | `number` |
| Billed vs Delivered | `number` |

### Settings

הגדרות העסק. שורה אחת בלבד. כל ה-workflows קוראים מכאן במקום ערכים קבועים בקוד.

| שדה | סוג |
| --- | --- |
| Business Name | `singleLineText` |
| WhatsApp Phone Number ID | `singleLineText` |
| Alert Chat ID | `singleLineText` |
| VAT Rate | `percent` |
| n8n Base URL | `url` |
| Notes | `multilineText` |
| Price Token | `singleLineText` |
| Price Tolerance % | `number` |
| Demand Mode | `singleSelect` |
| Events Source URL | `url` |
| Venue Capacity | `number` |
| Default Guests % | `number` |
| Prep Lead Days | `number` |
| Guests Token | `singleLineText` |
| Produce Tolerance % | `number` |
| Unbilled Days | `number` |
| Missing Note Time | `singleLineText` |

### Usage Suggestions

הצעות לעדכון Daily Usage מתוך ספירות ותעודות משלוח (R3). שום דבר לא משתנה ב-Items בלי אישור.

| שדה | סוג |
| --- | --- |
| Suggestion | `singleLineText` |
| Item | `multipleRecordLinks` |
| Current | `number` |
| Measured | `number` |
| Change % | `number` |
| Days | `number` |
| Pairs | `number` |
| Received | `number` |
| Period | `singleLineText` |
| Note | `multilineText` |
| Status | `singleSelect` |
| Run Date | `date` |
| Key | `singleLineText` |
| Token | `singleLineText` |
| Reviewed By | `singleLineText` |
| Reviewed At | `dateTime` |
| Field | `singleSelect` |

### Onboarding Batches

קליטת קטלוג (R4): העלאה מרוכזת של חודש מסמכי ספק. שורה לכל העלאה. שום ספק או פריט לא נוצר בלי אישור בדף.

| שדה | סוג |
| --- | --- |
| Batch | `singleLineText` |
| Status | `singleSelect` |
| Token | `singleLineText` |
| Files | `number` |
| Docs Read | `number` |
| Docs Skipped | `number` |
| Period | `singleLineText` |
| Notes | `multilineText` |
| Uploaded By | `singleLineText` |
| Created At | `dateTime` |
| Approved By | `singleLineText` |
| Approved At | `dateTime` |
| Onboarding Docs | `multipleRecordLinks` |
| Proposed Suppliers | `multipleRecordLinks` |

### Onboarding Docs

מסמך שנקרא בקליטת קטלוג (R4a). לא נכנס ל-Invoices, לייצוא או לחישוב הצריכה.

| שדה | סוג |
| --- | --- |
| Doc | `singleLineText` |
| Batch | `multipleRecordLinks` |
| Status | `singleSelect` |
| File Name | `singleLineText` |
| Doc Type | `singleLineText` |
| Supplier Name Read | `singleLineText` |
| Supplier Tax ID Read | `singleLineText` |
| Doc Number | `singleLineText` |
| Doc Date | `date` |
| Lines | `number` |
| Raw JSON | `multilineText` |
| Note | `multilineText` |
| Image | `multipleAttachments` |

### Proposed Suppliers

הצעת קטלוג לספק אחד מתוך העלאה (R4b): פרטי הספק והפריטים שלו כ-JSON. דף האישור (R4c) קורא מכאן ויוצר Suppliers ו-Items רק באישור.

| שדה | סוג |
| --- | --- |
| Proposal | `singleLineText` |
| Batch | `multipleRecordLinks` |
| Supplier Key | `singleLineText` |
| Supplier Name | `singleLineText` |
| Tax ID | `singleLineText` |
| Existing Supplier | `multipleRecordLinks` |
| Items Count | `number` |
| Catalog JSON | `multilineText` |
| Status | `singleSelect` |
| Created Supplier | `multipleRecordLinks` |

### Usage History

היסטוריית צריכה (R5 שלב 0): שורה לכל זוג ספירות רצופות של פריט. צריכה = ספירה קודמת + התקבל − ספירה נוכחית. נכתב ע"י R5b, upsert לפי Key, כך שתעודה שאושרה באיחור מעדכנת את השורה. הבסיס לחיזוי ביקוש. לא משפיע על הזמנות.

| שדה | סוג |
| --- | --- |
| Interval | `singleLineText` |
| Key | `singleLineText` |
| Item | `multipleRecordLinks` |
| From | `date` |
| To | `date` |
| Days | `number` |
| Open Qty | `number` |
| Received | `number` |
| Close Qty | `number` |
| Used | `number` |
| Unit | `singleLineText` |
| Planned Daily Usage | `number` |
| Quality | `singleSelect` |
| Note | `multilineText` |
| Run Date | `date` |
| Daily Rate | `formula` |
| Holiday Days | `number` |
| Closed Days | `number` |

### Price Log

בקרת מחירים (R6a): שורה לכל מחיר שנבדק, ₪ ליחידת ספירה לפני מע"מ ואחרי הנחה. Key = ספק|הזמנה|פריט כשהמסמך מקושר להזמנה (חשבונית גוברת על תעודת משלוח), אחרת line|lineId. Decision = Pending מחכה להחלטה בדף R6b.

| שדה | סוג |
| --- | --- |
| Key | `singleLineText` |
| Item | `multipleRecordLinks` |
| Supplier | `multipleRecordLinks` |
| Invoice | `multipleRecordLinks` |
| Invoice Line | `multipleRecordLinks` |
| Doc Date | `date` |
| Doc Type | `singleLineText` |
| Qty | `number` |
| Unit Read | `singleLineText` |
| Factor | `number` |
| Paid | `currency` |
| Reference Type | `singleSelect` |
| Reference | `currency` |
| Range Min | `currency` |
| Range Max | `currency` |
| Diff % | `number` |
| Status | `singleSelect` |
| Decision | `singleSelect` |
| Monthly Impact | `currency` |
| Note | `multilineText` |
| Decided By | `singleLineText` |
| Decided At | `dateTime` |
| Run At | `dateTime` |
| Credit Requests | `multipleRecordLinks` |

### Credit Requests

זיכויים לבקש מספקים (R6). Key = Key של Price Log. נפתח אוטומטית על חיוב מעל מחיר מוסכם (Above Agreed), או ידנית בדף R6b ("לבקש זיכוי"). המערכת לא שולחת לספק: הדף מכין נוסח ופותח WhatsApp או מייל.

| שדה | סוג |
| --- | --- |
| Key | `singleLineText` |
| Supplier | `multipleRecordLinks` |
| Item | `multipleRecordLinks` |
| Invoice | `multipleRecordLinks` |
| Price Log | `multipleRecordLinks` |
| Qty | `number` |
| Paid | `currency` |
| Expected | `currency` |
| Amount | `currency` |
| Reason | `singleSelect` |
| Status | `singleSelect` |
| Requested At | `dateTime` |
| Closed At | `dateTime` |
| Note | `multilineText` |
| Order Line | `multipleRecordLinks` |
| Credit Note | `multipleRecordLinks` |
| Credited Qty | `number` |
| Doc Date | `date` |

### Events

מצב Events (R5e): לוח ההופעות. R5e1 מסנכרן מהאתר כל יום (create/update לפי Key, הופעה שירדה = Removed), השף ממלא Expected Guests ו-Actual Guests בדף R5e2. אירוע ידני: Source = Manual, Key ריק, לא מוסר לעולם.

| שדה | סוג |
| --- | --- |
| Event | `singleLineText` |
| Key | `singleLineText` |
| Date | `date` |
| Time | `singleLineText` |
| Title | `singleLineText` |
| URL | `url` |
| Site Status | `singleSelect` |
| Source | `singleSelect` |
| Expected Guests | `number` |
| Actual Guests | `number` |
| Updated By | `singleLineText` |
| Updated At | `dateTime` |
| Last Seen At | `dateTime` |
| Note | `multilineText` |

</div>
