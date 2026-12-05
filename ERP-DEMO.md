# ERP overhaul verification

## Staging environments

The existing restaurant deployment and Firebase project remain separate from this ERP demo. The hosted demo uses its own Firebase project and Vercel project. Its /demo page links to the shared Table 14 guest QR and the protected staff portals. Demo accounts use separate role passwords and are provisioned only in the demo database. The customer checkout accepts a valid-format mobile number for transaction association. The seeded customers have synthetic contact identifiers and no deliverable contact channels.

[Hosted ERP demo](https://tasty-terrace-erp-demo.vercel.app/demo) · [Existing restaurant site](https://tasty-terrace.vercel.app/)

### Local seed and test

```powershell
firebase.cmd emulators:start --only firestore --project demo-tasty-erp
```

In another shell:

```powershell
npm.cmd ci
$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'
$env:GCLOUD_PROJECT = 'demo-tasty-erp'
$env:PROFILE_SECRET = 'local-test-profile-secret-over-32-characters'
$env:DEMO_SEED_SECRET = 'local-test-qr-secret-over-32-characters'
$env:DEMO_STAFF_PASSWORD = Read-Host 'Demo staff password (14+ characters)' -MaskInput
$env:PORT = '3092'
$env:RESTAURANT_URL = 'http://localhost:3092'
node scripts/seed-erp-demo.js
$env:DEMO_TABLE_URL = (Get-Content demo-output/table-14-url.txt -Raw).Trim()
node dev.js
```

Use a fresh demo project for independent test runs. The standard seed is idempotent once finished. The seed accepts `--reset` when `DEMO_RESET_CONFIRM` exactly matches the selected demo project and the database contains a demo marker. This deletes the demo operational collections and reseeds them. Stop demo traffic first and review the Firebase daily quotas. The command refuses the restaurant production Firebase project. Use the canonical HTTPS site origin for a hosted QR code.

Run `npm.cmd test` for the unit suite. Run `scripts/erp-browser-check.py` with Python Playwright and Microsoft Edge installed, `TASTY_QA_PASSWORD` set to the shared **local-only** seed password, and `TASTY_QA_URL` and `DEMO_OUTPUT_DIR` if paths differ from the defaults. Use synthetic input only. Browser tests create orders, advance states, modify a demonstration table, and record sample payments. The separately documented `scripts/staging-check.js` covers transactional edge cases against the minimal test fixture.

### Hosting

Link an isolated Vercel project to the demo build. Set FIREBASE_SERVICE_ACCOUNT to an authorized dedicated demo service account secret. Configure PROFILE_SECRET, RESTAURANT_URL and DEMO_TABLE_URL for that environment. Deploy the existing closed Firestore rules to the demo Firebase project. Demo-table discovery responds only when the app is using an explicitly named demo project. Keep the real restaurant project and its secrets in their own Vercel project. The existing README describes backups and recovery. Firestore Standard's free quota is 50,000 reads and 20,000 writes per day for an eligible database. A fresh seed uses about 17,400 document writes. Vercel lists commercial Pro hosting from USD 20/month plus usage and taxes. [Firestore pricing](https://firebase.google.com/docs/firestore/pricing) · [Vercel pricing](https://vercel.com/pricing)

## Requirements checklist

| Requirement | Status |
| --- | --- |
| Petpooja workflow research and original interface | Reviewed official QR ordering, kitchen and inventory workflows. Implemented a compact guest menu and staff workspace. |
| Separate database-backed demo | Seeded one branch, 25 tables, 12 categories, 101 dishes, 100 ingredients, 250 synthetic customers, 1,500 paid historical orders, 15 active orders, 12 suppliers, 60 receipts, 15 staff, 150 feedback records, 30 demo coupons, and recipe-linked movements and loyalty ledgers. |
| Full catalog imagery, variants, add-ons and option-level pricing | Open. Hero photography is included. Per-item imagery and the option engine remain pending. |
| Mobile QR, checkout, tracking, additional orders, service requests and games | Implemented. Name entry can be reused in the same guest tab and active dining session. Verified phone ownership and secure profile recovery remain open. |
| Admin navigation, table management, QR and menu settings | Implemented for the available operational modules. Bulk QR packs, multi-branch management and complete historical order administration remain open. |
| POS and billing | Table order entry, manual cash/UPI/card recording, printable receipt and recorded-sales CSV. GST invoicing, split and combined billing, refunds and gateway settlement remain open. |
| Kitchen and waiter | Ticket lanes, preparation estimates, item readiness, optional audio, service requests and order handoff. Polls the shared backend rather than using push subscriptions. |
| Purchasing and inventory | Supplier create/edit, purchase receiving with receipt idempotency, recipe reservation and consumption, low-stock metrics and stock movements. Transfers, expiry, valuation reports and a formal wastage workflow remain open. |
| CRM and loyalty | Paginated name search, order histories, spending, visits, frequently ordered dishes, points and owner-configurable next-visit offers. Marketing integrations, segmentation, several requested campaign types and explicit point redemption remain open. |
| Analytics and financial reports | Date presets, recorded revenue and prior-period comparison, order values, active tables, kitchen timings, received payments, top dishes, costs for costed orders, and low stock. Advanced tax, expenses, payment reconciliation and profitability drill-downs remain open. |
| Authentication, privacy and transaction controls | Individual staff credentials, role checks, rate limiting, expiring sessions, QR validation, hashed tracking credentials, transactional inventory and payment, and restricted profile views. Production security review and an external guest identity integration remain open. |
| Visual QA and lifecycle QA | Responsive screenshots at 390, 768, 1280 and 1920 px and multi-context Chromium testing against the isolated emulator. See the session report for the exact passing scenarios. Physical QR scanning and acceptance tests for open functionality remain outstanding. |

## Research sources

- [Petpooja QR ordering](https://www.petpooja.com/poss/scan-and-order)
- [Petpooja kitchen display](https://www.petpooja.com/poss/kitchen-display-system)
- [Petpooja recipe and inventory workflows](https://www.petpooja.com/poss/restaurant-inventory-management-software)

## Test results

- Vercel built and deployed the ERP demo on the isolated project. Its public menu returned 101 dishes and its unauthenticated staff API returned HTTP 401.
- Chromium passed the hosted lifecycle with independent guest, admin, kitchen, waiter, and cashier sessions. It covered QR entry to Table 14, checkout, kitchen estimates and transitions, recipe consumption, customer tracking, a game, manual UPI recording, feedback, CRM spending, next-visit offer claim, and redemption at a new table. It also verified that another browser could not open the guest's private order.
- Browser runs captured the guest menu, admin overview, and kitchen, cashier, and waiter portals at 390, 768, 1280, and 1920 px. The visual review reduced heading size and fixed the mobile category strip.
- The emulator passed concurrent orders competing for the last portion, checkout and payment retries, cancellation races, stale session rejection, table reset, unauthorized actions, duplicate purchase receipt handling, POS price checks, and item readiness updates.
- The seed audit reconciled 1,500 payment totals, ingredient balances and reservations, and customer points against the loyalty ledger. Three unit tests and JavaScript syntax checks passed.
