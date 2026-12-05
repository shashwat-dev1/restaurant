# Tasty Terrace operations and handoff

The restaurant has one application, one Firestore database and one staff identity system. Fictional opening records use the same menu, kitchen, inventory, receipt and reporting endpoints as later business activity. The application does not route by an environment flag.

## Routes

| Route | Use |
| --- | --- |
| / | Restaurant home |
| /menu?table=14&token=… | Table-specific guest menu |
| /cart, /order/[id], /games | Cart, private tracking and games |
| /admin/login | Staff sign-in |
| /admin, /kitchen, /cashier, /waiter | Role-restricted workspaces |

## Data model

| Collections | What they store |
| --- | --- |
| settings, branches | Restaurant identity and loyalty policy |
| staffUsers, staffSessions, staffRate | Password hashes, role assignments, revocable sessions and login throttles |
| tables | QR token hashes and current dining-session IDs |
| menu, menuCategories | Dish prices, ingredient quantities, portion sizes and add-ons |
| orders, customers, feedback | Immutable item-price and recipe snapshots, transitions, recorded payments, guest contact and feedback |
| inventory, stockMovements, suppliers, purchases | Quantity, reservations, costs, stock movement ledger and supplier receipts |
| loyaltyAccounts, loyaltyVisits, loyaltyLedger, coupons | Completed visits, point accrual and offer issuance and redemption |
| auditLogs, initialData | Staff mutation audit and initializer progress |

Checkout computes prices and recipe quantities on the server. An atomic transaction validates the dining session and stock, records the order, and reserves stock. Starting preparation converts the reservation into a deduction. Cancelling before preparation releases it. Cashier payment records a staff-confirmed payment in the ledger and awards eligible loyalty points. The application has no configured online payment gateway or OTP provider.

## Controlled initialization

Use the Firestore emulator for testing. For the operational database, use `scripts/initialize-restaurant.js` only after a read-only inventory of existing collections. Set `INITIALIZE_PROJECT` and `GCLOUD_PROJECT` to the exact project ID. Supply an authorized Firebase Admin credential or short-lived operator access token through the environment. Configure `RESTAURANT_URL` to the canonical HTTPS origin and set the seed secret and staff passwords through secret inputs. The initializer requires the operational collections to be empty on its first hosted run, creates records with existence preconditions and stores its progress between batches. Each opening record is marked `initialBatch=restaurant-bootstrap-v2`. Re-running a completed initialization preserves operational records. Use `INITIAL_STAFF_NAMES=standard` for admin, manager, kitchen, cashier, and waiter. The extra sample accounts are disabled.

In an emulator:

```powershell
npm.cmd ci
firebase.cmd emulators:start --only firestore --project demo-tasty-unified
```

```powershell
$env:FIRESTORE_EMULATOR_HOST='127.0.0.1:8080'
$env:GCLOUD_PROJECT='demo-tasty-unified'
$env:PROFILE_SECRET='local-test-profile-secret-over-32-characters'
$env:DEMO_SEED_SECRET='local-test-seed-secret-over-32-characters'
$env:DEMO_STAFF_PASSWORD=Read-Host 'Fixture password (14+ characters)' -MaskInput
$env:RESTAURANT_URL='http://localhost:3092'
$env:PORT='3092'
node scripts/initialize-restaurant.js
node dev.js
```

The generated Table 14 QR is in DEMO_OUTPUT_DIR, defaulting to demo-output in the checkout. Keep the staff credentials outside source control.

## Restaurant onboarding

1. Sign in as an owner. Export or back up Firestore before any cleanup. Test restoring the backup in an isolated scratch project and compare order totals and stock ledger balances.
2. Stop new orders, settle open checks and close dining sessions. With the same operator project confirmation used for setup, set `INITIAL_EXPORT_FILE` to a new private path and run `node scripts/initialize-restaurant.js --export-initial`. Review new orders, purchase receipts and ledger entries separately because the tag identifies the initial seed only. Staff can create additional fictional transactions while presenting the application, and a missing tag is not evidence that a transaction is real or fictional.
3. Obtain explicit approval for the exact record set before any deletion. Preserve settings, role definitions, existing staff identities and genuine transactions. If a genuine transaction refers to a fictional stock item, table or customer, reconcile that dependency before removing the source record. Hosted initialization has no destructive reset command.
4. Update restaurant identity under **Restaurant settings**. Configure tables and rotate their QR codes, edit menu and recipes, enter opening stock, and check configured loyalty milestones.
5. Create and test named staff memberships. Disable the initial users or reset their passwords from **Staff and permissions**. A reset makes existing sessions for that account invalid.
6. Configure licensed payment and identity providers before enabling real online payments or guest identity verification.

## Verification and limitations

Run `npm.cmd test`, `node --check` on JavaScript, and the browser checklist in `scripts/erp-browser-check.py` against a disposable emulator. Tax integration, combined bills, refunds, secure returning-guest verification, full campaign targeting, advanced data exports and remaining culinary photography require further work. Staff screens poll the centralized database.

Owners and managers can transfer an open session from the table floor to an empty table with a valid QR code. The transfer moves unsettled orders in one transaction and records an audit event. Settled tickets retain their original table. Guests can continue tracking existing orders and should scan the new table's QR before placing another one. Cashiers can split a single ticket across cash, UPI and card.

Guests who build their cart before scanning can open **Scan table QR or enter table number** from the cart and keep their items. The camera and QR photo are decoded in the browser. For manual entry, staff can open an occupied table from **Tables** and select **Show guest code**. The six-digit code applies to that table and its current session.

In **Reports**, owners and managers can export up to 31 days of inventory receipts, consumption, wastage, and adjustments by ingredient. On-hand quantity, reservations, and estimated valuation reflect the current stock snapshot. Valuation is blank for ingredients without a recorded unit cost.

The browser suite passed in five independent role sessions. It covers a two-dish Table 14 checkout, preparation and recipe deduction, tracking, games, waiter service, bill request, test payment recording, feedback, CRM and coupon redemption on a customized follow-up order. It checks eight viewport widths from 360 to 1920 px. Separate API tests checked staff account activation and revocation, settings permissions, stock recount conflicts, and duplicate wastage submissions.

| Area | State |
| --- | --- |
| QR menu, portions, add-ons, per-dish instructions, cart and live order tracking | Implemented and tested. One configuration per dish per cart. |
| POS, floor, kitchen and waiter | Table entry, open session detail, kitchen transitions and readiness, service requests, manual payment and printable receipts. Advanced billing and table transfers are open. |
| Menu and stock | Ingredient-level recipes, availability, reservations, consumption, receipts, wastage and physical counts. Full purchasing and expiry workflows are open. |
| Admin and CRM | Staff roles, disable and password reset, restaurant details, audit, customer directory and private profile economics. Advanced segments and marketing automation are open. |
| Deployment | Canonical restaurant project. Bootstrap uses the existing Firestore database and creates only absent records. |
| Onboarding | Read-only export of tagged opening records and a documented, approval-based cleanup. Hosted deletion is intentionally unavailable in the initializer. |

## References

- [Petpooja QR ordering](https://www.petpooja.com/poss/scan-and-order) and [kitchen display](https://www.petpooja.com/poss/kitchen-display-system)
- [Square restaurant POS workflows](https://squareup.com/us/en/point-of-sale/restaurants/pricing)
- [Toast device roles and order modes](https://doc.toasttab.com/doc/platformguide/adminConfigureDevice.html)
- [Swiggy menu information and item customization](https://mcp.swiggy.com/builders/docs/reference/food/get_restaurant_menu/)
- [Linear workspace navigation](https://linear.app/changelog/2024-12-18-personalized-sidebar)
- [Stripe dashboard search](https://docs.stripe.com/dashboard/search)
