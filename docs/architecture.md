<div dir="rtl">

# ארכיטקטורה

## ספירה והזמנה

</div>

```mermaid
flowchart LR
  A[WhatsApp count] --> R1a[R1a Intake]
  R1a -->|phone to restaurant| D[(Directory)]
  R1a --> R1b[R1b Plan orders]
  E[(Events: expected guests)] --> R1b
  R1b --> O[(Draft orders)]
  O --> R1c[R1c Phone page]
  R1c -->|person approves| S[Orderer sends to supplier]
```

<div dir="rtl">

## מסמכי ספק, זיכויים ומחירים

</div>

```mermaid
flowchart LR
  P[Photo or PDF] --> R2a[R2a Claude reads, code checks]
  R2a -->|clean and trusted supplier| R2d[R2d Match]
  R2a -->|anything else| R2c[R2c Person reviews]
  R2c --> R2d
  R2d -->|shortage or overbilled| C[(Credit requests)]
  R2d --> R6a[R6a Price check]
  R6a -->|above agreed price| C
  R6a --> R6b[R6b Price page]
  C --> R6b
  R6a --> R6c[R6c Weekly summary]
```

<div dir="rtl">

## למידה והקמה

</div>

```mermaid
flowchart LR
  U[Month of documents] --> R4a[R4a Upload] --> R4b[R4b Propose catalog] --> R4c[R4c Person approves] --> I[(Suppliers and items)]
  N[(Counts and deliveries)] --> R3a[R3a Suggest usage] --> R3b[R3b Person approves] --> I
  N --> R5b[R5b Usage history]
  H[R5a Holidays] --> R5b
  W[Venue site] --> R5e1[R5e1 Show calendar] --> G[(Events)]
  R5e2[R5e2 Chef enters guests] --> G
```

<div dir="rtl">

## כמה מסעדות על מערכת אחת

- בסיס Directory מרכזי מחזיק את רשימת המסעדות, הטלפונים, ההגדרות המשותפות ולוח החגים.
- R1a מזהה את המסעדה לפי הטלפון של השולח, ומעביר הלאה את מזהה הבסיס שלה.
- כל קישור לדף כולל קוד מסעדה וטוקן. קוד או טוקן לא מוכרים נדחים, ואין נפילה לבסיס אחר.

## מספור

- מספר זהה פירושו אותו חלק במערכת, והאות היא השלב: R2a קורא, R2c בודק, R2d משווה.
- R7, עלות מנה, מתוכנן ולא נמצא כאן.

</div>
