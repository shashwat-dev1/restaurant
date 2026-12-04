# The Tasty Terrace

A single-location QR ordering foundation for the guest, kitchen, and counter. The demo catalog and restaurant photo are illustrative. Replace them with the restaurant's menu, recipes, prices, and photography before service.

## UI plan

The guest sees a compact menu with category filters, availability, and a persistent order button. Checkout asks for the mobile number first, looks up the saved name, and prompts for a name for new guests. The tracking screen keeps the ticket and current status visible. Tic-tac-toe and memory match sit on a separate screen so they stay out of the ordering flow.

The service desk groups order actions, ingredient counts, low-stock flags, and an audit trail for stock movements. The production layout should split the desk into a kitchen queue, a waiter view for ready tables, and a cashier view for bills and payments. Keep one obvious next action on each ticket and use plain status labels alongside colour.

## System design

Vercel serves the interface and Node API. Firebase Admin talks to Firestore on the server. Firestore rules close direct browser access. All currency uses integer paise and recipes use integer quantities in the ingredient's base unit. Documents live in menu, tables, customers, orders, inventory, and stockMovements.

Orders confirm only when one transaction validates the active table, current menu prices and stock, snapshots the line items, deducts ingredients, and records the movement. Checkout retries use a request key. The service desk compares the expected prior state inside each transition transaction. Orders progress from placed to accepted, preparing, ready, served, and paid. Cancellation before preparation returns stock. Cancellation after preparation keeps stock consumed. The payment action records counter confirmation. The current total is the configured menu total.

Guest numbers are lookup identifiers. Returning guests see their saved name after phone entry through an active table QR. Treat name lookup as limited disclosure and require a verified identity before exposing CRM, personal order history, or redeemable balances. Current order tracking uses unguessable order IDs stored on the guest browser. Staff access currently uses a shared key. Replace it with Firebase Auth and permission checks for each role before a live launch.

## Local setup

1. Run `npm ci`. Install the Firebase CLI and a supported Java runtime for its emulator.
2. Run `firebase emulators:start --only firestore --project demo-tasty-terrace`.
3. In a second PowerShell terminal, set the variables below.

```powershell
$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'
$env:GCLOUD_PROJECT = 'demo-tasty-terrace'
$env:PROFILE_SECRET = 'local-demo-use-a-random-32-character-secret'
$env:STAFF_KEY = 'local-demo-use-a-random-staff-key'
node scripts/seed.js
npm start
```

Open `http://localhost:3000/?table=terrace-demo`. Use the local staff key on the Staff screen. Run `npm test` for domain checks.

## Deployment

Provision Firestore in a Firebase project and upload the restrictive rules. Create the real menu and ingredient documents using the sample schema. Create each table with an opaque random document ID and point its printed QR at `https://your-host/?table=<table-id>`. Configure Vercel production server variables `FIREBASE_SERVICE_ACCOUNT` (JSON), `PROFILE_SECRET`, and `STAFF_KEY`. Use strong unique random secrets and keep them in the Vercel environment. Changing the profile secret changes lookup IDs.

Set `INSTAGRAM_URL`, `FACEBOOK_URL`, `YOUTUBE_URL`, and `GOOGLE_REVIEW_URL` once the official URLs are available. Links are optional and have no verification or reward dependency.

## Remaining scope

The full brief also calls for staff accounts and roles, separate kitchen and waiter views, reservations, menu and table administration, feedback, billing with taxes and payment integration, consent and CRM, loyalty and campaigns, reporting, and live deployment verification. Before service, run acceptance tests against the deployed database for simultaneous orders on the last portion, checkout retries after timeouts, cancellation races, inventory reconciliation, permissions, and recovery.
