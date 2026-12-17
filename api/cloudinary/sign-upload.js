import { v2 as cloudinary } from "cloudinary";
import { FINANCE_EDIT_ROLES, requireFirebaseUser, sendApiError } from "../../lib/cloudinaryAuth.js";

export default async function signInvoiceUpload(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") return response.status(405).json({ error: "Use POST." });
  try {
    await requireFirebaseUser(request, FINANCE_EDIT_ROLES);
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    if (!cloudName || !apiKey || !apiSecret) {
      return response.status(503).json({ error: "Cloudinary is not configured. See CLOUDINARY_SETUP.md." });
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const uploadParameters = {
      allowed_formats: "jpg,jpeg,png,webp",
      folder: "invoices",
      timestamp,
      type: "authenticated",
    };
    const signature = cloudinary.utils.api_sign_request(uploadParameters, apiSecret);
    return response.status(200).json({
      cloudName,
      apiKey,
      ...uploadParameters,
      signature,
    });
  } catch (error) {
    return sendApiError(response, error);
  }
}
