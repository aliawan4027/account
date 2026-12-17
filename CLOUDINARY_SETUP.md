# Cloudinary invoice image setup

Invoice images are optional in Add entry and Edit entry for Frequent suppliers, Occasional suppliers, and Indirect cost. They are stored in Cloudinary as authenticated images. The app saves the image ID and display metadata in the matching Firestore `entries` document. View invoice requests go through the app's authenticated API and do not expose a public Cloudinary image URL.

## 1. Create and protect the API secret

The API key alone is not enough for signed uploads. In the Cloudinary console, open **Settings → API Keys**, select the `Invoice` key, and generate or rotate its API secret if one has not been created. The old secret shared in the earlier chat should be revoked/rotated before production use. Keep the new secret private; do not put it in this repository or send it in chat.

The API key is an identifier and can be public. The application currently uses:

| Vercel variable | Value |
| --- | --- |
| `CLOUDINARY_CLOUD_NAME` | `g0fex2ay` |
| `CLOUDINARY_API_KEY` | `635967171685358` |
| `CLOUDINARY_API_SECRET` | Enter the current secret paired with the `Invoice` key directly in Vercel. |

The code reads these three variables; `CLOUDINARY_URL` is not required.

## 2. Add variables in Vercel

1. Open the Vercel project that serves the live PW Cash Flow site.
2. Go to **Settings → Environment Variables**.
3. Add all three variables from the table above. For `CLOUDINARY_API_SECRET`, paste the newly generated secret directly into Vercel's value field.
4. Select the environments used by this site (at least **Production**; also select **Preview** if preview deployments need invoice support).
5. Save the variables and redeploy the project. Vercel only makes new or changed environment variables available to new deployments.

The repository includes `/api/cloudinary/sign-upload` and `/api/cloudinary/invoice` Node.js routes. The UI and these routes need to be served by Vercel together. A static Firebase Hosting deployment does not run the invoice API routes. Firebase Authentication still handles sign-in, and Firestore still stores ledger entries.

## 3. Publish the Firestore rules update

The invoice metadata fields must be accepted by Firestore's `entries` rule. In Firebase Console, open **Firestore Database → Rules**, replace the editor contents with the current repository [`firestore.rules`](firestore.rules), then click **Publish**. This file also contains the existing rules for undated indirect cost entries; publish the complete file so the policies stay in sync.

Alternatively, from a trusted local terminal with Firebase CLI access, deploy only the rules:

```sh
firebase deploy --project accounts-b8f3d --only firestore:rules
```

## 4. Use invoice images

- Editors can attach an optional JPG, JPEG, PNG, or WebP image up to 10 MB when adding or editing any of the three ledgers.
- Save the entry after the upload completes. The table shows **View invoice** when an image is attached.
- Finance readers with an active app role can view the image. The API checks the Firebase sign-in and role before returning it.
- Removing an attachment from an entry clears its Firestore metadata. The uploaded Cloudinary asset is retained; it is not automatically deleted from Cloudinary.
- Import transactions continues to import ledger rows only; invoices can be attached afterward through Edit entry.

## Troubleshooting

- **Cloudinary is not configured**: confirm the three environment variable names and redeploy after saving them.
- **Could not prepare the invoice upload**: check that the signed-in account has a finance editor role and that the latest Firestore rules are published.
- **View invoice fails**: confirm the account is still active, the entry still has its invoice metadata, and the Cloudinary asset has not been removed.
- For local development, use Vercel's local runtime (`vercel dev`) with the same environment variables. Plain `npm run dev` runs Vite only and does not run the `/api` serverless routes.
