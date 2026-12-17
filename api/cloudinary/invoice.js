import { v2 as cloudinary } from "cloudinary";
import { FINANCE_READ_ROLES, getFirestoreDocument, requireFirebaseUser, sendApiError } from "../../lib/cloudinaryAuth.js";

function field(fields, name) {
  const value = fields?.[name];
  return value?.stringValue ?? value?.integerValue ?? value?.doubleValue ?? "";
}

export default async function viewInvoice(request, response) {
  response.setHeader("Cache-Control", "private, no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.method !== "GET") return response.status(405).json({ error: "Use GET." });
  try {
    const user = await requireFirebaseUser(request, FINANCE_READ_ROLES);
    const entryId = String(request.query?.entryId || "");
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(entryId)) {
      return response.status(400).json({ error: "A valid entry ID is required." });
    }
    const entry = await getFirestoreDocument(`entries/${encodeURIComponent(entryId)}`, user.token);
    const fields = entry?.fields || {};
    const publicId = String(field(fields, "invoicePublicId"));
    const version = Number(field(fields, "invoiceVersion"));
    const format = String(field(fields, "invoiceFormat"));
    if (!publicId.startsWith("invoices/") || !version || !["jpg", "jpeg", "png", "webp"].includes(format)) {
      return response.status(404).json({ error: "This transaction has no invoice image." });
    }

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    if (!cloudName || !apiKey || !apiSecret) {
      return response.status(503).json({ error: "Cloudinary is not configured. See CLOUDINARY_SETUP.md." });
    }
    cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, secure: true });
    const signedUrl = cloudinary.url(publicId, {
      resource_type: "image",
      type: "authenticated",
      version,
      format,
      secure: true,
      sign_url: true,
    });
    const image = await fetch(signedUrl);
    if (!image.ok) return response.status(404).json({ error: "The invoice image could not be found." });
    const imageType = image.headers.get("content-type") || "image/jpeg";
    if (!/^image\/(jpeg|png|webp)$/.test(imageType)) {
      return response.status(415).json({ error: "The stored invoice is not a supported image." });
    }
    response.setHeader("Content-Type", imageType);
    response.setHeader("Content-Disposition", "inline");
    const buffer = Buffer.from(await image.arrayBuffer());
    return response.status(200).send(buffer);
  } catch (error) {
    return sendApiError(response, error);
  }
}
