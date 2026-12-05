# The Tasty Terrace

QR table ordering and restaurant operations share one Firestore database. Staff use role-restricted Admin, Kitchen, Cashier and Waiter workspaces. The guest menu, stock reservations, dining sessions, customer records, loyalty and reporting use the same service endpoints.

- Read [Operations and handoff](ERP-DEMO.md) for the schema, one-time initialization, onboarding safeguards and available workflows.
- Run `npm.cmd ci` and `npm.cmd test` locally.
- Start the Firestore emulator before running the initializer or browser transaction tests. Use a disposable project for any test that creates orders or records payments.
- Deploy the application to the restaurant Vercel project. Configure FIREBASE_SERVICE_ACCOUNT, PROFILE_SECRET and RESTAURANT_URL as project environment variables, and deploy the close-by-default Firestore rules. Keep staff credentials and private QR tokens outside Git.
