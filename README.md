# PW Cash Flow

Supplier expense and payment ledgers backed by Firebase Authentication and Cloud Firestore. This build does not use Cloud Functions or require a Blaze upgrade.

## Run the website locally

1. Install Node.js 20.19+ (or 22.12+).
2. In this folder, run `npm install`.
3. Run `npm run dev` and open the local URL Vite prints (usually `http://localhost:5173`).
4. Build a production bundle with `npm run build`.

The browser app uses Firebase project `accounts-b8f3d`. Its web API key is a public project identifier; Firebase Authentication and Firestore rules enforce access. Never place a service-account key in this repository.

## First-time Firebase setup

In Firebase project `accounts-b8f3d`:

1. Enable **Authentication → Sign-in method → Email/Password**.
2. Create or confirm the Firestore database.
3. Create each initial login in **Authentication → Users**. Add its profile in **Firestore → Data → users**, using the Firebase Auth UID as the document ID and fields `email`, `role`, and `active: true`. Supported roles: `ceo_director`, `accountant`, `cfo`, `monitor_1`, `monitor_2`, `admin`. Director/CFO profiles must exist before either can manage accounts or periods.
4. Publish the Firestore rules and indexes from the project folder:

   ```sh
   firebase deploy --project accounts-b8f3d --only firestore:rules,firestore:indexes
   ```

5. Keep the project on Firebase's Spark (no-cost) plan. Do not deploy Cloud Functions.

6. Account changes require two distinct authorized approvals. After a new account request is approved, the Director sets the new user's password in **Account administration**. The app creates the Email/Password login with Firebase Authentication and never writes the password to Firestore. On first sign-in, the approved role is applied. If that email already has a Firebase Auth login, change its password in **Authentication → Users**; a browser app cannot reset an existing user's password as an administrator without a privileged backend. Director and CFO profiles cannot be role-changed or removed through the app. Removal approval for other users revokes app access; delete the Firebase Auth login manually from **Authentication → Users** if the login itself should also be removed.

No shared `admin / admin123` account is hard-coded. Admin signs in with their own Firebase email and password and receives a separate account-only dashboard.

## Roles

| Role | Access |
| --- | --- |
| `ceo_director` (shown as **Director**) | Read/edit finance, lock/unlock months, manage accounts, read Audit Log |
| `cfo` | Read/edit finance, lock/unlock months, manage accounts, read audit log |
| `accountant` | Read/edit finance |
| `monitor_1` (shown as **Ops Manager**), `monitor_2` (shown as **Production Manager**) | Read-only finance access |
| `admin` | Account administration only; no supplier, summary, month-lock, or financial audit access |

Account requests, role changes, and app-access revocation require two different authorized people (Account Administrator, Director, or CFO). The initiator is recorded as the first approval. Initial accounts are created in Firebase Console; new approved accounts are created by the Director in the app. Auth account deletion still requires the Firebase Console on Spark. A user's own account cannot be changed or removed from the dashboard, and the system prevents removing the last account-control user. Role values stored in Firestore stay unchanged for compatibility; only the labels shown in the app have changed.

## Financial controls

- Frequent and Occasional ledgers use the supplier lists in the application. Editors can add supplier names; supplier records cannot be deleted.
- Add/Edit Entry has separate Debit and Credit fields. Exactly one positive amount is accepted; Debit is stored as `EXPENSE`, Credit as `PAYMENT`.
- Frequent, Occasional, and Indirect ledgers support an optional invoice image on add/edit. Images are uploaded to Cloudinary as authenticated assets and displayed through an authenticated Vercel API route; the Firestore entry stores only Cloudinary metadata.
- Manual Add/Edit checks use REF for the selected supplier or cost item and transaction type; Project Code and PO # may repeat. Frequent/Occasional imports apply that duplicate check. Indirect statement imports allow repeated REF values and identical lines, so import each verified statement once. Source BALANCE is review-only and saved balances are recalculated. Because duplicate validation is a client-side workflow check, it is not a defense against a deliberately modified client or simultaneous duplicate submissions.
- Deleting a ledger entry requires confirmation and marks it as deleted instead of erasing its document. The before/after state is recorded in the append-only app audit log.
- Director/CFO can lock or unlock a selected month from Monthly Summary. Firestore rules reject entry creation, edits, imports, or removal in locked periods. Lock and unlock writes must include their audit event in the same atomic batch.
- Firestore rules deny web clients permission to edit/delete audit documents and require allowed finance/profile changes to be paired atomically with an audit entry. Director/CFO can view the latest events in **Audit Log**. Admin accounts cannot read financial audit details. Firebase project owners can still change data/rules directly in the Firebase Console.
- Supplier ledgers can be viewed by month, ISO week, full year, or a custom start and end date. Monthly Summary always includes the selected month and up to two earlier months that have entries. Print controls print the currently selected ledger or summary.
- Time sheet, Pay roll, Offshore cost, and Sub contractor currently show **Work in progress** only and do not create Firestore collections or documents yet. Indirect cost has its own ledger and cost item list.
- No sample transaction data is preloaded.

## Firebase data model

See [docs/FIRESTORE_DATA_MODEL.md](docs/FIRESTORE_DATA_MODEL.md) for collection paths, document purposes, and safe cleanup guidance. Keep records in their existing collections; do not remove a whole collection to clean up a few records.

## Firebase deployment

After reviewing the local production build and Firebase project configuration, deploy only the Hosting site:

```sh
npm run build
firebase deploy --project accounts-b8f3d --only hosting
```

The Hosting configuration sets browser security headers. Register the production domain in Firebase Authentication's authorized domains and restrict the Firebase API key to the deployed site referrers.

The invoice upload and viewing API routes in `api/` run on Vercel's Node.js serverless runtime. For the live app with invoice images, deploy the Vite site and these API routes together on Vercel and configure the Cloudinary environment variables using [CLOUDINARY_SETUP.md](CLOUDINARY_SETUP.md). A static Firebase Hosting deployment by itself does not run these API routes.

## Security boundary

Firestore rules enforce authenticated roles, finance read/edit access, account-only admin access, locked periods, invoice metadata validation, and append-only audit writes for browser writes. The invoice API independently verifies Firebase ID tokens and finance roles before signing an upload or proxying an image. Its Cloudinary secret remains in Vercel environment variables and is never sent to the browser. Firebase project owners can bypass Firestore rules and alter data directly, so protect those credentials and enable MFA for them.
