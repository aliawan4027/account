import { useEffect, useMemo, useState } from "react";
import {
  onAuthStateChanged,
  EmailAuthProvider,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  browserSessionPersistence,
} from "firebase/auth";
import { auth, connectPayrollAuth, createAuthLogin, PAYROLL_DB2_EMAILS, payrollAuth } from "./firebase.js";
import {
  collection, doc, getDoc, getDocs, onSnapshot, orderBy, query,
  getDocsFromServer, limit, runTransaction, serverTimestamp, startAfter, where, writeBatch,
} from "firebase/firestore";
import { db, payrollDb } from "./firestore.js";

const FREQUENT = [
  "BUNNINGS", "COMET TRANSPORT", "CONCEPT FASTENERS", "F&SONS / ATA TRANSPORT",
  "JET COURIERS", "LMATS", "METROL", "NEPEAN (GALSERVE)", "NEPEAN (WELDLOCK)",
  "PROFILETEK", "SOUTHERN STEEL SUPPLIES", "STEELFORCE (INFRABUILD)", "SPECFAST",
  "UNITED FASTENERS", "UNITED STEEL / CALIBRE STEEL", "VALMONT (INDUSTRIAL GALVANISERS)",
  "VULCAN STEEL", "WELDQUIP", "SUPERTIGER", "SUPAGAS", "Dulux",
];
const OCCASIONAL = [
  "AECTL", "ANDT", "ATLASABBRASSIVE", "BENDCO", "BOC", "BORGER CRANE", "CSF", "DYSON",
  "DURABLE", "ETEX", "GH MILLOT", "HENRY BROS", "HAYMANN", "GRANO", "HILLS & BLASTS",
  "HERZOG STEEL", "INDEP STEEL", "HILTI", "KENNARDS", "MACARTHUR STEEL", "MARIO & SONS",
  "MCH ENG", "PROGRESS COURIER", "PROFILE 17", "REMONDIS", "STRONGHOLD ENG", "TECH POWDER",
  "UNIQUE METAL", "SWIFT COURIER", "SANTANA", "VALMONT COATING", "WEBFORGE PANEL",
  "WOODEN PANEL", "WURTH", "WATTYL",
];
const SUBCONTRACTORS = [
  "CMC FAB / MOYLE TRANSPORT", "YOUSUF EL RASHID", "BISMILLAH KHAN", "MAAZ ALI SHAH",
  "ADNAN BACHA", "SYDNEY STEEL PROJECTS", "AUSPRO RIGGING", "FABREKATE", "AXCON",
  "ESPSTEEL", "X-METAL", "SIKANDER", "BSHAR HASSEN", "YAYHA QAZI", "FARMAN ALI",
  "ALI AKBAR", "CHARLIE", "ZEESHAN",
];
const DEFAULT_TAX_EMPLOYEES = [
  "Farhan Shahid", "Shafia Farhan", "Anique Mansab", "Faraz Ali Khan", "Saqib Hussain",
  "Furqan Munir", "Ayaz Bukhari", "Charlie Tamanui", "Sikander Khan", "Mikayla Watson",
  "Sington Cao", "Yasir Mehmood", "Keelan Tamanui", "Micheal Speelman", "Imran Hanslo", "Omer Yasin",
].map((name) => ({ id: `default_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")}`, name }));
const TAX_MONTHS = ["July", "August", "September", "October", "November", "December", "January", "February", "March", "April", "May", "June"];
const TAX_MONTH_SHORT = ["JUL", "AUG", "SEPT", "OCT", "NOV", "DEC", "JAN", "FEB", "MAR", "APR", "MAY", "JUN"];
const TAX_FIELDS = [
  { key: "ordinary", label: "Ordinary" }, { key: "paygTax", label: "PAYG Tax" },
  { key: "super", label: "Super" }, { key: "reimb", label: "Reimb" }, { key: "netPay", label: "Net Pay" },
];
const INDIRECT_COST_ITEMS = [
  { group: "Rent", item: "Nylard", frequency: "Monthly" },
  { group: "Utilities", item: "Origin Energy (Electricity, Gas)" },
  { group: "Utilities", item: "Waste Collection (JJ Waste)" },
  { group: "Utilities", item: "Sydney Water" },
  { group: "Phone Internet", item: "Phone (Optus, TPG, Vocus)" },
  { group: "Phone Internet", item: "Internet (TPG, Superloop)" },
  { group: "Facility Maintenance", item: "Waste Collection (JJ Waste)" },
  { group: "Facility Maintenance", item: "Repairs (Eilbeck, ATS, Misc Repairs)" },
  { group: "Council Strata", item: "Council Rates (Bayside, Campbelltown, Liverpool)" },
  { group: "Council Strata", item: "Strata Collective" },
  { group: "ASIC Renewals", item: "ASIC Renewals" },
  { group: "ASIC Renewals", item: "ICARE Workers Compensation" },
  { group: "ASIC Renewals", item: "Bizcover Public Liability" },
  ...["Rego Renewals & CTP", "Motor Insurances", "Service & Maintenance", "Tolls", "Hire Purchase", "Fuel", "Accounting"].map((item) => ({ group: "Vehicles", item })),
  ...["Subscriptions", "3D SAFETY", "Amenities & Reimbursements", "ADDLER", "Office Works", "Sydney Tools"].map((item) => ({ group: "Misc Direct Costs", item })),
];
const INDIRECT_ACCOUNTS = INDIRECT_COST_ITEMS.map((item) => ({
  ...item,
  account: `${item.group} — ${item.item}`,
}));
const INDIRECT_GROUPS = [...new Set(INDIRECT_COST_ITEMS.map((item) => item.group))].map((group) => ({
  group,
  items: INDIRECT_ACCOUNTS.filter((item) => item.group === group),
}));
const ROLE_LABELS = {
  admin: "Account Administrator",
  ceo_director: "Director",
  accountant: "Accountant",
  cfo: "Chief Financial Officer",
  monitor_1: "Ops Manager",
  monitor_2: "Production Manager",
  business_development_manager: "Business Development Manager",
};
const WORK_IN_PROGRESS_PAGES = {
  timesheet: { title: "Time Sheet", icon: "calendar" },
  payroll: { title: "Pay Roll", icon: "wallet" },
  taxes: { title: "Taxes", icon: "wallet" },
  "offshore-cost": { title: "Off Shore", icon: "briefcase" },
  "outstanding-payables": { title: "Outstanding Payables", icon: "chart" },
  "claims-submitted": { title: "Claims Submitted", icon: "chart" },
  "claims-received": { title: "Claims Received", icon: "chart" },
  "security-refund-received": { title: "Security Refund Received", icon: "wallet" },
  "security-refund-pending": { title: "Security Refund Pending", icon: "wallet" },
};
const VIEW_LABELS = {
  overview: "Overview",
  summary: "Summary",
  administration: "Account Administration",
  settings: "Settings",
  audit: "Audit Log",
  ...Object.fromEntries(Object.entries(WORK_IN_PROGRESS_PAGES).map(([key, page]) => [key, page.title])),
};
const EDIT_ROLES = new Set(["ceo_director", "accountant", "cfo"]);
EDIT_ROLES.add("business_development_manager");
const ACCOUNT_ROLES = new Set(["admin", "ceo_director", "cfo"]);
const PERIOD_ROLES = new Set(["ceo_director", "cfo"]);
const AUDIT_ROLES = new Set(["ceo_director", "cfo"]);
const TAX_ROLES = new Set(["ceo_director", "accountant", "cfo", "business_development_manager"]);
const CATEGORY_LABELS = { frequent: "Frequent Suppliers", occasional: "Occasional Suppliers", indirect: "Indirect Cost", subcontractors: "Subcontractors" };
const SETTINGS_ROLES = new Set(["ceo_director", "cfo", "accountant", "business_development_manager", "monitor_1", "monitor_2"]);
const EXPORT_ROLES = new Set(["ceo_director", "cfo", "business_development_manager"]);
const CURRENCY = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" });

function monthValue(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}
function isoWeekValue(date = new Date()) {
  const thursday = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  thursday.setUTCDate(thursday.getUTCDate() - ((thursday.getUTCDay() + 6) % 7) + 3);
  const firstThursday = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  firstThursday.setUTCDate(firstThursday.getUTCDate() - ((firstThursday.getUTCDay() + 6) % 7) + 3);
  const week = 1 + Math.round((thursday - firstThursday) / (7 * 24 * 60 * 60 * 1000));
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}
function isoWeekRange(value) {
  const match = /^(\d{4})-W(\d{2})$/.exec(value || "");
  if (!match) return null;
  const year = Number(match[1]); const week = Number(match[2]);
  if (week < 1 || week > 53) return null;
  const firstThursday = new Date(Date.UTC(year, 0, 4));
  firstThursday.setUTCDate(firstThursday.getUTCDate() - ((firstThursday.getUTCDay() + 6) % 7) + 3);
  const monday = new Date(firstThursday);
  monday.setUTCDate(monday.getUTCDate() - 3 + (week - 1) * 7);
  const sunday = new Date(monday);
  sunday.setUTCDate(sunday.getUTCDate() + 6);
  const start = monday.toISOString().slice(0, 10);
  const end = sunday.toISOString().slice(0, 10);
  return isoWeekValue(new Date(`${start}T00:00:00`)) === value ? { start, end } : null;
}
function dateRangeLabel(start, end) {
  if (!start || !end) return "Choose a valid date range";
  const formatter = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `${formatter.format(new Date(`${start}T00:00:00Z`))} – ${formatter.format(new Date(`${end}T00:00:00Z`))}`;
}
function monthLabel(value, short = false) {
  const [year, month] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en-AU", { month: short ? "short" : "long", year: "2-digit" })
    .format(new Date(year, month - 1, 1));
}
function formatAmount(value) {
  const amount = Number(value || 0);
  if (!amount) return "—";
  return amount < 0 ? `(${CURRENCY.format(Math.abs(amount))})` : CURRENCY.format(amount);
}
function titleCase(value) {
  return String(value || "").replace(/(^|[\s—-])(\p{L})/gu, (_, prefix, letter) => `${prefix}${letter.toLocaleUpperCase("en-AU")}`);
}
function normalized(value) { return String(value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-AU"); }
function normalizedReference(value) { return normalized(value).replace(/[\s-]/g, ""); }
function isLikelyDuplicate(left, right) {
  if (left.category !== right.category || normalized(left.supplier) !== normalized(right.supplier) || left.type !== right.type) return false;
  const reference = normalizedReference(left.ref);
  if (left.category === "subcontractors") {
    return Boolean(reference && reference === normalizedReference(right.ref)
      && left.date === right.date
      && normalized(left.projectCode) === normalized(right.projectCode)
      && normalized(left.approvedBy) === normalized(right.approvedBy)
      && normalized(left.timesheetPeriodEnding) === normalized(right.timesheetPeriodEnding)
      && Number(left.debit || 0) === Number(right.debit || 0)
      && Number(left.credit || 0) === Number(right.credit || 0));
  }
  return Boolean(reference && reference === normalizedReference(right.ref));
}
function findDuplicate(entries, candidate, ignoredId = "") {
  return entries.find((entry) => entry.id !== ignoredId && isLikelyDuplicate(candidate, entry));
}
function duplicateMessage(entry) {
  return `Invoice/reference ${entry.ref} already exists for ${entry.supplier}. Project Code, PO #, date, amount, and description may repeat.`;
}
function errorMessage(error) {
  const code = error?.code || "";
  if (code === "auth/operation-not-allowed") return "Email/Password sign-in is not enabled in the payroll Firebase project.";
  if (code === "permission-denied") return "Access was denied. Check your account role and Firestore rules.";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) {
    return "Email or password is incorrect.";
  }
  if (code.includes("network-request-failed")) return "Network connection failed. Check your connection and try again.";
  if (code.includes("email-already-in-use")) return "That email already has a Firebase login. On Spark, change an existing login's password in Firebase Console; this form creates passwords for new approved logins.";
  if (code.includes("weak-password")) return "Choose a password with at least 6 characters.";
  return error?.message || "Something went wrong. Please try again.";
}

export default function App() {
  const [user, setUser] = useState(null);
  const [payrollUser, setPayrollUser] = useState(null);
  const [payrollAuthReady, setPayrollAuthReady] = useState(false);
  const [role, setRole] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [view, setView] = useState("overview");
  const [category, setCategory] = useState("frequent");
  const [month, setMonth] = useState(monthValue());
  const [colorMode, setColorMode] = useState(() => localStorage.getItem("pwcf-color-mode") || "light");
  const [colorScheme, setColorScheme] = useState(() => localStorage.getItem("pwcf-color-scheme") || "teal");
  const [suppliers, setSuppliers] = useState([]);
  const [entries, setEntries] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [supplierArchives, setSupplierArchives] = useState([]);
  const [taxEmployees, setTaxEmployees] = useState([]);
  const [taxPeriods, setTaxPeriods] = useState([]);
  const [managedUsers, setManagedUsers] = useState([]);
  const [userChangeRequests, setUserChangeRequests] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditCursor, setAuditCursor] = useState(null);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [payrollAuditLogs, setPayrollAuditLogs] = useState([]);
  const [payrollAuditCursor, setPayrollAuditCursor] = useState(null);
  const [payrollAuditHasMore, setPayrollAuditHasMore] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [selectedSupplier, setSelectedSupplier] = useState("");
  const [dataError, setDataError] = useState("");
  const [notice, setNotice] = useState("");
  const [editingEntry, setEditingEntry] = useState(null);
  const [showSupplierForm, setShowSupplierForm] = useState(false);
  const [showImportForm, setShowImportForm] = useState(false);
  const [payablesExpanded, setPayablesExpanded] = useState(true);
  const [receivablesExpanded, setReceivablesExpanded] = useState(false);

  useEffect(() => onAuthStateChanged(payrollAuth, (nextUser) => {
    setPayrollUser(nextUser);
    setPayrollAuthReady(true);
  }), []);

  useEffect(() => onAuthStateChanged(auth, async (nextUser) => {
    setUser(nextUser);
    setRole(null);
    setProfileError("");
    if (!nextUser) { setAuthReady(true); return; }
    try {
      const profile = await getDoc(doc(db, "users", nextUser.uid));
      if (profile.exists() && profile.data().active !== false && ROLE_LABELS[profile.data().role]) {
        setRole(profile.data().role);
      } else {
        const inviteQuery = query(collection(db, "userChangeRequests"),
          where("action", "==", "create"), where("targetEmail", "==", (nextUser.email || "").toLowerCase()), where("status", "==", "ready"));
        const invites = await getDocs(inviteQuery);
        const invite = invites.docs.find((item) => item.data().targetUid === nextUser.uid);
        if (!invite) {
          setProfileError(profile.exists() && profile.data().active === false
            ? "Access to this application has been revoked. Contact an account administrator."
            : "This login has no approved application role yet. Ask the Director to set its password after approval.");
        } else {
          const requestData = invite.data();
          const actorEmail = nextUser.email || "";
          const auditRef = doc(collection(db, "auditLogs"));
          const requestAuditRef = doc(collection(db, "auditLogs"));
          const profileData = {
            email: actorEmail, role: requestData.targetRole, active: true,
            createdBy: requestData.requestedBy, createdAt: serverTimestamp(),
            updatedBy: nextUser.uid, updatedByEmail: actorEmail, updatedAt: serverTimestamp(), auditEventId: auditRef.id,
            provisioningRequestId: invite.id,
          };
          const completedRequest = {
            ...requestData, status: "completed", targetUid: nextUser.uid,
            updatedBy: nextUser.uid, updatedByEmail: actorEmail, updatedAt: serverTimestamp(), auditEventId: requestAuditRef.id,
          };
          const batch = writeBatch(db);
          batch.set(doc(db, "users", nextUser.uid), profileData);
          batch.update(invite.ref, { status: "completed", targetUid: nextUser.uid, updatedBy: nextUser.uid, updatedByEmail: actorEmail, updatedAt: serverTimestamp(), auditEventId: requestAuditRef.id });
          batch.set(auditRef, {
            collection: "users", documentId: nextUser.uid, action: "create",
            actorUid: nextUser.uid, actorEmail, requestedBy: requestData.requestedBy,
            approvals: requestData.approvals, before: null, after: profileData, occurredAt: serverTimestamp(),
          });
          batch.set(requestAuditRef, {
            collection: "userChangeRequests", documentId: invite.id, action: "approval",
            actorUid: nextUser.uid, actorEmail, before: requestData, after: completedRequest, occurredAt: serverTimestamp(),
          });
          await batch.commit();
          setRole(requestData.targetRole);
        }
      }
    } catch (error) {
      setProfileError(errorMessage(error));
    } finally {
      setAuthReady(true);
    }
  }), []);

  useEffect(() => {
    if (!user) return undefined;
    return onSnapshot(doc(db, "users", user.uid), (snapshot) => {
      if (!snapshot.exists()) return;
      const data = snapshot.data();
      if (data.active === false) {
        setRole(null);
        setProfileError("Access to this application has been revoked. Contact an account administrator.");
      } else if (ROLE_LABELS[data.role]) {
        setRole(data.role);
        setProfileError("");
      }
    }, (error) => setProfileError(errorMessage(error)));
  }, [user]);

  useEffect(() => {
    if (!user || !role) return undefined;
    setDataError("");
    const stops = [];
    if (role !== "admin") {
      stops.push(onSnapshot(collection(db, "suppliers"), (snapshot) => {
        setSuppliers(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      }, (error) => setDataError(`Supplier list: ${errorMessage(error)}`)));
      stops.push(onSnapshot(collection(db, "entries"), (snapshot) => {
        setEntries(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).filter((item) => item.deleted !== true));
      }, (error) => setDataError(`Ledger entries: ${errorMessage(error)}`)));
      stops.push(onSnapshot(collection(db, "periods"), (snapshot) => {
        setPeriods(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      }, (error) => setDataError(`Month locks: ${errorMessage(error)}`)));
      stops.push(onSnapshot(collection(db, "supplierArchives"), (snapshot) => {
        setSupplierArchives(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      }, (error) => setDataError(`Archived directory items: ${errorMessage(error)}`)));
    }
    if (ACCOUNT_ROLES.has(role)) {
      stops.push(onSnapshot(collection(db, "users"), (snapshot) => {
        setManagedUsers(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
          .sort((a, b) => (a.email || "").localeCompare(b.email || "")));
      }, (error) => setDataError(`Account list: ${errorMessage(error)}`)));
      stops.push(onSnapshot(collection(db, "userChangeRequests"), (snapshot) => {
        setUserChangeRequests(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
          .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)));
      }, (error) => setDataError(`Account requests: ${errorMessage(error)}`)));
    }
    if (AUDIT_ROLES.has(role) && view === "audit") {
      setAuditLogs([]); setAuditCursor(null); setAuditHasMore(false);
      setPayrollAuditLogs([]); setPayrollAuditCursor(null); setPayrollAuditHasMore(false);
      stops.push(onSnapshot(query(collection(db, "auditLogs"), orderBy("occurredAt", "desc"), limit(80)), (snapshot) => {
        const newest = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
        setAuditLogs((current) => {
          const merged = new Map(newest.map((item) => [item.id, item]));
          current.forEach((item) => { if (!merged.has(item.id)) merged.set(item.id, item); });
          return [...merged.values()].sort((a, b) => (b.occurredAt?.seconds || 0) - (a.occurredAt?.seconds || 0));
        });
        setAuditCursor((current) => current || snapshot.docs.at(-1) || null);
        setAuditHasMore(snapshot.size === 80);
      }, (error) => setDataError(`Audit log: ${errorMessage(error)}`)));
      if (payrollUser && payrollUser.email?.toLowerCase() === user?.email?.toLowerCase()) {
        stops.push(onSnapshot(query(collection(payrollDb, "taxAuditLogs"), orderBy("occurredAt", "desc"), limit(80)), (snapshot) => {
          const newest = snapshot.docs.map((item) => ({ id: `db2_${item.id}`, ...item.data() }));
          setPayrollAuditLogs((current) => {
            const merged = new Map(newest.map((item) => [item.id, item]));
            current.forEach((item) => { if (!merged.has(item.id)) merged.set(item.id, item); });
            return [...merged.values()].sort((a, b) => (b.occurredAt?.seconds || 0) - (a.occurredAt?.seconds || 0));
          });
          setPayrollAuditCursor((current) => current || snapshot.docs.at(-1) || null);
          setPayrollAuditHasMore(snapshot.size === 80);
        }, (error) => setDataError(`Payroll audit log: ${errorMessage(error)}`)));
      }
    }
    return () => stops.forEach((stop) => stop());
  }, [user, payrollUser, role, view]);

  useEffect(() => {
    if (!payrollUser || payrollUser.email?.toLowerCase() !== user?.email?.toLowerCase() || !["taxes", "summary"].includes(view)) return undefined;
    const stops = [];
    if (view === "taxes") stops.push(onSnapshot(collection(payrollDb, "taxEmployees"), (snapshot) => {
      setTaxEmployees(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
    }, (error) => setDataError(`Tax employee list: ${errorMessage(error)}`)));
    const stopPeriods = onSnapshot(collection(payrollDb, "taxPeriods"), (snapshot) => {
      setTaxPeriods(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
    }, (error) => setDataError(`Tax payroll records: ${errorMessage(error)}`));
    stops.push(stopPeriods);
    return () => stops.forEach((stop) => stop());
  }, [user, payrollUser, role, view]);

  async function loadOlderAudit() {
    const hasDb1 = Boolean(auditCursor && auditHasMore);
    const hasDb2 = Boolean(payrollAuditCursor && payrollAuditHasMore && payrollUser);
    if ((!hasDb1 && !hasDb2) || auditLoading) return;
    setAuditLoading(true);
    try {
      const [db1Snapshot, db2Snapshot] = await Promise.all([
        hasDb1 ? getDocs(query(collection(db, "auditLogs"), orderBy("occurredAt", "desc"), startAfter(auditCursor), limit(80))) : Promise.resolve(null),
        hasDb2 ? getDocs(query(collection(payrollDb, "taxAuditLogs"), orderBy("occurredAt", "desc"), startAfter(payrollAuditCursor), limit(80))) : Promise.resolve(null),
      ]);
      if (db1Snapshot) {
        const older = db1Snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
        setAuditLogs((current) => {
          const merged = new Map(current.map((item) => [item.id, item]));
          older.forEach((item) => { if (!merged.has(item.id)) merged.set(item.id, item); });
          return [...merged.values()].sort((a, b) => (b.occurredAt?.seconds || 0) - (a.occurredAt?.seconds || 0));
        });
        if (db1Snapshot.docs.length) setAuditCursor(db1Snapshot.docs.at(-1));
        setAuditHasMore(db1Snapshot.size === 80);
      }
      if (db2Snapshot) {
        const older = db2Snapshot.docs.map((item) => ({ id: `db2_${item.id}`, ...item.data() }));
        setPayrollAuditLogs((current) => {
          const merged = new Map(current.map((item) => [item.id, item]));
          older.forEach((item) => { if (!merged.has(item.id)) merged.set(item.id, item); });
          return [...merged.values()].sort((a, b) => (b.occurredAt?.seconds || 0) - (a.occurredAt?.seconds || 0));
        });
        if (db2Snapshot.docs.length) setPayrollAuditCursor(db2Snapshot.docs.at(-1));
        setPayrollAuditHasMore(db2Snapshot.size === 80);
      }
    } catch (error) { setDataError(`Could not load older audit history: ${errorMessage(error)}`); }
    finally { setAuditLoading(false); }
  }

  async function signOutEverywhere() {
    await Promise.allSettled([signOut(auth), signOut(payrollAuth)]);
  }

  const canEdit = EDIT_ROLES.has(role);
  const canManageAccounts = ACCOUNT_ROLES.has(role);
  const canManagePeriods = PERIOD_ROLES.has(role);
  const canUseSettings = SETTINGS_ROLES.has(role);
  const canExport = EXPORT_ROLES.has(role);
  const hasPayrollAccess = PAYROLL_DB2_EMAILS.includes((user?.email || "").toLowerCase());
  const canViewTaxes = hasPayrollAccess;
  const canEditTaxes = hasPayrollAccess;
  const standardSuppliers = category === "frequent" ? FREQUENT : category === "occasional" ? OCCASIONAL : category === "indirect" ? INDIRECT_ACCOUNTS.map((item) => item.account) : category === "subcontractors" ? SUBCONTRACTORS : [];
  const allSuppliers = useMemo(() => [...new Set([
    ...standardSuppliers.filter((name) => !supplierArchives.some((item) => item.category === category && item.name.toLowerCase() === name.toLowerCase())),
    ...suppliers.filter((supplier) => supplier.category === category && !supplierArchives.some((item) => item.category === category && item.name.toLowerCase() === supplier.name.toLowerCase())).map((supplier) => supplier.name).filter(Boolean),
  ])].sort((a, b) => a.localeCompare(b)), [standardSuppliers, suppliers, supplierArchives, category]);
  const categoryEntries = useMemo(() => entries.filter((entry) => entry.category === category), [entries, category]);
  const historySuppliers = useMemo(() => [...new Set([...allSuppliers, ...categoryEntries.map((entry) => entry.supplier).filter(Boolean)])].sort((a, b) => a.localeCompare(b)), [allSuppliers, categoryEntries]);
  const supplierDirectory = useMemo(() => allSuppliers.map((name) => ({ name, custom: suppliers.some((item) => item.category === category && item.name === name) })), [allSuppliers, suppliers, category]);
  useEffect(() => {
    localStorage.setItem("pwcf-color-mode", colorMode);
    localStorage.setItem("pwcf-color-scheme", colorScheme);
    document.documentElement.dataset.theme = colorMode;
    document.documentElement.dataset.scheme = colorScheme;
  }, [colorMode, colorScheme]);
  const supplierEntries = useMemo(() => categoryEntries
    .filter((entry) => !selectedSupplier || entry.supplier === selectedSupplier)
    .sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0)),
  [categoryEntries, selectedSupplier]);

  async function changeCategory(nextCategory) {
    setCategory(nextCategory);
    setView(nextCategory);
    setSelectedSupplier("");
  }
  async function addSupplier(name) {
    const clean = name.trim().replace(/\s+/g, " ");
    if (!clean) return;
    if (allSuppliers.some((item) => item.toLowerCase() === clean.toLowerCase())) throw new Error("That supplier is already in this list.");
    if (supplierArchives.some((item) => item.category === category && item.name.toLowerCase() === clean.toLowerCase())) throw new Error("That item was removed from this directory and cannot be added again.");
    const supplierRef = doc(collection(db, "suppliers"));
    const auditRef = doc(collection(db, "auditLogs"));
    const actorEmail = user.email || "";
    const after = { category, name: clean, isCustom: true, createdBy: user.uid, createdByEmail: actorEmail, updatedBy: user.uid, updatedByEmail: actorEmail, auditEventId: auditRef.id, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
    const batch = writeBatch(db);
    batch.set(supplierRef, after);
    batch.set(auditRef, { collection: "suppliers", documentId: supplierRef.id, action: "create", actorUid: user.uid, actorEmail, before: null, after, occurredAt: serverTimestamp() });
    await batch.commit();
    setSelectedSupplier(clean);
    setNotice(`${clean} added to ${CATEGORY_LABELS[category].toLowerCase()}.`);
  }
  async function archiveSupplier(name) {
    if (!window.confirm(`Remove ${name} from the ${CATEGORY_LABELS[category]} directory? Past transactions will stay in the ledger and audit history.`)) return;
    const archiveRef = doc(db, "supplierArchives", supplierArchiveId(category, name));
    const auditRef = doc(collection(db, "auditLogs"));
    const actorEmail = user.email || "";
    const after = { category, name, createdBy: user.uid, createdByEmail: actorEmail, createdAt: serverTimestamp(), updatedBy: user.uid, updatedByEmail: actorEmail, updatedAt: serverTimestamp(), auditEventId: auditRef.id };
    const batch = writeBatch(db);
    batch.set(archiveRef, after);
    batch.set(auditRef, { collection: "supplierArchives", documentId: archiveRef.id, action: "archive", actorUid: user.uid, actorEmail, before: null, after, occurredAt: serverTimestamp() });
    await batch.commit();
    if (selectedSupplier === name) setSelectedSupplier("");
    setNotice(`${name} removed from the directory. Past transactions remain available.`);
  }
  async function saveEntry(values) {
    const archivedChoice = supplierArchives.some((item) => item.category === category && item.name.toLowerCase() === values.supplier.toLowerCase());
    if (archivedChoice && (!editingEntry?.id || editingEntry.supplier.toLowerCase() !== values.supplier.toLowerCase())) {
      throw new Error("This directory item was removed and is unavailable for new entries.");
    }
    const debit = Number(values.debit || 0);
    const credit = Number(values.credit || 0);
    if ((debit > 0) === (credit > 0) || debit < 0 || credit < 0 || debit > 999999999 || credit > 999999999) {
      throw new Error("Enter a valid amount in either Debit or Credit, not both.");
    }
    const payload = {
      category, supplier: values.supplier, date: values.date, type: debit > 0 ? "EXPENSE" : "PAYMENT",
      ref: values.ref.trim(), projectCode: values.projectCode.trim(), poNumber: values.poNumber.trim(),
      approvedBy: values.approvedBy.trim(), timesheetPeriodEnding: values.timesheetPeriodEnding.trim(),
      costGroup: category === "indirect" ? (INDIRECT_ACCOUNTS.find((item) => item.account === values.supplier)?.group || "Custom costs") : "",
      description: values.description.trim(), debit, credit, periodKey: values.date ? values.date.slice(0, 7) : "undated",
      invoicePublicId: values.invoicePublicId || "", invoiceVersion: Number(values.invoiceVersion || 0),
      invoiceFormat: values.invoiceFormat || "", invoiceFileName: values.invoiceFileName || "",
      supplierId: suppliers.find((item) => item.category === category && item.name === values.supplier)?.id || "",
      deleted: false,
    };
    if (findDuplicate(entries, payload, editingEntry?.id)) throw new Error(duplicateMessage(payload));
    const currentSupplierRows = await getDocsFromServer(query(collection(db, "entries"),
      where("category", "==", category), where("supplier", "==", values.supplier)));
    if (findDuplicate(currentSupplierRows.docs.map((item) => ({ id: item.id, ...item.data() })).filter((item) => item.deleted !== true), payload, editingEntry?.id)) {
      throw new Error(duplicateMessage(payload));
    }
    const entryRef = editingEntry?.id ? doc(db, "entries", editingEntry.id) : doc(collection(db, "entries"));
    const auditRef = doc(collection(db, "auditLogs"));
    const actorEmail = user.email || "";
    await runTransaction(db, async (transaction) => {
      const oldSnapshot = editingEntry?.id ? await transaction.get(entryRef) : null;
      if (oldSnapshot && !oldSnapshot.exists()) throw new Error("This entry no longer exists. Refresh the page and try again.");
      const before = oldSnapshot?.data() || null;
      const after = {
        ...payload,
        ...(before ? { createdBy: before.createdBy, createdByEmail: before.createdByEmail, createdAt: before.createdAt } : { createdBy: user.uid, createdByEmail: actorEmail, createdAt: serverTimestamp() }),
        updatedBy: user.uid, updatedByEmail: actorEmail, updatedAt: serverTimestamp(), auditEventId: auditRef.id,
      };
      transaction.set(entryRef, after);
      transaction.set(auditRef, { collection: "entries", documentId: entryRef.id, action: before ? "update" : "create", actorUid: user.uid, actorEmail, before, after, occurredAt: serverTimestamp() });
    });
    setNotice(editingEntry?.id ? "Entry updated." : "Entry added.");
    setEditingEntry(null);
  }
  async function importEntries(rows, supplier) {
    if (supplierArchives.some((item) => item.category === category && item.name.toLowerCase() === supplier.toLowerCase())) {
      throw new Error("This directory item was removed and is unavailable for new imports.");
    }
    const staged = rows.map(({ sourceBalance, ...row }) => ({ ...row, category, supplier,
      approvedBy: row.approvedBy || "", timesheetPeriodEnding: row.timesheetPeriodEnding || "",
      poNumber: row.poNumber || "", description: row.description || "",
      costGroup: category === "indirect" ? (INDIRECT_ACCOUNTS.find((item) => item.account === supplier)?.group || "Custom costs") : "" }));
    const lockedIds = new Set(periods.filter((period) => period.locked).map((period) => period.id));
    let rowsToImport = staged;
    let skippedDuplicates = 0;
    if (category === "subcontractors") {
      const currentSupplierRows = await getDocsFromServer(query(collection(db, "entries"),
        where("category", "==", category), where("supplier", "==", supplier)));
      const existing = currentSupplierRows.docs.map((item) => ({ id: item.id, ...item.data() })).filter((item) => item.deleted !== true);
      const seen = [];
      rowsToImport = staged.filter((row) => {
        if (findDuplicate(existing, row) || seen.some((prior) => isLikelyDuplicate(prior, row))) {
          skippedDuplicates += 1;
          return false;
        }
        seen.push(row);
        return true;
      });
      if (!rowsToImport.length) {
        setNotice(`No new entries imported for ${supplier}. ${skippedDuplicates} duplicate ${skippedDuplicates === 1 ? "entry was" : "entries were"} skipped.`);
        return;
      }
    } else if (category !== "indirect") {
      const seen = [];
      for (const row of staged) {
        if (findDuplicate(entries, row) || seen.some((prior) => isLikelyDuplicate(prior, row))) {
          throw new Error(duplicateMessage(row));
        }
        seen.push(row);
      }
      const currentSupplierRows = await getDocsFromServer(query(collection(db, "entries"),
        where("category", "==", category), where("supplier", "==", supplier)));
      const freshEntries = currentSupplierRows.docs.map((item) => ({ id: item.id, ...item.data() })).filter((item) => item.deleted !== true);
      for (const row of staged) {
        if (findDuplicate(freshEntries, row) || seen.slice(0, seen.indexOf(row)).some((prior) => isLikelyDuplicate(prior, row))) {
          throw new Error(duplicateMessage(row));
        }
      }
    }
    const lockedRow = rowsToImport.find((row) => lockedIds.has(row.date ? row.date.slice(0, 7) : "undated"));
    if (lockedRow) throw new Error(`The import includes ${lockedRow.date ? formatDate(lockedRow.date) : "an undated entry"} in a locked period. Unlock that period before importing.`);
    const actorEmail = user.email || "";
    for (let start = 0; start < rowsToImport.length; start += 4) {
      const batch = writeBatch(db);
      for (const row of rowsToImport.slice(start, start + 4)) {
        const entryRef = doc(collection(db, "entries"));
        const auditRef = doc(collection(db, "auditLogs"));
        const after = {
          ...row, periodKey: row.date ? row.date.slice(0, 7) : "undated", deleted: false,
          supplierId: suppliers.find((item) => item.category === category && item.name === supplier)?.id || "",
          createdBy: user.uid, createdByEmail: actorEmail, updatedBy: user.uid, updatedByEmail: actorEmail,
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(), auditEventId: auditRef.id,
        };
        batch.set(entryRef, after);
        batch.set(auditRef, { collection: "entries", documentId: entryRef.id, action: "create", actorUid: user.uid, actorEmail, before: null, after, occurredAt: serverTimestamp() });
      }
      await batch.commit();
    }
    setNotice(`${rowsToImport.length} ${rowsToImport.length === 1 ? "entry" : "entries"} imported for ${supplier}.${skippedDuplicates ? ` ${skippedDuplicates} duplicate ${skippedDuplicates === 1 ? "entry was" : "entries were"} skipped.` : ""}`);
  }
  async function deleteEntry(entry) {
    const label = entry.ref || formatDate(entry.date);
    if (!window.confirm(`Delete ${entry.type.toLowerCase()} ${label} for ${entry.supplier}? This action will be recorded in the permanent audit log.`)) return;
    const entryRef = doc(db, "entries", entry.id);
    const auditRef = doc(collection(db, "auditLogs"));
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(entryRef);
      if (!snapshot.exists() || snapshot.data().deleted === true) throw new Error("This entry no longer exists.");
      const before = snapshot.data();
      const after = { ...before, deleted: true, updatedBy: user.uid, updatedByEmail: user.email || "", updatedAt: serverTimestamp(), auditEventId: auditRef.id };
      transaction.update(entryRef, after);
      transaction.set(auditRef, { collection: "entries", documentId: entry.id, action: "delete", actorUid: user.uid, actorEmail: user.email || "", before, after, occurredAt: serverTimestamp() });
    });
    setNotice("Entry deleted. The action is recorded in the audit log.");
  }
  async function toggleMonthLock(locked, targetPeriod = month) {
    const action = locked ? "lock" : "unlock";
    const periodLabel = targetPeriod === "undated" ? "Undated entries" : monthLabel(targetPeriod);
    if (!window.confirm(`${locked ? "Lock" : "Unlock"} ${periodLabel}? This action will be permanently recorded in the audit log.`)) return;
    const periodRef = doc(db, "periods", targetPeriod);
    const auditRef = doc(collection(db, "auditLogs"));
    const actorEmail = user.email || "";
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(periodRef);
      const before = snapshot.exists() ? snapshot.data() : null;
      const after = {
        month: targetPeriod, locked, createdBy: before?.createdBy || user.uid, createdAt: before?.createdAt || serverTimestamp(),
        updatedBy: user.uid, updatedByEmail: actorEmail, updatedAt: serverTimestamp(), auditEventId: auditRef.id,
        ...(locked ? { lockedBy: user.uid, lockedByEmail: actorEmail, lockedAt: serverTimestamp() } : { unlockedBy: user.uid, unlockedByEmail: actorEmail, unlockedAt: serverTimestamp() }),
      };
      transaction.set(periodRef, after);
      transaction.set(auditRef, { collection: "periods", documentId: targetPeriod, action: locked ? "lock" : "unlock", actorUid: user.uid, actorEmail, before, after, occurredAt: serverTimestamp() });
    });
    setNotice(`${periodLabel} ${locked ? "locked" : "unlocked"}. The action is recorded in the audit log.`);
  }
  async function toggleYearLock(year, locked) {
    const months = Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}`);
    const action = locked ? "Lock" : "Unlock";
    if (!window.confirm(`${action} ${year} ${locked ? "and prevent changes to all 12 months" : "and allow changes to all locked months"}? Each month will be recorded in the audit log.`)) return;
    const existingSnapshot = await getDocsFromServer(collection(db, "periods"));
    const existing = new Map(existingSnapshot.docs.map((snapshot) => [snapshot.id, snapshot.data()]));
    const changedMonths = months.filter((monthId) => Boolean(existing.get(monthId)?.locked) !== locked);
    if (!changedMonths.length) {
      setNotice(locked ? `All months in ${year} are already locked.` : `No months in ${year} are locked.`);
      return;
    }
    const actorEmail = user.email || "";
    let completed = 0;
    for (let start = 0; start < changedMonths.length; start += 3) {
      const chunk = changedMonths.slice(start, start + 3);
      const batch = writeBatch(db);
      for (const monthId of chunk) {
        const before = existing.get(monthId) || null;
        const periodRef = doc(db, "periods", monthId);
        const auditRef = doc(collection(db, "auditLogs"));
        const after = {
          month: monthId, locked,
          createdBy: before?.createdBy || user.uid,
          createdAt: before?.createdAt || serverTimestamp(),
          updatedBy: user.uid, updatedByEmail: actorEmail, updatedAt: serverTimestamp(), auditEventId: auditRef.id,
          ...(locked ? { lockedBy: user.uid, lockedByEmail: actorEmail, lockedAt: serverTimestamp() } : { unlockedBy: user.uid, unlockedByEmail: actorEmail, unlockedAt: serverTimestamp() }),
        };
        batch.set(periodRef, after);
        batch.set(auditRef, { collection: "periods", documentId: monthId, action: locked ? "lock" : "unlock", actorUid: user.uid, actorEmail, before, after, occurredAt: serverTimestamp() });
      }
      try {
        await batch.commit();
        completed += chunk.length;
      } catch (error) {
        if (completed) throw new Error(`${year} was only partly updated: ${completed} of ${changedMonths.length} months changed. Refresh the page and finish the remaining month locks.`);
        throw error;
      }
    }
    setNotice(`${locked ? "Locked" : "Unlocked"} ${completed} month${completed === 1 ? "" : "s"} in ${year}. Each change is recorded in the audit log.`);
  }
  async function requestUserChange(change) {
    const target = change.targetUid ? managedUsers.find((item) => item.id === change.targetUid) : null;
    if (change.action === "create") {
      const requestedEmail = String(change.email || "").trim().toLowerCase();
      if (managedUsers.some((item) => (item.email || "").toLowerCase() === requestedEmail)) throw new Error("This email already has an application account.");
      if (userChangeRequests.some((item) => item.action === "create" && item.targetEmail === requestedEmail && ["pending", "approved", "ready"].includes(item.status))) {
        throw new Error("There is already an open account request for this email.");
      }
    }
    if (target && ["ceo_director", "cfo"].includes(target.role) && ["role", "delete"].includes(change.action)) {
      throw new Error("Director and Chief Financial Officer accounts are protected and cannot be changed or removed.");
    }
    const requestRef = doc(collection(db, "userChangeRequests"));
    const auditRef = doc(collection(db, "auditLogs"));
    const actorEmail = user.email || "";
    const approval = { uid: user.uid, email: actorEmail, role, approvedAt: new Date() };
    const data = {
      action: change.action, targetUid: change.targetUid || "", targetEmail: (change.email || target?.email || "").trim().toLowerCase(), targetRole: change.role || (change.action === "delete" ? (target?.role || "") : ""),
      status: "pending", requiredApprovals: 2, approvals: [approval],
      requestedBy: user.uid, requestedByEmail: actorEmail, requestedByRole: role,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: user.uid, updatedByEmail: actorEmail, auditEventId: auditRef.id,
    };
    const batch = writeBatch(db);
    batch.set(requestRef, data);
    batch.set(auditRef, { collection: "userChangeRequests", documentId: requestRef.id, action: "create", actorUid: user.uid, actorEmail, before: null, after: data, occurredAt: serverTimestamp() });
    await batch.commit();
    setNotice("Account change request submitted. A second authorized person must approve it.");
  }
  async function approveUserChange(requestId) {
    const requestRef = doc(db, "userChangeRequests", requestId);
    const requestSnapshot = await getDoc(requestRef);
    if (!requestSnapshot.exists() || requestSnapshot.data().status !== "pending") throw new Error("This request is no longer awaiting approval.");
    const data = requestSnapshot.data();
    if ((data.approvals || []).some((item) => item.uid === user.uid)) throw new Error("You have already approved this request.");
    const targetRef = data.targetUid ? doc(db, "users", data.targetUid) : null;
    const targetSnapshot = targetRef ? await getDoc(targetRef) : null;
    if (targetSnapshot && !targetSnapshot.exists()) throw new Error("The target account profile no longer exists.");
    if (data.action !== "create" && targetSnapshot?.exists() && ["ceo_director", "cfo"].includes(targetSnapshot.data().role)) {
      throw new Error("Director and Chief Financial Officer accounts are protected and cannot be changed or removed.");
    }
    const remainingControlUsers = managedUsers.filter((item) => item.active !== false && ACCOUNT_ROLES.has(item.role));
    if (data.action !== "create" && targetSnapshot?.exists() && ACCOUNT_ROLES.has(targetSnapshot.data().role)
      && (data.action === "delete" || !ACCOUNT_ROLES.has(data.targetRole))
      && remainingControlUsers.length <= 1) {
      throw new Error("Keep at least one active account administrator, Director, or CFO.");
    }
    const auditRequestRef = doc(collection(db, "auditLogs"));
    const auditProfileRef = data.action === "create" ? null : doc(collection(db, "auditLogs"));
    let outcome = "completed";
    await runTransaction(db, async (transaction) => {
      const freshRequest = await transaction.get(requestRef);
      if (!freshRequest.exists() || freshRequest.data().status !== "pending") throw new Error("This request is no longer awaiting approval.");
      const freshData = freshRequest.data();
      const approvals = [...(freshData.approvals || []), { uid: user.uid, email: user.email || "", role, approvedAt: new Date() }];
      if (approvals.length < 2) throw new Error("A second distinct approval is required.");
      let before = null; let after = null;
      if (freshData.action !== "create") {
        const target = await transaction.get(targetRef);
        if (!target.exists()) throw new Error("The target account profile no longer exists.");
        before = target.data();
        after = freshData.action === "delete"
          ? { ...before, active: false, updatedBy: user.uid, updatedByEmail: user.email || "", updatedAt: serverTimestamp(), auditEventId: auditProfileRef.id, accessChangeRequestId: requestId }
          : { ...before, role: freshData.targetRole, active: true, updatedBy: user.uid, updatedByEmail: user.email || "", updatedAt: serverTimestamp(), auditEventId: auditProfileRef.id, accessChangeRequestId: requestId };
        transaction.set(targetRef, after);
        transaction.set(auditProfileRef, {
          collection: "users", documentId: targetRef.id, action: freshData.action === "delete" ? "revoke-access" : "role-change",
          actorUid: user.uid, actorEmail: user.email || "", requestedBy: freshData.requestedBy, approvals,
          before, after, occurredAt: serverTimestamp(),
        });
      }
      const status = freshData.action === "create" ? "approved" : "completed";
      const updated = { ...freshData, approvals, status, updatedBy: user.uid, updatedByEmail: user.email || "", updatedAt: serverTimestamp(), auditEventId: auditRequestRef.id };
      transaction.update(requestRef, { approvals, status, updatedBy: user.uid, updatedByEmail: user.email || "", updatedAt: serverTimestamp(), auditEventId: auditRequestRef.id });
      transaction.set(auditRequestRef, {
        collection: "userChangeRequests", documentId: requestId, action: "approval", actorUid: user.uid, actorEmail: user.email || "",
        before: freshData, after: updated, occurredAt: serverTimestamp(),
      });
      outcome = status;
    });
    setNotice(outcome === "approved"
      ? "Approved. The Director can now set this user's login password. The approved role is applied on the user's first sign-in."
      : data.action === "delete" ? "Access revoked after two approvals. Remove the login from Firebase Authentication if you also want to delete it there."
        : "Two approvals recorded; the account role change is complete.");
  }
  async function provisionApprovedAccount(requestId, password) {
    if (role !== "ceo_director") throw new Error("Only the Director can set a new user's password.");
    if (String(password || "").length < 6) throw new Error("Choose a password with at least 6 characters.");
    const requestRef = doc(db, "userChangeRequests", requestId);
    const requestSnapshot = await getDoc(requestRef);
    if (!requestSnapshot.exists()) throw new Error("This account request no longer exists.");
    const requestData = requestSnapshot.data();
    if (requestData.action !== "create" || requestData.status !== "approved" || (requestData.approvals || []).length !== 2) {
      throw new Error("This account request needs two approvals before its login can be created.");
    }
    if (new Set(requestData.approvals.map((item) => item.uid)).size !== 2) throw new Error("The two approvals must come from different people.");
    const createdLogin = await createAuthLogin(requestData.targetEmail, password);
    const auditRef = doc(collection(db, "auditLogs"));
    const actorEmail = user.email || "";
    await runTransaction(db, async (transaction) => {
      const fresh = await transaction.get(requestRef);
      if (!fresh.exists() || fresh.data().status !== "approved" || fresh.data().action !== "create") {
        throw new Error("The request changed while the login was being created. Contact the account administrator.");
      }
      const before = fresh.data();
      const after = {
        ...before, status: "ready", targetUid: createdLogin.uid,
        authCreatedBy: user.uid, authCreatedAt: serverTimestamp(),
        updatedBy: user.uid, updatedByEmail: actorEmail, updatedAt: serverTimestamp(), auditEventId: auditRef.id,
      };
      transaction.update(requestRef, {
        status: "ready", targetUid: createdLogin.uid,
        authCreatedBy: user.uid, authCreatedAt: serverTimestamp(),
        updatedBy: user.uid, updatedByEmail: actorEmail, updatedAt: serverTimestamp(), auditEventId: auditRef.id,
      });
      transaction.set(auditRef, {
        collection: "userChangeRequests", documentId: requestId, action: "provision-login",
        actorUid: user.uid, actorEmail, before, after, occurredAt: serverTimestamp(),
      });
    });
    setNotice(`Login created for ${createdLogin.email}. Give the password to that user securely.`);
  }

  async function rejectUserChange(requestId) {
    const requestRef = doc(db, "userChangeRequests", requestId);
    const auditRef = doc(collection(db, "auditLogs"));
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(requestRef);
      if (!snapshot.exists() || snapshot.data().status !== "pending") throw new Error("This request is no longer awaiting a decision.");
      const before = snapshot.data();
      if ((before.approvals || []).some((approval) => approval.uid === user.uid)) throw new Error("A different authorized person must make the second decision.");
      const after = { ...before, status: "rejected", rejectedBy: user.uid, rejectedByEmail: user.email || "", updatedBy: user.uid, updatedByEmail: user.email || "", updatedAt: serverTimestamp(), auditEventId: auditRef.id };
      transaction.update(requestRef, { status: "rejected", rejectedBy: user.uid, rejectedByEmail: user.email || "", updatedBy: user.uid, updatedByEmail: user.email || "", updatedAt: serverTimestamp(), auditEventId: auditRef.id });
      transaction.set(auditRef, { collection: "userChangeRequests", documentId: requestId, action: "rejection", actorUid: user.uid, actorEmail: user.email || "", before, after, occurredAt: serverTimestamp() });
    });
    setNotice("Request declined. The requested account or access change was not applied.");
  }

  async function changeOwnPassword(currentPassword, newPassword) {
    if (!user?.email) throw new Error("Sign in again before changing your password.");
    if (String(newPassword || "").length < 6) throw new Error("Choose a password with at least 6 characters.");
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
    const payrollCredentialUser = payrollAuth.currentUser;
    if (PAYROLL_DB2_EMAILS.includes(user.email.toLowerCase()) && payrollCredentialUser?.email?.toLowerCase() === user.email.toLowerCase()) {
      await reauthenticateWithCredential(payrollCredentialUser, credential);
      await updatePassword(payrollCredentialUser, newPassword);
    }
    await updatePassword(user, newPassword);
    const auditRef = doc(collection(db, "auditLogs"));
    const batch = writeBatch(db);
    batch.set(auditRef, { collection: "users", documentId: user.uid, action: "password-change", actorUid: user.uid, actorEmail: user.email, before: null, after: { email: user.email, action: "Password changed" }, occurredAt: serverTimestamp() });
    await batch.commit();
    setNotice("Your password has been changed.");
  }
  function openLedger(categoryValue) {
    setCategory(categoryValue);
    setView(categoryValue);
    setSelectedSupplier("");
  }

  if (!authReady) return <div className="loading-screen"><img src="/logo.jpg" alt="" /><span className="spinner" />Loading secure workspace</div>;
  if (!user) return <LoginScreen />;
  if (profileError || !role) return <ProvisioningScreen message={profileError || "Loading account permissions…"} onSignOut={signOutEverywhere} />;
  if (role === "admin" && !hasPayrollAccess) return <AccountAdminWorkspace
    user={user} users={managedUsers} requests={userChangeRequests} notice={notice} dataError={dataError}
    onDismissNotice={() => setNotice("")} onSignOut={signOutEverywhere}
    onRequest={requestUserChange} onApprove={approveUserChange} onReject={rejectUserChange}
  />;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark"><img src="/logo.jpg" alt="Precise Way Engineering" /></div><div><strong>PW Cash Flow</strong><span>Financial Management</span></div></div>
        <div className="nav-caption">Workspace</div>
        <button className={`nav-item ${view === "overview" ? "active" : ""}`} onClick={() => setView("overview")}><Icon name="grid" />Overview</button>
        <div className="nav-caption nav-caption-spaced">Ledgers</div>
        <button className="nav-item nav-group-toggle" aria-expanded={payablesExpanded} onClick={() => setPayablesExpanded((expanded) => !expanded)}><Icon name="wallet" /><span>Payables</span><Icon name="chevron" /></button>
        {payablesExpanded && <div className="nav-group-items">
          <button className={`nav-item ${view === "frequent" ? "active" : ""}`} onClick={() => openLedger("frequent")}><Icon name="repeat" />Frequent Supplier</button>
          <button className={`nav-item ${view === "occasional" ? "active" : ""}`} onClick={() => openLedger("occasional")}><Icon name="briefcase" />Occasional Supplier</button>
          <button className={`nav-item ${view === "indirect" ? "active" : ""}`} onClick={() => openLedger("indirect")}><Icon name="chart" />Indirect Cost</button>
          <button className={`nav-item ${view === "timesheet" ? "active" : ""}`} onClick={() => setView("timesheet")}><Icon name="calendar" />Time Sheet</button>
          <button className={`nav-item ${view === "payroll" ? "active" : ""}`} onClick={() => setView("payroll")}><Icon name="wallet" />Pay Roll</button>
          {canViewTaxes && <button className={`nav-item ${view === "taxes" ? "active" : ""}`} onClick={() => setView("taxes")}><Icon name="wallet" />Taxes</button>}
          <button className={`nav-item ${view === "offshore-cost" ? "active" : ""}`} onClick={() => setView("offshore-cost")}><Icon name="briefcase" />Off Shore</button>
          <button className={`nav-item ${view === "subcontractors" ? "active" : ""}`} onClick={() => openLedger("subcontractors")}><Icon name="users" />Subcontractors</button>
          <button className={`nav-item ${view === "outstanding-payables" ? "active" : ""}`} onClick={() => setView("outstanding-payables")}><Icon name="chart" />Outstanding Payables</button>
        </div>}
        <button className="nav-item nav-group-toggle" aria-expanded={receivablesExpanded} onClick={() => setReceivablesExpanded((expanded) => !expanded)}><Icon name="arrowUp" /><span>Receivables</span><Icon name="chevron" /></button>
        {receivablesExpanded && <div className="nav-group-items">
          {[["claims-submitted", "Claims Submitted", "chart"], ["claims-received", "Claims Received", "chart"], ["security-refund-received", "Security Refund Received", "wallet"], ["security-refund-pending", "Security Refund Pending", "wallet"]].map(([key, label, icon]) => <button key={key} className={`nav-item ${view === key ? "active" : ""}`} onClick={() => setView(key)}><Icon name={icon} />{label}</button>)}
        </div>}
        <button className={`nav-item ${view === "summary" ? "active" : ""}`} onClick={() => setView("summary")}><Icon name="chart" />Summary</button>
        {AUDIT_ROLES.has(role) && <button className={`nav-item ${view === "audit" ? "active" : ""}`} onClick={() => setView("audit")}><Icon name="history" />Audit Log</button>}
        {canManageAccounts && <button className={`nav-item ${view === "administration" ? "active" : ""}`} onClick={() => setView("administration")}><Icon name="users" />Account Administration</button>}
        {canUseSettings && <button className={`nav-item ${view === "settings" ? "active" : ""}`} onClick={() => setView("settings")}><Icon name="settings" />Settings</button>}
        <div className="sidebar-bottom">
          <div className="security-note"><span className="security-icon"><Icon name="lock" /></span><div><strong>Protected workspace</strong><span>Firebase sign-in active</span></div></div>
          <div className="account-chip"><div className="avatar">{(user.email || "U").slice(0, 1).toUpperCase()}</div><div className="account-copy"><strong>{user.email}</strong><span>{ROLE_LABELS[role]}</span></div><button className="icon-button logout-button" title="Sign out" onClick={signOutEverywhere}><Icon name="logout" /></button></div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar"><div className="breadcrumb">PW Cash Flow <span>/</span> {VIEW_LABELS[view] || CATEGORY_LABELS[view]}</div><div className="topbar-right"><span className="role-pill"><span className="role-dot" />{ROLE_LABELS[role]}</span><span className="topbar-date">{new Intl.DateTimeFormat("en-AU", { dateStyle: "full" }).format(new Date())}</span></div></header>
        <div className="page-content">
          {notice && <div className="notice-bar"><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Dismiss">×</button></div>}
          {dataError && <div className="error-bar">{dataError}</div>}
          {view === "overview" && <Overview entries={entries} openLedger={openLedger} month={month} setMonth={setMonth} />}
          {view === "summary" && <SummaryPage category={category} setCategory={setCategory} month={month} setMonth={setMonth} entries={entries} periods={periods} taxPeriods={taxPeriods} canViewTaxes={canViewTaxes} isMonthLocked={periods.some((period) => period.id === month && period.locked)} canManagePeriods={canManagePeriods} canExport={canExport} onExport={() => downloadExcelWorkbook(entries)} onTogglePeriodLock={toggleMonthLock} onToggleYearLock={toggleYearLock} />}
          {view === "settings" && canUseSettings && <SettingsPage user={user} entries={entries} canExport={canExport} colorMode={colorMode} setColorMode={setColorMode} colorScheme={colorScheme} setColorScheme={setColorScheme} onChangePassword={changeOwnPassword} />}
          {view === "administration" && canManageAccounts && <AccountAdministrationPage currentUid={user.uid} role={role} users={managedUsers} requests={userChangeRequests} onRequest={requestUserChange} onApprove={approveUserChange} onReject={rejectUserChange} onCreateLogin={provisionApprovedAccount} />}
          {view === "audit" && AUDIT_ROLES.has(role) && <AuditLogPage auditLogs={[...auditLogs, ...payrollAuditLogs].sort((a, b) => (b.occurredAt?.seconds || 0) - (a.occurredAt?.seconds || 0))} users={managedUsers} hasMore={auditHasMore || payrollAuditHasMore} loading={auditLoading} onLoadOlder={loadOlderAudit} />}
          {view === "taxes" && canViewTaxes && payrollUser?.email?.toLowerCase() === user.email?.toLowerCase() && <TaxesPage user={payrollUser} canEdit={canEditTaxes} employees={taxEmployees} taxPeriods={taxPeriods} onNotice={setNotice} />}
          {WORK_IN_PROGRESS_PAGES[view] && view !== "taxes" && <WorkInProgressPage title={WORK_IN_PROGRESS_PAGES[view].title} />}
          {["frequent", "occasional", "indirect", "subcontractors"].includes(view) && (
            <LedgerPage
              category={category} month={month} setMonth={setMonth} suppliers={historySuppliers} archivedSuppliers={supplierArchives} user={user}
              entries={entries} currentEntries={supplierEntries} selectedSupplier={selectedSupplier}
              periods={periods} setSelectedSupplier={setSelectedSupplier} canEdit={canEdit} onAdd={(date) => setEditingEntry(date ? { date } : {})}
              onEdit={(entry) => setEditingEntry(entry)} onAddSupplier={() => setShowSupplierForm(true)}
              onImport={() => setShowImportForm(true)} onDelete={deleteEntry}
            />
          )}
        </div>
      </main>

      {editingEntry && <EntryModal category={category} entry={editingEntry} suppliers={editingEntry.id && !allSuppliers.includes(editingEntry.supplier) ? [...allSuppliers, editingEntry.supplier] : allSuppliers} selectedSupplier={allSuppliers.includes(selectedSupplier) ? selectedSupplier : ""} month={month} lockedMonths={periods.filter((period) => period.locked).map((period) => period.id)} user={user} onClose={() => setEditingEntry(null)} onSave={saveEntry} />}
      {showSupplierForm && <SupplierModal category={category} suppliers={supplierDirectory} onClose={() => setShowSupplierForm(false)} onSave={addSupplier} onArchive={archiveSupplier} />}
      {showImportForm && <ImportModal category={category} suppliers={allSuppliers} defaultSupplier={selectedSupplier} onClose={() => setShowImportForm(false)} onImport={importEntries} />}
      {hasPayrollAccess && role && payrollAuthReady && payrollUser?.email?.toLowerCase() !== user.email?.toLowerCase() && <PayrollConnectDialog email={user.email} onConnect={(password) => connectPayrollAuth(user.email, password)} onResetPassword={() => sendPasswordResetEmail(payrollAuth, user.email)} onSignOut={signOutEverywhere} />}
    </div>
  );
}

function AccountAdminWorkspace({ user, users, requests, notice, dataError, onDismissNotice, onSignOut, onRequest, onApprove, onReject }) {
  return <div className="account-admin-shell">
    <header className="account-admin-header"><div className="brand"><div className="brand-mark"><img src="/logo.jpg" alt="Precise Way Engineering" /></div><div><strong>PW Cash Flow</strong><span>Account Administration</span></div></div><div className="account-admin-identity"><span>{user.email}</span><strong>Account Administrator</strong><button className="secondary-button" onClick={onSignOut}><Icon name="logout" />Sign out</button></div></header>
    <main className="account-admin-content">{notice && <div className="notice-bar"><span>{notice}</span><button onClick={onDismissNotice} aria-label="Dismiss">×</button></div>}{dataError && <div className="error-bar">{dataError}</div>}<AccountAdministrationPage currentUid={user.uid} role="admin" users={users} requests={requests} onRequest={onRequest} onApprove={onApprove} onReject={onReject} /></main>
  </div>;
}

function AccountAdministrationPage({ currentUid, role, users, requests, onRequest, onApprove, onReject, onCreateLogin }) {
  const [email, setEmail] = useState("");
  const [newRole, setNewRole] = useState("accountant");
  const [roleChoices, setRoleChoices] = useState({});
  const [passwords, setPasswords] = useState({});
  const [busyAction, setBusyAction] = useState("");
  const [error, setError] = useState("");
  const [showCurrentPass, setShowCurrentPass] = useState(false);
  async function run(actionId, task) {
    setBusyAction(actionId); setError("");
    try { await task(); }
    catch (problem) { setError(errorMessage(problem)); }
    finally { setBusyAction(""); }
  }
  function requestRemoval(account) {
    const label = account.email || account.id;
    if (!window.confirm(`Request removal of ${label}? A second authorized person must approve. Approval revokes application access; delete the Firebase Authentication login separately if required.`)) return;
    run(`delete-${account.id}`, () => onRequest({ action: "delete", targetUid: account.id }));
  }
  function loginSetupCell(item) {
    if (item.action !== "create") return "—";
    if (item.status === "approved") {
      if (role !== "ceo_director") return "Waiting for Director";
      return <div className="password-setup-control"><input type="password" autoComplete="new-password" minLength={6} aria-label={`Set login password for ${item.targetEmail}`} placeholder="Set password" value={passwords[item.id] || ""} onChange={(event) => setPasswords((previous) => ({ ...previous, [item.id]: event.target.value }))} /><button className="secondary-button" disabled={busyAction === `login-${item.id}` || (passwords[item.id] || "").length < 6} onClick={() => run(`login-${item.id}`, async () => { await onCreateLogin(item.id, passwords[item.id]); setPasswords((previous) => ({ ...previous, [item.id]: "" })); })}>{busyAction === `login-${item.id}` ? "Creating…" : "Set password"}</button></div>;
    }
    if (item.status === "ready") return "Login created; waiting for first sign-in";
    if (item.status === "completed") return "User signed in";
    return "—";
  }
  const pendingRequests = requests.filter((item) => item.status === "pending");
  const rejectedRequests = requests.filter((item) => item.status === "rejected");
  const recentRequests = requests.slice(0, 30);
  return <>
    <div className="page-heading"><div><div className="eyebrow dark">Access Control</div><h1>Account Administration</h1><p>Request access, change roles, and revoke application access.</p></div></div>
    <div className="account-policy-note"><Icon name="lock" /><span>Two different authorized people must approve each account change. After approval, only the Director can create a new login by setting its password here. The password is sent directly to Firebase Authentication and is not saved in this app. Director and CFO accounts are protected from role changes and removal. Removing another account revokes app access; its Firebase Authentication login can be deleted separately in Firebase Console.</span></div>
    {error && <div className="error-bar account-error">{error}</div>}
    <section className="panel account-panel"><div className="panel-heading"><div><h2>Existing Accounts</h2><p>Review roles and access. Account changes require approval from two authorized people.</p></div><div className="panel-actions">{role === "ceo_director" && <button className="secondary-button" onClick={() => setShowCurrentPass(true)}>Current Pass</button>}<span className="panel-count">{users.length} accounts</span></div></div><div className="table-wrap"><table className="admin-table"><thead><tr><th>ACCOUNT</th><th>CURRENT ROLE</th><th>CHANGE ACCESS</th><th>REMOVE</th></tr></thead><tbody>{users.map((account) => { const protectedUser = ["ceo_director", "cfo"].includes(account.role); return <tr key={account.id}><td><strong>{account.email || account.id}</strong><small>{account.id}{account.active === false ? " · App access revoked" : ""}</small></td><td>{ROLE_LABELS[account.role] || account.role || "No role"}</td><td>{protectedUser ? <span className="protected-account-badge">Protected</span> : <div className="role-change-control"><select aria-label={`New role for ${account.email || account.id}`} value={roleChoices[account.id] ?? account.role ?? ""} onChange={(event) => setRoleChoices((previous) => ({ ...previous, [account.id]: event.target.value }))}><option value="" disabled>Choose a role</option>{Object.entries(ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><button className="secondary-button" disabled={account.id === currentUid || account.active === false || busyAction === `role-${account.id}` || !(roleChoices[account.id] || account.role) || (roleChoices[account.id] || account.role) === account.role} onClick={() => run(`role-${account.id}`, () => onRequest({ action: "role", targetUid: account.id, role: roleChoices[account.id] }))}>{busyAction === `role-${account.id}` ? "Submitting…" : "Request"}</button></div>}</td><td>{protectedUser ? <span className="protected-account-badge">Protected</span> : <button className="danger-button" disabled={account.id === currentUid || account.active === false || busyAction === `delete-${account.id}`} onClick={() => requestRemoval(account)}>{busyAction === `delete-${account.id}` ? "Submitting…" : "Request removal"}</button>}</td></tr>; })}</tbody></table></div></section>
    <section className="panel account-panel"><div className="panel-heading"><div><h2>Request New Account</h2><p>The role is assigned after two approvals and the user’s first sign-in.</p></div></div><form className="account-create-form" onSubmit={(event) => { event.preventDefault(); run("create", async () => { await onRequest({ action: "create", email: email.trim(), role: newRole }); setEmail(""); }); }}><label>Email address<input type="email" required maxLength="254" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@preciseway.com.au" /></label><label>Access role<select value={newRole} onChange={(event) => setNewRole(event.target.value)}>{Object.entries(ROLE_LABELS).filter(([value]) => value !== "admin").map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><button className="primary-button" disabled={busyAction === "create"}>{busyAction === "create" ? "Submitting…" : "Request account"}</button></form></section>
    <section className="panel account-panel"><div className="panel-heading"><div><h2>Approval Queue</h2><p>Each request needs approval from a second authorized person.</p></div><span className="panel-count">{pendingRequests.length} pending</span></div>{pendingRequests.length === 0 ? <div className="admin-empty">No account changes are waiting for approval.</div> : <div className="request-list">{pendingRequests.map((item) => {
      const approved = (item.approvals || []).some((approval) => approval.uid === currentUid);
      const details = item.action === "create" ? `${item.targetEmail} · ${ROLE_LABELS[item.targetRole] || item.targetRole}` : `${item.targetEmail} · ${item.action === "delete" ? "delete account" : `change access to ${ROLE_LABELS[item.targetRole] || item.targetRole}`}`;
      return <article className="request-row" key={item.id}><div><strong>{details}</strong><span>Requested by {item.requestedByEmail || item.requestedBy} · {(item.approvals || []).length}/2 approvals</span></div><div className="request-actions"><button className="primary-button" disabled={approved || busyAction === `approve-${item.id}`} onClick={() => run(`approve-${item.id}`, () => onApprove(item.id))}>{approved ? "Your approval recorded" : busyAction === `approve-${item.id}` ? "Approving…" : "Approve"}</button><button className="danger-button" disabled={approved || busyAction === `reject-${item.id}`} onClick={() => run(`reject-${item.id}`, () => onReject(item.id))}>{busyAction === `reject-${item.id}` ? "Saving…" : "Not Approved"}</button></div></article>;
    })}</div>}</section>
    <section className="panel account-panel"><div className="panel-heading"><div><h2>Not Approved</h2><p>Declined requests remain here for review. No account or access change was applied.</p></div><span className="panel-count">{rejectedRequests.length} declined</span></div>{rejectedRequests.length === 0 ? <div className="admin-empty">There are no declined account requests.</div> : <div className="request-list">{rejectedRequests.slice(0, 20).map((item) => <article className="request-row" key={item.id}><div><strong>{item.action} · {item.targetEmail}</strong><span>Declined by {item.rejectedByEmail || "authorized user"} · Requested by {item.requestedByEmail || item.requestedBy}</span></div><span className="request-status rejected">Not Approved</span></article>)}</div>}</section>
    <section className="panel account-panel"><div className="panel-heading"><div><h2>Recent Account Requests</h2><p>Approved account logins are set by the Director. Passwords are never shown or stored here.</p></div></div><div className="table-wrap"><table className="admin-table"><thead><tr><th>REQUEST</th><th>REQUESTOR</th><th>APPROVALS</th><th>STATUS</th><th>LOGIN SETUP</th></tr></thead><tbody>{recentRequests.map((item) => <tr key={item.id}><td>{item.action} · {item.targetEmail}</td><td>{item.requestedByEmail || item.requestedBy}</td><td>{(item.approvals || []).length}/2</td><td><span className={`request-status ${item.status}`}>{titleCase(item.status)}</span></td><td>{loginSetupCell(item)}</td></tr>)}</tbody></table></div></section>
    {showCurrentPass && role === "ceo_director" && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setShowCurrentPass(false)}><section className="modal-card current-pass-modal" role="dialog" aria-modal="true" aria-labelledby="current-pass-title"><div className="modal-heading"><div><span className="eyebrow dark">Director Access</span><h2 id="current-pass-title">Current Pass</h2><p>Account details for all PW Cash Flow users.</p></div><button className="close-button" onClick={() => setShowCurrentPass(false)} aria-label="Close">×</button></div><div className="account-policy-note current-pass-note"><Icon name="lock" /><span>Firebase does not reveal stored passwords. This free-plan view shows account details only; users must reset their own password through Firebase’s secure email flow.</span></div><div className="table-wrap"><table className="admin-table"><thead><tr><th>EMAIL</th><th>ROLE</th><th>APP ACCESS</th><th>ACCOUNT ID</th><th>CREATED</th></tr></thead><tbody>{users.map((account) => <tr key={account.id}><td><strong>{account.email || "No email"}</strong></td><td>{ROLE_LABELS[account.role] || account.role || "No role"}</td><td>{account.active === false ? "Revoked" : "Active"}</td><td><small>{account.id}</small></td><td>{formatAuditTime(account.createdAt)}</td></tr>)}</tbody></table></div><div className="modal-actions"><span className="modal-note"><Icon name="lock" />Passwords are never stored or displayed here.</span><button className="secondary-button" onClick={() => setShowCurrentPass(false)}>Close</button></div></section></div>}
  </>;
}

const AUDIT_FIELD_LABELS = {
  supplier: "Supplier",
  date: "Transaction date",
  type: "Transaction type",
  ref: "Reference",
  projectCode: "Project code",
  poNumber: "Purchase order",
  approvedBy: "Approved by",
  timesheetPeriodEnding: "Timesheet / period ending",
  description: "Description",
  debit: "Expense amount",
  credit: "Payment amount",
  deleted: "Ledger status",
  name: "Supplier name",
  category: "Supplier group",
  costGroup: "Cost category",
  email: "Email address",
  role: "Access role",
  active: "App access",
  month: "Reporting month",
  locked: "Month status",
  lockedByEmail: "Locked by",
  lockedAt: "Locked at",
  unlockedByEmail: "Unlocked by",
  unlockedAt: "Unlocked at",
  targetEmail: "Account",
  action: "Requested change",
  targetRole: "Requested role",
  status: "Request status",
  requestedByEmail: "Requested by",
  requiredApprovals: "Approvals required",
  approvals: "Approvals received",
  financialYear: "Financial year",
  payPeriod: "Pay period",
  employees: "Employee payroll amounts",
};
const AUDIT_FIELDS = {
  entries: ["supplier", "costGroup", "date", "type", "ref", "projectCode", "poNumber", "approvedBy", "timesheetPeriodEnding", "description", "debit", "credit", "deleted"],
  suppliers: ["name", "category"],
  users: ["email", "role", "active"],
  periods: ["month", "locked", "lockedByEmail", "lockedAt", "unlockedByEmail", "unlockedAt"],
  userChangeRequests: ["targetEmail", "action", "targetRole", "status", "requestedByEmail", "requiredApprovals", "approvals"],
  taxEmployees: ["name", "active"],
  taxPeriods: ["financialYear", "month", "payPeriod", "employees"],
  supplierArchives: ["name", "category"],
};
const AUDIT_METADATA_FIELDS = new Set([
  "auditEventId", "createdBy", "createdByEmail", "createdAt", "updatedBy", "updatedByEmail", "updatedAt",
  "authCreatedBy", "authCreatedAt", "provisioningRequestId", "accessChangeRequestId", "targetUid", "requestedBy",
]);

function auditTimestamp(value) {
  if (value?.toDate) return value.toDate();
  if (value instanceof Date) return value;
  if (value && typeof value === "object" && Number.isFinite(value.seconds)) return new Date(value.seconds * 1000);
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? null : date;
  }
  return null;
}
function auditValuesEqual(left, right) {
  const normalize = (value) => {
    if (value?.toMillis) return { timestamp: value.toMillis() };
    if (value instanceof Date) return { timestamp: value.valueOf() };
    if (Array.isArray(value)) return value.map(normalize);
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, normalize(value[key])]));
    return value;
  };
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
}
function auditActionLabel(item) {
  if (item.collection === "entries") return ({ create: "Entry added", update: "Entry updated", delete: "Entry removed" })[item.action] || "Entry changed";
  if (item.collection === "suppliers") return "Supplier added";
  if (item.collection === "supplierArchives") return "Directory item removed";
  if (item.collection === "periods") return item.action === "unlock" ? "Month unlocked" : "Month locked";
  if (item.collection === "users") return ({ create: "Account created", "role-change": "Access role changed", "revoke-access": "App access revoked", "password-change": "Password changed" })[item.action] || "Account changed";
  if (item.collection === "userChangeRequests") {
    if (item.action === "create") return "Account change requested";
    if (item.action === "provision-login") return "Login created";
    if (item.action === "rejection") return "Account request declined";
    if (item.after?.status === "approved") return "Second approval recorded";
    if (item.after?.status === "ready") return "Login setup completed";
    if (item.after?.status === "completed") return "Account setup completed";
    return "Account request updated";
  }
  if (item.collection === "taxEmployees") return item.action === "archive" ? "Tax employee removed" : "Tax employee added";
  if (item.collection === "taxPeriods") return item.action === "create" ? "Payroll period added" : "Payroll period updated";
  return "Record changed";
}
function auditRecordLabel(item) {
  const data = item.after || item.before || {};
  if (item.collection === "entries") {
    const amount = Number(data.debit || 0) > 0
      ? `Expense ${CURRENCY.format(Number(data.debit))}`
      : Number(data.credit || 0) > 0 ? `Payment ${CURRENCY.format(Number(data.credit))}` : "";
    return [data.supplier || "Supplier entry", data.date ? formatDate(data.date) : "", amount, data.ref ? `Ref ${data.ref}` : "", data.description || ""]
      .filter(Boolean).join(" · ");
  }
  if (item.collection === "users") return data.email || item.actorEmail || "User account";
  if (item.collection === "suppliers") return data.name || "Supplier";
  if (item.collection === "supplierArchives") return data.name || "Directory item";
  if (item.collection === "periods") return auditValueLabel("month", data.month || item.documentId);
  if (item.collection === "userChangeRequests") return data.targetEmail || data.requestedByEmail || "Account request";
  if (item.collection === "taxEmployees") return data.name || "Tax employee";
  if (item.collection === "taxPeriods") return ["Taxes", `FY ${data.financialYear || ""}`, auditValueLabel("month", data.month || ""), data.payPeriod].filter(Boolean).join(" · ");
  return item.collection || "Record";
}
function auditStatusLabel(value) {
  return ({
    pending: "Waiting for second approval",
    approved: "Approved; waiting for password setup",
    ready: "Login created; waiting for first sign-in",
    completed: "Complete",
    rejected: "Not Approved",
  })[value] || value;
}
function auditValueLabel(field, value, collectionName = "") {
  if (value == null || value === "") return "Not set";
  if (field === "role" || field === "targetRole") return ROLE_LABELS[value] || value;
  if (field === "active") return collectionName === "taxEmployees" ? (value ? "Active on payroll" : "Removed from future payroll") : value ? "Active" : "App access revoked";
  if (field === "locked") return value ? "Locked" : "Open for changes";
  if (field === "deleted") return value ? "Removed from ledger" : "In ledger";
  if (field === "status") return auditStatusLabel(value);
  if (field === "action") return ({ create: "Create account", role: "Change access role", delete: "Revoke app access" })[value] || value;
  if (field === "type") return value === "EXPENSE" ? "Expense" : value === "PAYMENT" ? "Payment" : value;
  if (field === "category") return CATEGORY_LABELS[value] || value;
  if (field === "date") return /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDate(value) : value;
  if (field === "month" && /^\d{4}-\d{2}$/.test(value)) {
    const [year, month] = value.split("-").map(Number);
    return new Intl.DateTimeFormat("en-AU", { month: "long", year: "numeric" }).format(new Date(year, month - 1, 1));
  }
  if (field === "debit" || field === "credit") return CURRENCY.format(Number(value));
  if (field === "employees" && typeof value === "object") {
    const rows = Object.values(value || {});
    const totals = Object.fromEntries(TAX_FIELDS.map(({ key }) => [key, rows.reduce((sum, row) => sum + Number(row?.[key] || 0), 0)]));
    return `${rows.length} employees · ${TAX_FIELDS.map(({ key, label }) => `${label}: ${CURRENCY.format(totals[key])}`).join(" · ")}`;
  }
  if (field === "requiredApprovals") return `${value} authorized people`;
  if (field === "approvals" && Array.isArray(value)) {
    const people = value.map((approval) => `${approval.email || "Authorized person"}${approval.role ? ` (${ROLE_LABELS[approval.role] || approval.role})` : ""}`);
    return `${value.length} of 2${people.length ? ` — ${people.join(", ")}` : ""}`;
  }
  if (field.endsWith("At")) {
    const date = auditTimestamp(value);
    if (date) return new Intl.DateTimeFormat("en-AU", { dateStyle: "medium", timeStyle: "short" }).format(date);
  }
  if (typeof value === "object") return "Details recorded";
  return String(value);
}
function auditChangedFields(item) {
  const before = item.before && typeof item.before === "object" ? item.before : {};
  const after = item.after && typeof item.after === "object" ? item.after : {};
  const fields = AUDIT_FIELDS[item.collection] || [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => !AUDIT_METADATA_FIELDS.has(key));
  return fields.filter((field) => Object.hasOwn(before, field) || Object.hasOwn(after, field))
    .filter((field) => !auditValuesEqual(before[field], after[field]))
    .map((field) => ({ field, label: item.collection === "taxEmployees" && field === "active" ? "Payroll status" : AUDIT_FIELD_LABELS[field] || field, before: before[field], after: after[field], collection: item.collection }));
}
function AuditDetails({ item }) {
  const changes = auditChangedFields(item);
  return <details className="audit-details"><summary>View before and after</summary>
    {changes.length ? <div className="audit-diff-wrap"><table className="audit-diff-table"><thead><tr><th>Information</th><th>Before</th><th>After</th></tr></thead><tbody>{changes.map((change) => <tr key={change.field}><th scope="row">{change.label}</th><td>{item.before == null ? "No previous record" : auditValueLabel(change.field, change.before, item.collection)}</td><td>{item.after == null ? "No record" : auditValueLabel(change.field, change.after, item.collection)}</td></tr>)}</tbody></table></div>
      : <p className="audit-no-details">No readable before-and-after details were saved for this event.</p>}
  </details>;
}

function currentFinancialYear() {
  const today = new Date();
  const start = today.getMonth() >= 6 ? today.getFullYear() : today.getFullYear() - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}
function taxMonthKey(financialYear, monthIndex) {
  const startYear = Number(String(financialYear).slice(0, 4));
  const date = new Date(startYear, 6 + monthIndex, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}
function taxMonthIndex(financialYear, monthKey) {
  return TAX_MONTHS.findIndex((_, index) => taxMonthKey(financialYear, index) === monthKey);
}
function financialYearForMonth(monthKey) {
  const [year, month] = monthKey.split("-").map(Number);
  const start = month >= 7 ? year : year - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}
function summaryTaxMonths(periodMode, month, selectedYear, range) {
  if (periodMode === "year") return TAX_MONTHS.map((_, index) => taxMonthKey(`${selectedYear}-${String(Number(selectedYear) + 1).slice(-2)}`, index));
  if (periodMode === "month") return [month];
  if (!range?.start || !range?.end || range.start > range.end) return [];
  const keys = [];
  const start = new Date(Number(range.start.slice(0, 4)), Number(range.start.slice(5, 7)) - 1, 1);
  const end = new Date(Number(range.end.slice(0, 4)), Number(range.end.slice(5, 7)) - 1, 1);
  for (const cursor = start; cursor <= end && keys.length < 36; cursor.setMonth(cursor.getMonth() + 1)) {
    keys.push(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`);
  }
  return keys;
}
function parseTaxPeriodDateToken(token) {
  const value = token.trim();
  let year; let month; let day;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (match) [, year, month, day] = match;
  if (!match) {
    match = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/.exec(value);
    if (match) { day = match[1]; month = match[2]; year = match[3]; }
  }
  if (!match) {
    match = /^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s,-]+(\d{2,4})$/.exec(value);
    if (match) { day = match[1]; month = match[2]; year = match[3]; }
  }
  if (!match) {
    match = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{2,4})$/.exec(value);
    if (match) { month = match[1]; day = match[2]; year = match[3]; }
  }
  if (!match) return "";
  if (typeof month === "string" && /[A-Za-z]/.test(month)) {
    month = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }[month.slice(0, 3).toLowerCase()];
  }
  year = Number(year); month = Number(month); day = Number(day);
  if (year < 100) year += 2000;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
  return String(year) + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
}
function taxPeriodBounds(periodLabel) {
  const tokenPattern = /\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}\b|\b\d{1,2}[\s-](?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[\s,-]+\d{2,4}\b|\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+\d{2,4}\b/gi;
  return [...String(periodLabel || "").matchAll(tokenPattern)].map((match) => parseTaxPeriodDateToken(match[0])).filter(Boolean).sort();
}
function taxPeriodMatchesRange(period, range, periodMode) {
  if (!range?.start || !range?.end) return false;
  if (periodMode === "month" || periodMode === "year") return period.month >= range.start.slice(0, 7) && period.month <= range.end.slice(0, 7);
  const bounds = taxPeriodBounds(period.payPeriod);
  if (bounds.length) return bounds.at(-1) >= range.start && bounds[0] <= range.end;
  const [year, month] = period.month.split("-").map(Number);
  const monthStart = String(year) + "-" + String(month).padStart(2, "0") + "-01";
  const monthEnd = String(year) + "-" + String(month).padStart(2, "0") + "-" + String(new Date(year, month, 0).getDate()).padStart(2, "0");
  return range.start <= monthStart && range.end >= monthEnd;
}
function taxPeriodId(financialYear, monthKey, payPeriod) {
  const periodSlug = payPeriod.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 90) || "period";
  return `${financialYear}_${monthKey}_${periodSlug}`;
}
function supplierArchiveId(category, name) {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100) || "item";
  return `${category}_${slug}`;
}
function taxEmployeeList(customEmployees) {
  const defaultsById = new Map(customEmployees.map((employee) => [employee.id, employee]));
  const names = new Set(DEFAULT_TAX_EMPLOYEES.map((employee) => employee.name.toLowerCase()));
  return [...DEFAULT_TAX_EMPLOYEES.filter((employee) => defaultsById.get(employee.id)?.active !== false), ...customEmployees
    .filter((employee) => employee.active !== false && employee.name && !names.has(employee.name.trim().toLowerCase()))
    .map((employee) => ({ id: employee.id, name: employee.name.trim() }))]
    .sort((a, b) => {
      const aDefault = a.id.startsWith("default_"); const bDefault = b.id.startsWith("default_");
      if (aDefault && bDefault) return DEFAULT_TAX_EMPLOYEES.findIndex((item) => item.id === a.id) - DEFAULT_TAX_EMPLOYEES.findIndex((item) => item.id === b.id);
      if (aDefault !== bDefault) return aDefault ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

function parseTaxImportText(text, defaultFinancialYear, employees) {
  const result = { groups: [], errors: [], rowCount: 0 };
  if (!text.trim()) return result;
  const delimiter = text.includes("\t") ? "\t" : text.includes("|") ? "|" : ",";
  const rows = parseDelimitedText(text, delimiter).filter((row) => row.some((cell) => cell.trim()));
  if (rows.length < 2) { result.errors.push("Add a header row and at least one payroll row."); return result; }
  const keyFor = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const indexIn = (row, ...names) => row.map(keyFor).findIndex((header) => names.includes(header));
  const fieldKeyFor = (value) => ({ paygtax: "paygTax", payg: "paygTax", reimbursement: "reimb", netpay: "netPay" })[keyFor(value)] || keyFor(value);
  const fieldKeys = new Set(TAX_FIELDS.map((field) => field.key));
  const longHeaderIndex = rows.findIndex((row) => {
    const headers = row.map(keyFor);
    return ["month", "payperiod", "employee", "ordinary", "paygtax", "super", "reimb", "netpay"].every((key) => headers.includes(key));
  });
  const wideHeader = rows.map((row, headerIndex) => {
    const monthColumn = indexIn(row, "month");
    const payPeriodColumn = indexIn(row, "payperiod", "period");
    if (monthColumn < 0 || payPeriodColumn < 0 || headerIndex === rows.length - 1) return null;
    const fieldsRowIndex = rows.findIndex((candidate, index) => index > headerIndex && index <= headerIndex + 3 && candidate.filter((cell) => fieldKeys.has(fieldKeyFor(cell))).length >= 3);
    return fieldsRowIndex < 0 ? null : { headerIndex, fieldsRowIndex, monthColumn, payPeriodColumn };
  }).find(Boolean);

  if (longHeaderIndex < 0 && wideHeader) {
    const groupHeaders = rows[wideHeader.headerIndex];
    const fieldHeaders = rows[wideHeader.fieldsRowIndex];
    const wideGroups = [];
    let currentEmployee = "";
    for (let column = wideHeader.payPeriodColumn + 1; column < Math.max(groupHeaders.length, fieldHeaders.length); column += 1) {
      const groupLabel = groupHeaders[column]?.trim() || "";
      if (groupLabel && !["payperiodtotals", "totals", "srno", "month", "payperiod"].includes(keyFor(groupLabel))) currentEmployee = groupLabel;
      const fieldKey = fieldKeyFor(fieldHeaders[column] || "");
      if (!currentEmployee || !fieldKeys.has(fieldKey)) continue;
      let employeeGroup = wideGroups.find((group) => group.name.toLowerCase() === currentEmployee.toLowerCase());
      if (!employeeGroup) { employeeGroup = { name: currentEmployee, columns: {} }; wideGroups.push(employeeGroup); }
      employeeGroup.columns[fieldKey] = column;
    }
    const completeGroups = wideGroups.filter((group) => TAX_FIELDS.every((field) => Number.isInteger(group.columns[field.key])));
    if (!completeGroups.length) {
      result.errors.push("Could not find employee groups with Ordinary, PAYG Tax, Super, Reimb, and Net Pay columns. Use the downloaded template or the workbook’s two-row employee header.");
      return result;
    }
    const quote = (value) => '"' + String(value ?? "").replace(/"/g, '""') + '"';
    const longRows = ["FINANCIAL YEAR\tMONTH\tPAY PERIOD\tEMPLOYEE\tORDINARY\tPAYG TAX\tSUPER\tREIMB\tNET PAY"];
    rows.slice(wideHeader.fieldsRowIndex + 1).forEach((row) => {
      const month = row[wideHeader.monthColumn] || "";
      const payPeriod = row[wideHeader.payPeriodColumn] || "";
      // The supplied workbook ends with a totals row that has no month or pay-period date.
      if (!month.trim() || !payPeriod.trim() || keyFor(month) === "totals") return;
      for (const group of completeGroups) {
        const values = [defaultFinancialYear, month, payPeriod, group.name, ...TAX_FIELDS.map((field) => row[group.columns[field.key]] || "0")];
        if (values.slice(1).some((value) => String(value).trim())) longRows.push(values.map(quote).join("\t"));
      }
    });
    if (longRows.length === 1) { result.errors.push("No pay-period rows were found beneath the workbook headers."); return result; }
    return parseTaxImportText(longRows.join("\n"), defaultFinancialYear, employees);
  }

  const headers = rows[Math.max(0, longHeaderIndex)].map(keyFor);
  const index = (...names) => headers.findIndex((header) => names.includes(header));
  const columns = {
    financialYear: index("financialyear", "fy"), month: index("month"), payPeriod: index("payperiod", "period"),
    employee: index("employee", "employeename", "name"),
    ordinary: index("ordinary"), paygTax: index("paygtax", "payg"), super: index("super"), reimb: index("reimb", "reimbursement"), netPay: index("netpay"),
  };
  const required = ["month", "payPeriod", "employee", "ordinary", "paygTax", "super", "reimb", "netPay"];
  const missing = required.filter((key) => columns[key] < 0);
  if (missing.length) { result.errors.push(`Missing required column${missing.length === 1 ? "" : "s"}: ${missing.map((key) => key === "payPeriod" ? "PAY PERIOD" : key === "paygTax" ? "PAYG TAX" : key === "netPay" ? "NET PAY" : key.toUpperCase()).join(", ")}.`); return result; }
  const employeeByName = new Map();
  employees.forEach((employee) => {
    employeeByName.set(employee.name.trim().toLowerCase().replace(/\s+/g, " "), employee);
    employeeByName.set(employee.id.toLowerCase(), employee);
  });
  const groups = new Map();
  rows.slice(longHeaderIndex + 1).forEach((row, offset) => {
    const line = offset + longHeaderIndex + 2;
    try {
      const rawMonth = row[columns.month]?.trim() || "";
      const rawYear = columns.financialYear >= 0 ? row[columns.financialYear]?.trim() : "";
      const givenYear = rawYear.replace(/^FY\s*/i, "");
      let financialYear = givenYear || defaultFinancialYear;
      if (!/^\d{4}-\d{2}$/.test(financialYear) || Number(financialYear.slice(5)) !== (Number(financialYear.slice(0, 4)) + 1) % 100) throw new Error(`Invalid financial year “${rawYear}”.`);
      let monthKey = "";
      const monthDate = /^(\d{4})-(\d{1,2})$/.exec(rawMonth);
      if (monthDate) {
        monthKey = `${monthDate[1]}-${String(Number(monthDate[2])).padStart(2, "0")}`;
        const inferredYear = financialYearForMonth(monthKey);
        if (rawYear && inferredYear !== financialYear) throw new Error(`Month ${rawMonth} does not belong to FY ${financialYear}.`);
        if (!rawYear) financialYear = inferredYear;
      } else {
        const numericMonth = /^\d{1,2}$/.test(rawMonth) ? Number(rawMonth) : 0;
        const monthIndex = numericMonth >= 1 && numericMonth <= 12
          ? (numericMonth >= 7 ? numericMonth - 7 : numericMonth + 5)
          : TAX_MONTHS.findIndex((name) => name.toLowerCase().startsWith(rawMonth.toLowerCase().slice(0, 3)));
        if (monthIndex < 0) throw new Error(`Invalid month “${rawMonth}”. Use a month name or YYYY-MM.`);
        monthKey = taxMonthKey(financialYear, monthIndex);
      }
      const payPeriod = row[columns.payPeriod]?.trim().replace(/\s+/g, " ") || "";
      if (!payPeriod || payPeriod.length > 120) throw new Error("PAY PERIOD is required and must be 120 characters or fewer.");
      const employeeName = row[columns.employee]?.trim().replace(/\s+/g, " ") || "";
      const employee = employeeByName.get(employeeName.toLowerCase()) || employeeByName.get(employeeName.toLowerCase().replace(/\s+/g, " "));
      if (!employee) throw new Error(`Employee “${employeeName || "(blank)"}” is not in the active employee list.`);
      const values = { name: employee.name };
      for (const field of TAX_FIELDS) {
        const raw = row[columns[field.key]]?.trim() || "0";
        values[field.key] = parseLedgerMoney(raw);
        if (Math.abs(values[field.key]) > 999999999) throw new Error(`${field.label} exceeds the allowed amount.`);
      }
      const id = taxPeriodId(financialYear, monthKey, payPeriod);
      if (!groups.has(id)) groups.set(id, { id, financialYear, month: monthKey, payPeriod, employees: {} });
      const group = groups.get(id);
      if (group.employees[employee.id]) throw new Error(`${employee.name} is repeated for this pay period.`);
      group.employees[employee.id] = values;
      result.rowCount += 1;
    } catch (error) { result.errors.push(`Row ${line}: ${error.message}`); }
  });
  result.groups = [...groups.values()];
  return result;
}

function TaxesPage({ user, canEdit, employees: storedEmployees, taxPeriods, onNotice }) {
  const [financialYear, setFinancialYear] = useState(currentFinancialYear);
  const [editingPeriod, setEditingPeriod] = useState(null);
  const [showAddPeriod, setShowAddPeriod] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [newEmployeeName, setNewEmployeeName] = useState("");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("");
  const [employeeBusy, setEmployeeBusy] = useState(false);
  const [employeeError, setEmployeeError] = useState("");
  const employees = useMemo(() => taxEmployeeList(storedEmployees), [storedEmployees]);
  const availableYears = useMemo(() => {
    const currentStart = Number(currentFinancialYear().slice(0, 4));
    const values = Array.from({ length: currentStart + 4 - 2016 }, (_, index) => 2016 + index);
    taxPeriods.forEach((item) => {
      const start = Number(String(item.financialYear || "").slice(0, 4));
      if (Number.isFinite(start) && start > 0 && !values.includes(start)) values.push(start);
    });
    return values.sort((a, b) => b - a).map((start) => `${start}-${String(start + 1).slice(-2)}`);
  }, [taxPeriods]);
  const yearPeriods = useMemo(() => taxPeriods.filter((item) => item.financialYear === financialYear)
    .sort((a, b) => taxMonthIndex(financialYear, a.month) - taxMonthIndex(financialYear, b.month) || a.payPeriod.localeCompare(b.payPeriod)), [taxPeriods, financialYear]);
  const yearTotals = Object.fromEntries(TAX_FIELDS.map(({ key }) => [key, yearPeriods.reduce((sum, period) => sum + Object.values(period.employees || {}).reduce((sub, value) => sub + Number(value?.[key] || 0), 0), 0)]));
  const latestMonthPayroll = useMemo(() => {
    const month = yearPeriods.at(-1)?.month || "";
    const employeesWithPay = new Map();
    yearPeriods.filter((period) => period.month === month).forEach((period) => Object.entries(period.employees || {}).forEach(([id, values]) => {
      if (TAX_FIELDS.some(({ key }) => Number(values?.[key] || 0) !== 0)) employeesWithPay.set(id, values);
    }));
    return { month, employeesWithPay };
  }, [yearPeriods]);
  const latestMonthLabel = latestMonthPayroll.month
    ? TAX_MONTHS[taxMonthIndex(financialYear, latestMonthPayroll.month)]
    : "selected FY";
  const displayEmployees = useMemo(() => {
    const activeById = new Map(employees.map((employee) => [employee.id, employee]));
    const archived = new Map();
    latestMonthPayroll.employeesWithPay.forEach((values, id) => {
      if (!activeById.has(id) && !archived.has(id)) {
        archived.set(id, { id, name: values?.name || id.replace(/^default_/, "").replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()), archived: true });
      }
    });
    const idsWithPay = latestMonthPayroll.employeesWithPay;
    return [...employees.filter((employee) => idsWithPay.has(employee.id)), ...archived.values()];
  }, [employees, latestMonthPayroll]);
  const importEmployees = useMemo(() => {
    const knownIds = new Set(employees.map((employee) => employee.id));
    const archived = new Map();
    yearPeriods.forEach((period) => Object.entries(period.employees || {}).forEach(([id, values]) => {
      if (!knownIds.has(id) && !archived.has(id)) {
        archived.set(id, { id, name: values?.name || id.replace(/^default_/, "").replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()), archived: true });
      }
    }));
    return [...employees, ...archived.values()];
  }, [employees, yearPeriods]);
  const editingEmployees = useMemo(() => {
    if (!editingPeriod) return [];
    const visible = new Map(employees.map((employee) => [employee.id, employee]));
    Object.entries(editingPeriod.employees || {}).forEach(([id, values]) => {
      if (!visible.has(id)) visible.set(id, { id, name: values?.name || id.replace(/^default_/, "").replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()), archived: true });
    });
    return [...visible.values()];
  }, [employees, editingPeriod]);

  async function addEmployee(event) {
    event.preventDefault();
    setEmployeeError("");
    const name = newEmployeeName.trim().replace(/\s+/g, " ");
    if (!name) return;
    if (name.length > 100) { setEmployeeError("Employee names must be 100 characters or fewer."); return; }
    if (DEFAULT_TAX_EMPLOYEES.some((employee) => employee.name.toLowerCase() === name.toLowerCase()) || storedEmployees.some((employee) => employee.name?.trim().toLowerCase() === name.toLowerCase())) { setEmployeeError("That employee has already been listed, including employees removed from this year’s payroll."); return; }
    setEmployeeBusy(true);
    try {
      const employeeRef = doc(collection(payrollDb, "taxEmployees"));
      const auditRef = doc(collection(payrollDb, "taxAuditLogs"));
      const actorEmail = user.email || "";
      const after = { name, active: true, createdBy: user.uid, createdByEmail: actorEmail, createdAt: serverTimestamp(), updatedBy: user.uid, updatedByEmail: actorEmail, updatedAt: serverTimestamp(), auditEventId: auditRef.id };
      const batch = writeBatch(payrollDb);
      batch.set(employeeRef, after);
      batch.set(auditRef, { collection: "taxEmployees", documentId: employeeRef.id, action: "create", actorUid: user.uid, actorEmail, before: null, after, occurredAt: serverTimestamp() });
      await batch.commit();
      setNewEmployeeName("");
      onNotice(`${name} added to Taxes.`);
    } catch (error) { setEmployeeError(errorMessage(error)); }
    finally { setEmployeeBusy(false); }
  }

  async function saveTaxPeriod(values, priorPeriod) {
    const periodId = priorPeriod?.id || taxPeriodId(values.financialYear, values.month, values.payPeriod);
    const periodRef = doc(payrollDb, "taxPeriods", periodId);
    const auditRef = doc(collection(payrollDb, "taxAuditLogs"));
    const actorEmail = user.email || "";
    await runTransaction(payrollDb, async (transaction) => {
      const snapshot = await transaction.get(periodRef);
      if (!priorPeriod && snapshot.exists()) throw new Error("A pay period with this month and name already exists. Open it from the table to make changes.");
      if (priorPeriod && !snapshot.exists()) throw new Error("This pay period no longer exists. Refresh the page and try again.");
      const before = snapshot.exists() ? snapshot.data() : null;
      const after = {
        financialYear: values.financialYear, month: values.month, payPeriod: values.payPeriod,
        employees: values.employees,
        ...(before ? { createdBy: before.createdBy, createdByEmail: before.createdByEmail, createdAt: before.createdAt } : { createdBy: user.uid, createdByEmail: actorEmail, createdAt: serverTimestamp() }),
        updatedBy: user.uid, updatedByEmail: actorEmail, updatedAt: serverTimestamp(), auditEventId: auditRef.id,
      };
      transaction.set(periodRef, after);
      transaction.set(auditRef, { collection: "taxPeriods", documentId: periodId, action: before ? "update" : "create", actorUid: user.uid, actorEmail, before, after, occurredAt: serverTimestamp() });
    });
    setFinancialYear(values.financialYear);
    setEditingPeriod(null);
    setShowAddPeriod(false);
    onNotice(priorPeriod ? "Payroll period updated." : "Payroll period added.");
  }

  async function removeEmployee() {
    const employee = employees.find((item) => item.id === selectedEmployeeId);
    if (!employee || !window.confirm(`Remove ${employee.name} from future payroll entries? Existing pay periods will remain in the history.`)) return;
    setEmployeeError(""); setEmployeeBusy(true);
    const employeeRef = doc(payrollDb, "taxEmployees", employee.id);
    const auditRef = doc(collection(payrollDb, "taxAuditLogs"));
    const actorEmail = user.email || "";
    try {
      await runTransaction(payrollDb, async (transaction) => {
        const snapshot = await transaction.get(employeeRef);
        const before = snapshot.exists() ? snapshot.data() : null;
        if (before?.active === false) throw new Error("This employee was already removed. Refresh the page.");
        const nowFields = { updatedBy: user.uid, updatedByEmail: actorEmail, updatedAt: serverTimestamp(), auditEventId: auditRef.id };
        const after = before
          ? { ...before, active: false, ...nowFields }
          : { name: employee.name, active: false, createdBy: user.uid, createdByEmail: actorEmail, createdAt: serverTimestamp(), ...nowFields };
        transaction.set(employeeRef, after);
        transaction.set(auditRef, { collection: "taxEmployees", documentId: employee.id, action: "archive", actorUid: user.uid, actorEmail, before, after, occurredAt: serverTimestamp() });
      });
      setSelectedEmployeeId("");
      onNotice(`${employee.name} removed from future payroll entries. Existing payroll history is preserved.`);
    } catch (error) { setEmployeeError(errorMessage(error)); }
    finally { setEmployeeBusy(false); }
  }

  async function importTaxPeriods(groups) {
    const actorEmail = user.email || "";
    for (const group of groups) {
      const periodRef = doc(payrollDb, "taxPeriods", group.id);
      const auditRef = doc(collection(payrollDb, "taxAuditLogs"));
      await runTransaction(payrollDb, async (transaction) => {
        const snapshot = await transaction.get(periodRef);
        const before = snapshot.exists() ? snapshot.data() : null;
        const after = {
          financialYear: group.financialYear, month: group.month, payPeriod: group.payPeriod,
          employees: { ...(before?.employees || {}), ...group.employees },
          ...(before ? { createdBy: before.createdBy, createdByEmail: before.createdByEmail, createdAt: before.createdAt } : { createdBy: user.uid, createdByEmail: actorEmail, createdAt: serverTimestamp() }),
          updatedBy: user.uid, updatedByEmail: actorEmail, updatedAt: serverTimestamp(), auditEventId: auditRef.id,
        };
        transaction.set(periodRef, after);
        transaction.set(auditRef, { collection: "taxPeriods", documentId: periodRef.id, action: before ? "update" : "create", actorUid: user.uid, actorEmail, before, after, occurredAt: serverTimestamp() });
      });
    }
    setShowImport(false);
    onNotice(`Imported payroll data for ${groups.length} pay period${groups.length === 1 ? "" : "s"}. Existing employees in those periods were kept.`);
  }

  return <>
    <div className="page-heading taxes-page-heading"><div><div className="eyebrow dark">Payroll And Tax</div><h1>Taxes</h1><p>Review payroll by financial year and pay period, with totals for each employee.</p></div><div className="tax-year-picker"><label>Financial year<select value={financialYear} onChange={(event) => setFinancialYear(event.target.value)}>{availableYears.map((year) => <option key={year} value={year}>{`FY ${year}`}</option>)}</select></label></div></div>
    <section className="panel tax-register-panel"><div className="panel-heading tax-register-heading"><div><h2>Pay Periods</h2><p>Add one pay period manually or import payroll from the employee wage-summary sheet. Past entries remain available after an employee is removed.</p></div><div className="panel-actions"><span className="panel-count">{yearPeriods.length} periods · {displayEmployees.length} with pay in {latestMonthLabel}</span>{canEdit && <><button className="secondary-button" onClick={() => setShowImport(true)}><Icon name="download" />Import payroll</button><button className="primary-button" onClick={() => setShowAddPeriod(true)}><Icon name="plus" />Add Pay Period</button></>}</div></div>
      {canEdit && <div className="tax-employee-management"><form className="tax-employee-form" onSubmit={addEmployee}><label>Add Employee<input maxLength={100} value={newEmployeeName} onChange={(event) => setNewEmployeeName(event.target.value)} placeholder="Employee name" /></label><button className="secondary-button" disabled={employeeBusy || !newEmployeeName.trim()}>{employeeBusy ? "Saving…" : "Add Employee"}</button></form><form className="tax-employee-form remove-tax-employee-form" onSubmit={(event) => { event.preventDefault(); removeEmployee(); }}><label>Remove Employee<select value={selectedEmployeeId} onChange={(event) => setSelectedEmployeeId(event.target.value)}><option value="">Choose an employee</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}</select></label><button className="secondary-button" disabled={employeeBusy || !selectedEmployeeId}><Icon name="trash" />Remove Employee</button></form>{employeeError && <div className="form-error tax-employee-error">{employeeError}</div>}</div>}
      <div className="table-wrap tax-table-wrap"><table className="tax-payroll-table"><thead><tr><th rowSpan="2">Sr. No.</th><th rowSpan="2">Month</th><th rowSpan="2">Pay Period</th><th className="tax-total-group" colSpan={TAX_FIELDS.length}>Pay Period Totals</th>{displayEmployees.map((employee) => <th key={employee.id} className={`tax-employee-group ${employee.archived ? "tax-archived-employee" : ""}`} colSpan={TAX_FIELDS.length}>{employee.name}{employee.archived ? " · Archived" : ""}</th>)}</tr><tr>{["totals", ...displayEmployees.map((employee) => employee.id)].map((employeeId) => TAX_FIELDS.map((field) => <th key={`${employeeId}-${field.key}`}>{field.label}</th>))}</tr></thead><tbody>{yearPeriods.map((period, index) => {
        const totals = Object.fromEntries(TAX_FIELDS.map(({ key }) => [key, Object.values(period.employees || {}).reduce((sum, value) => sum + Number(value?.[key] || 0), 0)]));
        return <tr key={period.id}><td>{index + 1}</td><td>{TAX_MONTH_SHORT[taxMonthIndex(financialYear, period.month)] || period.month}</td><td className="tax-pay-period-cell"><span>{period.payPeriod}</span>{canEdit && <button className="edit-button" aria-label={`Edit ${period.payPeriod}`} onClick={() => setEditingPeriod(period)}><Icon name="edit" /></button>}</td>{TAX_FIELDS.map((field) => <td key={`total-${field.key}`} className="tax-total-cell">{CURRENCY.format(totals[field.key])}</td>)}{displayEmployees.map((employee) => TAX_FIELDS.map((field) => { const amount = Number(period.employees?.[employee.id]?.[field.key] || 0); return <td key={`${employee.id}-${field.key}`}>{amount === 0 ? "—" : CURRENCY.format(amount)}</td>; }))}</tr>;
      })}{yearPeriods.length > 0 && <tr className="tax-total-row"><td colSpan="3">FY Total</td>{TAX_FIELDS.map((field) => <td key={`year-total-${field.key}`} className="tax-total-cell">{CURRENCY.format(yearTotals[field.key])}</td>)}{displayEmployees.map((employee) => TAX_FIELDS.map((field) => {
        const total = yearPeriods.reduce((sum, period) => sum + Number(period.employees?.[employee.id]?.[field.key] || 0), 0);
        return <td key={`year-${employee.id}-${field.key}`}>{total === 0 ? "—" : CURRENCY.format(total)}</td>;
      }))}</tr>}</tbody></table>{yearPeriods.length === 0 && <div className="admin-empty">No pay periods have been entered for FY {financialYear}.</div>}</div>
    </section>
    {showAddPeriod && <TaxPeriodModal financialYear={financialYear} availableYears={availableYears} employees={employees} period={null} onClose={() => setShowAddPeriod(false)} onSave={(values) => saveTaxPeriod(values, null)} />}
    {editingPeriod && <TaxPeriodModal financialYear={editingPeriod.financialYear || financialYear} availableYears={availableYears} employees={editingEmployees} period={editingPeriod} onClose={() => setEditingPeriod(null)} onSave={(values) => saveTaxPeriod(values, editingPeriod)} />}
    {showImport && <TaxImportModal financialYear={financialYear} availableYears={availableYears} employees={importEmployees} onClose={() => setShowImport(false)} onImport={importTaxPeriods} />}
  </>;
}

function TaxImportModal({ financialYear, availableYears, employees, onClose, onImport }) {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [selectedFinancialYear, setSelectedFinancialYear] = useState(financialYear);
  const [selectedEmployee, setSelectedEmployee] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const parsed = useMemo(() => parseTaxImportText(text, selectedFinancialYear, employees), [text, selectedFinancialYear, employees]);
  const selectedGroups = useMemo(() => {
    if (!selectedEmployee) return [];
    return parsed.groups.map((group) => {
      const pickedEmployees = selectedEmployee === "__all__" ? group.employees : group.employees?.[selectedEmployee] ? { [selectedEmployee]: group.employees[selectedEmployee] } : {};
      return { ...group, employees: pickedEmployees };
    }).filter((group) => Object.keys(group.employees).length > 0);
  }, [parsed.groups, selectedEmployee]);
  const selectedRowCount = selectedGroups.reduce((sum, group) => sum + Object.keys(group.employees).length, 0);
  function downloadTemplate() {
    const header = "FINANCIAL YEAR,MONTH,PAY PERIOD,EMPLOYEE,ORDINARY,PAYG TAX,SUPER,REIMB,NET PAY\r\n";
    const sample = `FY ${selectedFinancialYear},July,14/07/${selectedFinancialYear.slice(0, 4)},${employees[0]?.name || "Employee Name"},0,0,0,0,0\r\n`;
    const url = URL.createObjectURL(new Blob([header, sample], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "tax-payroll-import-template.csv"; link.click(); URL.revokeObjectURL(url);
  }
  async function loadFile(event) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    setError(""); setFileName(file.name); setText(await file.text());
  }
  async function submit(event) {
    event.preventDefault(); setError("");
    if (!selectedEmployee || !selectedRowCount || parsed.errors.length) return;
    setBusy(true);
    try { await onImport(selectedGroups); onClose(); }
    catch (problem) { setError(errorMessage(problem)); }
    finally { setBusy(false); }
  }
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
    <section className="modal-card import-modal tax-import-modal" role="dialog" aria-modal="true" aria-labelledby="tax-import-title">
      <div className="modal-heading"><div><span className="eyebrow dark">Payroll Import</span><h2 id="tax-import-title">Import Payroll</h2><p>Choose the employee whose data is in the file, or import everyone together.</p></div><button className="close-button" onClick={onClose} aria-label="Close" disabled={busy}>×</button></div>
      <form onSubmit={submit}>
        <div className="tax-import-options"><label>Financial year<select value={selectedFinancialYear} onChange={(event) => setSelectedFinancialYear(event.target.value)} disabled={busy}>{availableYears.map((year) => <option key={year} value={year}>{`FY ${year}`}</option>)}</select></label><label>Whose data are you importing?<select required value={selectedEmployee} onChange={(event) => setSelectedEmployee(event.target.value)} disabled={busy}><option value="">Choose an employee</option><option value="__all__">All employees in this file</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}{employee.archived ? " · Archived" : ""}</option>)}</select></label></div>
        <div className="import-file-control"><label>Choose a CSV/TSV file<input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={loadFile} disabled={busy} /></label><button type="button" className="secondary-button import-template-button" onClick={downloadTemplate}><Icon name="download" />Download template</button></div>
        {fileName && <div className="import-file-name">Loaded: {fileName}</div>}
        <label className="import-paste-label">Or paste the Excel rows<textarea value={text} onChange={(event) => { setText(event.target.value); setFileName(""); setError(""); }} rows="9" placeholder={`FINANCIAL YEAR\tMONTH\tPAY PERIOD\tEMPLOYEE\tORDINARY\tPAYG TAX\tSUPER\tREIMB\tNET PAY\nFY ${selectedFinancialYear}\tJUL\t14/07/${selectedFinancialYear.slice(0, 4)}\t${employees[0]?.name || "Employee Name"}\t0\t0\t0\t0\t0`} disabled={busy} /></label>
        {text.trim() && <div className="import-preview"><div className="import-summary"><div><strong>{selectedRowCount}</strong><span>selected employee rows ready</span></div><div><strong>{selectedGroups.length}</strong><span>pay periods</span></div><div><strong>{parsed.errors.length}</strong><span>rows with errors</span></div></div>{selectedEmployee && selectedEmployee !== "__all__" && selectedRowCount === 0 && !parsed.errors.length && <div className="tax-import-errors">No payroll rows were found for this employee. Choose another employee or import everyone in the file.</div>}{parsed.errors.length > 0 && <div className="tax-import-errors">{parsed.errors.slice(0, 8).map((item) => <div key={item}>{item}</div>)}{parsed.errors.length > 8 && <div>And {parsed.errors.length - 8} more…</div>}</div>}</div>}
        {error && <div className="form-error modal-error">{error}</div>}
        <div className="modal-actions"><span className="modal-note"><Icon name="info" />Workbook employee columns and the long template format are supported. Existing entries stay in the period.</span><button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Cancel</button><button className="primary-button" disabled={busy || !selectedEmployee || !selectedRowCount || parsed.errors.length > 0}>{busy ? "Importing…" : "Import payroll"}</button></div>
      </form>
    </section>
  </div>;
}

function TaxPeriodModal({ financialYear, availableYears, employees, period, onClose, onSave }) {
  const [selectedFinancialYear, setSelectedFinancialYear] = useState(financialYear);
  const initialMonth = period?.month || taxMonthKey(financialYear, Math.max(0, taxMonthIndex(financialYear, monthValue())));
  const [month, setMonth] = useState(initialMonth);
  const [payPeriod, setPayPeriod] = useState(period?.payPeriod || "");
  const [amounts, setAmounts] = useState(() => Object.fromEntries(employees.map((employee) => [employee.id,
    Object.fromEntries(TAX_FIELDS.map(({ key }) => [key, period?.employees?.[employee.id]?.[key] ?? 0]))])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault(); setError("");
    const cleanPayPeriod = payPeriod.trim().replace(/\s+/g, " ");
    if (!cleanPayPeriod) { setError("Enter the pay period dates or label."); return; }
    if (cleanPayPeriod.length > 120) { setError("The pay period label must be 120 characters or fewer."); return; }
    const payroll = {};
    for (const employee of employees) {
      const row = {};
      for (const { key } of TAX_FIELDS) {
        const raw = amounts[employee.id]?.[key];
        const value = raw === "" || raw == null ? 0 : Number(raw);
        if (!Number.isFinite(value) || Math.abs(value) > 999999999) { setError(`Enter a valid amount for ${employee.name} · ${key}.`); return; }
        row[key] = value;
      }
      row.name = employee.name;
      payroll[employee.id] = row;
    }
    setBusy(true);
    try { await onSave({ financialYear: selectedFinancialYear, month, payPeriod: cleanPayPeriod, employees: payroll }); }
    catch (problem) { setError(errorMessage(problem)); }
    finally { setBusy(false); }
  }
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}><section className="modal-card tax-period-modal" role="dialog" aria-modal="true" aria-labelledby="tax-period-title">
    <div className="modal-heading"><div><span className="eyebrow dark">FY {selectedFinancialYear}</span><h2 id="tax-period-title">{period ? "Edit Pay Period" : "Add Pay Period"}</h2><p>Enter each employee’s Ordinary, PAYG Tax, Super, Reimb, and Net Pay.</p></div><button className="close-button" onClick={onClose} aria-label="Close" disabled={busy}>×</button></div>
    <form onSubmit={submit}><div className="tax-period-fields"><label>Financial Year<select value={selectedFinancialYear} onChange={(event) => { const nextYear = event.target.value; const monthIndex = Math.max(0, taxMonthIndex(selectedFinancialYear, month)); setSelectedFinancialYear(nextYear); setMonth(taxMonthKey(nextYear, monthIndex)); }} disabled={Boolean(period)}>{availableYears.map((year) => <option key={year} value={year}>{`FY ${year}`}</option>)}</select></label><label>Month<select value={month} onChange={(event) => setMonth(event.target.value)}>{TAX_MONTHS.map((name, index) => <option key={name} value={taxMonthKey(selectedFinancialYear, index)}>{name}</option>)}</select></label><label>Pay Period<input required maxLength={120} value={payPeriod} onChange={(event) => setPayPeriod(event.target.value)} placeholder="e.g. 14/07/2026" /></label></div>
      <div className="table-wrap tax-entry-form-wrap"><table className="tax-entry-form-table"><thead><tr><th>Employee</th>{TAX_FIELDS.map((field) => <th key={field.key}>{field.label}</th>)}</tr></thead><tbody>{employees.map((employee) => <tr key={employee.id}><th>{employee.name}</th>{TAX_FIELDS.map((field) => <td key={field.key}><input type="number" step="0.01" aria-label={`${employee.name} ${field.label}`} value={amounts[employee.id]?.[field.key] ?? 0} onChange={(event) => setAmounts((previous) => ({ ...previous, [employee.id]: { ...previous[employee.id], [field.key]: event.target.value } }))} /></td>)}</tr>)}</tbody></table></div>
      {error && <div className="form-error modal-error">{error}</div>}<div className="modal-actions"><span className="modal-note"><Icon name="lock" />Amounts are saved to this financial year and pay period.</span><button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Cancel</button><button className="primary-button" disabled={busy}>{busy ? "Saving…" : period ? "Save Changes" : "Save Pay Period"}</button></div>
    </form>
  </section></div>;
}

function AuditLogPage({ auditLogs, users: managedUsers = [], hasMore, loading, onLoadOlder }) {
  const [selectedUser, setSelectedUser] = useState("");
  const users = [...new Set([...managedUsers.map((item) => item.email), ...auditLogs.map((item) => item.actorEmail || "System")].filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const filteredLogs = selectedUser ? auditLogs.filter((item) => (item.actorEmail || "System") === selectedUser) : auditLogs;
  return <>
    <div className="page-heading"><div><div className="eyebrow dark">Audit Log</div><h1>Audit Log</h1><p>Full recorded history of account activity and financial changes.</p></div></div>
    <section className="panel account-panel"><div className="panel-heading audit-panel-heading"><div><h2>Activity History</h2><p>Changes are recorded in plain language. Audit documents cannot be edited or deleted in the app.</p></div><label className="audit-user-filter">Filter by user<select value={selectedUser} onChange={(event) => setSelectedUser(event.target.value)}><option value="">All users</option>{users.map((email) => <option key={email} value={email}>{email}</option>)}</select></label><span className="panel-count">{filteredLogs.length} shown · {auditLogs.length} loaded</span></div><div className="table-wrap"><table className="admin-table audit-table"><thead><tr><th>WHEN</th><th>WHO</th><th>CHANGE</th><th>RECORD</th><th>DETAILS</th></tr></thead><tbody>{filteredLogs.map((item) => <tr key={item.id}><td>{formatAuditTime(item.occurredAt)}</td><td>{item.actorEmail || "System"}</td><td><span className="request-status completed">{auditActionLabel(item)}</span></td><td>{auditRecordLabel(item)}</td><td><AuditDetails item={item} /></td></tr>)}</tbody></table>{filteredLogs.length === 0 && <div className="admin-empty">No activity matches this user filter.</div>}</div>{hasMore && <div className="audit-load-more"><button className="secondary-button" onClick={onLoadOlder} disabled={loading}><Icon name="history" />{loading ? "Loading older activity…" : "Load older activity"}</button></div>}</section>
  </>;
}

function WorkInProgressPage({ title }) {
  return <>
    <div className="page-heading"><div><div className="eyebrow dark">PW Cash Flow</div><h1>{titleCase(title)}</h1></div></div>
    <section className="panel work-in-progress-panel">
      <span className="work-in-progress-badge">WIP</span>
      <h2>Work In Progress</h2>
    </section>
  </>;
}

function formatAuditTime(value) {
  const date = value?.toDate ? value.toDate() : value ? new Date(value) : null;
  return date && !Number.isNaN(date.valueOf()) ? new Intl.DateTimeFormat("en-AU", { dateStyle: "medium", timeStyle: "short" }).format(date) : "—";
}

function LoginScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function login(event) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      await setPersistence(auth, browserSessionPersistence);
      const normalizedEmail = email.trim().toLowerCase();
      await signInWithEmailAndPassword(auth, normalizedEmail, password);
      if (PAYROLL_DB2_EMAILS.includes(normalizedEmail)) {
        // If DB2 has not yet been linked or has a different password, the app
        // stays signed into DB1 and the secure connect dialog handles DB2.
        await connectPayrollAuth(normalizedEmail, password).catch(() => {});
      }
    } catch (error) { setMessage(errorMessage(error)); }
    finally { setBusy(false); }
  }
  async function resetPassword() {
    if (!email.trim()) { setMessage("Enter your email above, then choose reset password."); return; }
    setBusy(true); setMessage("");
    try {
      const normalizedEmail = email.trim().toLowerCase();
      await sendPasswordResetEmail(auth, normalizedEmail);
      if (PAYROLL_DB2_EMAILS.includes(normalizedEmail)) {
        await sendPasswordResetEmail(payrollAuth, normalizedEmail).catch((error) => {
          if (error?.code !== "auth/user-not-found") throw error;
        });
        setMessage("If an account exists for that email, password reset link(s) have been sent. Set the same password for both sign-ins.");
      } else setMessage("If an account exists for that email, a reset link has been sent.");
    }
    catch (error) {
      setMessage(error?.code === "auth/user-not-found" || error?.code === "auth/invalid-email"
        ? "If an account exists for that email, a reset link has been sent."
        : errorMessage(error));
    }
    finally { setBusy(false); }
  }
  return <div className="login-page">
    <div className="login-image" aria-hidden="true"><img src="/logo.jpg" alt="" /><div className="image-shade" /><div className="image-caption"><span className="eyebrow">Precise Way Engineering</span><h1>Clear Records.<br />Confident Decisions.</h1><p>Supplier costs and payments, together in one secure workspace.</p><div className="caption-rule" /></div></div>
    <section className="login-panel"><div className="mobile-logo"><img src="/logo.jpg" alt="Precise Way Engineering" /></div><div className="login-form-wrap"><div className="login-kicker"><span className="kicker-line" />PW Cash Flow · Financial Management</div><h2>Welcome Back</h2><p className="login-subtitle">Sign in with your company account to continue.</p>
      <form onSubmit={login} className="login-form"><label>Email address<input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@company.com" /></label><label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" /></label>{message && <div className={message.startsWith("If an account") ? "form-success" : "form-error"}>{message}</div>}<button className="primary-button login-button" disabled={busy}>{busy ? "Please wait…" : "Sign in"}<Icon name="arrow" /></button></form>
      <button className="text-button reset-button" onClick={resetPassword} disabled={busy}>Forgot your password?</button><div className="login-foot"><Icon name="lock" /><span>Authorized company users only</span></div></div><div className="login-copyright">© {new Date().getFullYear()} PW Cash Flow · Precise Way Engineering</div></section>
  </div>;
}

function PayrollConnectDialog({ email, onConnect, onResetPassword, onSignOut }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [resetSent, setResetSent] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setBusy(true); setMessage("");
    try { await onConnect(password); }
    catch (error) { setMessage(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return <div className="modal-backdrop"><section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="payroll-connect-title">
    <div className="modal-heading"><div><span className="eyebrow dark">Taxes · Secure database</span><h2 id="payroll-connect-title">Connect Payroll Access</h2></div></div>
    <p className="modal-description">Taxes data is stored in the separate payroll database. Enter your current company password once to connect this sign-in.</p>
    <form className="modal-form" onSubmit={submit}>
      <label>Company email<input type="email" value={email || ""} readOnly /></label>
      <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      {message && <div className="form-error">{message}</div>}
      {resetSent && <div className="form-success">A payroll password reset email was sent. Set it to match your company sign-in password.</div>}
      <button type="button" className="text-button" disabled={busy} onClick={async () => {
        setMessage(""); setResetSent(false);
        try { await onResetPassword(); setResetSent(true); }
        catch (error) { setMessage(errorMessage(error)); }
      }}>Send payroll password reset</button>
      <div className="modal-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onSignOut}>Sign out</button><button className="primary-button" disabled={busy || !password}>{busy ? "Connecting…" : "Connect Taxes"}</button></div>
    </form>
  </section></div>;
}

function ProvisioningScreen({ message, onSignOut }) {
  return <div className="provision-page"><div className="provision-card"><img src="/logo.jpg" alt="Precise Way Engineering" /><div className="provision-icon"><Icon name="lock" /></div><h1>Account Access Is Not Ready</h1><p>{message}</p><p className="provision-help">Ask your Firebase administrator to add a role to your user profile before using this system.</p><button className="secondary-button" onClick={onSignOut}>Sign out</button></div></div>;
}

function Overview({ entries, openLedger, month, setMonth }) {
  const [periodMode, setPeriodMode] = useState("month");
  const [weekValue, setWeekValue] = useState(isoWeekValue());
  const [customStart, setCustomStart] = useState(`${month}-01`);
  const [customEnd, setCustomEnd] = useState(() => `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, "0")}`);
  const selectedYear = month.slice(0, 4);
  const availableYears = [...new Set([...entries.map((item) => item.date?.slice(0, 4)).filter(Boolean), selectedYear])].sort((a, b) => b.localeCompare(a));
  const monthEnd = `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, "0")}`;
  const weekRange = periodMode === "week" ? isoWeekRange(weekValue) : null;
  const customRangeValid = Boolean(customStart && customEnd && customStart <= customEnd);
  const range = periodMode === "month" ? { start: `${month}-01`, end: monthEnd }
    : periodMode === "year" ? { start: `${selectedYear}-01-01`, end: `${selectedYear}-12-31` }
      : periodMode === "week" ? weekRange
        : periodMode === "custom" && customRangeValid ? { start: customStart, end: customEnd } : null;
  const periodLabel = periodMode === "month" ? monthLabel(month)
    : periodMode === "year" ? selectedYear
      : periodMode === "custom" && !range ? "Choose a valid date range"
        : range ? dateRangeLabel(range.start, range.end) : "Choose a week";
  const periodEntries = entries.filter((item) => Boolean(range && item.date && item.date >= range.start && item.date <= range.end));
  const expenses = periodEntries.reduce((sum, item) => sum + Number(item.debit || 0), 0);
  const payments = periodEntries.reduce((sum, item) => sum + Number(item.credit || 0), 0);
  const balanceAtEnd = range ? entries.filter((item) => item.date && item.date <= range.end)
    .reduce((sum, item) => sum + Number(item.credit || 0) - Number(item.debit || 0), 0) : 0;
  const suppliers = new Set(periodEntries.map((item) => `${item.category}:${item.supplier}`)).size;
  const periodQualifier = periodMode === "month" ? "this month" : periodMode === "week" ? "this week" : periodMode === "year" ? `in ${selectedYear}` : "in date range";
  return <>
    <div className="page-heading"><div><div className="eyebrow dark">Financial Management</div><h1>Good Day</h1><p>Your supplier activity at a glance for {periodLabel}.</p></div><div className="heading-actions overview-period-controls"><label className="period-mode-picker"><span>View period</span><select value={periodMode} onChange={(event) => setPeriodMode(event.target.value)}><option value="month">Month</option><option value="week">Week</option><option value="year">Full year</option><option value="custom">Custom range</option></select></label>{periodMode === "month" && <MonthPicker value={month} onChange={setMonth} />}{periodMode === "year" && <label className="month-picker"><span><Icon name="calendar" />Reporting year</span><select value={selectedYear} onChange={(event) => setMonth(`${event.target.value}-01`)}>{availableYears.map((year) => <option key={year} value={year}>{year}</option>)}</select></label>}{periodMode === "week" && <label className="month-picker"><span><Icon name="calendar" />Reporting week</span><input type="week" value={weekValue} onChange={(event) => setWeekValue(event.target.value)} /></label>}{periodMode === "custom" && <div className="custom-range-picker"><label><span>From</span><input type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} /></label><label><span>To</span><input type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} /></label></div>}</div></div>
    <div className="stats-grid"><StatCard label={`Expenses ${periodQualifier}`} amount={CURRENCY.format(expenses)} icon="arrowDown" tone="peach" /><StatCard label={`Payments ${periodQualifier}`} amount={CURRENCY.format(payments)} icon="arrowUp" tone="mint" /><StatCard label="Balance at period end" amount={formatAmount(balanceAtEnd)} icon="wallet" tone="lavender" /><StatCard label="Suppliers in period" amount={String(suppliers)} icon="briefcase" tone="sand" /></div>
    <section className="welcome-panel"><div className="welcome-copy"><span className="section-kicker">Period Control</span><h2>Every Supplier, In View.</h2><p>Review expenses and payments for {periodLabel}, maintain supplier ledgers, and print a clean summary for your records.</p><button className="primary-button" onClick={() => openLedger("frequent")}>Open supplier ledgers <Icon name="arrow" /></button></div><div className="welcome-art"><div className="art-circle circle-one" /><div className="art-circle circle-two" /><div className="art-card"><span className="art-label">Selected Period Activity</span><div className="art-bars"><i style={{ height: "42%" }} /><i style={{ height: "65%" }} /><i style={{ height: "50%" }} /><i style={{ height: "82%" }} /><i style={{ height: "62%" }} /><i style={{ height: "95%" }} /><i style={{ height: "72%" }} /></div><div className="art-line" /></div></div></section>
    <div className="quick-grid"><button className="quick-card" onClick={() => openLedger("frequent")}><span className="quick-icon teal"><Icon name="repeat" /></span><span><strong>Frequent suppliers</strong><small>21 regular trade suppliers</small></span><Icon name="arrow" /></button><button className="quick-card" onClick={() => openLedger("occasional")}><span className="quick-icon orange"><Icon name="briefcase" /></span><span><strong>Occasional suppliers</strong><small>35 additional suppliers</small></span><Icon name="arrow" /></button></div>
  </>;
}

function StatCard({ label, amount, icon, tone }) {
  return <div className="stat-card"><div className={`stat-icon ${tone}`}><Icon name={icon} /></div><div><span className="stat-label">{label}</span><strong className="stat-value">{amount}</strong></div></div>;
}

function LedgerPage({ category, month, setMonth, suppliers, archivedSuppliers = [], entries, currentEntries, periods, selectedSupplier, setSelectedSupplier, canEdit, onAdd, onEdit, onAddSupplier, onImport, onDelete, user }) {
  const [periodMode, setPeriodMode] = useState("month");
  const [invoiceToView, setInvoiceToView] = useState(null);
  const [weekValue, setWeekValue] = useState(isoWeekValue());
  const [customStart, setCustomStart] = useState(`${month}-01`);
  const [customEnd, setCustomEnd] = useState(`${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, "0")}`);
  const indirect = category === "indirect";
  const subcontractor = category === "subcontractors";
  const showCostItem = indirect && !selectedSupplier;
  const showSubcontractor = subcontractor && !selectedSupplier;
  const lockedMonths = new Set(periods.filter((period) => period.locked).map((period) => period.id));
  const isDateLocked = (date) => lockedMonths.has(date ? date.slice(0, 7) : "undated");
  const selectedYear = month.slice(0, 4);
  const availableYears = [...new Set([...currentEntries.map((entry) => entry.date?.slice(0, 4)).filter(Boolean), selectedYear])].sort((a, b) => b.localeCompare(a));
  const weekRange = periodMode === "week" ? isoWeekRange(weekValue) : null;
  const customRangeValid = Boolean(customStart && customEnd && customStart <= customEnd);
  const range = periodMode === "week" ? weekRange : periodMode === "custom" && customRangeValid ? { start: customStart, end: customEnd } : null;
  const periodLabel = periodMode === "undated" ? "Undated entries" : periodMode === "year" ? selectedYear : periodMode === "month" ? monthLabel(month) : range ? dateRangeLabel(range.start, range.end) : "Choose a valid date range";
  const defaultEntryDate = periodMode === "month" ? `${month}-01` : periodMode === "year" ? `${selectedYear}-01-01` : range?.start || "";
  const periodEntries = currentEntries.filter((entry) => periodMode === "undated" ? indirect && !entry.date : periodMode === "year" ? entry.date?.slice(0, 4) === selectedYear : periodMode === "month" ? entry.date?.slice(0, 7) === month : Boolean(range && entry.date && entry.date >= range.start && entry.date <= range.end));
  const ledgerName = titleCase(CATEGORY_LABELS[category]);
  const entityName = indirect ? "cost item" : subcontractor ? "subcontractor" : "supplier";
  const entityPlural = indirect ? "cost items" : subcontractor ? "subcontractors" : "suppliers";
  const ledgerEntityColumnSpan = subcontractor ? (showSubcontractor ? 7 : 6) : showCostItem ? 5 : indirect ? 4 : selectedSupplier ? 6 : 7;
  const ledgerRunningBalance = entries.filter((entry) => entry.category === category && (!selectedSupplier || entry.supplier === selectedSupplier)).reduce((sum, entry) => sum + Number(entry.credit || 0) - Number(entry.debit || 0), 0);
  const expenses = periodEntries.reduce((sum, entry) => sum + Number(entry.debit || 0), 0);
  const payments = periodEntries.reduce((sum, entry) => sum + Number(entry.credit || 0), 0);
  const visibleBalance = periodMode === "undated" ? periodEntries.reduce((sum, entry) => sum + Number(entry.credit || 0) - Number(entry.debit || 0), 0) : ledgerRunningBalance;
  const sortedAll = entries.filter((entry) => entry.category === category && (!selectedSupplier || entry.supplier === selectedSupplier)).slice().sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0));
  const balances = new Map(); const runningBySupplier = new Map(); const undatedRunningBySupplier = new Map();
  for (const entry of sortedAll) {
    const balanceBySupplier = entry.date ? runningBySupplier : undatedRunningBySupplier;
    const running = (balanceBySupplier.get(entry.supplier) || 0) + Number(entry.credit || 0) - Number(entry.debit || 0);
    balanceBySupplier.set(entry.supplier, running); balances.set(entry.id, running);
  }
  const periodName = periodMode === "undated" ? "undated period" : periodMode === "year" ? "year" : periodMode === "month" ? "month" : periodMode === "week" ? "week" : "date range";
  return <>
    <div className="page-heading ledger-heading"><div><div className="eyebrow dark">{indirect ? "Indirect Cost Control" : subcontractor ? "Subcontractor Control" : "Supplier Control"}</div><h1>{ledgerName}</h1><p>{indirect ? "Select a cost category, record invoices or payments, and track its balance." : subcontractor ? "Review subcontractor invoices, approvals, project codes, and timesheet periods." : "Track invoices, payments, and running balances by supplier."}</p></div><div className="heading-actions"><label className="period-mode-picker"><span>View period</span><select value={periodMode} onChange={(event) => setPeriodMode(event.target.value)}><option value="month">Month</option><option value="week">Week</option><option value="year">Full year</option>{indirect && <option value="undated">Undated entries</option>}<option value="custom">Custom range</option></select></label>{periodMode === "month" && <MonthPicker value={month} onChange={setMonth} />}{periodMode === "year" && <label className="month-picker"><span><Icon name="calendar" />Reporting year</span><select value={selectedYear} onChange={(event) => setMonth(`${event.target.value}-01`)}>{availableYears.map((year) => <option key={year} value={year}>{year}</option>)}</select></label>}{periodMode === "week" && <label className="month-picker"><span><Icon name="calendar" />Reporting week</span><input type="week" value={weekValue} onChange={(event) => setWeekValue(event.target.value)} /></label>}{periodMode === "custom" && <div className="custom-range-picker"><label><span>From</span><input type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} /></label><label><span>To</span><input type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} /></label></div>}<button className="print-button" onClick={() => window.print()}><Icon name="print" />Print ledger</button></div></div>
    <div className="summary-strip"><div><span className="strip-label">{periodMode === "undated" ? "Undated" : periodMode === "year" ? "Year" : periodMode === "month" ? "Month" : periodMode === "week" ? "Week" : "Date range"}</span><strong>{periodLabel}</strong></div><div><span className="strip-label">Transactions</span><strong>{periodEntries.length}</strong></div><div><span className="strip-label">Expenses (debit total)</span><strong>{CURRENCY.format(expenses)}</strong></div><div><span className="strip-label">Payments (credit total)</span><strong>{CURRENCY.format(payments)}</strong></div><div><span className="strip-label">{periodMode === "undated" ? "Undated balance" : "Total balance due"}</span><strong>{formatAmount(visibleBalance)}</strong></div></div>
    <section className="panel ledger-panel">
      <div className="panel-heading"><div><h2>{indirect ? "Indirect Cost Transactions" : subcontractor ? "Subcontractor Transactions" : "Supplier Transactions"}</h2><p>Choose a {entityName} to review its entries for {periodLabel}.</p></div><div className="panel-actions">{canEdit && <button className="secondary-button" onClick={onImport}>Import transactions</button>}{canEdit && <button className="secondary-button add-supplier" onClick={onAddSupplier}><Icon name="plus" />{indirect ? "Add cost item" : subcontractor ? "Add subcontractor" : "Add supplier"}</button>}{canEdit && <button className="primary-button" onClick={() => onAdd(defaultEntryDate)} disabled={!defaultEntryDate || isDateLocked(defaultEntryDate)}><Icon name="plus" />Add entry</button>}</div></div>
      {periodMode === "month" && lockedMonths.has(month) && <div className="locked-period-banner"><Icon name="lock" />This month is locked. Entries cannot be added, edited, or deleted until an authorized person unlocks it.</div>}{periodMode === "undated" && lockedMonths.has("undated") && <div className="locked-period-banner"><Icon name="lock" />Undated entries are locked. Unlock this period before changing them.</div>}
      <div className="filters-row"><label className="filter-control"><span>{indirect ? "Cost item" : subcontractor ? "Subcontractor" : "Supplier"}</span><select value={selectedSupplier} onChange={(event) => setSelectedSupplier(event.target.value)}><option value="">All {entityPlural}</option>{suppliers.map((supplier) => { const archived = archivedSuppliers.some((item) => item.category === category && item.name.toLowerCase() === supplier.toLowerCase()); return <option key={supplier} value={supplier}>{supplier}{archived ? " · Archived" : ""}</option>; })}</select></label><div className="entry-count"><span className="count-dot" />{periodEntries.length} {periodEntries.length === 1 ? "entry" : "entries"}</div></div>
      {periodEntries.length === 0 ? <EmptyState title={`No entries for this ${periodName}`} text="Choose another period or add the first transaction for this period." /> : <div className="table-wrap"><table className={`ledger-table ${indirect ? "indirect-ledger-table" : ""} ${subcontractor ? "subcontractor-ledger-table" : ""}`}><thead><tr>{!indirect && !selectedSupplier && <th>{subcontractor ? "SUBCONTRACTOR" : "SUPPLIER"}</th>}{showCostItem && <th>COST ITEM</th>}{subcontractor ? <><th>DATE</th><th>TYPE</th><th>INV REF</th><th>PROJECT CODE</th><th>APPROVED BY</th><th>TIMESHEET / PERIOD ENDING</th></> : <><th>DATE</th><th>TYPE</th><th>REF</th>{!indirect && <><th>PROJECT CODE</th><th>PO #</th></>}<th>DESCRIPTION</th></>}<th className="num">DEBIT</th><th className="num">CREDIT</th><th className="num">BALANCE</th><th className="invoice-head">VIEW INVOICE</th>{canEdit && <th className="action-head">ACTIONS</th>}</tr></thead><tbody>{periodEntries.map((entry) => <tr key={entry.id}>{!indirect && !selectedSupplier && <td className="supplier-name-cell">{entry.supplier}</td>}{showCostItem && <td className="cost-item-cell">{entry.supplier}</td>}{subcontractor ? <><td className="date-cell">{entry.date ? formatDate(entry.date) : "—"}</td><td><span className={`type-chip ${entry.type === "EXPENSE" ? "expense" : "payment"}`}>{entry.type}</span></td><td>{entry.ref || "—"}</td><td>{entry.projectCode || "—"}</td><td>{entry.approvedBy || "—"}</td><td>{entry.timesheetPeriodEnding || "—"}</td></> : <><td className="date-cell">{entry.date ? formatDate(entry.date) : "Undated"}</td><td><span className={`type-chip ${entry.type === "EXPENSE" ? "expense" : "payment"}`}>{entry.type}</span></td><td>{entry.ref || "—"}</td>{!indirect && <><td>{entry.projectCode || "—"}</td><td>{entry.poNumber || "—"}</td></>}<td className="description-cell">{entry.description || "—"}</td></>}<td className="num money-cell">{entry.debit ? CURRENCY.format(Number(entry.debit)) : "—"}</td><td className="num money-cell">{entry.credit ? CURRENCY.format(Number(entry.credit)) : "—"}</td><td className="num money-cell balance-cell">{formatAmount(balances.get(entry.id))}</td><td className="invoice-action-cell">{entry.invoicePublicId ? <button type="button" className="view-invoice-button" onClick={() => setInvoiceToView(entry)}>View invoice</button> : "—"}</td>{canEdit && <td className="action-cell"><button className="edit-button" onClick={() => onEdit(entry)} aria-label={`Edit entry ${entry.ref || entry.date}`} disabled={isDateLocked(entry.date)}><Icon name="edit" /></button><button className="edit-button delete-button" onClick={() => onDelete(entry)} aria-label={`Delete entry ${entry.ref || entry.date}`} disabled={isDateLocked(entry.date)}><Icon name="trash" /></button></td>}</tr>)}</tbody><tfoot><tr><td colSpan={ledgerEntityColumnSpan}>{indirect ? "TOTALS" : periodMode === "year" ? "Year totals" : periodMode === "month" ? "Month totals" : periodMode === "week" ? "Week totals" : "Range totals"}</td><td className="num">{CURRENCY.format(expenses)}</td><td className="num">{CURRENCY.format(payments)}</td><td className="num">{formatAmount(visibleBalance)}</td><td />{canEdit && <td />}</tr></tfoot></table></div>}
      <div className="table-footnote"><Icon name="lock" />Changes are recorded in the permanent audit log. Deletion requires confirmation.</div>
    </section>
    {invoiceToView && <InvoiceViewer entry={invoiceToView} user={user} onClose={() => setInvoiceToView(null)} />}
  </>;
}

function InvoiceViewer({ entry, user, onClose }) {
  const [imageUrl, setImageUrl] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    async function loadInvoice() {
      setLoading(true);
      setError("");
      try {
        const token = await user.getIdToken();
        const response = await fetch(`/api/cloudinary/invoice?entryId=${encodeURIComponent(entry.id)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(body.error || "The invoice image could not be loaded.");
        }
        objectUrl = URL.createObjectURL(await response.blob());
        if (active) setImageUrl(objectUrl);
        else URL.revokeObjectURL(objectUrl);
      } catch (problem) {
        if (active) setError(problem.message || "The invoice image could not be loaded.");
      } finally {
        if (active) setLoading(false);
      }
    }
    loadInvoice();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [entry.id, user]);
  useEffect(() => {
    function closeOnEscape(event) { if (event.key === "Escape") onClose(); }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);
  return <div className="modal-backdrop invoice-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="invoice-viewer" role="dialog" aria-modal="true" aria-label="Invoice image">
      <div className="invoice-viewer-heading"><div><span className="eyebrow dark">Invoice Image</span><strong>{entry.invoiceFileName || entry.ref || entry.supplier}</strong></div><button className="close-button" onClick={onClose} aria-label="Close invoice">×</button></div>
      <div className="invoice-image-stage">{loading ? <span className="invoice-viewer-message">Loading invoice…</span> : error ? <div className="invoice-viewer-message invoice-viewer-error">{error}</div> : <img src={imageUrl} alt={entry.invoiceFileName || `Invoice for ${entry.supplier}`} />}</div>
    </section>
  </div>;
}

function SummaryPage({ category, setCategory, month, setMonth, entries, periods, taxPeriods, canViewTaxes, isMonthLocked, canManagePeriods, canExport, onExport, onTogglePeriodLock, onToggleYearLock }) {
  const [periodMode, setPeriodMode] = useState("month");
  const [weekValue, setWeekValue] = useState(isoWeekValue());
  const [customStart, setCustomStart] = useState(`${month}-01`);
  const [customEnd, setCustomEnd] = useState(`${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, "0")}`);
  const [lockBusy, setLockBusy] = useState(false);
  const [lockError, setLockError] = useState("");
  const indirect = category === "indirect";
  const isTaxSummary = category === "taxes" && canViewTaxes;
  const selectedYear = month.slice(0, 4);
  const yearMonths = Array.from({ length: 12 }, (_, index) => `${selectedYear}-${String(index + 1).padStart(2, "0")}`);
  const lockedMonthIds = new Set(periods.filter((period) => period.locked).map((period) => period.id));
  const lockedYearMonths = yearMonths.filter((monthId) => lockedMonthIds.has(monthId));
  const isUndatedLocked = lockedMonthIds.has("undated");
  async function runPeriodLock(task) {
    setLockBusy(true); setLockError("");
    try { await task(); } catch (problem) { setLockError(errorMessage(problem)); }
    finally { setLockBusy(false); }
  }
  const taxFinancialYearStarts = isTaxSummary ? Array.from({ length: Number(currentFinancialYear().slice(0, 4)) + 4 - 2016 }, (_, index) => String(2016 + index)) : [];
  const availableYears = [...new Set([...entries.map((entry) => entry.date?.slice(0, 4)).filter(Boolean), ...taxPeriods.flatMap((item) => [item.month?.slice(0, 4), item.financialYear?.slice(0, 4)]).filter(Boolean), ...taxFinancialYearStarts, selectedYear])].sort((a, b) => b.localeCompare(a));
  const weekRange = periodMode === "week" ? isoWeekRange(weekValue) : null;
  const validCustom = Boolean(customStart && customEnd && customStart <= customEnd);
  const monthRange = { start: `${month}-01`, end: `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, "0")}` };
  const range = periodMode === "year" ? (isTaxSummary
    ? { start: `${selectedYear}-07-01`, end: `${Number(selectedYear) + 1}-06-30` }
    : { start: `${selectedYear}-01-01`, end: `${selectedYear}-12-31` })
    : periodMode === "month" ? monthRange
      : periodMode === "week" ? weekRange
        : periodMode === "custom" && validCustom ? { start: customStart, end: customEnd } : null;
  const start = range?.start || "";
  const end = range?.end || "";
  const periodLabel = periodMode === "undated" ? "Undated entries" : periodMode === "year" ? (isTaxSummary ? `FY ${selectedYear}-${String(Number(selectedYear) + 1).slice(-2)}` : selectedYear) : periodMode === "month" ? monthLabel(month) : range ? dateRangeLabel(range.start, range.end) : "Choose a valid date range";
  const periodEntries = isTaxSummary ? [] : entries.filter((entry) => periodMode === "undated"
    ? category === "indirect" && entry.category === category && !entry.date
    : entry.category === category && start && end && entry.date && entry.date >= start && entry.date <= end);
  const suppliersWithEntries = [...new Set(periodEntries.map((entry) => entry.supplier).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const rows = suppliersWithEntries.map((supplier) => {
    const subset = periodEntries.filter((entry) => entry.supplier === supplier);
    const history = entries.filter((entry) => entry.category === category && entry.supplier === supplier && (periodMode === "undated" ? !entry.date : Boolean(entry.date && entry.date <= end)));
    return {
      supplier,
      expense: subset.reduce((sum, entry) => sum + Number(entry.debit || 0), 0),
      payment: subset.reduce((sum, entry) => sum + Number(entry.credit || 0), 0),
      balance: history.reduce((sum, entry) => sum + Number(entry.credit || 0) - Number(entry.debit || 0), 0),
    };
  });
  const totals = rows.reduce((total, row) => ({ expense: total.expense + row.expense, payment: total.payment + row.payment, balance: total.balance + row.balance }), { expense: 0, payment: 0, balance: 0 });
  const periodKind = periodMode === "undated" ? "undated period" : periodMode === "year" ? "year" : periodMode === "month" ? "month" : periodMode === "week" ? "week" : "date range";
  const taxMonthKeys = summaryTaxMonths(periodMode, month, selectedYear, range);
  return <>
    <div className="page-heading ledger-heading"><div><div className="eyebrow dark">Cash Flow Reporting</div><h1>Summary</h1><p>Review expenses, payments, and balances for the selected period.</p></div><div className="heading-actions"><label className="period-mode-picker"><span>{isTaxSummary ? "Tax view" : "View period"}</span><select value={periodMode} onChange={(event) => setPeriodMode(event.target.value)}><option value="month">Month</option><option value="year">{isTaxSummary ? "Financial year" : "Year"}</option><option value="week">Week</option>{indirect && <option value="undated">Undated entries</option>}<option value="custom">Custom range</option></select></label>{periodMode === "month" && <MonthPicker value={month} onChange={setMonth} />}{periodMode === "year" && <label className="month-picker"><span><Icon name="calendar" />{isTaxSummary ? "Financial year starting" : "Reporting year"}</span><select value={selectedYear} onChange={(event) => setMonth(`${event.target.value}-${isTaxSummary ? "07" : "01"}`)}>{availableYears.map((year) => <option key={year} value={year}>{year}</option>)}</select></label>}{periodMode === "week" && <label className="month-picker"><span><Icon name="calendar" />Reporting week</span><input type="week" value={weekValue} onChange={(event) => setWeekValue(event.target.value)} /></label>}{periodMode === "custom" && <div className="custom-range-picker"><label><span>From</span><input type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} /></label><label><span>To</span><input type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} /></label></div>}{!isTaxSummary && periodMode === "month" && canManagePeriods && <button className="secondary-button" disabled={lockBusy} onClick={() => runPeriodLock(() => onTogglePeriodLock(!isMonthLocked))}><Icon name={isMonthLocked ? "unlock" : "lock"} />{isMonthLocked ? "Unlock month" : "Lock month"}</button>}{!isTaxSummary && periodMode === "undated" && canManagePeriods && <button className="secondary-button" disabled={lockBusy} onClick={() => runPeriodLock(() => onTogglePeriodLock(!isUndatedLocked, "undated"))}><Icon name={isUndatedLocked ? "unlock" : "lock"} />{isUndatedLocked ? "Unlock undated entries" : "Lock undated entries"}</button>}{!isTaxSummary && periodMode === "year" && canManagePeriods && lockedYearMonths.length < 12 && <button className="secondary-button" disabled={lockBusy} onClick={() => runPeriodLock(() => onToggleYearLock(selectedYear, true))}><Icon name="lock" />{lockBusy ? "Updating…" : "Lock all 12 months"}</button>}{!isTaxSummary && periodMode === "year" && canManagePeriods && lockedYearMonths.length > 0 && <button className="secondary-button" disabled={lockBusy} onClick={() => runPeriodLock(() => onToggleYearLock(selectedYear, false))}><Icon name="unlock" />{lockBusy ? "Updating…" : "Unlock locked months"}</button>}{!isTaxSummary && canExport && <button className="secondary-button" onClick={onExport}><Icon name="download" />Export Excel</button>}<button className="print-button" onClick={() => window.print()}><Icon name="print" />Print summary</button></div></div>
    {!isTaxSummary && periodMode === "month" && isMonthLocked && <div className="locked-period-banner summary-lock-banner"><Icon name="lock" />{monthLabel(month)} is closed. Authorized editors cannot change entries in this month.</div>}{!isTaxSummary && periodMode === "undated" && isUndatedLocked && <div className="locked-period-banner summary-lock-banner"><Icon name="lock" />Undated entries are closed. Authorized editors cannot change them.</div>}
    {!isTaxSummary && periodMode === "year" && <section className={lockedYearMonths.length === 12 ? "year-lock-status fully-locked" : "year-lock-status"}><div><Icon name={lockedYearMonths.length === 12 ? "lock" : "info"} /><span><strong>{lockedYearMonths.length} of 12 months locked</strong><small>{lockedYearMonths.length === 12 ? `All entries dated in ${selectedYear} are locked.` : `Year-wide locking blocks edits to every month in ${selectedYear}.`}</small></span></div><div className="year-month-badges">{yearMonths.map((monthId) => <span className={lockedMonthIds.has(monthId) ? "locked" : ""} key={monthId}>{new Intl.DateTimeFormat("en-AU", { month: "short" }).format(new Date(Number(monthId.slice(0, 4)), Number(monthId.slice(5, 7)) - 1, 1))}</span>)}</div></section>}
    {lockError && <div className="error-bar">{lockError}</div>}
    <div className="summary-toolbar"><div className="category-toggle"><button className={category === "frequent" ? "selected" : ""} onClick={() => { if (periodMode === "undated") setPeriodMode("month"); setCategory("frequent"); }}>Frequent suppliers</button><button className={category === "indirect" ? "selected" : ""} onClick={() => setCategory("indirect")}>Indirect costs</button><button className={category === "occasional" ? "selected" : ""} onClick={() => { if (periodMode === "undated") setPeriodMode("month"); setCategory("occasional"); }}>Occasional suppliers</button><button className={category === "subcontractors" ? "selected" : ""} onClick={() => { if (periodMode === "undated") setPeriodMode("month"); setCategory("subcontractors"); }}>Subcontractors</button>{canViewTaxes && <button className={isTaxSummary ? "selected" : ""} onClick={() => { if (periodMode === "undated") setPeriodMode("month"); setCategory("taxes"); }}>Taxes</button>}</div><span className="summary-period">{isTaxSummary ? `${taxMonthKeys.length} selected tax month${taxMonthKeys.length === 1 ? "" : "s"}` : `${periodLabel} · ${rows.length} ${rows.length === 1 ? "supplier" : "suppliers"} with entries`}</span></div>
    {!isTaxSummary && <div className="stats-grid summary-stats"><StatCard label={`${periodLabel} expenses`} amount={CURRENCY.format(totals.expense)} icon="arrowDown" tone="peach" /><StatCard label={`${periodLabel} payments`} amount={CURRENCY.format(totals.payment)} icon="arrowUp" tone="mint" /><StatCard label="Balance at period end" amount={formatAmount(totals.balance)} icon="wallet" tone="lavender" /><StatCard label="Transactions in period" amount={String(periodEntries.length)} icon="chart" tone="sand" /></div>}
    {isTaxSummary ? <TaxesSummaryPanel taxPeriods={taxPeriods} monthKeys={taxMonthKeys} periodMode={periodMode} range={range} selectedFinancialYear={`${selectedYear}-${String(Number(selectedYear) + 1).slice(-2)}`} /> : <section className="panel summary-panel"><div className="panel-heading"><div><h2>{titleCase(CATEGORY_LABELS[category])}</h2><p>{periodMode === "undated" ? "Only entries with no source date are shown. Their balance is calculated separately from dated periods." : "Only suppliers with transactions in this " + periodKind + " are shown. Balances include earlier activity through " + (end || "the selected period") + "."}</p></div></div>{rows.length === 0 ? <EmptyState title={`No ${CATEGORY_LABELS[category].toLowerCase()} entries for this ${periodKind}`} text="Choose a different period or record a transaction to see it in the summary." /> : <div className="table-wrap"><table className="summary-table"><thead><tr><th>{category === "subcontractors" ? "SUBCONTRACTOR" : "SUPPLIER / COST ITEM"}</th><th className="num">EXPENSE</th><th className="num">PAYMENT</th><th className="num">BALANCE</th></tr><tr className="total-row"><th>TOTALS</th><th className="num">{formatAmount(totals.expense)}</th><th className="num">{formatAmount(totals.payment)}</th><th className="num">{formatAmount(totals.balance)}</th></tr></thead><tbody>{rows.map((row) => <tr key={row.supplier}><td className="supplier-name-cell">{row.supplier}</td><td className="num">{formatAmount(row.expense)}</td><td className="num">{formatAmount(row.payment)}</td><td className="num balance-cell">{formatAmount(row.balance)}</td></tr>)}</tbody></table></div>}<div className="table-footnote"><Icon name="info" />{periodMode === "undated" ? "Undated entries are calculated separately from dated months and years. All amounts are in AUD." : "Income and costs in this table follow the selected dates. The balance is cumulative through the end of the period. All amounts are in AUD."}</div></section>}
  </>;
}

function TaxesSummaryPanel({ taxPeriods, monthKeys, periodMode, range, selectedFinancialYear }) {
  const rows = monthKeys.map((monthKey) => {
    const financialYear = financialYearForMonth(monthKey);
    const records = taxPeriods.filter((period) => period.month === monthKey && period.financialYear === financialYear && taxPeriodMatchesRange(period, range, periodMode));
    const totals = Object.fromEntries(TAX_FIELDS.map(({ key }) => [key, records.reduce((sum, period) => sum + Object.values(period.employees || {}).reduce((employeeSum, employee) => employeeSum + Number(employee?.[key] || 0), 0), 0)]));
    const [year, monthNumber] = monthKey.split("-").map(Number);
    const monthName = new Intl.DateTimeFormat("en-AU", { month: "long" }).format(new Date(year, monthNumber - 1, 1));
    return { monthKey, financialYear, monthName, totals };
  });
  const totals = Object.fromEntries(TAX_FIELDS.map(({ key }) => [key, rows.reduce((sum, row) => sum + row.totals[key], 0)]));
  const heading = periodMode === "year" ? `FY ${selectedFinancialYear} Summary` : "Payroll Summary";
  const description = periodMode === "year"
    ? "Payroll totals by month from July through June. Amounts are summed from the employee pay-period entries."
    : `Payroll totals for ${range?.start && range?.end ? dateRangeLabel(range.start, range.end) : "the selected period"}.`;
  return <section className="panel tax-summary-panel summary-tax-panel"><div className="panel-heading"><div><h2>{heading}</h2><p>{description}</p></div></div>{rows.length === 0 ? <div className="admin-empty">Choose a dated period to view payroll totals.</div> : <div className="table-wrap"><table className="tax-summary-table"><thead><tr><th>Month</th>{TAX_FIELDS.map((field) => <th key={field.key}>{field.label}</th>)}</tr></thead><tbody>{rows.map((row) => <tr key={row.monthKey}><th>{row.monthName}</th>{TAX_FIELDS.map((field) => <td key={field.key}>{CURRENCY.format(row.totals[field.key])}</td>)}</tr>)}<tr className="tax-total-row"><th>{periodMode === "year" ? "FY Total" : "Selected Period Total"}</th>{TAX_FIELDS.map((field) => <td key={field.key}>{CURRENCY.format(totals[field.key])}</td>)}</tr></tbody></table></div>}</section>;
}

function SettingsPage({ user, entries, canExport, colorMode, setColorMode, colorScheme, setColorScheme, onChangePassword }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault(); setError(""); setMessage("");
    if (newPassword !== confirmPassword) { setError("The new passwords do not match."); return; }
    setBusy(true);
    try { await onChangePassword(currentPassword, newPassword); setCurrentPassword(""); setNewPassword(""); setConfirmPassword(""); setMessage("Your password has been updated."); }
    catch (problem) { setError(errorMessage(problem)); }
    finally { setBusy(false); }
  }
  return <>
    <div className="page-heading"><div><div className="eyebrow dark">Personal Preferences</div><h1>Settings</h1><p>Change your password and choose how PW Cash Flow looks on this device.</p></div></div>
    <div className="settings-grid">
      <section className="panel settings-panel"><div className="panel-heading"><div><h2>Change Password</h2><p>Confirm your current password before saving a new one.</p></div></div><form className="settings-form" onSubmit={submit}><label>Signed-in account<input value={user.email || ""} disabled /></label><label>Current password<input type="password" autoComplete="current-password" required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label><label>New password<input type="password" autoComplete="new-password" minLength={6} required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label><label>Confirm new password<input type="password" autoComplete="new-password" minLength={6} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>{error && <div className="form-error">{error}</div>}{message && <div className="form-success">{message}</div>}<button className="primary-button" disabled={busy}>{busy ? "Updating…" : "Change password"}</button></form></section>
      <section className="panel settings-panel"><div className="panel-heading"><div><h2>Appearance</h2><p>These preferences are saved in this browser for your account session.</p></div></div><div className="settings-form"><label>Colour scheme<select value={colorScheme} onChange={(event) => setColorScheme(event.target.value)}><option value="teal">Teal</option><option value="blue">Blue</option><option value="forest">Forest</option><option value="amber">Amber</option></select></label><label>Display mode<select value={colorMode} onChange={(event) => setColorMode(event.target.value)}><option value="light">Light</option><option value="dark">Dark</option></select></label></div></section>
      {canExport && <ExportDataPanel entries={entries} />}
    </div>
  </>;
}

function ExportDataPanel({ entries }) {
  const exportableCategories = [
    { key: "frequent", label: "Frequent suppliers" },
    { key: "indirect", label: "Indirect costs" },
    { key: "occasional", label: "Occasional suppliers" },
    { key: "subcontractors", label: "Subcontractors" },
  ];
  const [selectedCategories, setSelectedCategories] = useState(exportableCategories.map(({ key }) => key));
  const [periodMode, setPeriodMode] = useState("all");
  const [month, setMonth] = useState(monthValue());
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [week, setWeek] = useState(isoWeekValue());
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [includeDetails, setIncludeDetails] = useState(true);
  const availableYears = [...new Set([...entries.map((entry) => entry.date?.slice(0, 4)).filter(Boolean), year])].sort((a, b) => b.localeCompare(a));
  let startDate = "";
  let endDate = "";
  if (periodMode === "month") {
    startDate = `${month}-01`;
    endDate = `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, "0")}`;
  } else if (periodMode === "year") {
    startDate = `${year}-01-01`;
    endDate = `${year}-12-31`;
  } else if (periodMode === "week") {
    const range = isoWeekRange(week);
    startDate = range?.start || "";
    endDate = range?.end || "";
  } else if (periodMode === "custom" && customStart && customEnd && customStart <= customEnd) {
    startDate = customStart;
    endDate = customEnd;
  }
  const periodValid = periodMode === "all" || Boolean(startDate && endDate);
  const toggleCategory = (key) => setSelectedCategories((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  return <section className="panel settings-panel export-settings-panel"><div className="panel-heading"><div><h2>Export To Excel</h2><p>Choose the ledgers and dates to export. The workbook includes a summary sheet for each selected ledger and, when enabled, a separate detailed sheet for every supplier or cost item.</p></div></div>
    <div className="settings-form export-form">
      <fieldset className="export-category-list"><legend>Include ledgers</legend>{exportableCategories.map(({ key, label }) => <label className="export-category-option" key={key}><input type="checkbox" checked={selectedCategories.includes(key)} onChange={() => toggleCategory(key)} />{label}</label>)}</fieldset>
      <div className="export-filter-row"><label>Dates<select value={periodMode} onChange={(event) => setPeriodMode(event.target.value)}><option value="all">All dates</option><option value="month">Month</option><option value="year">Year</option><option value="week">Week</option><option value="custom">Custom range</option></select></label>
        {periodMode === "month" && <label>Reporting month<input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label>}
        {periodMode === "year" && <label>Reporting year<select value={year} onChange={(event) => setYear(event.target.value)}>{availableYears.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>}
        {periodMode === "week" && <label>Reporting week<input type="week" value={week} onChange={(event) => setWeek(event.target.value)} /></label>}
        {periodMode === "custom" && <><label>From<input type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} /></label><label>To<input type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} /></label></>}
      </div>
      <label className="export-category-option export-details-option"><input type="checkbox" checked={includeDetails} onChange={(event) => setIncludeDetails(event.target.checked)} />Include a separate full transaction sheet for every supplier or cost item</label>
      <div className="export-actions"><span className="field-hint">Balances in summaries and detail sheets include prior transactions through the selected end date.</span><button className="primary-button" disabled={!selectedCategories.length || !periodValid} onClick={() => downloadExcelWorkbook(entries, { categories: selectedCategories, startDate, endDate, includeDetails })}><Icon name="download" />Download Excel workbook</button></div>
    </div>
  </section>;
}

function xmlEscape(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}
function downloadExcelWorkbook(allEntries, options = {}) {
  const categories = [
    { key: "frequent", title: "Frequent Summary", reportTitle: "FREQUENT SUPPLIER SUMMARY" },
    { key: "indirect", title: "Indirect Summary", reportTitle: "MONTHLY INDIRECT COST SUMMARY" },
    { key: "occasional", title: "Occasional Summary", reportTitle: "OCCASIONAL SUPPLIER SUMMARY" },
    { key: "subcontractors", title: "Subcontractor Summary", reportTitle: "SUBCONTRACTOR SUMMARY" },
  ].filter(({ key }) => !options.categories || options.categories.includes(key));
  const startDate = options.startDate || "";
  const endDate = options.endDate || "";
  const includeDetails = options.includeDetails !== false;
  const inRange = (entry) => (!startDate && !endDate) || Boolean(entry.date && (!startDate || entry.date >= startDate) && (!endDate || entry.date <= endDate));
  const periodText = startDate && endDate ? dateRangeLabel(startDate, endDate) : startDate || endDate || "All recorded dates";
  const cell = (value, style, mergeAcross, type) => ({
    value: value === undefined || value === null ? "" : value,
    style: style || "Default",
    mergeAcross: mergeAcross || 0,
    type: type || "",
  });
  const row = (cells, height) => ({ cells, height: height || 20 });
  const sumSide = (items, side) => items.reduce((total, item) => total + Number(item[side] || 0), 0);
  const balanceOf = (items) => items.reduce((total, item) => total + Number(item.credit || 0) - Number(item.debit || 0), 0);
  const dateSerial = (text) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text || "");
    return match ? (Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - Date.UTC(1899, 11, 30)) / 86400000 : "";
  };
  const getMonths = (items) => {
    const dates = items.map((item) => item.date).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date || "")).sort();
    const first = startDate ? startDate.slice(0, 7) : dates[0] && dates[0].slice(0, 7);
    const last = endDate ? endDate.slice(0, 7) : dates.length && dates[dates.length - 1].slice(0, 7);
    if (!first || !last || first > last) return [];
    const result = [];
    const firstParts = first.split("-").map(Number);
    const lastParts = last.split("-").map(Number);
    let year = firstParts[0];
    let month = firstParts[1];
    while ((year < lastParts[0] || (year === lastParts[0] && month <= lastParts[1])) && result.length < 240) {
      result.push(year + "-" + String(month).padStart(2, "0"));
      month += 1;
      if (month === 13) { year += 1; month = 1; }
    }
    return result.reverse();
  };
  const monthTitle = (month) => new Intl.DateTimeFormat("en-AU", {
    month: "short", year: "numeric", timeZone: "UTC",
  }).format(new Date(month + "-01T00:00:00Z"));
  const sheets = [];

  function addDetailSheet(categoryKey, supplier, history) {
    const indirect = categoryKey === "indirect";
    const subcontractor = categoryKey === "subcontractors";
    const sortedHistory = history.slice().sort((a, b) =>
      (a.date || "").localeCompare(b.date || "") || (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0));
    const rows = sortedHistory.filter(inRange);
    const headers = indirect
      ? ["DATE", "TYPE", "REF", "DESCRIPTION", "DEBIT", "CREDIT", "BALANCE"]
      : subcontractor
        ? ["DATE", "TYPE", "INV REF", "PROJECT CODE", "APPROVED BY", "TIMESHEET / PERIOD ENDING", "DEBIT", "CREDIT", "BALANCE"]
        : ["DATE", "TYPE", "REF", "PROJECT CODE", "PO #", "DESCRIPTION", "DEBIT", "CREDIT", "BALANCE"];
    const count = headers.length;
    const debitColumn = indirect ? 4 : 6;
    const creditColumn = indirect ? 5 : 7;
    const balanceColumn = indirect ? 6 : 8;
    const detail = [
      row([cell(indirect ? "PW CASH FLOW · INDIRECT COST LEDGER" : subcontractor ? "PW CASH FLOW · SUBCONTRACTOR LEDGER" : "PW CASH FLOW · SUPPLIER LEDGER", "Title", count - 1)], 31),
      row([cell(supplier, "ItemTitle", count - 1)], 28),
      row([
        cell("PERIOD TOTALS", "Total", debitColumn - 1),
        cell(sumSide(rows, "debit"), "ExpenseTotal"),
        cell(sumSide(rows, "credit"), "CreditTotal"),
        cell(balanceOf(history), "BalanceTotal"),
      ], 25),
      row(headers.map(() => cell("")), 8),
      row(headers.map((label, index) => cell(label,
        index === debitColumn ? "ExpenseHeader" : index === creditColumn ? "CreditHeader" :
          index === balanceColumn ? "BalanceHeader" : "TableHeader")), 25),
    ];
    let running = 0;
    let undatedRunning = 0;
    for (const entry of sortedHistory) {
      if (entry.date) running += Number(entry.credit || 0) - Number(entry.debit || 0);
      else undatedRunning += Number(entry.credit || 0) - Number(entry.debit || 0);
      if (!inRange(entry)) continue;
      const description = entry.description || "";
      const entryBalance = entry.date ? running : undatedRunning;
      const values = indirect
        ? [dateSerial(entry.date), entry.type, entry.ref, description, Number(entry.debit || 0), Number(entry.credit || 0), entryBalance]
        : subcontractor
          ? [dateSerial(entry.date), entry.type, entry.ref, entry.projectCode, entry.approvedBy || "", entry.timesheetPeriodEnding || "", Number(entry.debit || 0), Number(entry.credit || 0), entryBalance]
          : [dateSerial(entry.date), entry.type, entry.ref, entry.projectCode, entry.poNumber, description, Number(entry.debit || 0), Number(entry.credit || 0), entryBalance];
      const stripe = detail.length % 2 ? "Alt" : "";
      detail.push(row(values.map((value, index) => {
        if (index === 0) return cell(value, "Date");
        if (index === debitColumn) return cell(value, stripe ? "ExpenseAlt" : "Expense");
        if (index === creditColumn) return cell(value, stripe ? "CreditAlt" : "Credit");
        if (index === balanceColumn) return cell(value, "Balance");
        return cell(value, stripe ? "ItemAlt" : "Item");
      }), 21));
    }
    detail.push(row([
      cell("TOTAL", "Total", debitColumn - 1),
      cell(sumSide(rows, "debit"), "ExpenseTotal"),
      cell(sumSide(rows, "credit"), "CreditTotal"),
      cell(balanceOf(history), "BalanceTotal"),
    ], 24));
    sheets.push({
      name: (indirect ? "Indirect - " : subcontractor ? "Subcontractor - " : categoryKey === "frequent" ? "Frequent - " : "Occasional - ") + supplier,
      rows: detail,
      widths: indirect ? [87, 91, 112, 310, 116, 116, 128] : subcontractor ? [87, 91, 112, 108, 115, 190, 116, 116, 128] : [87, 91, 112, 108, 92, 280, 116, 116, 128],
      headerRow: 5,
      freezeRow: 5,
    });
  }

  for (const category of categories) {
    const categoryHistory = allEntries.filter((entry) => entry.category === category.key && (!endDate || Boolean(entry.date && entry.date <= endDate)));
    const selected = categoryHistory.filter(inRange);
    const suppliers = [...new Set(selected.map((entry) => entry.supplier).filter(Boolean))].sort((a, b) => a.localeCompare(b));

    if (category.key === "indirect") {
      const months = getMonths(categoryHistory);
      const count = 4 + months.length * 2;
      const matrixRows = [
        row([cell(category.reportTitle, "Title", count - 1)], 31),
        row([cell(periodText + " · amounts in AUD · balances include earlier activity through the end date", "Subtitle", count - 1)], 23),
        row(Array.from({ length: count }, () => cell("")), 8),
        row([
          cell("NO.", "MatrixHeader"), cell("DESCRIPTION", "MatrixHeader"),
          cell("FREQUENCY", "MatrixHeader"), cell("BALANCE DUE", "MatrixHeader"),
          ...months.map((month) => cell(monthTitle(month), "MatrixHeader", 1)),
        ], 26),
        row([
          cell(""), cell(""), cell(""), cell(""),
          ...months.flatMap(() => [cell("EXPENSES", "ExpenseHeader"), cell("PAYMENTS", "CreditHeader")]),
        ], 22),
      ];
      const groups = [];
      for (const group of INDIRECT_GROUPS) {
        const accounts = group.items.filter((item) => suppliers.includes(item.account));
        if (accounts.length) groups.push({ title: group.group, accounts });
      }
      const customAccounts = suppliers.filter((supplier) => !INDIRECT_ACCOUNTS.some((account) => account.account === supplier));
      if (customAccounts.length) groups.push({
        title: "Custom costs",
        accounts: customAccounts.map((account) => ({ account, item: account, frequency: "" })),
      });
      const expenseTotals = months.map(() => 0);
      const paymentTotals = months.map(() => 0);
      let balanceTotal = 0;
      let serial = 0;
      for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
        const group = groups[groupIndex];
        matrixRows.push(row([
          cell(String(groupIndex + 1), "Section"),
          cell(group.title.toUpperCase(), "Section", count - 2),
        ], 22));
        for (const account of group.accounts) {
          serial += 1;
          const history = categoryHistory.filter((entry) => entry.supplier === account.account);
          const balance = balanceOf(history);
          balanceTotal += balance;
          const monthValues = [];
          for (let index = 0; index < months.length; index += 1) {
            const activity = selected.filter((entry) => entry.supplier === account.account && entry.date?.slice(0, 7) === months[index]);
            const expenses = sumSide(activity, "debit");
            const payments = sumSide(activity, "credit");
            expenseTotals[index] += expenses;
            paymentTotals[index] += payments;
            monthValues.push(cell(expenses, expenses ? "Expense" : "Currency"));
            monthValues.push(cell(payments, payments ? "Credit" : "Currency"));
          }
          matrixRows.push(row([
            cell(String(serial), "ItemNumber"),
            cell(account.item || account.account, "Item"),
            cell(account.frequency || "", "Frequency"),
            cell(balance, "Balance"),
            ...monthValues,
          ], 21));
        }
      }
      if (!serial) matrixRows.push(row([cell("No indirect cost entries match the selected dates.", "Empty", count - 1)], 26));
      matrixRows.push(row([
        cell("TOTAL", "Total"),
        cell("Period expenses and payments", "Total"),
        cell("", "Total"),
        cell(balanceTotal, "BalanceTotal"),
        ...months.flatMap((month, index) => [
          cell(expenseTotals[index], expenseTotals[index] ? "ExpenseTotal" : "Total"),
          cell(paymentTotals[index], paymentTotals[index] ? "CreditTotal" : "Total"),
        ]),
      ], 24));
      sheets.push({
        name: category.title,
        rows: matrixRows,
        widths: [38, 275, 95, 125, ...months.flatMap(() => [94, 94])],
        freezeRow: 5,
      });
      if (includeDetails) {
        for (const supplier of suppliers) {
          addDetailSheet("indirect", supplier, categoryHistory.filter((entry) => entry.supplier === supplier));
        }
      }
      const undatedEntries = selected.filter((entry) => !entry.date);
      if (undatedEntries.length) {
        const undatedSuppliers = [...new Set(undatedEntries.map((entry) => entry.supplier).filter(Boolean))].sort((a, b) => a.localeCompare(b));
        const undatedRows = [
          row([cell("UNDATED INDIRECT COST SUMMARY", "Title", 4)], 31),
          row([cell("Source records without a date. These amounts are excluded from dated month and year totals.", "Subtitle", 4)], 23),
          row([
            cell("TOTALS", "Total"), cell(sumSide(undatedEntries, "debit"), "ExpenseTotal"),
            cell(sumSide(undatedEntries, "credit"), "CreditTotal"), cell(balanceOf(undatedEntries), "BalanceTotal"),
            cell(String(undatedEntries.length), "Total"),
          ], 24),
          row([
            cell("COST ITEM", "TableHeader"), cell("EXPENSES", "ExpenseHeader"),
            cell("PAYMENTS", "CreditHeader"), cell("UNDATED BALANCE", "BalanceHeader"),
            cell("TRANSACTIONS", "TableHeader"),
          ], 25),
        ];
        for (let index = 0; index < undatedSuppliers.length; index += 1) {
          const supplier = undatedSuppliers[index];
          const activity = undatedEntries.filter((entry) => entry.supplier === supplier);
          const stripe = index % 2 ? "Alt" : "";
          undatedRows.push(row([
            cell(supplier, stripe ? "ItemAlt" : "Item"),
            cell(sumSide(activity, "debit"), stripe ? "ExpenseAlt" : "Expense"),
            cell(sumSide(activity, "credit"), stripe ? "CreditAlt" : "Credit"),
            cell(balanceOf(activity), "Balance"), cell(String(activity.length), "Count"),
          ], 21));
        }
        sheets.push({
          name: "Undated Summary", rows: undatedRows,
          widths: [280, 125, 125, 160, 105], headerRow: 4, freezeRow: 4,
        });
      }
      continue;
    }

    const summaryRows = [
      row([cell(category.reportTitle, "Title", 4)], 31),
      row([cell(periodText + " · amounts in AUD · balances include earlier activity through the end date", "Subtitle", 4)], 23),
      row(Array.from({ length: 5 }, () => cell("")), 8),
      row([
        cell("TOTALS", "Total"),
        cell(sumSide(selected, "debit"), "ExpenseTotal"),
        cell(sumSide(selected, "credit"), "CreditTotal"),
        cell(balanceOf(categoryHistory), "BalanceTotal"),
        cell(String(selected.length), "Total"),
      ], 24),
      row(Array.from({ length: 5 }, () => cell("")), 8),
      row([
        cell(category.key === "subcontractors" ? "SUBCONTRACTOR" : "SUPPLIER", "TableHeader"), cell("EXPENSES", "ExpenseHeader"),
        cell("PAYMENTS", "CreditHeader"), cell("BALANCE AT PERIOD END", "BalanceHeader"),
        cell("TRANSACTIONS", "TableHeader"),
      ], 25),
    ];
    for (let index = 0; index < suppliers.length; index += 1) {
      const supplier = suppliers[index];
      const activity = selected.filter((entry) => entry.supplier === supplier);
      const history = categoryHistory.filter((entry) => entry.supplier === supplier);
      const stripe = index % 2 ? "Alt" : "";
      summaryRows.push(row([
        cell(supplier, stripe ? "ItemAlt" : "Item"),
        cell(sumSide(activity, "debit"), stripe ? "ExpenseAlt" : "Expense"),
        cell(sumSide(activity, "credit"), stripe ? "CreditAlt" : "Credit"),
        cell(balanceOf(history), "Balance"),
        cell(String(activity.length), "Count"),
      ], 21));
    }
    if (!suppliers.length) summaryRows.push(row([cell("No entries match the selected dates.", "Empty", 4)], 24));
    summaryRows.push(row([
      cell("TOTAL", "Total"), cell(sumSide(selected, "debit"), "ExpenseTotal"),
      cell(sumSide(selected, "credit"), "CreditTotal"), cell(balanceOf(categoryHistory), "BalanceTotal"),
      cell(String(selected.length), "Total"),
    ], 24));
    sheets.push({
      name: category.title, rows: summaryRows,
      widths: [280, 125, 125, 160, 105], headerRow: 6, freezeRow: 6,
    });
    if (includeDetails) {
      for (const supplier of suppliers) {
        addDetailSheet(category.key, supplier, categoryHistory.filter((entry) => entry.supplier === supplier));
      }
    }
  }

  const usedNames = new Set();
  const uniqueName = (raw) => {
    const base = raw.replace(/[\\/?:*\[\]]/g, " ").trim().slice(0, 31) || "Supplier";
    let name = base;
    let counter = 2;
    while (usedNames.has(name.toLowerCase())) {
      const suffix = " " + counter++;
      name = base.slice(0, 31 - suffix.length) + suffix;
    }
    usedNames.add(name.toLowerCase());
    return name;
  };
  const worksheetXml = (sheet) => {
    const name = uniqueName(sheet.name);
    const columnsXml = (sheet.widths || []).map((width) => '<Column ss:Width="' + width + '"/>').join("");
    const rowsXml = sheet.rows.map((record) => {
      const cellsXml = record.cells.map((entry) => {
        const type = entry.type || (typeof entry.value === "number" && Number.isFinite(entry.value) ? "Number" : "String");
        const value = type === "Number" ? String(Number(entry.value) || 0) : xmlEscape(entry.value);
        const style = entry.style ? ' ss:StyleID="' + entry.style + '"' : "";
        const merge = entry.mergeAcross ? ' ss:MergeAcross="' + entry.mergeAcross + '"' : "";
        return "<Cell" + style + merge + '><Data ss:Type="' + type + '">' + value + "</Data></Cell>";
      }).join("");
      return '<Row ss:AutoFitHeight="0" ss:Height="' + (record.height || 20) + '">' + cellsXml + "</Row>";
    }).join("");
    const filter = sheet.headerRow && sheet.rows.length > sheet.headerRow
      ? '<AutoFilter x:Range="R' + sheet.headerRow + 'C1:R' + sheet.rows.length + 'C' + sheet.widths.length + '" xmlns:x="urn:schemas-microsoft-com:office:excel"/>'
      : "";
    const freeze = sheet.freezeRow
      ? '<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><FrozenNoSplit/><SplitHorizontal>' + sheet.freezeRow + "</SplitHorizontal><TopRowBottomPane>" + sheet.freezeRow + "</TopRowBottomPane><ActivePane>2</ActivePane></WorksheetOptions>"
      : "";
    return '<Worksheet ss:Name="' + xmlEscape(name) + '"><Table>' + columnsXml + rowsXml + "</Table>" + filter + freeze + "</Worksheet>";
  };
  const styles = '<Styles>' +
    '<Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Center"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="0.5" ss:Color="#E3E8EB"/></Borders><Font ss:FontName="Aptos" ss:Size="10" ss:Color="#203239"/><Interior ss:Color="#FFFFFF" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="Title" ss:Parent="Default"><Alignment ss:Vertical="Center"/><Font ss:FontName="Aptos Display" ss:Size="16" ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#103C46" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="Subtitle" ss:Parent="Default"><Font ss:FontName="Aptos" ss:Size="10" ss:Italic="1" ss:Color="#5F747B"/><Interior ss:Color="#EAF2F4" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="ItemTitle" ss:Parent="Default"><Font ss:FontName="Aptos Display" ss:Size="14" ss:Bold="1" ss:Color="#103C46"/><Interior ss:Color="#F0F6F7" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="TableHeader" ss:Parent="Default"><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/><Font ss:FontName="Aptos" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#315967" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="MatrixHeader" ss:Parent="TableHeader"><Font ss:FontName="Aptos" ss:Size="10" ss:Bold="1" ss:Color="#173C52"/><Interior ss:Color="#C7DDF0" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="ExpenseHeader" ss:Parent="TableHeader"><Font ss:FontName="Aptos" ss:Size="10" ss:Bold="1" ss:Color="#B32222"/><Interior ss:Color="#FBE5E3" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="CreditHeader" ss:Parent="TableHeader"><Font ss:FontName="Aptos" ss:Size="10" ss:Bold="1" ss:Color="#147341"/><Interior ss:Color="#E2F2E9" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="BalanceHeader" ss:Parent="TableHeader"><Font ss:FontName="Aptos" ss:Size="10" ss:Bold="1" ss:Color="#1F4E79"/><Interior ss:Color="#E2EDF8" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="Section" ss:Parent="Default"><Font ss:FontName="Aptos" ss:Size="10" ss:Bold="1" ss:Color="#163B4F"/><Interior ss:Color="#B8D3EC" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="Item" ss:Parent="Default"/><Style ss:ID="ItemAlt" ss:Parent="Item"><Interior ss:Color="#F5F8FA" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="ItemNumber" ss:Parent="Default"><Alignment ss:Horizontal="Center"/><Font ss:FontName="Aptos" ss:Size="10" ss:Bold="1" ss:Color="#315967"/></Style>' +
    '<Style ss:ID="Frequency" ss:Parent="Default"><Alignment ss:Horizontal="Center"/><Font ss:FontName="Aptos" ss:Size="9" ss:Color="#526B75"/></Style>' +
    '<Style ss:ID="Date" ss:Parent="Default"><NumberFormat ss:Format="dd-mmm-yy"/></Style>' +
    '<Style ss:ID="Expense" ss:Parent="Default"><Alignment ss:Horizontal="Right"/><Font ss:FontName="Aptos" ss:Size="10" ss:Color="#C1272D"/><NumberFormat ss:Format="$#,##0.00;[Red]($#,##0.00);-"/></Style>' +
    '<Style ss:ID="ExpenseAlt" ss:Parent="Expense"><Interior ss:Color="#F5F8FA" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="Credit" ss:Parent="Default"><Alignment ss:Horizontal="Right"/><Font ss:FontName="Aptos" ss:Size="10" ss:Color="#16814C"/><NumberFormat ss:Format="$#,##0.00;[Green]($#,##0.00);-"/></Style>' +
    '<Style ss:ID="CreditAlt" ss:Parent="Credit"><Interior ss:Color="#F5F8FA" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="Balance" ss:Parent="Default"><Alignment ss:Horizontal="Right"/><Font ss:FontName="Aptos" ss:Size="10" ss:Color="#265B91"/><NumberFormat ss:Format="$#,##0.00;[Blue]($#,##0.00);-"/></Style>' +
    '<Style ss:ID="Currency" ss:Parent="Default"><Alignment ss:Horizontal="Right"/><NumberFormat ss:Format="$#,##0.00;[Red]($#,##0.00);-"/></Style>' +
    '<Style ss:ID="ExpenseTotal" ss:Parent="Expense"><Font ss:FontName="Aptos" ss:Size="10" ss:Bold="1" ss:Color="#B32222"/><Interior ss:Color="#FBE5E3" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="CreditTotal" ss:Parent="Credit"><Font ss:FontName="Aptos" ss:Size="10" ss:Bold="1" ss:Color="#147341"/><Interior ss:Color="#E2F2E9" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="BalanceTotal" ss:Parent="Balance"><Font ss:FontName="Aptos" ss:Size="10" ss:Bold="1" ss:Color="#1F4E79"/><Interior ss:Color="#E2EDF8" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="Total" ss:Parent="Default"><Font ss:FontName="Aptos" ss:Size="10" ss:Bold="1" ss:Color="#173C4C"/><Interior ss:Color="#DCE7ED" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="Count" ss:Parent="Default"><Alignment ss:Horizontal="Center"/></Style>' +
    '<Style ss:ID="Empty" ss:Parent="Default"><Font ss:FontName="Aptos" ss:Size="10" ss:Italic="1" ss:Color="#72858B"/></Style>' +
    "</Styles>";
  const workbook = '<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
    styles + sheets.map(worksheetXml).join("") + "</Workbook>";
  const blob = new Blob([workbook], { type: "application/vnd.ms-excel;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "PW-Cash-Flow-" + (startDate || "all") + "-" + (endDate || "dates") + "-" + new Date().toISOString().slice(0, 10) + ".xls";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function MonthPicker({ value, onChange }) {
  return <label className="month-picker"><span><Icon name="calendar" />Reporting month</span><input type="month" value={value} onChange={(event) => event.target.value && onChange(event.target.value)} /></label>;
}

function EntryModal({ category, entry, suppliers, selectedSupplier, month, lockedMonths, user, onClose, onSave }) {
  const [busy, setBusy] = useState(false);
  const [uploadingInvoice, setUploadingInvoice] = useState(false);
  const [error, setError] = useState("");
  const [invoiceError, setInvoiceError] = useState("");
  const [fields, setFields] = useState({
    supplier: entry?.supplier || selectedSupplier || suppliers[0] || "",
    date: entry ? entry.date || "" : `${month}-01`, ref: entry?.ref || "",
    projectCode: entry?.projectCode || "", poNumber: entry?.poNumber || "", description: entry?.description || "",
    approvedBy: entry?.approvedBy || "", timesheetPeriodEnding: entry?.timesheetPeriodEnding || "",
    debit: entry?.debit ? String(entry.debit) : "", credit: entry?.credit ? String(entry.credit) : "",
    invoicePublicId: entry?.invoicePublicId || "", invoiceVersion: entry?.invoiceVersion || 0,
    invoiceFormat: entry?.invoiceFormat || "", invoiceFileName: entry?.invoiceFileName || "",
  });
  const subcontractor = category === "subcontractors";
  const selectedIndirectAccount = INDIRECT_ACCOUNTS.find((item) => item.account === fields.supplier);
  function change(key, value) { setFields((previous) => ({ ...previous, [key]: value })); }
  function changeAmount(side, value) {
    setFields((previous) => ({ ...previous, debit: side === "debit" ? value : "", credit: side === "credit" ? value : "" }));
  }
  async function uploadInvoice(event) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setInvoiceError("");
    const extension = file.name.split(".").pop()?.toLowerCase();
    const formats = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
    if (!formats[extension] || (file.type && file.type !== formats[extension])) {
      setInvoiceError("Choose a JPG, PNG, or WebP image.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setInvoiceError("Invoice images must be 10 MB or smaller.");
      return;
    }
    setUploadingInvoice(true);
    try {
      const token = await user.getIdToken();
      const signingResponse = await fetch("/api/cloudinary/sign-upload", {
        method: "POST", headers: { Authorization: `Bearer ${token}` },
      });
      const signed = await signingResponse.json().catch(() => ({}));
      if (!signingResponse.ok) throw new Error(signed.error || "Could not prepare the invoice upload.");
      const body = new FormData();
      body.append("file", file);
      body.append("api_key", signed.apiKey);
      body.append("timestamp", String(signed.timestamp));
      body.append("signature", signed.signature);
      body.append("folder", signed.folder);
      body.append("type", signed.type);
      body.append("allowed_formats", signed.allowed_formats);
      const uploadResponse = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(signed.cloudName)}/image/upload`, { method: "POST", body });
      const uploaded = await uploadResponse.json().catch(() => ({}));
      if (!uploadResponse.ok) throw new Error(uploaded.error?.message || "Cloudinary could not upload this image.");
      if (!uploaded.public_id?.startsWith("invoices/") || !["jpg", "jpeg", "png", "webp"].includes(uploaded.format) || !Number(uploaded.version)) {
        throw new Error("Cloudinary returned incomplete invoice image details.");
      }
      setFields((previous) => ({ ...previous,
        invoicePublicId: uploaded.public_id, invoiceVersion: uploaded.version,
        invoiceFormat: uploaded.format, invoiceFileName: file.name.slice(0, 200),
      }));
    } catch (problem) {
      setInvoiceError(problem.message || "The invoice image could not be uploaded.");
    } finally {
      setUploadingInvoice(false);
    }
  }
  function removeInvoice() {
    setFields((previous) => ({ ...previous, invoicePublicId: "", invoiceVersion: 0, invoiceFormat: "", invoiceFileName: "" }));
    setInvoiceError("");
  }
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError("");
    if (uploadingInvoice) { setError("Wait for the invoice image to finish uploading."); setBusy(false); return; }
    const debit = Number(fields.debit || 0);
    const credit = Number(fields.credit || 0);
    if ((debit > 0) === (credit > 0)) { setError("Enter an amount in either Debit or Credit, not both."); setBusy(false); return; }
    if (lockedMonths.includes(fields.date ? fields.date.slice(0, 7) : "undated")) { setError("This period is locked. Ask the Director or CFO to unlock it before changing entries."); setBusy(false); return; }
    try { await onSave(fields); onClose(); }
    catch (problem) { setError(errorMessage(problem)); }
    finally { setBusy(false); }
  }
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !uploadingInvoice && onClose()}><section className="modal-card entry-modal"><div className="modal-heading"><div><span className="eyebrow dark">{category === "indirect" ? "Indirect Cost Ledger" : subcontractor ? "Subcontractor Ledger" : "Supplier Ledger"}</span><h2>{entry ? "Edit Entry" : "Add Entry"}</h2><p>Enter the transaction details below.</p></div><button className="close-button" onClick={onClose} aria-label="Close" disabled={uploadingInvoice}>×</button></div><form onSubmit={submit}><div className="form-grid"><label className="wide">{category === "indirect" ? "Cost item" : subcontractor ? "Subcontractor" : "Supplier"}<select required value={fields.supplier} onChange={(event) => change("supplier", event.target.value)}>{category === "indirect" ? <>{INDIRECT_GROUPS.map(({ group, items }) => <optgroup key={group} label={group}>{items.map((item) => <option key={item.account} value={item.account}>{item.item}{item.frequency ? ` · ${item.frequency}` : ""}</option>)}</optgroup>)}{suppliers.filter((item) => !INDIRECT_ACCOUNTS.some((standard) => standard.account === item)).map((item) => <option key={item} value={item}>{item}</option>)}</> : suppliers.map((supplier) => <option key={supplier} value={supplier}>{supplier}</option>)}</select>{category === "indirect" && selectedIndirectAccount?.frequency && <span className="field-hint">Frequency: {selectedIndirectAccount.frequency}</span>}</label><label>Date<input type="date" required={category !== "indirect"} value={fields.date} onChange={(event) => change("date", event.target.value)} />{category === "indirect" && <span className="field-hint">Leave blank when the source statement has no date.</span>}</label><label>{subcontractor ? "INV REF" : "Reference"}<input maxLength="80" value={fields.ref} onChange={(event) => change("ref", event.target.value)} placeholder="Invoice or receipt ref" /></label>{category !== "indirect" && <><label>Project code<input maxLength="40" value={fields.projectCode} onChange={(event) => change("projectCode", event.target.value)} placeholder="e.g. 22195" /></label>{!subcontractor && <label>PO #<input maxLength="40" value={fields.poNumber} onChange={(event) => change("poNumber", event.target.value)} placeholder="Purchase order number" /></label>}{subcontractor && <><label>Approved By<input maxLength="100" value={fields.approvedBy} onChange={(event) => change("approvedBy", event.target.value)} /></label><label>Timesheet / Period Ending<input maxLength="120" value={fields.timesheetPeriodEnding} onChange={(event) => change("timesheetPeriodEnding", event.target.value)} placeholder="Timesheet or period ending" /></label></>}</>}<label>Debit (AUD)<input type="number" inputMode="decimal" min="0.01" max="999999999" step="0.01" value={fields.debit} onChange={(event) => changeAmount("debit", event.target.value)} placeholder="Expense amount" /></label><label>Credit (AUD)<input type="number" inputMode="decimal" min="0.01" max="999999999" step="0.01" value={fields.credit} onChange={(event) => changeAmount("credit", event.target.value)} placeholder="Payment amount" /></label><div className="amount-side-hint wide"><Icon name="info" />Enter an amount in either Debit or Credit. Filling one clears the other; Debit records an EXPENSE and Credit records a PAYMENT.</div>{!subcontractor && <label className="wide">Description<input maxLength="200" value={fields.description} onChange={(event) => change("description", event.target.value)} placeholder={category === "indirect" ? "Invoice details or notes" : "Short transaction description"} /></label>}<div className="invoice-upload-field wide"><label>Invoice image <span className="optional-tag">Optional</span><input type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" onChange={uploadInvoice} disabled={uploadingInvoice} /></label><p className="field-hint">JPG, PNG, or WebP · up to 10 MB</p>{fields.invoicePublicId && <div className="invoice-current"><span>{fields.invoiceFileName || "Invoice image attached"}</span><button type="button" className="text-button" onClick={removeInvoice} disabled={uploadingInvoice}>Remove</button></div>}{uploadingInvoice && <span className="field-hint">Uploading invoice image…</span>}{invoiceError && <div className="form-error">{invoiceError}</div>}</div></div>{error && <div className="form-error modal-error">{error}</div>}<div className="modal-actions"><span className="modal-note"><Icon name="lock" />Removed entries stay in the audit history</span><button type="button" className="secondary-button" onClick={onClose} disabled={uploadingInvoice}>Cancel</button><button className="primary-button" disabled={busy || uploadingInvoice}>{busy ? "Saving…" : entry ? "Save changes" : "Add entry"}</button></div></form></section></div>;
}

function SupplierModal({ category, suppliers = [], onClose, onSave, onArchive }) {
  const [name, setName] = useState(""); const [busy, setBusy] = useState(false); const [busyName, setBusyName] = useState(""); const [error, setError] = useState("");
  const itemLabel = category === "indirect" ? "cost item" : category === "subcontractors" ? "subcontractor" : "supplier";
  async function submit(event) { event.preventDefault(); setBusy(true); setError(""); try { await onSave(name); onClose(); } catch (problem) { setError(errorMessage(problem)); } finally { setBusy(false); } }
  async function archive(supplier) {
    setBusyName(supplier.name); setError("");
    try { await onArchive(supplier.name); }
    catch (problem) { setError(errorMessage(problem)); }
    finally { setBusyName(""); }
  }
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !busy && !busyName && onClose()}><section className="modal-card small-modal supplier-directory-modal"><div className="modal-heading"><div><span className="eyebrow dark">{category === "indirect" ? "Cost Item Directory" : category === "subcontractors" ? "Subcontractor Directory" : "Supplier Directory"}</span><h2>{titleCase(`${itemLabel} Directory`)}</h2><p>Remove an item from future entry and import lists while keeping its past transactions.</p></div><button className="close-button" onClick={onClose} aria-label="Close" disabled={busy || Boolean(busyName)}>×</button></div>
    <div className="supplier-directory-list">{suppliers.length ? suppliers.map((supplier) => <div className="supplier-directory-row" key={supplier.name}><span>{supplier.name}{supplier.custom ? <small>Custom</small> : null}</span><button type="button" className="edit-button delete-button" onClick={() => archive(supplier)} aria-label={`Remove ${supplier.name}`} disabled={busy || Boolean(busyName)}>{busyName === supplier.name ? "…" : <Icon name="trash" />}</button></div>) : <div className="admin-empty">No active {itemLabel}s in this directory.</div>}</div>
    <form onSubmit={submit}><label>{category === "indirect" ? "Cost item name" : category === "subcontractors" ? "Subcontractor name" : "Supplier name"}<input required maxLength="100" value={name} onChange={(event) => setName(event.target.value)} placeholder={`Enter ${itemLabel} name`} /></label>{error && <div className="form-error modal-error">{error}</div>}<div className="modal-actions"><span className="modal-note"><Icon name="lock" />Past transaction history is retained</span><button type="button" className="secondary-button" onClick={onClose} disabled={busy || Boolean(busyName)}>Close</button><button className="primary-button" disabled={busy || Boolean(busyName)}><Icon name="plus" />{busy ? "Saving…" : `Add ${itemLabel}`}</button></div></form>
  </section></div>;
}

function ImportModal({ category, suppliers, defaultSupplier, onClose, onImport }) {
  const subcontractor = category === "subcontractors";
  const [supplier, setSupplier] = useState(suppliers.includes(defaultSupplier) ? defaultSupplier : suppliers[0] || "");
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const parsed = useMemo(() => parseLedgerText(text, { allowUndated: category === "indirect" }), [text, category]);
  const debitTotal = parsed.rows.reduce((sum, row) => sum + row.debit, 0);
  const creditTotal = parsed.rows.reduce((sum, row) => sum + row.credit, 0);
  const netTotal = creditTotal - debitTotal;

  function downloadTemplate() {
    const headers = category === "indirect"
      ? "DATE,TYPE,REF,DESCRIPTION,DEBIT,CREDIT,BALANCE\r\n"
      : category === "subcontractors"
        ? "DATE,TYPE,INV REF,PROJECT CODE,APPROVED BY,TIMESHEET / PERIOD ENDING,DEBIT,CREDIT,BALANCE\r\n"
        : "DATE,TYPE,REF,PROJECT CODE,PO #,DESCRIPTION,DEBIT,CREDIT,BALANCE\r\n";
    const blob = new Blob([headers], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = category === "indirect" ? "indirect-cost-import-template.csv" : category === "subcontractors" ? "subcontractor-import-template.csv" : "supplier-import-template.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function loadFile(event) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    setError("");
    setFileName(file.name);
    setText(await file.text());
  }
  async function submit(event) {
    event.preventDefault();
    if (!parsed.rows.length || parsed.errors.length || !supplier) return;
    setBusy(true);
    setError("");
    try {
      await onImport(parsed.rows, supplier);
      onClose();
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setBusy(false);
    }
  }

  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
    <section className="modal-card import-modal" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div className="modal-heading"><div><span className="eyebrow dark">Bulk Ledger Entry</span><h2 id="import-title">Import Transactions</h2><p>{CATEGORY_LABELS[category]} · review the rows before saving.</p></div><button className="close-button" onClick={onClose} aria-label="Close" disabled={busy}>×</button></div>
      <form onSubmit={submit}>
        <div className="import-controls">
          <label>{category === "indirect" ? "Cost item" : category === "subcontractors" ? "Subcontractor" : "Supplier"}<select required value={supplier} onChange={(event) => setSupplier(event.target.value)}>{suppliers.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
          <div className="import-file-control"><label>Choose a CSV/TSV file<input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={loadFile} /></label><button type="button" className="secondary-button import-template-button" onClick={downloadTemplate}><Icon name="download" />Download template</button></div>
        </div>
        {fileName && <div className="import-file-name">Loaded: {fileName}</div>}
        <label className="import-paste-label">Or paste rows copied from Excel / a table<textarea value={text} onChange={(event) => { setText(event.target.value); setFileName(""); setError(""); }} rows="8" placeholder={category === "indirect"
          ? 'DATE\tTYPE\tREF\tDESCRIPTION\tDEBIT\tCREDIT\tBALANCE\n17-Sep-24\tEXPENSE\tINV 0065\tRent payment\t4743.75\t\t(4743.75)\n08-Oct-24\tPAYMENT\t\tPaid invoice\t\t4743.75\t0.00'
          : category === "subcontractors"
            ? 'DATE\tTYPE\tINV REF\tPROJECT CODE\tAPPROVED BY\tTIMESHEET / PERIOD ENDING\tDEBIT\tCREDIT\tBALANCE\n19-Apr-25\tEXPENSE\tINV-0011\t24351\tDirector\tWeek ending 19-Apr-25\t1731.40\t\t(1731.40)'
          : 'DATE\tTYPE\tREF\tPROJECT CODE\tPO #\tDESCRIPTION\tDEBIT\tCREDIT\tBALANCE\n19-Apr-25\tEXPENSE\tINV-0011\t24351\tPO 1234\tSupplier delivery\t1731.40\t\t(1731.40)'} /></label>
        {text.trim() && <div className="import-preview">
          <div className="import-summary">
            <div><strong>{parsed.rows.length}</strong><span>ready to import</span></div>
            <div><strong>{parsed.skippedZero}</strong><span>zero-value rows skipped</span></div>
            <div><strong>{parsed.errors.length}</strong><span>rows with errors</span></div>
            <div><strong>{CURRENCY.format(debitTotal)}</strong><span>debits</span></div>
            <div><strong>{CURRENCY.format(creditTotal)}</strong><span>credits</span></div>
            <div><strong>{formatAmount(netTotal)}</strong><span>net balance</span></div>
          </div>
          <p className="import-note">{category === "indirect" ? "Repeated REF values and identical lines are allowed for verified statements. Import each statement once; uploading it again adds another copy." : category === "subcontractors" ? "Repeated invoice refs are allowed for different dates, projects, approvers, periods, or amounts. Exact matches already on file will be skipped." : "Duplicate check uses REF for the selected supplier and transaction type. Project Code and PO # may repeat."} Source BALANCE is for review; saved balances are recalculated.</p>
          {parsed.splitRows > 0 && <p className="import-note">{parsed.splitRows} source row(s) contain both DEBIT and CREDIT amounts; each will be split into separate expense and payment entries.</p>}
          {parsed.undated > 0 && <p className="import-note">{parsed.undated} indirect transaction(s) have no DATE. They will be saved in the Undated period and will not be included in dated monthly or yearly totals.</p>}
          {parsed.convertedPayments > 0 && <p className="import-note">{parsed.convertedPayments} negative DEBIT value(s) will be recorded as positive PAYMENT credits so the balance remains equivalent.</p>}
          {parsed.convertedExpenses > 0 && <p className="import-note">{parsed.convertedExpenses} negative CREDIT value(s) will be recorded as positive EXPENSE debits so the balance remains equivalent.</p>}
          {parsed.reclassifiedRows > 0 && <p className="import-note">{parsed.reclassifiedRows} row(s) will use the transaction type indicated by the DEBIT/CREDIT columns.</p>}
          {parsed.errors.length > 0 && <ul className="import-errors">{parsed.errors.slice(0, 5).map((item) => <li key={item}>{item}</li>)}{parsed.errors.length > 5 && <li>And {parsed.errors.length - 5} more errors.</li>}</ul>}
          {parsed.rows.length > 0 && <div className="import-table-wrap"><table className="import-table"><thead><tr><th>Date</th><th>Type</th><th>{category === "subcontractors" ? "Inv ref" : "Ref"}</th>{category === "subcontractors" ? <><th>Project code</th><th>Approved by</th><th>Timesheet / period ending</th></> : category !== "indirect" && <><th>Project code</th><th>PO #</th></>} {!subcontractor && <th>Description</th>}<th className="num">Debit</th><th className="num">Credit</th><th className="num">{category === "indirect" ? "Balance" : "Source balance"}</th></tr></thead><tbody>{parsed.rows.slice(0, 8).map((row, index) => <tr key={`${row.date || "undated"}-${index}`}><td>{row.date ? formatDate(row.date) : "Undated"}</td><td>{row.type}</td><td>{row.ref || "—"}</td>{category === "subcontractors" ? <><td>{row.projectCode || "—"}</td><td>{row.approvedBy || "—"}</td><td>{row.timesheetPeriodEnding || "—"}</td></> : category !== "indirect" && <><td>{row.projectCode || "—"}</td><td>{row.poNumber || "—"}</td></>} {!subcontractor && <td>{row.description || "—"}</td>}<td className="num">{row.debit ? CURRENCY.format(row.debit) : "—"}</td><td className="num">{row.credit ? CURRENCY.format(row.credit) : "—"}</td><td className="num">{row.sourceBalance || "—"}</td></tr>)}</tbody></table>{parsed.rows.length > 8 && <p className="import-more">Showing 8 of {parsed.rows.length} rows.</p>}</div>}
        </div>}
        {error && <div className="form-error modal-error">{error}</div>}
        <div className="modal-actions"><span className="modal-note"><Icon name="lock" />Saved as new entries; records cannot be deleted.</span><button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Cancel</button><button className="primary-button" disabled={busy || !parsed.rows.length || parsed.errors.length > 0 || !supplier}>{busy ? "Saving…" : `Import ${parsed.rows.length} ${parsed.rows.length === 1 ? "entry" : "entries"}`}</button></div>
      </form>
    </section>
  </div>;
}

function parseLedgerText(text, { allowUndated = false } = {}) {
  const empty = { rows: [], skippedZero: 0, undated: 0, convertedPayments: 0, convertedExpenses: 0, reclassifiedRows: 0, splitRows: 0, errors: [] };
  if (!text.trim()) return empty;
  const firstLine = text.split(/\r?\n/).find((line) => line.trim()) || "";
  const delimiter = firstLine.includes("\t") ? "\t" : firstLine.includes("|") ? "|" : ",";
  const table = parseDelimitedText(text, delimiter);
  const normalizeHeader = (value) => value.replace(/^\uFEFF/, "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const headerRow = table.findIndex((row) => row.some((cell) => normalizeHeader(cell) === "DATE") && row.some((cell) => normalizeHeader(cell) === "TYPE"));
  if (headerRow < 0) return { ...empty, errors: ["A header row containing DATE and TYPE is required."] };
  const headers = table[headerRow].map(normalizeHeader);
  const column = (...aliases) => headers.findIndex((header) => aliases.includes(header));
  const dateColumn = column("DATE");
  const typeColumn = column("TYPE");
  const debitColumn = column("DEBIT");
  const creditColumn = column("CREDIT");
  if ([dateColumn, typeColumn, debitColumn, creditColumn].some((index) => index < 0)) {
    return { ...empty, errors: ["The header must include DATE, TYPE, DEBIT, and CREDIT columns."] };
  }
  const refColumn = column("REF", "REFERENCE", "INVREF", "INVOICEREF");
  const projectColumn = column("PROJECTCODE");
  const poColumn = column("PO", "PONUMBER");
  const approvedByColumn = column("APPROVEDBY", "APPROVED", "APPROVER");
  const timesheetPeriodEndingColumn = column("TIMESHEETPERIODENDING", "TIMESHEETPERIODEND", "PERIODENDING", "PERIODEND", "TIMESHEET", "TIMESHEETPERIOD");
  const descriptionColumn = column("DESCRIPTION");
  const balanceColumn = column("BALANCE", "RUNNINGBALANCE");
  const result = { ...empty };
  const cell = (cells, index) => index < 0 ? "" : (cells[index] || "").trim();
  for (let rowIndex = headerRow + 1; rowIndex < table.length; rowIndex += 1) {
    const cells = table[rowIndex];
    if (!cells.some((value) => value.trim())) continue;
    const dateText = cell(cells, dateColumn);
    const typeText = cell(cells, typeColumn).toUpperCase();
    const debitText = cell(cells, debitColumn);
    const creditText = cell(cells, creditColumn);
    const ref = cell(cells, refColumn);
    const projectCode = cell(cells, projectColumn);
    const poNumber = cell(cells, poColumn);
    const approvedBy = cell(cells, approvedByColumn);
    const timesheetPeriodEnding = cell(cells, timesheetPeriodEndingColumn);
    const description = cell(cells, descriptionColumn);
    const sourceBalance = cell(cells, balanceColumn);
    if (!dateText && !typeText && !debitText && !creditText && !ref && !projectCode && !poNumber && !approvedBy && !timesheetPeriodEnding && !description) continue;
    const lineNumber = rowIndex + 1;
    try {
      const missingDate = !dateText || /^[-—]+$/.test(dateText);
      if (missingDate && !allowUndated) throw new Error("DATE is required for this entry.");
      if (!typeText) throw new Error("TYPE is required.");
      const date = missingDate ? "" : parseLedgerDate(dateText);
      if (!["EXPENSE", "PAYMENT"].includes(typeText)) throw new Error(`Unsupported type “${typeText}”.`);
      const debitValue = parseLedgerMoney(debitText);
      const creditValue = parseLedgerMoney(creditText);
      if (debitValue !== 0 && creditValue !== 0) result.splitRows += 1;
      const transactions = [];
      if (debitValue > 0) transactions.push({ type: "EXPENSE", debit: debitValue, credit: 0 });
      if (debitValue < 0) { transactions.push({ type: "PAYMENT", debit: 0, credit: Math.abs(debitValue) }); result.convertedPayments += 1; }
      if (creditValue > 0) transactions.push({ type: "PAYMENT", debit: 0, credit: creditValue });
      if (creditValue < 0) { transactions.push({ type: "EXPENSE", debit: Math.abs(creditValue), credit: 0 }); result.convertedExpenses += 1; }
      if (!transactions.length) { result.skippedZero += 1; continue; }
      for (const transaction of transactions) {
        if (transaction.debit > 999999999 || transaction.credit > 999999999) throw new Error("Amount exceeds the supported limit.");
        if (transaction.type !== typeText) result.reclassifiedRows += 1;
        result.rows.push({ date, ...transaction, ref, projectCode, poNumber, approvedBy, timesheetPeriodEnding, description, sourceBalance });
        if (!date) result.undated += 1;
      }
    } catch (problem) {
      result.errors.push(`Row ${lineNumber}: ${problem.message}`);
    }
  }
  if (result.rows.length > 200) result.errors.push("Imports are limited to 200 entries per batch.");
  return result;
}

function parseDelimitedText(text, delimiter) {
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { value += '"'; index += 1; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      row.push(value); value = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(value); rows.push(row); row = []; value = "";
    } else value += char;
  }
  if (value || row.length) { row.push(value); rows.push(row); }
  return rows.map((cells) => {
    const clean = cells.map((cell) => cell.trim());
    if (delimiter === "|" && clean[0] === "") clean.shift();
    if (delimiter === "|" && clean[clean.length - 1] === "") clean.pop();
    return clean;
  }).filter((cells) => !(delimiter === "|" && cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell))));
}

function parseLedgerMoney(value) {
  const clean = value.replace(/[\s\u00a0\u202f]/g, "").replace(/[$,]/g, "");
  if (!clean || /^[-—]$/.test(clean)) return 0;
  const negative = /^\(.*\)$/.test(clean) || clean.startsWith("-");
  const digits = clean.replace(/[()\-]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(digits)) throw new Error(`Invalid amount “${value}”.`);
  const amount = Number(digits);
  if (!Number.isFinite(amount)) throw new Error(`Invalid amount “${value}”.`);
  return Math.round((negative ? -amount : amount) * 100) / 100;
}

function parseLedgerDate(value) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  let year; let month; let day;
  if (iso) [, year, month, day] = iso;
  else {
    const parts = /^(\d{1,2})[-/]([A-Za-z]{3,9})[-/](\d{2,4})$/.exec(value);
    if (!parts) throw new Error(`Invalid date “${value}”.`);
    day = parts[1];
    const monthNames = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    month = monthNames[parts[2].slice(0, 3).toLowerCase()];
    year = Number(parts[3]);
    if (!month) throw new Error(`Invalid date “${value}”.`);
    if (String(parts[3]).length === 2) year += 2000;
  }
  const numbers = [Number(year), Number(month), Number(day)];
  const date = new Date(Date.UTC(numbers[0], numbers[1] - 1, numbers[2]));
  if (date.getUTCFullYear() !== numbers[0] || date.getUTCMonth() !== numbers[1] - 1 || date.getUTCDate() !== numbers[2]) throw new Error(`Invalid calendar date “${value}”.`);
  return `${numbers[0]}-${String(numbers[1]).padStart(2, "0")}-${String(numbers[2]).padStart(2, "0")}`;
}

function EmptyState({ title, text }) {
  return <div className="empty-state"><span className="empty-icon"><Icon name="calendar" /></span><h3>{titleCase(title)}</h3><p>{text}</p></div>;
}
function formatDate(value) {
  if (!value) return "—";
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en-AU", { day: "2-digit", month: "short", year: "2-digit" }).format(new Date(year, month - 1, day));
}

function Icon({ name }) {
  const common = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };
  const paths = {
    grid: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>,
    repeat: <><path d="m17 2 4 4-4 4" /><path d="M3 11V9a3 3 0 0 1 3-3h15" /><path d="m7 22-4-4 4-4" /><path d="M21 13v2a3 3 0 0 1-3 3H3" /></>,
    briefcase: <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18M10 12v2h4v-2" /></>,
    chart: <><path d="M4 19V5M4 19h17" /><path d="m7 15 4-4 3 2 6-7" /></>,
    lock: <><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></>,
    logout: <><path d="M10 17l5-5-5-5M15 12H3" /><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" /></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
    arrowDown: <><path d="M12 4v15M6 13l6 6 6-6" /><path d="M4 4h4" /></>,
    arrowUp: <><path d="M12 20V5M6 11l6-6 6 6" /><path d="M4 20h4" /></>,
    wallet: <><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 9h18M16 14h2" /><path d="M6 5V3h12v2" /></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 17h.01" /></>,
    print: <><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><path d="M6 14h12v7H6zM18 12h.01" /></>,
    download: <><path d="M12 3v12M7 10l5 5 5-5M4 20h16" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-1.8 3.12-.08-.02a1.7 1.7 0 0 0-1.77.63l-.04.07h-3.6l-.04-.07a1.7 1.7 0 0 0-1.77-.63l-.08.02-1.8-3.12.06-.06A1.7 1.7 0 0 0 9.2 15l-.08-.04v-3.92l.08-.04a1.7 1.7 0 0 0-.34-1.88l-.06-.06 1.8-3.12.08.02a1.7 1.7 0 0 0 1.77-.63l.04-.07h3.6l.04.07a1.7 1.7 0 0 0 1.77.63l.08-.02 1.8 3.12-.06.06A1.7 1.7 0 0 0 19.4 11l.08.04v3.92z" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    edit: <><path d="m14 5 5 5M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20z" /></>,
    trash: <><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 10v6M14 10v6" /></>,
    users: <><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></>,
    history: <><path d="M3 12a9 9 0 1 0 2.64-6.36L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></>,
    unlock: <><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 7.75-1.4" /><path d="M12 14v3" /></>,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
    chevron: <path d="m7 10 5 5 5-5" />,
  };
  return <svg {...common}>{paths[name] || paths.info}</svg>;
}
