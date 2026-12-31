# Kitchen Ordering & Supplier Control

[עברית](README.md)

Kitchen staff count stock in a WhatsApp message. The system works out what to order from each supplier, and the orderer approves it on a phone. When goods arrive, staff photograph the delivery note. The system reads it, compares it to the order and the agreed price, and opens a credit request when something doesn't match.

Built for a pilot at a live-music venue, where kitchen load follows the show calendar rather than the days of the week.

**18 n8n workflows · Airtable · Claude · WhatsApp Cloud API · Telegram**

> **Status:** pilot. The system is built and tested on test data, and is not yet running in a live kitchen. All names, prices and quantities in this repo are made up. The product interface is in Hebrew.

| Order approval | Expected guests | Price control |
| --- | --- | --- |
| ![Order approval page](docs/img/orders.png) | ![Expected guests page](docs/img/guests.png) | ![Price page](docs/img/prices.png) |

## Why I built it

I worked in restaurants for 20 years. Orders are written at the end of a shift, with pen and paper, by feel. Shortages show up in the morning, and price increases show up at the end of the month, if at all. The system starts from what a kitchen already does, counting stock and receiving deliveries, and adds only an approval on the phone.

## What it does

| Part | Workflows | What happens |
| --- | --- | --- |
| Count and order | R1a, R1b, R1c | A free-text count becomes one draft order per supplier. The orderer edits, approves and sends it |
| Supplier documents | R2a, R2c, R2d | Claude reads a photo of an invoice, delivery note or credit note. Code re-checks every number. Notes are matched to invoices, and shortages become credit requests |
| Measured usage | R3a, R3b, R5b | Real usage is measured from counts and deliveries. Changes are suggested to a person, never applied automatically |
| Client onboarding | R4a, R4b, R4c | Upload a month of supplier documents and get a proposed catalog of suppliers and items to approve |
| Shows and holidays | R5a, R5e1, R5e2 | The show calendar syncs from the venue's site, the chef enters expected guests, and orders use consumption per guest |
| Price control | R6a, R6b, R6c | Every price is checked against an agreed price, a range or a median, with a weekly summary of increases and credits |

Full flow: [docs/architecture.md](docs/architecture.md) (Hebrew). Tables: [docs/airtable-schema.md](docs/airtable-schema.md).

## Design decisions

- **The model reads, code decides.** Claude only transcribes what is printed. Totals, VAT, tax-ID check digits, duplicates and the comparison to the order are checked in code. Anything that doesn't add up goes to a person.
- **A person approves.** Nothing is sent to a supplier automatically. Moving a supplier to automatic document approval is a person's decision, suggested after 10 clean approvals in a row.
- **No guessing.** A mismatched unit is refused with an explanation. A show without a guest estimate uses an assumption, and the message says so.
- **Failures don't erase data.** If the show calendar can't be read, no show is marked as removed. If Claude can't read a document, a record is still created for review.
- **Client separation.** One shared WhatsApp number, and a separate Airtable base per restaurant. An unknown restaurant code stops the run.

## Tests

25 tests run the actual node code outside n8n, with mocked upstream nodes. They need Node 20 or later and have no dependencies.

```bash
npm test
```

## Author

Guy Cohen Gil, automation and AI for food businesses: [guycohengil.com](https://guycohengil.com). Developed with Claude and Claude Code.

© 2026 Guy Cohen Gil. All rights reserved. The code is published for viewing as a portfolio project.
