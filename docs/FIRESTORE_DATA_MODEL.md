# Firestore data model

Firebase project: `accounts-b8f3d`  
Database: `(default)`

The website uses small, top-level collections. Each record is a separate Firestore document, so an individual record can be identified without deleting unrelated records. Some finance pages are display-only; the Taxes page stores editable payroll periods and employee records.

| Collection | Document ID | Purpose |
| --- | --- | --- |
| `users` | Firebase Authentication UID | App role and active status for one login. |
| `suppliers` | Firestore generated ID | Custom supplier or subcontractor name and category. Standard supplier, subcontractor, and indirect cost names are in the app code. |
| `supplierArchives` | Category and normalized name | Soft-removal marker for a directory item. It hides the name from future entry and import forms while keeping its supplier document and ledger history. |
| `entries` | Firestore generated ID | One supplier, subcontractor, or indirect cost expense/payment per document. Entries store category, supplier/cost item, date, reference, project code, subcontractor approver and timesheet period fields, amounts, optional Cloudinary invoice metadata, and audit metadata. |
| `periods` | `YYYY-MM` | Monthly lock state, such as `2026-12`. |
| `taxEmployees` | Firestore generated ID, or a built-in employee ID when archived | Additional employees listed on the Taxes payroll table. The initial employee list is built into the app. `active: false` archives an employee from future payroll entry while preserving prior pay-period values. |
| `taxPeriods` | Financial year, month, and pay-period label slug | One payroll period containing the five amounts (Ordinary, PAYG Tax, Super, Reimb, Net Pay) for each employee. |
| `userChangeRequests` | Firestore generated ID | Account creation, access-change, and removal requests with approvals and status. |
| `auditLogs` | Firestore generated ID | Append-only before/after event record for supported ledger, account, period, and Taxes changes. |

Invoice files live in Cloudinary as authenticated images. Firestore stores `invoicePublicId`, `invoiceVersion`, `invoiceFormat`, and `invoiceFileName` on the related entry. Configure the Vercel API variables and publish the matching Firestore rules as described in [CLOUDINARY_SETUP.md](../CLOUDINARY_SETUP.md).

## Safe cleanup

- Export or back up the database before cleanup.
- Identify the exact document path first. Delete only the individual test document after confirming its ID and contents.
- Do not delete a collection or all documents under it to remove one bad record.
- Ledger entry deletion in the app is a soft delete (`deleted: true`) and writes an audit record. Avoid manually hard-deleting entries or audit records.
- Do not delete `users/{UID}` to remove a login. Account revocation disables the app profile; the Firebase Authentication login is a separate record.
- Do not edit or delete `auditLogs` documents. They are append-only under the web rules and preserve the history of related changes.
- Taxes payroll periods, employee additions/removals, and supplier-directory removals are written with paired audit records. The web rules restrict reading and writing these records to finance roles. Removing a directory item or employee is a soft archive; historical ledger or payroll values remain.
- A month lock is stored independently at `periods/{YYYY-MM}`. Removing that document would remove its lock state and audit reference; use the app's authorized unlock flow instead.

The displayed names are Director, Ops Manager, and Production Manager. Stored role keys remain `ceo_director`, `monitor_1`, and `monitor_2`; do not rename those values in Firestore unless a coordinated migration is planned.
