# The Tasty Terrace

QR ordering and staff operations. The guest menu, cart, tracking and games use the same Firestore database as the admin, kitchen, cashier and waiter portals. The customer can browse without an account. The sample catalog belongs to the emulator.

## Development and acceptance testing

Start a fresh Firestore emulator in the repository.

```powershell
npm.cmd ci
firebase.cmd emulators:start --only firestore --project demo-tasty-staging
```

In a second PowerShell terminal:

```powershell
$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'
$env:GCLOUD_PROJECT = 'demo-tasty-staging'
$env:PROFILE_SECRET = 'local-staging-only-random-32-char-secret'
$env:PORT = '3090'
node scripts/seed.js
node dev.js
```

Open http://localhost:3090. After creating staff accounts and signing in at /admin/login, create Table 14 and download its PNG. Open its dining session from Admin or Waiter and scan the QR from a device that can reach the configured URL. With a phone, set RESTAURANT_URL to the local machine's reachable address before starting the server.

Run `npm.cmd test` for unit tests. On a fresh emulator, provision users named owner, kitchen, waiter and cashier with corresponding roles and a common emulator-only test password. Export that value in TEST_STAFF_PASSWORD and run `node scripts/staging-check.js` against the app on port 3090. The acceptance test mutates demo data and requires the localhost emulator. Set TEST_TABLE to an unused table number for a repeat run and TEST_RESTAURANT_URL when using a different port.

## Create the first administrator

Use an operator identity that can write Firestore. In the emulator, use the emulator variables above. In a deployed environment, use local Application Default Credentials for the target project or supply an authorized service account document through FIREBASE_SERVICE_ACCOUNT using your secret manager. Confirm GCLOUD_PROJECT selects the intended database. The provisioning command takes the password through stdin.

```powershell
(Read-Host 'New staff password' -MaskInput) | node scripts/staff.js terrace-owner owner
```

Use PowerShell 7 for MaskInput. Sign in as terrace-owner at /admin/login. Other supported roles are manager, kitchen, cashier and waiter. Re-run the command with the same username and role to reset its password and revoke its existing sessions. Initial setup and password reset use this operator command.

## Operations and data

- Table QR codes use random tokens and server-side hashes. Owners and managers create or rotate the QR. A table needs an open session, four hours by default. A session cannot be replaced while it has unsettled orders. Legacy tables and orders keep their existing identifiers during rollout.
- Checkout snapshots trusted menu prices and reserves ingredient quantities in one transaction. Preparation converts reservations into consumption. Cancellation before preparation releases a reservation. Legacy tickets created before reservations use their original stock accounting. Historical prices and order history remain in Firestore.
- Staff actions are authorized on the server. Kitchen sets an estimate and moves the order through preparation. Waiter resolves service requests and marks orders served. Cashier records confirmed manual cash, UPI or card payments. A payment transition records the amount once. Waiter and cashier screens update by polling.
- Customer numbers use the existing Indian mobile validation and private profile ID. Personal history and registered names are withheld until a phone ownership flow is available. No promotional consent is inferred.
- This release adds fields and collections without deleting or rewriting existing documents. Existing Firestore rules block direct client traffic. Before rollout, retain the prior Vercel release and take a Firestore export if managed export is enabled for the project. Restore exports into a separate database or project and validate order and stock totals before switching traffic. Managed backups and restores require billing. Reconcile any orders created after a backup before restoring service.

## Deployment

Use an isolated Firebase project for a Vercel preview, or the emulator for local acceptance testing. Add deployment variables through Vercel's environment settings.

| Variable | Purpose |
| --- | --- |
| FIREBASE_SERVICE_ACCOUNT | Firebase Admin service account JSON scoped to the correct project and environment |
| PROFILE_SECRET | Stable random secret of at least 32 characters for customer IDs and order tracking |
| DINING_SESSION_MINUTES | Optional session lifetime from 15 to 720 minutes |
| RESTAURANT_URL | Canonical HTTPS URL used for generated table QR codes |
| INSTAGRAM_URL, FACEBOOK_URL, YOUTUBE_URL, GOOGLE_REVIEW_URL | Optional official links |

Deploy Firestore rules with `firebase.cmd deploy --only firestore:rules --project PROJECT_ID`. Test the matching build on staging, then promote through the normal Vercel deployment workflow. Re-run the billing and stock reconciliation scenario against the selected staging database before production promotion.

## Cost and scope

Firestore Standard includes 50,000 reads and 20,000 writes per day and 1 GiB of storage for one eligible database. Polling uses a read per returned document per poll. For example, four monitors each reading ten documents every five seconds for eight hours would use about 230,400 reads, before guest traffic or reporting. Measure the number of documents returned per poll before commercial rollout. Vercel lists Pro from USD 20/month before usage and tax. Hobby is restricted to personal, non-commercial use. See the [Firestore pricing guide](https://firebase.google.com/docs/firestore/pricing) and [Vercel pricing](https://vercel.com/pricing).

This slice includes single-order manual payments, a printable receipt view, PNG QR downloads, date-filtered recorded sales CSV, five games, and basic menu and ingredient editing. Outstanding items include secure guest verification, loyalty and campaigns, full CRM, live push updates, purchase and supplier workflows, GST invoices, split payments and refunds, a complete order book, bulk QR print packs, advanced reports, and physical QR scanning on customer devices.


## Verification report

Three unit tests, JavaScript syntax checks, and the isolated Firestore acceptance script passed. Chromium at a 390 px mobile viewport passed staff login, opening a QR session, menu and cart, Indian phone validation, order placement, kitchen status polling, a game, and recovery after refresh. The acceptance script also exercised payment, feedback, sales reporting, cancellation concurrency, and expired dining session access. Production deployment and a physical-device QR scan remain pending.
