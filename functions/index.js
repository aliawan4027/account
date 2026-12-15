import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { setGlobalOptions } from "firebase-functions/v2";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { logger } from "firebase-functions";

initializeApp();
setGlobalOptions({ region: "australia-southeast1", maxInstances: 10 });

const db = getFirestore();
const auth = getAuth();
const EDIT_ROLES = new Set(["ceo_director", "accountant", "cfo"]);
const CONTROL_ROLES = new Set(["admin", "ceo_director", "cfo"]);
const PERIOD_ROLES = new Set(["ceo_director", "cfo"]);
const USER_ROLES = new Set(["admin", "ceo_director", "accountant", "cfo", "monitor_1", "monitor_2"]);
const STANDARD_SUPPLIERS = {
  frequent: ["BUNNINGS", "COMET TRANSPORT", "CONCEPT FASTENERS", "F&SONS / ATA TRANSPORT", "JET COURIERS", "LMATS", "METROL", "NEPEAN (GALSERVE)", "NEPEAN (WELDLOCK)", "PROFILETEK", "SOUTHERN STEEL SUPPLIES", "STEELFORCE (INFRABUILD)", "SPECFAST", "UNITED FASTENERS", "UNITED STEEL / CALIBRE STEEL", "VALMONT (INDUSTRIAL GALVANISERS)", "VULCAN STEEL", "WELDQUIP", "SUPERTIGER", "SUPAGAS", "Dulux"],
  occasional: ["AECTL", "ANDT", "ATLASABBRASSIVE", "BENDCO", "BOC", "BORGER CRANE", "CSF", "DYSON", "DURABLE", "ETEX", "GH MILLOT", "HENRY BROS", "HAYMANN", "GRANO", "HILLS & BLASTS", "HERZOG STEEL", "INDEP STEEL", "HILTI", "KENNARDS", "MACARTHUR STEEL", "MARIO & SONS", "MCH ENG", "PROGRESS COURIER", "PROFILE 17", "REMONDIS", "STRONGHOLD ENG", "TECH POWDER", "UNIQUE METAL", "SWIFT COURIER", "SANTANA", "VALMONT COATING", "WEBFORGE PANEL", "WOODEN PANEL", "WURTH", "WATTYL"],
};

function requireUid(request) {
  if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Sign in to continue.");
  return request.auth.uid;
}

async function requireRole(uid, allowed) {
  const profile = await db.doc(`users/${uid}`).get();
  const role = profile.exists ? profile.data().role : null;
  if (!allowed.has(role)) throw new HttpsError("permission-denied", "Your role is not allowed to perform this action.");
  return role;
}

async function ensureManagerWillRemain(action, targetUid, targetRole) {
  const profiles = await db.collection("users").get();
  const currentManagers = profiles.docs.filter((item) => CONTROL_ROLES.has(item.data().role));
  const targetProfile = profiles.docs.find((item) => item.id === targetUid);
  const targetIsManager = targetProfile && CONTROL_ROLES.has(targetProfile.data().role);
  const removesLastManager = targetIsManager && (action === "delete" || (action === "role" && !CONTROL_ROLES.has(targetRole)));
  if (removesLastManager && currentManagers.length <= 1) {
    throw new HttpsError("failed-precondition", "Keep at least one Account Administrator, CEO, or CFO account active.");
  }
}

function text(value, name, maxLength) {
  if (typeof value !== "string") throw new HttpsError("invalid-argument", `${name} must be text.`);
  const clean = value.trim();
  if (clean.length > maxLength) throw new HttpsError("invalid-argument", `${name} is too long.`);
  return clean;
}

function entryInput(input) {
  if (!input || !["frequent", "occasional"].includes(input.category)) {
    throw new HttpsError("invalid-argument", "Choose a valid supplier ledger.");
  }
  const supplierInput = text(input.supplier, "Supplier", 100);
  const supplier = STANDARD_SUPPLIERS[input.category].find((name) => normalized(name) === normalized(supplierInput)) || supplierInput;
  const date = text(input.date, "Date", 10);
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  if (!supplier || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsedDate.valueOf()) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw new HttpsError("invalid-argument", "Choose a valid supplier and date.");
  }
  const debitValue = Number(input.debit || 0);
  const creditValue = Number(input.credit || 0);
  const debit = Math.round(debitValue * 100) / 100;
  const credit = Math.round(creditValue * 100) / 100;
  if (!Number.isFinite(debitValue) || !Number.isFinite(creditValue) || debitValue < 0 || creditValue < 0 || debitValue > 999999999 || creditValue > 999999999 || Math.abs(debitValue - debit) > 0.0000001 || Math.abs(creditValue - credit) > 0.0000001 || ((debit > 0) === (credit > 0))) {
    throw new HttpsError("invalid-argument", "Enter a positive amount in Debit or Credit, not both.");
  }
  const type = debit > 0 ? "EXPENSE" : "PAYMENT";
  if (input.type && input.type !== type) throw new HttpsError("invalid-argument", "The transaction type must match its debit or credit amount.");
  return {
    category: input.category,
    supplier,
    date,
    periodKey: date.slice(0, 7),
    type,
    ref: text(input.ref || "", "Reference", 80),
    projectCode: text(input.projectCode || "", "Project code", 40),
    poNumber: text(input.poNumber || "", "PO number", 40),
    description: text(input.description || "", "Description", 200),
    debit,
    credit,
  };
}

function normalized(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-AU");
}

async function ensureKnownSupplier(transaction, category, supplier) {
  const standardNames = new Set(STANDARD_SUPPLIERS[category].map(normalized));
  if (standardNames.has(normalized(supplier))) return;
  const matches = await transaction.get(db.collection("suppliers").where("category", "==", category).where("name", "==", supplier));
  if (matches.empty) throw new HttpsError("invalid-argument", "Choose a supplier from this ledger or add it to the supplier list first.");
}

function likelyDuplicate(left, right) {
  if (left.category !== right.category || normalized(left.supplier) !== normalized(right.supplier) || left.type !== right.type) return false;
  const leftRef = normalized(left.ref);
  const rightRef = normalized(right.ref);
  // Suppliers may reuse statement references across periods, so a reference
  // identifies a duplicate only when the transaction date also matches.
  if (leftRef && rightRef && leftRef === rightRef && left.date === right.date) return true;
  if (left.date !== right.date || Number(left.debit || 0) !== Number(right.debit || 0) || Number(left.credit || 0) !== Number(right.credit || 0)) return false;
  const leftPo = normalized(left.poNumber);
  const rightPo = normalized(right.poNumber);
  const leftDescription = normalized(left.description);
  const rightDescription = normalized(right.description);
  return (leftPo && rightPo && leftPo === rightPo)
    || (leftDescription && rightDescription && leftDescription === rightDescription)
    || (!leftRef && !rightRef && !leftPo && !rightPo && !leftDescription && !rightDescription);
}

function duplicateError(supplier) {
  return new HttpsError("already-exists", `Possible duplicate for ${supplier}. Check the supplier reference, date, and amount before saving.`);
}

async function ensureOpenPeriods(transaction, monthKeys) {
  const uniqueMonths = [...new Set(monthKeys)];
  const refs = uniqueMonths.map((period) => db.doc(`periods/${period}`));
  const snapshots = await Promise.all(refs.map((ref) => transaction.get(ref)));
  const locked = snapshots.find((snapshot) => snapshot.exists && snapshot.data().locked === true);
  if (locked) throw new HttpsError("failed-precondition", `${locked.id} is locked. Ask an authorized person to unlock it first.`);
}

export const saveLedgerEntry = onCall(async (request) => {
  const uid = requireUid(request);
  await requireRole(uid, EDIT_ROLES);
  const data = entryInput(request.data);
  const entryId = request.data.entryId ? text(request.data.entryId, "Entry ID", 150) : "";
  const entryRef = entryId ? db.doc(`entries/${entryId}`) : db.collection("entries").doc();
  const actorEmail = request.auth.token.email || "";

  await db.runTransaction(async (transaction) => {
    const oldSnapshot = entryId ? await transaction.get(entryRef) : null;
    if (entryId && !oldSnapshot.exists) throw new HttpsError("not-found", "This entry no longer exists.");
    if (entryId && oldSnapshot.data().category !== data.category) throw new HttpsError("permission-denied", "This entry belongs to a different supplier ledger.");
    const months = [data.periodKey];
    if (oldSnapshot) months.push(oldSnapshot.data().periodKey || oldSnapshot.data().date.slice(0, 7));
    await ensureOpenPeriods(transaction, months);
    await ensureKnownSupplier(transaction, data.category, data.supplier);
    const supplierEntries = await transaction.get(db.collection("entries").where("category", "==", data.category).where("supplier", "==", data.supplier));
    const duplicate = supplierEntries.docs.find((snapshot) => snapshot.id !== entryId && likelyDuplicate(data, snapshot.data()));
    if (duplicate) throw duplicateError(data.supplier);
    const auditRef = db.collection("auditLogs").doc();
    const now = FieldValue.serverTimestamp();
    const payload = { ...data, updatedBy: uid, updatedByEmail: actorEmail, updatedAt: now, auditEventId: auditRef.id };
    const action = oldSnapshot ? "update" : "create";
    const after = {
      ...data,
      ...(oldSnapshot ? {} : { createdBy: uid, createdByEmail: actorEmail }),
      updatedBy: uid,
      updatedByEmail: actorEmail,
    };
    if (oldSnapshot) transaction.update(entryRef, payload);
    else transaction.create(entryRef, { ...payload, createdBy: uid, createdByEmail: actorEmail, createdAt: now });
    transaction.create(auditRef, {
      collection: "entries", documentId: entryRef.id, action,
      actorUid: uid, actorEmail,
      before: oldSnapshot ? oldSnapshot.data() : null, after,
      occurredAt: now,
    });
  });

  return { entryId: entryRef.id };
});

export const importLedgerEntries = onCall(async (request) => {
  const uid = requireUid(request);
  await requireRole(uid, EDIT_ROLES);
  const category = request.data?.category;
  const supplier = text(request.data?.supplier, "Supplier", 100);
  const rows = request.data?.rows;
  if (!["frequent", "occasional"].includes(category) || !supplier || !Array.isArray(rows) || rows.length < 1 || rows.length > 200) {
    throw new HttpsError("invalid-argument", "Choose a valid supplier and import between 1 and 200 rows.");
  }
  const staged = rows.map((row) => entryInput({ ...row, category, supplier }));
  for (let index = 0; index < staged.length; index += 1) {
    if (staged.slice(0, index).some((prior) => likelyDuplicate(staged[index], prior))) {
      throw duplicateError(supplier);
    }
  }
  const actorEmail = request.auth.token.email || "";
  await db.runTransaction(async (transaction) => {
    await ensureOpenPeriods(transaction, staged.map((row) => row.periodKey));
    await ensureKnownSupplier(transaction, category, supplier);
    const existing = await transaction.get(db.collection("entries").where("category", "==", category).where("supplier", "==", supplier));
    if (staged.some((row) => existing.docs.some((snapshot) => likelyDuplicate(row, snapshot.data())))) throw duplicateError(supplier);
    const now = FieldValue.serverTimestamp();
    for (const row of staged) {
      const entryRef = db.collection("entries").doc();
      const auditRef = db.collection("auditLogs").doc();
      const after = { ...row, createdBy: uid, createdByEmail: actorEmail, updatedBy: uid, updatedByEmail: actorEmail };
      transaction.create(entryRef, { ...after, auditEventId: auditRef.id, createdAt: now, updatedAt: now });
      transaction.create(auditRef, {
        collection: "entries", documentId: entryRef.id, action: "create",
        actorUid: uid, actorEmail, before: null, after, occurredAt: now,
      });
    }
  });
  return { count: staged.length };
});

export const saveSupplier = onCall(async (request) => {
  const uid = requireUid(request);
  await requireRole(uid, EDIT_ROLES);
  const category = request.data?.category;
  if (!["frequent", "occasional"].includes(category)) throw new HttpsError("invalid-argument", "Choose a valid supplier ledger.");
  const name = text(request.data?.name, "Supplier name", 100).replace(/\s+/g, " ");
  if (!name) throw new HttpsError("invalid-argument", "Enter a supplier name.");
  const standardMatch = STANDARD_SUPPLIERS[category].find((supplier) => normalized(supplier) === normalized(name));
  if (standardMatch) throw new HttpsError("already-exists", "That supplier is already in the standard list.");
  const supplierRef = db.collection("suppliers").doc();
  const auditRef = db.collection("auditLogs").doc();
  const actorEmail = request.auth.token.email || "";
  await db.runTransaction(async (transaction) => {
    const existing = await transaction.get(db.collection("suppliers").where("category", "==", category));
    if (existing.docs.some((item) => normalized(item.data().name) === normalized(name))) {
      throw new HttpsError("already-exists", "That supplier is already in this list.");
    }
    const after = { category, name, isCustom: true, createdBy: uid, createdByEmail: actorEmail, updatedBy: uid, updatedByEmail: actorEmail };
    transaction.create(supplierRef, { ...after, auditEventId: auditRef.id, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    transaction.create(auditRef, {
      collection: "suppliers", documentId: supplierRef.id, action: "create",
      actorUid: uid, actorEmail, before: null, after, occurredAt: FieldValue.serverTimestamp(),
    });
  });
  return { supplierId: supplierRef.id, name };
});

export const deleteLedgerEntry = onCall(async (request) => {
  const uid = requireUid(request);
  await requireRole(uid, EDIT_ROLES);
  const entryId = text(request.data?.entryId, "Entry ID", 150);
  const entryRef = db.doc(`entries/${entryId}`);
  // A deterministic marker lets the Firestore delete trigger recognize this already
  // audited transaction and avoid writing a duplicate audit row.
  const auditRef = db.doc(`auditLogs/entry-delete-${entryId}`);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(entryRef);
    if (!snapshot.exists) throw new HttpsError("not-found", "This entry no longer exists.");
    const entry = snapshot.data();
    await ensureOpenPeriods(transaction, [entry.periodKey || entry.date.slice(0, 7)]);
    transaction.delete(entryRef);
    transaction.create(auditRef, {
      collection: "entries", documentId: entryId, action: "delete",
      actorUid: uid, actorEmail: request.auth.token.email || "",
      before: entry, after: null, occurredAt: FieldValue.serverTimestamp(),
    });
  });
  return { deleted: true };
});

export const setMonthLock = onCall(async (request) => {
  const uid = requireUid(request);
  await requireRole(uid, PERIOD_ROLES);
  const month = text(request.data?.month, "Month", 7);
  const locked = request.data?.locked;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || typeof locked !== "boolean") {
    throw new HttpsError("invalid-argument", "Choose a valid month and lock state.");
  }
  const periodRef = db.doc(`periods/${month}`);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(periodRef);
    const existing = snapshot.exists ? snapshot.data() : {};
    const auditRef = db.collection("auditLogs").doc();
    const actorEmail = request.auth.token.email || "";
    const after = {
      month, locked, updatedBy: uid, updatedByEmail: actorEmail,
      ...(locked ? { lockedBy: uid, lockedByEmail: actorEmail } : { unlockedBy: uid, unlockedByEmail: actorEmail }),
    };
    transaction.set(periodRef, {
      month, locked,
      createdBy: existing.createdBy || uid,
      createdAt: existing.createdAt || FieldValue.serverTimestamp(),
      updatedBy: uid,
      updatedByEmail: actorEmail,
      updatedAt: FieldValue.serverTimestamp(),
      auditEventId: auditRef.id,
      ...(locked ? { lockedBy: uid, lockedByEmail: actorEmail, lockedAt: FieldValue.serverTimestamp() }
        : { unlockedBy: uid, unlockedByEmail: actorEmail, unlockedAt: FieldValue.serverTimestamp() }),
    });
    transaction.create(auditRef, {
      collection: "periods", documentId: month, action: locked ? "lock" : "unlock",
      actorUid: uid, actorEmail, before: snapshot.exists ? existing : null, after,
      occurredAt: FieldValue.serverTimestamp(),
    });
  });
  return { month, locked };
});

export const requestUserChange = onCall(async (request) => {
  const uid = requireUid(request);
  const role = await requireRole(uid, CONTROL_ROLES);
  const action = request.data?.action;
  if (!["create", "delete", "role"].includes(action)) throw new HttpsError("invalid-argument", "Choose a valid account action.");

  let targetUid = "";
  let targetEmail = "";
  let targetRole = "";
  if (action === "create") {
    targetEmail = text(request.data?.email, "Email", 254).toLowerCase();
    targetRole = request.data?.role;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail) || !USER_ROLES.has(targetRole)) {
      throw new HttpsError("invalid-argument", "Enter a valid email and choose an access role.");
    }
    try {
      await auth.getUserByEmail(targetEmail);
      throw new HttpsError("already-exists", "This email already has a Firebase account.");
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      if (error.code !== "auth/user-not-found") throw error;
    }
  } else {
    targetUid = text(request.data?.targetUid, "User", 150);
    if (!targetUid || targetUid === uid) throw new HttpsError("failed-precondition", "You cannot change or delete your own account here.");
    const [profile, account] = await Promise.all([db.doc(`users/${targetUid}`).get(), auth.getUser(targetUid)]);
    await ensureManagerWillRemain(action, targetUid, request.data?.role);
    targetEmail = account.email || (profile.exists ? profile.data().email : "") || targetUid;
    if (action === "role") {
      targetRole = request.data?.role;
      if (!USER_ROLES.has(targetRole)) throw new HttpsError("invalid-argument", "Choose a valid access role.");
      if (profile.exists && targetRole === profile.data().role) throw new HttpsError("failed-precondition", "That user already has this role.");
    }
  }

  const requester = { uid, email: request.auth.token.email || "", role, approvedAt: new Date() };
  const requestRef = db.collection("userChangeRequests").doc();
  const auditRef = db.collection("auditLogs").doc();
  const requestData = {
    action, targetUid, targetEmail, targetRole,
    status: "pending", requiredApprovals: 2, approvals: [requester],
    requestedBy: uid, requestedByEmail: request.auth.token.email || "", requestedByRole: role,
    createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    updatedBy: uid, updatedByEmail: request.auth.token.email || "", auditEventId: auditRef.id,
  };
  await db.runTransaction(async (transaction) => {
    transaction.create(requestRef, requestData);
    transaction.create(auditRef, {
      collection: "userChangeRequests", documentId: requestRef.id, action: "create",
      actorUid: uid, actorEmail: request.auth.token.email || "", before: null,
      after: { action, targetUid, targetEmail, targetRole, status: "pending", requiredApprovals: 2, approvals: [requester], requestedBy: uid, requestedByEmail: request.auth.token.email || "", requestedByRole: role },
      occurredAt: FieldValue.serverTimestamp(),
    });
  });
  return { requestId: requestRef.id };
});

export const listAccountDirectory = onCall(async (request) => {
  const uid = requireUid(request);
  await requireRole(uid, CONTROL_ROLES);
  const profiles = await db.collection("users").get();
  const profileByUid = new Map(profiles.docs.map((profile) => [profile.id, profile.data()]));
  const authUsers = [];
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    authUsers.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);
  return {
    users: authUsers.map((account) => {
      const profile = profileByUid.get(account.uid) || {};
      return {
        id: account.uid,
        email: account.email || profile.email || "",
        role: profile.role || "",
        disabled: account.disabled,
      };
    }).sort((a, b) => a.email.localeCompare(b.email)),
  };
});

export const approveUserChange = onCall(async (request) => {
  const uid = requireUid(request);
  const role = await requireRole(uid, CONTROL_ROLES);
  const requestId = text(request.data?.requestId, "Request ID", 150);
  const requestRef = db.doc(`userChangeRequests/${requestId}`);
  const approvalAuditRef = db.collection("auditLogs").doc();
  const approver = { uid, email: request.auth.token.email || "", role, approvedAt: new Date() };
  let toProcess = null;

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(requestRef);
    if (!snapshot.exists) throw new HttpsError("not-found", "This access request was not found.");
    const data = snapshot.data();
    if (data.status !== "pending") throw new HttpsError("failed-precondition", "This request is no longer awaiting approval.");
    const approvals = Array.isArray(data.approvals) ? data.approvals : [];
    if (approvals.some((item) => item.uid === uid)) throw new HttpsError("already-exists", "You have already approved this request.");
    const nextApprovals = [...approvals, approver];
    const ready = nextApprovals.length >= 2;
    if (ready) {
      const approverProfiles = await Promise.all(nextApprovals.map((item) => transaction.get(db.doc(`users/${item.uid}`))));
      if (approverProfiles.some((profile) => !profile.exists || !CONTROL_ROLES.has(profile.data().role))) {
        throw new HttpsError("failed-precondition", "Both approvers must still have an authorized account role.");
      }
    }
    const updatedData = {
      ...data,
      approvals: nextApprovals,
      status: ready ? "processing" : "pending",
      updatedBy: uid,
      updatedByEmail: request.auth.token.email || "",
      ...(ready ? { processingBy: uid } : {}),
      auditEventId: approvalAuditRef.id,
    };
    transaction.update(requestRef, {
      approvals: nextApprovals,
      status: ready ? "processing" : "pending",
      updatedBy: uid,
      updatedByEmail: request.auth.token.email || "",
      updatedAt: FieldValue.serverTimestamp(),
      auditEventId: approvalAuditRef.id,
      ...(ready ? { processingBy: uid } : {}),
    });
    transaction.create(approvalAuditRef, {
      collection: "userChangeRequests", documentId: requestId, action: "approval",
      actorUid: uid, actorEmail: request.auth.token.email || "",
      before: data, after: updatedData, occurredAt: FieldValue.serverTimestamp(),
    });
    if (ready) toProcess = { ...data, approvals: nextApprovals };
  });

  if (!toProcess) return { status: "pending", approvals: 2 };
  try {
    const actionActor = { uid, email: request.auth.token.email || "" };
    if (toProcess.action !== "create") await ensureManagerWillRemain(toProcess.action, toProcess.targetUid, toProcess.targetRole);
    if (toProcess.action === "create") {
      const account = await auth.createUser({ email: toProcess.targetEmail, emailVerified: false, disabled: false });
      const after = {
        email: account.email, role: toProcess.targetRole,
        createdBy: toProcess.requestedBy, createdAt: new Date(),
        updatedBy: uid, updatedByEmail: actionActor.email, updatedAt: new Date(),
      };
      try {
        const batch = db.batch();
        batch.set(db.doc(`users/${account.uid}`), after);
        batch.create(db.collection("auditLogs").doc(), {
          collection: "users", documentId: account.uid, action: "create",
          actorUid: uid, actorEmail: actionActor.email, requestedBy: toProcess.requestedBy,
          approvals: toProcess.approvals, before: null, after, occurredAt: FieldValue.serverTimestamp(),
        });
        batch.update(requestRef, { status: "completed", targetUid: account.uid, updatedBy: uid, updatedByEmail: actionActor.email, updatedAt: FieldValue.serverTimestamp() });
        await batch.commit();
      } catch (error) {
        await auth.deleteUser(account.uid).catch(() => {});
        throw error;
      }
    } else {
      const profileRef = db.doc(`users/${toProcess.targetUid}`);
      const profileSnapshot = await profileRef.get();
      const before = profileSnapshot.exists ? profileSnapshot.data() : null;
      const auditRef = db.collection("auditLogs").doc();
      if (toProcess.action === "role") {
        const after = { ...(before || {}), email: toProcess.targetEmail, role: toProcess.targetRole, updatedBy: uid, updatedByEmail: actionActor.email, updatedAt: new Date() };
        const batch = db.batch();
        const profileChange = { email: toProcess.targetEmail, role: toProcess.targetRole, updatedBy: uid, updatedByEmail: actionActor.email, updatedAt: FieldValue.serverTimestamp() };
        if (profileSnapshot.exists) batch.update(profileRef, profileChange);
        else batch.set(profileRef, { ...profileChange, createdBy: toProcess.requestedBy, createdAt: FieldValue.serverTimestamp() });
        batch.create(auditRef, {
          collection: "users", documentId: toProcess.targetUid, action: "role-change",
          actorUid: uid, actorEmail: actionActor.email, requestedBy: toProcess.requestedBy,
          approvals: toProcess.approvals, before, after, occurredAt: FieldValue.serverTimestamp(),
        });
        batch.update(requestRef, { status: "completed", updatedBy: uid, updatedByEmail: actionActor.email, updatedAt: FieldValue.serverTimestamp() });
        await batch.commit();
      } else {
        await auth.deleteUser(toProcess.targetUid);
        const batch = db.batch();
        batch.delete(profileRef);
        batch.create(auditRef, {
          collection: "users", documentId: toProcess.targetUid, action: "delete",
          actorUid: uid, actorEmail: actionActor.email, requestedBy: toProcess.requestedBy,
          approvals: toProcess.approvals, before: before || { email: toProcess.targetEmail, role: null }, after: null, occurredAt: FieldValue.serverTimestamp(),
        });
        batch.update(requestRef, { status: "completed", updatedBy: uid, updatedByEmail: actionActor.email, updatedAt: FieldValue.serverTimestamp() });
        await batch.commit();
      }
    }
    return { status: "completed", action: toProcess.action, email: toProcess.targetEmail };
  } catch (error) {
    logger.error("Approved account change failed", { requestId, error });
    await requestRef.update({ status: "failed", failureMessage: "The approved account change could not be completed. Review Firebase Authentication and the user profile.", updatedBy: uid, updatedByEmail: request.auth.token.email || "", updatedAt: FieldValue.serverTimestamp() });
    if (error instanceof HttpsError) throw error;
    throw new HttpsError("internal", "The approved account change could not be completed. Review the request in Account administration.");
  }
});

async function auditWrite(event, collectionName, documentId) {
  const beforeSnapshot = event.data?.before;
  const afterSnapshot = event.data?.after;
  if (!beforeSnapshot?.exists && !afterSnapshot?.exists) return;
  const before = beforeSnapshot?.exists ? beforeSnapshot.data() : null;
  const after = afterSnapshot?.exists ? afterSnapshot.data() : null;
  if (beforeSnapshot?.exists && !afterSnapshot?.exists) {
    const atomicDeleteAudit = await db.doc(`auditLogs/entry-delete-${documentId}`).get();
    if (atomicDeleteAudit.exists) return;
  }
  // Callable writes create their audit record in the same transaction. A changed marker
  // means that atomic record already covers this event; unchanged markers remain eligible
  // for the trigger fallback (for example, a server-side recovery status update).
  if (after?.auditEventId && after.auditEventId !== before?.auditEventId) {
    const atomicAudit = await db.doc(`auditLogs/${after.auditEventId}`).get();
    if (atomicAudit.exists) return;
  }
  const actorUid = after?.updatedBy || after?.createdBy || after?.requestedBy || before?.updatedBy || before?.createdBy || before?.requestedBy || "system";
  let actorEmail = after?.updatedByEmail || after?.createdByEmail || after?.requestedByEmail || before?.updatedByEmail || before?.createdByEmail || before?.requestedByEmail || "";
  if (!actorEmail && actorUid !== "system") {
    const profile = await db.doc(`users/${actorUid}`).get().catch(() => null);
    actorEmail = profile?.data()?.email || (await auth.getUser(actorUid).then((item) => item.email || "").catch(() => ""));
  }
  const auditRef = db.doc(`auditLogs/${event.id}`);
  try {
    await auditRef.create({
      collection: collectionName,
      documentId,
    action: beforeSnapshot?.exists && !afterSnapshot?.exists ? "delete" : beforeSnapshot?.exists ? "update" : "create",
      actorUid,
      actorEmail,
      before,
      after,
      occurredAt: event.time ? new Date(event.time) : FieldValue.serverTimestamp(),
    });
  } catch (error) {
    if (error.code !== 6 && error.code !== "already-exists") throw error;
  }
}

export const auditEntries = onDocumentWritten({ document: "entries/{entryId}", retry: true }, (event) => auditWrite(event, "entries", event.params.entryId));
export const auditSuppliers = onDocumentWritten({ document: "suppliers/{supplierId}", retry: true }, (event) => auditWrite(event, "suppliers", event.params.supplierId));
export const auditPeriods = onDocumentWritten({ document: "periods/{periodId}", retry: true }, (event) => auditWrite(event, "periods", event.params.periodId));
export const auditUserRequests = onDocumentWritten({ document: "userChangeRequests/{requestId}", retry: true }, (event) => auditWrite(event, "userChangeRequests", event.params.requestId));
