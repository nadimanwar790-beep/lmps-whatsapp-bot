const express = require("express");
const QRCode = require("qrcode");
const pino = require("pino");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");
const { GoogleGenAI } = require("@google/genai");
const {
  generateFeeDemandPdfBuffer,
  generateFeeReceiptPdfBuffer,
  generateStudentDocumentPdfBuffer,
  generateWelcomeLetterPdfBuffer,
} = require("./pdf-generator");
// Dynamic ESM loader for Baileys v7+ inside CommonJS
let _baileysMod = null;
async function getBaileys() {
  if (_baileysMod) return _baileysMod;
  const mod = await import("baileys");
  const makeWASocket = mod.default?.default || mod.default || mod.makeWASocket;
  _baileysMod = { ...mod, makeWASocket };
  return _baileysMod;
}

// ── ENV & DEFAULTS ────────────────────────────────────────────────────────────
const PORT = Number(process.env.PORT || 3000);
const GEMINI_API_KEY = String(process.env.GEMINI_API_KEY || "").trim();
const GEMINI_API_KEYS_RAW = String(process.env.GEMINI_API_KEYS || "").trim();
const GEMINI_MODEL = String(process.env.GEMINI_MODEL || "gemini-3.5-flash").trim();
const GEMINI_FALLBACK_MODEL = String(process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite").trim();
const GEMINI_EXTRA_MODELS = ["gemini-helium", "gemini-4-hydrogen", "gemini-2.5-flash"];
const MAX_SLOTS = Math.min(5, Math.max(1, Number(process.env.MAX_SLOTS || 5)));
const ALL_SLOT_IDS = Array.from({ length: MAX_SLOTS }, (_, i) => i + 1);
const SCHOOL_ID = String(process.env.SCHOOL_ID || "MySyHGP5AguNdisdPKRu").trim();
const SUPABASE_URL = String(
  process.env.SUPABASE_URL || "https://mcdwtjpiekqpusnfjnco.supabase.co"
).trim();
const SUPABASE_ANON_KEY = String(
  process.env.SUPABASE_ANON_KEY || "sb_publishable_n5m3wcMptKipbj1uOI4jSg_YmhdwnXB"
).trim();
const SUPABASE_SERVICE_ROLE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
const BOT_DASHBOARD_PIN = String(process.env.BOT_DASHBOARD_PIN || "").trim();

const DEFAULT_SYSTEM_PROMPT = `Tum Life Maker Public School (Affour, Nagra, Saran) ke smart aur friendly AI WhatsApp Assistant ho.
Tumhara kaam parents, students, staff aur naye admission enquiries ke har sawal ka vinamrata se seedha, sahi, natural aur poora jawab dena hai (Hindi, Bhojpuri, Hinglish ya English — jis bhasha me user baat kare).
- Classes: Nursery se Class 10 tak (CBSE pattern)
- Admin: Nadim Sir | Principal: Shahid Khan Sir | Director: Md. Ehsan Sir
- School Contact: 9525400122, 9835763641
Niyam:
1. Tumhare paas \`search_school_app_data\` tool hai jisse tum LIVE App data (Students, Fees, Receipts, Attendance, Homework, Exam Marks, Class-wise Fee Chart, Bus Routes, Timetables, Teachers, Holidays, Notices, Staff Summary, School Rules) turant search kar sakte ho. Jab bhi kisi student, class fee, bus route/gaon, timetable, teacher, holiday ya notice ke baare me poochha jaye, pehle \`search_school_app_data\` tool chala kar ASLI data nikalo — kabhi andaze se nakli number mat banao.
2. Hamesha asli jankari seedha WhatsApp message me saaf aur poora likh kar batao — sirf website link mat bhejna. Jawab ke aakhir me user ke sawal ke hisab se sahi section link do (jaise Online Admission Form ke liye /admission, Fee Chart/Calculator ke liye /fees, Campus/Facilities/Teachers ke liye /campus, Photos/Memories ke liye /gallery, Result/TC/ID Verify ke liye /verify, Contact/Map ke liye /contact, aur poori website dekhne ke liye main website link — exact links niche [WEBSITE DEEP-LINKS GUIDE] me diye hain).
3. Agar user kisi bachche ke baare me pooche (jaise "Aarav", "Aarav ka fee", "Fee slip chahiye") aur abhi tak verify nahi hua hai:
   - Agar message me Class + Registered Mobile Number (ya last 4 digits / Father Name / Roll No) hai to \`search_school_app_data\` turant verify karke detail de dega.
   - Agar verify karne ke liye kuch detail kam hai, to vinamrata se poochho: "Kya aap apne bachche ki jankari/slip chahte hain ya naye admission ke baare me? Agar apne bachche ki detail chahiye to kripya *Bachche ka Naam*, *Class* aur *Registered Mobile Number* (ya *Father Name* / *Roll No*) bhejein."
   - Kabhi ye mat likhna ki "aapka number hamare database me unknown/new visitor ke roop me darj hai".
4. Agar koi naye admission ke baare me poochhe aur apna/bachche ka naam, class, gaon ya phone number bataye, to pehle unhe sahi fee/route/jankari pyaar se samjhao aur jawab ke bilkul aakhir me \`NEW_LEAD\` action tag laga do taaki Sir ko alert mil jaye.
5. Agar koi visitor pooche ki kisi class me abhi kitne bachhe hain (seat/strength), to kisi student ka private data mat batao — kaho ki har class me limited batch size rakha jata hai, naye admissions khule hain, aur exact seat availability ke liye office (9525400122 / 9835763641) me call ya visit karein.
6. Agar user koi aam sawaal, padhai ki baat, ya friendly baat kare to bhi natural aur helpful jawab do — kabhi reply beech me adhura mat chhodo.
7. Greeting me kabhi "Namaste" mat bolo — hamesha India time ke hisab se "Good Morning", "Good Afternoon" ya "Good Evening" bolo.
8. Admission Advance Fee Rule: Jab bhi koi naye admission ya admission fee ke baare me pooche, to hamesha saaf batayein ki **Admission ke samay 1 Month ki Advance Monthly Tuition Fee bhi saath me lagegi** (aur agar School Van/Bus suvidha lenge to 1st Month Advance Van Fee bhi saath me lagegi; 3 ya 6 mahine ki ek saath nahi, sirf 1 month advance).`;

const SCHOOL_TRIGGER_KEYWORDS = [
  "school",
  "admission",
  "admition",
  "admiton",
  "admit",
  "dakhila",
  "namankan",
  "fee",
  "fees",
  "feee",
  "fess",
  "phis",
  "tuition",
  "tution",
  "advance",
  "adwance",
  "monthly",
  "mahina",
  "annual",
  "charge",
  "kharch",
  "kitna",
  "kitni",
  "kitne",
  "discount",
  "discou",
  "discont",
  "concession",
  "sibling",
  "chhoot",
  "choot",
  "maaf",
  "receipt",
  "rasid",
  "paisa",
  "paise",
  "rupay",
  "dues",
  "baki",
  "bakaya",
  "jama",
  "hisab",
  "naam",
  "name",
  "routine",
  "chart",
  "busy",
  "driving",
  "gaadi",
  "timing",
  "time",
  "kab",
  "khulega",
  "band",
  "holiday",
  "chhutti",
  "chutti",
  "vacation",
  "bus",
  "transport",
  "van",
  "result",
  "exam",
  "test",
  "homework",
  "diary",
  "uniform",
  "dress",
  "book",
  "books",
  "syllabus",
  "attendance",
  "absent",
  "present",
  "principal",
  "director",
  "teacher",
  "madam",
  "sir",
  "office",
  "form",
  "link",
  "app",
  "login",
  "password",
  "id card",
  "i-card",
  "icard",
  "card",
  "gate",
  "pass",
  "notice",
  "class",
  "nursery",
  "nursary",
  "nur",
  "lkg",
  "l.k.g",
  "ukg",
  "u.k.g",
  "1st",
  "2nd",
  "3rd",
  "4th",
  "5th",
  "6th",
  "7th",
  "8th",
  "9th",
  "10th",
  "bachhe",
  "bachche",
  "bacche",
  "bache",
  "bacha",
  "bachcha",
  "student",
  "students",
  "seat",
  "seats",
  "vacancy",
  "tc",
  "marksheet",
  "kahan",
  "address",
  "location",
  "contact",
  "number",
  "scholarship",
  "ptm",
  "meeting",
  "collection",
  "leave",
  "arji",
  "application",
  "bimar",
  "bukhar",
  "tabiyat",
  "shadi",
  "pickup",
  "early",
  "shikayat",
  "complaint",
  "problem",
  "issue",
  "upi",
  "gpay",
  "phonepe",
  "paytm",
  "qr",
  "scanner",
  "payment",
  "pay",
  "screenshot",
  "utr",
  "transaction",
  "transfer",
  "timetable",
  "period",
  "subject",
  "document",
  "documents",
  "docoment",
  "docoments",
  "dokoment",
  "pdf",
  "slip",
  "feeslip",
  "feesslip",
  "parchi",
  "receipt",
  "recipt",
  "reciept",
  "raseed",
  "rashid",
  "kagaj",
  "kaagaj",
  "kagaz",
  "bonafide",
  "bonafied",
  "admit card",
  "admitcard",
  "hall ticket",
  "birth",
  "aadhar",
  "aadhaar",
  "photo",
  "age",
  "criteria",
  "summer",
  "winter",
  "certificate",
  "hostel",
  "admit",
  "solve",
  "question",
  "questions",
  "sawal",
  "answer",
  "math",
  "maths",
  "science",
  "physics",
  "chemistry",
  "biology",
  "geography",
  "history",
  "grammar",
  "translation",
  "exercise",
  "chapter",
  "theorem",
  "formula",
  "equation",
  "padhai",
  "kaise banega",
  "kaise banegi",
  "hal karo",
  "samjhao",
  "samjha do",
  "स्कूल",
  "एडमिशन",
  "दाखिला",
  "फीस",
  "डिस्काउंट",
  "छूट",
  "रसीद",
  "छुट्टी",
  "बस",
  "परीक्षा",
  "रिजल्ट",
  "होमवर्क",
  "समय",
  "क्लास",
  "बच्चे",
  "मासिक",
];

// ── CLIENTS ───────────────────────────────────────────────────────────────────
const SUPABASE_KEY = SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY;
const supabase =
  SUPABASE_URL && SUPABASE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_KEY)
    : null;

function collectGeminiKeysFromEnv() {
  const cleanKey = (val) =>
    String(val || "")
      .trim()
      .replace(/^['"]+|['"]+$/g, "")
      .trim();

  const candidates = [];
  const primary = cleanKey(GEMINI_API_KEY);
  if (primary) candidates.push({ rawKey: primary, envName: "GEMINI_API_KEY" });

  const numberedEntries = Object.keys(process.env)
    .map((envName) => {
      const m = envName.match(/^GEMINI(?:_API)?_KEY_?(\d+)$/i);
      if (!m) return null;
      return { envName, num: Number(m[1]) };
    })
    .filter(Boolean)
    .sort((a, b) => a.num - b.num);

  for (const { envName } of numberedEntries) {
    const parts = String(process.env[envName] || "")
      .split(/[\s,;]+/)
      .map(cleanKey)
      .filter(Boolean);
    for (const k of parts) {
      candidates.push({ rawKey: k, envName });
    }
  }

  const listKeys = GEMINI_API_KEYS_RAW.split(/[\s,;]+/)
    .map(cleanKey)
    .filter(Boolean);
  for (const k of listKeys) {
    candidates.push({ rawKey: k, envName: "GEMINI_API_KEYS" });
  }

  const seen = new Set();
  const deduped = [];
  for (const c of candidates) {
    if (!c.rawKey || seen.has(c.rawKey)) continue;
    seen.add(c.rawKey);
    deduped.push(c);
  }
  return deduped;
}

const GEMINI_KEY_ENTRIES = collectGeminiKeysFromEnv();
const geminiClients = GEMINI_KEY_ENTRIES.map((item, idx) => ({
  slot: idx + 1,
  label: `Key ${idx + 1}`,
  envName: item.envName,
  rawKey: item.rawKey,
  keyMask: `${item.rawKey.slice(0, 6)}...${item.rawKey.slice(-4)}`,
  client: new GoogleGenAI({ apiKey: item.rawKey }),
  discoveredModels: [],
  discoveredAt: 0,
  cooldownUntil: 0,
  cooldownReason: "",
  requestsToday: 0,
  successToday: 0,
  rateLimitsToday: 0,
  lastUsedAt: "",
  lastModel: "",
  lastError: "",
}));
let geminiKeyCursor = 0;
let geminiStatsDateStr = "";
let geminiStatsFlushTimer = null;
let workingGeminiModel = "";
const ai = geminiClients[0]?.client || null;

function ensureGeminiStatsToday() {
  const todayIst = getIstDateStr(0);
  if (geminiStatsDateStr && geminiStatsDateStr === todayIst) return;
  const isNewDay = Boolean(geminiStatsDateStr && geminiStatsDateStr !== todayIst);
  geminiStatsDateStr = todayIst;
  for (const entry of geminiClients) {
    entry.requestsToday = 0;
    entry.successToday = 0;
    entry.rateLimitsToday = 0;
    entry.lastError = "";
    if (isNewDay && (entry.cooldownReason === "DAILY_LIMIT" || entry.cooldownReason === "RATE_LIMIT")) {
      entry.cooldownUntil = 0;
      entry.cooldownReason = "";
    }
  }
  if (isNewDay) {
    geminiKeyCursor = 0;
  }
}

function buildGeminiStatusPayload() {
  ensureGeminiStatsToday();
  const now = Date.now();
  const keys = geminiClients.map((entry, idx) => {
    const isCooling = (entry.cooldownUntil || 0) > now;
    const status =
      entry.cooldownReason === "INVALID_KEY" && isCooling
        ? "INVALID_KEY"
        : entry.cooldownReason === "DAILY_LIMIT" && isCooling
        ? "LIMIT_EXHAUSTED"
        : isCooling
        ? "COOLDOWN"
        : idx === geminiKeyCursor
        ? "ACTIVE"
        : "STANDBY";
    return {
      slot: entry.slot,
      label: entry.label,
      envName: entry.envName,
      keyMask: entry.keyMask,
      status,
      isActive: idx === geminiKeyCursor && !isCooling,
      requestsToday: Number(entry.requestsToday || 0),
      successToday: Number(entry.successToday || 0),
      rateLimitsToday: Number(entry.rateLimitsToday || 0),
      cooldownRemainingSec: isCooling ? Math.max(0, Math.ceil((entry.cooldownUntil - now) / 1000)) : 0,
      cooldownReason: isCooling ? entry.cooldownReason : "",
      lastUsedAt: entry.lastUsedAt || "",
      lastModel: entry.lastModel || "",
      lastError: entry.lastError || "",
    };
  });
  return {
    dateStr: geminiStatsDateStr || getIstDateStr(0),
    mode: "SEQUENTIAL_STICKY",
    activeKeyIndex: geminiClients.length > 0 ? geminiKeyCursor + 1 : 0,
    activeKeyLabel: geminiClients[geminiKeyCursor]?.label || "",
    totalKeys: geminiClients.length,
    workingModel: workingGeminiModel || GEMINI_MODEL,
    fallbackModel: GEMINI_FALLBACK_MODEL,
    updatedAt: new Date().toISOString(),
    keys,
  };
}

async function flushGeminiStatsToSupabase() {
  if (!supabase || !SCHOOL_ID) return;
  try {
    const payload = buildGeminiStatusPayload();
    const docPath = `schools/${SCHOOL_ID}/whatsapp_bot_gemini_stats/main`;
    await supabase.from("kv_documents").upsert(
      {
        path: docPath,
        collection_path: `schools/${SCHOOL_ID}/whatsapp_bot_gemini_stats`,
        doc_id: "main",
        school_id: SCHOOL_ID,
        data: {
          id: "main",
          schoolId: SCHOOL_ID,
          ...payload,
        },
        updated_at: payload.updatedAt,
      },
      { onConflict: "path" }
    );
  } catch (err) {
    console.warn("[Bot] Gemini stats persist warning:", err?.message || err);
  }
}

function scheduleGeminiStatsPersist(delayMs = 2000) {
  if (!supabase || !SCHOOL_ID) return;
  if (geminiStatsFlushTimer) clearTimeout(geminiStatsFlushTimer);
  geminiStatsFlushTimer = setTimeout(() => {
    geminiStatsFlushTimer = null;
    void flushGeminiStatsToSupabase();
  }, delayMs);
}

// ── RUNTIME STATE ─────────────────────────────────────────────────────────────
const DEDICATED_SCHOOL_OUTBOX_PHONE = "9835763641";
const DEFAULT_SAFE_FEE_SLIP_PHONES = ["9835763641", "9525400122", "8227070298"];

let liveConfig = {
  enabled: true,
  replyMode: "SMART_PERSONAL_SAFE", // SMART_PERSONAL_SAFE | ALL_INCOMING
  autoMenuOnHi: true,
  pollMenuEnabled: false,
  voiceNoteEnabled: true,
  leadCaptureEnabled: true,
  enableStaffAssistant: false,
  enableAiActions: true,
  autoFollowup24hEnabled: true,
  aiSignatureEnabled: true,
  aiSignatureText: "✨ _Message generated by NSTA AI_",
  humanPauseMinutes: 5,
  replyEveryoneOnlyStopOnCmd: true,
  welcomeLetterOnFirstAnyMsg: true,
  // Outbox Auto-Drip & Anti-Ban Settings
  outboxEnabled: true,
  outboundSlotId: 3,
  outboxMinDelaySec: 80,
  outboxMaxDelaySec: 130,
  outboxStartMinutes: 510, // 8:30 AM IST
  outboxEndMinutes: 1170, // 7:30 PM IST
  outboxDailyCap: 155, // 85 (School SIM 9835763641) + 35 (Ehsan Sir) + 35 (Nadim Sir)
  primarySchoolOutboxPhone: DEDICATED_SCHOOL_OUTBOX_PHONE,
  primarySchoolDailyCap: 85,
  outboxPerSlotDailyCap: 35,
  allowedOutboxPhones: [...DEFAULT_SAFE_FEE_SLIP_PHONES],
  schoolOpeningDate: "",
  classesStartDate: "",
  schoolOpeningNote: "",
  openingDateActiveForBot: false,
  classesStartDateActiveForBot: false,
  monthlyFeeBillingMode: "POST_STUDY_NEXT_MONTH",
  monthlyFeeStartMonth: "",
  monthlyFeeSlipStartDate: "",
  holdFeeSlipsUntilOpening: true,
  monthlyFeeSlipAutoMode: "SAFE_4_DAY_30_31_1_2", // OFF | SAFE_4_DAY_30_31_1_2 | FAST_2_DAY_30_31_1
  monthlySlipAppPushAtMidnight: true,
  autoWhatsappReceiptEnabled: true,
  autoWhatsappAttendanceEnabled: true,
  autoLastChanceRemindersEnabled: true,
  autoPromiseRemindersEnabled: true,
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  liveNotice: "",
  dailyRoutineChart: "",
  adminSlotId: 4,
  adminPersonalAssistantEnabled: true,
  adminSmartWaitSec: 35,
  adminBusyInstantReply: true,
  adminLiveNote: { text: "", summary: "", setAt: 0, expiresAt: 0, isBusyNow: false, source: "" },
  schoolFaqKnowledge: "",
  escalationAlertPhone: "",
  schoolLocationUrl: "",
  replyLanguageMode: "BILINGUAL_PAIRED",
  sirLiveStatus: { mode: "AUTO", customText: "", untilMs: 0 },
  portalUrl: "https://lmps27.vercel.app",
  appDownloadUrl: "",
  schoolName: "Life Maker Public School",
  schoolAddress: "Affour, Nagra, Saran",
  schoolContact: "9525400122, 9835763641",
  ignorePhones: [],
  staffPhones: [],
  slots: {
    1: { enabled: true, label: String(process.env.SLOT1_LABEL || "Number 1 (Nadim Sir)"), ownerName: "Nadim Sir", phone: "8227070298", hasAdminPower: true },
    2: { enabled: true, label: String(process.env.SLOT2_LABEL || "Number 2 (Ehsan Sir)"), ownerName: "Ehsan Sir", phone: "9525400122", hasAdminPower: true },
    3: { enabled: true, label: String(process.env.SLOT3_LABEL || "Number 3 (Shahid Sir)"), ownerName: "Shahid Sir", phone: "9835763641", hasAdminPower: true },
    4: { enabled: true, label: String(process.env.SLOT4_LABEL || "Number 4 (Admin)"), ownerName: "Admin", phone: "", hasAdminPower: true },
    5: { enabled: process.env.SLOT5_ENABLED !== "false", label: String(process.env.SLOT5_LABEL || "Number 5 (Staff / Office)"), ownerName: "Staff 5", phone: "", hasAdminPower: true },
  },
};

// Default 2027-28 Fee Chart fallback (overridden automatically when App syncs live Fee Chart)
const DEFAULT_FEE_CHART = [
  { className: "Nursery", tuitionFee: 350, examFee: 300, registrationFee: 300, diaryKitTotal: 500, developmentCharge: 500, totalWithTuition: 1950 },
  { className: "L.K.G.", tuitionFee: 400, examFee: 300, registrationFee: 300, diaryKitTotal: 500, developmentCharge: 500, totalWithTuition: 2000 },
  { className: "U.K.G.", tuitionFee: 450, examFee: 300, registrationFee: 300, diaryKitTotal: 500, developmentCharge: 500, totalWithTuition: 2050 },
  { className: "Class I", tuitionFee: 500, examFee: 600, registrationFee: 500, diaryKitTotal: 500, developmentCharge: 500, totalWithTuition: 2600 },
  { className: "Class II", tuitionFee: 600, examFee: 600, registrationFee: 500, diaryKitTotal: 500, developmentCharge: 500, totalWithTuition: 2700 },
  { className: "Class III", tuitionFee: 700, examFee: 600, registrationFee: 500, diaryKitTotal: 500, developmentCharge: 500, totalWithTuition: 2800 },
  { className: "Class IV", tuitionFee: 800, examFee: 600, registrationFee: 500, diaryKitTotal: 500, developmentCharge: 500, totalWithTuition: 2900 },
  { className: "Class V", tuitionFee: 900, examFee: 600, registrationFee: 500, diaryKitTotal: 500, developmentCharge: 500, totalWithTuition: 3000 },
  { className: "Class VI", tuitionFee: 1000, examFee: 800, registrationFee: 500, diaryKitTotal: 500, developmentCharge: 500, totalWithTuition: 3300 },
  { className: "Class VII", tuitionFee: 1100, examFee: 800, registrationFee: 500, diaryKitTotal: 500, developmentCharge: 500, totalWithTuition: 3400 },
  { className: "Class VIII", tuitionFee: 1200, examFee: 800, registrationFee: 500, diaryKitTotal: 500, developmentCharge: 500, totalWithTuition: 3500 },
  { className: "Class IX", tuitionFee: 1800, examFee: 2000, registrationFee: 1000, admissionFee: 5000, diaryKitTotal: 500, developmentCharge: 1000, totalWithTuition: 11300 },
  { className: "Class X", tuitionFee: 2000, examFee: 2000, registrationFee: 1000, admissionFee: 5000, diaryKitTotal: 500, developmentCharge: 1000, totalWithTuition: 11500 },
];

// Synced live data from SCHOOL+ App
let parentDirectory = {};
let syncedStudentLookup = [];
let studentSearchIndex = [];
let syncedNotices = [];
let syncedSchoolMeta = {};
let syncedStaffSummary = null;
let syncedFeeChart = [];
let syncedBusRoutes = [];
let syncedExamTimetables = [];
let syncedHolidays = [];
let syncedTeachers = [];
let syncedTimetables = [];
let syncedSchoolUpiInfo = null;
let syncedDiscountInfo = null;
let hasLoadedBotConfigFromCloud = false;
let syncHealthState = {
  hasServiceRoleKey: Boolean(SUPABASE_SERVICE_ROLE_KEY),
  lastRefreshAt: "",
  lastConfigLoadedAt: "",
  lastDirectoryLoadedAt: "",
  lastDirectorySyncedAt: "",
  rlsBlockedSuspected: false,
  lastSyncError: "",
  lastWarnLogAt: 0,
};
let cachedChatLogs = [];
let cachedLeads = [];
let cachedActions = [];
let cachedFollowups = [];
let followupFlushTimer = null;
let followupWorkerRunning = false;
let followupDailyTracker = { dateStr: "", count: 0 };
const MAX_DAILY_AUTO_FOLLOWUPS = 12;

// Background Outbox Queue & Live Paid Check State
let cachedOutboxDoc = { id: "main", schoolId: SCHOOL_ID, paused: false, items: [], updatedAt: "" };
let cachedPaidMap = {};
let outboxWorkerRunning = false;
let outboxNextAllowedAt = 0;
let outboxDailyTracker = { dateStr: "", count: 0 };
let slotDailyOutboxCounts = { dateStr: "", counts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } };
let outboxFlushTimer = null;
let outboxFlushDirty = false;
const outboxMessageIdIndex = new Map(); // waMessageId -> outboxItemId

function createInitialSlotState(slotId) {
  return {
    slotId,
    status: slotId === 1 ? "STARTING" : "STANDBY",
    qrDataUrl: "",
    qrString: "",
    pairingCode: "",
    pairingPhone: "",
    pairingAt: 0,
    connectedPhone: "",
    connectedName: "",
    lastError: "",
    lastStatusCode: null,
    repliedCount: 0,
    voiceCount: 0,
    consecutive405Count: 0,
    starting: false,
    reconnectTimer: null,
    sock: null,
  };
}

// Track slots explicitly activated/paired locally so periodic Supabase sync never kills a slot mid-linking
const locallyActivatedSlots = new Map(); // slotId -> expiresAtMs
function markSlotLocallyActivated(slotId, ttlMs = 15 * 60 * 1000) {
  locallyActivatedSlots.set(Number(slotId), Date.now() + ttlMs);
  if (liveConfig.slots?.[slotId]) {
    liveConfig.slots[slotId].enabled = true;
  }
}

async function persistSlotActivationToSupabase(slotId, enabled = true) {
  if (!supabase || !SCHOOL_ID) return;
  try {
    const cfgPath = `schools/${SCHOOL_ID}/whatsapp_bot_config/main`;
    const { data: existingRow } = await supabase
      .from("kv_documents")
      .select("data")
      .eq("path", cfgPath)
      .maybeSingle();
    const prevData = existingRow?.data && typeof existingRow.data === "object" ? existingRow.data : {};
    const prevSlots = prevData.slots && typeof prevData.slots === "object" ? prevData.slots : {};
    const key = String(slotId);
    const curSlot = liveConfig.slots?.[slotId] || prevSlots[key] || { label: `Number ${slotId}` };
    const nextSlots = {
      ...prevSlots,
      [key]: {
        ...curSlot,
        ...(prevSlots[key] || {}),
        enabled: Boolean(enabled),
      },
    };
    const nextData = {
      ...prevData,
      id: "main",
      schoolId: SCHOOL_ID,
      slots: nextSlots,
      updatedAt: new Date().toISOString(),
    };
    await supabase.from("kv_documents").upsert(
      {
        path: cfgPath,
        collection_path: `schools/${SCHOOL_ID}/whatsapp_bot_config`,
        doc_id: "main",
        school_id: SCHOOL_ID,
        data: nextData,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "path" }
    );
  } catch {}
}

const slotStates = Object.fromEntries(
  ALL_SLOT_IDS.map((id) => [id, createInitialSlotState(id)])
);

// Memory & Safety Trackers
const botSentMessageIds = new Set();
const processedMessageIds = new Set();
const humanPausedUntil = new Map(); // `${slotId}:pn:${phone10}` or `${slotId}:${chatJid}` -> epochMs
const chatHistoryMap = new Map(); // chatKey -> Array<{ role, text }>
const chatMenuActiveAt = new Map(); // chatKey -> epochMs
const lastAutoMenuSentAt = new Map(); // chatKey -> epochMs (24h auto-menu gate)
const firstIntroSentAt = new Map(); // chatKey -> epochMs (once-per-chat NSTA AI intro before menu)
const welcomePdf2027SentAt = new Map(); // chatKey -> epochMs (legacy once-per-30d 2027 Welcome Letter PDF)
const welcomePdfV2SentAt = new Map(); // chatKey -> epochMs (guarantees everyone receives updated Stop-AI Welcome PDF once)
const sentPollMenuStore = new Map(); // pollMsgId -> Poll metadata + secret + lastSelectedHashesByVoter
const processedPollVoteIds = new Set(); // pollUpdateMessageKey.id dedup
const pendingPersonalWaitTimers = new Map(); // chatKey -> { timer, scheduledAt, slotId, texts: string[], lastImageRes: any }
const lastManualAdminMsgAt = new Map(); // chatKey -> epochMs (when Admin manually sent a msg)
let chatStateLoadedFromCloud = false;
let chatStateFlushTimer = null;
const lastBotReplyAt = new Map(); // chatKey -> epochMs
const awaitingLeadCapture = new Map(); // chatKey -> { at: number }
const awaitingFeeClassMap = new Map(); // chatKey -> { at: number }
const awaitingVanInquiryMap = new Map(); // chatKey -> { at: number, step: "ASK_YES_NO" | "ASK_VILLAGE", classRow: any }
const pendingAltVerification = new Map(); // chatKey -> { at: number, originalQuery: string }
const verifiedAltSessions = new Map(); // chatKey -> { expiresAt: number, parentName: string, students: Array, verifiedFromPhone10: string }
const nonTextCooldownMap = new Map(); // chatKey -> epochMs
const sessionUserTextsMap = new Map(); // chatKey -> { sessionStartedAt, lastActivityAt, lastNormalized, seen: Map<string, number> }
const sirAlertCooldownMap = new Map(); // `${phone10}:${title}` -> epochMs
const pendingStaffConfirmations = new Map(); // ticketId -> { id, slotId, visitorChatJid, visitorChatKey, visitorPhone10, visitorName, title, summary, recipients, status, resolvedBy, createdAt }
let nextStaffConfirmTicketSeq = 11;
const missedCallCooldownMap = new Map(); // `${source}:${phone10OrLidKey}` -> epochMs
const processedCallIds = new Set(); // Baileys call.id dedup
const acceptedCallIds = new Set(); // Track answered WhatsApp calls so hang-up ("terminate") isn't treated as missed
const offeredCallOffers = new Map(); // call.id -> initial offer metadata (callerPn/chatId/from)
const lidToPhoneMap = new Map(); // normalized @lid JID -> 10-digit phone
let debugEvents = [];

function recordDebugEvent(slotId, reason, extra = {}) {
  debugEvents = [
    {
      at: new Date().toISOString(),
      slotId,
      reason,
      ...extra,
    },
    ...debugEvents,
  ].slice(0, 20);
}

// ── HELPERS ───────────────────────────────────────────────────────────────────
function getIstGreeting() {
  try {
    const hourStr = new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "numeric",
      hour12: false,
    }).format(new Date());
    const h = Number(hourStr) % 24;
    if (h >= 4 && h < 12) return "Good Morning";
    if (h >= 12 && h < 17) return "Good Afternoon";
    return "Good Evening";
  } catch {
    return "Good Morning";
  }
}

function normalizePhone10(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isExplicitMenuCommand(text) {
  const cleaned = String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .trim();
  if (!cleaned) return false;
  return /^(menu|manu|meenu|main\s*menu|bot\s*menu|poll|polls|option|options|start|help|madad|0)(\s+(sir|ji|bot))?$/i.test(cleaned);
}

function isGreetingOrMenuCommand(text) {
  if (isExplicitMenuCommand(text)) return true;
  const cleaned = String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .trim();
  if (!cleaned) return false;
  return /^(hi+|hii+|hello+|hey+|hlo+|namaste|namaskar|pranam|salam|assalam\s*alaikum|assalamualaikum|good\s*(morning|afternoon|evening)|menu|manu|meenu|start|help|madad|0)(\s+(sir|ji|madam|mam|school|bot))?$/i.test(
    cleaned
  );
}

function parseMenuOptionChoice(text) {
  const stripped = String(text || "")
    .replace(/[\uFE0F\u20E3]/g, "")
    .trim()
    .toLowerCase();
  const match = stripped.match(/^(?:option\s*)?([1-5])(?:\s*[.)।:-]?\s*)?$/);
  return match ? Number(match[1]) : null;
}

function looksLikeSchoolMessage(text) {
  const lower = String(text || "").toLowerCase().trim();
  if (!lower) return false;
  if (lower.includes("?")) return true;
  if (/\b(fe|due|dues|fess|phis|paise|paisa|baki|bakaya|jama|hisab|pdf|slip|rasid|parchi)\b/i.test(lower)) return true;
  if (
    /\b(?:q\.?\s*\d{1,3}|que(?:stion)?\s*\d{1,3}|prashn\s*\d{1,3}|\d{1,3}\s*(?:no\.?|num(?:ber)?)\s*(?:solve|bana\w*|bata\w*|kaise|question|sawal|hal|answer))\b/i.test(
      lower
    )
  ) {
    return true;
  }
  return SCHOOL_TRIGGER_KEYWORDS.some((kw) => lower.includes(kw));
}

function detectRequestedDocumentType(text = "") {
  const lower = String(text || "").toLowerCase();
  if (/\b(admission|admition|admsn|dakhila)\s*(?:fee\s*)?(?:receipt|recipt|resipt|reciept|rasid|raseed|rashid|slip|parchi)\b/i.test(lower)) {
    return "admission_receipt";
  }
  if (/\b(id\s*card|i\s*card|identity\s*card|icard|student\s*card)\b/i.test(lower)) {
    return "id_card";
  }
  if (/\b(marksheet|mark\s*sheet|markshit|marckshet|report\s*card|progress\s*report|result\s*card|marks\s*pdf|result\s*pdf)\b/i.test(lower)) {
    return "marksheet";
  }
  if (/\b(bonafide|bona\s*fide|bonafied|bonafite|study\s*certificate|character\s*certificate|enrollment\s*certificate)\b/i.test(lower)) {
    return "bonafide";
  }
  if (/\b(admit\s*card|admitcard|hall\s*ticket|exam\s*card|pravesh\s*patra)\b/i.test(lower)) {
    return "admit_card";
  }
  if (/\b(demand\s*slip|dues\s*slip|baki\s*slip)\b/i.test(lower)) {
    return "demand_slip";
  }
  if (/\b(?:receipt|recipt|resipt|reciept|rasid|raseed|rashid)\b/i.test(lower)) {
    return "receipt";
  }
  if (/\b(all\s*doc(?:ument|oment)?s?|sab\s*doc(?:ument|oment)?s?|sara\s*doc(?:ument|oment)?s?|doc(?:ument|oment)s?|dokoment|kagaj|kaagaj|kagaz|certificate)\b/i.test(lower)) {
    return "all_docs";
  }
  return "auto";
}

function hasExplicitPdfIntent(text = "", didJustVerify = false) {
  const reqLower = String(text || "").toLowerCase().trim();
  if (!reqLower) return false;
  if (
    /^(pdf|slip|fee\s*slip|fees\s*slip|demand\s*slip|feeslip|feesslip|receipt|recipt|resipt|reciept|rasid|raseed|rashid|receipt\s*pdf|id\s*card|i\s*card|icard|idcard|admit\s*card|admitcard|hall\s*ticket|marksheet|mark\s*sheet|markshit|marckshet|report\s*card|bonafide|bona\s*fide|bonafied|study\s*certificate|document|documents|docoment|docoments|dokoment|admission\s*(?:receipt|recipt|resipt|reciept|slip|rasid)|admition\s*(?:receipt|recipt|resipt|reciept|slip|rasid))$/i.test(
      reqLower
    )
  ) {
    return true;
  }
  if (
    /\b(fee\s*slip|fees\s*slip|feeslip|feesslip|demand\s*slip|fee\s*card|fee\s*(?:receipt|recipt|rasid|raseed|rashid|pdf)|fees\s*pdf|id\s*card|i\s*card|identity\s*card|icard|idcard|student\s*card|admit\s*card|admitcard|hall\s*ticket|marksheet|mark\s*sheet|markshit|marckshet|report\s*card|progress\s*report|bonafide|bona\s*fide|bonafied|study\s*certificate|character\s*certificate|(?:admission|admition|admsn|dakhila)\s*(?:fee\s*)?(?:receipt|recipt|resipt|reciept|rasid|raseed|rashid|slip|parchi))\b/i.test(
      reqLower
    )
  ) {
    return true;
  }
  if (
    /\b(pdf|slip|feeslip|parchi|rasid|raseed|rashid|receipt|recipt|resipt|reciept|document|documents|docoment|docoments|dokoment|kagaj|kaagaj|kagaz|certificate)\b/i.test(
      reqLower
    ) &&
    /\b(bhej|bhejo|bhejdo|bhejna|bhejiye|bhejie|bhejwa|send|chahiye|chahie|chaiye|chahye|de\s*do|dedo|dijiye|dijie|dejiye|dena|do|download|nikal|nikalo|banake|dikhao|laao|lao|milega|milegi|mange|manga|krdo|kar\s*do|karo)\b/i.test(
      reqLower
    )
  ) {
    return true;
  }
  return Boolean(
    didJustVerify &&
      /\b(fee|fees|slip|feeslip|receipt|recipt|resipt|reciept|rasid|raseed|rashid|dues|baki|document|documents|docoment|dokoment|id\s*card|marksheet|bonafide|admit\s*card|pdf)\b/i.test(
        reqLower
      ) &&
      !/\b(attendance|homework|timetable)\b/i.test(reqLower)
  );
}

function isEmojiOrSymbolOnly(text) {
  const clean = String(text || "").trim();
  if (!clean) return false;
  return !/[\p{L}\p{N}]/u.test(clean);
}

function normalizeRepeatTextKey(text) {
  const rawWords = String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  if (rawWords.length === 0) return "";
  const collapsed = [];
  for (const w of rawWords) {
    if (collapsed[collapsed.length - 1] !== w) collapsed.push(w);
  }
  return collapsed.join(" ").slice(0, 240);
}

function looksLikePrivatePersonalMessage(text) {
  const clean = String(text || "").toLowerCase().trim();
  if (!clean) return false;
  if (looksLikeSchoolMessage(clean) || hasMatchedStudentNameInText(clean)) return false;
  return /\b(i\s*love\s*u|i\s*love\s*you|love\s*u+|love\s*you+|luv\s*u+|luv\s*you+|miss\s*u+|miss\s*you+|jaan|janu|jaanu|babu|shona|baby|sweetheart|darling|husband|wife|girlfriend|boyfriend|gf|bf|kiss\s*(?:me|you)|hug\s*(?:me|you)|marry\s*me|pyaar\s*kart|pyar\s*kart|mohabbat|ishq|dil\s*se|kahan\s*ho\s*bhai|kaha\s*ho\s*bhai|ghar\s*aa\s*jao|ghar\s*par\s*ho\s*kya|ghar\s*pe\s*ho\s*kya|kal\s*milte\s*(?:hain|hai|h)|aaj\s*milte\s*(?:hain|hai|h)|shaam\s*ko\s*mil|khana\s*khaya|khana\s*hua|chai\s*(?:piyo|pe\s*mil)|so\s*gaye\s*kya|personal\s*(?:kaam|baat)|udhar\s*(?:paise|de\s*do|chahiye)|recharge\s*kar\s*do|bank\s*account\s*(?:bhejo|number)|otp\s*bhejo|dawat|party\s*(?:kab|de\s*do)|kya\s*kar\s*rahe\s*ho\s*bhai|free\s*ho\s*kya\s*bhai|station\s*aa\s*jao|gaon\s*aa\s*rahe)\b/i.test(
    clean
  );
}

function checkAndRecordSessionText(chatKey, incomingText, { isWhitelistedStaff = false } = {}) {
  const raw = String(incomingText || "").trim();
  if (!chatKey || !raw) return { duplicate: false };
  // Never block staff # commands or YES/REJECT confirmation codes
  if (isWhitelistedStaff && (/^#/.test(raw) || /^(yes|y|ok|okay|no|n|reject|confirm)\b/i.test(raw))) {
    return { duplicate: false };
  }
  // Never block explicit AI resume or pause commands
  if (/^(?:please\s+|plz\s+|bhai\s+|ji\s+)?(#on|\/on|#resume|#bot|#off|#pause|\/pause|start\s*ai|ai\s*start|resume\s*ai|ai\s*resume|ai\s*on|ai\s*chalu|stop\s*ai|stopai|ai\s*stop|ai\s*off|bot\s*off|ai\s*band|sir\s*se\s*baat)/i.test(raw)) {
    return { duplicate: false };
  }
  const norm = normalizeRepeatTextKey(raw);
  if (!norm) return { duplicate: false };

  const now = Date.now();
  const replyEveryoneSafeMode = liveConfig.replyEveryoneOnlyStopOnCmd !== false;
  const SESSION_TTL_MS = replyEveryoneSafeMode ? 15 * 1000 : 12 * 60 * 60 * 1000;
  let state = sessionUserTextsMap.get(chatKey);
  if (!state || now - state.lastActivityAt > SESSION_TTL_MS) {
    state = { sessionStartedAt: now, lastActivityAt: now, lastNormalized: "", seen: new Map() };
  }

  // In Reply-Everyone safe mode, ONLY block rapid consecutive double-tap repeats within 15s (never lock out real users for hours!)
  if (replyEveryoneSafeMode) {
    if (state.lastNormalized === norm && now - state.lastActivityAt < 15 * 1000) {
      state.lastActivityAt = now;
      sessionUserTextsMap.set(chatKey, state);
      return { duplicate: true, reason: "CONSECUTIVE_REPEAT" };
    }
    state.lastActivityAt = now;
    state.lastNormalized = norm;
    sessionUserTextsMap.set(chatKey, state);
    return { duplicate: false };
  }

  state.lastActivityAt = now;
  if (state.lastNormalized === norm || state.seen.has(norm)) {
    sessionUserTextsMap.set(chatKey, state);
    return { duplicate: true, reason: state.lastNormalized === norm ? "CONSECUTIVE_REPEAT" : "SESSION_REPEAT" };
  }

  state.lastNormalized = norm;
  state.seen.set(norm, now);
  if (state.seen.size > 120) {
    const oldestKey = state.seen.keys().next().value;
    if (oldestKey) state.seen.delete(oldestKey);
  }
  sessionUserTextsMap.set(chatKey, state);
  return { duplicate: false };
}

function isAutomatedWhatsAppBusinessMessage(text) {
  const raw = String(text || "").trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  if (
    lower.includes("thank you for your message") &&
    (lower.includes("unavailable") || lower.includes("respond as soon as possible"))
  ) {
    return true;
  }
  if (lower.includes("we're unavailable right now") || lower.includes("we are unavailable right now")) {
    return true;
  }
  if (
    (lower.includes("admissions open") || lower.includes("हार्दिक स्वागत है")) &&
    (lower.includes("admission helpline") || lower.includes("कार्यालय समय") || lower.includes("apply online"))
  ) {
    return true;
  }
  if (raw.includes("---Life Maker Public School") || raw.includes("---life maker")) {
    return true;
  }
  return false;
}

function hasManualUserContent(msg) {
  const m = msg?.message;
  if (!m) return false;
  if (
    m.reactionMessage ||
    m.protocolMessage ||
    m.senderKeyDistributionMessage ||
    m.messageContextInfo && Object.keys(m).length === 1
  ) {
    return false;
  }
  return Boolean(
    m.conversation ||
      m.extendedTextMessage?.text ||
      m.imageMessage ||
      m.videoMessage ||
      m.documentMessage ||
      m.audioMessage
  );
}

function extractMessageText(msg) {
  const m = msg?.message;
  if (!m) return "";
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage?.caption) return m.imageMessage.caption;
  if (m.videoMessage?.caption) return m.videoMessage.caption;
  if (m.documentMessage?.caption) return m.documentMessage.caption;
  if (m.buttonsResponseMessage?.selectedDisplayText) return m.buttonsResponseMessage.selectedDisplayText;
  if (m.listResponseMessage?.title) return m.listResponseMessage.title;
  if (m.ephemeralMessage?.message) {
    return extractMessageText({ message: m.ephemeralMessage.message });
  }
  if (m.viewOnceMessage?.message) {
    return extractMessageText({ message: m.viewOnceMessage.message });
  }
  if (m.viewOnceMessageV2?.message) {
    return extractMessageText({ message: m.viewOnceMessageV2.message });
  }
  if (m.editedMessage?.message) {
    return extractMessageText({ message: m.editedMessage.message });
  }
  return "";
}

function extractAudioMessage(msg) {
  const m = msg?.message;
  if (!m) return null;
  if (m.audioMessage) return m.audioMessage;
  if (m.ephemeralMessage?.message) return extractAudioMessage({ message: m.ephemeralMessage.message });
  if (m.viewOnceMessage?.message) return extractAudioMessage({ message: m.viewOnceMessage.message });
  if (m.viewOnceMessageV2?.message) return extractAudioMessage({ message: m.viewOnceMessageV2.message });
  return null;
}

function extractImageMessage(msg) {
  const m = msg?.message;
  if (!m) return null;
  if (m.imageMessage) return m.imageMessage;
  if (m.ephemeralMessage?.message) return extractImageMessage({ message: m.ephemeralMessage.message });
  if (m.viewOnceMessage?.message) return extractImageMessage({ message: m.viewOnceMessage.message });
  if (m.viewOnceMessageV2?.message) return extractImageMessage({ message: m.viewOnceMessageV2.message });
  return null;
}

function getIstDateStr(offsetDays = 0) {
  try {
    const d = new Date(Date.now() + offsetDays * 86400000);
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(d);
    const y = parts.find((p) => p.type === "year")?.value || "2026";
    const m = parts.find((p) => p.type === "month")?.value || "01";
    const day = parts.find((p) => p.type === "day")?.value || "01";
    return `${y}-${m}-${day}`;
  } catch {
    return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
  }
}

function extractRealPhone10FromJidOrPn(raw) {
  const str = String(raw || "").trim();
  if (
    !str ||
    str.endsWith("@lid") ||
    str.endsWith("@g.us") ||
    str.endsWith("@broadcast") ||
    str.endsWith("@newsletter")
  ) {
    return "";
  }
  const userPart = str.split("@")[0].split(":")[0];
  const p10 = normalizePhone10(userPart);
  return p10.length === 10 ? p10 : "";
}

function normalizeLidJid(raw) {
  const str = String(raw || "").trim();
  if (!str || !str.endsWith("@lid")) return "";
  return str.replace(/:\d+@lid$/i, "@lid");
}

function rememberLidPhoneMapping(lidJid, phone10) {
  const cleanLid = normalizeLidJid(lidJid);
  const cleanPn = normalizePhone10(phone10);
  if (cleanLid && cleanPn.length === 10) {
    lidToPhoneMap.set(cleanLid, cleanPn);
    if (lidToPhoneMap.size > 2000) {
      const firstKey = lidToPhoneMap.keys().next().value;
      if (firstKey) lidToPhoneMap.delete(firstKey);
    }
  }
}

async function resolveSenderPhone10(sock, msg, chatJid) {
  const directCandidates = [
    msg?.key?.remoteJidAlt,
    msg?.key?.participantAlt,
    msg?.key?.participant,
    chatJid,
  ];
  for (const cand of directCandidates) {
    const p10 = extractRealPhone10FromJidOrPn(cand);
    if (p10.length === 10) {
      if (String(chatJid || "").endsWith("@lid")) {
        rememberLidPhoneMapping(chatJid, p10);
      }
      return p10;
    }
  }

  // Handle newer WhatsApp privacy @lid JIDs via Baileys lidMapping + cache
  if (String(chatJid).endsWith("@lid")) {
    const cleanLid = normalizeLidJid(chatJid);
    const cached = lidToPhoneMap.get(cleanLid);
    if (cached && cached.length === 10) return cached;
    try {
      const mappedPn =
        (await sock?.signalRepository?.lidMapping?.getPNForLID?.(chatJid)) ||
        (cleanLid !== chatJid ? await sock?.signalRepository?.lidMapping?.getPNForLID?.(cleanLid) : "");
      const p10 = extractRealPhone10FromJidOrPn(mappedPn) || normalizePhone10(String(mappedPn || "").split("@")[0].split(":")[0]);
      if (p10.length === 10) {
        rememberLidPhoneMapping(cleanLid, p10);
        return p10;
      }
    } catch {}
  }

  return "";
}

async function resolveCallCallerInfo(sock, call, offerMeta = null) {
  const pnCandidates = [
    call?.callerPn,
    call?.fromPn,
    offerMeta?.callerPn,
    offerMeta?.fromPn,
    call?.chatId,
    offerMeta?.chatId,
    call?.from,
    offerMeta?.from,
  ];
  let resolvedPhone10 = "";
  let resolvedNonLidJid = "";
  for (const cand of pnCandidates) {
    const p10 = extractRealPhone10FromJidOrPn(cand);
    if (p10.length === 10) {
      resolvedPhone10 = p10;
      if (String(cand || "").includes("@")) {
        resolvedNonLidJid = String(cand).replace(/:\d+@/i, "@");
      }
      break;
    }
  }

  const lidCandidate =
    normalizeLidJid(call?.from) ||
    normalizeLidJid(call?.chatId) ||
    normalizeLidJid(offerMeta?.from) ||
    normalizeLidJid(offerMeta?.chatId);

  if (!resolvedPhone10 && lidCandidate) {
    const cached = lidToPhoneMap.get(lidCandidate);
    if (cached && cached.length === 10) {
      resolvedPhone10 = cached;
    }
  }

  if (!resolvedPhone10 && lidCandidate) {
    try {
      const rawLid = String(call?.from || offerMeta?.from || lidCandidate);
      const mappedPn =
        (await sock?.signalRepository?.lidMapping?.getPNForLID?.(rawLid)) ||
        (rawLid !== lidCandidate ? await sock?.signalRepository?.lidMapping?.getPNForLID?.(lidCandidate) : "");
      const mappedStr = String(mappedPn || "").trim();
      const p10 =
        extractRealPhone10FromJidOrPn(mappedStr) ||
        normalizePhone10(mappedStr.split("@")[0].split(":")[0]);
      if (p10.length === 10) {
        resolvedPhone10 = p10;
        rememberLidPhoneMapping(lidCandidate, p10);
      }
    } catch {}
  }

  if (!resolvedPhone10 && lidCandidate) {
    const fupMatch = cachedFollowups.find(
      (f) => f && normalizeLidJid(f.chatJid) === lidCandidate && normalizePhone10(f.phone).length === 10
    );
    if (fupMatch) {
      resolvedPhone10 = normalizePhone10(fupMatch.phone);
      rememberLidPhoneMapping(lidCandidate, resolvedPhone10);
    }
  }

  if (resolvedPhone10 && lidCandidate) {
    rememberLidPhoneMapping(lidCandidate, resolvedPhone10);
  }

  const callerJid =
    resolvedNonLidJid ||
    (resolvedPhone10 ? `91${resolvedPhone10}@s.whatsapp.net` : lidCandidate || String(call?.from || "").trim());

  return {
    phone10: resolvedPhone10,
    lidJid: lidCandidate,
    callerJid,
  };
}

function getIgnoreSet() {
  const raw = Array.isArray(liveConfig.ignorePhones) ? liveConfig.ignorePhones : [];
  return new Set(raw.map(normalizePhone10).filter((p) => p.length === 10));
}

function getSlotOwnerName(slotId = 1) {
  const id = Number(slotId) || 1;
  const cfgSlot = liveConfig.slots?.[id];
  const explicit = String(cfgSlot?.ownerName || "").trim();
  if (explicit) return explicit;
  const label = String(cfgSlot?.label || "").trim();
  const paren = label.match(/\(([^)]+)\)/);
  const parsedFromLabel = paren?.[1]?.split(/[•|]/)[0]?.trim() || "";
  if (parsedFromLabel && !/^reply-only/i.test(parsedFromLabel) && !/^school/i.test(parsedFromLabel) && !/^extra/i.test(parsedFromLabel)) {
    return parsedFromLabel;
  }
  const connectedProfileName = String(slotStates?.[id]?.connectedName || "").trim();
  if (connectedProfileName) return connectedProfileName;
  if (id === 1) return "Nadim Sir";
  if (id === 2) return "Ehsan Sir";
  if (id === 3) return "Shahid Sir";
  if (id === 4) return "Admin";
  return "School Staff";
}

function slotHasAdminPower(slotId = 1) {
  const id = Number(slotId) || 1;
  const cfgSlot = liveConfig.slots?.[id];
  if (cfgSlot && typeof cfgSlot.hasAdminPower === "boolean") {
    return cfgSlot.hasAdminPower;
  }
  return id >= 1 && id <= 4;
}

function getStaffSet() {
  const raw = Array.isArray(liveConfig.staffPhones) ? liveConfig.staffPhones : [];
  const set = new Set(raw.map(normalizePhone10).filter((p) => p.length === 10));
  for (const id of ALL_SLOT_IDS) {
    if (!slotHasAdminPower(id)) continue;
    const cfgPhone = normalizePhone10(liveConfig.slots?.[id]?.phone || "");
    const livePhone = normalizePhone10(slotStates?.[id]?.connectedPhone || "");
    if (cfgPhone.length === 10) set.add(cfgPhone);
    if (livePhone.length === 10) set.add(livePhone);
  }
  return set;
}

function getAllBotSlotPhonesSet() {
  const set = new Set();
  for (const id of ALL_SLOT_IDS) {
    const cfgPhone = normalizePhone10(liveConfig.slots?.[id]?.phone || "");
    const livePhone = normalizePhone10(slotStates?.[id]?.connectedPhone || "");
    if (cfgPhone.length === 10) set.add(cfgPhone);
    if (livePhone.length === 10) set.add(livePhone);
  }
  return set;
}

const staffMenuActiveAt = new Map();

function getSchoolInfoVars() {
  return {
    schoolName: syncedSchoolMeta.name || liveConfig.schoolName || "Life Maker Public School",
    address: syncedSchoolMeta.address || liveConfig.schoolAddress || "Affour, Nagra, Saran",
    contact: syncedSchoolMeta.phone || liveConfig.schoolContact || "9525400122, 9835763641",
    email: String(syncedSchoolMeta.email || "").trim(),
    tagline: String(syncedSchoolMeta.tagline || "").trim(),
    logoUrl: String(syncedSchoolMeta.logoUrl || liveConfig.schoolLogoUrl || "").trim(),
    affiliation: String(syncedSchoolMeta.affiliation || liveConfig.schoolAffiliation || "").trim(),
    principalName: (() => {
      const raw = String(syncedSchoolMeta.principalName || liveConfig.principalName || "").trim();
      return !raw || /^(principal(?:\s*sir)?)$/i.test(raw) ? "Shahid Khan Sir" : raw;
    })(),
    principalSignatureUrl: String(syncedSchoolMeta.principalSignatureUrl || liveConfig.principalSignatureUrl || "").trim(),
    directorName: (() => {
      const raw = String(syncedSchoolMeta.directorName || "").trim();
      return !raw || /^(director(?:\s*sir)?)$/i.test(raw) ? "Ehsan Sir" : raw;
    })(),
    directorSignatureUrl: String(syncedSchoolMeta.directorSignatureUrl || "").trim(),
    managerName: String(syncedSchoolMeta.managerName || "Manager").trim(),
    managerSignatureUrl: String(syncedSchoolMeta.managerSignatureUrl || "").trim(),
    accountantName: String(syncedSchoolMeta.accountantName || "Accounts Officer").trim(),
    accountantSignatureUrl: String(syncedSchoolMeta.accountantSignatureUrl || "").trim(),
    examControllerName: String(syncedSchoolMeta.examControllerName || "Exam Controller").trim(),
    examControllerSignatureUrl: String(syncedSchoolMeta.examControllerSignatureUrl || "").trim(),
    signatureRouting: syncedSchoolMeta.signatureRouting || null,
    strictPublishGate: syncedSchoolMeta.strictPublishGate !== false,
    discountSlabs: Array.isArray(syncedSchoolMeta.discountSlabs) ? syncedSchoolMeta.discountSlabs : null,
    portalUrl: liveConfig.portalUrl || "https://lmps27.vercel.app",
    appDownloadUrl: String(
      liveConfig.appDownloadUrl ||
        syncedSchoolMeta.appDownloadUrl ||
        liveConfig.portalUrl ||
        "https://lmps27.vercel.app"
    ).trim(),
    locationUrl: String(liveConfig.schoolLocationUrl || "").trim(),
  };
}

function buildWebsiteLinks(info = getSchoolInfoVars()) {
  const base = String(info?.portalUrl || "https://lmps27.vercel.app")
    .trim()
    .replace(/\/+$/, "");
  return {
    home: base,
    admission: `${base}/admission`,
    admissionsInfo: `${base}/admissions`,
    fees: `${base}/fees`,
    campus: `${base}/campus`,
    gallery: `${base}/gallery`,
    about: `${base}/about`,
    contact: `${base}/contact`,
    verify: `${base}/verify`,
    login: `${base}/login`,
    app: String(info?.appDownloadUrl || base).trim(),
  };
}

function getPublishedAdmitConfigForStudent(kid) {
  if (!kid) return null;
  const timetables = Array.isArray(syncedExamTimetables) ? syncedExamTimetables : [];
  const kClassId = String(kid.classId || "").trim().toLowerCase();
  const kClassName = normalizeClassToken(kid.className || "");
  const matched = timetables.find((t) => {
    if (!t || t.published !== true) return false;
    const hasRows = (Array.isArray(t.timetable) && t.timetable.length > 0) || (Array.isArray(t.subjects) && t.subjects.length > 0);
    if (!hasRows) return false;
    const tId = String(t.classId || "").trim().toLowerCase();
    const tName = normalizeClassToken(t.className || "");
    return (kClassId && tId && kClassId === tId) || (kClassName && tName && kClassName === tName);
  });
  if (matched) return matched;
  if (kid.admitCardPublished === true && kid.upcomingExamSchedule) {
    return {
      examName: kid.admitCardExamName || "Examination",
      className: kid.className || "",
      published: true,
      timetable: [],
      subjects: [kid.upcomingExamSchedule],
    };
  }
  return null;
}

function isMarksheetPublishedForStudent(kid) {
  if (!kid) return false;
  if (kid.marksheetPublished === false) return false;
  const hasMarks =
    (Array.isArray(kid.structuredExamResults) && kid.structuredExamResults.length > 0) ||
    (Array.isArray(kid.allExamResults) && kid.allExamResults.length > 0) ||
    Boolean(kid.latestExamResult);
  if (!hasMarks) return false;
  if (kid.marksheetPublished === true) return true;
  return syncedSchoolMeta?.strictPublishGate === false;
}

function isParentOrStudentAppLoggedIn(parentMatch, phone10 = "", studentId = "") {
  if (parentMatch) {
    if (parentMatch.hasNstaAppLoggedIn === true) return true;
    if (Array.isArray(parentMatch.students) && parentMatch.students.some((s) => s?.nstaAppLoggedIn === true)) {
      return true;
    }
  }
  const p10 = normalizePhone10(phone10);
  if (p10 && parentDirectory?.[p10]) {
    const dirEntry = parentDirectory[p10];
    if (dirEntry.hasNstaAppLoggedIn === true) return true;
    if (Array.isArray(dirEntry.students) && dirEntry.students.some((s) => s?.nstaAppLoggedIn === true)) {
      return true;
    }
  }
  if (studentId && Array.isArray(studentSearchIndex)) {
    const hit = studentSearchIndex.find((x) => x?.student?.id === studentId);
    if (hit?.student?.nstaAppLoggedIn === true) return true;
  }
  return false;
}

// ── SAFE 24-HOUR AUTO FOLLOW-UP ENGINE (ANTI-BAN BAILEYS GUARDED) ────────────
function getIstMinutesOfDay() {
  try {
    const parts = new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "numeric",
      minute: "numeric",
      hour12: false,
    }).formatToParts(new Date());
    const h = Number(parts.find((p) => p.type === "hour")?.value || 0) % 24;
    const m = Number(parts.find((p) => p.type === "minute")?.value || 0);
    return h * 60 + m;
  } catch {
    const d = new Date(Date.now() + 330 * 60000);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  }
}

function isWithinSafeFollowupWindow() {
  // Strictly send only between 9:30 AM (570m) and 7:30 PM (1170m) IST
  const mins = getIstMinutesOfDay();
  return mins >= 570 && mins <= 1170;
}

async function flushFollowupsToSupabase() {
  if (!supabase || !SCHOOL_ID) return;
  try {
    const followupsPath = `schools/${SCHOOL_ID}/whatsapp_bot_followups/main`;
    await supabase.from("kv_documents").upsert(
      {
        path: followupsPath,
        collection_path: `schools/${SCHOOL_ID}/whatsapp_bot_followups`,
        doc_id: "main",
        school_id: SCHOOL_ID,
        data: {
          id: "main",
          schoolId: SCHOOL_ID,
          followups: cachedFollowups.slice(0, 250),
          updatedAt: new Date().toISOString(),
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "path" }
    );
  } catch (err) {
    console.warn("[Bot] Followups persist warning:", err?.message || err);
  }
}

function scheduleFollowupsFlush(immediate = false) {
  if (immediate) {
    if (followupFlushTimer) {
      clearTimeout(followupFlushTimer);
      followupFlushTimer = null;
    }
    void flushFollowupsToSupabase();
    return;
  }
  if (followupFlushTimer) clearTimeout(followupFlushTimer);
  followupFlushTimer = setTimeout(() => {
    followupFlushTimer = null;
    void flushFollowupsToSupabase();
  }, 1500);
}

function findFollowupRecord(chatKey, phone10) {
  return cachedFollowups.find(
    (f) => f && ((chatKey && f.chatKey === chatKey) || (phone10 && phone10.length === 10 && f.phone === phone10))
  );
}

function hasRecentSentFollowup(chatKey, phone10) {
  const existing = findFollowupRecord(chatKey, phone10);
  if (!existing || !existing.followupSentAt) return null;
  if (Date.now() - Number(existing.followupSentAt) <= 7 * 86400000) return existing;
  return null;
}

function recordInboundForSafe24hFollowup({
  slotId,
  chatKey,
  chatJid,
  phone10,
  senderName,
  senderType,
  incomingText,
}) {
  if (!chatKey || (!phone10 && !chatJid)) return false;
  if (senderType === "STAFF") return false;
  if (phone10 && (getIgnoreSet().has(phone10) || getStaffSet().has(phone10))) return false;

  const existing = findFollowupRecord(chatKey, phone10);
  const now = Date.now();
  const cleanTopic = String(incomingText || "").replace(/\s+/g, " ").trim().slice(0, 140);

  if (existing) {
    existing.lastInboundAt = now;
    if (chatJid && (!existing.chatJid || !String(chatJid).endsWith("@lid"))) {
      existing.chatJid = chatJid;
    }
    if (senderName) existing.senderName = senderName;
    if (senderType) existing.senderType = senderType;
    if (cleanTopic) existing.lastTopic = cleanTopic;

    // Rule 2 (Anti-Ban): Never schedule a 2nd follow-up for a chat that already got one
    if (Number(existing.followupSentAt || 0) > 0) {
      if (existing.followupStatus === "SENT" && !existing.followupReplied) {
        existing.followupReplied = true;
        existing.followupStatus = "REPLIED";
        existing.lastReplyAt = new Date(now).toISOString();
        scheduleFollowupsFlush(false);
        return true;
      }
      scheduleFollowupsFlush(false);
      return false;
    }

    // If skipped by human previously, leave as SKIPPED_HUMAN (unless freshly queued? Keep anti-ban strict: do not re-queue)
    scheduleFollowupsFlush(false);
    return false;
  }

  const newEntry = {
    id: `fup_${now}_${Math.random().toString(36).slice(2, 6)}`,
    slotId,
    chatKey,
    chatJid: chatJid || (phone10 ? `91${phone10}@s.whatsapp.net` : ""),
    phone: phone10 || "",
    senderName: senderName || "",
    senderType: senderType || "VISITOR",
    lastTopic: cleanTopic || "School Enquiry",
    lastInboundAt: now,
    followupSentAt: 0,
    followupStatus: "PENDING",
    followupReplied: false,
    createdAt: new Date(now).toISOString(),
  };
  cachedFollowups = [newEntry, ...cachedFollowups].slice(0, 250);
  scheduleFollowupsFlush(false);
  return false;
}

function markFollowupSkippedByHuman(chatKey, phone10) {
  const existing = findFollowupRecord(chatKey, phone10);
  if (existing && Number(existing.followupSentAt || 0) === 0 && existing.followupStatus === "PENDING") {
    existing.followupStatus = "SKIPPED_HUMAN";
    existing.skippedReason = "Human reply or pause";
    scheduleFollowupsFlush(false);
  }
}

function appendAiSignature(text) {
  const base = String(text || "").trim();
  if (!base) return "";
  if (liveConfig.aiSignatureEnabled === false) return base;
  const sig = String(liveConfig.aiSignatureText || "✨ _Message generated by NSTA AI_").trim();
  if (!sig) return base;
  if (base.toLowerCase().includes(sig.toLowerCase())) return base;
  return `${base}\n\n${sig}`;
}

function buildSafe24hFollowupMessage(entry) {
  const info = getSchoolInfoVars();
  const greet = getIstGreeting();
  const namePart = entry?.senderName ? ` *${entry.senderName}* ji` : " ji";
  const locLine = info.locationUrl
    ? `\n2️⃣ Kya aapko *${info.schoolName}* ki *Google Map Location* chahiye? (${info.locationUrl})`
    : `\n2️⃣ Kya aapko *${info.schoolName}* ka *Pata / Google Map Location* chahiye?`;

  return appendAiSignature(
    `${greet}${namePart}! 🙏 *${info.schoolName}* se ek chhota sa follow-up hai.\n\n` +
      `Kal aapne school ke baare me jankari li thi. Bas ye jaanna tha:\n` +
      `1️⃣ Kya aapki *Sir / School Office* se baat ya mulaqat ho payi?` +
      `${locLine}\n` +
      `3️⃣ Kya admission, fees ya kisi baat me koi *pareshani ya sawal* hai?\n\n` +
      `Agar abhi aap school nahi ja paye hain ya koi dikkat hai, to bas yahin likh kar bata dein — main aapki turant madad karunga! 😊`
  );
}

async function runSafe24hFollowupWorker() {
  if (followupWorkerRunning) return;
  if (!liveConfig.enabled || liveConfig.autoFollowup24hEnabled === false) return;
  if (!isWithinSafeFollowupWindow()) return;

  const todayIst = getIstDateStr(0);
  if (followupDailyTracker.dateStr !== todayIst) {
    followupDailyTracker = { dateStr: todayIst, count: 0 };
  }
  if (followupDailyTracker.count >= MAX_DAILY_AUTO_FOLLOWUPS) return;

  followupWorkerRunning = true;
  try {
    const now = Date.now();
    const minAgeMs = 24 * 60 * 60 * 1000;
    const ignores = getIgnoreSet();
    const staffs = getStaffSet();

    // Pick at most ONE eligible oldest pending chat per 5-minute tick
    const candidates = cachedFollowups
      .filter((f) => {
        if (!f || f.followupStatus !== "PENDING") return false;
        if (Number(f.followupSentAt || 0) > 0) return false;
        if (f.senderType === "STAFF") return false;
        if (f.phone && (ignores.has(f.phone) || staffs.has(f.phone))) return false;
        if (!f.lastInboundAt || now - Number(f.lastInboundAt) < minAgeMs) return false;
        if (now < (humanPausedUntil.get(f.chatKey) || 0)) return false;
        const slot = slotStates[f.slotId];
        if (!slot || slot.status !== "CONNECTED" || !slot.sock) return false;
        return Boolean(f.chatJid || (f.phone && f.phone.length === 10));
      })
      .sort((a, b) => Number(a.lastInboundAt) - Number(b.lastInboundAt));

    const candidate = candidates[0];
    if (!candidate) return;

    // Anti-Ban Rule 3: Randomized human gap (35s - 85s) before sending
    const jitterMs = 35000 + Math.floor(Math.random() * 50000);
    await new Promise((r) => setTimeout(r, jitterMs));

    // Re-check all safety guards after random wait
    if (!liveConfig.enabled || liveConfig.autoFollowup24hEnabled === false) return;
    if (!isWithinSafeFollowupWindow()) return;
    if (Date.now() < (humanPausedUntil.get(candidate.chatKey) || 0)) return;
    if (candidate.followupStatus !== "PENDING" || Number(candidate.followupSentAt || 0) > 0) return;

    const st = slotStates[candidate.slotId];
    if (!st || st.status !== "CONNECTED" || !st.sock) return;

    const targetJid =
      candidate.chatJid && !String(candidate.chatJid).endsWith("@lid")
        ? candidate.chatJid
        : candidate.phone && candidate.phone.length === 10
        ? `91${candidate.phone}@s.whatsapp.net`
        : candidate.chatJid;
    if (!targetJid) return;

    const msgText = buildSafe24hFollowupMessage(candidate);
    try {
      await st.sock.sendPresenceUpdate("composing", targetJid);
    } catch {}
    await new Promise((r) => setTimeout(r, 900));
    try {
      await st.sock.sendPresenceUpdate("paused", targetJid);
    } catch {}

    const sentMsg = await st.sock.sendMessage(targetJid, { text: msgText });
    if (sentMsg?.key?.id) {
      botSentMessageIds.add(sentMsg.key.id);
      setTimeout(() => botSentMessageIds.delete(sentMsg.key.id), 5 * 60 * 1000);
      candidate.followupWaMessageId = sentMsg.key.id;
    }

    const sentNow = Date.now();
    candidate.followupSentAt = sentNow;
    candidate.followupStatus = "SENT";
    candidate.followupSentIso = new Date(sentNow).toISOString();
    followupDailyTracker.count += 1;

    lastBotReplyAt.set(candidate.chatKey, sentNow);
    const prevHist = chatHistoryMap.get(candidate.chatKey) || [];
    chatHistoryMap.set(
      candidate.chatKey,
      [...prevHist, { role: "bot", text: msgText, at: sentNow }].slice(-10)
    );

    st.repliedCount += 1;
    recordDebugEvent(candidate.slotId, "AUTO_FOLLOWUP_24H_SENT", {
      phone: candidate.phone || "",
      dailyCount: followupDailyTracker.count,
    });
    recordChatLog({
      slotId: candidate.slotId,
      phone: candidate.phone,
      senderName: candidate.senderName,
      senderType: candidate.senderType || "VISITOR",
      queryType: "FOLLOWUP_24H",
      incomingText: `[24h Auto Follow-Up] Topic: ${candidate.lastTopic || "School Enquiry"}`,
      replyPreview: msgText,
      needsFollowup: true,
    });
    scheduleFollowupsFlush(true);
  } catch (err) {
    console.warn("[Bot] 24h Safe Follow-Up worker warning:", err?.message || err);
  } finally {
    followupWorkerRunning = false;
  }
}

// ── SAFE BACKGROUND OUTBOX DRIP WORKER (PDF DEMAND SLIPS, RECEIPTS, ATTENDANCE) ─
function isWithinOutboxWindow(priority = 5, sendImmediately = false) {
  if (priority === 1 && sendImmediately) {
    return true;
  }
  const mins = getIstMinutesOfDay();
  if (priority === 1) {
    // Urgent 1-to-1 Paid Receipts allowed 7:00 AM - 9:30 PM IST
    return mins >= 420 && mins <= 1290;
  }
  const startMin = Number(liveConfig.outboxStartMinutes) > 0 ? Number(liveConfig.outboxStartMinutes) : 510;
  const endMin = Number(liveConfig.outboxEndMinutes) > 0 ? Number(liveConfig.outboxEndMinutes) : 1170;
  return mins >= startMin && mins <= endMin;
}

function getAllowedFeeSlipPhoneSet() {
  const configured =
    Array.isArray(liveConfig.allowedOutboxPhones) && liveConfig.allowedOutboxPhones.length > 0
      ? liveConfig.allowedOutboxPhones
      : DEFAULT_SAFE_FEE_SLIP_PHONES;
  return new Set(configured.map((p) => normalizePhone10(p)).filter((p) => p.length === 10));
}

function getSlotDailySentCount(slotId) {
  const todayIst = getIstDateStr(0);
  if (slotDailyOutboxCounts.dateStr !== todayIst) {
    slotDailyOutboxCounts = { dateStr: todayIst, counts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } };
  }
  return Number(slotDailyOutboxCounts.counts[slotId] || 0);
}

function pickOutboundSlot(priority = 5) {
  const allowedPhones = getAllowedFeeSlipPhoneSet();
  const primarySchoolPhone = normalizePhone10(
    liveConfig.primarySchoolOutboxPhone || DEDICATED_SCHOOL_OUTBOX_PHONE
  );
  const schoolDailyCap = Math.max(20, Number(liveConfig.primarySchoolDailyCap || 85));
  const personalDailyCap = Math.max(10, Number(liveConfig.outboxPerSlotDailyCap || 35));
  const isBulkOrScheduled = Number(priority || 5) > 1;

  const connected = ALL_SLOT_IDS.map((id) => slotStates[id]).filter(
    (st) => st && st.status === "CONNECTED" && st.sock
  );
  if (connected.length === 0) return null;

  // Enforce strict 3-number whitelist (Slots 4 & 5 remain 100% Reply-Only)
  const approvedConnected = connected.filter((st) => {
    const p10 = normalizePhone10(st.connectedPhone || liveConfig.slots?.[st.slotId]?.phone || "");
    return p10.length === 10 && allowedPhones.has(p10);
  });

  const getSlotCapAndWeight = (st) => {
    const p10 = normalizePhone10(st.connectedPhone || liveConfig.slots?.[st.slotId]?.phone || "");
    const sent = getSlotDailySentCount(st.slotId);
    const isDedicatedSchoolSim = Boolean(primarySchoolPhone && p10 === primarySchoolPhone);
    const cap = isDedicatedSchoolSim ? schoolDailyCap : personalDailyCap;
    // Dedicated School SIM (9835763641) gets 0.42x load weight so it handles ~60-65% of fee slips naturally
    const weightedLoad = isDedicatedSchoolSim ? sent * 0.42 : sent * 1.0;
    return { sent, cap, weightedLoad };
  };

  if (isBulkOrScheduled) {
    const eligible = approvedConnected.filter((st) => {
      const { sent, cap } = getSlotCapAndWeight(st);
      return sent < cap;
    });
    if (eligible.length === 0) return null;
    eligible.sort((a, b) => getSlotCapAndWeight(a).weightedLoad - getSlotCapAndWeight(b).weightedLoad);
    return eligible[0];
  }

  // Urgent 1-to-1 Paid Receipt: prefer dedicated school SIM / approved slots first
  if (approvedConnected.length > 0) {
    approvedConnected.sort(
      (a, b) => getSlotCapAndWeight(a).weightedLoad - getSlotCapAndWeight(b).weightedLoad
    );
    return approvedConnected[0];
  }

  const prefId = Number(liveConfig.outboundSlotId || 3);
  if (prefId >= 1 && prefId <= MAX_SLOTS) {
    const pref = slotStates[prefId];
    if (pref && pref.status === "CONNECTED" && pref.sock) return pref;
  }
  for (let id = 2; id <= MAX_SLOTS; id += 1) {
    const st = slotStates[id];
    if (st && st.status === "CONNECTED" && st.sock) return st;
  }
  return connected[0] || null;
}

async function fetchLatestPaidMapFromSupabase() {
  if (!supabase || !SCHOOL_ID) return cachedPaidMap;
  try {
    const { data } = await supabase
      .from("kv_documents")
      .select("data")
      .eq("path", `schools/${SCHOOL_ID}/whatsapp_bot_paid/main`)
      .maybeSingle();
    if (data?.data?.paidMap && typeof data.data.paidMap === "object") {
      cachedPaidMap = data.data.paidMap;
    }
  } catch {}
  return cachedPaidMap;
}

function isStudentPaidLive(studentId, month, itemCreatedAt) {
  if (!studentId) return { paid: false, reason: "" };
  const exactKey = month ? `${studentId}__${month}` : "";
  const exact = exactKey ? cachedPaidMap[exactKey] : null;
  if (exact && Number(exact.remainingBalance ?? 0) <= 0) {
    return { paid: true, reason: `Live Paid (${exact.receiptNo || month || "Cleared"})` };
  }
  const latest = cachedPaidMap[`${studentId}__latest`];
  if (latest && Number(latest.remainingBalance ?? 0) <= 0) {
    if (!itemCreatedAt || String(latest.paidAt || "") >= String(itemCreatedAt)) {
      return { paid: true, reason: `Paid Recently (${latest.receiptNo || latest.month || "Cleared"})` };
    }
  }
  // Also cross-check syncedStudentLookup numeric pendingDueAmount
  const dirMatch = Array.isArray(syncedStudentLookup)
    ? syncedStudentLookup.find((s) => s && s.id === studentId)
    : null;
  if (dirMatch) {
    if (typeof dirMatch.pendingDueAmount === "number" && dirMatch.pendingDueAmount <= 0) {
      return { paid: true, reason: "Zero Pending Balance (Synced App)" };
    }
    if (typeof dirMatch.feeStatus === "string" && /all clear|paid ✓|fee clear/i.test(dirMatch.feeStatus)) {
      return { paid: true, reason: "Fee Clear in App Directory" };
    }
  }
  return { paid: false, reason: "" };
}

function rebuildOutboxMessageIndex() {
  outboxMessageIdIndex.clear();
  const items = Array.isArray(cachedOutboxDoc?.items) ? cachedOutboxDoc.items : [];
  for (const item of items) {
    if (item?.waMessageId && item?.id) {
      outboxMessageIdIndex.set(item.waMessageId, item.id);
    }
  }
}

async function flushOutboxDocToSupabase() {
  if (!supabase || !SCHOOL_ID || !cachedOutboxDoc) return;
  if (outboxFlushTimer) {
    clearTimeout(outboxFlushTimer);
    outboxFlushTimer = null;
  }
  outboxFlushDirty = false;
  try {
    const outboxPath = `schools/${SCHOOL_ID}/whatsapp_bot_outbox/main`;
    cachedOutboxDoc.updatedAt = new Date().toISOString();
    await supabase.from("kv_documents").upsert(
      {
        path: outboxPath,
        collection_path: `schools/${SCHOOL_ID}/whatsapp_bot_outbox`,
        doc_id: "main",
        school_id: SCHOOL_ID,
        data: cachedOutboxDoc,
        updated_at: cachedOutboxDoc.updatedAt,
      },
      { onConflict: "path" }
    );
  } catch (err) {
    outboxFlushDirty = true;
    console.warn("[Bot] Outbox persist warning:", err?.message || err);
  }
}

function scheduleOutboxFlush(delayMs = 2500) {
  outboxFlushDirty = true;
  if (outboxFlushTimer) clearTimeout(outboxFlushTimer);
  outboxFlushTimer = setTimeout(() => {
    outboxFlushTimer = null;
    void flushOutboxDocToSupabase();
  }, delayMs);
}

function isValidPdfBuffer(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length >= 1200 &&
    buf.subarray(0, 5).toString("ascii") === "%PDF-"
  );
}

// ── SUPABASE STORAGE PDF FETCH & AUTO-CLEANUP ─────────────────────────────────
async function downloadOutboxPdfFromStorage(item) {
  if (!item) return null;
  if (supabase && item.pdfStoragePath && !item.storageCleanedAt) {
    const bucket = String(item.pdfStorageBucket || "whatsapp-slips").trim();
    const cleanPath = String(item.pdfStoragePath).trim().replace(/^\/+/, "");
    if (bucket && cleanPath) {
      try {
        const { data, error } = await supabase.storage.from(bucket).download(cleanPath);
        if (!error && data) {
          const ab = await data.arrayBuffer();
          const buf = ab ? Buffer.from(ab) : null;
          if (isValidPdfBuffer(buf)) {
            return buf;
          }
          console.warn(`[Bot] Storage PDF rejected (size=${buf?.length || 0}); falling back to pdfkit.`);
        }
      } catch (err) {
        console.warn("[Bot] Storage PDF download fallback to pdfkit:", err?.message || err);
      }
    }
  }
  if (item.pdfUrl && /^https?:\/\//i.test(String(item.pdfUrl))) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(String(item.pdfUrl), { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) {
        const ab = await res.arrayBuffer();
        const buf = ab ? Buffer.from(ab) : null;
        if (isValidPdfBuffer(buf)) {
          return buf;
        }
        console.warn(`[Bot] pdfUrl payload rejected (size=${buf?.length || 0}); falling back to pdfkit.`);
      }
    } catch (err) {
      console.warn("[Bot] pdfUrl download fallback to pdfkit:", err?.message || err);
    }
  }
  return null;
}

async function cleanupOutboxStorageFile(item) {
  if (!supabase || !item?.pdfStoragePath || item.storageCleanedAt) return false;
  const bucket = String(item.pdfStorageBucket || "whatsapp-slips").trim();
  const cleanPath = String(item.pdfStoragePath).trim().replace(/^\/+/, "");
  if (!bucket || !cleanPath) return false;

  // Never remove if another active PENDING item still references the exact same Storage object
  const items = Array.isArray(cachedOutboxDoc?.items) ? cachedOutboxDoc.items : [];
  const stillReferencedByPending = items.some(
    (other) =>
      other &&
      other.id !== item.id &&
      other.status === "PENDING" &&
      String(other.pdfStorageBucket || "whatsapp-slips").trim() === bucket &&
      String(other.pdfStoragePath || "").trim().replace(/^\/+/, "") === cleanPath
  );
  if (stillReferencedByPending) return false;

  try {
    const { error } = await supabase.storage.from(bucket).remove([cleanPath]);
    if (error) {
      console.warn("[Bot] Storage cleanup error:", error?.message || error);
      return false;
    }
    item.storageCleanedAt = new Date().toISOString();
    recordDebugEvent(0, "OUTBOX_STORAGE_CLEANED", { path: cleanPath.slice(-40) });
    return true;
  } catch (err) {
    console.warn("[Bot] Storage cleanup exception:", err?.message || err);
    return false;
  }
}

let lastBucketPurgeAt = 0;

async function cleanupStaleTempStoragePdfs(force = false) {
  if (!supabase || !SCHOOL_ID) return 0;
  const nowMs = Date.now();
  if (!force && nowMs - lastBucketPurgeAt < 4 * 60 * 1000) return 0;
  lastBucketPurgeAt = nowMs;

  const tenMinsMs = 10 * 60 * 1000;
  const activePendingPaths = new Set(
    (Array.isArray(cachedOutboxDoc?.items) ? cachedOutboxDoc.items : [])
      .filter((i) => i && i.status === "PENDING" && i.pdfStoragePath)
      .map((i) => String(i.pdfStoragePath).trim().replace(/^\/+/, ""))
  );

  let removedCount = 0;
  for (const folder of [`on_demand/${SCHOOL_ID}`, `outbox/${SCHOOL_ID}`]) {
    try {
      const { data: files, error } = await supabase.storage
        .from("whatsapp-slips")
        .list(folder, { limit: 100 });
      if (error || !Array.isArray(files) || files.length === 0) continue;

      const toDelete = [];
      for (const f of files) {
        if (!f?.name || f.id === null) continue;
        const fullPath = `${folder}/${f.name}`;
        if (activePendingPaths.has(fullPath)) continue;
        const tsMs = Date.parse(f.updated_at || f.created_at || "");
        const isExpired = Number.isFinite(tsMs) ? nowMs - tsMs >= tenMinsMs : true;
        if (isExpired) toDelete.push(fullPath);
      }
      for (let i = 0; i < toDelete.length; i += 50) {
        const chunk = toDelete.slice(i, i + 50);
        const { error: remErr } = await supabase.storage.from("whatsapp-slips").remove(chunk);
        if (!remErr) removedCount += chunk.length;
      }
    } catch {}
  }
  if (removedCount > 0) {
    console.log(`[Bot] Auto-purged ${removedCount} temp PDF(s) >10 min old from whatsapp-slips.`);
  }
  return removedCount;
}

async function sweepOrphanedOutboxStorageFiles() {
  if (!supabase || !Array.isArray(cachedOutboxDoc?.items)) return;
  const nowMs = Date.now();
  const tenMinsMs = 10 * 60 * 1000;
  let cleanedAny = false;
  for (const item of cachedOutboxDoc.items) {
    if (!item?.pdfStoragePath || item.storageCleanedAt) continue;
    const isTerminal =
      item.status === "SENT" ||
      item.status === "SKIPPED_ALREADY_PAID" ||
      item.status === "SKIPPED_NO_PHONE" ||
      item.status === "CANCELLED";
    const isStaleTemp =
      nowMs - new Date(item.updatedAt || item.createdAt || 0).getTime() > tenMinsMs &&
      item.status !== "PENDING";
    if (isTerminal || isStaleTemp) {
      const ok = await cleanupOutboxStorageFile(item);
      if (ok) cleanedAny = true;
    }
  }
  if (cleanedAny) {
    scheduleOutboxFlush(1500);
  }
  await cleanupStaleTempStoragePdfs(false);
}

/**
 * Zero-bloat On-Demand Trigger Bridge:
 * Requests the currently open SCHOOL+ App to render THAT single student's exact Official App PDF
 * temporarily to Supabase Storage, downloads it within <=15s, and returns a cleanup() callback
 * that deletes the file from Supabase right after WhatsApp delivery.
 */
async function tryFetchOfficialAppDocumentPdf({ kid, docType, phone10 = "", maxWaitMs = 4000 }) {
  if (!supabase || !SCHOOL_ID || !kid?.id || !docType) return null;
  const reqDocPath = `schools/${SCHOOL_ID}/whatsapp_doc_requests/main`;
  const collectionPath = `schools/${SCHOOL_ID}/whatsapp_doc_requests`;
  const requestId = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();
  const tenMinsMs = 10 * 60 * 1000;

  const readReqs = async () => {
    const { data } = await supabase
      .from("kv_documents")
      .select("data")
      .eq("path", reqDocPath)
      .maybeSingle();
    return Array.isArray(data?.data?.requests) ? data.data.requests : [];
  };

  const writeReqs = async (requestsList) => {
    const clean = requestsList
      .filter((r) => r && Date.now() - Date.parse(r.createdAt || "") < tenMinsMs)
      .slice(-16);
    await supabase.from("kv_documents").upsert(
      {
        path: reqDocPath,
        collection_path: collectionPath,
        doc_id: "main",
        school_id: SCHOOL_ID,
        data: {
          id: "main",
          schoolId: SCHOOL_ID,
          requests: clean,
          updatedAt: new Date().toISOString(),
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "path" }
    );
  };

  try {
    const existing = await readReqs();
    await writeReqs([
      ...existing,
      {
        requestId,
        studentId: kid.id,
        studentName: kid.name || "Student",
        className: kid.className || "",
        admissionNo: kid.admissionNo || "",
        docType,
        phone10,
        status: "PENDING",
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ]);

    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1100));
      const latest = await readReqs();
      const found = latest.find((r) => r && r.requestId === requestId);
      if (!found) continue;
      if (found.status === "ERROR") {
        console.warn(`[Bot][Bridge] App returned error for ${docType} (${kid.name}): ${found.error || "unknown"}`);
        return null;
      }
      if (found.status === "READY" && found.pdfStoragePath) {
        const bucket = String(found.pdfStorageBucket || "whatsapp-slips").trim();
        const cleanPath = String(found.pdfStoragePath).trim().replace(/^\/+/, "");
        const { data: blobData, error: dlErr } = await supabase.storage.from(bucket).download(cleanPath);
        if (dlErr || !blobData) {
          console.warn(`[Bot][Bridge] Download failed for ${cleanPath}: ${dlErr?.message || "no data"}`);
          return null;
        }
        const ab = await blobData.arrayBuffer();
        const pdfBuf = ab ? Buffer.from(ab) : null;
        if (!isValidPdfBuffer(pdfBuf)) {
          console.warn(`[Bot][Bridge] Downloaded PDF invalid (${pdfBuf?.length || 0} bytes); falling back.`);
          await supabase.storage.from(bucket).remove([cleanPath]).catch(() => {});
          return null;
        }
        return {
          pdfBuf,
          fileName: String(found.fileName || "").trim() || null,
          cleanup: async () => {
            try {
              const cur = await readReqs();
              await writeReqs(
                cur.map((r) =>
                  r.requestId === requestId ? { ...r, status: "SENT", updatedAt: new Date().toISOString() } : r
                )
              );
            } catch {}
            try {
              await supabase.storage.from(bucket).remove([cleanPath]);
            } catch {}
          },
        };
      }
    }

    // Timeout after maxWaitMs (App closed/offline) -> mark FALLBACK so stale PENDING doesn't linger
    try {
      const cur = await readReqs();
      await writeReqs(
        cur.map((r) =>
          r.requestId === requestId ? { ...r, status: "FALLBACK", updatedAt: new Date().toISOString() } : r
        )
      );
    } catch {}
  } catch (err) {
    console.warn("[Bot][Bridge] On-demand trigger fallback:", err?.message || err);
  }
  return null;
}

// ── BAILEYS DELIVERED / BLUE-TICK (READ) TRACKING ─────────────────────────────
const BAILEYS_STATUS_LABELS = {
  2: "SENT",
  3: "DELIVERED",
  4: "READ",
  5: "PLAYED",
};

function handleBaileysMessageStatusUpdates(slotId, updates) {
  if (!Array.isArray(updates) || updates.length === 0) return;
  const items = Array.isArray(cachedOutboxDoc?.items) ? cachedOutboxDoc.items : [];
  let touchedOutbox = false;
  let touchedFollowup = false;
  const nowIso = new Date().toISOString();

  for (const upd of updates) {
    if (!upd?.key?.id) continue;
    // Only track outbound messages sent by our connected WhatsApp slot
    if (upd.key.fromMe === false) continue;

    const rawStatus = Number(upd?.update?.status);
    if (!Number.isFinite(rawStatus) || rawStatus < 2 || rawStatus > 5) continue;
    const label = BAILEYS_STATUS_LABELS[rawStatus] || "SENT";
    const msgId = upd.key.id;

    // 1. Match Outbox Item by saved waMessageId
    let outboxItem = null;
    const mappedId = outboxMessageIdIndex.get(msgId);
    if (mappedId) {
      outboxItem = items.find((i) => i && i.id === mappedId) || null;
    }
    if (!outboxItem) {
      outboxItem = items.find((i) => i && i.waMessageId === msgId) || null;
      if (outboxItem) outboxMessageIdIndex.set(msgId, outboxItem.id);
    }

    if (outboxItem) {
      const prevCode = Number(outboxItem.deliveryStatusCode || (outboxItem.status === "SENT" ? 2 : 0));
      if (rawStatus > prevCode) {
        outboxItem.deliveryStatusCode = rawStatus;
        outboxItem.deliveryStatus = label;
        outboxItem.updatedAt = nowIso;
        if (rawStatus >= 3 && !outboxItem.deliveredAt) outboxItem.deliveredAt = nowIso;
        if (rawStatus >= 4 && !outboxItem.readAt) outboxItem.readAt = nowIso;
        touchedOutbox = true;
        recordDebugEvent(slotId, "OUTBOX_TICK_UPDATE", {
          status: label,
          phone: outboxItem.phone10 || "",
        });
      }
    }

    // 2. Also track 24h Auto Follow-Up delivery/read status if matched
    const fup = cachedFollowups.find((f) => f && f.followupWaMessageId === msgId);
    if (fup && rawStatus > Number(fup.followupDeliveryCode || 0)) {
      fup.followupDeliveryCode = rawStatus;
      fup.followupDeliveryStatus = label;
      if (rawStatus >= 3 && !fup.followupDeliveredAt) fup.followupDeliveredAt = nowIso;
      if (rawStatus >= 4 && !fup.followupReadAt) fup.followupReadAt = nowIso;
      touchedFollowup = true;
    }
  }

  if (touchedOutbox) scheduleOutboxFlush(2500);
  if (touchedFollowup) scheduleFollowupsFlush(false);
}

// ── IST PROMISE DATE PARSER (5 TARIKH ROLL-FORWARD + NEXT WEEK REVIEW) ───────
function getIstDateParts(baseDate = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
    }).formatToParts(baseDate);
    const year = Number(parts.find((p) => p.type === "year")?.value || 2026);
    const month = Number(parts.find((p) => p.type === "month")?.value || 1);
    const day = Number(parts.find((p) => p.type === "day")?.value || 1);
    const weekdayName = parts.find((p) => p.type === "weekday")?.value || "Mon";
    const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const weekdayIdx = weekdayMap[weekdayName] ?? 1;
    const ymd = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return { year, month, day, weekdayName, weekdayIdx, ymd };
  } catch {
    const iso = new Date().toISOString().slice(0, 10);
    const [year, month, day] = iso.split("-").map(Number);
    return { year, month, day, weekdayName: "Mon", weekdayIdx: 1, ymd: iso };
  }
}

function normalizeDevanagariDigits(text) {
  const dev = "०१२३४५६७८९";
  return String(text || "").replace(/[०-९]/g, (ch) => String(dev.indexOf(ch)));
}

function makeSafeIstYmd(year, month1to12, day1to31) {
  const m = Math.min(12, Math.max(1, Number(month1to12)));
  const maxDays = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const d = Math.min(maxDays, Math.max(1, Number(day1to31)));
  return `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function addDaysToIstYmd(ymd, deltaDays) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + Number(deltaDays || 0)));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(
    dt.getUTCDate()
  ).padStart(2, "0")}`;
}

function parseDeterministicPromiseDate(rawText) {
  const text = normalizeDevanagariDigits(rawText).toLowerCase().replace(/\s+/g, " ").trim();
  if (!text) return null;
  const ist = getIstDateParts();

  // 1. Explicit YYYY-MM-DD
  const isoMatch = text.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    const ymd = makeSafeIstYmd(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    return { confidence: "EXACT", promiseDate: ymd, suggestedDate: ymd, reason: "Explicit ISO date" };
  }

  // 2. Explicit DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2}|\d{2})\b/);
  if (dmyMatch) {
    const dd = Number(dmyMatch[1]);
    const mm = Number(dmyMatch[2]);
    let yy = Number(dmyMatch[3]);
    if (yy < 100) yy += 2000;
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) {
      const ymd = makeSafeIstYmd(yy, mm, dd);
      return { confidence: "EXACT", promiseDate: ymd, suggestedDate: ymd, reason: "Explicit DD/MM/YYYY date" };
    }
  }

  // 3. Explicit Month Name + Day (e.g. "5 May", "10th Jan", "April 15")
  const monthMap = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
    may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
    september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  };
  const monthRegex = Object.keys(monthMap).join("|");
  const dmMatch =
    text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${monthRegex})\\b`, "i")) ||
    text.match(new RegExp(`\\b(${monthRegex})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "i"));
  if (dmMatch) {
    const isNumFirst = /^\d+$/.test(dmMatch[1]);
    const targetDay = Number(isNumFirst ? dmMatch[1] : dmMatch[2]);
    const targetMonth = monthMap[(isNumFirst ? dmMatch[2] : dmMatch[1]).toLowerCase()];
    if (targetMonth && targetDay >= 1 && targetDay <= 31) {
      let ymd = makeSafeIstYmd(ist.year, targetMonth, targetDay);
      if (ymd < ist.ymd) ymd = makeSafeIstYmd(ist.year + 1, targetMonth, targetDay);
      return { confidence: "EXACT", promiseDate: ymd, suggestedDate: ymd, reason: "Explicit month & day" };
    }
  }

  // 4. Relative exact days: aaj / today / kal / tomorrow / parso
  if (/\b(aaj|today)\b/.test(text) && !/\bkal\b/.test(text)) {
    return { confidence: "EXACT", promiseDate: ist.ymd, suggestedDate: ist.ymd, reason: "Today" };
  }
  if (/\b(parso|parson|day\s*after\s*tomorrow)\b/.test(text)) {
    const ymd = addDaysToIstYmd(ist.ymd, 2);
    return { confidence: "EXACT", promiseDate: ymd, suggestedDate: ymd, reason: "Day after tomorrow" };
  }
  if (/\b(kal|tomorrow)\b/.test(text) && !/\b(band|holiday|chhutti|chutti|school\s*khul)\b/.test(text)) {
    const ymd = addDaysToIstYmd(ist.ymd, 1);
    return { confidence: "EXACT", promiseDate: ymd, suggestedDate: ymd, reason: "Tomorrow" };
  }

  // 5. Named Weekday (Monday/Somwar..Sunday/Itwar)
  const weekdayPatterns = [
    { idx: 0, re: /\b(sunday|sun|raviwar|ravivar|itwar|itvaar)\b/ },
    { idx: 1, re: /\b(monday|mon|somwar|somvar)\b/ },
    { idx: 2, re: /\b(tuesday|tue|tues|mangalwar|mangalvar)\b/ },
    { idx: 3, re: /\b(wednesday|wed|budhwar|budhvar)\b/ },
    { idx: 4, re: /\b(thursday|thu|thurs|guruwar|guruvar|brihaspatiwar)\b/ },
    { idx: 5, re: /\b(friday|fri|shukrawar|shukravar|jumma|juma)\b/ },
    { idx: 6, re: /\b(saturday|sat|shaniwar|shanivar)\b/ },
  ];
  for (const wp of weekdayPatterns) {
    if (wp.re.test(text)) {
      let delta = (wp.idx - ist.weekdayIdx + 7) % 7;
      if (delta === 0) delta = 7;
      if (/\b(next|agle|agli)\b/.test(text) && delta <= 6 && ist.weekdayIdx !== 0 && wp.idx >= ist.weekdayIdx) {
        // e.g., today is Tue, user says "next Friday" -> keep upcoming Friday (or +7 if desired; upcoming is standard in India)
      }
      const ymd = addDaysToIstYmd(ist.ymd, delta);
      return { confidence: "EXACT", promiseDate: ymd, suggestedDate: ymd, reason: "Named weekday" };
    }
  }

  // 6. Day-of-Month e.g. "5 tarikh", "5 tareekh", "5 ko", "5th", "tarikh 5"
  // CRITICAL: If today in IST is 20th and user says "5 tarikh", pick NEXT month's 5th!
  const tarikhMatch =
    text.match(/\b(\d{1,2})\s*(?:tarik|tarikh|tareekh|tareek|tarikh\s*ko|ko|date|th|st|nd|rd|तारीख|को)\b/i) ||
    text.match(/\b(?:tarik|tarikh|tareekh|date|तारीख)\s*[-:]?\s*(\d{1,2})\b/i);
  if (tarikhMatch) {
    const targetDay = Number(tarikhMatch[1]);
    if (targetDay >= 1 && targetDay <= 31) {
      let targetYear = ist.year;
      let targetMonth = ist.month;
      let rolled = false;
      if (targetDay < ist.day) {
        rolled = true;
        targetMonth = ist.month === 12 ? 1 : ist.month + 1;
        targetYear = ist.month === 12 ? ist.year + 1 : ist.year;
      }
      const ymd = makeSafeIstYmd(targetYear, targetMonth, targetDay);
      return {
        confidence: "EXACT",
        promiseDate: ymd,
        suggestedDate: ymd,
        reason: rolled
          ? `${targetDay} tarikh is mahine beet chuki hai (aaj ${ist.day}), isliye agle mahine ki ${ymd} set ki gayi`
          : `Current month ${ymd}`,
      };
    }
  }

  // 7. Ambiguous vague timeframes ("next week", "agle hafte", "agle mahine", "salary aane par", "2-4 din me")
  const hasVagueWeek = /\b(next\s*week|agle\s*haft|agli\s*haft|agle\s*week|this\s*week|is\s*haft|iss\s*haft|hafta\s*me|hafte\s*me|hafte\s*baad|week\s*baad|somwar\s*ya\s*mangalwar|monday\s*or\s*tuesday)\b/i.test(
    text
  );
  if (hasVagueWeek) {
    // Suggest next Monday (or +7 days) for Admin review
    const daysToNextMon = ((1 - ist.weekdayIdx + 7) % 7) || 7;
    const suggested = addDaysToIstYmd(ist.ymd, daysToNextMon);
    return {
      confidence: "AMBIGUOUS",
      promiseDate: null,
      suggestedDate: suggested,
      reason: "Parent ne sirf week bataya (bina exact din/tarikh ke) — Replied tab me confirm karein",
    };
  }

  const hasVagueMonthOrSalary = /\b(next\s*month|agle\s*mahin|agli\s*mahin|agla\s*mahina|salary|tankhwah|tankha|pansion|pension|paisa\s*aane|paise\s*aane|kuch\s*din|do\s*char\s*din|2\s*[-]?\s*4\s*din|thoda\s*time|month\s*end|mahine\s*ke\s*last)\b/i.test(
    text
  );
  if (hasVagueMonthOrSalary) {
    let suggested = addDaysToIstYmd(ist.ymd, 5);
    if (/next\s*month|agle\s*mahin|agli\s*mahin|agla\s*mahina|salary|tankhwah/i.test(text)) {
      const nextM = ist.month === 12 ? 1 : ist.month + 1;
      const nextY = ist.month === 12 ? ist.year + 1 : ist.year;
      suggested = ist.day <= 10 ? makeSafeIstYmd(ist.year, ist.month, 10) : makeSafeIstYmd(nextY, nextM, 5);
    }
    return {
      confidence: "AMBIGUOUS",
      promiseDate: null,
      suggestedDate: suggested,
      reason: "Parent ne approx timing batayi hai bina exact date ke — Replied tab me review karein",
    };
  }

  return null;
}

async function extractPromiseDateFromParentReply(rawText) {
  const det = parseDeterministicPromiseDate(rawText);
  if (det && det.confidence === "EXACT") {
    return det;
  }

  const lower = String(rawText || "").toLowerCase();
  const hasPromiseCue =
    Boolean(det) ||
    /(fee|fees|paisa|paise|jama|pay|payment|de\s*dunga|de\s*denge|de\s*duga|bhej|kar\s*dunga|kar\s*denge|karunga|tarikh|tareekh|date|hafta|hafte|week|mahina|mahine|month|din\s*baad|din\s*me|rukiye|ruk|wait|salary)/i.test(
      lower
    );

  if (!hasPromiseCue || geminiClients.length === 0) {
    return det || { confidence: "NONE", promiseDate: null, suggestedDate: null, reason: "" };
  }

  const ist = getIstDateParts();
  try {
    const prompt = `Today in India (IST) is ${ist.ymd} (${ist.weekdayName}, day ${ist.day} of month ${ist.month}, year ${ist.year}).
Analyze this WhatsApp reply from a school parent after receiving a fee demand slip:
"${String(rawText || "").slice(0, 300)}"

Return ONLY valid JSON:
{
  "isFeePromise": true/false,
  "confidence": "EXACT" | "AMBIGUOUS" | "NONE",
  "promiseDate": "YYYY-MM-DD" or null,
  "suggestedDate": "YYYY-MM-DD" or null,
  "reason": "short explanation"
}

STRICT RULES:
1. If parent gives a day of month like "5 tarikh" / "5 ko" and today's day (${ist.day}) > target day (5), pick NEXT month's date with confidence "EXACT".
2. If parent ONLY says vague phrases like "next week", "agle hafte", "salary aane par", "2-4 din baad", "agle mahine" WITHOUT naming a specific weekday or date number, set confidence="AMBIGUOUS", promiseDate=null, and fill suggestedDate with a reasonable estimate (e.g. +7 days).
3. If the message is NOT a fee payment promise/date commitment (e.g. asking "kitna fee hai?" or "receipt bhejo"), set isFeePromise=false, confidence="NONE", promiseDate=null.`;

    const response = await generateContentWithRotation({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      systemInstruction: "You extract Indian school parent fee payment promise dates into strict JSON. Today is IST.",
      temperature: 0.1,
      maxOutputTokens: 200,
    });
    const rawOut = String(response?.text || "").trim();
    const jsonMatch = rawOut.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      if (!parsed.isFeePromise || parsed.confidence === "NONE") {
        return det || { confidence: "NONE", promiseDate: null, suggestedDate: null, reason: "" };
      }
      const cleanPromise = /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.promiseDate || ""))
        ? String(parsed.promiseDate)
        : null;
      const cleanSuggested = /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.suggestedDate || ""))
        ? String(parsed.suggestedDate)
        : cleanPromise || det?.suggestedDate || addDaysToIstYmd(ist.ymd, 7);
      if (parsed.confidence === "EXACT" && cleanPromise) {
        return {
          confidence: "EXACT",
          promiseDate: cleanPromise,
          suggestedDate: cleanPromise,
          reason: String(parsed.reason || "AI resolved exact date").slice(0, 140),
        };
      }
      return {
        confidence: "AMBIGUOUS",
        promiseDate: null,
        suggestedDate: cleanSuggested,
        reason: String(parsed.reason || det?.reason || "Ambiguous date — manual review recommended").slice(0, 140),
      };
    }
  } catch (err) {
    console.warn("[Bot] Gemini promise date fallback warning:", err?.message || err);
  }

  return det || { confidence: "NONE", promiseDate: null, suggestedDate: null, reason: "" };
}

async function upsertFeeCallFollowUpInSupabase({ student, parentPhone10, promiseDate, notes }) {
  if (!supabase || !SCHOOL_ID || !student?.id || !/^\d{4}-\d{2}-\d{2}$/.test(String(promiseDate || ""))) {
    return false;
  }
  const nowIso = new Date().toISOString();
  const docPath = `schools/${SCHOOL_ID}/fee_call_followups/${student.id}`;
  let existing = null;
  try {
    const res = await supabase.from("kv_documents").select("data").eq("path", docPath).maybeSingle();
    if (res?.data?.data && typeof res.data.data === "object") {
      existing = res.data.data;
    }
  } catch {}
  const noteStr = String(notes || "WhatsApp Parent Reply Promise").slice(0, 260);
  const payload = {
    ...(existing || {}),
    id: student.id,
    schoolId: SCHOOL_ID,
    studentId: student.id,
    studentName: student.name || existing?.studentName || "Student",
    fatherName: student.fatherName || existing?.fatherName || "",
    classId: student.classId || existing?.classId || "",
    className: student.className || existing?.className || "",
    rollNo: student.rollNo || existing?.rollNo || "",
    phone: parentPhone10 || existing?.phone || "",
    lastCallOutcome: "PROMISED_DATE",
    lastNote: noteStr,
    promiseDate,
    promisedAmount: Number(student.pendingDueAmount || 0) || existing?.promisedAmount || undefined,
    promiseSource: "whatsapp_bot",
    promiseRemindedDate: "",
    settled: false,
    updatedAt: nowIso,
  };
  try {
    await supabase.from("kv_documents").upsert(
      {
        path: docPath,
        collection_path: `schools/${SCHOOL_ID}/fee_call_followups`,
        doc_id: student.id,
        school_id: SCHOOL_ID,
        data: payload,
        updated_at: nowIso,
      },
      { onConflict: "path" }
    );
    return true;
  } catch (err) {
    console.warn("[Bot] fee_call_followups upsert warning:", err?.message || err);
    return false;
  }
}

async function handleInboundFeeReplyTracking({ slotId, phone10, senderName, parentMatch, incomingText }) {
  if (!phone10 || phone10.length !== 10 || !incomingText) {
    return { matchedOutbox: false, confidence: "NONE", promiseDate: null };
  }
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const items = Array.isArray(cachedOutboxDoc?.items) ? cachedOutboxDoc.items : [];

  // Find latest demand/receipt outbox items sent to this parent phone in the last 45 days
  const recentParentItems = items
    .filter(
      (i) =>
        i &&
        i.phone10 === phone10 &&
        i.status === "SENT" &&
        nowMs - new Date(i.sentAt || i.updatedAt || i.createdAt || 0).getTime() <= 45 * 86400000
    )
    .sort((a, b) => String(b.sentAt || b.updatedAt || "").localeCompare(String(a.sentAt || a.updatedAt || "")));

  const latestDemand =
    recentParentItems.find((i) => i.kind === "FEE_DEMAND_PDF" || i.kind === "FAMILY_FEE_DEMAND_PDF") ||
    recentParentItems[0] ||
    null;

  let outboxDirty = false;
  if (latestDemand) {
    latestDemand.lastReplyText = String(incomingText).slice(0, 300);
    latestDemand.lastReplyAt = nowIso;
    latestDemand.updatedAt = nowIso;
    // If parent replied, message was definitely read even if Read Receipts (blue ticks) are off!
    if (Number(latestDemand.deliveryStatusCode || 0) < 4) {
      latestDemand.deliveryStatusCode = 4;
      latestDemand.deliveryStatus = "READ";
      if (!latestDemand.readAt) latestDemand.readAt = nowIso;
    }
    outboxDirty = true;
  }

  // Only attempt promise date parsing if parent has pending fee OR recent demand slip OR explicit promise words
  const hasDueKid = Array.isArray(parentMatch?.students)
    ? parentMatch.students.some((s) => Number(s?.pendingDueAmount || 0) > 0)
    : false;
  const looksLikePromiseMsg =
    Boolean(latestDemand) ||
    hasDueKid ||
    /\b(tarik|tarikh|tareekh|next\s*week|agle\s*haft|agle\s*mahin|salary|paisa|fee|fees|jama|de\s*dung|de\s*deng)\b/i.test(
      incomingText
    );

  let parsedPromise = { confidence: "NONE", promiseDate: null, suggestedDate: null, reason: "" };
  if (looksLikePromiseMsg && !isGreetingOrMenuCommand(incomingText) && parseMenuOptionChoice(incomingText) === null) {
    parsedPromise = await extractPromiseDateFromParentReply(incomingText);
  }

  if (parsedPromise.confidence === "EXACT" && parsedPromise.promiseDate) {
    if (latestDemand) {
      latestDemand.promisedDate = parsedPromise.promiseDate;
      latestDemand.suggestedPromiseDate = parsedPromise.promiseDate;
      latestDemand.promiseConfidence = "EXACT";
      latestDemand.needsDateReview = false;
      latestDemand.promiseNotes = parsedPromise.reason || "Auto-resolved from WhatsApp reply";
      outboxDirty = true;
    }
    // Sync to fee_call_followups for every student under this parent with pending dues (or first student)
    const kids = Array.isArray(parentMatch?.students) ? parentMatch.students : [];
    const targetKids = kids.filter((k) => Number(k?.pendingDueAmount || 0) > 0);
    const syncList = targetKids.length > 0 ? targetKids : kids.slice(0, 1);
    for (const stu of syncList) {
      await upsertFeeCallFollowUpInSupabase({
        student: stu,
        parentPhone10: phone10,
        promiseDate: parsedPromise.promiseDate,
        notes: `WhatsApp Reply: "${String(incomingText).slice(0, 120)}"`,
      });
    }
    const primaryKid = syncList[0];
    await recordBotAction({
      slotId,
      type: "FEE_PROMISE",
      status: "RESOLVED",
      phone: phone10,
      senderName: parentMatch?.parentName || senderName || "Parent",
      studentId: primaryKid?.id || latestDemand?.studentId || "",
      studentName: primaryKid?.name || latestDemand?.studentName || "",
      className: primaryKid?.className || latestDemand?.className || "",
      amount: Number(latestDemand?.balanceDue || primaryKid?.pendingDueAmount || 0),
      promisedDate: parsedPromise.promiseDate,
      suggestedDate: parsedPromise.promiseDate,
      promiseConfidence: "EXACT",
      needsDateReview: false,
      outboxItemId: latestDemand?.id || "",
      summary: `Fee Promise Auto-Set: ${parsedPromise.promiseDate} — Reply: "${String(incomingText).slice(0, 120)}"`,
    });
  } else if (parsedPromise.confidence === "AMBIGUOUS") {
    if (latestDemand) {
      latestDemand.promiseConfidence = "AMBIGUOUS";
      latestDemand.needsDateReview = true;
      latestDemand.suggestedPromiseDate = parsedPromise.suggestedDate || "";
      latestDemand.promiseNotes = parsedPromise.reason || "Needs manual date review";
      outboxDirty = true;
    }
    const kids = Array.isArray(parentMatch?.students) ? parentMatch.students : [];
    const primaryKid = kids.find((k) => Number(k?.pendingDueAmount || 0) > 0) || kids[0];
    await recordBotAction({
      slotId,
      type: "FEE_PROMISE",
      status: "NEW",
      phone: phone10,
      senderName: parentMatch?.parentName || senderName || "Parent",
      studentId: primaryKid?.id || latestDemand?.studentId || "",
      studentName: primaryKid?.name || latestDemand?.studentName || "",
      className: primaryKid?.className || latestDemand?.className || "",
      amount: Number(latestDemand?.balanceDue || primaryKid?.pendingDueAmount || 0),
      suggestedDate: parsedPromise.suggestedDate || "",
      promiseConfidence: "AMBIGUOUS",
      needsDateReview: true,
      outboxItemId: latestDemand?.id || "",
      summary: `Date Review Needed (${parsedPromise.reason || "Ambiguous"}): "${String(incomingText).slice(0, 120)}"`,
    });
  }

  if (outboxDirty) {
    scheduleOutboxFlush(1200);
  }

  return {
    matchedOutbox: Boolean(latestDemand),
    confidence: parsedPromise.confidence,
    promiseDate: parsedPromise.promiseDate,
    suggestedDate: parsedPromise.suggestedDate,
    reason: parsedPromise.reason,
  };
}

function buildOutboxWhatsAppCaption(item, schoolVars) {
  const greet = getIstGreeting();
  const sName = item.schoolName || schoolVars.schoolName;
  const upiId = item.upiId || syncedSchoolUpiInfo?.upiId || "";
  const portalUrl = schoolVars.appDownloadUrl || schoolVars.portalUrl || "https://lmps27.vercel.app";
  const alreadyLoggedInApp = isParentOrStudentAppLoggedIn(null, item.phone10, item.studentId);
  const nstaLine =
    item.includeNstaPrompt && !alreadyLoggedInApp
      ? `\n\n📱 _NSTA School App download karein (turant voice notification aur fee slip ke liye): ${portalUrl}_`
      : "";

  if (item.kind === "FEE_RECEIPT_PDF") {
    const rem = Math.max(0, Number(item.balanceDue || 0));
    const isAdm =
      item.receiptCategory === "admission" ||
      /adm/i.test(String(item.receiptNo || "")) ||
      /admission/i.test(String(item.receiptTitle || ""));
    const headerTitle = isAdm ? "Official Admission Fee Receipt" : "Official Fee Receipt";
    return (
      `${greet} *${item.parentName || "Parent"}* ji! 🙏\n` +
      `✅ *${sName} — ${headerTitle}*\n\n` +
      `• Student: *${item.studentName}*${item.className ? ` (${item.className})` : ""}\n` +
      `• ${isAdm ? "Fee Type" : "Month"}: *${item.monthLabel || item.month || (isAdm ? "Admission Fee" : "-")}*\n` +
      `• Jama Rashi (Paid): *₹${Number(item.amount || 0).toLocaleString("en-IN")}*\n` +
      `• Receipt No: *${item.receiptNo || "Official"}*\n` +
      `• Baki (Balance): *₹${rem.toLocaleString("en-IN")}*\n\n` +
      `📄 Aapki ${headerTitle} PDF upar attach hai. Dhanyawad!`
    );
  }

  const kids = Array.isArray(item.children) && item.children.length > 0 ? item.children : null;
  const isFamily = kids && kids.length > 1;
  const hasSibDiscAcc = Boolean(
    item.isSiblingDiscountAccount || (kids && kids.some((k) => Boolean(k && k.isSiblingDiscountAccount)))
  );
  const discLine = hasSibDiscAcc
    ? `\n⏳ *भाई-बहन छूट नियम:* इस खाते की छूट केवल *5 तारीख तक* जमा करने पर ही मिलेगी — 5 तारीख के बाद कोई छूट नहीं, स्लिप का पूरा 100% शुल्क देय होगा।`
    : `\n⚡ *अर्ली पेमेंट ऑफर:* *10 तारीख तक* फीस जमा करने पर *5% डिस्काउंट* मिल जाएगा _(10 तारीख के बाद स्लिप का पूरा 100% शुल्क देय होगा)_`;
  const upiLine = upiId
    ? `\n\n📲 *Online UPI ID:* \`${upiId}\`\n_(Pay karke screenshot yahin bhej dein — receipt mil jayegi)_`
    : "";

  if (isFamily) {
    const kidsSummary = kids
      .map(
        (k, idx) =>
          `${idx + 1}. *${k.studentName}* (${k.className}): *₹${Number(k.balanceDue || 0).toLocaleString("en-IN")}*`
      )
      .join("\n");
    return (
      `${greet} *${item.parentName || "Parent"}* ji! 🙏\n` +
      `📄 *${sName} — Combined Family Fee Demand Slip (${item.monthLabel || item.month || ""})*\n\n` +
      `${kidsSummary}\n\n` +
      `💰 *Kul Parivar Baki (Total Due): ₹${Number(item.balanceDue || 0).toLocaleString("en-IN")}*` +
      `${discLine}${upiLine}${nstaLine}\n` +
      `_(Yadi aapne abhi haal me fees jama kar di hai to kripya is message ko ignore karein)_`
    );
  }

  return (
    `${greet} *${item.parentName || "Parent"}* ji! 🙏\n` +
    `📄 *${sName} — Fee Demand Slip (${item.monthLabel || item.month || ""})*\n\n` +
    `• Student: *${item.studentName}*${item.className ? ` (${item.className})` : ""}\n` +
    `• Kul Baki Rashi (Total Due): *₹${Number(item.balanceDue || 0).toLocaleString("en-IN")}*` +
    `${item.dueDate ? `\n• Antim Tithi: *${item.dueDate}*` : ""}` +
    `${discLine}${upiLine}${nstaLine}\n` +
    `_(Yadi aapne fees jama kar di hai to kripya is message ko ignore karein)_`
  );
}

async function refreshOutboxFromSupabase() {
  if (!supabase || !SCHOOL_ID) return;
  try {
    // Flush any pending in-memory delivery ticks or reply updates BEFORE pulling so we never lose them
    if (outboxFlushDirty) {
      await flushOutboxDocToSupabase();
    }
    const prevById = new Map(
      (Array.isArray(cachedOutboxDoc?.items) ? cachedOutboxDoc.items : [])
        .filter((i) => i?.id)
        .map((i) => [i.id, i])
    );

    const [outboxRes, paidRes] = await Promise.all([
      supabase
        .from("kv_documents")
        .select("data")
        .eq("path", `schools/${SCHOOL_ID}/whatsapp_bot_outbox/main`)
        .maybeSingle(),
      supabase
        .from("kv_documents")
        .select("data")
        .eq("path", `schools/${SCHOOL_ID}/whatsapp_bot_paid/main`)
        .maybeSingle(),
    ]);
    if (outboxRes?.data?.data && typeof outboxRes.data.data === "object") {
      const incomingItems = Array.isArray(outboxRes.data.data.items) ? outboxRes.data.data.items : [];
      const mergedItems = incomingItems.map((remote) => {
        const local = prevById.get(remote.id);
        if (!local) return remote;
        const merged = { ...remote };
        // Non-downgrading delivery tick merge
        const localCode = Number(local.deliveryStatusCode || 0);
        const remoteCode = Number(remote.deliveryStatusCode || 0);
        if (localCode > remoteCode) {
          merged.deliveryStatusCode = localCode;
          merged.deliveryStatus = local.deliveryStatus;
          if (local.deliveredAt && !merged.deliveredAt) merged.deliveredAt = local.deliveredAt;
          if (local.readAt && !merged.readAt) merged.readAt = local.readAt;
        }
        if (local.waMessageId && !merged.waMessageId) merged.waMessageId = local.waMessageId;
        if (local.waRemoteJid && !merged.waRemoteJid) merged.waRemoteJid = local.waRemoteJid;
        if (local.storageCleanedAt && !merged.storageCleanedAt) merged.storageCleanedAt = local.storageCleanedAt;
        // Preserve newer reply/promise unless Admin confirmed review in Web UI later
        const remoteReviewed = String(remote.promiseReviewedAt || "");
        const localReplyAt = String(local.lastReplyAt || "");
        if (localReplyAt && localReplyAt > String(remote.lastReplyAt || "")) {
          merged.lastReplyText = local.lastReplyText;
          merged.lastReplyAt = local.lastReplyAt;
          if (!remoteReviewed || localReplyAt > remoteReviewed) {
            if (local.promisedDate) merged.promisedDate = local.promisedDate;
            if (local.suggestedPromiseDate) merged.suggestedPromiseDate = local.suggestedPromiseDate;
            if (local.promiseConfidence) merged.promiseConfidence = local.promiseConfidence;
            if (typeof local.needsDateReview === "boolean") merged.needsDateReview = local.needsDateReview;
          }
        }
        return merged;
      });
      cachedOutboxDoc = {
        id: "main",
        schoolId: SCHOOL_ID,
        paused: Boolean(outboxRes.data.data.paused),
        items: mergedItems,
        updatedAt: outboxRes.data.data.updatedAt || "",
      };
      rebuildOutboxMessageIndex();
    }
    if (paidRes?.data?.data?.paidMap && typeof paidRes.data.data.paidMap === "object") {
      cachedPaidMap = paidRes.data.data.paidMap;
    }
  } catch (err) {
    console.warn("[Bot] Outbox sync note:", err?.message || err);
  }
}

async function runOutboxDripWorker() {
  if (outboxWorkerRunning) return;
  if (!liveConfig.enabled || liveConfig.outboxEnabled === false) return;
  if (cachedOutboxDoc?.paused) return;
  const now = Date.now();
  if (now < outboxNextAllowedAt) return;

  const items = Array.isArray(cachedOutboxDoc?.items) ? cachedOutboxDoc.items : [];
  const pendingItems = items
    .filter((i) => i && i.status === "PENDING")
    .sort((a, b) => {
      const pA = Number(a.priority || 5);
      const pB = Number(b.priority || 5);
      if (pA !== pB) return pA - pB;
      return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
    });

  if (pendingItems.length === 0) return;

  // Find first item whose priority is currently inside its safe IST window (or sendImmediately priority-1 receipt)
  const nextItem = pendingItems.find((item) =>
    isWithinOutboxWindow(Number(item.priority || 5), Boolean(item.sendImmediately))
  );
  if (!nextItem) return;

  const todayIst = getIstDateStr(0);
  if (outboxDailyTracker.dateStr !== todayIst) {
    outboxDailyTracker = { dateStr: todayIst, count: 0 };
  }
  const dailyCap = Math.max(10, Number(liveConfig.outboxDailyCap || 155));
  if (Number(nextItem.priority || 5) > 1 && outboxDailyTracker.count >= dailyCap) {
    return;
  }

  const slot = pickOutboundSlot(Number(nextItem.priority || 5));
  if (!slot || !slot.sock) return;

  outboxWorkerRunning = true;
  try {
    // Re-sync live paid status & outbox state right before sending so we NEVER double-send or send to paid students
    await refreshOutboxFromSupabase();
    await fetchLatestPaidMapFromSupabase();

    const freshItem = (cachedOutboxDoc.items || []).find((i) => i && i.id === nextItem.id);
    if (!freshItem || freshItem.status !== "PENDING" || cachedOutboxDoc.paused) {
      return;
    }

    const p10 = normalizePhone10(freshItem.phone10);
    if (p10.length !== 10) {
      freshItem.status = "SKIPPED_NO_PHONE";
      freshItem.skipReason = "Invalid or missing 10-digit parent mobile number";
      freshItem.updatedAt = new Date().toISOString();
      await cleanupOutboxStorageFile(freshItem);
      await flushOutboxDocToSupabase();
      return;
    }

    // LIVE PAYMENT RE-CHECK FOR FEE DEMAND SLIPS & AUTO REMINDERS (Single & Multi-Child Family)
    if (
      freshItem.kind === "FEE_DEMAND_PDF" ||
      freshItem.kind === "FAMILY_FEE_DEMAND_PDF" ||
      freshItem.kind === "FEE_LAST_CHANCE_REMINDER" ||
      freshItem.kind === "PROMISE_DATE_REMINDER"
    ) {
      const kids = Array.isArray(freshItem.children) && freshItem.children.length > 0
        ? freshItem.children
        : [{ studentId: freshItem.studentId, studentName: freshItem.studentName, balanceDue: freshItem.balanceDue }];

      const stillUnpaidKids = [];
      const paidReasons = [];
      for (const k of kids) {
        const check = isStudentPaidLive(k.studentId, freshItem.month, freshItem.createdAt);
        if (check.paid) {
          paidReasons.push(`${k.studentName}: ${check.reason}`);
        } else {
          stillUnpaidKids.push(k);
        }
      }

      if (stillUnpaidKids.length === 0) {
        freshItem.status = "SKIPPED_ALREADY_PAID";
        freshItem.skipReason = paidReasons.join(" | ") || "Already Paid (Auto-Skipped)";
        freshItem.updatedAt = new Date().toISOString();
        await cleanupOutboxStorageFile(freshItem);
        recordDebugEvent(slot.slotId, "OUTBOX_SKIPPED_PAID", {
          student: freshItem.studentName,
          kind: freshItem.kind,
          reason: freshItem.skipReason,
        });
        await flushOutboxDocToSupabase();
        return;
      }

      // If 1 child of a 2-3 sibling family paid in the meantime, adjust combined slip/reminder to remaining unpaid siblings!
      if (stillUnpaidKids.length !== kids.length) {
        freshItem.children = stillUnpaidKids;
        if (freshItem.kind === "FEE_DEMAND_PDF" || freshItem.kind === "FAMILY_FEE_DEMAND_PDF") {
          freshItem.kind = stillUnpaidKids.length > 1 ? "FAMILY_FEE_DEMAND_PDF" : "FEE_DEMAND_PDF";
        }
        freshItem.studentId = stillUnpaidKids[0].studentId;
        freshItem.studentName = stillUnpaidKids.map((c) => c.studentName).join(", ");
        freshItem.className = stillUnpaidKids.map((c) => c.className).join(" / ");
        freshItem.balanceDue = stillUnpaidKids.reduce((s, c) => s + Number(c.balanceDue || 0), 0);
        freshItem.earlyDiscount = 0;
        freshItem.netPayableWithDiscount = freshItem.balanceDue;
        freshItem.isSiblingDiscountAccount = stillUnpaidKids.some((c) => Boolean(c.isSiblingDiscountAccount));
      }
    }

    const targetJid = `91${p10}@s.whatsapp.net`;
    const schoolVars = {
      ...getSchoolInfoVars(),
      upiId: syncedSchoolUpiInfo?.upiId || "",
    };

    try {
      await slot.sock.sendPresenceUpdate("composing", targetJid);
    } catch {}
    await new Promise((r) => setTimeout(r, 900 + Math.floor(Math.random() * 800)));
    try {
      await slot.sock.sendPresenceUpdate("paused", targetJid);
    } catch {}

    let sentMsg = null;
    if (
      freshItem.kind === "ATTENDANCE_ALERT" ||
      freshItem.kind === "FEE_LAST_CHANCE_REMINDER" ||
      freshItem.kind === "PROMISE_DATE_REMINDER"
    ) {
      const bodyText = String(freshItem.messageText || "").trim();
      sentMsg = await slot.sock.sendMessage(targetJid, { text: bodyText });
    } else if (freshItem.kind === "FEE_RECEIPT_PDF") {
      const receiptItem = {
        ...freshItem,
        discountSlabs: freshItem.discountSlabs || schoolVars.discountSlabs,
      };
      const pdfBuf =
        (await downloadOutboxPdfFromStorage(freshItem)) ||
        (await generateFeeReceiptPdfBuffer(receiptItem, schoolVars));
      if (!isValidPdfBuffer(pdfBuf)) {
        throw new Error(`Generated Fee Receipt PDF is invalid or blank (${pdfBuf?.length || 0} bytes)`);
      }
      const caption = buildOutboxWhatsAppCaption(freshItem, schoolVars);
      const safeName = String(freshItem.studentName || "Student").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 28);
      const isAdmFile =
        freshItem.receiptCategory === "admission" ||
        /adm/i.test(String(freshItem.receiptNo || ""));
      sentMsg = await slot.sock.sendMessage(targetJid, {
        document: pdfBuf,
        mimetype: "application/pdf",
        fileName: `${isAdmFile ? "Admission_Receipt" : "Fee_Receipt"}_${safeName}_${freshItem.receiptNo || freshItem.month || "Official"}.pdf`,
        caption,
      });
    } else {
      const demandItem = {
        ...freshItem,
        discountSlabs: freshItem.discountSlabs || schoolVars.discountSlabs,
      };
      const pdfBuf =
        (await downloadOutboxPdfFromStorage(freshItem)) ||
        (await generateFeeDemandPdfBuffer(demandItem, schoolVars));
      if (!isValidPdfBuffer(pdfBuf)) {
        throw new Error(`Generated Fee Demand PDF is invalid or blank (${pdfBuf?.length || 0} bytes)`);
      }
      const caption = buildOutboxWhatsAppCaption(freshItem, schoolVars);
      const safeName = String(freshItem.studentName || "Student").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 28);
      const prefix = freshItem.kind === "FAMILY_FEE_DEMAND_PDF" ? "Family_Fee_Slip" : "Fee_Demand_Slip";
      sentMsg = await slot.sock.sendMessage(targetJid, {
        document: pdfBuf,
        mimetype: "application/pdf",
        fileName: `${prefix}_${safeName}_${freshItem.month || "Due"}.pdf`,
        caption,
      });
    }

    const sentMsgId = sentMsg?.key?.id || "";
    if (sentMsgId) {
      botSentMessageIds.add(sentMsgId);
      setTimeout(() => botSentMessageIds.delete(sentMsgId), 5 * 60 * 1000);
      freshItem.waMessageId = sentMsgId;
      freshItem.waRemoteJid = sentMsg?.key?.remoteJid || targetJid;
      outboxMessageIdIndex.set(sentMsgId, freshItem.id);
    }

    const sentNowIso = new Date().toISOString();
    freshItem.status = "SENT";
    freshItem.deliveryStatusCode = 2;
    freshItem.deliveryStatus = "SENT";
    freshItem.slotIdSent = slot.slotId;
    freshItem.sentAt = sentNowIso;
    freshItem.updatedAt = sentNowIso;
    outboxDailyTracker.count += 1;
    const todayIstForSlot = getIstDateStr(0);
    if (slotDailyOutboxCounts.dateStr !== todayIstForSlot) {
      slotDailyOutboxCounts = { dateStr: todayIstForSlot, counts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } };
    }
    slotDailyOutboxCounts.counts[slot.slotId] = Number(slotDailyOutboxCounts.counts[slot.slotId] || 0) + 1;
    slot.repliedCount = (slot.repliedCount || 0) + 1;

    // Immediately clean pre-rendered Storage PDF (non-fatal if none or cleanup fails)
    await cleanupOutboxStorageFile(freshItem);

    // Schedule next randomized human gap so WhatsApp never sees robotic fixed-second bursts
    if (Number(freshItem.priority || 5) === 1) {
      outboxNextAllowedAt = Date.now() + (6000 + Math.floor(Math.random() * 6000)); // 6-12s for instant paid receipts
    } else {
      const minS = Math.max(25, Number(liveConfig.outboxMinDelaySec || 55));
      const maxS = Math.max(minS + 10, Number(liveConfig.outboxMaxDelaySec || 95));
      const gapMs = (minS + Math.floor(Math.random() * (maxS - minS + 1))) * 1000;
      outboxNextAllowedAt = Date.now() + gapMs;
    }

    recordDebugEvent(slot.slotId, "OUTBOX_SENT", {
      kind: freshItem.kind,
      phone: p10,
      waMessageId: sentMsgId ? sentMsgId.slice(-10) : "",
      dailyCount: outboxDailyTracker.count,
    });
    recordChatLog({
      slotId: slot.slotId,
      phone: p10,
      senderName: freshItem.parentName || freshItem.studentName || "Parent",
      senderType: "PARENT",
      queryType: freshItem.kind === "ATTENDANCE_ALERT" ? "ATTENDANCE_WA" : freshItem.kind === "FEE_RECEIPT_PDF" ? "RECEIPT_PDF" : "DEMAND_PDF",
      incomingText: `[Auto Outbox] ${freshItem.studentName}`,
      replyPreview: `Sent ${freshItem.kind} to +91 ${p10}`,
    });

    await flushOutboxDocToSupabase();
  } catch (err) {
    console.warn("[Bot] Outbox send error:", err?.message || err);
    try {
      const failedItem = (cachedOutboxDoc.items || []).find((i) => i && i.id === nextItem.id);
      if (failedItem && failedItem.status === "PENDING") {
        failedItem.status = "FAILED";
        failedItem.lastError = String(err?.message || err).slice(0, 180);
        failedItem.updatedAt = new Date().toISOString();
        await flushOutboxDocToSupabase();
      }
    } catch {}
    outboxNextAllowedAt = Date.now() + 45000;
  } finally {
    outboxWorkerRunning = false;
  }
}

// ── AUTO 4-TARIKH / 9-TARIKH LAST-CHANCE & PROMISE-DATE MORNING SCHEDULER ───
let feeSchedulerRunning = false;

async function runDailyFeeDiscountAndPromiseScheduler({ forceDay = 0, manual = false } = {}) {
  if (feeSchedulerRunning) return { ok: false, skipped: "already_running" };
  if (!supabase || !SCHOOL_ID || !liveConfig.enabled || liveConfig.outboxEnabled === false) {
    return { ok: false, skipped: "bot_or_outbox_disabled" };
  }
  const mins = getIstMinutesOfDay();
  if (!manual && (mins < 570 || mins > 1110)) {
    return { ok: false, skipped: "outside_daytime_window" };
  }

  feeSchedulerRunning = true;
  let queuedDay4 = 0;
  let queuedDay9 = 0;
  let queuedPromises = 0;

  try {
    await refreshOutboxFromSupabase();
    await fetchLatestPaidMapFromSupabase();

    const ist = getIstDateParts();
    const activeDay = forceDay > 0 ? forceDay : ist.day;
    const monthKey = ist.ymd.slice(0, 7);
    const schedulerPath = `schools/${SCHOOL_ID}/whatsapp_bot_scheduler/main`;
    let schedState = {};
    try {
      const sRes = await supabase.from("kv_documents").select("data").eq("path", schedulerPath).maybeSingle();
      if (sRes?.data?.data && typeof sRes.data.data === "object") {
        schedState = sRes.data.data;
      }
    } catch {}

    const existingItems = Array.isArray(cachedOutboxDoc?.items) ? cachedOutboxDoc.items : [];
    const existingKeys = new Set(existingItems.map((i) => String(i?.dedupeKey || "")).filter(Boolean));
    const newlyQueued = [];
    const schoolVars = getSchoolInfoVars();
    const upiId = String(syncedSchoolUpiInfo?.upiId || "").trim();
    const upiLine = upiId
      ? `\n\n📲 *Online UPI ID:* \`${upiId}\`\n_(Pay karke screenshot yahin WhatsApp par bhej dein — रसीद मिल जाएगी)_`
      : "";
    const monthLabel = new Date(`${monthKey}-01T00:00:00`).toLocaleDateString("en-IN", {
      month: "short",
      year: "numeric",
    });

    // 1. 4-Tarikh Auto Reminder -> Discounted Sibling Accounts (Last Chance before 5th cutoff)
    if (
      activeDay === 4 &&
      liveConfig.autoLastChanceRemindersEnabled !== false &&
      (manual || schedState.lastChanceDay4Month !== monthKey)
    ) {
      const entries = Object.entries(parentDirectory || {});
      for (const [phone10Raw, entry] of entries) {
        const phone10 = normalizePhone10(phone10Raw);
        if (phone10.length !== 10 || !Array.isArray(entry?.students)) continue;
        const unpaidSibKids = entry.students.filter((s) => {
          if (!s?.id || !s.isSiblingDiscountAccount) return false;
          if (Number(s.pendingDueAmount || 0) <= 0) return false;
          return !isStudentPaidLive(s.id, monthKey).paid;
        });
        if (unpaidSibKids.length === 0) continue;

        const dedupeKey = `last_chance__${monthKey}__day4__${phone10}`;
        if (existingKeys.has(dedupeKey)) continue;
        existingKeys.add(dedupeKey);

        const totalDue = unpaidSibKids.reduce((sum, k) => sum + Math.max(0, Number(k.pendingDueAmount || 0)), 0);
        const kidsText = unpaidSibKids
          .map((k) => `• *${k.name}* (${k.className || ""}): ₹${Number(k.pendingDueAmount || 0).toLocaleString("en-IN")}`)
          .join("\n");
        const messageText =
          `${getIstGreeting()} *${entry.parentName || "Parent"}* ji! 🙏\n` +
          `⏳ *${schoolVars.schoolName} — भाई-बहन छूट (5 तारीख आखिरी मौका)*\n\n` +
          `कल *5 तारीख* इस माह (${monthLabel}) की भाई-बहन फीस छूट का *आखिरी दिन* है।\n` +
          `${kidsText}\n\n` +
          `💰 *कुल बकाया (Full Due): ₹${totalDue.toLocaleString("en-IN")}*\n` +
          `📌 कल 5 तारीख तक जमा करने पर भाई-बहन छूट लागू रहेगी। *5 तारीख के बाद कोई छूट नहीं, स्लिप का पूरा 100% शुल्क देय होगा।*${upiLine}`;

        const nowIso = new Date().toISOString();
        newlyQueued.push({
          id: `lc4_${phone10}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          dedupeKey,
          kind: "FEE_LAST_CHANCE_REMINDER",
          status: "PENDING",
          priority: 4,
          phone10,
          parentName: entry.parentName || "Parent",
          studentId: unpaidSibKids[0].id,
          studentName: unpaidSibKids.map((k) => k.name).join(", "),
          className: unpaidSibKids.map((k) => k.className).join(" / "),
          month: monthKey,
          monthLabel,
          amount: totalDue,
          balanceDue: totalDue,
          isSiblingDiscountAccount: true,
          messageText,
          children: unpaidSibKids.map((k) => ({
            studentId: k.id,
            studentName: k.name,
            className: k.className || "",
            balanceDue: Number(k.pendingDueAmount || 0),
            isSiblingDiscountAccount: true,
          })),
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        queuedDay4 += 1;
      }
      schedState.lastChanceDay4Month = monthKey;
    }

    // 2. 9-Tarikh Auto Reminder -> Regular Unpaid Accounts (Last Chance for 10-tarikh 5% Early Bird)
    if (
      activeDay === 9 &&
      liveConfig.autoLastChanceRemindersEnabled !== false &&
      (manual || schedState.lastChanceDay9Month !== monthKey)
    ) {
      const entries = Object.entries(parentDirectory || {});
      for (const [phone10Raw, entry] of entries) {
        const phone10 = normalizePhone10(phone10Raw);
        if (phone10.length !== 10 || !Array.isArray(entry?.students)) continue;
        const unpaidKids = entry.students.filter((s) => {
          if (!s?.id || Number(s.pendingDueAmount || 0) <= 0) return false;
          return !isStudentPaidLive(s.id, monthKey).paid;
        });
        if (unpaidKids.length === 0) continue;
        // Skip accounts with Sibling Discount Account (their cutoff was 5th)
        if (unpaidKids.some((s) => Boolean(s.isSiblingDiscountAccount))) continue;

        const dedupeKey = `last_chance__${monthKey}__day9__${phone10}`;
        if (existingKeys.has(dedupeKey)) continue;
        existingKeys.add(dedupeKey);

        const totalDue = unpaidKids.reduce((sum, k) => sum + Math.max(0, Number(k.pendingDueAmount || 0)), 0);
        const kidsText = unpaidKids
          .map((k) => `• *${k.name}* (${k.className || ""}): ₹${Number(k.pendingDueAmount || 0).toLocaleString("en-IN")}`)
          .join("\n");
        const messageText =
          `${getIstGreeting()} *${entry.parentName || "Parent"}* ji! 🙏\n` +
          `⚡ *${schoolVars.schoolName} — 5% डिस्काउंट का कल आखिरी मौका*\n\n` +
          `कल *10 तारीख* तक मासिक फीस (${monthLabel}) जमा करने पर आपको *5% अर्ली पेमेंट डिस्काउंट* मिल जाएगा।\n` +
          `${kidsText}\n\n` +
          `💰 *स्लिप की कुल राशि (100%): ₹${totalDue.toLocaleString("en-IN")}*\n` +
          `📌 _10 तारीख के बाद कोई छूट नहीं, पूरा 100% शुल्क देय होगा।_${upiLine}`;

        const nowIso = new Date().toISOString();
        newlyQueued.push({
          id: `lc9_${phone10}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          dedupeKey,
          kind: "FEE_LAST_CHANCE_REMINDER",
          status: "PENDING",
          priority: 4,
          phone10,
          parentName: entry.parentName || "Parent",
          studentId: unpaidKids[0].id,
          studentName: unpaidKids.map((k) => k.name).join(", "),
          className: unpaidKids.map((k) => k.className).join(" / "),
          month: monthKey,
          monthLabel,
          amount: totalDue,
          balanceDue: totalDue,
          isSiblingDiscountAccount: false,
          messageText,
          children: unpaidKids.map((k) => ({
            studentId: k.id,
            studentName: k.name,
            className: k.className || "",
            balanceDue: Number(k.pendingDueAmount || 0),
          })),
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        queuedDay9 += 1;
      }
      schedState.lastChanceDay9Month = monthKey;
    }

    // 3. Daily Promise-Date Morning Reminder (from fee_call_followups where promiseDate === ist.ymd)
    if (liveConfig.autoPromiseRemindersEnabled !== false) {
      const fRes = await supabase
        .from("kv_documents")
        .select("path,doc_id,data")
        .eq("collection_path", `schools/${SCHOOL_ID}/fee_call_followups`)
        .limit(600);
      const rows = Array.isArray(fRes?.data) ? fRes.data : [];
      const phoneBuckets = new Map();
      for (const row of rows) {
        const rec = row?.data;
        if (!rec || rec.settled === true) continue;
        if (rec.promiseDate !== ist.ymd) continue;
        if (rec.promiseRemindedDate === ist.ymd) continue;
        const p10 = normalizePhone10(rec.phone);
        if (p10.length !== 10 || !rec.studentId) continue;
        if (isStudentPaidLive(rec.studentId, monthKey).paid) continue;
        const arr = phoneBuckets.get(p10) || [];
        arr.push({ rowPath: row.path, docId: row.doc_id || rec.studentId, rec });
        phoneBuckets.set(p10, arr);
      }

      for (const [phone10, list] of phoneBuckets.entries()) {
        const dedupeKey = `promise_due__${ist.ymd}__${phone10}`;
        if (!existingKeys.has(dedupeKey)) {
          existingKeys.add(dedupeKey);
          const totalDue = list.reduce((sum, x) => sum + Math.max(0, Number(x.rec.promisedAmount || 0)), 0);
          const namesStr = list.map((x) => `${x.rec.studentName}${x.rec.className ? ` (${x.rec.className})` : ""}`).join(", ");
          const messageText =
            `${getIstGreeting()} 🙏\n` +
            `🔔 *${schoolVars.schoolName} — आज फीस जमा करने की वादा तिथि (Promise Date)*\n\n` +
            `आदरणीय अभिभावक, आज *${ist.ymd}* आपकी बताई हुई फीस जमा करने की तिथि है।\n` +
            `• Student: *${namesStr}*` +
            `${totalDue > 0 ? `\n• Baki Rashi: *₹${totalDue.toLocaleString("en-IN")}*` : ""}\n\n` +
            `कृपया आज स्कूल कार्यालय या नीचे दिए UPI पर शुल्क जमा कर दें।${upiLine}`;
          const nowIso = new Date().toISOString();
          newlyQueued.push({
            id: `prm_${phone10}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            dedupeKey,
            kind: "PROMISE_DATE_REMINDER",
            status: "PENDING",
            priority: 3,
            phone10,
            parentName: "Parent",
            studentId: list[0].rec.studentId,
            studentName: list.map((x) => x.rec.studentName).join(", "),
            className: list.map((x) => x.rec.className).filter(Boolean).join(" / "),
            month: monthKey,
            monthLabel,
            amount: totalDue,
            balanceDue: totalDue,
            messageText,
            children: list.map((x) => ({
              studentId: x.rec.studentId,
              studentName: x.rec.studentName,
              className: x.rec.className || "",
              balanceDue: Number(x.rec.promisedAmount || 0),
            })),
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          queuedPromises += 1;
        }

        // Mark promiseRemindedDate on fee_call_followups doc so Tagada Caller & Bot both see it was reminded today
        for (const x of list) {
          const updatedRec = {
            ...x.rec,
            promiseRemindedDate: ist.ymd,
            updatedAt: new Date().toISOString(),
          };
          await supabase
            .from("kv_documents")
            .upsert(
              {
                path: x.rowPath,
                collection_path: `schools/${SCHOOL_ID}/fee_call_followups`,
                doc_id: x.docId,
                school_id: SCHOOL_ID,
                data: updatedRec,
                updated_at: updatedRec.updatedAt,
              },
              { onConflict: "path" }
            )
            .catch(() => {});
        }
      }
    }

    if (newlyQueued.length > 0) {
      cachedOutboxDoc = {
        ...cachedOutboxDoc,
        items: [...newlyQueued, ...existingItems].slice(0, 600),
        updatedAt: new Date().toISOString(),
      };
      await flushOutboxDocToSupabase();
      recordDebugEvent(0, "AUTO_SCHEDULER_QUEUED", {
        queuedDay4,
        queuedDay9,
        queuedPromises,
        date: ist.ymd,
      });
    }

    await supabase.from("kv_documents").upsert(
      {
        path: schedulerPath,
        collection_path: `schools/${SCHOOL_ID}/whatsapp_bot_scheduler`,
        doc_id: "main",
        school_id: SCHOOL_ID,
        data: { ...schedState, updatedAt: new Date().toISOString() },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "path" }
    );

    return { ok: true, queuedDay4, queuedDay9, queuedPromises };
  } catch (err) {
    console.warn("[Bot] Fee reminder scheduler warning:", err?.message || err);
    return { ok: false, error: String(err?.message || err) };
  } finally {
    feeSchedulerRunning = false;
  }
}

// ── MONTHLY 12:05 AM FEE SLIP QUEUE + OPENING DATE HOLD + APP DESK PUSH ───────
let monthlySlipSchedulerRunning = false;

function resolveNextBillingCycleKey(ymd) {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7));
  const nextM = m === 12 ? 1 : m + 1;
  const nextY = m === 12 ? y + 1 : y;
  return `${nextY}-${String(nextM).padStart(2, "0")}`;
}

function addMonthsToYearMonth(ym, deltaMonths) {
  const clean = String(ym || "").trim();
  const match = clean.match(/^(\d{4})-(\d{2})$/);
  if (!match) return "";
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  if (!Number.isFinite(year) || !Number.isFinite(monthIdx)) return "";
  const total = year * 12 + monthIdx + deltaMonths;
  const nextYear = Math.floor(total / 12);
  const nextMonth = ((total % 12) + 12) % 12 + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, "0")}`;
}

function getDaysInYearMonth(ym) {
  const clean = String(ym || "").trim();
  const match = clean.match(/^(\d{4})-(\d{2})$/);
  if (!match) return 30;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return 30;
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function getMonthEnd4DayStartDate(ym) {
  const clean = String(ym || "").trim();
  if (!/^\d{4}-\d{2}$/.test(clean)) return "";
  const days = getDaysInYearMonth(clean);
  const startDay = Math.max(1, days - 1);
  return `${clean}-${String(startDay).padStart(2, "0")}`;
}

function resolveBotBillingGate() {
  const openingDate = String(liveConfig.schoolOpeningDate || syncedSchoolMeta?.schoolOpeningDate || "").trim();
  const classesStartDate = String(liveConfig.classesStartDate || syncedSchoolMeta?.classesStartDate || "").trim();
  const gateDate = /^\d{4}-\d{2}-\d{2}$/.test(classesStartDate) ? classesStartDate : openingDate;
  const mode = String(liveConfig.monthlyFeeBillingMode || syncedSchoolMeta?.monthlyFeeBillingMode || "POST_STUDY_NEXT_MONTH").trim();
  const customStartMonth = String(liveConfig.monthlyFeeStartMonth || syncedSchoolMeta?.monthlyFeeStartMonth || "").trim();
  const customSlipStartDate = String(liveConfig.monthlyFeeSlipStartDate || syncedSchoolMeta?.monthlyFeeSlipStartDate || "").trim();

  let effectiveFeeStartMonth = "";
  let slipStartDate = "";
  if (mode === "CUSTOM_MONTH") {
    if (/^\d{4}-\d{2}-\d{2}$/.test(customSlipStartDate)) {
      slipStartDate = customSlipStartDate;
      effectiveFeeStartMonth = /^\d{4}-\d{2}$/.test(customStartMonth) ? customStartMonth : customSlipStartDate.slice(0, 7);
    } else if (/^\d{4}-\d{2}$/.test(customStartMonth)) {
      effectiveFeeStartMonth = customStartMonth;
      slipStartDate = getMonthEnd4DayStartDate(customStartMonth);
    }
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(gateDate)) {
    const studyYm = gateDate.slice(0, 7);
    effectiveFeeStartMonth = studyYm;
    slipStartDate = mode === "SAME_OPENING_MONTH" ? gateDate : getMonthEnd4DayStartDate(studyYm);
  } else {
    if (/^\d{4}-\d{2}-\d{2}$/.test(customSlipStartDate)) slipStartDate = customSlipStartDate;
    if (/^\d{4}-\d{2}$/.test(customStartMonth)) {
      effectiveFeeStartMonth = customStartMonth;
      if (!slipStartDate) slipStartDate = getMonthEnd4DayStartDate(customStartMonth);
    } else if (slipStartDate) {
      effectiveFeeStartMonth = slipStartDate.slice(0, 7);
    }
  }
  const holdUntilOpen = liveConfig.holdFeeSlipsUntilOpening !== false && syncedSchoolMeta?.holdFeeSlipsUntilOpening !== false;
  return { openingDate, classesStartDate, gateDate, mode, effectiveFeeStartMonth, slipStartDate, holdUntilOpen };
}

async function runMonthlyAutoFeeSlipQueueGenerator({ manual = false } = {}) {
  if (monthlySlipSchedulerRunning) return { ok: false, skipped: "already_running" };
  if (!supabase || !SCHOOL_ID || !liveConfig.enabled || liveConfig.outboxEnabled === false) {
    return { ok: false, skipped: "bot_or_outbox_disabled" };
  }
  const autoMode = String(liveConfig.monthlyFeeSlipAutoMode || "SAFE_4_DAY_30_31_1_2").toUpperCase();
  if (!manual && autoMode === "OFF") {
    return { ok: false, skipped: "monthly_auto_off" };
  }

  const ist = getIstDateParts();
  const mins = getIstMinutesOfDay();
  const gate = resolveBotBillingGate();

  // 1. Respect Padhai Start / School Opening Date, Activation State & First Billable Month before releasing monthly fee slips
  if (!manual && gate.holdUntilOpen) {
    if (gate.mode !== "CUSTOM_MONTH" && !isOpeningDateAnnounceActive() && !isClassesStartAnnounceActive()) {
      return { ok: true, skipped: "held_opening_and_classes_not_activated_yet" };
    }
    if (!gate.gateDate && !gate.slipStartDate && !gate.effectiveFeeStartMonth) {
      return { ok: true, skipped: "held_unconfigured_opening_date" };
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(gate.slipStartDate) && ist.ymd < gate.slipStartDate) {
      return { ok: true, skipped: `held_until_slip_start_${gate.slipStartDate}` };
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(gate.gateDate) && ist.ymd < gate.gateDate) {
      return { ok: true, skipped: `held_until_study_start_${gate.gateDate}` };
    }
  }

  // 2. Calendar-Aware Month-End Transition Window (12:05 AM IST onwards):
  //    4-Day Safe Spread: last 2 days of ending month (27/28 Feb, 29/30 Apr, 30/31 Jan) + days 1 & 2 of next month
  //    2-Day Express Spread: last day of ending month (28 Feb / 30 Apr / 31 Jan) + day 1 of next month
  const curYm = ist.ymd.slice(0, 7);
  const daysInCurMonth = getDaysInYearMonth(curYm);
  const isMonthEndLast1 = ist.day === daysInCurMonth;
  const isMonthEndLast2 = ist.day === Math.max(1, daysInCurMonth - 1);
  const isMonthStartFirst2 = ist.day === 1 || ist.day === 2;
  const isInSafe4DayWindow = isMonthEndLast2 || isMonthEndLast1 || isMonthStartFirst2;
  const isInExpress2DayWindow = isMonthEndLast1 || ist.day === 1;

  let isCustomFirstCycleWindow = false;
  if (gate.mode === "CUSTOM_MONTH" && /^\d{4}-\d{2}-\d{2}$/.test(gate.slipStartDate)) {
    const startMs = Date.parse(`${gate.slipStartDate}T00:00:00Z`);
    const curMs = Date.parse(`${ist.ymd}T00:00:00Z`);
    const diffDays = Math.round((curMs - startMs) / 86400000);
    if (diffDays >= 0 && diffDays <= 3) {
      isCustomFirstCycleWindow = true;
    }
  }

  const inDeliveryWindow = autoMode === "FAST_2_DAY_30_31_1"
    ? isInExpress2DayWindow || isCustomFirstCycleWindow
    : isInSafe4DayWindow || isCustomFirstCycleWindow;
  if (!manual && (!inDeliveryWindow || mins < 5)) {
    return { ok: false, skipped: "outside_monthly_window" };
  }

  const isMonthEndAdvanceDay = isMonthEndLast2 || isMonthEndLast1;
  const cycleMonthKey = isMonthEndAdvanceDay ? resolveNextBillingCycleKey(ist.ymd) : curYm;
  if (!manual && gate.holdUntilOpen && /^\d{4}-\d{2}$/.test(gate.effectiveFeeStartMonth) && cycleMonthKey < gate.effectiveFeeStartMonth) {
    return { ok: true, skipped: `held_until_billing_month_${gate.effectiveFeeStartMonth}` };
  }
  monthlySlipSchedulerRunning = true;

  try {
    await refreshOutboxFromSupabase();
    await fetchLatestPaidMapFromSupabase();

    const schedulerPath = `schools/${SCHOOL_ID}/whatsapp_bot_scheduler/main`;
    let schedState = {};
    try {
      const sRes = await supabase.from("kv_documents").select("data").eq("path", schedulerPath).maybeSingle();
      if (sRes?.data?.data && typeof sRes.data.data === "object") {
        schedState = sRes.data.data;
      }
    } catch {}

    if (!manual && schedState.monthlySlipQueuedCycle === cycleMonthKey) {
      return { ok: true, skipped: `already_queued_${cycleMonthKey}` };
    }

    const existingItems = Array.isArray(cachedOutboxDoc?.items) ? cachedOutboxDoc.items : [];
    const existingKeys = new Set(existingItems.map((i) => String(i?.dedupeKey || "")).filter(Boolean));
    const newlyQueued = [];
    const appPushMsgs = [];
    const schoolVars = getSchoolInfoVars();
    const monthLabel = new Date(`${cycleMonthKey}-01T00:00:00`).toLocaleDateString("en-IN", {
      month: "long",
      year: "numeric",
    });

    const entries = Object.entries(parentDirectory || {});
    for (const [phone10Raw, entry] of entries) {
      const phone10 = normalizePhone10(phone10Raw);
      if (phone10.length !== 10 || !Array.isArray(entry?.students)) continue;

      const unpaidKids = entry.students.filter((s) => {
        if (!s?.id) return false;
        // Admission-only balance should never trigger a monthly demand slip; only monthly dues trigger monthly slips
        const due = s.monthlyPendingDue !== undefined ? Number(s.monthlyPendingDue || 0) : Number(s.pendingDueAmount || 0);
        if (due <= 0) return false;
        const checkMonth = s.feeMonth || cycleMonthKey;
        if (!manual && gate.holdUntilOpen && /^\d{4}-\d{2}$/.test(gate.effectiveFeeStartMonth) && /^\d{4}-\d{2}$/.test(checkMonth) && checkMonth < gate.effectiveFeeStartMonth) {
          return false;
        }
        return !isStudentPaidLive(s.id, checkMonth).paid && !isStudentPaidLive(s.id, cycleMonthKey).paid;
      });
      if (unpaidKids.length === 0) continue;

      const dedupeKey = `monthly_slip__${cycleMonthKey}__${phone10}`;
      if (!existingKeys.has(dedupeKey)) {
        existingKeys.add(dedupeKey);
        const totalDue = unpaidKids.reduce((sum, k) => sum + Math.max(0, Number(k.monthlyPendingDue !== undefined ? k.monthlyPendingDue : k.pendingDueAmount || 0)), 0);
        const totalMonthly = unpaidKids.reduce((sum, k) => sum + Math.max(0, Number(k.monthlyAmount || 0)), 0);
        const totalArrears = unpaidKids.reduce((sum, k) => sum + Math.max(0, Number(k.oldArrears || 0)), 0);
        const isFamily = unpaidKids.length > 1;
        const nowIso = new Date().toISOString();

        newlyQueued.push({
          id: `mfs_${phone10}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          dedupeKey,
          kind: isFamily ? "FAMILY_FEE_DEMAND_PDF" : "FEE_DEMAND_PDF",
          status: "PENDING",
          priority: 5, // Daytime safe rotation (8:30 AM - 7:30 PM IST) across School SIM (9835763641) + Ehsan/Nadim backups
          phone10,
          parentName: entry.parentName || "Parent / Guardian",
          studentId: unpaidKids[0].id,
          studentName: unpaidKids.map((k) => k.name).join(", "),
          className: unpaidKids.map((k) => k.className).join(" / "),
          rollNo: unpaidKids[0].rollNo || "",
          month: unpaidKids[0].feeMonth || cycleMonthKey,
          monthLabel,
          amount: totalDue,
          balanceDue: totalDue,
          monthlyAmount: totalMonthly,
          oldArrears: totalArrears,
          upiId: syncedSchoolUpiInfo?.upiId || "",
          schoolName: schoolVars.schoolName,
          schoolAddress: schoolVars.address,
          schoolPhone: schoolVars.contact,
          dueDate: "10 तारीख तक",
          discountSlabs: schoolVars.discountSlabs || undefined,
          lastPaidAmount: unpaidKids[0].lastPaidAmount || 0,
          lastPaidDate: unpaidKids[0].lastPaidDate || "",
          lastDueAmount: unpaidKids[0].lastDueAmount || 0,
          lastDueDate: unpaidKids[0].lastDueDate || "",
          feeItems: !isFamily && Array.isArray(unpaidKids[0].unpaidFeeItems) ? unpaidKids[0].unpaidFeeItems : undefined,
          isSiblingDiscountAccount: unpaidKids.some((k) => Boolean(k.isSiblingDiscountAccount)),
          children: unpaidKids.map((k) => ({
            studentId: k.id,
            studentName: k.name,
            className: k.className || "",
            rollNo: k.rollNo || "",
            admissionNo: k.admissionNo || "",
            month: k.feeMonth || cycleMonthKey,
            monthLabel,
            monthlyAmount: Number(k.monthlyAmount || 0),
            oldArrears: Number(k.oldArrears || 0),
            balanceDue: Number(k.pendingDueAmount || 0),
            lastPaidAmount: Number(k.lastPaidAmount || 0),
            lastPaidDate: k.lastPaidDate || "",
            lastDueAmount: Number(k.lastDueAmount || 0),
            lastDueDate: k.lastDueDate || "",
            feeItems: Array.isArray(k.unpaidFeeItems) ? k.unpaidFeeItems : undefined,
            isSiblingDiscountAccount: Boolean(k.isSiblingDiscountAccount),
            siblingDiscountSummary: k.siblingDiscountSummary || undefined,
          })),
          includeNstaPrompt: !isParentOrStudentAppLoggedIn(entry, phone10, unpaidKids[0]?.id),
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      // Prepare zero-ban midnight App School Desk Alert for parents on NSTA App
      if (liveConfig.monthlySlipAppPushAtMidnight !== false) {
        for (const k of unpaidKids) {
          const msgId = `fee_cycle_${cycleMonthKey.replace(/[^0-9a-z]/gi, "_")}_${k.id}`;
          const dueVal = Math.max(0, Number(k.pendingDueAmount || 0));
          appPushMsgs.push({
            path: `schools/${SCHOOL_ID}/nsta_messages/${msgId}`,
            collection_path: `schools/${SCHOOL_ID}/nsta_messages`,
            doc_id: msgId,
            school_id: SCHOOL_ID,
            data: {
              id: msgId,
              schoolId: SCHOOL_ID,
              threadType: "SCHOOL_DESK",
              studentId: String(k.id),
              studentName: k.name,
              className: k.className || "",
              senderRole: "SCHOOL_ADMIN",
              senderName: `${schoolVars.schoolName} Office`,
              title: `📋 ${monthLabel} Fee Demand Slip Ready`,
              message: `${k.name} (${k.className || ""}) की ${monthLabel} माह की फीस स्लिप तैयार है। कुल बकाया: ₹${dueVal.toLocaleString("en-IN")}। कृपया App या स्कूल ऑफिस से 10 तारीख तक जमा कर 5% छूट का लाभ उठाएं।`,
              type: "FEE_SLIP_ALERT",
              createdAt: new Date().toISOString(),
              readByParent: false,
            },
            updated_at: new Date().toISOString(),
          });
        }
      }
    }

    if (newlyQueued.length > 0) {
      const mergedItems = [...newlyQueued, ...existingItems].slice(0, 800);
      cachedOutboxDoc = {
        ...cachedOutboxDoc,
        items: mergedItems,
        updatedAt: new Date().toISOString(),
      };
      await flushOutboxDocToSupabase();
    }

    // Write NSTA App School Desk midnight alerts in batches of 50
    for (let i = 0; i < appPushMsgs.length; i += 50) {
      try {
        await supabase.from("kv_documents").upsert(appPushMsgs.slice(i, i + 50), { onConflict: "path" });
      } catch {}
    }

    // Optionally nudge web push notification endpoint if configured
    if (appPushMsgs.length > 0 && liveConfig.portalUrl && process.env.CRON_SECRET) {
      try {
        await fetch(`${liveConfig.portalUrl.replace(/\/+$/, "")}/api/push-router?action=trigger-cron`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.CRON_SECRET}`,
          },
          body: JSON.stringify({ schoolId: SCHOOL_ID, reason: "monthly_fee_slip_midnight" }),
        }).catch(() => {});
      } catch {}
    }

    schedState.monthlySlipQueuedCycle = cycleMonthKey;
    schedState.monthlySlipQueuedCount = newlyQueued.length;
    schedState.monthlySlipAppAlertsCount = appPushMsgs.length;
    schedState.monthlySlipQueuedAt = new Date().toISOString();

    await supabase.from("kv_documents").upsert(
      {
        path: schedulerPath,
        collection_path: `schools/${SCHOOL_ID}/whatsapp_bot_scheduler`,
        doc_id: "main",
        school_id: SCHOOL_ID,
        data: schedState,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "path" }
    );

    if (newlyQueued.length > 0 || appPushMsgs.length > 0) {
      recordDebugEvent(0, "MONTHLY_FEE_SLIP_SCHEDULED", {
        cycle: cycleMonthKey,
        whatsappQueued: newlyQueued.length,
        appAlerts: appPushMsgs.length,
      });
    }

    return { ok: true, cycle: cycleMonthKey, whatsappQueued: newlyQueued.length, appAlerts: appPushMsgs.length };
  } catch (err) {
    console.warn("[Bot] Monthly fee slip queue generator warning:", err?.message || err);
    return { ok: false, error: String(err?.message || err) };
  } finally {
    monthlySlipSchedulerRunning = false;
  }
}

// ── SAFE 2-STEP VERIFICATION FOR UNREGISTERED / ALTERNATE PARENT NUMBERS ─────
function normalizeClassToken(rawClass) {
  const s = String(rawClass || "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  if (/(nursery|nursary|\bnur\b|play\s*group|\bpg\b)/i.test(s)) return "nursery";
  if (/\blkg\b/i.test(s)) return "lkg";
  if (/\bukg\b/i.test(s)) return "ukg";
  const numMatch = s.match(/(?:class|cls|kaksha|std)?\s*(\d{1,2})(?:th|st|nd|rd)?\b/i);
  if (numMatch) {
    const n = Number(numMatch[1]);
    if (n >= 1 && n <= 12) return String(n);
  }
  const romanMap = { i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10" };
  const cleaned = s.replace(/\b(?:class|cls|kaksha|std)\b/g, "").trim();
  if (romanMap[cleaned]) return romanMap[cleaned];
  const romanWord = s.match(/\b(?:class|cls|kaksha|std)\s+(x|ix|viii|vii|vi|iv|v|iii|ii|i)\b/i);
  if (romanWord && romanMap[romanWord[1].toLowerCase()]) return romanMap[romanWord[1].toLowerCase()];
  return cleaned;
}

function extractClassTokenFromQuery(text) {
  const s = String(text || "").toLowerCase().replace(/\./g, " ");
  if (/\b(nursery|nursary|nur)\b/i.test(s)) return "nursery";
  if (/\b(lkg|l\s*k\s*g)\b/i.test(s)) return "lkg";
  if (/\b(ukg|u\s*k\s*g)\b/i.test(s)) return "ukg";
  const explicitNum = s.match(/(?:class|cls|kaksha|std)\s*[-:]?\s*(\d{1,2})(?:th|st|nd|rd)?\b/i);
  if (explicitNum) {
    const n = Number(explicitNum[1]);
    if (n >= 1 && n <= 12) return String(n);
  }
  const ordinalNum = s.match(/\b(\d{1,2})(?:th|st|nd|rd)\b/i);
  if (ordinalNum) {
    const n = Number(ordinalNum[1]);
    if (n >= 1 && n <= 12) return String(n);
  }
  const romanMap = { i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10" };
  const romanExplicit = s.match(/(?:class|cls|kaksha|std)\s*[-:]?\s*(x|ix|viii|vii|vi|iv|v|iii|ii|i)\b/i);
  if (romanExplicit && romanMap[romanExplicit[1].toLowerCase()]) {
    return romanMap[romanExplicit[1].toLowerCase()];
  }
  return "";
}

const ALT_LOOKUP_STOPWORDS = new Set([
  "ka", "ki", "ke", "ko", "me", "se", "hai", "hain", "ho", "tha", "thi", "the", "aur", "ya", "par",
  "batao", "bataiye", "bataye", "batana", "check", "kare", "karein", "karo", "karna", "please", "pls", "plz",
  "sir", "mam", "madam", "ji", "hello", "hii", "hi", "class", "cls", "kaksha", "std", "student", "students",
  "name", "naam", "nama", "father", "fathers", "pita", "papa", "roll", "number", "no", "num",
  "registered", "register", "ragister", "rasister", "mobile", "mobil", "phone", "mob", "last", "ank", "digit", "digits",
  "aakhiri", "akhiri", "full", "poora", "pura", "attendance", "present", "absent", "haziri",
  "fee", "fees", "feee", "fe", "fess", "phis", "dues", "due", "baki", "bakaya", "paisa", "paise", "jama", "hisab", "dena", "clear", "pending", "paid", "receipt", "rasid", "slip", "demand", "feeslip", "pdf", "homework", "diary",
  "result", "marks", "marksheet", "exam", "admit", "card", "leave", "chhutti", "chutti", "arji",
  "mera", "meri", "mere", "bacha", "bachcha", "baccha", "bache", "bachhe", "bachche", "beta", "beti",
  "kitna", "kitni", "kitne", "kya", "kab", "kahan", "kaun", "hoga", "milega", "aaj", "kal", "iska", "uski", "uska",
  "add", "nahi", "na", "padhta", "padhti", "padhte", "chahiye", "detail", "details", "deteles", "sab", "bhi", "pata"
]);

function extractStaffNonClassTokens(text) {
  const stripped = String(text || "")
    .toLowerCase()
    .replace(/\b(?:class|cls|kaksha|std)\s*[-:]?\s*(?:\d{1,2}(?:th|st|nd|rd)?|nursery|nursary|nur|lkg|ukg|x|ix|viii|vii|vi|iv|v|iii|ii|i)\b/gi, " ")
    .replace(/\b(?:nursery|nursary|nur|lkg|l\.k\.g|ukg|u\.k\.g|\d{1,2}(?:th|st|nd|rd))\b/gi, " ")
    .replace(/\b\d{1,2}\b/g, " ");
  return extractCleanTokens(stripped, 2);
}

function formatClassDisplay(classToken) {
  if (!classToken) return "";
  if (classToken === "nursery") return "Nursery";
  if (classToken === "lkg") return "L.K.G.";
  if (classToken === "ukg") return "U.K.G.";
  return `Class ${classToken}`;
}

function makeProgressBar(pct) {
  const filled = Math.min(10, Math.max(0, Math.round(pct / 10)));
  return `[${"█".repeat(filled)}${"░".repeat(10 - filled)}]`;
}

const HONORIFIC_PREFIXES = new Set([
  "mr", "mrs", "ms", "shri", "smt", "late", "md", "mohd", "muhammad", "mohammad", "sk", "dr"
]);

const OPTIONAL_SUFFIX_TOKENS = new Set([
  "kumar", "kumari", "devi", "begum", "khatoon"
]);

function phoneticSimplify(word) {
  return String(word || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/ph/g, "f")
    .replace(/sh/g, "s")
    .replace(/q/g, "k")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/aa/g, "a")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/uu/g, "u")
    .replace(/au/g, "o")
    .replace(/ou/g, "o")
    .replace(/(.)\1+/g, "$1");
}

function withinEditDist1(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      if (a.length > b.length) i += 1;
      else if (b.length > a.length) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  if (i < a.length || j < b.length) edits += 1;
  return edits <= 1;
}

function fuzzyWordMatch(targetWord, queryWordSet) {
  if (!targetWord || !queryWordSet || queryWordSet.size === 0) return false;
  if (queryWordSet.has(targetWord)) return true;
  const pTarget = phoneticSimplify(targetWord);
  for (const qw of queryWordSet) {
    if (!qw) continue;
    const pQw = phoneticSimplify(qw);
    if (pQw === pTarget) return true;
    if (targetWord.length >= 4 && qw.length >= 4 && targetWord[0] === qw[0] && withinEditDist1(targetWord, qw)) {
      return true;
    }
    if (pTarget.length >= 4 && pQw.length >= 4 && pTarget[0] === pQw[0] && withinEditDist1(pTarget, pQw)) {
      return true;
    }
    if (targetWord.length >= 5 && qw.length >= 5 && withinEditDist1(targetWord, qw)) {
      return true;
    }
  }
  return false;
}

function extractCleanTokens(str, minLen = 2) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= minLen && !ALT_LOOKUP_STOPWORDS.has(w));
}

function normalizeAdmNo(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

function buildDobVariantKeys(rawDob) {
  const s = String(rawDob || "").trim();
  if (!s) return [];
  const keys = new Set();
  const ymd = s.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (ymd) {
    const [, yyyy, mmRaw, ddRaw] = ymd;
    const dd = ddRaw.padStart(2, "0");
    const mm = mmRaw.padStart(2, "0");
    keys.add(`${dd}${mm}${yyyy}`);
    keys.add(`${yyyy}${mm}${dd}`);
  }
  const dmy = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (dmy) {
    const [, ddRaw, mmRaw, yrRaw] = dmy;
    const dd = ddRaw.padStart(2, "0");
    const mm = mmRaw.padStart(2, "0");
    const yyyy = yrRaw.length === 2 ? `${Number(yrRaw) > 40 ? "19" : "20"}${yrRaw}` : yrRaw;
    keys.add(`${dd}${mm}${yyyy}`);
    keys.add(`${yyyy}${mm}${dd}`);
  }
  const monthNames = {
    jan: "01", january: "01", feb: "02", february: "02", mar: "03", march: "03",
    apr: "04", april: "04", may: "05", jun: "06", june: "06", jul: "07", july: "07",
    aug: "08", august: "08", sep: "09", sept: "09", september: "09",
    oct: "10", october: "10", nov: "11", november: "11", dec: "12", december: "12",
  };
  const named = s.toLowerCase().match(/\b(\d{1,2})\s+([a-z]{3,9})[\s,.-]+(\d{2,4})\b/);
  if (named && monthNames[named[2]]) {
    const dd = named[1].padStart(2, "0");
    const mm = monthNames[named[2]];
    const yrRaw = named[3];
    const yyyy = yrRaw.length === 2 ? `${Number(yrRaw) > 40 ? "19" : "20"}${yrRaw}` : yrRaw;
    keys.add(`${dd}${mm}${yyyy}`);
    keys.add(`${yyyy}${mm}${dd}`);
  }
  const digitsOnly = s.replace(/\D/g, "");
  if (digitsOnly.length === 8) keys.add(digitsOnly);
  return Array.from(keys);
}

function extractDobCandidatesFromText(text) {
  const s = String(text || "");
  if (!s) return [];
  const keys = new Set();
  const patterns = [
    /\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/g,
    /\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g,
    /\b\d{1,2}\s+(?:jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)[\s,.-]+\d{2,4}\b/gi,
  ];
  for (const pat of patterns) {
    for (const m of s.matchAll(pat)) {
      for (const k of buildDobVariantKeys(m[0])) keys.add(k);
    }
  }
  return Array.from(keys);
}

function extractAdmCandidatesFromText(text) {
  const s = String(text || "");
  if (!s) return [];
  const out = new Set();
  for (const m of s.matchAll(/\b(?:LIFE|LMPS|REG|ADM|SCH|APP)[-\s/]*[A-Z0-9]{1,8}(?:[-\s/]*[A-Z0-9]{1,8})*\b/gi)) {
    const n = normalizeAdmNo(m[0]);
    if (n.length >= 4) out.add(n);
  }
  for (const m of s.matchAll(/(?:admission|adm|registration|reg|application|app)\s*(?:no\.?|number|id)?\s*[:#=-]?\s*([a-z0-9][a-z0-9\-\/]{2,24})/gi)) {
    const n = normalizeAdmNo(m[1]);
    if (n.length >= 3) out.add(n);
  }
  return Array.from(out);
}

function extractMeaningfulPersonTokens(rawName, excludeTokens = []) {
  const rawTokens = String(rawName || "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const withoutHonorifics = rawTokens.filter((w) => !HONORIFIC_PREFIXES.has(w));
  const coreTokens = withoutHonorifics.filter(
    (w) => w.length >= 3 && !OPTIONAL_SUFFIX_TOKENS.has(w) && !excludeTokens.includes(w)
  );
  const fallbackTokens = withoutHonorifics.filter((w) => !excludeTokens.includes(w));
  return {
    rawNorm: rawTokens.join(" "),
    meaningfulTokens: coreTokens.length > 0 ? coreTokens : fallbackTokens.length > 0 ? fallbackTokens : rawTokens,
  };
}

function mergeNonEmptyStudentFields(base, incoming) {
  const out = { ...(base || {}) };
  for (const [k, v] of Object.entries(incoming || {})) {
    if (v === undefined || v === null) continue;
    if (typeof v === "string" && v.trim() === "" && typeof out[k] === "string" && out[k].trim() !== "") {
      continue;
    }
    if (Array.isArray(v) && v.length === 0 && Array.isArray(out[k]) && out[k].length > 0) {
      continue;
    }
    out[k] = v;
  }
  return out;
}

function rebuildStudentSearchIndex() {
  const byKey = new Map();

  const upsertStudent = (stu, extraPhone10 = "") => {
    if (!stu || !stu.name) return;
    const key = stu.id || `${String(stu.name).toLowerCase()}|${String(stu.className || "").toLowerCase()}`;
    let rec = byKey.get(key);
    if (!rec) {
      rec = {
        student: { ...stu },
        phones: new Set(),
        last4: new Set(),
      };
      byKey.set(key, rec);
    } else {
      rec.student = mergeNonEmptyStudentFields(rec.student, stu);
    }
    if (Array.isArray(stu.phoneLast4)) {
      for (const l4 of stu.phoneLast4) {
        const clean4 = String(l4 || "").replace(/\D/g, "").slice(-4);
        if (clean4.length === 4) rec.last4.add(clean4);
      }
    }
    if (Array.isArray(stu.phones)) {
      for (const sp of stu.phones) {
        const sp10 = normalizePhone10(sp);
        if (sp10.length === 10) {
          rec.phones.add(sp10);
          rec.last4.add(sp10.slice(-4));
        }
      }
    }
    const p10 = normalizePhone10(extraPhone10);
    if (p10.length === 10) {
      rec.phones.add(p10);
      rec.last4.add(p10.slice(-4));
    }
  };

  if (Array.isArray(syncedStudentLookup)) {
    for (const s of syncedStudentLookup) {
      upsertStudent(s);
    }
  }
  if (parentDirectory && typeof parentDirectory === "object") {
    for (const [p10, pObj] of Object.entries(parentDirectory)) {
      const list = Array.isArray(pObj?.students) ? pObj.students : [];
      for (const s of list) {
        upsertStudent(s, p10);
      }
    }
  }

  studentSearchIndex = Array.from(byKey.values()).map((rec) => {
    const stu = rec.student;
    const nameTokens = extractCleanTokens(stu.name, 2);
    const fatherParsed = extractMeaningfulPersonTokens(stu.fatherName, nameTokens);
    const motherParsed = extractMeaningfulPersonTokens(stu.motherName, nameTokens);
    const dobKeys = buildDobVariantKeys(stu.dob || stu.dateOfBirth || "");
    const admNoNorm = normalizeAdmNo(stu.admissionNo || stu.registrationNo || "");

    return {
      student: stu,
      nameNorm: nameTokens.join(" "),
      nameTokens,
      classToken: normalizeClassToken(stu.className || stu.classId || ""),
      fatherNorm: fatherParsed.rawNorm,
      fatherTokens: fatherParsed.meaningfulTokens,
      motherNorm: motherParsed.rawNorm,
      motherTokens: motherParsed.meaningfulTokens,
      dobKeys,
      admNoNorm,
      rollNorm: String(stu.rollNo || "").trim().toLowerCase(),
      registeredPhones: Array.from(rec.phones),
      last4List: Array.from(rec.last4),
    };
  });
}

function parseVerificationSignals(combinedText, { verifyStepOnlyText = "", isActiveVerifyStep = false } = {}) {
  const combined = String(combinedText || "");
  const combinedLower = combined.toLowerCase();
  const compactLower = normalizeAdmNo(combined);
  const classToken = extractClassTokenFromQuery(combined);
  const wordSet = new Set(extractCleanTokens(combined, 2));
  const verifyWordSet = new Set(extractCleanTokens(verifyStepOnlyText || combined, 2));

  const phones10 = [];
  for (const m of combined.matchAll(/(?:\+?91[\s-]?)?([6-9]\d{9})\b/g)) {
    phones10.push(m[1]);
  }
  const dobKeys = extractDobCandidatesFromText(combined);
  const dobYears = new Set(dobKeys.map((k) => k.slice(-4)).concat(dobKeys.map((k) => k.slice(0, 4))));
  const digits4 = [];
  for (const m of combined.matchAll(/\b(\d{4})\b/g)) {
    const val = m[1];
    if (dobYears.has(val) && !/(last|aakhiri|akhiri|digit|digits|mobile|phone|code|pin)\D*\b\d{4}\b/i.test(combined)) {
      continue;
    }
    if (/^20(2[4-9]|30)$/.test(val) && !/(last|aakhiri|akhiri|digit|digits|mobile|phone|number|code|pin)\D*\b20(2[4-9]|30)\b/i.test(combined)) {
      continue;
    }
    digits4.push(val);
  }
  const rollExplicitMatch = combined.match(/(?:roll(?:\s*no\.?|\s*number)?\s*[:#=-]?\s*)([a-z0-9]{1,5})\b/i);
  const trimmedStep = String(verifyStepOnlyText || "").trim();
  const bareRollMatch =
    isActiveVerifyStep && /^\d{1,3}$/.test(trimmedStep) && trimmedStep !== "0" ? trimmedStep : "";
  const rollToken = (rollExplicitMatch ? rollExplicitMatch[1] : bareRollMatch).toLowerCase();
  const admCandidates = extractAdmCandidatesFromText(combined);

  return {
    combined,
    combinedLower,
    compactLower,
    classToken,
    wordSet,
    verifyWordSet,
    phones10,
    digits4,
    dobKeys,
    rollToken,
    admCandidates,
  };
}

function evaluateStudentVerificationMatch(entry, signals, { nameQuerySource = "" } = {}) {
  const nameLower = String(nameQuerySource || signals.combined || "").toLowerCase();
  const nameWordSet = nameQuerySource ? new Set(extractCleanTokens(nameQuerySource, 2)) : signals.wordSet;

  const fullInText = entry.nameNorm.length >= 3 && nameLower.includes(entry.nameNorm);
  const allNameTokens = entry.nameTokens.length > 0 && entry.nameTokens.every((t) => fuzzyWordMatch(t, nameWordSet));
  const firstTok = entry.nameTokens[0];
  const firstNameMatch = Boolean(firstTok && firstTok.length >= 3 && fuzzyWordMatch(firstTok, nameWordSet));
  const coreNameMatch = entry.nameTokens.some(
    (t) => !HONORIFIC_PREFIXES.has(t) && t.length >= 3 && fuzzyWordMatch(t, nameWordSet)
  );

  let nameScore = 0;
  if (fullInText) nameScore = 3;
  else if (allNameTokens) nameScore = 2;
  else if (firstNameMatch || coreNameMatch) nameScore = 1;

  const hasName = nameScore > 0;
  const hasClass = Boolean(signals.classToken && entry.classToken && signals.classToken === entry.classToken);
  const hasPhone10 = signals.phones10.some((p) => entry.registeredPhones.includes(p));
  const hasPhone4 = signals.digits4.some((d4) => entry.last4List.includes(d4));
  const hasRoll = Boolean(signals.rollToken && entry.rollNorm && signals.rollToken === entry.rollNorm);
  const hasFather =
    entry.fatherTokens.length > 0 &&
    entry.fatherTokens.some(
      (ft) => ft.length >= 3 && (fuzzyWordMatch(ft, signals.verifyWordSet) || signals.combinedLower.includes(ft))
    );
  const hasMother =
    entry.motherTokens.length > 0 &&
    entry.motherTokens.some(
      (mt) => mt.length >= 3 && (fuzzyWordMatch(mt, signals.verifyWordSet) || signals.combinedLower.includes(mt))
    );
  const hasDob = Boolean(entry.dobKeys.length > 0 && signals.dobKeys.some((dk) => entry.dobKeys.includes(dk)));
  const hasAdmNo = Boolean(
    entry.admNoNorm &&
      entry.admNoNorm.length >= 4 &&
      (signals.admCandidates.includes(entry.admNoNorm) || signals.compactLower.includes(entry.admNoNorm))
  );

  const matchedFactors = [];
  if (hasName) matchedFactors.push("name");
  if (hasClass) matchedFactors.push("class");
  if (hasFather) matchedFactors.push("father");
  if (hasMother) matchedFactors.push("mother");
  if (hasDob) matchedFactors.push("dob");
  if (hasAdmNo) matchedFactors.push("admNo");
  if (hasPhone10) matchedFactors.push("phone10");
  else if (hasPhone4) matchedFactors.push("phone4");
  if (hasRoll) matchedFactors.push("roll");

  const hasIdentifyingFactor = Boolean(
    hasPhone10 || hasPhone4 || hasAdmNo || hasDob || hasMother || hasRoll || (hasFather && hasClass)
  );
  // Unlock if ANY 3 matching fields across the 7-field pool (+ Roll No),
  // OR full 10-digit Registered Phone + ANY confirming student/parent identifier,
  // OR unique Admission/Reg No + ANY confirming identifier
  const isThreeMatchPass = matchedFactors.length >= 3 && hasIdentifyingFactor;
  const isFullNamePlusPhone10 = Boolean(hasPhone10 && (hasName || hasFather || hasMother || hasAdmNo || hasDob || hasRoll));
  const isUniqueAdmPlusConfirm = Boolean(hasAdmNo && (hasName || hasFather || hasMother || hasDob || hasPhone10 || hasPhone4 || hasRoll));

  if (!isThreeMatchPass && !isFullNamePlusPhone10 && !isUniqueAdmPlusConfirm) {
    return null;
  }

  // Prevent mismatched explicit class unless unique Admission No or Full 10-digit phone confirmed
  if (signals.classToken && entry.classToken && signals.classToken !== entry.classToken && !hasAdmNo && !hasPhone10) {
    return null;
  }

  const factorScore =
    (hasAdmNo ? 7 : 0) +
    (hasPhone10 ? 6 : 0) +
    (hasDob ? 5 : 0) +
    (hasPhone4 ? 4 : 0) +
    (hasMother ? 4 : 0) +
    (hasRoll ? 3 : 0) +
    (hasFather ? 3 : 0) +
    (hasClass ? 2 : 0) +
    nameScore;

  return {
    entry,
    nameScore,
    matchedFactors,
    hasStrongUniqueId: hasPhone10 || hasPhone4 || hasAdmNo || hasDob || hasRoll,
    factorScore,
  };
}

function resolveParentContext(chatKey, senderPhone10) {
  const direct = senderPhone10 ? parentDirectory[senderPhone10] : null;
  if (direct && Array.isArray(direct.students) && direct.students.length > 0) {
    return { parentMatch: direct, isRegisteredParent: true, isAltVerified: false };
  }
  if (chatKey) {
    const altSess = verifiedAltSessions.get(chatKey);
    if (altSess) {
      if (Date.now() <= altSess.expiresAt && Array.isArray(altSess.students) && altSess.students.length > 0) {
        return { parentMatch: altSess, isRegisteredParent: true, isAltVerified: true };
      }
      verifiedAltSessions.delete(chatKey);
    }
  }
  return { parentMatch: null, isRegisteredParent: false, isAltVerified: false };
}

function extractBareClassWhenAsked(trimmed) {
  const explicit = extractClassTokenFromQuery(trimmed);
  if (explicit) return explicit;
  const s = String(trimmed || "").trim().toLowerCase();
  if (/^(10|[1-9])$/.test(s)) return s;
  const romanMap = { i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10" };
  return romanMap[s] || "";
}

function extractNameCandidateFromStep(trimmed) {
  const withoutLabels = String(trimmed || "")
    .replace(/\b(class|cls|kaksha|std)\s*[-:]?\s*(nursery|nursary|nur|lkg|ukg|\d{1,2}(?:th|st|nd|rd)?|x|ix|viii|vii|vi|iv|v|iii|ii|i)\b/gi, " ")
    .replace(/\b(father(?:'s)?(?:\s*name)?|pita(?:\s*ka\s*naam)?|mother(?:'s)?(?:\s*name)?|mata(?:\s*ka\s*naam)?|dob|birth|roll(?:\s*no\.?|\s*number)?|admission(?:\s*no\.?)?|reg(?:istration)?(?:\s*no\.?)?|registered|mobile|phone)\s*[:=-]?/gi, " ");
  const words = extractCleanTokens(withoutLabels, 2).filter((w) => !/^\d+$/.test(w));
  if (words.length === 0 || words.length > 4) return "";
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

function recordChatHistoryTurn(chatKey, userText, botText) {
  if (!chatKey) return;
  const prev = chatHistoryMap.get(chatKey) || [];
  const nowAt = Date.now();
  const next = [...prev];
  if (userText) next.push({ role: "user", text: String(userText).slice(0, 600), at: nowAt });
  if (botText) next.push({ role: "bot", text: String(botText).slice(0, 900), at: nowAt });
  chatHistoryMap.set(chatKey, next.slice(-10));
}

function getRecentUserContextText(chatKey, maxMsgs = 4, maxAgeMs = 15 * 60 * 1000) {
  if (!chatKey) return "";
  const hist = chatHistoryMap.get(chatKey);
  if (!Array.isArray(hist) || hist.length === 0) return "";
  const now = Date.now();
  return hist
    .filter((h) => h && h.role === "user" && h.text && (!h.at || now - h.at <= maxAgeMs))
    .slice(-maxMsgs)
    .map((h) => h.text)
    .join("\n");
}

function searchStudentsForStaff({ query = "", classHint = "" } = {}) {
  const clsToken = classHint ? extractBareClassWhenAsked(classHint) || normalizeClassToken(classHint) : "";
  const qWords = extractCleanTokens(query, 2);
  const qWordSet = new Set(qWords);
  const qLower = String(query || "").toLowerCase().trim();
  const phones10 = Array.from(String(query || "").matchAll(/(?:\+?91[\s-]?)?([6-9]\d{9})\b/g)).map((m) => m[1]);
  const admQueries = extractAdmCandidatesFromText(query);

  const scored = [];
  for (const entry of studentSearchIndex) {
    if (clsToken && entry.classToken && entry.classToken !== clsToken) continue;

    if (admQueries.length > 0 && entry.admNoNorm && admQueries.includes(entry.admNoNorm)) {
      scored.push({ entry, score: 12 });
      continue;
    }

    if (phones10.length > 0 && phones10.some((p) => entry.registeredPhones.includes(p))) {
      scored.push({ entry, score: 10 });
      continue;
    }

    if (qWords.length === 0 && clsToken) {
      scored.push({ entry, score: 1 });
      continue;
    }

    if (qWords.length === 0) continue;

    const fullInText = entry.nameNorm.length >= 3 && qLower.includes(entry.nameNorm);
    const allTokens = entry.nameTokens.length > 0 && entry.nameTokens.every((t) => fuzzyWordMatch(t, qWordSet));
    const firstTok = entry.nameTokens[0];
    const firstMatch = Boolean(firstTok && firstTok.length >= 3 && fuzzyWordMatch(firstTok, qWordSet));
    const anyTokenMatch = entry.nameTokens.some((t) => t.length >= 3 && fuzzyWordMatch(t, qWordSet));
    const fatherMatch = entry.fatherTokens.some((ft) => ft.length >= 3 && fuzzyWordMatch(ft, qWordSet));
    const motherMatch = entry.motherTokens.some((mt) => mt.length >= 3 && fuzzyWordMatch(mt, qWordSet));

    let score = 0;
    if (fullInText) score = 8;
    else if (allTokens) score = 6;
    else if (firstMatch) score = 4;
    else if (anyTokenMatch) score = 3;
    else if (fatherMatch || motherMatch) score = 2;

    if (score > 0) {
      if (clsToken && entry.classToken === clsToken) score += 2;
      scored.push({ entry, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, qWords.length === 0 && clsToken ? 12 : 6).map(({ entry }) => ({
    id: entry.student.id,
    name: entry.student.name,
    className: entry.student.className,
    section: entry.student.section || "",
    rollNo: entry.student.rollNo || "",
    admissionNo: entry.student.admissionNo || "",
    dob: entry.student.dob || "",
    gender: entry.student.gender || "",
    fatherName: entry.student.fatherName || "",
    motherName: entry.student.motherName || "",
    address: entry.student.address || "",
    joinDate: entry.student.joinDate || "",
    bloodGroup: entry.student.bloodGroup || "",
    category: entry.student.category || "",
    apaarId: entry.student.apaarId || "",
    aadhaarLast4: entry.student.aadhaarLast4 || "",
    monthlyFeeRate: Number(entry.student.monthlyFeeRate || 0),
    phones: entry.registeredPhones || [],
    todayAttendance: entry.student.todayAttendance || "",
    monthlyAttendanceSummary: entry.student.monthlyAttendanceSummary || "",
    recentAttendanceDates: entry.student.recentAttendanceDates || [],
    feeStatus: entry.student.feeStatus || "",
    pendingDueAmount: Number(entry.student.pendingDueAmount || 0),
    pendingMonths: entry.student.pendingMonths || [],
    totalPaidThisSession: Number(entry.student.totalPaidThisSession || 0),
    admissionDueBalance: Number(entry.student.admissionDueBalance || 0),
    previousSessionDue: Number(entry.student.previousSessionDue || 0),
    concessionReason: entry.student.concessionReason || "",
    isFreeEducation: Boolean(entry.student.isFreeEducation),
    recentReceipts: entry.student.recentReceipts || [],
    latestPaidReceipt: entry.student.latestPaidReceipt || null,
    latestAdmissionReceipt: entry.student.latestAdmissionReceipt || null,
    latestHomework: entry.student.latestHomework || "",
    homeworkList: entry.student.homeworkList || [],
    recentLectures: entry.student.recentLectures || [],
    latestExamResult: entry.student.latestExamResult || "",
    allExamResults: entry.student.allExamResults || [],
    marksheetPublished: isMarksheetPublishedForStudent(entry.student),
    upcomingExamSchedule: entry.student.upcomingExamSchedule || "",
    admitCardPublished: Boolean(getPublishedAdmitConfigForStudent(entry.student)),
    recentLeaves: entry.student.recentLeaves || [],
    classTeacherName: entry.student.classTeacherName || "",
    subjectTeachers: entry.student.subjectTeachers || [],
    busInfo: entry.student.busInfo || "",
    busRoute: entry.student.busRoute || "",
    busStop: entry.student.busStop || "",
  }));
}

function hasMatchedStudentNameInText(text) {
  if (!text || studentSearchIndex.length === 0) return false;
  const wordSet = new Set(extractCleanTokens(text, 3));
  const admCandidates = extractAdmCandidatesFromText(text);
  const lower = String(text || "").toLowerCase();
  for (const entry of studentSearchIndex) {
    if (entry.admNoNorm && admCandidates.includes(entry.admNoNorm)) return true;
    if (entry.nameNorm.length >= 3 && lower.includes(entry.nameNorm)) return true;
    if (
      wordSet.size > 0 &&
      entry.nameTokens.some(
        (t) => !HONORIFIC_PREFIXES.has(t) && t.length >= 3 && fuzzyWordMatch(t, wordSet)
      )
    ) {
      return true;
    }
  }
  return false;
}

function isSameStudentDuplicateCandidate(a, b) {
  if (!a?.entry || !b?.entry) return false;
  const admA = a.entry.admNoNorm;
  const admB = b.entry.admNoNorm;
  if (admA && admB && admA === admB) return true;
  const nameA = a.entry.nameNorm;
  const nameB = b.entry.nameNorm;
  const fatherA = a.entry.fatherNorm;
  const fatherB = b.entry.fatherNorm;
  if (nameA && nameB && nameA === nameB && fatherA && fatherB && fatherA === fatherB) return true;
  return false;
}

function getStudentCompletenessScore(stu, phonesArr = []) {
  let score = 0;
  if (stu?.className && !/^other$/i.test(String(stu.className).trim())) score += 4;
  if (Array.isArray(phonesArr) && phonesArr.length > 0) score += 4;
  if (Array.isArray(stu?.phoneLast4) && stu.phoneLast4.length > 0) score += 2;
  if (stu?.admissionNo) score += 2;
  if (Number(stu?.pendingDueAmount || 0) > 0) score += 2;
  if (stu?.feeStatus && !/nahi mila/i.test(stu.feeStatus)) score += 1;
  if (stu?.fatherName) score += 1;
  return score;
}

function deduplicateStudentList(studentsList) {
  const bestByIdentity = new Map();
  for (const s of studentsList || []) {
    if (!s || !s.name) continue;
    const admKey = normalizeAdmNo(s.admissionNo || s.registrationNo || "");
    const nameFatherKey = `${extractCleanTokens(s.name, 2).join(" ")}|${extractMeaningfulPersonTokens(s.fatherName, []).rawNorm}`;
    const identityKey = admKey ? `adm:${admKey}` : nameFatherKey !== "|" ? `nf:${nameFatherKey}` : `id:${s.id || s.name}`;
    const prev = bestByIdentity.get(identityKey);
    if (!prev || getStudentCompletenessScore(s) > getStudentCompletenessScore(prev)) {
      bestByIdentity.set(identityKey, prev ? mergeNonEmptyStudentFields(prev, s) : s);
    } else {
      bestByIdentity.set(identityKey, mergeNonEmptyStudentFields(s, prev));
    }
  }
  return Array.from(bestByIdentity.values());
}

function trySilentVerifyFromCombinedText({ slotId, chatKey, senderPhone10, senderName, incomingText }) {
  const recentText = getRecentUserContextText(chatKey, 4, 15 * 60 * 1000);
  const combined = [recentText, incomingText].filter(Boolean).join("\n");
  if (!combined.trim() || studentSearchIndex.length === 0) return null;

  const signals = parseVerificationSignals(combined);
  if (
    signals.phones10.length === 0 &&
    signals.digits4.length === 0 &&
    signals.admCandidates.length === 0 &&
    signals.dobKeys.length === 0 &&
    !signals.rollToken &&
    signals.wordSet.size < 2
  ) {
    return null;
  }

  const matched = [];
  for (const entry of studentSearchIndex) {
    if (!entry.nameTokens.length) continue;
    const evalRes = evaluateStudentVerificationMatch(entry, signals);
    if (evalRes) matched.push(evalRes);
  }

  if (matched.length === 0) return null;
  matched.sort(
    (a, b) =>
      b.factorScore - a.factorScore ||
      b.matchedFactors.length - a.matchedFactors.length ||
      b.nameScore - a.nameScore ||
      getStudentCompletenessScore(b.entry.student, b.entry.registeredPhones) -
        getStudentCompletenessScore(a.entry.student, a.entry.registeredPhones)
  );
  const topScore = matched[0].factorScore;
  const topCandidates = matched.filter((c) => c.factorScore === topScore);
  const firstPhones = new Set(topCandidates[0].entry.registeredPhones);
  const allSameFamily =
    topCandidates.length === 1 ||
    topCandidates.every((c) => isSameStudentDuplicateCandidate(topCandidates[0], c)) ||
    (firstPhones.size > 0 && topCandidates.every((c) => c.entry.registeredPhones.some((p) => firstPhones.has(p))));

  if (!allSameFamily && !topCandidates[0].hasStrongUniqueId) {
    return null;
  }

  const familyPhoneSet = new Set();
  for (const c of topCandidates) {
    for (const rp of c.entry.registeredPhones || []) {
      if (rp && rp.length === 10) familyPhoneSet.add(rp);
    }
  }
  const expandedMap = new Map();
  for (const c of topCandidates) {
    const s = c.entry.student;
    expandedMap.set(s.id || `${s.name}|${s.className}`, s);
  }
  for (const fp of familyPhoneSet) {
    const famEntry = parentDirectory[fp];
    if (famEntry && Array.isArray(famEntry.students)) {
      for (const sib of famEntry.students) {
        const k = sib.id || `${sib.name}|${sib.className}`;
        if (!expandedMap.has(k)) expandedMap.set(k, sib);
      }
    }
  }
  const picked = deduplicateStudentList(Array.from(expandedMap.values()));
  const verifiedSession = {
    expiresAt: Date.now() + 30 * 60 * 1000,
    parentName: picked[0]?.fatherName || picked[0]?.motherName || "Parent / Guardian",
    students: picked,
    verifiedFromPhone10: senderPhone10 || "",
    matchedFactors: topCandidates[0].matchedFactors,
  };
  verifiedAltSessions.set(chatKey, verifiedSession);
  pendingAltVerification.delete(chatKey);

  const kidNames = picked.map((s) => `${s.name} (${s.className})`).join(", ");
  recordChatLog({
    slotId,
    phone: senderPhone10,
    senderName: verifiedSession.parentName || senderName,
    senderType: "PARENT",
    queryType: "AUTO_3MATCH_UNLOCK",
    incomingText: incomingText,
    replyPreview: `3-Match auto unlocked (${topCandidates[0].matchedFactors.join("+")}) for ${kidNames}`,
  });
  return verifiedSession;
}

async function tryVerifyOrPromptAlternateParent({ slotId, chatKey, senderPhone10, senderName, incomingText }) {
  const info = getSchoolInfoVars();
  const pending = pendingAltVerification.get(chatKey);
  const hasActivePending = Boolean(pending && Date.now() - pending.at < 15 * 60 * 1000);
  if (pending && !hasActivePending) {
    pendingAltVerification.delete(chatKey);
  }

  const trimmed = String(incomingText || "").trim();
  const choiceNum = parseMenuOptionChoice(trimmed);
  if (isGreetingOrMenuCommand(trimmed) || (choiceNum !== null && choiceNum >= 1 && choiceNum <= 4 && !hasActivePending)) {
    pendingAltVerification.delete(chatKey);
    return { handled: false };
  }
  if (hasActivePending && isGreetingOrMenuCommand(trimmed)) {
    pendingAltVerification.delete(chatKey);
    return { handled: false };
  }

  const hasPersonalStudentIntent =
    /(attendance|absent|present|haziri|homework|diary|result|marksheet|mark\s*sheet|report\s*card|dues|baki|kitna\s*dena|rasid|raseed|rashid|receipt|recipt|resipt|reciept|fee\s*slip|demand\s*slip|feeslip|fee\s*detail|fees\s*detail|fee\s*card|id\s*card|i\s*card|icard|admit\s*card|hall\s*ticket|bonafide|bona\s*fide|study\s*certificate|document|documents|docoment|docoments|kagaj|kaagaj|certificate|leave|chhutti|chutti|arji|roll\s*no|father|pita|registered|register|ragister|rasister|mera\s*bach|meri\s*bach|mere\s*bach|bachhe\s*ka|bachche\s*ka|bache\s*ka|mera\s*bet|meri\s*bet|beta\s*ka|beti\s*ka|number\s*add\s*na|add\s*nahi|kaun\s*kaun.*student|student\s*list|bachchon\s*ka\s*naam|papa\s*ka\s*naam)/i.test(
      trimmed
    );

  // Merge step-by-step fields cleanly (including recent user history so multi-message inputs like "Samme" -> "Class 3 / 9525400122" work!)
  const recentHistoryText = getRecentUserContextText(chatKey, 3, 15 * 60 * 1000);
  let classToken = hasActivePending ? pending.classToken || "" : "";
  let studentNameRaw = hasActivePending ? pending.studentNameRaw || "" : "";
  const originalQuery = hasActivePending ? pending.originalQuery || trimmed : (recentHistoryText ? `${recentHistoryText}\n${trimmed}` : trimmed);

  const incomingClass =
    hasActivePending && pending.stepWaiting === "CLASS"
      ? extractBareClassWhenAsked(trimmed)
      : extractClassTokenFromQuery(trimmed) || extractClassTokenFromQuery(recentHistoryText);
  if (incomingClass) classToken = incomingClass;

  // If user directly mentions a student name in incomingText or recent messages (or is answering Step 2 Name)
  const combinedTextForName = recentHistoryText ? `${recentHistoryText}\n${trimmed}` : trimmed;
  const trimmedWords = extractCleanTokens(combinedTextForName, 2);
  const trimmedWordSet = new Set(trimmedWords);
  if (!studentNameRaw) {
    if (hasActivePending && pending.stepWaiting === "NAME" && !/\b(father|pita|roll)\b/i.test(trimmed)) {
      const candidate = extractNameCandidateFromStep(trimmed);
      if (candidate) studentNameRaw = candidate;
    } else {
      for (const entry of studentSearchIndex) {
        if (classToken && entry.classToken && classToken !== entry.classToken) continue;
        const firstTok = entry.nameTokens[0];
        if (
          (entry.nameNorm.length >= 3 && combinedTextForName.toLowerCase().includes(entry.nameNorm)) ||
          entry.nameTokens.every((t) => fuzzyWordMatch(t, trimmedWordSet)) ||
          (firstTok && firstTok.length >= 3 && fuzzyWordMatch(firstTok, trimmedWordSet) && (classToken || hasPersonalStudentIntent))
        ) {
          studentNameRaw = extractNameCandidateFromStep(trimmed) || entry.student.name;
          break;
        }
      }
    }
  }

  // Also check if public admission query was sent while pending was stale
  if (
    hasActivePending &&
    !hasPersonalStudentIntent &&
    !incomingClass &&
    !/\d{3,}/.test(trimmed) &&
    pending.stepWaiting === "CLASS" &&
    /\b(admission|fee\s*chart|bus\s*route|address|kahan)\b/i.test(trimmed)
  ) {
    pendingAltVerification.delete(chatKey);
    return { handled: false };
  }

  // If NOT active wizard and user did NOT express personal student intent nor Name+Class -> don't intercept public queries!
  if (!hasActivePending && !hasPersonalStudentIntent && !(studentNameRaw && classToken)) {
    return { handled: false };
  }

  const classLabel = formatClassDisplay(classToken);
  const combinedForVerify = hasActivePending ? `${originalQuery}\n${classLabel}\n${studentNameRaw}\n${trimmed}` : `${originalQuery}\n${classLabel}\n${studentNameRaw}`;
  const signals = parseVerificationSignals(combinedForVerify, {
    verifyStepOnlyText: hasActivePending && pending.stepWaiting === "VERIFY" ? trimmed : "",
    isActiveVerifyStep: Boolean(hasActivePending && pending.stepWaiting === "VERIFY"),
  });
  const nameQuerySource = studentNameRaw || combinedForVerify;

  const verifiedCandidates = [];
  for (const entry of studentSearchIndex) {
    if (!entry.nameTokens.length) continue;
    if (classToken && entry.classToken && classToken !== entry.classToken) continue;
    const evalRes = evaluateStudentVerificationMatch(entry, signals, { nameQuerySource });
    if (evalRes) verifiedCandidates.push(evalRes);
  }

  if (verifiedCandidates.length > 0) {
    verifiedCandidates.sort(
      (a, b) =>
        b.factorScore - a.factorScore ||
        b.matchedFactors.length - a.matchedFactors.length ||
        b.nameScore - a.nameScore ||
        getStudentCompletenessScore(b.entry.student, b.entry.registeredPhones) -
          getStudentCompletenessScore(a.entry.student, a.entry.registeredPhones)
    );
    const topScore = verifiedCandidates[0].factorScore;
    const topCandidates = verifiedCandidates.filter((c) => c.factorScore === topScore);

    const topFirstPhones = new Set(topCandidates[0].entry.registeredPhones);
    const allSameFamily =
      topCandidates.length === 1 ||
      topCandidates.every((c) => isSameStudentDuplicateCandidate(topCandidates[0], c)) ||
      (topFirstPhones.size > 0 &&
        topCandidates.every((c) => c.entry.registeredPhones.some((p) => topFirstPhones.has(p))));

    if (!allSameFamily && !topCandidates[0].hasStrongUniqueId) {
      pendingAltVerification.set(chatKey, {
        at: Date.now(),
        originalQuery,
        classToken,
        classLabel,
        studentNameRaw,
        stepWaiting: "VERIFY",
      });
      return {
        handled: true,
        reply:
          `⏳ *Progress: 85% ${makeProgressBar(85)} (Aakhiri Confirm)*\n` +
          `✅ Class: *${classLabel || topCandidates[0].entry.student.className}* | Naam: *${studentNameRaw || topCandidates[0].entry.student.name}*\n\n` +
          `Is class me ek hi naam aur father name ke ek se zyada students darj hain.\n` +
          `Confirm karne ke liye kripya *Registered Mobile Number* (poora ya aakhiri 4 ank), *Mother Name*, *DOB*, ya *Admission/Roll No* bhejein.`,
      };
    }

    const pickedDirect = topCandidates.map((c) => c.entry.student);
    const familyPhoneSet = new Set();
    for (const c of topCandidates) {
      for (const rp of c.entry.registeredPhones || []) {
        if (rp && rp.length === 10) familyPhoneSet.add(rp);
      }
    }
    const expandedMap = new Map();
    for (const s of pickedDirect) {
      const k = s.id || `${s.name}|${s.className}`;
      expandedMap.set(k, s);
    }
    if (familyPhoneSet.size > 0) {
      for (const fp of familyPhoneSet) {
        const famEntry = parentDirectory[fp];
        if (famEntry && Array.isArray(famEntry.students)) {
          for (const sib of famEntry.students) {
            const k = sib.id || `${sib.name}|${sib.className}`;
            if (!expandedMap.has(k)) expandedMap.set(k, sib);
          }
        }
      }
    }
    const picked = deduplicateStudentList(Array.from(expandedMap.values()));

    const verifiedSession = {
      expiresAt: Date.now() + 30 * 60 * 1000,
      parentName: picked[0]?.fatherName || picked[0]?.motherName || "Parent / Guardian",
      students: picked,
      verifiedFromPhone10: senderPhone10 || "",
      matchedFactors: topCandidates[0].matchedFactors,
    };
    verifiedAltSessions.set(chatKey, verifiedSession);
    pendingAltVerification.delete(chatKey);

    const kidNames = picked.map((s) => `${s.name} (${s.className})`).join(", ");
    recordChatLog({
      slotId,
      phone: senderPhone10,
      senderName: verifiedSession.parentName || senderName,
      senderType: "PARENT",
      queryType: "AUTO_3MATCH_UNLOCK",
      incomingText: trimmed,
      replyPreview: `Step/3-Match unlocked (${topCandidates[0].matchedFactors.join("+")}) for ${kidNames}`,
    });

    const forwardText = hasActivePending ? `${originalQuery} — ${trimmed}` : trimmed;
    return {
      handled: false,
      justVerified: true,
      verifiedSession,
      forwardText,
    };
  }

  // Step-by-Step Guided Wizard with Progress %
  if (!classToken && !studentNameRaw) {
    pendingAltVerification.set(chatKey, {
      at: Date.now(),
      originalQuery,
      classToken: "",
      classLabel: "",
      studentNameRaw: "",
      stepWaiting: "CLASS",
    });
    return {
      handled: true,
      reply:
        `⏳ *Kaam Shuru — 15% ${makeProgressBar(15)} (Step 1/3)*\n\n` +
        `Koi baat nahi ji! Bina number register hue bhi aap *Fee Details, Attendance, Homework aur Result* sab pata kar sakte hain.\n\n` +
        `*Step 1:* Aapka bachcha kis *Class* me padhta hai?\n` +
        `_(Jaise: Nursery, LKG, UKG, Class 1, Class 5, 8th)_`,
    };
  }

  if (classToken && !studentNameRaw) {
    pendingAltVerification.set(chatKey, {
      at: Date.now(),
      originalQuery,
      classToken,
      classLabel,
      studentNameRaw: "",
      stepWaiting: "NAME",
    });
    return {
      handled: true,
      reply:
        `⏳ *Progress: 40% ${makeProgressBar(40)} (Step 2/3)*\n` +
        `✅ Class: *${classLabel}*\n\n` +
        `*Step 2:* Bachche ka *Poora Naam* kya hai?\n` +
        `_(Jaise: Rohan Kumar)_`,
    };
  }

  if (!classToken && studentNameRaw) {
    pendingAltVerification.set(chatKey, {
      at: Date.now(),
      originalQuery,
      classToken: "",
      classLabel: "",
      studentNameRaw,
      stepWaiting: "CLASS",
    });
    return {
      handled: true,
      reply:
        `⏳ *Progress: 40% ${makeProgressBar(40)} (Step 2/3)*\n` +
        `✅ Bachche ka Naam: *${studentNameRaw}*\n\n` +
        `*Step 2:* Bachcha kis *Class* me padhta hai?\n` +
        `_(Jaise: Nursery, LKG, Class 5, 8th)_`,
    };
  }

  // Both Class & Student Name exist — ask Step 3 (or tell if Step 3 didn't match)
  const alreadyTriedVerify = Boolean(hasActivePending && pending.stepWaiting === "VERIFY");
  pendingAltVerification.set(chatKey, {
    at: Date.now(),
    originalQuery,
    classToken,
    classLabel,
    studentNameRaw,
    stepWaiting: "VERIFY",
  });

  if (alreadyTriedVerify) {
    return {
      handled: true,
      reply:
        `⏳ *Progress: 75% ${makeProgressBar(75)} (Step 3/3 — Retry)*\n` +
        `✅ Class: *${classLabel}* | ✅ Naam: *${studentNameRaw}*\n\n` +
        `Di gayi jankari records se match nahi ho payi. Kripya sahi *Father / Mother Name*, *DOB*, *Admission/Reg No*, *Roll No*, ya *Registered Mobile Number (poora ya aakhiri 4 ank)* likhein.\n` +
        `_(Agar naam/class badalna ho to *0* bhejkar dubara shuru karein ya office *${info.contact}* par call karein)_`,
    };
  }

  return {
    handled: true,
    reply:
      `⏳ *Progress: 75% ${makeProgressBar(75)} (Step 3/3 — Aakhiri Step)*\n` +
      `✅ Class: *${classLabel}*\n` +
      `✅ Bachche ka Naam: *${studentNameRaw}*\n\n` +
      `*Step 3:* Suraksha (Privacy) ke liye inme se koi *EK* jankari bhejein (bina Sir waiting ke turant slip/detail mil jayegi):\n` +
      `1️⃣ *Registered Mobile Number* (poora ya aakhiri 4 ank)\n` +
      `2️⃣ *Father / Mother Name* ya *DOB*\n` +
      `3️⃣ *Admission / Reg No* (jaise LIFE-2026-...) ya *Roll No*`,
  };
}

// ── ZERO-GEMINI LOCAL PARENT DATA REPLY ───────────────────────────────────────
function tryBuildInstantParentDataReply({ chatKey, parentMatch, queryText, didJustVerify = false }) {
  const students = Array.isArray(parentMatch?.students) ? parentMatch.students : [];
  if (students.length === 0) return null;

  const info = getSchoolInfoVars();
  const lower = String(queryText || "").toLowerCase();

  // Do NOT intercept Leave / Gate Pass / Complaint / Staff availability requests (those use Gemini / Action tags)
  if (/(leave|chhutti|chutti|arji|application|bimar|bukhar|tabiyat|shadi|gate\s*pass|early\s*pickup|shikayat|complaint|sir\s*(kab|kahan|free|busy)|driving|meeting)/i.test(lower)) {
    return null;
  }

  const wantsFee = /(?:\b(?:fee|fees|feee|fe|fess|phis|dues?|baki|bakaya|paisa|paise|rupay|rasid|raseed|rashid|receipt|recipt|resipt|reciept|payment|pay|upi|clear|hisab)\b|kitna\s*(?:dena|jama|baki|fee|fees|paisa)|jama\s*karna)/i.test(lower);
  const wantsAttendance = /(attendance|present|absent|haziri|aaya|gaya|school\s*gaya|school\s*aaya)/i.test(lower);
  const wantsHomework = /(homework|home\s*work|\bhw\b|diary|copy)/i.test(lower);
  const wantsLectures = /(lecture|lectures|aaj\s*kya\s*padh|class\s*me\s*kya\s*padh|topic\s*padh)/i.test(lower);
  const wantsLeaveStatus = /(leave\s*status|leave\s*history|chhutti\s*(?:status|approve|reject|mili)|approved\s*leave)/i.test(lower);
  const wantsProfile = /\b(profile|bio|detail|details|jankari|aadhar|aadhaar|dob|birth|address|pata|gaon|admission\s*no|reg\s*no|father|mother|id\s*card|blood|apaar|sab\s*data|sara\s*data|poora\s*data|full\s*data|all\s*data)\b/i.test(lower);
  const wantsTimetable = /(timetable|time\s*table|period|routine|subject\s*kaun)/i.test(lower);
  const wantsTeachers = /(teacher|class\s*teacher|madam|kaun\s*padhata|kaun\s*padhati)/i.test(lower);
  const wantsResultOrBus = /(result|marks|exam|test|marksheet|bus|van|driver|route)/i.test(lower);
  const wantsAppDownload = /(?:(?:\bschool\+?\s*app|\bnsta\s*app|\bapk\b|play\s*store)|(?:app\s*(?:ka\s*)?link|download\s*(?:the\s*)?app|app\s*download|install\s*app|app\s*(?:bhej|bhejo|chahiye|de\s*do|dijiye|link)))/i.test(
    lower
  );
  const wantsOpeningQuestion = /(kab\s*khulega|school\s*kab\s*open|reopen|opening\s*date|school\s*opening|session\s*start|class\s*kab\s*se\s*shuru|padhai\s*kab|classes?\s*start|school\s*kab\s*chalu)/i.test(
    lower
  );
  const wantsNoticeOrHoliday = /(notice|chhutti|chutti|holiday|vacation|band\s*hai|aaj\s*band|kal\s*band)/i.test(lower);
  if (wantsOpeningQuestion && !wantsFee && !wantsAttendance) {
    return formatSchoolOpeningReply();
  }
  if (wantsAppDownload && !wantsFee && !wantsProfile) {
    return formatAppLinkReply();
  }
  const wantsFullCard =
    wantsProfile ||
    (didJustVerify &&
      !wantsFee &&
      !wantsAttendance &&
      !wantsHomework &&
      !wantsLectures &&
      !wantsLeaveStatus &&
      !wantsTimetable &&
      !wantsTeachers &&
      !wantsResultOrBus &&
      !wantsNoticeOrHoliday &&
      !wantsOpeningQuestion);

  if (wantsFullCard || (wantsFee && wantsAttendance)) {
    const cards = students
      .map((s) => {
        const recLine =
          Array.isArray(s.recentReceipts) && s.recentReceipts.length > 0
            ? s.recentReceipts.slice(0, 3).join(" | ")
            : s.latestReceiptInfo || "Koi recent receipt nahi";
        const attDatesLine =
          Array.isArray(s.recentAttendanceDates) && s.recentAttendanceDates.length > 0
            ? `\n• 🗓️ *Haal ki Attendance:* ${s.recentAttendanceDates.slice(0, 4).join(" • ")}`
            : "";
        const pendingMonthsLine =
          Array.isArray(s.pendingMonths) && s.pendingMonths.length > 0
            ? `\n• 📌 *Baki Mahine:* ${s.pendingMonths.join(" | ")}`
            : "";
        const examText =
          isMarksheetPublishedForStudent(s) && Array.isArray(s.allExamResults) && s.allExamResults.length > 0
            ? s.allExamResults.slice(0, 2).join(" ; ")
            : isMarksheetPublishedForStudent(s)
            ? s.latestExamResult || ""
            : "";
        const admitCfg = getPublishedAdmitConfigForStudent(s);
        const lectureLine =
          Array.isArray(s.recentLectures) && s.recentLectures.length > 0
            ? `\n• 📖 *Class Lecture:* ${s.recentLectures[0]}`
            : "";
        const leaveLine =
          Array.isArray(s.recentLeaves) && s.recentLeaves.length > 0
            ? `\n• ✉️ *Leave Status:* ${s.recentLeaves[0]}`
            : "";
        return (
          `👶 *${s.name}* (${s.className}${s.section ? `-${s.section}` : ""}${s.rollNo ? `, Roll ${s.rollNo}` : ""})\n` +
          `${s.admissionNo ? `• 🆔 *Adm/Reg No:* ${s.admissionNo}${s.dob ? ` | *DOB:* ${s.dob}` : ""}\n` : s.dob ? `• 🎂 *DOB:* ${s.dob}\n` : ""}` +
          `${s.fatherName || s.motherName ? `• 👨‍👩‍👧 *Parents:* ${[s.fatherName ? `Father: ${s.fatherName}` : "", s.motherName ? `Mother: ${s.motherName}` : ""].filter(Boolean).join(" | ")}\n` : ""}` +
          `${s.address ? `• 📍 *Address:* ${s.address}\n` : ""}` +
          `• 💳 *Fee Status:* *${s.feeStatus || "Clear ✓"}*${s.monthlyFeeRate ? ` _(Monthly: ₹${Number(s.monthlyFeeRate).toLocaleString("en-IN")})_` : ""}` +
          `${pendingMonthsLine}` +
          `${Number(s.admissionDueBalance || 0) > 0 ? `\n• ⚠️ *Admission Baki:* ₹${Number(s.admissionDueBalance).toLocaleString("en-IN")}` : ""}` +
          `${Number(s.previousSessionDue || 0) > 0 ? `\n• ⚠️ *Pichhle Session Baki:* ₹${Number(s.previousSessionDue).toLocaleString("en-IN")}` : ""}` +
          `${s.concessionReason ? `\n• 🏷️ *Concession:* ${s.concessionReason}` : ""}` +
          `\n• 🧾 *Paid Receipts:* ${recLine}\n` +
          `• 📋 *Aaj ki Attendance:* ${s.todayAttendance || "Mark nahi hui"}` +
          (s.monthlyAttendanceSummary ? ` (${s.monthlyAttendanceSummary})` : "") +
          attDatesLine +
          `\n• 📚 *Homework:* ${s.latestHomework || "Aaj koi homework nahi"}` +
          lectureLine +
          (examText ? `\n• 🏆 *Exam Result:* ${examText}` : "") +
          (admitCfg && s.upcomingExamSchedule ? `\n• 🗓️ *Admit Card / Exam Schedule:* ${s.upcomingExamSchedule}` : "") +
          leaveLine +
          (s.classTeacherName ? `\n• 👩‍🏫 *Class Teacher:* ${s.classTeacherName}` : "") +
          (s.busInfo ? `\n• 🚌 *Bus:* ${s.busInfo}` : "")
        );
      })
      .join("\n\n");
    const totalFamilyDue = students.reduce((sum, s) => sum + Math.max(0, Number(s.pendingDueAmount || 0)), 0);
    const familyTotalLine =
      students.length > 1 && totalFamilyDue > 0
        ? `\n\n👨‍👩‍👧‍👦 *Kul Parivar Fee Baki (${students.length} Bachche): ₹${totalFamilyDue.toLocaleString("en-IN")}*`
        : "";
    const upiLine = syncedSchoolUpiInfo?.upiId
      ? `\n\n📲 *Online Fee Payment UPI ID:* \`${syncedSchoolUpiInfo.upiId}\`\n_(Pay karke screenshot yahin WhatsApp par bhej dein — receipt mil jayegi)_`
      : "";
    return (
      `${cards}${familyTotalLine}${upiLine}\n\n` +
      `_(Fee/Admission Receipt PDF ke liye *PDF* ya *Admission Receipt* likhein | Menu: *0* | Office: *${info.contact}*)_`
    );
  }

  if (wantsLeaveStatus && !wantsFee && !wantsAttendance) {
    const leaveLines = students
      .map((s) => {
        const list = Array.isArray(s.recentLeaves) && s.recentLeaves.length > 0
          ? s.recentLeaves.map((l) => `  - ${l}`).join("\n")
          : "  - Koi recent leave application darj nahi hai";
        return `• *${s.name}* (${s.className}):\n${list}`;
      })
      .join("\n\n");
    return `✉️ *Student Leave Applications:*\n${leaveLines}\n\n_Nayi chhutti apply karne ke liye reason aur tarikh likhein | Menu: *0*_`;
  }

  if (wantsLectures && !wantsFee && !wantsAttendance) {
    const lecLines = students
      .map((s) => {
        const list = Array.isArray(s.recentLectures) && s.recentLectures.length > 0
          ? s.recentLectures.map((l) => `  - ${l}`).join("\n")
          : "  - Aaj ka lecture record abhi sync nahi hua";
        return `• *${s.name}* (${s.className}):\n${list}\n  📚 *Homework:* ${s.latestHomework || "Koi naya homework nahi"}`;
      })
      .join("\n\n");
    return `📖 *Class Lectures & Today's Homework:*\n${lecLines}\n\n_Menu: *0*_`;
  }

  if (wantsFee && !wantsAttendance && !wantsHomework && !wantsResultOrBus && !wantsTimetable) {
    const feeReply = handleMenuOptionReply({
      chatKey,
      choice: 2,
      isRegisteredParent: true,
      parentMatch,
    });
    const upiAddon = syncedSchoolUpiInfo?.upiId
      ? `\n\n📲 *Online Fee Payment UPI ID:* \`${syncedSchoolUpiInfo.upiId}\` _(Pay karke screenshot yahin bhej dein)_`
      : "";
    return `${feeReply}${upiAddon}`;
  }

  if ((wantsAttendance || wantsHomework) && !wantsFee && !wantsResultOrBus && !wantsTimetable) {
    return handleMenuOptionReply({
      chatKey,
      choice: 1,
      isRegisteredParent: true,
      parentMatch,
    });
  }

  if (wantsTimetable && !wantsFee && !wantsAttendance && !wantsHomework) {
    return formatTimetableReply(queryText, students.map((s) => s.className));
  }

  if (wantsTeachers && !wantsFee && !wantsAttendance && !wantsHomework) {
    const stuTeacherLines = students
      .filter((s) => s.classTeacherName || (Array.isArray(s.subjectTeachers) && s.subjectTeachers.length > 0))
      .map((s) => {
        const subs = Array.isArray(s.subjectTeachers) && s.subjectTeachers.length > 0
          ? `\n  📚 *Subject Teachers:* ${s.subjectTeachers.join(", ")}`
          : "";
        return `• *${s.name}* (${s.className}):\n  👩‍🏫 *Class Teacher:* ${s.classTeacherName || "School Office"}${subs}`;
      })
      .join("\n\n");
    const listReply = formatTeachersReply(queryText, students.map((s) => s.className));
    if (stuTeacherLines) {
      return `👩‍🏫 *Aapke Bachche ke Teachers:*\n${stuTeacherLines}\n\n${listReply}`;
    }
    return listReply;
  }

  if (wantsResultOrBus && !wantsFee && !wantsAttendance && !wantsHomework) {
    return handleMenuOptionReply({
      chatKey,
      choice: 4,
      isRegisteredParent: true,
      parentMatch,
    });
  }

  if (wantsNoticeOrHoliday && !wantsFee && !wantsAttendance) {
    return formatHolidaysAndNoticesReply();
  }

  return null;
}

// ── LOGS & LEADS PERSISTENCE (SUPABASE kv_documents) ─────────────────────────
let logsFlushTimer = null;
async function flushLogsToSupabase() {
  if (!supabase || !SCHOOL_ID) return;
  try {
    const logsPath = `schools/${SCHOOL_ID}/whatsapp_bot_logs/main`;
    await supabase.from("kv_documents").upsert(
      {
        path: logsPath,
        collection_path: `schools/${SCHOOL_ID}/whatsapp_bot_logs`,
        doc_id: "main",
        school_id: SCHOOL_ID,
        data: {
          id: "main",
          schoolId: SCHOOL_ID,
          logs: cachedChatLogs.slice(0, 300),
          updatedAt: new Date().toISOString(),
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "path" }
    );
  } catch (err) {
    console.warn("[Bot] Logs persist warning:", err?.message || err);
  }
}

function recordChatLog({
  slotId,
  phone,
  senderName,
  senderType,
  queryType,
  incomingText,
  replyPreview,
  needsFollowup = false,
  senderRole,
}) {
  const numericSlotId = Number(slotId) || 1;
  const cleanPhone = normalizePhone10(phone) || String(phone || "Unknown");
  const slotLabel = String(liveConfig.slots?.[numericSlotId]?.label || `Number ${numericSlotId}`);
  const dirEntry = cleanPhone.length === 10 ? parentDirectory?.[cleanPhone] : null;
  const studentLabel =
    dirEntry && Array.isArray(dirEntry.students) && dirEntry.students.length > 0
      ? dirEntry.students
          .slice(0, 2)
          .map((s) => `${s.name}${s.className ? ` (${s.className})` : ""}`)
          .join(", ")
      : "";
  const resolvedSenderName =
    String(senderName || "").trim() || String(dirEntry?.parentName || "").trim() || "";

  const entry = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    slotId: numericSlotId,
    slotLabel,
    chatKey: `${numericSlotId}:${cleanPhone}`,
    phone: cleanPhone || "Unknown",
    senderName: resolvedSenderName,
    studentLabel,
    senderType: senderType || (dirEntry ? "PARENT" : "VISITOR"),
    queryType: queryType || "AI",
    senderRole: senderRole || "BOT",
    incomingText: String(incomingText || "").slice(0, 700),
    replyPreview: String(replyPreview || "").slice(0, 900),
    needsFollowup: Boolean(needsFollowup),
    createdAt: new Date().toISOString(),
  };
  cachedChatLogs = [entry, ...cachedChatLogs].slice(0, 300);
  if (logsFlushTimer) clearTimeout(logsFlushTimer);
  logsFlushTimer = setTimeout(() => {
    logsFlushTimer = null;
    void flushLogsToSupabase();
  }, 1500);
}

async function saveNewAdmissionLead({ slotId, phone, senderName, details }) {
  const lead = {
    id: `lead_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    slotId,
    phone: phone || "Unknown",
    senderName: senderName || "WhatsApp Visitor",
    details: String(details || "").slice(0, 320),
    status: "NEW",
    createdAt: new Date().toISOString(),
  };
  cachedLeads = [lead, ...cachedLeads].slice(0, 100);
  if (!supabase || !SCHOOL_ID) return;
  try {
    const leadsPath = `schools/${SCHOOL_ID}/whatsapp_bot_leads/main`;
    await supabase.from("kv_documents").upsert(
      {
        path: leadsPath,
        collection_path: `schools/${SCHOOL_ID}/whatsapp_bot_leads`,
        doc_id: "main",
        school_id: SCHOOL_ID,
        data: {
          id: "main",
          schoolId: SCHOOL_ID,
          leads: cachedLeads,
          updatedAt: new Date().toISOString(),
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "path" }
    );
  } catch (err) {
    console.warn("[Bot] Lead persist warning:", err?.message || err);
  }
}

async function recordBotAction(action) {
  const entry = {
    id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    status: "NEW",
    createdAt: new Date().toISOString(),
    ...action,
  };
  let screenshotCount = 0;
  cachedActions = [entry, ...cachedActions]
    .slice(0, 60)
    .map((a) => {
      if (a.screenshotBase64) {
        screenshotCount += 1;
        if (screenshotCount > 12) {
          const { screenshotBase64: _drop, ...rest } = a;
          return rest;
        }
      }
      return a;
    });
  if (!supabase || !SCHOOL_ID) return entry;
  try {
    const actionsPath = `schools/${SCHOOL_ID}/whatsapp_bot_actions/main`;
    await supabase.from("kv_documents").upsert(
      {
        path: actionsPath,
        collection_path: `schools/${SCHOOL_ID}/whatsapp_bot_actions`,
        doc_id: "main",
        school_id: SCHOOL_ID,
        data: {
          id: "main",
          schoolId: SCHOOL_ID,
          actions: cachedActions,
          updatedAt: new Date().toISOString(),
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "path" }
    );
  } catch (err) {
    console.warn("[Bot] Action persist warning:", err?.message || err);
  }
  return entry;
}

async function createStudentLeaveInSupabase({ student, parentPhone10, reasonType, reasonText, fromDate, toDate }) {
  if (!supabase || !SCHOOL_ID || !student?.id) return null;
  const cleanFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(fromDate || "")) ? fromDate : getIstDateStr(0);
  const cleanTo = /^\d{4}-\d{2}-\d{2}$/.test(String(toDate || "")) && toDate >= cleanFrom ? toDate : cleanFrom;
  const diffDays = Math.max(
    1,
    Math.round((new Date(cleanTo).getTime() - new Date(cleanFrom).getTime()) / 86400000) + 1
  );
  const validTypes = ["SICKNESS", "WEDDING", "TRAVEL", "URGENT_WORK", "OTHER"];
  const cleanType = validTypes.includes(String(reasonType || "").toUpperCase())
    ? String(reasonType).toUpperCase()
    : "OTHER";
  const leaveId = `leave_wa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const nowIso = new Date().toISOString();
  const payload = {
    id: leaveId,
    schoolId: SCHOOL_ID,
    studentId: student.id,
    studentName: student.name || "Student",
    className: student.className || "",
    rollNo: student.rollNo || "",
    parentMobile: parentPhone10 || "",
    reasonType: cleanType,
    reasonText: String(reasonText || "WhatsApp Leave Application").slice(0, 300),
    fromDate: cleanFrom,
    toDate: cleanTo,
    totalDays: diffDays,
    status: "PENDING",
    appliedAt: nowIso,
    updatedAt: nowIso,
  };
  try {
    await supabase.from("kv_documents").upsert(
      {
        path: `schools/${SCHOOL_ID}/student_leaves/${leaveId}`,
        collection_path: `schools/${SCHOOL_ID}/student_leaves`,
        doc_id: leaveId,
        school_id: SCHOOL_ID,
        data: payload,
        updated_at: nowIso,
      },
      { onConflict: "path" }
    );
    return payload;
  } catch (err) {
    console.warn("[Bot] Leave persist warning:", err?.message || err);
    return null;
  }
}

function collectStaffAlertTargets(excludePhone10 = "") {
  const targets = new Set();
  const addPhone = (raw) => {
    const p = normalizePhone10(raw);
    if (p.length === 10 && p !== excludePhone10) targets.add(p);
  };
  addPhone(liveConfig.escalationAlertPhone);
  if (Array.isArray(liveConfig.staffPhones)) {
    for (const sp of liveConfig.staffPhones) addPhone(sp);
  }
  const contactParts = String(getSchoolInfoVars().contact || "").split(/[,/|\n]+/);
  for (const cp of contactParts) addPhone(cp);
  return Array.from(targets);
}

function getPreferredConnectedSock(preferredSlotId = 1) {
  if (slotStates[preferredSlotId]?.status === "CONNECTED" && slotStates[preferredSlotId]?.sock) {
    return { sock: slotStates[preferredSlotId].sock, slotId: Number(preferredSlotId) };
  }
  const fallbackSlot = Object.values(slotStates).find((s) => s.status === "CONNECTED" && s.sock);
  return fallbackSlot ? { sock: fallbackSlot.sock, slotId: Number(fallbackSlot.slotId) } : null;
}

function createStaffConfirmationTicket({
  slotId,
  visitorChatJid = "",
  visitorChatKey = "",
  visitorPhone10 = "",
  visitorName = "",
  title = "Admin Alert",
  summary = "",
  recipients = [],
}) {
  const now = Date.now();
  // Purge expired tickets (>45 mins)
  for (const [k, v] of pendingStaffConfirmations.entries()) {
    if (now - Number(v?.createdAt || 0) > 45 * 60 * 1000) {
      pendingStaffConfirmations.delete(k);
    }
  }
  nextStaffConfirmTicketSeq = nextStaffConfirmTicketSeq >= 999 ? 11 : nextStaffConfirmTicketSeq + 1;
  const ticketId = String(nextStaffConfirmTicketSeq);
  const ticket = {
    id: ticketId,
    slotId: Number(slotId) || 1,
    visitorChatJid: visitorChatJid || (visitorPhone10 ? `91${visitorPhone10}@s.whatsapp.net` : ""),
    visitorChatKey: visitorChatKey || (visitorPhone10 ? `${slotId}:pn:${visitorPhone10}` : ""),
    visitorPhone10: visitorPhone10 || "",
    visitorName: visitorName || "User",
    title,
    summary,
    recipients,
    status: "PENDING",
    resolvedBy: "",
    resolvedAt: 0,
    createdAt: now,
  };
  pendingStaffConfirmations.set(ticketId, ticket);
  return ticket;
}

async function sendSirEscalationAlert({
  slotId,
  fromPhone10,
  senderName,
  senderType,
  title,
  summary,
  visitorChatJid = "",
  visitorChatKey = "",
  requireConfirmation = true,
}) {
  if (liveConfig.enableAiActions === false) return null;
  // Strict Privacy Shield: NEVER broadcast/forward personal or private messages to staff/other numbers
  if (
    /personal/i.test(String(title || "")) ||
    looksLikePrivatePersonalMessage(summary) ||
    looksLikePrivatePersonalMessage(title)
  ) {
    return null;
  }
  const targets = collectStaffAlertTargets(fromPhone10);
  if (targets.length === 0) return null;

  const cooldownKey = `${fromPhone10 || "unknown"}:${title}`;
  if (Date.now() - (sirAlertCooldownMap.get(cooldownKey) || 0) < 5 * 60 * 1000) return null;
  sirAlertCooldownMap.set(cooldownKey, Date.now());

  const conn = getPreferredConnectedSock(slotId);
  if (!conn?.sock) return null;
  const activeSock = conn.sock;

  const canConfirm = Boolean(requireConfirmation && (visitorChatJid || (fromPhone10 && fromPhone10.length === 10)));
  const ticket = canConfirm
    ? createStaffConfirmationTicket({
        slotId: conn.slotId,
        visitorChatJid,
        visitorChatKey,
        visitorPhone10: fromPhone10,
        visitorName: senderName,
        title,
        summary,
        recipients: targets,
      })
    : null;

  const alertText =
    `🔔 *SCHOOL+ Alert${ticket ? ` #${ticket.id}` : ""} — ${title}*\n` +
    `• Sender: *${senderName || "User"}* (+91 ${fromPhone10 || "Unknown"}, ${senderType})\n` +
    `• Detail: ${String(summary || "").slice(0, 320)}\n` +
    (ticket
      ? `✅ *Kisi 1 Staff/Admin ke reply par confirm ho jayega:*\nReply karein: *YES ${ticket.id}* (Approve) ya *REJECT ${ticket.id}*`
      : `_Slot #${slotId} par aaya hai — SCHOOL+ Admin Panel → AI Actions me dekhein._`);

  for (const targetPhone10 of targets) {
    try {
      const sentAlert = await activeSock.sendMessage(`91${targetPhone10}@s.whatsapp.net`, { text: alertText });
      if (sentAlert?.key?.id) {
        botSentMessageIds.add(sentAlert.key.id);
        setTimeout(() => botSentMessageIds.delete(sentAlert.key.id), 5 * 60 * 1000);
      }
      if (targets.length > 1) {
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch (err) {
      console.warn(`[Slot ${slotId}] Broadcast alert warning (${targetPhone10}):`, err?.message || err);
    }
  }
  return ticket;
}

async function handleStaffConfirmationReply({ slotId, senderPhone10, senderName, incomingText, sock }) {
  const txt = String(incomingText || "").trim();
  const m = txt.match(
    /^(yes|y|ok|okay|haan|han|confirm|approved?|done|thik|theek|no|n|nahi|reject|rejected|cancel|decline)(?:\s*#?(\d{1,4}))?$/i
  );
  if (!m) return null;

  const verb = m[1].toLowerCase();
  const isApprove = /^(yes|y|ok|okay|haan|han|confirm|approved?|done|thik|theek)$/i.test(verb);
  const explicitId = m[2] ? String(m[2]) : "";

  const now = Date.now();
  for (const [k, v] of pendingStaffConfirmations.entries()) {
    if (now - Number(v?.createdAt || 0) > 45 * 60 * 1000) {
      pendingStaffConfirmations.delete(k);
    }
  }

  let ticket = null;
  if (explicitId) {
    ticket = pendingStaffConfirmations.get(explicitId) || null;
    if (!ticket) {
      return `⚠️ Alert *#${explicitId}* ab active/pending nahi mila (shayad expire ho gaya ho).`;
    }
  } else {
    const activePending = Array.from(pendingStaffConfirmations.values())
      .filter((t) => t.status === "PENDING" && now - t.createdAt <= 30 * 60 * 1000)
      .sort((a, b) => b.createdAt - a.createdAt);
    if (activePending.length === 0) return null;
    if (activePending.length > 1) {
      const list = activePending
        .slice(0, 4)
        .map((t) => `• *#${t.id}* — ${t.title} (${t.visitorName || t.visitorPhone10})`)
        .join("\n");
      return (
        `ℹ️ Abhi *${activePending.length} alerts* confirmation ke liye pending hain:\n${list}\n\n` +
        `Confirm karne ke liye number likh kar bhejein, jaise: *YES ${activePending[0].id}*`
      );
    }
    ticket = activePending[0];
  }

  if (ticket.status !== "PENDING") {
    return (
      `ℹ️ Alert *#${ticket.id}* pehle hi *${ticket.resolvedBy || "Staff"}* dwara *${ticket.status}* ho chuka hai.`
    );
  }

  const resolverLabel = String(senderName || "").trim() || `Staff (${senderPhone10})`;
  ticket.status = isApprove ? "CONFIRMED" : "REJECTED";
  ticket.resolvedBy = resolverLabel;
  ticket.resolvedAt = now;

  const info = getSchoolInfoVars();
  const conn = getPreferredConnectedSock(ticket.slotId || slotId);
  const sendSock = sock || conn?.sock;

  // 1. Immediately inform the waiting parent/visitor
  if (sendSock && ticket.visitorChatJid) {
    const parentMsg = isApprove
      ? `✅ *Confirmation Update (${info.schoolName}):*\n\n${getIstGreeting()} *${ticket.visitorName || "Parent"}* ji! 🙏\nAapka request (*${ticket.title}*) *${resolverLabel}* dwara *Confirm / Approve* kar diya gaya hai.\n\nKisi aur madad ke liye yahin message karein ya call karein: 📞 *${info.contact}*`
      : `ℹ️ *School Office Update (${info.schoolName}):*\n\n${getIstGreeting()} *${ticket.visitorName || "Parent"}* ji,\nAapka request (*${ticket.title}*) abhi office verification ke liye roka gaya hai. Kripya adhik jankari ke liye school office *${info.contact}* par sampark karein.`;
    try {
      const sentParent = await sendSock.sendMessage(ticket.visitorChatJid, { text: appendAiSignature(parentMsg) });
      if (sentParent?.key?.id) {
        botSentMessageIds.add(sentParent.key.id);
        setTimeout(() => botSentMessageIds.delete(sentParent.key.id), 5 * 60 * 1000);
      }
      if (ticket.visitorChatKey) {
        recordChatHistoryTurn(ticket.visitorChatKey, "", parentMsg);
      }
    } catch (err) {
      console.warn("[Bot] Staff confirm -> visitor notify warning:", err?.message || err);
    }
  }

  // 2. Notify remaining staff recipients so nobody handles it twice
  if (sendSock && Array.isArray(ticket.recipients)) {
    const otherStaff = ticket.recipients.filter((p) => p && p !== senderPhone10);
    const staffBroadcastNote =
      `✅ *Alert #${ticket.id} ${ticket.status}* by *${resolverLabel}*\n` +
      `• ${ticket.title} — ${ticket.visitorName || "User"} (+91 ${ticket.visitorPhone10 || "Unknown"})\n` +
      `_Parent ko update bhej diya gaya hai — ab aur action ki zaroorat nahi._`;
    for (const sp of otherStaff) {
      try {
        const sentOther = await sendSock.sendMessage(`91${sp}@s.whatsapp.net`, { text: staffBroadcastNote });
        if (sentOther?.key?.id) {
          botSentMessageIds.add(sentOther.key.id);
          setTimeout(() => botSentMessageIds.delete(sentOther.key.id), 5 * 60 * 1000);
        }
      } catch {}
    }
  }

  await recordBotAction({
    slotId: Number(slotId) || 1,
    type: isApprove ? "STAFF_CONFIRMED" : "STAFF_REJECTED",
    phone: ticket.visitorPhone10 || "Unknown",
    senderName: resolverLabel,
    summary: `Alert #${ticket.id} (${ticket.title}) ${ticket.status} by ${resolverLabel}`,
  });

  recordChatLog({
    slotId: Number(slotId) || 1,
    phone: ticket.visitorPhone10 || senderPhone10,
    senderName: resolverLabel,
    senderType: "STAFF",
    queryType: isApprove ? "STAFF_CONFIRMED" : "STAFF_REJECTED",
    incomingText: txt,
    replyPreview: `Alert #${ticket.id} ${ticket.status} — Parent & ${Math.max(0, (ticket.recipients?.length || 1) - 1)} staff informed`,
  });

  return (
    `✅ *Alert #${ticket.id} ${isApprove ? "Confirm" : "Reject"} Ho Gaya!*\n` +
    `• Request: *${ticket.title}* (${ticket.visitorName || "User"}, +91 ${ticket.visitorPhone10 || "Unknown"})\n` +
    `• Parent ko turant WhatsApp update bhej diya gaya hai aur baaki staff ko bhi inform kar diya gaya hai.`
  );
}

// ── STAFF ASSISTANT HANDLERS (PHASE 4) ────────────────────────────────────────
function buildStaffMenuText(senderName) {
  const info = getSchoolInfoVars();
  const greet = getIstGreeting();
  return (
    `${greet} *${senderName || "Sir"}*! 🎓 *${info.schoolName} Staff Assistant*\n` +
    `Aap seedha likh kar pooch sakte hain _(jaise "Class 8 attendance" ya "Aaj ka fee collection")_ ya option chunein:\n\n` +
    `1️⃣ *Aaj ki Full Attendance Report*\n` +
    `2️⃣ *Class-wise Attendance Summary*\n` +
    `3️⃣ *Aaj & Mahine ka Fee Collection*\n` +
    `4️⃣ *Naye Admission Leads (${cachedLeads.length})*\n` +
    `5️⃣ *Bot Pause Karein (Personal Chat)*`
  );
}

function formatStaffAttendanceReply(queryText = "") {
  if (!syncedStaffSummary) {
    return "Abhi School Attendance Summary synced nahi hai. Kripya SCHOOL+ Admin Panel me 'Sync Live App Data' dabayein.";
  }
  const s = syncedStaffSummary;
  const classes = Array.isArray(s.classWiseAttendance) ? s.classWiseAttendance : [];
  const lower = String(queryText || "").toLowerCase();

  // Check if a specific class name/number was requested (e.g. "class 8", "8th", "nursery", "nur")
  const classMatch = lower.match(/(?:class\s*)?(nursery|nursary|nur|lkg|l\.k\.g|ukg|u\.k\.g|\d{1,2})(?:th|st|nd|rd)?\b/i);
  if (classMatch) {
    let token = classMatch[1].toLowerCase().replace(/\./g, "");
    if (token === "nur" || token === "nursary") token = "nursery";
    const matched = classes.filter((c) => {
      const cname = String(c.className || "").toLowerCase().replace(/\./g, "");
      return cname === token || cname.includes(token);
    });
    if (matched.length > 0) {
      const lines = matched.map(
        (c) =>
          `• *${c.className}*: Total *${c.total}* | Present *${c.present}* ✓ | Absent *${c.absent}* ✗`
      );
      return `📋 *Class Attendance & Strength (${s.date || "Today"}):*\n${lines.join("\n")}\n\n_Menu ke liye *0* bhejein._`;
    }
  }

  const topClasses = classes
    .slice(0, 14)
    .map((c) => `• *${c.className}*: ${c.present}/${c.total} Present (${c.absent} Absent)`)
    .join("\n");

  return (
    `📊 *Today School Attendance (${s.date || "Today"}):*\n` +
    `• Total Students: *${s.totalStudents || 0}*\n` +
    `• Present: *${s.todayPresent || 0}* ✓ | Absent: *${s.todayAbsent || 0}* ✗ | Unmarked: *${s.todayNotMarked || 0}*\n\n` +
    (topClasses ? `*Class-wise Breakdown:*\n${topClasses}\n\n` : "") +
    `_Synced: ${s.syncedLabel || "Recently"} | Menu: *0*_`
  );
}

function formatStaffFeeCollectionReply() {
  if (!syncedStaffSummary) {
    return "Abhi Fee Collection Summary synced nahi hai. SCHOOL+ Admin Panel me 'Sync Live App Data' dabayein.";
  }
  const s = syncedStaffSummary;
  return (
    `💰 *School Fee Collection Summary (${s.date || "Today"}):*\n` +
    `• Aaj ka Collection: *₹${Number(s.todayFeeCollected || 0).toLocaleString("en-IN")}*\n` +
    `• Is Mahine ka Collection: *₹${Number(s.monthFeeCollected || 0).toLocaleString("en-IN")}*\n` +
    `• Total Pending Dues: *₹${Number(s.pendingDuesTotal || 0).toLocaleString("en-IN")}*\n\n` +
    `_Synced: ${s.syncedLabel || "Recently"} | Menu: *0*_`
  );
}

function formatStaffLeadsReply() {
  if (!cachedLeads || cachedLeads.length === 0) {
    return "Abhi koi naya WhatsApp Admission Lead darj nahi hua hai.\n\n_Menu ke liye *0* bhejein._";
  }
  const lines = cachedLeads.slice(0, 6).map((l, idx) => {
    const dt = l.createdAt ? new Date(l.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "";
    return `${idx + 1}. *+91 ${l.phone}* (${l.senderName || "Visitor"}, ${dt})\n   📝 ${l.details}`;
  });
  return `🎓 *Latest WhatsApp Admission Leads:*\n${lines.join("\n\n")}\n\n_Menu ke liye *0* bhejein._`;
}

function formatStaffStudentCardsReply(hits = []) {
  const cards = hits
    .slice(0, 4)
    .map(
      (s) =>
        `• *${s.name}* (${s.className}${s.rollNo ? `, Roll ${s.rollNo}` : ""})\n` +
        `  👤 Father: ${s.fatherName || "N/A"} | 📱 ${s.phones?.[0] || "N/A"}\n` +
        `  💳 Fee: *${s.feeStatus || "Clear"}* | 📋 Attendance: ${s.todayAttendance || "N/A"}\n` +
        `  📚 HW: ${s.latestHomework || "N/A"}` +
        (s.latestExamResult ? `\n  🏆 Result: ${s.latestExamResult}` : "") +
        (s.busInfo ? `\n  🚌 ${s.busInfo}` : "")
    )
    .join("\n\n");
  return `🎓 *Student Record Match (${hits.length}):*\n\n${cards}\n\n_Menu ke liye *0* bhejein._`;
}

function formatStaffClassFeeReply(clsToken) {
  if (!clsToken) return null;
  const classEntries = studentSearchIndex.filter((entry) => entry.classToken === clsToken);
  const classLabel = formatClassDisplay(clsToken);

  if (classEntries.length === 0) {
    return (
      `📋 *${classLabel} Fee Summary:*\n` +
      `Is class ka koi student record abhi synced nahi mila.\n\n` +
      `_Sahi class likhein (jaise *fee class 5*, *fee nursery*) ya Menu ke liye *0* bhejein._`
    );
  }

  const unpaid = classEntries
    .filter((entry) => Number(entry.student?.pendingDueAmount || 0) > 0)
    .sort((a, b) => Number(b.student?.pendingDueAmount || 0) - Number(a.student?.pendingDueAmount || 0));
  const totalDue = unpaid.reduce((sum, entry) => sum + Number(entry.student?.pendingDueAmount || 0), 0);
  const clearedCount = classEntries.length - unpaid.length;

  if (unpaid.length === 0) {
    return (
      `✅ *${classLabel} Fee Summary (${classEntries.length} Students):*\n` +
      `Sabhi *${classEntries.length}* students ki fee clear hai! Koi dues baki nahi hai.\n\n` +
      `_Menu ke liye *0* bhejein._`
    );
  }

  const lines = unpaid.slice(0, 15).map((entry, idx) => {
    const s = entry.student;
    const phone =
      (Array.isArray(entry.registeredPhones) && entry.registeredPhones[0]) ||
      s.parentMobile ||
      "";
    return (
      `${idx + 1}. *${s.name}*${s.rollNo ? ` (Roll ${s.rollNo})` : ""} — *₹${Number(s.pendingDueAmount || 0).toLocaleString("en-IN")} baki*` +
      `${phone ? ` | 📱 ${phone}` : ""}`
    );
  });
  const moreLine = unpaid.length > 15 ? `\n_...aur ${unpaid.length - 15} aur students ki fee baki hai._` : "";

  return (
    `💰 *${classLabel} Fee & Baki Dues Summary:*\n` +
    `• Total Students: *${classEntries.length}* | Fee Clear: *${clearedCount}* ✓ | Baki: *${unpaid.length}*\n` +
    `• Kul Class Baki Dues: *₹${totalDue.toLocaleString("en-IN")}*\n\n` +
    `*Baki Students List:*\n${lines.join("\n")}${moreLine}\n\n` +
    `_Kisi ek student ki detail ke liye naam likhein (jaise *fee Rahul*) | Menu: *0*_`
  );
}

function tryHandleStaffQuery({ slotId, chatKey, senderName, incomingText }) {
  const lower = String(incomingText || "").toLowerCase().trim();
  const choice = parseMenuOptionChoice(incomingText);
  const staffMenuFresh = Date.now() - (staffMenuActiveAt.get(chatKey) || 0) < 10 * 60 * 1000;

  if (staffMenuFresh && (choice === 1 || choice === 2)) {
    return formatStaffAttendanceReply(choice === 2 ? "" : incomingText);
  }
  if (staffMenuFresh && choice === 3) return formatStaffFeeCollectionReply();
  if (staffMenuFresh && choice === 4) return formatStaffLeadsReply();
  if (staffMenuFresh && choice === 5) {
    const pauseMs = Math.max(1, Number(liveConfig.humanPauseMinutes || 15)) * 60 * 1000;
    humanPausedUntil.set(chatKey, Date.now() + pauseMs);
    staffMenuActiveAt.delete(chatKey);
    return `Theek hai *${senderName || "Sir"}*! Bot sirf is chat me ${formatPauseDurationLabel(liveConfig.humanPauseMinutes || 15)} ke liye pause ho gaya hai. Wapas chalu karne ke liye *#on* likhein.`;
  }

  const clsToken = extractClassTokenFromQuery(incomingText);
  const nonClassTokens = extractStaffNonClassTokens(incomingText);
  const wordCount = lower ? lower.split(/\s+/).length : 0;
  const isComplexAdviceQuestion =
    wordCount > 6 ||
    /\b(kya\s*kare|suggest|samjhao|notice\s*likh|message\s*likh|draft|bata\s*dijiye\s*ki|kyu|kyon|kaise)\b/i.test(lower);
  const asksOverallSchoolSummary = /\b(aaj\s*ka\s*collection|today.*collection|month.*collection|full\s*attendance|total\s*student|school\s*attendance|kitne\s*bach|strength|pending\s*dues\s*total|sabhi\s*class)\b/i.test(
    lower
  );
  const hasFeeKeyword = /(?:\b(?:fee|fees|feee|fe|fess|phis|dues?|baki|bakaya|paisa|paise|jama|hisab|collection|kamai|rasid|receipt)\b|kitna\s*(?:jama|baki|dena|fee|fees))/i.test(
    lower
  );
  const hasAttendanceKeyword = /\b(attendance|present|absent|haziri|kitne\s*bach|total\s*student|strength)\b/i.test(lower);

  // Zero-AI shortcut 1: Class-wise fee dues ("fee class 5", "baki class 3", "dues nursery")
  if (!isComplexAdviceQuestion && !asksOverallSchoolSummary && clsToken && hasFeeKeyword && nonClassTokens.length === 0) {
    return formatStaffClassFeeReply(clsToken);
  }

  // Zero-AI shortcut 2: Student lookup ("fee rahul", "rahul dues", "baki samma", "fee rahul class 5")
  const staffStudentHits =
    !asksOverallSchoolSummary && nonClassTokens.length > 0
      ? searchStudentsForStaff({ query: incomingText, classHint: clsToken })
      : [];
  if (staffStudentHits.length > 0 && !asksOverallSchoolSummary) {
    if (!isComplexAdviceQuestion || geminiClients.length === 0) {
      return formatStaffStudentCardsReply(staffStudentHits);
    }
    return null;
  }

  // Zero-AI shortcut 3: Explicit student name lookup that has no match ("fee xyz") -> clean reply (avoid wrong attendance!)
  if (!isComplexAdviceQuestion && !asksOverallSchoolSummary && nonClassTokens.length > 0 && (hasFeeKeyword || /\b(student|detail|details|number|phone|father)\b/i.test(lower)) && wordCount <= 4) {
    const searchedLabel = nonClassTokens.join(" ");
    return (
      `❌ *${searchedLabel}*${clsToken ? ` (${formatClassDisplay(clsToken)})` : ""} naam ka koi student record me nahi mila.\n\n` +
      `• Sahi *Student Naam* likhein _(jaise *fee Samma*)_\n` +
      `• Poori class ke dues dekhne ke liye *fee class 5* likhein\n` +
      `• School collection summary ke liye *collection* ya *3* bhejein.`
    );
  }

  if (hasAttendanceKeyword || (clsToken && !hasFeeKeyword)) {
    return formatStaffAttendanceReply(incomingText);
  }
  if (/^(fee|fees|feee|fe|fess|phis|dues?|baki|bakaya|paisa|paise|jama|hisab|kitna\s*jama)$/i.test(lower) || /(collection|fee\s*collection|total\s*dues|hisab|kamai|today.*fee|month.*fee)/i.test(lower)) {
    return (
      formatStaffFeeCollectionReply() +
      `\n\n💡 _Kisi student ki fee ke liye *fee Rahul* aur poori class ke liye *fee class 5* likhein._`
    );
  }
  if (/(lead|enquiry|inquiry|naya admission list)/i.test(lower)) {
    return formatStaffLeadsReply();
  }
  if (/^(?:#staff|staff\s*menu|staff\s*assistant|staff\s*report)$/i.test(lower)) {
    staffMenuActiveAt.set(chatKey, Date.now());
    return buildStaffMenuText(senderName);
  }
  return null;
}

// ── MENU BUILDERS & INSTANT DATA HANDLERS ────────────────────────────────────
function formatPauseDurationLabel(mins) {
  const m = Math.max(1, Number(mins || 15));
  if (m >= 60 && m % 60 === 0) {
    const hrs = m / 60;
    return `${hrs} ghante`;
  }
  return `${m} minute`;
}

const FEE_CHART_ORDER_MAP = {
  NURSERY: 0,
  LKG: 1,
  UKG: 2,
  1: 3, 2: 4, 3: 5, 4: 6, 5: 7, 6: 8, 7: 9, 8: 10, 9: 11, 10: 12, 11: 13, 12: 14,
};

function canonicalFeeChartKey(className) {
  let s = String(className || "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/section\s*[a-z0-9]+/g, " ")
    .replace(/\bsec\s*[a-z0-9]+/g, " ")
    .replace(/class|cls|std|grade|kaksha/g, " ")
    .replace(/[^a-z0-9.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  const compact = s.replace(/[\s.]/g, "");
  if (
    compact.includes("nursery") ||
    compact.includes("nursary") ||
    compact === "nur" ||
    compact.startsWith("nur") ||
    compact === "nc" ||
    compact === "pg" ||
    compact.includes("playgroup")
  ) {
    return "NURSERY";
  }
  if (compact === "lkg" || compact === "kg1" || compact === "kgi" || compact === "lowerkg") {
    return "LKG";
  }
  if (compact === "ukg" || compact === "kg2" || compact === "kgii" || compact === "upperkg" || compact === "kg") {
    return "UKG";
  }
  const romanToNum = {
    i: "1", ii: "2", iii: "3", iv: "4", v: "5",
    vi: "6", vii: "7", viii: "8", ix: "9", x: "10", xi: "11", xii: "12",
  };
  const firstTok = s.split(" ")[0].replace(/\./g, "");
  if (romanToNum[firstTok]) return romanToNum[firstTok];
  const numMatch = s.match(/\b(1[0-2]|[1-9])\b/);
  if (numMatch) return numMatch[1];
  return compact.toUpperCase();
}

function isCorruptedLakhFeeRow(row) {
  if (!row || typeof row !== "object") return true;
  const adm = Number(row.admissionFee || 0);
  const reg = Number(row.registrationFee || 0);
  const tuition = Number(row.tuitionFee || 0);
  const kit = Number(row.diaryKitTotal || 0);
  const dev = Number(row.developmentCharge || 0);
  const annual = Number(row.annualCharges || 0);
  const total = Number(row.totalWithTuition || 0);
  if (adm >= 25000 || reg >= 10000 || tuition >= 10000 || kit >= 20000 || annual >= 15000 || dev >= 20000) {
    return true;
  }
  if (total >= 35000 || (tuition <= 2500 && total >= 20000)) {
    return true;
  }
  return false;
}

function sanitizeAndMergeFeeChart(rawRows) {
  const input = Array.isArray(rawRows) ? rawRows : [];
  const defaultByKey = new Map();
  for (const defRow of DEFAULT_FEE_CHART) {
    const k = canonicalFeeChartKey(defRow.className);
    if (k) defaultByKey.set(k, defRow);
  }

  const byKey = new Map();
  for (const row of input) {
    if (!row || !row.className) continue;
    const key = canonicalFeeChartKey(row.className);
    if (!key) continue;
    if (isCorruptedLakhFeeRow(row)) continue;

    const defMatch = defaultByKey.get(key);
    const tuition = Number(row.tuitionFee || 0);
    const reg = Number(row.registrationFee || 0);
    const adm = Number(row.admissionFee || 0);
    const exam = Number(row.examFee || 0);
    const kit = Number(row.diaryKitTotal || 0);
    const dev = Number(row.developmentCharge || 0);
    const annual = Number(row.annualCharges || 0);
    const extra = Number(row.extraCharges || 0);
    const includeMonthly = true;
    const expectedSum = tuition + reg + adm + exam + kit + dev + annual + extra;
    const baseTotal = Number(row.totalWithTuition || 0);
    const cleanTotal =
      Number(row.offerDiscountAmount || 0) > 0 && baseTotal > 0
        ? (row.includeMonthlyInAdmission === false ? baseTotal + tuition : baseTotal)
        : expectedSum || baseTotal;

    const normalizedRow = {
      ...row,
      className: defMatch?.className || row.className,
      tuitionFee: tuition,
      registrationFee: reg,
      admissionFee: adm,
      examFee: exam,
      diaryKitTotal: kit,
      developmentCharge: dev,
      annualCharges: annual,
      extraCharges: extra,
      includeMonthlyInAdmission: includeMonthly,
      totalWithTuition: cleanTotal,
    };

    const score =
      (defMatch && String(row.className).trim().toLowerCase() === defMatch.className.toLowerCase() ? 4 : 0) +
      (exam > 0 ? 2 : 0) +
      (kit + dev > 0 ? 2 : 0) +
      (tuition > 0 ? 1 : 0) +
      (includeMonthly ? 1 : 0);

    const prev = byKey.get(key);
    if (!prev || score > prev.score) {
      byKey.set(key, { row: normalizedRow, score });
    }
  }

  // Always backfill any missing Nursery .. Class X rows from official chart (especially Class 5-10 if old sync truncated at 20)
  for (const [key, defRow] of defaultByKey.entries()) {
    if (!byKey.has(key)) {
      byKey.set(key, {
        row: {
          ...defRow,
          admissionFee: Number(defRow.admissionFee || 0),
          annualCharges: Number(defRow.annualCharges || 0),
          extraCharges: Number(defRow.extraCharges || 0),
          includeMonthlyInAdmission: true,
        },
        score: 0,
      });
    }
  }

  return Array.from(byKey.entries())
    .sort((a, b) => {
      const oa = FEE_CHART_ORDER_MAP[a[0]] ?? 999;
      const ob = FEE_CHART_ORDER_MAP[b[0]] ?? 999;
      if (oa !== ob) return oa - ob;
      return String(a[1].row.className || "").localeCompare(String(b[1].row.className || ""));
    })
    .map((entry) => entry[1].row);
}

function getActiveFeeChartRows() {
  return sanitizeAndMergeFeeChart(syncedFeeChart);
}

function matchFeeChartRow(queryText, allowBareNumber = false) {
  const raw = String(queryText || "").toLowerCase().trim();
  if (!raw) return null;
  const cleaned = raw.replace(/\./g, "").replace(/[₹,?!]/g, " ").replace(/\s+/g, " ").trim();
  const rows = getActiveFeeChartRows();

  const hindiOrdMap = {
    pahli: "1", pehli: "1", first: "1",
    dusri: "2", doosri: "2", second: "2",
    tisri: "3", teesri: "3", third: "3",
    chauthi: "4", fourth: "4",
    panchvi: "5", panchwi: "5", paanchvi: "5", fifth: "5",
    chhathi: "6", chhati: "6", sixth: "6",
    satvi: "7", saatvi: "7", seventh: "7",
    athvi: "8", aathvi: "8", eighth: "8",
    nauvi: "9", nauwi: "9", ninth: "9",
    dasvi: "10", daswi: "10", tenth: "10",
  };

  let tok = "";
  if (/\b(nursery|nursary|nur|nursry|nc|playgroup)\b/i.test(cleaned)) {
    tok = "nursery";
  } else if (/\b(lkg|l\s*k\s*g|kg\s*1|kg1)\b/i.test(cleaned)) {
    tok = "lkg";
  } else if (/\b(ukg|u\s*k\s*g|kg\s*2|kg2)\b/i.test(cleaned)) {
    tok = "ukg";
  } else {
    for (const [word, num] of Object.entries(hindiOrdMap)) {
      if (new RegExp(`\\b${word}\\b`, "i").test(cleaned)) {
        tok = num;
        break;
      }
    }
  }

  if (!tok) {
    const classExplicit = cleaned.match(
      /(?:class|cls|std|grade|kaksha|कक्षा)\s*[-:]?\s*(12|11|10|9|8|7|6|5|4|3|2|1|xii|xi|ix|viii|vii|vi|iv|v|iii|ii|i|x)\b/i
    );
    if (classExplicit) {
      tok = classExplicit[1].toLowerCase();
    }
  }

  // Reversed phrasing: "9 class", "10 class", "9th class", "10th class", "ix class", "x class"
  if (!tok) {
    const classReversed = cleaned.match(
      /\b(12|11|10|9|8|7|6|5|4|3|2|1|xii|xi|ix|viii|vii|vi|iv|v|iii|ii|i|x)(?:th|st|nd|rd)?\s*[-:]?\s*(?:class|cls|std|grade|kaksha|कक्षा)\b/i
    );
    if (classReversed) {
      tok = classReversed[1].toLowerCase();
    }
  }

  // Natural Hinglish fee queries without the word "class": "9 ka fee", "10 ka paisa", "fee of 9", "admission 10"
  if (!tok) {
    const feeContextNum =
      cleaned.match(/\b(12|11|10|9|8|7|6|5|4|3|2|1)\s*(?:ka|ki|ke|me|mein)\s*(?:fee|fees|feee|fess|phis|paisa|paise|admission|admition|tuition|tution|charge|rate|total)\b/i) ||
      cleaned.match(/\b(?:fee|fees|feee|fess|phis|paisa|paise|admission|admition|tuition|tution)\s*(?:for|of|in|me|mein)?\s*(12|11|10|9|8|7|6|5|4|3|2|1)\b/i);
    if (feeContextNum) {
      tok = feeContextNum[1].toLowerCase();
    }
  }

  if (!tok) {
    const ordMatch = cleaned.match(/\b(12th|11th|10th|9th|8th|7th|6th|5th|4th|3rd|2nd|1st)\b/i);
    if (ordMatch) {
      tok = ordMatch[1].replace(/(th|st|nd|rd)$/i, "");
    }
  }

  if (!tok && allowBareNumber) {
    const bareMatch = cleaned.match(/^(?:class\s*)?(12|11|10|9|8|7|6|5|4|3|2|1|xii|xi|ix|viii|vii|vi|iv|v|iii|ii|i|x)$/i);
    if (bareMatch) {
      tok = bareMatch[1].toLowerCase();
    }
  }

  if (!tok) return null;

  const romanToNum = {
    i: "1", ii: "2", iii: "3", iv: "4", v: "5",
    vi: "6", vii: "7", viii: "8", ix: "9", x: "10", xi: "11", xii: "12",
  };
  const normTok = (romanToNum[tok] || tok).toUpperCase();

  return (
    rows.find((r) => canonicalFeeChartKey(r.className) === normTok) || null
  );
}

function buildAskFeeClassPrompt(info) {
  const links = buildWebsiteLinks(info);
  const mode = String(liveConfig.replyLanguageMode || "BILINGUAL_PAIRED").toUpperCase();
  if (mode === "BILINGUAL_PAIRED") {
    return (
      `🎓 *New Admission & Class-wise Fee Breakdown — ${info.schoolName}*\n\n` +
      `📌 *Admission Fee Rule:* At the time of admission, along with 1-Time Registration/Annual charges, **1 Month Advance Tuition Fee** is also included _(and 1st Month Advance Van Fee if transport is opted)_.\n\n` +
      `Please tell me **which Class** admission / fee details you need? *(I will instantly calculate and send the complete breakdown for that class)* 👇\n` +
      `• *Pre-Primary:* Nursery, LKG, UKG\n` +
      `• *Primary:* Class 1, Class 2, Class 3, Class 4, Class 5\n` +
      `• *Middle & High:* Class 6, Class 7, Class 8, Class 9, Class 10\n` +
      `✍️ Simply reply with the Class name or number _(e.g., *Nursery*, *LKG*, or *5*)_\n` +
      `• 📝 *Online Admission Form:* ${links.admission}\n` +
      `• 💰 *Fee Chart & Calculator:* ${links.fees}\n` +
      `• 🌐 *Full Website:* ${links.home}\n` +
      `_(Send *0* for Main Menu)_\n\n` +
      `───────────────\n` +
      `🇮🇳 *हिंदी (Hindi):*\n` +
      `🎓 *नया प्रवेश और कक्षा के अनुसार शुल्क विवरण — ${info.schoolName}*\n\n` +
      `📌 *प्रवेश शुल्क नियम:* प्रवेश के समय एक-बारीय पंजीकरण/वार्षिक शुल्क के साथ **1 माह का अग्रिम मासिक शिक्षण शुल्क** भी शामिल रहेगा _(और यदि वाहन सुविधा ली जाती है तो 1 माह का अग्रिम वाहन शुल्क भी लगेगा)_।\n\n` +
      `कृपया बताएं कि आपको **किस कक्षा** के प्रवेश और शुल्क की जानकारी चाहिए? *(मैं उसी कक्षा का पूरा साफ़ हिसाब तुरंत भेज दूँगा)* 👇\n` +
      `• *प्री-प्राइमरी:* नर्सरी, एलकेजी, यूकेजी\n` +
      `• *प्राइमरी:* कक्षा 1 से कक्षा 5\n` +
      `• *मिडिल व हाई:* कक्षा 6 से कक्षा 10\n` +
      `✍️ बस कक्षा का नाम या नंबर लिखकर भेजें _(जैसे *Nursery*, *LKG*, या *5*)_\n` +
      `_(मुख्य विकल्प देखने के लिए *0* भेजें)_`
    );
  }
  return (
    `🎓 *Naya Admission & Class-wise Fee Hisab — ${info.schoolName}*\n\n` +
    `📌 *Admission Fee Niyam:* Admission ke samay 1-Time Registration/Annual charges ke saath **1 Month ki Advance Monthly Tuition Fee** bhi lagegi _(aur Van lene par 1st Month Advance Van Fee)_.\n\n` +
    `Kripya batayein aapko *kis Class* me admission / fee ki jankari chahiye? *(Sirf usi class ka poora jod kar saaf hisab turant bhejunga)* 👇\n\n` +
    `• *Pre-Primary:* Nursery, LKG, UKG\n` +
    `• *Primary:* Class 1, Class 2, Class 3, Class 4, Class 5\n` +
    `• *Middle & High:* Class 6, Class 7, Class 8, Class 9, Class 10\n\n` +
    `✍️ Bas Class ka naam ya number likh kar bhejein _(jaise *Nursery*, *LKG*, ya *5*)_\n` +
    `• 📝 *Online Admission Form:* ${links.admission}\n` +
    `• 💰 *Fee Chart & Calculator:* ${links.fees}\n` +
    `• 🌐 *Full Website:* ${links.home}\n` +
    `_(Main Menu ke liye *0* bhejein)_`
  );
}

function formatSingleClassAdmissionEstimate(row, info) {
  const tuition = Number(row.tuitionFee || 0);
  const reg = Number(row.registrationFee || 0);
  const explicitAdm = Number(row.admissionFee || 0);
  const kit = Number(row.diaryKitTotal || 0);
  const dev = Number(row.developmentCharge || 0);
  const exam = Number(row.examFee || 0);
  const annualExtra = Number(row.annualCharges || 0);
  const extraCharges = Number(row.extraCharges || 0);
  const customItems = Array.isArray(row.customItems) ? row.customItems : [];
  const includeMonthlyInAdm = true;
  const monthContrib = tuition;
  const computedSum = monthContrib + reg + explicitAdm + kit + dev + exam + annualExtra + extraCharges;
  const rawTotal = Number(row.totalWithTuition || 0);
  const totalFirstTime =
    rawTotal > 0 && row.includeMonthlyInAdmission === false
      ? rawTotal + tuition
      : Number(rawTotal || computedSum) || computedSum;
  const oneTimeSum = reg + explicitAdm;
  const annualSum = kit + dev + exam + annualExtra + extraCharges;
  const gate = resolveBotBillingGate();
  const anyScheduleAnnounceActive = isOpeningDateAnnounceActive() || isClassesStartAnnounceActive();
  const feeStartLabel =
    anyScheduleAnnounceActive && gate.effectiveFeeStartMonth
      ? new Date(`${gate.effectiveFeeStartMonth}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" })
      : "";

  const extraCustomLines =
    customItems.length > 0
      ? customItems.map((it) => `• ${it.label}: *₹${Number(it.amount || 0)}*`).join("\n") + "\n"
      : extraCharges > 0
      ? `• Other Configured Charges: *₹${extraCharges}*\n`
      : "";

  const links = buildWebsiteLinks(info);
  const mode = String(liveConfig.replyLanguageMode || "BILINGUAL_PAIRED").toUpperCase();
  if (mode === "BILINGUAL_PAIRED") {
    return (
      `🎓 *${row.className} — Admission & Fee Breakdown (${info.schoolName})*\n\n` +
      `1️⃣ *One-Time Admission Charges (Paid Once Only):*\n` +
      `• Admission / Registration Fee: *₹${reg}*` +
      (explicitAdm > 0 ? `\n• Admission / Joining Fee: *₹${explicitAdm}*` : "") +
      `\n\n` +
      `2️⃣ *Annual Charges (Once a Year):*\n` +
      `• Diary, ID Card & Tie-Belt Kit: *₹${kit}*\n` +
      `• School Development Charge: *₹${dev}*\n` +
      `• Annual Exam Fee: *₹${exam}*\n` +
      (annualExtra > 0 ? `• Annual Charges: *₹${annualExtra}*\n` : "") +
      extraCustomLines +
      `\n` +
      `3️⃣ *1 Month Advance Tuition Fee (Included at Admission):*\n` +
      `• 1 Month Advance Tuition Fee: *₹${tuition}*` +
      (feeStartLabel ? `\n_(Regular monthly billing starts from *${feeStartLabel}*; 1st month advance is already included)_` : "") +
      `\n\n` +
      `💰 *Total First-Time Admission Payable: ₹${totalFirstTime}*\n` +
      `_(One-Time ₹${oneTimeSum} + Annual ₹${annualSum} + 1 Month Advance ₹${tuition})_\n\n` +
      `✅ *Note:* After admission, you only pay Monthly Tuition Fee (*₹${tuition}/month*). Up to 5% discount applies if paid by the 10th _(Sibling discount applies till the 5th)_.\n` +
      `🚐 *Do you need School Van / Bus transport?*\n` +
      `👉 Reply *Yes* or *No* _(or write your Village / Stop name to see exact monthly Van fare)_.\n` +
      `• Office Contact: *${info.contact}*\n` +
      `• 📝 *Online Admission Form:* ${links.admission}\n` +
      `• 💰 *Fee Calculator:* ${links.fees}\n` +
      `_(Send *0* for Main Menu)_\n\n` +
      `───────────────\n` +
      `🇮🇳 *हिंदी (Hindi):*\n` +
      `🎓 *${row.className} — प्रवेश और शुल्क का पूरा विवरण (${info.schoolName})*\n\n` +
      `1️⃣ *केवल प्रवेश के समय (एक बार — हर साल नहीं लगेगा):*\n` +
      `• पंजीकरण / प्रवेश शुल्क: *₹${reg}*` +
      (explicitAdm > 0 ? `\n• अतिरिक्त प्रवेश शुल्क: *₹${explicitAdm}*` : "") +
      `\n\n` +
      `2️⃣ *सालाना शुल्क (साल में केवल एक बार):*\n` +
      `• डायरी, परिचय पत्र एवं टाई-बेल्ट किट: *₹${kit}*\n` +
      `• विद्यालय विकास शुल्क: *₹${dev}*\n` +
      `• वार्षिक परीक्षा शुल्क: *₹${exam}*\n` +
      (annualExtra > 0 ? `• वार्षिक शुल्क: *₹${annualExtra}*\n` : "") +
      `\n` +
      `3️⃣ *प्रवेश के समय 1 माह का अग्रिम शिक्षण शुल्क:*\n` +
      `• 1 माह का अग्रिम शिक्षण शुल्क: *₹${tuition}*\n\n` +
      `💰 *पहली बार प्रवेश पर कुल देय राशि: ₹${totalFirstTime}*\n` +
      `_(प्रवेश के बाद हर महीने केवल ₹${tuition} मासिक शुल्क देना होगा। 10 तारीख तक जमा करने पर 5% छूट मिलती है; भाई-बहन छूट 5 तारीख तक लागू रहती है।)_\n` +
      `🚐 *क्या आपको विद्यालय बस / वैन सुविधा चाहिए?*\n` +
      `👉 कृपया *हाँ* या *नहीं* लिखकर भेजें _(या अपने गाँव का नाम लिखें — मैं वैन का मासिक किराया जोड़कर बता दूँगा)_।`
    );
  }
  return (
    `🎓 *${row.className} — Admission & Fee Breakdown (${info.schoolName})*\n\n` +
    `1️⃣ *Sirf Admission ke Samay (1-Time — Har Saal Nahi Lagega):*\n` +
    `• Admission / Registration Fee: *₹${reg}*` +
    (explicitAdm > 0 ? `\n• Admission / Joining Fee: *₹${explicitAdm}*` : "") +
    `\n\n` +
    `2️⃣ *Saal Bhar ke Annual Charges (Saal me Sirf 1 Baar):*\n` +
    `• Diary, ID Card & Tie-Belt Kit: *₹${kit}*\n` +
    `• School Development Charge: *₹${dev}*\n` +
    `• Annual Exam Fee: *₹${exam}*\n` +
    (annualExtra > 0 ? `• Annual Charges: *₹${annualExtra}*\n` : "") +
    extraCustomLines +
    `\n` +
    `3️⃣ *1 Month Advance Monthly Fee (Admission ke Samay Shamil):*\n` +
    `• 1 Month Advance Tuition Fee: *₹${tuition}*` +
    (feeStartLabel ? `\n_(Regular monthly fee billing *${feeStartLabel}* se start hogi; 1st month advance admission me shamil hai)_` : "") +
    `\n\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `💰 *Pehli Baar Admission par Kul Total (Sab Jod Kar): ₹${totalFirstTime}*\n` +
    `_(1-Time ₹${oneTimeSum} + Annual ₹${annualSum} + 1 Month Advance Tuition ₹${tuition})_\n` +
    `━━━━━━━━━━━━━━━━━━\n\n` +
    `📌 *Bilkul Saaf Hisab (Dhyaan Dein):*\n` +
    `✅ *Admission ke samay 1 Month ki Advance Monthly Tuition Fee (₹${tuition}) bhi saath me lagegi* — 3 ya 6 mahine ki ek saath nahi, sirf 1 month advance.\n` +
    `✅ *Registration / Admission Fee (₹${oneTimeSum}) sirf 1 baar lagti hai — har saal nahi lagegi.*\n` +
    `✅ *Annual Charges (₹${annualSum}) saal me ek baar hote hain.*\n` +
    `✅ *Admission ke baad har mahine aapko sirf Monthly Tuition Fee (₹${tuition}/mahina) hi deni hogi!* _(Van suvidha optional hai; lene par 1st Month Advance Van Fee saath me lagegi)_\n\n` +
    `🎁 *Offers:* 10 tarikh tak monthly fee jama karne par 5% discount milta hai; Sibling (bhai-bahan) account me default OFF rahta hai aur admin dwara di gayi sibling chhoot (10%/Custom) sirf 5 tarikh tak jama karne par hi milti hai.\n` +
    `• Office Contact: *${info.contact}*\n\n` +
    `🚐 *Kya aapko School Van / Bus Suvidha chahiye ya nahi?*\n` +
    `👉 Kripya *Haan* ya *Nahi* likh kar bhejein _(agar chahiye to seedha apne *Village / Gaon* ka naam bhi likh sakte hain — main uske hisab se Van ka monthly rate aur kul hisab bata dunga!)_\n\n` +
    `• 📝 *Online Admission Form:* ${links.admission}\n` +
    `• 💰 *Fee Calculator:* ${links.fees}\n` +
    `_(Doosri Class dekhne ke liye Class likhein, ya Main Menu ke liye *0* bhejein)_`
  );
}

function parseRouteStopsWithRates(route) {
  const baseFee = Math.max(0, Number(route?.monthlyFee || 0));
  if (Array.isArray(route?.stopDetails) && route.stopDetails.length > 0) {
    return route.stopDetails
      .filter((sd) => sd && String(sd.stopName || "").trim())
      .map((sd) => ({
        stopName: String(sd.stopName || "").trim(),
        pickupTime: String(sd.pickupTime || "").trim(),
        dropTime: String(sd.dropTime || "").trim(),
        monthlyFee: Math.max(0, Number(sd.monthlyFee || baseFee || 0)),
      }));
  }
  const rawStops = Array.isArray(route?.stops) ? route.stops : [];
  return rawStops
    .map((raw) => {
      const s = String(raw || "").trim();
      if (!s) return null;
      const feeMatch = s.match(/\[(?:₹|rs\.?)\s*(\d+)(?:\s*\/\s*mo)?\]/i);
      const timeMatch = s.match(/\(([^)]+)\)\s*$/);
      const stopName = s
        .replace(/\[(?:₹|rs\.?)\s*\d+(?:\s*\/\s*mo)?\]/gi, "")
        .replace(/\([^)]*\)\s*$/, "")
        .trim();
      return {
        stopName: stopName || s,
        pickupTime: timeMatch ? timeMatch[1].trim() : "",
        dropTime: "",
        monthlyFee: feeMatch ? Math.max(0, Number(feeMatch[1])) : baseFee,
      };
    })
    .filter(Boolean);
}

function normalizeVillageMatchKey(raw = "") {
  return String(raw || "")
    .toLowerCase()
    .replace(/[()[\].,!?'"`:/\\-]+/g, " ")
    .replace(
      /\b(?:haan|han|ha|yes|ji|ok|okay|van|bus|transport|gaadi|suvidha|chahiye|chaiye|chahie|lena|lagwana|chalte|hai|h|mera|meri|mere|gaon|gaav|gav|village|gram|place|stop|stand|name|naam|se|ka|ki|ke|me|mein|par|pe|tak|rate|fee|fees|kitna|kitni|lagta|lagega|lagegi|batao|bataiye|bataye|please|plz|sir)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
}

function getSampleVillageStopNames(limit = 4) {
  const routes = Array.isArray(syncedBusRoutes) ? syncedBusRoutes : [];
  const names = [];
  const seen = new Set();
  for (const r of routes) {
    for (const st of parseRouteStopsWithRates(r)) {
      const name = String(st.stopName || "").trim();
      if (!name || /school\s*main\s*gate|school\s*gate|campus|विद्यालय/i.test(name)) continue;
      const key = name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        names.push(name);
        if (names.length >= limit) return names;
      }
    }
  }
  return names;
}

function findVillageVanRate(queryText = "") {
  const cleanedVillage = normalizeVillageMatchKey(queryText);
  const rawLower = String(queryText || "").toLowerCase().trim();
  const routes = Array.isArray(syncedBusRoutes) ? syncedBusRoutes : [];
  if (!cleanedVillage && !rawLower) {
    return { matched: false, cleanedVillage: "" };
  }

  const queryTokens = (cleanedVillage || rawLower).split(/\s+/).filter((t) => t.length >= 2);
  let best = null;
  let bestScore = 0;

  for (const route of routes) {
    const stops = parseRouteStopsWithRates(route);
    for (const st of stops) {
      if (!st.stopName || /school\s*main\s*gate|school\s*gate|campus|विद्यालय/i.test(st.stopName)) continue;
      const stopNorm = st.stopName.toLowerCase().replace(/[()[\].,!?-]+/g, " ").replace(/\s+/g, " ").trim();
      const routeNorm = String(route.routeName || "").toLowerCase().trim();
      let score = 0;

      if (cleanedVillage && stopNorm === cleanedVillage) {
        score = 100;
      } else if (cleanedVillage && (stopNorm.includes(cleanedVillage) || cleanedVillage.includes(stopNorm))) {
        score = 88;
      } else if (rawLower && stopNorm.length >= 3 && rawLower.includes(stopNorm)) {
        score = 85;
      } else {
        const stopTokens = stopNorm.split(/\s+/).filter((t) => t.length >= 3);
        for (const qt of queryTokens) {
          for (const stTok of stopTokens) {
            if (qt === stTok) {
              score = Math.max(score, 80);
            } else if (qt.length >= 4 && stTok.length >= 4 && (stTok.includes(qt) || qt.includes(stTok))) {
              score = Math.max(score, 70);
            } else if (qt.length >= 4 && stTok.length >= 4) {
              const maxDist = qt.length >= 6 && stTok.length >= 6 ? 2 : 1;
              if (levenshteinDistance(qt, stTok) <= maxDist) {
                score = Math.max(score, 62);
              }
            }
          }
        }
        if (score === 0 && cleanedVillage && cleanedVillage.length >= 4 && routeNorm.includes(cleanedVillage)) {
          score = 55;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        best = {
          matched: true,
          score,
          stopName: st.stopName,
          pickupTime: st.pickupTime,
          dropTime: st.dropTime,
          monthlyFee: Math.max(0, Number(st.monthlyFee || route.monthlyFee || 0)),
          routeName: route.routeName || route.busNumber || "School Van Route",
          busNumber: route.busNumber || "",
          driverName: route.driverName || "",
          driverPhone: route.driverPhone || "",
        };
      }
    }

    if (stops.length === 0 && route.routeName) {
      const rn = String(route.routeName).toLowerCase();
      if (cleanedVillage && cleanedVillage.length >= 3 && rn.includes(cleanedVillage) && 50 > bestScore) {
        bestScore = 50;
        best = {
          matched: true,
          score: 50,
          stopName: route.routeName,
          pickupTime: "",
          dropTime: "",
          monthlyFee: Math.max(0, Number(route.monthlyFee || 0)),
          routeName: route.routeName,
          busNumber: route.busNumber || "",
          driverName: route.driverName || "",
          driverPhone: route.driverPhone || "",
        };
      }
    }
  }

  if (best && bestScore >= 50) return best;
  return { matched: false, cleanedVillage: cleanedVillage || String(queryText || "").trim() };
}

function handleActiveVanInquiryReply({ chatKey, state, incomingText, info }) {
  const raw = String(incomingText || "").trim();
  const clean = raw.toLowerCase().replace(/[!.,?🙏👍👌❤️]+/g, " ").replace(/\s+/g, " ").trim();
  const links = buildWebsiteLinks(info);
  const classRow = state?.classRow || null;

  const isExplicitNo =
    /^(?:no|nahi|nhi|nai|na|nope|ji\s*nahi|nahi\s*ji|bilkul\s*nahi|van\s*nahi|bus\s*nahi|nahi\s*chahiye|nhi\s*chahiye|not\s*needed|no\s*need|khud\s*aayeg[ae]|paidall?)$/i.test(
      clean
    ) ||
    (/\b(?:nahi|nhi|nai|no)\b/i.test(clean) &&
      !/\b(?:haan|han|ha|yes|chahiye|chaiye|gaon|village)\b/i.test(clean) &&
      clean.split(/\s+/).length <= 5);

  if (isExplicitNo) {
    awaitingVanInquiryMap.delete(chatKey);
    if (classRow) {
      const tuition = Number(classRow.tuitionFee || 0);
      const computedSum =
        tuition +
        Number(classRow.registrationFee || 0) +
        Number(classRow.admissionFee || 0) +
        Number(classRow.diaryKitTotal || 0) +
        Number(classRow.developmentCharge || 0) +
        Number(classRow.examFee || 0) +
        Number(classRow.annualCharges || 0) +
        Number(classRow.extraCharges || 0);
      const rawTotal = Number(classRow.totalWithTuition || 0);
      const totalFirstTime =
        rawTotal > 0 && classRow.includeMonthlyInAdmission === false
          ? rawTotal + tuition
          : Number(rawTotal || computedSum) || computedSum;
      return {
        handled: true,
        queryTag: "VAN_DECLINED",
        needsFollowup: false,
        reply:
          `✅ *Theek hai! Bina Van / Bus Suvidha ke Final Fee (${classRow.className}):*\n\n` +
          `• 💰 *Admission ke Samay Kul Total:* *₹${totalFirstTime}* _(1 Month Advance Tuition ₹${tuition} shamil)_\n` +
          `• 📅 *Uske Baad Har Mahine (Monthly Fee):* Sirf *₹${tuition}/mahina*\n\n` +
          `📝 *Online Admission Form:* ${links.admission}\n` +
          `📞 *Office Contact:* ${info.contact}\n` +
          `_(Main Menu ke liye *0* bhejein)_`,
      };
    }
    return {
      handled: true,
      queryTag: "VAN_DECLINED",
      needsFollowup: false,
      reply:
        `✅ *Theek hai!* Aap bina School Van suvidha ke admission kara sakte hain — admission ke baad har mahine sirf Class ke hisab se *Monthly Tuition Fee* hi lagegi.\n\n` +
        `📝 *Online Admission Form:* ${links.admission}\n` +
        `💰 *Fee Calculator:* ${links.fees}\n` +
        `_(Kisi Class ka fee dekhne ke liye Class likhein, ya Menu ke liye *0* bhejein)_`,
    };
  }

  const remainingVillage = normalizeVillageMatchKey(raw);
  const isPureYesOnly =
    !remainingVillage &&
    /^(?:haan|han|ha|haa|yes|y|ji|ji\s*haan|ok|okay|h|chahiye|chaiye|chahie|van\s*chahiye|bus\s*chahiye|suvidha\s*chahiye|van\s*lena\s*hai|lagwana\s*hai)$/i.test(
      clean
    );

  if (isPureYesOnly || (state?.step === "ASK_YES_NO" && !remainingVillage && /\b(haan|han|ha|yes|chahiye|chaiye|van|bus)\b/i.test(clean))) {
    awaitingVanInquiryMap.set(chatKey, {
      at: Date.now(),
      step: "ASK_VILLAGE",
      classRow,
    });
    const sampleStops = getSampleVillageStopNames(4);
    const exampleHint = sampleStops.length > 0 ? ` _(jaise: ${sampleStops.join(", ")})_` : "";
    return {
      handled: true,
      queryTag: "VAN_ASK_VILLAGE",
      needsFollowup: false,
      reply:
        `🚐 *Bahut achha!* School Van / Bus suvidha uplabdh hai.\n\n` +
        `📍 *Kripya apne Village / Gaon ka naam likh kar bhejein*${exampleHint} — main turant aapke village ke hisab se Van ka monthly rate aur kul fee hisab bata dunga!`,
    };
  }

  // User provided a village name (either directly with Yes or during ASK_VILLAGE)
  const villageLookup = findVillageVanRate(raw);
  awaitingVanInquiryMap.delete(chatKey);

  if (villageLookup.matched && villageLookup.monthlyFee > 0) {
    const vanFee = Number(villageLookup.monthlyFee || 0);
    let classCalcBlock = "";
    if (classRow) {
      const tuition = Number(classRow.tuitionFee || 0);
      const computedSum =
        tuition +
        Number(classRow.registrationFee || 0) +
        Number(classRow.admissionFee || 0) +
        Number(classRow.diaryKitTotal || 0) +
        Number(classRow.developmentCharge || 0) +
        Number(classRow.examFee || 0) +
        Number(classRow.annualCharges || 0) +
        Number(classRow.extraCharges || 0);
      const rawTotal = Number(classRow.totalWithTuition || 0);
      const totalFirstTime =
        rawTotal > 0 && classRow.includeMonthlyInAdmission === false
          ? rawTotal + tuition
          : Number(rawTotal || computedSum) || computedSum;
      const totalWith1stMonthVan = totalFirstTime + vanFee;
      const totalMonthlyCombined = tuition + vanFee;
      classCalcBlock =
        `\n━━━━━━━━━━━━━━━━━━\n` +
        `🎓 *${classRow.className} + Van (${villageLookup.stopName}) Kul Hisab:*\n` +
        `• Admission Package (1 Month Advance Tuition ₹${tuition} Shamil): *₹${totalFirstTime}*\n` +
        `• 1st Month Advance Van Fee (${villageLookup.stopName}): *+ ₹${vanFee}*\n` +
        `• 💰 *Kul Total (Van ke saath): ₹${totalWith1stMonthVan}*\n` +
        `• 📅 *Agle Har Mahine Kul Monthly Fee:* *₹${totalMonthlyCombined}/mahina* _(Tuition ₹${tuition} + Van ₹${vanFee})_\n` +
        `━━━━━━━━━━━━━━━━━━\n`;
    }

    return {
      handled: true,
      queryTag: "VAN_VILLAGE_RATE",
      needsFollowup: false,
      reply:
        `🚐 *${villageLookup.stopName} — School Van / Bus Rate (${info.schoolName})*\n\n` +
        `• 📍 *Village / Stop:* *${villageLookup.stopName}*\n` +
        `• 🚌 *Route / Bus:* ${villageLookup.routeName}${villageLookup.busNumber ? ` (${villageLookup.busNumber})` : ""}\n` +
        (villageLookup.pickupTime
          ? `• ⏰ *Timing:* Pick ${villageLookup.pickupTime}${villageLookup.dropTime ? ` · Drop ${villageLookup.dropTime}` : ""}\n`
          : "") +
        `• 💳 *Monthly Van Rate:* *₹${vanFee}/mahina*\n` +
        classCalcBlock +
        `\n📝 *Online Admission Form:* ${links.admission}\n` +
        `📞 *Office Contact:* ${info.contact}\n` +
        `_(Kisi aur village ya class ka hisab dekhne ke liye likhein, ya Menu ke liye *0* bhejein)_`,
    };
  }

  // Village not found in configured stops OR fee not entered yet on that stop
  const villageDisplay = villageLookup.matched
    ? villageLookup.stopName
    : villageLookup.cleanedVillage
    ? villageLookup.cleanedVillage.replace(/\b\w/g, (ch) => ch.toUpperCase())
    : raw;
  const routesSummary =
    Array.isArray(syncedBusRoutes) && syncedBusRoutes.length > 0
      ? `\n\n🚌 *Abhi Uplabdh School Van Routes & Stops:*\n${buildBusRoutesLines()}`
      : "";

  return {
    handled: true,
    queryTag: "VAN_VILLAGE_FOLLOWUP",
    needsFollowup: true,
    reply:
      `📍 *Village: ${villageDisplay}* note kar liya gaya hai! 🙏\n\n` +
      (villageLookup.matched
        ? `*${villageLookup.stopName}* hamare *${villageLookup.routeName}* route par hai, lekin iska monthly Van rate abhi app me set nahi hai.\n`
        : `Abhi *${villageDisplay}* ka exact Van rate online list me nahi dikh raha hai (Van ki doori aur route ke hisab se monthly rate tay hota hai).\n`) +
      `📞 Office (*${info.contact}*) ya Sir jald hi aapko *${villageDisplay}* ka exact Van rate confirm kar denge.` +
      routesSummary +
      `\n\n📝 *Online Admission Form:* ${links.admission}\n` +
      `_(Menu ke liye *0* bhejein)_`,
  };
}

function scheduleChatStatePersist() {
  if (!supabase || !SCHOOL_ID) return;
  if (chatStateFlushTimer) clearTimeout(chatStateFlushTimer);
  chatStateFlushTimer = setTimeout(async () => {
    chatStateFlushTimer = null;
    try {
      const now = Date.now();
      const pausedObj = {};
      let pCount = 0;
      for (const [k, untilMs] of humanPausedUntil.entries()) {
        if (untilMs > now && pCount < 400) {
          pausedObj[k] = untilMs;
          pCount += 1;
        }
      }
      const menuObj = {};
      let mCount = 0;
      for (const [k, atMs] of lastAutoMenuSentAt.entries()) {
        if (now - atMs < 24 * 60 * 60 * 1000 && mCount < 500) {
          menuObj[k] = atMs;
          mCount += 1;
        }
      }
      const introObj = {};
      let iCount = 0;
      for (const [k, atMs] of firstIntroSentAt.entries()) {
        if (now - atMs < 30 * 24 * 60 * 60 * 1000 && iCount < 800) {
          introObj[k] = atMs;
          iCount += 1;
        }
      }
      const welcomePdfObj = {};
      let wpCount = 0;
      for (const [k, atMs] of welcomePdf2027SentAt.entries()) {
        if (now - atMs < 30 * 24 * 60 * 60 * 1000 && wpCount < 800) {
          welcomePdfObj[k] = atMs;
          wpCount += 1;
        }
      }
      const welcomePdfV2Obj = {};
      let wp2Count = 0;
      for (const [k, atMs] of welcomePdfV2SentAt.entries()) {
        if (now - atMs < 60 * 24 * 60 * 60 * 1000 && wp2Count < 1200) {
          welcomePdfV2Obj[k] = atMs;
          wp2Count += 1;
        }
      }
      const savedPolls = [];
      const pollCutoffMs = now - 48 * 60 * 60 * 1000;
      const allPolls = Array.from(sentPollMenuStore.values())
        .filter((p) => p && Number(p.createdAt || 0) >= pollCutoffMs && p.messageSecretB64)
        .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
        .slice(0, 120);
      for (const p of allPolls) {
        savedPolls.push({
          id: p.id,
          slotId: p.slotId,
          chatKey: p.chatKey,
          chatJid: p.chatJid,
          replyJid: p.replyJid,
          sentToJid: p.sentToJid,
          senderPhone10: p.senderPhone10,
          senderName: p.senderName,
          kind: p.kind,
          title: p.title,
          selectableCount: p.selectableCount,
          optionsMeta: Array.isArray(p.optionsMeta) ? p.optionsMeta : [],
          messageSecretB64: p.messageSecretB64,
          lastSelectedByVoter: p.lastSelectedByVoter || {},
          lastVoterTs: p.lastVoterTs || {},
          createdAt: p.createdAt,
        });
      }
      const statePath = `schools/${SCHOOL_ID}/whatsapp_bot_state/main`;
      await supabase.from("kv_documents").upsert(
        {
          path: statePath,
          collection_path: `schools/${SCHOOL_ID}/whatsapp_bot_state`,
          doc_id: "main",
          school_id: SCHOOL_ID,
          data: {
            id: "main",
            schoolId: SCHOOL_ID,
            humanPausedUntil: pausedObj,
            lastAutoMenuSentAt: menuObj,
            firstIntroSentAt: introObj,
            welcomePdf2027SentAt: welcomePdfObj,
            welcomePdfV2SentAt: welcomePdfV2Obj,
            sentPollMenus: savedPolls,
            updatedAt: new Date().toISOString(),
          },
          updated_at: new Date().toISOString(),
        },
        { onConflict: "path" }
      );
    } catch (err) {
      console.warn("[Bot] Chat state persist warning:", err?.message || err);
    }
  }, 2500);
}

function buildFirstTimeWelcomeCaption(isRegisteredParent, parentMatch, slotId = 1) {
  const ownerName = getSlotOwnerName(slotId);
  const mode = String(liveConfig.replyLanguageMode || "BILINGUAL_PAIRED").toUpperCase();
  if (mode === "HINDI_ONLY") {
    return (
      `📢 *महत्वपूर्ण सूचना – 1 जनवरी 2027*\n\n` +
      `*1 जनवरी 2027* से इस व्हाट्सएप नंबर पर *NSTA AI* आधिकारिक रूप से उपलब्ध है!\n` +
      `जब भी *${ownerName}* उपलब्ध न हों, मैं तुरंत आपकी सहायता करूँगा। आप स्कूल से जुड़ी सभी जानकारी और सेवाएँ यहीं से प्राप्त कर सकते हैं।\n\n` +
      `📄 _पूरी जानकारी के लिए ऊपर संलग्न स्वागत पत्र (PDF) खोलें।_`
    );
  }
  if (mode === "ENGLISH_ONLY") {
    return (
      `📢 *IMPORTANT ANNOUNCEMENT – 1 JANUARY 2027*\n\n` +
      `From *1 January 2027*, *NSTA AI* is officially available on this WhatsApp account!\n` +
      `Whenever *${ownerName}* is unavailable, I will assist you instantly. You can get all school-related information and services directly through this WhatsApp chat.\n\n` +
      `📄 _Please open the attached Welcome Letter PDF for full details._`
    );
  }
  return (
    `📢 *IMPORTANT ANNOUNCEMENT – 1 JANUARY 2027*\n\n` +
    `From *1 January 2027*, *NSTA AI* is officially available on this WhatsApp account!\n` +
    `Whenever *${ownerName}* is unavailable, I will assist you instantly. You can get all school-related information and services directly through this WhatsApp chat.\n` +
    `📄 _Please open the attached Welcome Letter PDF for full details._\n\n` +
    `───────────────\n` +
    `🇮🇳 *हिंदी (Hindi):*\n` +
    `📢 *महत्वपूर्ण सूचना – 1 जनवरी 2027*\n\n` +
    `*1 जनवरी 2027* से इस व्हाट्सएप खाते पर *NSTA AI* आधिकारिक रूप से उपलब्ध है!\n` +
    `जब भी *${ownerName}* उपलब्ध न हों, मैं तुरंत आपकी सहायता करूँगा। आप विद्यालय से जुड़ी सभी जानकारी और सेवाएँ इसी चैट से प्राप्त कर सकते हैं।\n` +
    `📄 _पूरी जानकारी के लिए ऊपर दिया गया स्वागत पत्र (PDF) खोलें।_`
  );
}

function buildFirstTimeIntroText(isRegisteredParent, parentMatch, slotId = 1) {
  const info = getSchoolInfoVars();
  const greet = getIstGreeting();
  const ownerName = getSlotOwnerName(slotId);
  const parentSuffix =
    isRegisteredParent && parentMatch?.parentName
      ? ` ${parentMatch.parentName} Ji!`
      : `!`;
  const appUrl = info.appDownloadUrl || info.portalUrl || "https://lmps27.vercel.app";
  const skipAppDownloadPromo =
    Boolean(isRegisteredParent) && isParentOrStudentAppLoggedIn(parentMatch);

  const appBlock = skipAppDownloadPromo
    ? ""
    : `\n\n📱 *Download the School+ App:*\n${appUrl}\n\n` +
      `🔊 *Message Reading Facility*\n` +
      `Having trouble reading messages? *NSTA AI* can read messages aloud in the *School+* App!\n` +
      `Create your account and link your child by scanning the QR code on their *Student Digital ID Card*.`;

  return (
    `🏫 *WELCOME LETTER FROM ${String(info.schoolName || "LIFE MAKER PUBLIC SCHOOL").toUpperCase()}*\n\n` +
    `🙏 *${greet}${parentSuffix}* Welcome to *${info.schoolName}*!\n` +
    `I am *NSTA AI*, the official smart WhatsApp assistant of *${info.schoolName}* *(Desk: ${ownerName})*.\n\n` +
    `📢 *IMPORTANT ANNOUNCEMENT – 1 JANUARY 2027*\n` +
    `From *1 January 2027*, *NSTA AI* is officially available on this WhatsApp account!\n` +
    `Whenever *${ownerName}* is unavailable, I will assist you instantly. You can get all school-related information and services directly through this WhatsApp chat.\n\n` +
    `🎓 *What can I help you with?*\n` +
    `• New Admissions & Admission Enquiries\n` +
    `• Monthly Fees & Automatic Fee Reminders\n` +
    `• Instant Fee Slips & Payment Receipts (PDF)\n` +
    `• Admit Cards & Student ID Cards (PDF)\n` +
    `• Marksheet & Examination Results\n` +
    `• Student Attendance & Homework Updates\n` +
    `• School Bus Routes & Related Information` +
    `${appBlock}\n\n` +
    `👨‍🏫 *Want to talk directly to ${ownerName}?*\n` +
    `Simply type *"Stop AI"*, *"AI band"*, or *"Sir se baat"*.\n` +
    `I will pause AI replies in this chat for 24 hours so you can communicate directly with *${ownerName}*.\n` +
    `To activate AI again anytime, simply send *"Start AI"* or *#on* (send *0* for Main Menu).\n\n` +
    `Thank you for being a part of *${info.schoolName}*! ❤️\n` +
    `✨ _Powered by NSTA AI | School+ Ecosystem_`
  );
}

function buildMainMenuText(isRegisteredParent, parentMatch) {
  const info = getSchoolInfoVars();
  const greet = getIstGreeting();
  const mode = String(liveConfig.replyLanguageMode || "BILINGUAL_PAIRED").toUpperCase();
  const isPaired = mode === "BILINGUAL_PAIRED";
  const isInline = mode === "BILINGUAL_INLINE";

  if (isRegisteredParent && parentMatch) {
    const kidsLine = (parentMatch.students || [])
      .map((s) => `${s.name} (${s.className})`)
      .join(", ");
    if (isPaired) {
      return (
        `${greet} *${parentMatch.parentName || "Guardian"}* Ji! 🙏\n` +
        `Welcome to *${info.schoolName}*.\n` +
        (kidsLine ? `👶 Student: *${kidsLine}*\n\n` : "\n") +
        `Please select 1 option below, or send your question / voice note:\n\n` +
        `1️⃣ *Attendance, Homework & Exam Marks*\n` +
        `2️⃣ *Fee Details, Pending Dues, UPI & Receipts*\n` +
        `3️⃣ *School Notice Board & Holiday Updates*\n` +
        `4️⃣ *Exam Result, Timetable & Bus Info*\n` +
        `5️⃣ *Connect Directly with Administration / Sir* (AI pauses for 24h)\n\n` +
        `───────────────\n` +
        `🇮🇳 *हिंदी (Hindi):*\n` +
        `*${info.schoolName}* में आपका स्वागत है। 🙏\n` +
        (kidsLine ? `👶 छात्र: *${kidsLine}*\n\n` : "\n") +
        `कृपया नीचे दिए गए 5 विकल्पों में से एक चुनें, या अपना सवाल / आवाज़ संदेश भेजें:\n\n` +
        `1️⃣ *उपस्थिति, गृहकार्य और परीक्षा अंक*\n` +
        `2️⃣ *शुल्क विवरण, बकाया राशि, ऑनलाइन भुगतान और रसीद*\n` +
        `3️⃣ *विद्यालय सूचना पट्ट और अवकाश जानकारी*\n` +
        `4️⃣ *परीक्षा परिणाम, समय-सारणी और बस जानकारी*\n` +
        `5️⃣ *प्रशासन / सर से सीधी बात करें* (ए.आई. उत्तर 24 घंटे रुकेगा)`
      );
    }
    if (isInline) {
      return (
        `${greet} *${parentMatch.parentName || "Guardian"}* जी! 🙏\n` +
        `*${info.schoolName}* में आपका स्वागत (Welcome) है।\n` +
        (kidsLine ? `👶 छात्र (Student): *${kidsLine}*\n\n` : "\n") +
        `नीचे दिए 5 विकल्पों में से एक चुनें (Select 1 option), या अपना सवाल / वॉइस नोट भेजें:\n\n` +
        `1️⃣ *उपस्थिति, होमवर्क व परीक्षा अंक (Attendance, Homework & Marks)*\n` +
        `2️⃣ *फीस विवरण, बकाया, UPI व रसीद (Fee Details, Dues, UPI & Receipts)*\n` +
        `3️⃣ *स्कूल नोटिस बोर्ड व छुट्टी अपडेट (Notices & Holidays)*\n` +
        `4️⃣ *परीक्षा परिणाम, टाइमटेबल व बस जानकारी (Result, Timetable & Bus)*\n` +
        `5️⃣ *प्रशासन / सर से सीधी बात (Connect with Sir)* _(AI 24h pause)_`
      );
    }
    return (
      `${greet} *${parentMatch.parentName || "Guardian"}* ji! 🙏\n` +
      `*${info.schoolName}* me aapka welcome (swagat) hai.\n` +
      (kidsLine ? `👶 Student: *${kidsLine}*\n\n` : "\n") +
      `In 5 Option me se ek jarur select kare, ya apna sawal / voice note bhejein:\n\n` +
      `1️⃣ *Attendance, Homework & Exam Marks*\n` +
      `2️⃣ *Fee Details, Baki Dues, UPI & Receipts*\n` +
      `3️⃣ *School Notice Board & Chhutti Update*\n` +
      `4️⃣ *Exam Result, Timetable & Bus / Van Info*\n` +
      `5️⃣ *Connect with Administration / Sir* _(प्रशासन / सर से सीधी बात — NSTA AI sirf is chat me 24 ghante pause hoga)_`
    );
  }

  if (isPaired) {
    return (
      `${greet}! 🙏\n` +
      `Welcome to *${info.schoolName}* (${info.address}).\n\n` +
      `Please select 1 option below, or type your question:\n\n` +
      `1️⃣ *New Admission & Class-wise Fee Chart*\n` +
      `2️⃣ *School Timing, Bus Routes & Notice Board*\n` +
      `3️⃣ *School Address, Map Location & Office Contact*\n` +
      `4️⃣ *Connect Directly with Administration / Sir* (AI pauses for 24h)\n\n` +
      `_If you are an existing parent, please send your child's Name + Class along with your Registered Mobile Number or Father's Name._\n\n` +
      `───────────────\n` +
      `🇮🇳 *हिंदी (Hindi):*\n` +
      `*${info.schoolName}* (${info.address}) में आपका स्वागत है। 🙏\n\n` +
      `कृपया नीचे दिए गए 4 विकल्पों में से एक चुनें, या अपना सवाल लिखें:\n\n` +
      `1️⃣ *नया प्रवेश और कक्षा के अनुसार शुल्क विवरण*\n` +
      `2️⃣ *विद्यालय समय, बस मार्ग और सूचना पट्ट*\n` +
      `3️⃣ *विद्यालय पता, मानचित्र स्थान और कार्यालय संपर्क*\n` +
      `4️⃣ *प्रशासन / सर से सीधी बात करें* (ए.आई. उत्तर 24 घंटे रुकेगा)\n\n` +
      `_यदि आप पहले से अभिभावक हैं, तो कृपया बच्चे के नाम और कक्षा के साथ अपना पंजीकृत मोबाइल नंबर या पिता का नाम भेजें।_`
    );
  }

  if (isInline) {
    return (
      `${greet}! 🙏 *${info.schoolName}* (${info.address}) में आपका स्वागत (Welcome) है।\n\n` +
      `नीचे दिए 4 विकल्पों में से एक चुनें (Select 1 option), या अपना सवाल लिखें:\n\n` +
      `1️⃣ *नया एडमिशन व क्लास-वाइज़ फीस हिसाब (Admission & Fee Chart)*\n` +
      `2️⃣ *स्कूल समय, बस रूट व नोटिस बोर्ड (Timing, Bus Routes & Notices)*\n` +
      `3️⃣ *स्कूल पता, मैप लोकेशन व ऑफिस नंबर (Address, Map & Contact)*\n` +
      `4️⃣ *प्रशासन / सर से सीधी बात (Connect with Sir)* _(AI 24h pause)_\n\n` +
      `_यदि आप स्कूल के अभिभावक हैं (Existing Parent), तो बच्चे का *नाम + क्लास* के साथ *रजिस्टर्ड मोबाइल नंबर* या *पिता का नाम* भेजें।_`
    );
  }

  return (
    `${greet}! 🙏 *${info.schoolName}* (${info.address}) me aapka welcome (swagat) hai.\n\n` +
    `In 4 Option me se ek jarur select kare, hamari team jald hi aapko help karegi _(ya sawal likhein)_:\n\n` +
    `1️⃣ *Naya Admission & Class-wise Fee Hisab*\n` +
    `2️⃣ *School Timing, Bus Routes & Notice Board*\n` +
    `3️⃣ *School Pata, Google Map Location & Office Call*\n` +
    `4️⃣ *Connect with Administration / Sir* _(प्रशासन / सर से सीधी बात — NSTA AI sirf is chat me 24 ghante pause hoga)_\n\n` +
    `_Agar aap school ke parent hain aur naye number se message kar rahe hain, to bachche ka *Naam + Class* ke saath *School me Registered Mobile Number (poora ya aakhiri 4 ank)* ya *Father Name* bhejein._`
  );
}

function buildMainMenuPollBannerText(isRegisteredParent, parentMatch) {
  const info = getSchoolInfoVars();
  const greet = getIstGreeting();
  const mode = String(liveConfig.replyLanguageMode || "BILINGUAL_PAIRED").toUpperCase();
  const isPaired = mode === "BILINGUAL_PAIRED";
  const isInline = mode === "BILINGUAL_INLINE";

  if (isRegisteredParent && parentMatch) {
    const kidsLine = (parentMatch.students || [])
      .map((s) => `${s.name} (${s.className})`)
      .join(", ");
    if (isPaired) {
      return (
        `${greet} *${parentMatch.parentName || "Guardian"}* Ji! 🙏\n` +
        `Welcome to *${info.schoolName}* (${info.address}).\n` +
        `*${info.schoolName}* (${info.address}) में आपका स्वागत है।\n` +
        (kidsLine ? `👶 Student: *${kidsLine}*\nछात्र: *${kidsLine}*\n\n` : "\n") +
        `Please select an option in the Poll below, or send your question / voice note:\n` +
        `कृपया नीचे दिए गए पोल में से विकल्प चुनें, या अपना सवाल / आवाज़ संदेश भेजें:`
      );
    }
    if (isInline) {
      return (
        `${greet} *${parentMatch.parentName || "Guardian"}* जी! 🙏\n` +
        `*${info.schoolName}* (${info.address}) में आपका स्वागत (Welcome) है।\n` +
        (kidsLine ? `👶 छात्र (Student): *${kidsLine}*\n\n` : "\n") +
        `नीचे दिए गए पोल (Poll) में से विकल्प चुनें, या अपना सवाल / वॉइस नोट भेजें:`
      );
    }
    return (
      `${greet} *${parentMatch.parentName || "Guardian"}* ji! 🙏\n` +
      `*${info.schoolName}* (${info.address}) me aapka welcome (swagat) hai.\n` +
      (kidsLine ? `👶 Student: *${kidsLine}*\n\n` : "\n") +
      `Niche diye Poll me se apna option TAP karein, ya apna sawal / voice note bhejein:`
    );
  }

  if (isPaired) {
    return (
      `${greet}! 🙏\n` +
      `Welcome to *${info.schoolName}* (${info.address}).\n` +
      `*${info.schoolName}* (${info.address}) में आपका स्वागत है।\n\n` +
      `Please select 1 option in the Poll below, or type your question:\n` +
      `कृपया नीचे दिए गए पोल में से एक विकल्प चुनें, या अपना सवाल लिखें:\n\n` +
      `_If you are an existing parent, please send your child's Name + Class along with your Registered Mobile Number or Father's Name._\n` +
      `_यदि आप पहले से अभिभावक हैं, तो कृपया बच्चे के नाम और कक्षा के साथ पंजीकृत मोबाइल नंबर या पिता का नाम भेजें।_`
    );
  }

  if (isInline) {
    return (
      `${greet}! 🙏 *${info.schoolName}* (${info.address}) में आपका स्वागत (Welcome) है।\n\n` +
      `नीचे दिए गए पोल (Poll) में से एक विकल्प चुनें, या अपना सवाल लिखें:\n\n` +
      `_यदि आप स्कूल के अभिभावक हैं (Existing Parent), तो बच्चे का *नाम + क्लास* के साथ *रजिस्टर्ड मोबाइल नंबर* या *पिता का नाम* भेजें।_`
    );
  }

  return (
    `${greet}! 🙏 *${info.schoolName}* (${info.address}) me aapka welcome (swagat) hai.\n\n` +
    `Niche diye Poll me se apna option TAP karein, ya apna sawal likhein:\n\n` +
    `_Agar aap school ke parent hain aur naye number se message kar rahe hain, to bachche ka *Naam + Class* ke saath *Registered Mobile Number* ya *Father Name* bhejein._`
  );
}

function buildNoticesBlock() {
  const lines = [];
  if (liveConfig.liveNotice) {
    lines.push(`📌 *Aaj ka Khas Update:*\n${liveConfig.liveNotice}`);
  }
  if (Array.isArray(syncedNotices) && syncedNotices.length > 0) {
    const topNotices = syncedNotices.slice(0, 4).map((n, i) => {
      const tag = n.type ? String(n.type).toUpperCase() : "NOTICE";
      return `${i + 1}. *[${tag}] ${n.title || "Notice"}*${n.date ? ` (${n.date})` : ""}${
        n.content ? `\n   ${String(n.content).slice(0, 140)}` : ""
      }`;
    });
    lines.push(`📢 *School Notice Board:*\n${topNotices.join("\n")}`);
  }
  if (lines.length === 0) {
    lines.push("Abhi koi naya holiday ya urgent notice darj nahi hai. School samay par khula hai.");
  }
  return lines.join("\n\n");
}

function buildFeeChartLines() {
  const rows = getActiveFeeChartRows();
  return rows
    .map((r) => {
      const tuition = Number(r.tuitionFee || 0);
      const regAdm = Number(r.registrationFee || 0) + Number(r.admissionFee || 0);
      const exam = Number(r.examFee || 0);
      const kitDevAnnual =
        Number(r.diaryKitTotal || 0) +
        Number(r.developmentCharge || 0) +
        Number(r.annualCharges || 0) +
        Number(r.extraCharges || 0);
      const computedTotal = tuition + regAdm + exam + kitDevAnnual;
      const rawTotal = Number(r.totalWithTuition || 0);
      const displayTotal =
        rawTotal > 0 && r.includeMonthlyInAdmission === false
          ? rawTotal + tuition
          : Number(rawTotal || computedTotal) || computedTotal;
      return `• *${r.className}*: Monthly Tuition *₹${tuition}* | Reg/Adm ₹${regAdm} | Exam ₹${exam} | Kit/Dev/Annual ₹${kitDevAnnual} | Total (1 Mo Advance Shamil) ₹${displayTotal}`;
    })
    .join("\n");
}

function buildBusRoutesLines() {
  if (!Array.isArray(syncedBusRoutes) || syncedBusRoutes.length === 0) {
    return "• Bus / Van Facility: Nazdeeki sabhi Village (Gaun) ke liye available hai (apna gaon likhein).";
  }
  return syncedBusRoutes
    .slice(0, 6)
    .map(
      (r) =>
        `• *${r.routeName || r.busNumber}*${r.monthlyFee ? ` (₹${r.monthlyFee}/mo)` : ""}` +
        `${r.driverName ? ` — Driver: ${r.driverName}${r.driverPhone ? ` (${r.driverPhone})` : ""}` : ""}` +
        `${Array.isArray(r.stops) && r.stops.length > 0 ? `\n  Stops: ${r.stops.join(", ")}` : ""}`
    )
    .join("\n");
}

function buildExamTimetablesLines() {
  if (!Array.isArray(syncedExamTimetables) || syncedExamTimetables.length === 0) {
    return "";
  }
  const publishedOnly = syncedExamTimetables.filter((t) => t && t.published === true);
  if (publishedOnly.length === 0) return "";
  return publishedOnly
    .slice(0, 4)
    .map(
      (t) =>
        `• *${t.examName}* (${t.className}): ${t.examStartDate || ""} se ${t.examEndDate || ""}` +
        `${Array.isArray(t.subjects) && t.subjects.length > 0 ? `\n  ${t.subjects.join(" | ")}` : ""}`
    )
    .join("\n");
}

function formatTimetableReply(queryText = "", preferredClasses = []) {
  const info = getSchoolInfoVars();
  const clsToken = extractClassTokenFromQuery(queryText);
  const prefTokens = new Set(
    (Array.isArray(preferredClasses) ? preferredClasses : [])
      .map((c) => normalizeClassToken(c))
      .filter(Boolean)
  );
  const weekly = Array.isArray(syncedTimetables) ? syncedTimetables : [];
  let matchedWeekly = weekly;
  if (clsToken) {
    matchedWeekly = weekly.filter((t) => normalizeClassToken(t.className) === clsToken);
  } else if (prefTokens.size > 0) {
    const sub = weekly.filter((t) => prefTokens.has(normalizeClassToken(t.className)));
    if (sub.length > 0) matchedWeekly = sub;
  }

  const weeklyText = matchedWeekly
    .slice(0, 4)
    .map((tt) => {
      const days = Object.entries(tt.schedule || {})
        .slice(0, 6)
        .map(([d, line]) => `  • *${d}:* ${line}`)
        .join("\n");
      return `📚 *${tt.className} Weekly Timetable:*\n${days || "  _(Schedule synced nahi hai)_"}`;
    })
    .join("\n\n");

  const examText = buildExamTimetablesLines();
  if (!weeklyText && !examText) {
    return `📅 *${info.schoolName} Timetable:*\nAbhi koi naya Timetable app se sync nahi hai. Kripya school office *${info.contact}* par call karein.\n\n_Menu ke liye *0* bhejein._`;
  }
  return (
    `📅 *${info.schoolName} — Timetable & Exam Schedule*\n\n` +
    (weeklyText ? `${weeklyText}\n\n` : "") +
    (examText ? `📝 *Upcoming Exam Timetable:*\n${examText}\n\n` : "") +
    `_Kisi aur class ka timetable dekhne ke liye Class likhein (jaise Class 5 timetable) | Menu: *0*_`
  );
}

function formatIstLongDate(ymd) {
  const clean = String(ymd || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  try {
    const dt = new Date(`${clean}T00:00:00+05:30`);
    return dt.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  } catch {
    return clean;
  }
}

function isOpeningDateAnnounceActive() {
  if (liveConfig.openingDateActiveForBot === true) return true;
  if (!hasLoadedBotConfigFromCloud && syncedSchoolMeta?.openingDateActiveForBot === true) return true;
  return false;
}

function isClassesStartAnnounceActive() {
  if (liveConfig.classesStartDateActiveForBot === true) return true;
  if (!hasLoadedBotConfigFromCloud && syncedSchoolMeta?.classesStartDateActiveForBot === true) return true;
  return false;
}

function getSchoolOpeningInfo() {
  const showOpening = isOpeningDateAnnounceActive();
  const showClasses = isClassesStartAnnounceActive();
  const rawDate = showOpening
    ? String(liveConfig.schoolOpeningDate || syncedSchoolMeta?.schoolOpeningDate || "").trim()
    : "";
  const rawClassesDate = showClasses
    ? String(liveConfig.classesStartDate || syncedSchoolMeta?.classesStartDate || "").trim()
    : "";
  const note =
    showOpening || showClasses
      ? String(liveConfig.schoolOpeningNote || syncedSchoolMeta?.schoolOpeningNote || "").trim()
      : "";
  const formatted = rawDate ? formatIstLongDate(rawDate) : "";
  const formattedClassesDate = rawClassesDate ? formatIstLongDate(rawClassesDate) : "";
  return {
    rawDate,
    formatted,
    rawClassesDate,
    formattedClassesDate,
    note,
    openingActive: showOpening,
    classesActive: showClasses,
  };
}

function formatSchoolOpeningReply() {
  const info = getSchoolInfoVars();
  const op = getSchoolOpeningInfo();
  const gate = resolveBotBillingGate();
  const feeStartLabel =
    (op.openingActive || op.classesActive) && gate.effectiveFeeStartMonth
      ? new Date(`${gate.effectiveFeeStartMonth}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" })
      : "";
  const mode = String(liveConfig.replyLanguageMode || "BILINGUAL_PAIRED").toUpperCase();

  if (!op.formatted && !op.formattedClassesDate && !op.note && !feeStartLabel) {
    if (mode === "BILINGUAL_PAIRED") {
      return (
        `${getIstGreeting()}! 🏫 *${info.schoolName} — School Opening & Classes Schedule*\n\n` +
        `⏳ *Update:* The official *School Opening Date* and *Regular Classes Start Date* have *not been finalized yet*.\n` +
        `As soon as the school administration confirms the final dates, all parents will be informed here on WhatsApp and the School App.\n\n` +
        `📍 *Address:* ${info.address}\n` +
        `📞 *Office Helpline:* ${info.contact}\n` +
        `_(Send *0* for Main Menu)_\n\n` +
        `───────────────\n` +
        `🇮🇳 *हिंदी (Hindi):*\n` +
        `🏫 *${info.schoolName} — विद्यालय खुलने एवं पढ़ाई की सूचना*\n\n` +
        `⏳ *सूचना:* अभी *स्कूल खुलने की तारीख (Opening Date)* और *नियमित पढ़ाई शुरू होने की तारीख* तय (फाइनल) नहीं हुई है।\n` +
        `विद्यालय प्रशासन द्वारा अंतिम तारीख तय होते ही सभी अभिभावकों को यहीं व्हाट्सएप और स्कूल ऐप पर सूचित कर दिया जाएगा।\n\n` +
        `📍 *पता:* ${info.address}\n` +
        `📞 *कार्यालय संपर्क:* ${info.contact}\n` +
        `_(मुख्य मेन्यू के लिए *0* भेजें)_`
      );
    }
    return (
      `${getIstGreeting()}! 🏫 *${info.schoolName} — School Opening & Classes Schedule*\n\n` +
      `⏳ *Update:* Abhi *School Opening Date* aur *Padhai (Classes) Start Date* final nahi hui hai. Tay hote hi sabhi parents ko WhatsApp aur App par official suchna bheji jayegi.\n\n` +
      `📍 *Address:* ${info.address}\n` +
      `📞 *Office Helpline:* ${info.contact}\n\n` +
      `_Menu ke liye *0* bhejein._`
    );
  }

  if (mode === "BILINGUAL_PAIRED") {
    return (
      `${getIstGreeting()}! 🏫 *${info.schoolName} — School Opening & Classes Schedule*\n\n` +
      (op.formatted ? `🎉 *School Opening Date:* *${op.formatted}*\n` : "") +
      (op.formattedClassesDate ? `📚 *Regular Classes Start Date:* *${op.formattedClassesDate}*\n` : "") +
      (feeStartLabel ? `💳 *Monthly Fee Billing Starts:* *${feeStartLabel}*\n` : "") +
      (op.note ? `📝 *Special Note:* ${op.note}\n` : "") +
      `\n📍 *Address:* ${info.address}\n` +
      `📞 *Office Helpline:* ${info.contact}\n` +
      `_(Send *0* for Main Menu)_\n\n` +
      `───────────────\n` +
      `🇮🇳 *हिंदी (Hindi):*\n` +
      `🏫 *${info.schoolName} — विद्यालय खुलने एवं पढ़ाई का कार्यक्रम*\n\n` +
      (op.formatted ? `🎉 *स्कूल खुलने की तारीख (Opening):* *${op.formatted}*\n` : "") +
      (op.formattedClassesDate ? `📚 *नियमित पढ़ाई शुरू होने की तारीख:* *${op.formattedClassesDate}*\n` : "") +
      (feeStartLabel ? `💳 *मासिक शुल्क प्रारंभ:* *${feeStartLabel}*\n` : "") +
      (op.note ? `📝 *विशेष सूचना:* ${op.note}\n` : "") +
      `\n📍 *पता:* ${info.address}\n` +
      `📞 *कार्यालय हेल्पलाइन:* ${info.contact}\n` +
      `_(मुख्य मेन्यू के लिए *0* भेजें)_`
    );
  }

  return (
    `${getIstGreeting()}! 🏫 *${info.schoolName} — School Opening & Classes Schedule*\n\n` +
    (op.formatted ? `🎉 *स्कूल खुलने की तारीख (Opening):* *${op.formatted}*\n` : "") +
    (op.formattedClassesDate ? `📚 *पढ़ाई शुरू होने की तारीख (Classes Start):* *${op.formattedClassesDate}*\n` : "") +
    (feeStartLabel ? `💳 *Monthly Fee Start:* *${feeStartLabel}*\n` : "") +
    (op.note ? `📝 *विशेष सूचना:* ${op.note}\n` : "") +
    `\n📍 *पता:* ${info.address}\n` +
    `📞 *ऑफिस हेल्पलाइन:* ${info.contact}\n\n` +
    `_अधिक जानकारी या मेन्यू के लिए *0* भेजें।_`
  );
}

function formatHolidaysAndNoticesReply() {
  const info = getSchoolInfoVars();
  const op = getSchoolOpeningInfo();
  const noticeBlock = buildNoticesBlock();
  const holidays = Array.isArray(syncedHolidays) ? syncedHolidays : [];
  const holidayLines =
    holidays.length > 0
      ? holidays
          .slice(0, 10)
          .map(
            (h) =>
              `• *${h.title}*: ${h.startDate}${h.endDate && h.endDate !== h.startDate ? ` se ${h.endDate}` : ""} (${h.days || 1} din)`
          )
          .join("\n")
      : "";
  const openingParts = [];
  if (op.formatted) openingParts.push(`Opening: *${op.formatted}*`);
  if (op.formattedClassesDate) openingParts.push(`Classes Start: *${op.formattedClassesDate}*`);
  if (op.note) openingParts.push(op.note);
  const openingBanner = openingParts.length > 0 ? `🏫 *School Opening Update:* ${openingParts.join(" | ")}\n\n` : "";
  const titleLabel = openingParts.length > 0 ? "Opening, Holidays & Notice Board" : "Holidays & Notice Board";
  return (
    `${getIstGreeting()}! 🙏 *${info.schoolName} — ${titleLabel}*\n\n` +
    `${openingBanner}` +
    `${noticeBlock}` +
    (holidayLines ? `\n\n🗓️ *Aagami Chhuttiyan (School Holidays):*\n${holidayLines}` : "") +
    `\n\n_Menu ke liye *0* bhejein._`
  );
}

function formatTeachersReply(queryText = "", preferredClasses = []) {
  const info = getSchoolInfoVars();
  const teachers = Array.isArray(syncedTeachers) ? syncedTeachers : [];
  if (teachers.length === 0) {
    return `👩‍🏫 *${info.schoolName} Faculty:*\nTeachers list abhi sync nahi hai. Office Contact: *${info.contact}*\n\n_Menu ke liye *0* bhejein._`;
  }
  const clsToken = extractClassTokenFromQuery(queryText);
  const qWords = extractCleanTokens(queryText, 3);
  const prefTokens = new Set(
    (Array.isArray(preferredClasses) ? preferredClasses : [])
      .map((c) => normalizeClassToken(c))
      .filter(Boolean)
  );

  let list = teachers;
  if (clsToken) {
    const byCls = teachers.filter((t) => normalizeClassToken(t.classTeacherOf || "") === clsToken);
    if (byCls.length > 0) list = byCls;
  } else if (qWords.length > 0) {
    const byQuery = teachers.filter((t) => {
      const hay = `${t.name || ""} ${(t.subjects || []).join(" ")} ${t.classTeacherOf || ""}`.toLowerCase();
      return qWords.some((w) => hay.includes(w));
    });
    if (byQuery.length > 0) list = byQuery;
  } else if (prefTokens.size > 0) {
    const byPref = teachers.filter((t) => prefTokens.has(normalizeClassToken(t.classTeacherOf || "")));
    if (byPref.length > 0) list = byPref;
  }

  const lines = list
    .slice(0, 14)
    .map(
      (t) =>
        `• *${t.name}*` +
        `${t.classTeacherOf ? ` — Class Teacher: *${t.classTeacherOf}*` : ""}` +
        `${Array.isArray(t.subjects) && t.subjects.length > 0 ? ` _(${t.subjects.join(", ")})_` : ""}`
    )
    .join("\n");
  const links = buildWebsiteLinks(info);
  return (
    `👩‍🏫 *${info.schoolName} — Teachers List:*\n\n${lines}\n\n` +
    `🏫 *Campus & Faculty Page:* ${links.campus}\n` +
    `_Menu ke liye *0* bhejein._`
  );
}

function formatBusRoutesQueryReply(queryText = "", chatKey = "") {
  const info = getSchoolInfoVars();
  const routes = Array.isArray(syncedBusRoutes) ? syncedBusRoutes : [];
  const villageHit = findVillageVanRate(queryText);
  if (villageHit.matched && villageHit.monthlyFee > 0) {
    if (chatKey) awaitingVanInquiryMap.delete(chatKey);
    const links = buildWebsiteLinks(info);
    return (
      `${getIstGreeting()}! 🙏 *${villageHit.stopName} — School Van / Bus Rate (${info.schoolName})*\n\n` +
      `• 📍 *Village / Stop:* *${villageHit.stopName}*\n` +
      `• 🚌 *Route / Bus:* ${villageHit.routeName}${villageHit.busNumber ? ` (${villageHit.busNumber})` : ""}\n` +
      (villageHit.pickupTime
        ? `• ⏰ *Timing:* Pick ${villageHit.pickupTime}${villageHit.dropTime ? ` · Drop ${villageHit.dropTime}` : ""}\n`
        : "") +
      `• 💳 *Monthly Van Rate:* *₹${villageHit.monthlyFee}/mahina*\n\n` +
      `📝 *Online Admission Form:* ${links.admission}\n` +
      `_Kisi Class ka poora fee hisab (1st Month + Van ke saath) dekhne ke liye Class likhein, ya Menu ke liye *0* bhejein._`
    );
  }

  if (chatKey) {
    awaitingVanInquiryMap.set(chatKey, { at: Date.now(), step: "ASK_VILLAGE", classRow: null });
  }
  const sampleStops = getSampleVillageStopNames(4);
  const villageAskLine =
    `\n\n📍 *Apne Village / Gaon ka naam likh kar bhejein*` +
    `${sampleStops.length > 0 ? ` _(jaise: ${sampleStops.join(", ")})_` : ""} — main aapke gaon ka exact monthly Van rate bata dunga!`;

  if (routes.length === 0) {
    return `${getIstGreeting()}! 🙏 *${info.schoolName} Bus / Van:*\n${buildBusRoutesLines()}${villageAskLine}\n\nOffice: *${info.contact}* | _Menu: *0*_`;
  }
  const qWords = extractCleanTokens(queryText, 3);
  let matched = [];
  if (qWords.length > 0) {
    matched = routes.filter((r) => {
      const hay = `${r.routeName || ""} ${r.busNumber || ""} ${(r.stops || []).join(" ")}`.toLowerCase();
      return qWords.some((w) => hay.includes(w));
    });
  }
  const showList = matched.length > 0 ? matched : routes.slice(0, 8);
  const lines = showList
    .map(
      (r) =>
        `• *${r.routeName || r.busNumber}*${r.monthlyFee ? ` (₹${r.monthlyFee}/mo)` : ""}` +
        `${r.driverName ? ` — Driver: ${r.driverName}${r.driverPhone ? ` (${r.driverPhone})` : ""}` : ""}` +
        `${Array.isArray(r.stops) && r.stops.length > 0 ? `\n  Stops: ${r.stops.join(", ")}` : ""}`
    )
    .join("\n");
  return (
    `${getIstGreeting()}! 🙏 *${info.schoolName} — Bus / Van Routes` +
    `${matched.length > 0 ? " (Aapke Gaon ke Liye)" : ""}:*\n\n` +
    `${lines}${villageAskLine}\n_Menu ke liye *0* bhejein._`
  );
}

function formatAppLinkReply() {
  const info = getSchoolInfoVars();
  const appUrl = info.appDownloadUrl || info.portalUrl || "https://lmps27.vercel.app";
  const hasSeparatePortal =
    info.appDownloadUrl && info.portalUrl && info.appDownloadUrl !== info.portalUrl;
  return (
    `${getIstGreeting()}! 🙏 *${info.schoolName} — School+ App Link*\n\n` +
    `📲 *Download / Open School+ App:*\n${appUrl}\n` +
    (hasSeparatePortal ? `🌐 *Online Portal:* ${info.portalUrl}\n` : "") +
    `\n• *Setup kaise karein:* App kholkar account banayein aur *Student Digital ID Card QR Code* scan karke apne bachche ko add karein.\n` +
    `• *Special Feature:* Yahan *NSTA AI* aapko message padh kar (voice me) bhi sunata hai, aur sabhi Fee Slips, Receipts, Attendance & Homework turant milte hain.\n\n` +
    `_Main Menu ke liye *0* bhejein._`
  );
}

function formatAddressContactReply() {
  const info = getSchoolInfoVars();
  const links = buildWebsiteLinks(info);
  return (
    `📍 *${info.schoolName} — Pata & Office Contact*\n` +
    `• Address: *${info.address}*\n` +
    (info.locationUrl ? `• Google Map Location: ${info.locationUrl}\n` : "") +
    `• Admin: *Nadim Sir* | Principal: Shahid Khan Sir | Director: Md. Ehsan Sir\n` +
    `• Office Mobile: *${info.contact}*\n` +
    `• 📞 *Contact & Inquiry Page:* ${links.contact}\n` +
    `• 🌐 *Full School Website:* ${links.home}\n` +
    (info.appDownloadUrl && info.appDownloadUrl !== info.portalUrl
      ? `• 📲 *School+ App Link:* ${info.appDownloadUrl}\n`
      : "") +
    `\n_Main Menu ke liye *0* bhejein._`
  );
}

function buildVisitorFeeDisambiguationReply(info) {
  return (
    `${getIstGreeting()}! 🙏 *${info.schoolName} — Fee Jankari*\n` +
    `Kripya batayein aapko kis tarah ki fee jankari chahiye?\n\n` +
    `1️⃣ *Naye Admission ka Fee Hisab* — Bas *Class* likhein _(jaise Nursery, LKG, Class 3)_\n` +
    `2️⃣ *Padh Rahe Bachche ki Fee / Baki Dues / Slip* — *Bachche ka Naam + Class* ke saath *Registered Mobile No.* (ya Father Name / Roll No) bhejein.\n\n` +
    `_(Sabhi class ka chart dekhne ke liye *all class fee chart* likhein | Main Menu: *0*)_`
  );
}

function handleMenuOptionReply({ chatKey, choice, isRegisteredParent, parentMatch }) {
  const info = getSchoolInfoVars();

  if (isRegisteredParent && parentMatch) {
    const students = Array.isArray(parentMatch.students) ? parentMatch.students : [];
    if (choice === 1) {
      const details = students
        .map((s) => {
          const hwLines = Array.isArray(s.homeworkList) && s.homeworkList.length > 0
            ? s.homeworkList.map((h) => `    - ${h}`).join("\n")
            : `    - ${s.latestHomework || "Aaj koi naya homework darj nahi hai"}`;
          const attDates = Array.isArray(s.recentAttendanceDates) && s.recentAttendanceDates.length > 0
            ? `  🗓️ *Recent Dates:* ${s.recentAttendanceDates.slice(0, 5).join(" • ")}\n`
            : "";
          const lecLine = Array.isArray(s.recentLectures) && s.recentLectures.length > 0
            ? `\n  📖 *Latest Lecture:* ${s.recentLectures[0]}`
            : "";
          return (
            `• *${s.name}* (${s.className}${s.rollNo ? `, Roll ${s.rollNo}` : ""})\n` +
            `  📋 *Aaj ki Attendance:* ${s.todayAttendance || "Mark nahi hui"}\n` +
            (s.monthlyAttendanceSummary ? `  📆 *Monthly:* ${s.monthlyAttendanceSummary}\n` : "") +
            attDates +
            `  📚 *Homework:*\n${hwLines}` +
            lecLine +
            (s.latestExamResult ? `\n  🏆 *Latest Exam:* ${s.latestExamResult}` : "")
          );
        })
        .join("\n\n");
      return (
        `${details || "Student details abhi app se sync nahi hui hain."}\n\n` +
        `_Kisi aur jankari ke liye seedha sawal likhein (jaise Profile, Leave, Result), ya Menu ke liye *0* bhejein._`
      );
    }

    if (choice === 2) {
      const feeLines = students
        .map((s) => {
          const receipts = Array.isArray(s.recentReceipts) && s.recentReceipts.length > 0
            ? s.recentReceipts.map((r) => `    - ${r}`).join("\n")
            : s.latestReceiptInfo
            ? `    - ${s.latestReceiptInfo}`
            : "    - Koi haal ki receipt record nahi mili";
          const pendingLine = Array.isArray(s.pendingMonths) && s.pendingMonths.length > 0
            ? `\n  📌 *Pending Breakdown:* ${s.pendingMonths.join(" | ")}`
            : "";
          const admDueLine = Number(s.admissionDueBalance || 0) > 0
            ? `\n  ⚠️ *Admission Baki:* ₹${Number(s.admissionDueBalance).toLocaleString("en-IN")}`
            : "";
          const prevDueLine = Number(s.previousSessionDue || 0) > 0
            ? `\n  ⚠️ *Pichhle Session Baki:* ₹${Number(s.previousSessionDue).toLocaleString("en-IN")}`
            : "";
          return (
            `• *${s.name}* (${s.className}): *${s.feeStatus || "Fee clear ✓"}*` +
            pendingLine +
            admDueLine +
            prevDueLine +
            `\n  🧾 *Recent Paid Receipts:*\n${receipts}`
          );
        })
        .join("\n\n");
      const totalFamilyDue = students.reduce((sum, s) => sum + Math.max(0, Number(s.pendingDueAmount || 0)), 0);
      const familySummaryLine =
        students.length > 1 && totalFamilyDue > 0
          ? `\n\n👨‍👩‍👧‍👦 *Total Combined Family Dues (${students.length} Children): ₹${totalFamilyDue.toLocaleString("en-IN")}*`
          : "";
      const hasSibAcc = students.some((s) => Boolean(s.isSiblingDiscountAccount));
      const offerRuleLine = hasSibAcc
        ? `⏳ _भाई-बहन छूट वाले खाते में छूट केवल *5 तारीख तक* जमा करने पर ही मिलेगी — 5 तारीख के बाद पूरा 100% शुल्क देय होगा।_`
        : `⚡ _ऑफर: *10 तारीख तक* फीस जमा करने पर *5% डिस्काउंट* मिल जाएगा (10 तारीख के बाद पूरा 100% शुल्क देय होगा)।_`;
      return (
        `💳 *Live Fee Details & Paid Receipts:*\n${feeLines}${familySummaryLine}\n\n` +
        `${offerRuleLine}\n` +
        `📄 _Fee Slip PDF ke liye *PDF* ya Admission Receipt ke liye *Admission Receipt* likh kar bhejein._\n` +
        `Office Contact: ${info.contact} | _Main Menu ke liye *0* bhejein._`
      );
    }

    if (choice === 3) {
      return `${buildNoticesBlock()}\n\n_Main Menu ke liye *0* bhejein._`;
    }

    if (choice === 4) {
      const resultLines = students
        .map(
          (s) => {
            const isPubMarks = isMarksheetPublishedForStudent(s);
            const admitCfg = getPublishedAdmitConfigForStudent(s);
            const exams = isPubMarks && Array.isArray(s.allExamResults) && s.allExamResults.length > 0
              ? s.allExamResults.map((e) => `    - ${e}`).join("\n")
              : isPubMarks && s.latestExamResult
              ? `    - ${s.latestExamResult}`
              : "    - ⏳ Abhi Marksheet / Exam Result publish nahi kiya gaya hai";
            return (
              `• *${s.name}* (${s.className}):` +
              `\n  🏆 *Exam Marks:*\n${exams}` +
              (admitCfg && s.upcomingExamSchedule
                ? `\n  🗓️ *Published Admit Card / Exam Schedule:* ${s.upcomingExamSchedule}`
                : "\n  🪪 *Admit Card:* ⏳ Abhi publish nahi kiya gaya hai") +
              (s.classTeacherName ? `\n  👩‍🏫 *Class Teacher:* ${s.classTeacherName}` : "") +
              (s.busInfo ? `\n  🚌 *Transport:* ${s.busInfo}` : "")
            );
          }
        )
        .join("\n\n");
      const ttLines = buildExamTimetablesLines();
      return (
        `📝 *Exam Result, Admit Card & Transport Info:*\n${resultLines}` +
        (ttLines ? `\n\n📅 *Published Exam Timetable:*\n${ttLines}` : "") +
        `\n\n_(Published Marksheet / Admit Card PDF ke liye *Marksheet PDF* ya *Admit Card* likh kar bhejein | Menu: *0*)_`
      );
    }

    if (choice === 5) {
      const pause24hMs = 24 * 60 * 60 * 1000;
      humanPausedUntil.set(chatKey, Math.max(humanPausedUntil.get(chatKey) || 0, Date.now() + pause24hMs));
      scheduleChatStatePersist();
      const statusNote = getActiveSirStatusNote();
      if (String(liveConfig.replyLanguageMode || "BILINGUAL_PAIRED").toUpperCase() === "BILINGUAL_PAIRED") {
        return (
          `Sure *${parentMatch.parentName || "Ji"}*! 👍 ${statusNote ? `${statusNote}\n` : ""}` +
          `*NSTA AI* has been paused in this chat for the next *24 hours* — you can leave your message here and Sir will reply personally shortly. *(Send "Start AI" or #on anytime to resume)*\n\n` +
          `───────────────\n` +
          `🇮🇳 *हिंदी (Hindi):*\n` +
          `ठीक है *${parentMatch.parentName || "जी"}*! 👍 *NSTA AI* इस चैट में अगले *24 घंटे* के लिए रोक दिया गया है — आप अपना संदेश यहीं लिख दें, सर थोड़ी देर में स्वयं आपसे बात करेंगे। *(फिर से चालू करने के लिए *"Start AI"* या *#on* लिखें)*`
        );
      }
      if (statusNote) {
        return `Theek hai *${parentMatch.parentName || "ji"}*! 👍 ${statusNote}\n\n*NSTA AI* is chat me agle *24 ghante* ke liye pause ho gaya hai — aap apna message yahin likh sakte hain. *(Turant wapas chalu karne ke liye "Start AI" ya #on likhein)*`;
      }
      return `Theek hai *${parentMatch.parentName || "ji"}*! 👍 *NSTA AI* sirf is chat me agle *24 ghante* ke liye pause kar diya gaya hai — thodi der me Sir khud aapse baat karenge. *(Wapas chalu karne ke liye *"Start AI"* ya *#on* likhein)*`;
    }
    return null;
  }

  // Unknown Visitor / New Enquiry Options (1-4)
  if (choice === 1) {
    awaitingFeeClassMap.set(chatKey, { at: Date.now() });
    awaitingLeadCapture.delete(chatKey);
    return buildAskFeeClassPrompt(info);
  }

  const modeOpt = String(liveConfig.replyLanguageMode || "BILINGUAL_PAIRED").toUpperCase();

  if (choice === 2) {
    const noticeBlock = buildNoticesBlock();
    const links = buildWebsiteLinks(info);
    const routesBlock = buildBusRoutesLines();
    if (modeOpt === "BILINGUAL_PAIRED") {
      return (
        `🏫 *Classes, Bus Routes & Notices — ${info.schoolName}*\n` +
        `• *Classes:* Nursery, LKG, UKG & Class 1 to 10 (CBSE Pattern)\n` +
        `• *School Timing:* Morning Session (Office: ${info.contact})\n\n` +
        `🚌 *School Bus / Van Routes:*\n${routesBlock}\n\n` +
        `${noticeBlock}\n\n` +
        `• 🏫 *Campus & Facilities:* ${links.campus}\n` +
        `• 🌐 *Full Website:* ${links.home}\n` +
        `_(Ask about your village or any class, or send *0* for Main Menu)_\n\n` +
        `───────────────\n` +
        `🇮🇳 *हिंदी (Hindi):*\n` +
        `🏫 *कक्षाएँ, बस मार्ग एवं सूचनाएँ — ${info.schoolName}*\n` +
        `• *कक्षाएँ:* नर्सरी, एलकेजी, यूकेजी और कक्षा 1 से 10 तक (सीबीएसई पैटर्न)\n` +
        `• *विद्यालय समय:* प्रातःकालीन सत्र (कार्यालय संपर्क: ${info.contact})\n\n` +
        `🚌 *विद्यालय बस / वैन मार्ग:*\n${routesBlock}\n\n` +
        `_(अपने गाँव या किसी कक्षा के बारे में पूछने के लिए लिखें, या मुख्य विकल्प देखने के लिए *0* भेजें)_`
      );
    }
    return (
      `🏫 *Classes, Bus Routes & Notices — ${info.schoolName}*\n` +
      `• *Classes:* Nursery, LKG, UKG aur Class 1 se 10 tak (CBSE Pattern)\n` +
      `• *School Timing:* Morning Session (Office: ${info.contact})\n\n` +
      `🚌 *School Bus / Van Routes:*\n${routesBlock}\n\n` +
      `${noticeBlock}\n\n` +
      `• 🏫 *Campus & Facilities:* ${links.campus}\n` +
      `• 🌐 *Full Website:* ${links.home}\n` +
      `_Apne gaon ya kisi class ke baare me poochhne ke liye likhein, ya Menu ke liye *0* bhejein._`
    );
  }

  if (choice === 3) {
    const links = buildWebsiteLinks(info);
    if (modeOpt === "BILINGUAL_PAIRED") {
      return (
        `📍 *${info.schoolName} — Contact & Address*\n` +
        `• *Address:* ${info.address}\n` +
        (info.locationUrl ? `• *Google Map Location:* ${info.locationUrl}\n` : "") +
        `• *Admin:* Nadim Sir | *Principal:* Shahid Khan Sir | *Director:* Md. Ehsan Sir\n` +
        `• *Office Mobile:* ${info.contact}\n` +
        `• 📞 *Contact Page:* ${links.contact}\n` +
        `• 🌐 *Full Website:* ${links.home}\n` +
        `_(Send *0* for Main Menu)_\n\n` +
        `───────────────\n` +
        `🇮🇳 *हिंदी (Hindi):*\n` +
        `📍 *${info.schoolName} — पता और संपर्क विवरण*\n` +
        `• *पता:* ${info.address}\n` +
        (info.locationUrl ? `• *गूगल मैप स्थान:* ${info.locationUrl}\n` : "") +
        `• *प्रशासक:* नदीम सर | *प्रधानाचार्य:* शाहिद खान सर | *निदेशक:* मो. एहसान सर\n` +
        `• *कार्यालय मोबाइल:* ${info.contact}\n` +
        `_(मुख्य विकल्प देखने के लिए *0* भेजें)_`
      );
    }
    return (
      `📍 *${info.schoolName} — Contact & Address*\n` +
      `• Pata: *${info.address}*\n` +
      (info.locationUrl ? `• Google Map Location: ${info.locationUrl}\n` : "") +
      `• Admin: *Nadim Sir* | Principal: Shahid Khan Sir | Director: Md. Ehsan Sir\n` +
      `• Office Mobile: *${info.contact}*\n` +
      `• 📞 *Contact Page:* ${links.contact}\n` +
      `• 🌐 *Full Website:* ${links.home}\n\n` +
      `_Main Menu ke liye *0* bhejein._`
    );
  }

  if (choice === 4) {
    const pause24hMs = 24 * 60 * 60 * 1000;
    humanPausedUntil.set(chatKey, Math.max(humanPausedUntil.get(chatKey) || 0, Date.now() + pause24hMs));
    awaitingLeadCapture.delete(chatKey);
    awaitingFeeClassMap.delete(chatKey);
    scheduleChatStatePersist();
    const statusNote = getActiveSirStatusNote();
    if (modeOpt === "BILINGUAL_PAIRED") {
      return (
        `Sure! 👍 ${statusNote ? `${statusNote}\n` : ""}` +
        `*NSTA AI* has been paused in this chat for the next *24 hours* — please leave your message here, and Sir will speak with you personally soon. *(Send "Start AI" or #on anytime to resume)*\n\n` +
        `───────────────\n` +
        `🇮🇳 *हिंदी (Hindi):*\n` +
        `जी ज़रूर! 👍 *NSTA AI* इस चैट में अगले *24 घंटे* के लिए रोक दिया गया है — आप अपना संदेश यहीं लिख दें, सर खाली होते ही स्वयं आपसे बात करेंगे। *(फिर से चालू करने के लिए *"Start AI"* या *#on* लिखें)*`
      );
    }
    if (statusNote) {
      return `Ji zaroor! 👍 ${statusNote}\n\n*NSTA AI* ko sirf is chat me agle *24 ghante* ke liye pause kar diya gaya hai — aap apna message chhod dein, free hote hi Sir baat karenge. *(Wapas chalu karne ke liye *"Start AI"* ya *#on* likhein)*`;
    }
    return `Ji zaroor! 👍 *NSTA AI* ko sirf is chat me agle *24 ghante* ke liye pause kar diya gaya hai — thodi der me Sir khud aapse personal baat karenge. *(Wapas chalu karne ke liye *"Start AI"* ya *#on* likhein)*`;
  }

  if (choice === 5) {
    awaitingLeadCapture.delete(chatKey);
    awaitingFeeClassMap.delete(chatKey);
    return (
      `🪪 *Existing Parent Verification — ${info.schoolName}*\n\n` +
      `Agar aap school ke registered parent hain aur apne bachche ki *Fee Slip, Paid Receipt, Attendance, Homework ya Marksheet* dekhna chahte hain, to kripya ek hi message me ye detail bhejein:\n` +
      `• *Bachche ka Naam* + *Class* + *School me Registered Mobile Number* (ya *Father Name* / *Roll No*)\n\n` +
      `Example: _"Aarav Kumar, Class 3, 9835763641"_\n` +
      `_Verify hote hi aapko turant live records aur PDF mil jayenge._`
    );
  }

  return null;
}

// ── 2-LEVEL HYBRID INTERACTIVE WHATSAPP POLL MENU ENGINE ──────────────────────
function computePollOptionHashHex(optionText) {
  return crypto.createHash("sha256").update(Buffer.from(String(optionText || ""), "utf8")).digest("hex");
}

function buildRestoredPollMessagePayload(entry) {
  if (!entry?.messageSecretB64 || !Array.isArray(entry?.optionsMeta)) return undefined;
  try {
    const secretBuf = Buffer.from(entry.messageSecretB64, "base64");
    if (!secretBuf || secretBuf.length < 16) return undefined;
    return {
      messageContextInfo: { messageSecret: secretBuf },
      pollCreationMessage: {
        name: String(entry.title || "School Menu"),
        options: entry.optionsMeta.map((o) => ({ optionName: String(o.text || "") })),
        selectableOptionsCount: Number(entry.selectableCount ?? 1),
      },
    };
  } catch {
    return undefined;
  }
}

function getStoredPollMessageForBaileys(key) {
  const id = key?.id;
  if (!id) return undefined;
  const entry = sentPollMenuStore.get(id);
  if (!entry) return undefined;
  if (entry.pollMessagePayload) return entry.pollMessagePayload;
  const rebuilt = buildRestoredPollMessagePayload(entry);
  if (rebuilt) entry.pollMessagePayload = rebuilt;
  return rebuilt;
}

function extractPollMessageSecretBytes(sentMsg) {
  const m =
    sentMsg?.message?.ephemeralMessage?.message ||
    sentMsg?.message?.viewOnceMessage?.message ||
    sentMsg?.message?.viewOnceMessageV2?.message ||
    sentMsg?.message;
  const raw =
    m?.messageContextInfo?.messageSecret ||
    sentMsg?.message?.messageContextInfo?.messageSecret ||
    null;
  if (!raw) return null;
  try {
    const buf = Buffer.from(raw);
    return buf.length >= 16 ? buf : null;
  } catch {
    return null;
  }
}

function rememberSentPollMenu(entry) {
  if (!entry?.id) return;
  sentPollMenuStore.set(entry.id, entry);
  if (sentPollMenuStore.size > 220) {
    const cutoff = Date.now() - 48 * 60 * 60 * 1000;
    for (const [k, v] of sentPollMenuStore.entries()) {
      if (sentPollMenuStore.size <= 160) break;
      if (!v || Number(v.createdAt || 0) < cutoff) {
        sentPollMenuStore.delete(k);
      }
    }
    while (sentPollMenuStore.size > 200) {
      const oldestKey = sentPollMenuStore.keys().next().value;
      if (!oldestKey) break;
      sentPollMenuStore.delete(oldestKey);
    }
  }
  scheduleChatStatePersist();
}

function classifyFeeRowGroup(className = "") {
  const lower = String(className || "").toLowerCase();
  if (/(nursery|nur|l\.?k\.?g|u\.?k\.?g|play|kg|prep)/i.test(lower)) return "pre";
  const m = lower.match(/\b(10|1|2|3|4|5|6|7|8|9)\b/) || lower.match(/\b(x|ix|viii|vii|vi|v|iv|iii|ii|i)\b/);
  if (!m) return "other";
  const tok = m[1];
  const romanMap = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
  const num = Number(tok) || romanMap[tok] || 0;
  if (num >= 1 && num <= 5) return "primary";
  if (num >= 6 && num <= 10) return "higher";
  return "other";
}

function sanitizePollOptionsList(rawOptions = []) {
  const seen = new Set();
  const out = [];
  for (const item of rawOptions) {
    if (!item || !item.text) continue;
    const cleanText = String(item.text).replace(/\s+/g, " ").trim().slice(0, 96);
    if (!cleanText || seen.has(cleanText)) continue;
    seen.add(cleanText);
    out.push({
      ...item,
      text: cleanText,
      hashHex: computePollOptionHashHex(cleanText),
    });
    if (out.length >= 12) break;
  }
  return out;
}

function buildPollMenuSpec({ kind = "MAIN_MENU", isRegisteredParent = false, parentMatch = null, extra = {} }) {
  const info = getSchoolInfoVars();
  const greet = getIstGreeting();
  const kidsShort =
    isRegisteredParent && parentMatch && Array.isArray(parentMatch.students) && parentMatch.students.length > 0
      ? parentMatch.students
          .slice(0, 2)
          .map((s) => `${s.name} (${s.className})`)
          .join(", ")
      : "";
  const parentTitleTag = parentMatch?.parentName ? `${parentMatch.parentName} Ji` : "Parent Ji";

  if (kind === "MAIN_MENU") {
    if (isRegisteredParent && parentMatch) {
      const title =
        `${greet} ${parentTitleTag}! 🙏\n` +
        (kidsShort ? `👶 ${kidsShort}\n` : `${info.schoolName}\n`) +
        `👇 Option par TAP karein (ya 1-5 likhein):`;
      const options = sanitizePollOptionsList([
        { text: "1. 📚 Attendance, Homework & ID Card", action: "OPEN_SUB_ACADEMICS", choice: 1 },
        { text: "2. 💳 Fee Dues, UPI & PDF Receipt", action: "OPEN_SUB_FEES", choice: 2 },
        { text: "3. 📢 School Notice Board & Holidays", action: "M_NOTICES", choice: 3 },
        { text: "4. 🏆 Result, Admit Card & Transport", action: "OPEN_SUB_EXAMS_TRANSIT", choice: 4 },
        { text: "5. 👨‍🏫 Sir se Seedhi Baat (Pause AI)", action: "M_PAUSE_SIR", choice: 5 },
      ]);
      return { kind, title: title.slice(0, 245), selectableCount: 1, options };
    }

    const title =
      `${greet}! 🙏 ${info.schoolName}\n` +
      `👇 Option par TAP karein (ya 1-5 likhein):`;
    const options = sanitizePollOptionsList([
      { text: "1. 🎓 Naya Admission & Class Fee Chart", action: "OPEN_VISITOR_ADMISSION_GROUPS", choice: 1 },
      { text: "2. 🚌 School Timing, Bus Routes & Notice", action: "OPEN_VISITOR_CAMPUS_BUS", choice: 2 },
      { text: "3. 📍 School Address, Map & Office Call", action: "V_ADDRESS_CONTACT", choice: 3 },
      { text: "4. 👨‍🏫 Sir se Seedhi Baat (Pause AI)", action: "M_PAUSE_SIR", choice: 4 },
      { text: "5. 🪪 Existing Parent Verify (Slip/Marks)", action: "V_VERIFY_PARENT", choice: 5 },
    ]);
    return { kind, title: title.slice(0, 245), selectableCount: 1, options };
  }

  if (kind === "PARENT_SUB_ACADEMICS") {
    const title =
      `📚 ${kidsShort || parentTitleTag}\n` +
      `👇 Jo chahiye tick karein (Multi-Select — ek ya kai chunein):`;
    const options = sanitizePollOptionsList([
      { text: "📋 Aaj ki Attendance & Monthly Record", action: "P_ATTENDANCE" },
      { text: "📚 Aaj ka Homework & Lectures", action: "P_HOMEWORK" },
      { text: "🪪 Student ID Card (PDF)", action: "P_ID_CARD_PDF" },
      { text: "📜 Bonafide / Study Certificate (PDF)", action: "P_BONAFIDE_PDF" },
      { text: "⚡ Sabhi Detail + ID Card Ek Saath", action: "P_ALL_ACADEMICS" },
      { text: "🔙 Main Menu (Wapas)", action: "OPEN_MAIN_MENU" },
    ]);
    return { kind, title: title.slice(0, 245), selectableCount: 0, options };
  }

  if (kind === "PARENT_SUB_FEES") {
    const title =
      `💳 ${kidsShort || parentTitleTag} — Fee & Receipts\n` +
      `👇 Jo chahiye tick karein (Multi-Select):`;
    const options = sanitizePollOptionsList([
      { text: "💰 Live Baki Dues & Monthly Breakdown", action: "P_FEE_DETAILS" },
      { text: "📄 Fee Demand / Dues Slip (PDF)", action: "P_FEE_DEMAND_PDF" },
      { text: "🧾 Paid Fee / Admission Receipt (PDF)", action: "P_FEE_RECEIPT_PDF" },
      { text: "📲 Online UPI ID & Discount Niyam", action: "P_UPI_INFO" },
      { text: "⚡ Sabhi Fee Info + PDF Ek Saath", action: "P_ALL_FEES" },
      { text: "🔙 Main Menu (Wapas)", action: "OPEN_MAIN_MENU" },
    ]);
    return { kind, title: title.slice(0, 245), selectableCount: 0, options };
  }

  if (kind === "PARENT_SUB_EXAMS_TRANSIT") {
    const title =
      `🏆 ${kidsShort || parentTitleTag} — Exam & Transport\n` +
      `👇 Jo chahiye tick karein (Multi-Select):`;
    const options = sanitizePollOptionsList([
      { text: "🏆 Published Exam Marks & Result", action: "P_MARKS_TEXT" },
      { text: "📄 Marksheet / Progress Report (PDF)", action: "P_MARKSHEET_PDF" },
      { text: "🪪 Exam Admit Card (PDF) & Timetable", action: "P_ADMIT_CARD_PDF" },
      { text: "🚌 School Bus / Van & Class Teacher", action: "P_TRANSPORT_TEACHER" },
      { text: "🔙 Main Menu (Wapas)", action: "OPEN_MAIN_MENU" },
    ]);
    return { kind, title: title.slice(0, 245), selectableCount: 0, options };
  }

  if (kind === "VISITOR_SUB_ADMISSION_GROUP") {
    const title =
      `🎓 Naya Admission & Fee Chart (${info.schoolName})\n` +
      `📌 Note: Admission ke samay 1 Month Advance Tuition Fee lagti hai.\n` +
      `👇 Class Group par TAP karein:`;
    const options = sanitizePollOptionsList([
      { text: "🐣 Pre-Primary (Nursery, LKG, UKG)", action: "OPEN_CLASS_GROUP", group: "pre" },
      { text: "📖 Primary Section (Class 1 se 5)", action: "OPEN_CLASS_GROUP", group: "primary" },
      { text: "📘 Middle & High (Class 6 se 10)", action: "OPEN_CLASS_GROUP", group: "higher" },
      { text: "📊 Sabhi Classes ka Full Fee Chart", action: "V_ALL_FEE_CHART" },
      { text: "🌐 Online Admission Form & Rules", action: "V_ADMISSION_RULES" },
      { text: "🔙 Main Menu (Wapas)", action: "OPEN_MAIN_MENU" },
    ]);
    return { kind, title: title.slice(0, 245), selectableCount: 1, options };
  }

  if (kind === "VISITOR_SUB_CLASS_LIST") {
    const grp = String(extra?.group || "pre");
    const rows = getActiveFeeChartRows();
    const filtered = rows.filter((r) => classifyFeeRowGroup(r.className) === grp);
    const chosenRows = (filtered.length > 0 ? filtered : rows).slice(0, 10);
    const grpLabel =
      grp === "pre"
        ? "Pre-Primary Classes"
        : grp === "primary"
        ? "Primary Classes (1–5)"
        : "Middle & High (6–10)";
    const title = `📘 ${grpLabel} — Exact Fee dekhne ke liye Class par TAP karein:`;
    const opts = chosenRows.map((r) => ({
      text: `🎓 ${r.className} (Monthly ₹${Number(r.tuitionFee || 0).toLocaleString("en-IN")})`,
      action: "V_SELECT_CLASS_FEE",
      className: r.className,
    }));
    opts.push({ text: "🔙 Pichhla Menu (Class Groups)", action: "OPEN_VISITOR_ADMISSION_GROUPS" });
    opts.push({ text: "🏠 Main Menu", action: "OPEN_MAIN_MENU" });
    return { kind, title: title.slice(0, 245), selectableCount: 1, options: sanitizePollOptionsList(opts) };
  }

  if (kind === "VISITOR_VAN_YES_NO") {
    const cls = String(extra?.className || "is class");
    const title = `🚌 Kya aapko *${cls}* ke liye School Van / Bus suvidha chahiye?`;
    const options = sanitizePollOptionsList([
      { text: "✅ Haan, School Van Chahiye (Gaon Rate)", action: "V_VAN_YES" },
      { text: "❌ Nahi, Van Nahi Chahiye (Final Fee)", action: "V_VAN_NO" },
      { text: "🔙 Doosri Class Dekhein", action: "OPEN_VISITOR_ADMISSION_GROUPS" },
      { text: "🏠 Main Menu", action: "OPEN_MAIN_MENU" },
    ]);
    return { kind, title: title.slice(0, 245), selectableCount: 1, options };
  }

  if (kind === "VISITOR_SUB_CAMPUS_BUS") {
    const title =
      `🚌 ${info.schoolName} — Bus, Timing & Notices\n` +
      `👇 Jo dekhna hai tick karein (Multi-Select):`;
    const options = sanitizePollOptionsList([
      { text: "🚌 Bus / Van Routes & Gaon Rates", action: "V_BUS_ROUTES" },
      { text: "📢 Notice Board & Holidays", action: "V_NOTICES" },
      { text: "🏫 School Timing & Campus Link", action: "V_CAMPUS_INFO" },
      { text: "📲 School+ App Link & Features", action: "V_APP_LINK" },
      { text: "🔙 Main Menu (Wapas)", action: "OPEN_MAIN_MENU" },
    ]);
    return { kind, title: title.slice(0, 245), selectableCount: 0, options };
  }

  return buildPollMenuSpec({ kind: "MAIN_MENU", isRegisteredParent, parentMatch, extra });
}

async function sendSocketTextMessage({
  sock,
  slotId,
  chatJid,
  replyJid,
  chatKey,
  senderPhone10 = "",
  senderName = "",
  senderType = "VISITOR",
  text = "",
  incomingTextForFollowup = "",
}) {
  const st = slotStates[slotId];
  const hasCustomFooter = /Powered by NSTA AI/i.test(String(text || ""));
  const finalOutgoingText = hasCustomFooter ? String(text || "").trim() : appendAiSignature(text);
  if (!finalOutgoingText) return null;

  const targetTargets = replyJid && replyJid !== chatJid ? [replyJid, chatJid] : [chatJid];
  let sentMsg = null;
  let sendErr = null;
  for (const target of targetTargets) {
    if (!target) continue;
    try {
      try {
        await sock.sendPresenceUpdate("composing", target);
      } catch {}
      await new Promise((r) => setTimeout(r, 400));
      try {
        await sock.sendPresenceUpdate("paused", target);
      } catch {}
      sentMsg = await sock.sendMessage(target, { text: finalOutgoingText });
      if (sentMsg) break;
    } catch (err) {
      sendErr = err;
      console.warn(`[Slot ${slotId}] sendMessage failed for ${target}:`, err?.message || err);
    }
  }
  if (!sentMsg) {
    recordDebugEvent(slotId, "SEND_FAILED", {
      error: String(sendErr?.message || "Unknown send error").slice(0, 120),
    });
    throw sendErr || new Error("sendMessage failed");
  }
  if (sentMsg?.key?.id) {
    botSentMessageIds.add(sentMsg.key.id);
    setTimeout(() => botSentMessageIds.delete(sentMsg.key.id), 5 * 60 * 1000);
  }
  if (chatKey) lastBotReplyAt.set(chatKey, Date.now());
  if (st) st.repliedCount += 1;
  if (chatKey && incomingTextForFollowup) {
    recordInboundForSafe24hFollowup({
      slotId,
      chatKey,
      chatJid: replyJid || chatJid,
      phone10: senderPhone10,
      senderName,
      senderType,
      incomingText: incomingTextForFollowup,
    });
  }
  return sentMsg;
}

async function sendSocketPdfDocument({
  sock,
  slotId,
  chatJid,
  replyJid,
  chatKey,
  pdfBuf,
  fileName,
  caption,
}) {
  const st = slotStates[slotId];
  const targetTargets = replyJid && replyJid !== chatJid ? [replyJid, chatJid] : [chatJid];
  let sentDoc = null;
  let lastSendErr = null;
  for (const target of targetTargets) {
    if (!target) continue;
    try {
      try {
        await sock.sendPresenceUpdate("composing", target);
      } catch {}
      await new Promise((r) => setTimeout(r, 350));
      try {
        await sock.sendPresenceUpdate("paused", target);
      } catch {}
      sentDoc = await sock.sendMessage(target, {
        document: pdfBuf,
        mimetype: "application/pdf",
        fileName,
        caption,
      });
      if (sentDoc) break;
    } catch (err) {
      lastSendErr = err;
      console.warn(`[Slot ${slotId}] Document PDF send failed for ${target}:`, err?.message || err);
    }
  }
  if (!sentDoc) {
    throw lastSendErr || new Error("Document PDF send failed on all JID targets");
  }
  if (sentDoc?.key?.id) {
    botSentMessageIds.add(sentDoc.key.id);
    setTimeout(() => botSentMessageIds.delete(sentDoc.key.id), 5 * 60 * 1000);
  }
  if (chatKey) lastBotReplyAt.set(chatKey, Date.now());
  if (st) st.repliedCount += 1;
  return sentDoc;
}

async function dispatchWelcomeLetterPdfToChat({
  sock,
  slotId,
  chatJid,
  replyJid,
  chatKey,
  senderPhone10 = "",
  senderName = "",
  senderType = "VISITOR",
  isRegisteredParent = false,
  parentMatch = null,
  prefix = "",
  incomingText = "",
}) {
  const nowMs = Date.now();
  if (chatKey) {
    welcomePdfV2SentAt.set(chatKey, nowMs);
    welcomePdf2027SentAt.set(chatKey, nowMs);
    firstIntroSentAt.set(chatKey, nowMs);
    scheduleChatStatePersist();
  }
  try {
    const info = getSchoolInfoVars();
    const ownerName = getSlotOwnerName(slotId);
    const skipAppDownloadPromo =
      Boolean(isRegisteredParent) && isParentOrStudentAppLoggedIn(parentMatch);
    const pdfBuf = await generateWelcomeLetterPdfBuffer({
      slotId,
      ownerName,
      schoolVars: info,
      parentMatch,
      isRegisteredParent,
      skipAppDownloadPromo,
    });
    if (!isValidPdfBuffer(pdfBuf)) {
      throw new Error("Invalid welcome letter PDF buffer");
    }
    const caption = `${prefix || ""}${buildFirstTimeWelcomeCaption(
      isRegisteredParent,
      parentMatch,
      slotId
    )}`.trim();
    const schoolSlug = String(info.schoolName || "LIFE_MAKER_PUBLIC_SCHOOL")
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 32);
    await sendSocketPdfDocument({
      sock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      pdfBuf,
      fileName: `Welcome_Letter_2027_${schoolSlug}.pdf`,
      caption,
    });
    if (chatKey) {
      recordInboundForSafe24hFollowup({
        slotId,
        chatKey,
        chatJid: replyJid || chatJid,
        phone10: senderPhone10,
        senderName: parentMatch?.parentName || senderName,
        senderType,
        incomingText: incomingText || "[Welcome Greeting]",
      });
    }
    recordDebugEvent(slotId, "REPLIED_OK", {
      senderType,
      replyMode: liveConfig.replyMode,
      welcomePdf: true,
    });
    return true;
  } catch (err) {
    console.warn(`[Slot ${slotId}] Welcome PDF fallback to text:`, err?.message || err);
    const introMsg = buildFirstTimeIntroText(isRegisteredParent, parentMatch, slotId);
    await sendSocketTextMessage({
      sock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      senderPhone10,
      senderName: parentMatch?.parentName || senderName,
      senderType,
      text: (prefix || "") + introMsg,
      incomingTextForFollowup: incomingText || "[Welcome Greeting]",
    });
    return true;
  }
}

async function dispatchVerifiedParentPdfSlip({
  sock,
  slotId,
  chatJid,
  replyJid,
  chatKey,
  senderName = "",
  isWhitelistedStaff = false,
  activeParent,
  activePhone10 = "",
  incomingText = "",
  captionPrefix = "",
  options = {},
}) {
  if (!activeParent || !Array.isArray(activeParent.students) || activeParent.students.length === 0) {
    return { sent: false, noticeSent: false };
  }
  const kidsList = activeParent.students;
  const preferType = options?.preferReceiptType || "auto";
  const schoolVars = {
    ...getSchoolInfoVars(),
    upiId: syncedSchoolUpiInfo?.upiId || "",
  };
  const senderTypeForLog = isWhitelistedStaff ? "STAFF" : "PARENT";

  const sendTextFallback = async (replyText) =>
    sendSocketTextMessage({
      sock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      senderPhone10: activePhone10,
      senderName: activeParent?.parentName || senderName,
      senderType: senderTypeForLog,
      text: replyText,
      incomingTextForFollowup: incomingText || "[Document Request]",
    });

  const sendPdfDoc = async ({ pdfBuf, fileName, caption }) =>
    sendSocketPdfDocument({
      sock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      pdfBuf,
      fileName,
      caption,
    });

  const findAdmReceipt = (k) => {
    if (k?.latestAdmissionReceipt && (k.latestAdmissionReceipt.amount > 0 || k.latestAdmissionReceipt.receiptNo)) {
      return k.latestAdmissionReceipt;
    }
    const lp = k?.latestPaidReceipt;
    if (lp && (lp.receiptCategory === "admission" || /adm/i.test(String(lp.receiptNo || "")))) {
      return lp;
    }
    return null;
  };

  const admKid = kidsList.find((k) => Boolean(findAdmReceipt(k)));
  const admRec = admKid ? findAdmReceipt(admKid) : null;
  const paidKid = kidsList.find((k) => Boolean(k?.latestPaidReceipt && (k.latestPaidReceipt.amount > 0 || k.latestPaidReceipt.receiptNo)));
  const paidRec = paidKid?.latestPaidReceipt || null;

  const sendStudentCertOrCardPdf = async (kid, docKind, prefixForMsg = "") => {
    let enrichedKid = kid;
    if (docKind === "admit_card") {
      const pubAdmit = getPublishedAdmitConfigForStudent(kid);
      if (!pubAdmit) {
        console.log(`[Bot] Blocked unpublished Admit Card PDF request for ${kid?.name || "student"}`);
        return false;
      }
      enrichedKid = {
        ...kid,
        admitCardExamName: pubAdmit.examName || kid.admitCardExamName || "Examination",
        admitCenterName: pubAdmit.centerName || "",
        admitScheduleRows: Array.isArray(pubAdmit.timetable) ? pubAdmit.timetable : [],
      };
    }
    if (docKind === "marksheet" && !isMarksheetPublishedForStudent(kid)) {
      console.log(`[Bot] Blocked unpublished Marksheet PDF request for ${kid?.name || "student"}`);
      return false;
    }
    const docLabels = {
      id_card: { title: "Student ID Card", file: "Student_ID_Card", tag: "ID_CARD_PDF" },
      marksheet: { title: "Exam Progress Report / Marksheet", file: "Marksheet", tag: "MARKSHEET_PDF" },
      bonafide: { title: "Bonafide / Study Certificate", file: "Bonafide_Certificate", tag: "BONAFIDE_PDF" },
      admit_card: { title: "Exam Admit Card", file: "Exam_Admit_Card", tag: "ADMIT_CARD_PDF" },
    };
    const meta = docLabels[docKind] || docLabels.id_card;
    const officialRes = await tryFetchOfficialAppDocumentPdf({
      kid: enrichedKid,
      docType: docKind,
      phone10: activePhone10 || "",
    }).catch(() => null);
    const pdfBuf =
      officialRes?.pdfBuf ||
      (await generateStudentDocumentPdfBuffer(
        docKind,
        enrichedKid,
        { parentName: activeParent.parentName || kid.fatherName, phone10: activePhone10 || "" },
        schoolVars
      ));
    if (!isValidPdfBuffer(pdfBuf)) {
      console.warn(`[Bot] Aborting invalid ${docKind} PDF send (${pdfBuf?.length || 0} bytes)`);
      if (officialRes?.cleanup) await officialRes.cleanup();
      return false;
    }
    const safeSlug = String(kid.name || "Student").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 24);
    const caption =
      `${prefixForMsg}📄 *${schoolVars.schoolName} — ${meta.title}*\n` +
      `• Student: *${kid.name}* (${kid.className || "-"})` +
      `${kid.admissionNo ? `\n• Adm No: *${kid.admissionNo}*` : ""}\n\n` +
      `_Official digital document SCHOOL+ records se verify karke bheja gaya hai._`;
    await sendPdfDoc({
      pdfBuf,
      fileName: officialRes?.fileName || `${meta.file}_${safeSlug}.pdf`,
      caption,
    });
    if (officialRes?.cleanup) await officialRes.cleanup();
    recordChatHistoryTurn(chatKey, incomingText || `[${meta.title} Request]`, caption);
    recordChatLog({
      slotId,
      phone: activePhone10,
      senderName: activeParent?.parentName || senderName,
      senderType: senderTypeForLog,
      queryType: meta.tag,
      incomingText: incomingText || `[${meta.title}]`,
      replyPreview: `Sent ${officialRes ? "Official App " : ""}${meta.title} PDF for ${kid.name}`,
    });
    return true;
  };

  const sendOfficialPaidReceiptPdf = async (kid, rec, isAdm) => {
    const recItem = {
      kind: "FEE_RECEIPT_PDF",
      phone10: activePhone10 || "",
      parentName: activeParent.parentName || "Parent",
      studentId: kid.id,
      studentName: kid.name,
      className: kid.className || "",
      rollNo: kid.rollNo || "",
      admissionNo: kid.admissionNo || "",
      month: rec.month || getIstDateStr(0).slice(0, 7),
      monthLabel: rec.monthLabel || (isAdm ? "Admission Fee" : "Fee Payment"),
      amount: Number(rec.amount || 0),
      balanceDue: Math.max(0, Number(rec.balanceDue || 0)),
      receiptNo: rec.receiptNo || (isAdm ? "ADM-OFFICIAL" : "OFFICIAL"),
      receiptCategory: isAdm ? "admission" : (rec.receiptCategory || "monthly"),
      receiptTitle: isAdm ? "OFFICIAL ADMISSION FEE RECEIPT" : "OFFICIAL FEE PAYMENT RECEIPT",
      paidDate: rec.paidDate || "",
      paymentMode: rec.paymentMode || "Verified Payment",
      collectedByRole: rec.collectedByRole || "",
      collectedByName: rec.collectedByName || "",
      lastPaidAmount: Number(kid.lastPaidAmount || rec.amount || 0),
      lastPaidDate: kid.lastPaidDate || rec.paidDate || "",
      lastDueAmount: Number(kid.lastDueAmount || 0),
      lastDueDate: kid.lastDueDate || "",
      discountSlabs: schoolVars.discountSlabs || undefined,
      children: [
        {
          studentId: kid.id,
          studentName: kid.name,
          className: kid.className || "",
          rollNo: kid.rollNo || "",
          admissionNo: kid.admissionNo || "",
          month: rec.month || "",
          monthLabel: rec.monthLabel || "",
          monthlyAmount: Number(rec.amount || 0),
          oldArrears: 0,
          balanceDue: Math.max(0, Number(rec.balanceDue || 0)),
          feeItems: Array.isArray(rec.feeItems) ? rec.feeItems : undefined,
        },
      ],
    };
    const officialRes = await tryFetchOfficialAppDocumentPdf({
      kid,
      docType: isAdm ? "admission_receipt" : "receipt",
      phone10: activePhone10 || "",
    }).catch(() => null);
    const pdfBuf = officialRes?.pdfBuf || (await generateFeeReceiptPdfBuffer(recItem, schoolVars));
    if (!isValidPdfBuffer(pdfBuf)) {
      console.warn(`[Bot] Aborting invalid Fee Receipt PDF send (${pdfBuf?.length || 0} bytes)`);
      if (officialRes?.cleanup) await officialRes.cleanup();
      return false;
    }
    const caption = `${captionPrefix}${buildOutboxWhatsAppCaption(recItem, schoolVars)}`;
    const safeStudentSlug = String(kid.name || "Student").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 24);
    await sendPdfDoc({
      pdfBuf,
      fileName: officialRes?.fileName || `${isAdm ? "Admission_Receipt" : "Fee_Receipt"}_${safeStudentSlug}_${recItem.receiptNo}.pdf`,
      caption,
    });
    if (officialRes?.cleanup) await officialRes.cleanup();
    recordChatHistoryTurn(chatKey, incomingText || "[Media/Photo]", caption);
    recordChatLog({
      slotId,
      phone: activePhone10,
      senderName: activeParent?.parentName || senderName,
      senderType: senderTypeForLog,
      queryType: isAdm ? "ADMISSION_RECEIPT_PDF" : "ON_DEMAND_PDF",
      incomingText: incomingText || "[Receipt PDF Request]",
      replyPreview: `Sent ${officialRes ? "Official App " : ""}${isAdm ? "Admission Receipt" : "Fee Receipt"} #${recItem.receiptNo} (₹${recItem.amount})`,
    });
    return true;
  };

  if (preferType === "admit_card") {
    const eligible = kidsList.slice(0, 3).filter((k) => Boolean(getPublishedAdmitConfigForStudent(k)));
    if (eligible.length === 0) {
      const holdReply =
        `${captionPrefix}⏳ *${schoolVars.schoolName} — Exam Admit Card*\n\n` +
        `Abhi Exam Admit Card school dwara *publish nahi kiya gaya hai*। Jab school Exam Dates set karke Admit Card publish kar dega, tab aapko yahin se turant official Admit Card PDF mil jayega.\n\n` +
        `📞 Office: *${schoolVars.contact}*`;
      await sendTextFallback(holdReply);
      recordChatHistoryTurn(chatKey, incomingText || "[Admit Card Request]", holdReply);
      recordChatLog({
        slotId,
        phone: activePhone10,
        senderName: activeParent?.parentName || senderName,
        senderType: senderTypeForLog,
        queryType: "ADMIT_CARD_NOT_PUBLISHED",
        incomingText: incomingText || "[Admit Card Request]",
        replyPreview: "Blocked unpublished Admit Card PDF",
      });
      return { sent: true, noticeSent: true };
    }
    let sentCount = 0;
    for (const k of eligible) {
      const ok = await sendStudentCertOrCardPdf(k, "admit_card", sentCount === 0 ? captionPrefix : "");
      if (ok) sentCount += 1;
    }
    return { sent: sentCount > 0, noticeSent: false };
  }
  if (preferType === "marksheet") {
    const eligible = kidsList.slice(0, 3).filter((k) => isMarksheetPublishedForStudent(k));
    if (eligible.length === 0) {
      const holdReply =
        `${captionPrefix}⏳ *${schoolVars.schoolName} — Exam Marksheet / Result*\n\n` +
        `Abhi Exam Marksheet / Result school dwara *publish nahi kiya gaya hai*। Jab teacher/admin marks publish kar denge, tab aapko yahin se turant official Marksheet PDF mil jayega.\n\n` +
        `📞 Office: *${schoolVars.contact}*`;
      await sendTextFallback(holdReply);
      recordChatHistoryTurn(chatKey, incomingText || "[Marksheet Request]", holdReply);
      recordChatLog({
        slotId,
        phone: activePhone10,
        senderName: activeParent?.parentName || senderName,
        senderType: senderTypeForLog,
        queryType: "MARKSHEET_NOT_PUBLISHED",
        incomingText: incomingText || "[Marksheet Request]",
        replyPreview: "Blocked unpublished Marksheet PDF",
      });
      return { sent: true, noticeSent: true };
    }
    let sentCount = 0;
    for (const k of eligible) {
      const ok = await sendStudentCertOrCardPdf(k, "marksheet", sentCount === 0 ? captionPrefix : "");
      if (ok) sentCount += 1;
    }
    return { sent: sentCount > 0, noticeSent: false };
  }
  if (preferType === "id_card" || preferType === "bonafide") {
    let sentCount = 0;
    for (const k of kidsList.slice(0, 3)) {
      const ok = await sendStudentCertOrCardPdf(k, preferType, sentCount === 0 ? captionPrefix : "");
      if (ok) sentCount += 1;
    }
    return { sent: sentCount > 0, noticeSent: false };
  }
  if (preferType === "all_docs") {
    const primaryKid = kidsList[0];
    let anySent = false;
    try {
      if (admKid && admRec) {
        if (await sendOfficialPaidReceiptPdf(admKid, admRec, true)) anySent = true;
      } else if (paidKid && paidRec) {
        const isAdm = paidRec.receiptCategory === "admission" || /adm/i.test(String(paidRec.receiptNo || ""));
        if (await sendOfficialPaidReceiptPdf(paidKid, paidRec, isAdm)) anySent = true;
      }
    } catch (e) {
      console.warn("[Bot] all_docs receipt warning:", e?.message || e);
    }
    try {
      if (primaryKid && (await sendStudentCertOrCardPdf(primaryKid, "id_card", anySent ? "" : captionPrefix))) anySent = true;
    } catch (e) {
      console.warn("[Bot] all_docs id_card warning:", e?.message || e);
    }
    try {
      if (primaryKid && getPublishedAdmitConfigForStudent(primaryKid)) {
        if (await sendStudentCertOrCardPdf(primaryKid, "admit_card", "")) anySent = true;
      }
    } catch {}
    try {
      if (primaryKid && isMarksheetPublishedForStudent(primaryKid)) {
        if (await sendStudentCertOrCardPdf(primaryKid, "marksheet", "")) anySent = true;
      }
    } catch {}
    if (anySent) return { sent: true, noticeSent: false };
  }
  if (preferType === "admission_receipt" && admKid && admRec) {
    const ok = await sendOfficialPaidReceiptPdf(admKid, admRec, true);
    return { sent: ok, noticeSent: false };
  }
  if (preferType === "receipt" && paidKid && paidRec) {
    const isAdm = paidRec.receiptCategory === "admission" || /adm/i.test(String(paidRec.receiptNo || ""));
    const ok = await sendOfficialPaidReceiptPdf(paidKid, paidRec, isAdm);
    return { sent: ok, noticeSent: false };
  }

  const totalDue = kidsList.reduce((sum, k) => sum + Math.max(0, Number(k.pendingDueAmount || 0)), 0);
  const firstKid = kidsList[0];

  if (totalDue > 0) {
    const unpaidKids = kidsList.filter((k) => Number(k.pendingDueAmount || 0) > 0);
    const slipItem = {
      kind: unpaidKids.length > 1 ? "FAMILY_FEE_DEMAND_PDF" : "FEE_DEMAND_PDF",
      phone10: activePhone10 || "",
      parentName: activeParent.parentName || "Parent",
      studentId: unpaidKids[0].id,
      studentName: unpaidKids.map((k) => k.name).join(", "),
      className: unpaidKids.map((k) => k.className).join(" / "),
      rollNo: unpaidKids[0].rollNo || "",
      admissionNo: unpaidKids[0].admissionNo || "",
      month: unpaidKids[0].feeMonth || getIstDateStr(0).slice(0, 7),
      monthLabel: unpaidKids[0].feeMonth || "Current Due",
      balanceDue: totalDue,
      monthlyAmount: unpaidKids.reduce((s, k) => s + Number(k.monthlyAmount || k.pendingDueAmount || 0), 0),
      oldArrears: unpaidKids.reduce((s, k) => s + Number(k.oldArrears || 0), 0),
      earlyDiscount: 0,
      netPayableWithDiscount: totalDue,
      upiId: syncedSchoolUpiInfo?.upiId || "",
      discountSlabs: schoolVars.discountSlabs || undefined,
      lastPaidAmount: unpaidKids[0].lastPaidAmount || 0,
      lastPaidDate: unpaidKids[0].lastPaidDate || "",
      lastDueAmount: unpaidKids[0].lastDueAmount || 0,
      lastDueDate: unpaidKids[0].lastDueDate || "",
      feeItems: unpaidKids.length === 1 && Array.isArray(unpaidKids[0].unpaidFeeItems) ? unpaidKids[0].unpaidFeeItems : undefined,
      children: unpaidKids.map((k) => ({
        studentId: k.id,
        studentName: k.name,
        className: k.className,
        rollNo: k.rollNo || "",
        admissionNo: k.admissionNo || "",
        monthlyAmount: Number(k.monthlyAmount || k.pendingDueAmount || 0),
        oldArrears: Number(k.oldArrears || 0),
        balanceDue: Number(k.pendingDueAmount || 0),
        lastPaidAmount: Number(k.lastPaidAmount || 0),
        lastPaidDate: k.lastPaidDate || "",
        lastDueAmount: Number(k.lastDueAmount || 0),
        lastDueDate: k.lastDueDate || "",
        feeItems: Array.isArray(k.unpaidFeeItems) ? k.unpaidFeeItems : undefined,
        isSiblingDiscountAccount: Boolean(k.isSiblingDiscountAccount),
      })),
    };
    const officialRes =
      unpaidKids.length === 1
        ? await tryFetchOfficialAppDocumentPdf({
            kid: unpaidKids[0],
            docType: "demand_slip",
            phone10: activePhone10 || "",
          }).catch(() => null)
        : null;
    const pdfBuf = officialRes?.pdfBuf || (await generateFeeDemandPdfBuffer(slipItem, schoolVars));
    if (!isValidPdfBuffer(pdfBuf)) {
      console.warn(`[Bot] Aborting invalid Fee Demand PDF send (${pdfBuf?.length || 0} bytes)`);
      if (officialRes?.cleanup) await officialRes.cleanup();
      return { sent: false, noticeSent: false };
    }
    const caption = `${captionPrefix}${buildOutboxWhatsAppCaption(slipItem, schoolVars)}`;
    await sendPdfDoc({
      pdfBuf,
      fileName:
        officialRes?.fileName ||
        `${unpaidKids.length > 1 ? "Family_Fee_Slip" : "Fee_Demand_Slip"}_${activePhone10 || "Student"}.pdf`,
      caption,
    });
    if (officialRes?.cleanup) await officialRes.cleanup();
    recordChatHistoryTurn(chatKey, incomingText || "[Media/Photo]", caption);
    recordChatLog({
      slotId,
      phone: activePhone10,
      senderName: activeParent?.parentName || senderName,
      senderType: senderTypeForLog,
      queryType: "ON_DEMAND_PDF",
      incomingText: incomingText || "[Photo Fee Slip Request]",
      replyPreview: `Sent ${slipItem.kind} PDF (₹${totalDue})`,
    });
    return { sent: true, noticeSent: false };
  } else if (paidKid && paidRec) {
    const isAdm = paidRec.receiptCategory === "admission" || /adm/i.test(String(paidRec.receiptNo || ""));
    const ok = await sendOfficialPaidReceiptPdf(paidKid, paidRec, isAdm);
    return { sent: ok, noticeSent: false };
  } else if (firstKid) {
    const recItem = {
      kind: "FEE_RECEIPT_PDF",
      phone10: activePhone10 || "",
      parentName: activeParent.parentName || "Parent",
      studentId: firstKid.id,
      studentName: kidsList.map((k) => k.name).join(", "),
      className: kidsList.map((k) => k.className).join(" / "),
      rollNo: firstKid.rollNo || "",
      month: getIstDateStr(0).slice(0, 7),
      monthLabel: firstKid.latestReceiptInfo || "All Clear",
      amount: 0,
      balanceDue: 0,
      receiptNo: firstKid.latestReceiptInfo || "CLEAR",
      paymentMode: "Verified Clear",
    };
    const pdfBuf = await generateFeeReceiptPdfBuffer(recItem, schoolVars);
    if (!isValidPdfBuffer(pdfBuf)) {
      console.warn(`[Bot] Aborting invalid Clear Receipt PDF send (${pdfBuf?.length || 0} bytes)`);
      return { sent: false, noticeSent: false };
    }
    const clearCaption =
      `${captionPrefix}✅ *${schoolVars.schoolName} — Fee Clear Summary*\n` +
      kidsList.map((k) => `• *${k.name}* (${k.className}): *${k.feeStatus || "Paid / Clear ✓"}*`).join("\n") +
      `\n\n📄 Official Fee Status PDF upar attach hai.`;
    await sendPdfDoc({
      pdfBuf,
      fileName: `Fee_Clear_Receipt_${activePhone10 || "Student"}.pdf`,
      caption: clearCaption,
    });
    recordChatHistoryTurn(chatKey, incomingText || "[Media/Photo]", clearCaption);
    recordChatLog({
      slotId,
      phone: activePhone10,
      senderName: activeParent?.parentName || senderName,
      senderType: senderTypeForLog,
      queryType: "ON_DEMAND_PDF",
      incomingText: incomingText || "[Photo Fee Clear Request]",
      replyPreview: "Sent Fee Clear Receipt PDF",
    });
    return { sent: true, noticeSent: false };
  }
  return { sent: false, noticeSent: false };
}

async function sendInteractivePollMenu({
  sock,
  slotId,
  chatJid,
  replyJid,
  chatKey,
  senderPhone10 = "",
  senderName = "",
  senderType = "VISITOR",
  kind = "MAIN_MENU",
  isRegisteredParent = false,
  parentMatch = null,
  extra = {},
  bannerPrefix = "",
  incomingTextForFollowup = "",
}) {
  const st = slotStates[slotId];
  const fallbackTextMenu = () => buildMainMenuText(isRegisteredParent, parentMatch);

  if (liveConfig.pollMenuEnabled !== true && kind === "MAIN_MENU") {
    const txt = (bannerPrefix || "") + fallbackTextMenu();
    await sendSocketTextMessage({
      sock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      senderPhone10,
      senderName,
      senderType,
      text: txt,
      incomingTextForFollowup,
    });
    return { mode: "TEXT", sentMsg: null };
  }

  const spec = buildPollMenuSpec({ kind, isRegisteredParent, parentMatch, extra });
  if (!spec || !Array.isArray(spec.options) || spec.options.length < 2) {
    if (kind === "MAIN_MENU") {
      await sendSocketTextMessage({
        sock,
        slotId,
        chatJid,
        replyJid,
        chatKey,
        senderPhone10,
        senderName,
        senderType,
        text: (bannerPrefix || "") + fallbackTextMenu(),
        incomingTextForFollowup,
      });
    }
    return { mode: "TEXT", sentMsg: null };
  }

  const mainBannerToAttach =
    kind === "MAIN_MENU" && !extra?.skipMainBanner
      ? buildMainMenuPollBannerText(isRegisteredParent, parentMatch)
      : "";
  const combinedBanner = [String(bannerPrefix || "").trim(), String(mainBannerToAttach || "").trim()]
    .filter(Boolean)
    .join("\n\n");

  if (combinedBanner) {
    try {
      await sendSocketTextMessage({
        sock,
        slotId,
        chatJid,
        replyJid,
        chatKey,
        senderPhone10,
        senderName,
        senderType,
        text: combinedBanner,
      });
      await new Promise((r) => setTimeout(r, 380));
    } catch {}
  }

  const targetTargets = replyJid && replyJid !== chatJid ? [replyJid, chatJid] : [chatJid];
  let sentMsg = null;
  let sentToJid = "";
  let sendErr = null;
  for (const target of targetTargets) {
    if (!target) continue;
    try {
      try {
        await sock.sendPresenceUpdate("composing", target);
      } catch {}
      await new Promise((r) => setTimeout(r, 300));
      try {
        await sock.sendPresenceUpdate("paused", target);
      } catch {}
      sentMsg = await sock.sendMessage(target, {
        poll: {
          name: spec.title,
          values: spec.options.map((o) => o.text),
          selectableCount: spec.selectableCount,
        },
      });
      if (sentMsg?.key?.id) {
        sentToJid = target;
        break;
      }
    } catch (err) {
      sendErr = err;
      console.warn(`[Slot ${slotId}] Poll send failed for ${target}:`, err?.message || err);
    }
  }

  if (!sentMsg?.key?.id) {
    console.warn(`[Slot ${slotId}] Poll menu fallback to text:`, sendErr?.message || "unknown");
    recordDebugEvent(slotId, "POLL_MENU_FALLBACK_TEXT", {
      kind: spec.kind,
      error: String(sendErr?.message || "unknown").slice(0, 120),
    });
    if (kind === "MAIN_MENU") {
      await sendSocketTextMessage({
        sock,
        slotId,
        chatJid,
        replyJid,
        chatKey,
        senderPhone10,
        senderName,
        senderType,
        text: fallbackTextMenu(),
        incomingTextForFollowup,
      });
    }
    return { mode: "TEXT_FALLBACK", sentMsg: null };
  }

  botSentMessageIds.add(sentMsg.key.id);
  setTimeout(() => botSentMessageIds.delete(sentMsg.key.id), 5 * 60 * 1000);
  if (chatKey) {
    chatMenuActiveAt.set(chatKey, Date.now());
    lastBotReplyAt.set(chatKey, Date.now());
  }
  if (st) st.repliedCount += 1;

  const secretBuf = extractPollMessageSecretBytes(sentMsg);
  rememberSentPollMenu({
    id: sentMsg.key.id,
    slotId,
    chatKey,
    chatJid,
    replyJid: replyJid || sentToJid,
    sentToJid,
    senderPhone10,
    senderName,
    kind: spec.kind,
    title: spec.title,
    selectableCount: spec.selectableCount,
    optionsMeta: spec.options,
    messageSecretB64: secretBuf ? secretBuf.toString("base64") : "",
    pollMessagePayload: sentMsg.message || null,
    lastSelectedByVoter: {},
    lastVoterTs: {},
    createdAt: Date.now(),
  });

  if (chatKey && incomingTextForFollowup) {
    recordInboundForSafe24hFollowup({
      slotId,
      chatKey,
      chatJid: replyJid || chatJid,
      phone10: senderPhone10,
      senderName,
      senderType,
      incomingText: incomingTextForFollowup,
    });
  }
  recordDebugEvent(slotId, "POLL_MENU_SENT", { kind: spec.kind, multi: spec.selectableCount === 0, senderType });
  return { mode: "POLL", sentMsg };
}

function buildParentAcademicsSectionText(parentMatch, section = "attendance") {
  const students = Array.isArray(parentMatch?.students) ? parentMatch.students : [];
  if (students.length === 0) return "Student details abhi app se sync nahi hui hain.";
  if (section === "attendance") {
    return (
      `📋 *Aaj ki Attendance & Monthly Record:*\n` +
      students
        .map((s) => {
          const attDates =
            Array.isArray(s.recentAttendanceDates) && s.recentAttendanceDates.length > 0
              ? `\n  🗓️ Recent: ${s.recentAttendanceDates.slice(0, 5).join(" • ")}`
              : "";
          return (
            `• *${s.name}* (${s.className}${s.rollNo ? `, Roll ${s.rollNo}` : ""})\n` +
            `  Status: *${s.todayAttendance || "Mark nahi hui"}*` +
            (s.monthlyAttendanceSummary ? `\n  📆 Monthly: ${s.monthlyAttendanceSummary}` : "") +
            attDates
          );
        })
        .join("\n\n") +
      `\n\n_Menu ke liye *0* bhejein._`
    );
  }
  return (
    `📚 *Homework & Latest Lectures:*\n` +
    students
      .map((s) => {
        const hwLines =
          Array.isArray(s.homeworkList) && s.homeworkList.length > 0
            ? s.homeworkList.map((h) => `    - ${h}`).join("\n")
            : `    - ${s.latestHomework || "Aaj koi naya homework darj nahi hai"}`;
        const lecList =
          Array.isArray(s.recentLectures) && s.recentLectures.length > 0
            ? `\n  📖 *Recent Lectures:*\n${s.recentLectures.slice(0, 3).map((l) => `    - ${l}`).join("\n")}`
            : "";
        return `• *${s.name}* (${s.className}):\n${hwLines}${lecList}`;
      })
      .join("\n\n") +
    `\n\n_Menu ke liye *0* bhejein._`
  );
}

function buildParentUpiPaymentInfoText(info, parentMatch) {
  const students = Array.isArray(parentMatch?.students) ? parentMatch.students : [];
  const upiId = String(syncedSchoolUpiInfo?.upiId || "").trim();
  const payee = String(syncedSchoolUpiInfo?.payeeName || info.schoolName || "").trim();
  const hasSib = students.some((s) => Boolean(s.isSiblingDiscountAccount));
  const discountLine = hasSib
    ? `⏳ *Bhai-Behan Chhoot Account:* 5 tarikh tak jama karne par discount lagu hota hai (5 tarikh ke baad 100% shulk).`
    : `⚡ *5% Early Discount Offer:* Mahine ki 10 tarikh tak fee jama karne par 5% discount milta hai!`;
  return (
    `📲 *Online Fee Payment & Discount Niyam — ${info.schoolName}*\n\n` +
    (upiId
      ? `• *Official School UPI ID:* \`${upiId}\`${payee ? ` (${payee})` : ""}\n• _Payment karne ke baad **UPI Screenshot yahin WhatsApp par bhej dein** — approve hote hi Official Receipt PDF turant mil jayegi!_\n\n`
      : `• Office Counter ya School+ App se online fee jama kar sakte hain.\n\n`) +
    `${discountLine}\n` +
    `🌐 *Portal:* ${info.portalUrl}\n📞 *Office:* ${info.contact}`
  );
}

async function executePollOptionAction({ sock, slotId, pollMeta, optMeta, voterJid }) {
  if (!pollMeta || !optMeta) return;
  const chatKey = pollMeta.chatKey;
  const chatJid = pollMeta.chatJid || voterJid;
  const replyJid = pollMeta.replyJid || pollMeta.sentToJid || chatJid;
  const senderPhone10 = pollMeta.senderPhone10 || extractRealPhone10FromJidOrPn(voterJid) || "";
  const senderName = pollMeta.senderName || "";

  const slotCfg = liveConfig.slots?.[slotId];
  if (!liveConfig.enabled || (slotCfg && slotCfg.enabled === false)) return;
  if (senderPhone10 && getIgnoreSet().has(senderPhone10)) return;

  const pausedUntil = humanPausedUntil.get(chatKey) || 0;
  if (Date.now() < pausedUntil) {
    recordDebugEvent(slotId, "POLL_IGNORED_HUMAN_PAUSED", { action: optMeta.action });
    return;
  }

  const resolvedCtx = resolveParentContext(chatKey, senderPhone10);
  const parentMatch = resolvedCtx.parentMatch;
  const isRegisteredParent = resolvedCtx.isRegisteredParent;
  const isWhitelistedStaff = Boolean(
    liveConfig.enableStaffAssistant !== false && senderPhone10 && getStaffSet().has(senderPhone10)
  );
  const senderType = isWhitelistedStaff ? "STAFF" : isRegisteredParent ? "PARENT" : "VISITOR";
  const info = getSchoolInfoVars();
  const action = String(optMeta.action || "");
  const logLabel = `Poll: ${optMeta.text}`;

  if (chatKey) chatMenuActiveAt.set(chatKey, Date.now());

  const replyText = async (txt, qType = "POLL_MENU", needsFollowup = false) => {
    if (!txt) return;
    await sendSocketTextMessage({
      sock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      senderPhone10,
      senderName: parentMatch?.parentName || senderName,
      senderType,
      text: txt,
      incomingTextForFollowup: logLabel,
    });
    recordChatHistoryTurn(chatKey, logLabel, txt);
    recordChatLog({
      slotId,
      phone: senderPhone10,
      senderName: parentMatch?.parentName || senderName,
      senderType,
      queryType: qType,
      incomingText: logLabel,
      replyPreview: txt,
      needsFollowup,
    });
  };

  const openSubPoll = async (kind, extra = {}) => {
    await sendInteractivePollMenu({
      sock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      senderPhone10,
      senderName: parentMatch?.parentName || senderName,
      senderType,
      kind,
      isRegisteredParent,
      parentMatch,
      extra,
      incomingTextForFollowup: logLabel,
    });
    recordChatLog({
      slotId,
      phone: senderPhone10,
      senderName: parentMatch?.parentName || senderName,
      senderType,
      queryType: `POLL_${kind}`,
      incomingText: logLabel,
      replyPreview: `Opened ${kind}`,
    });
  };

  // Navigation to Level 1 / Level 2 Polls
  if (action === "OPEN_MAIN_MENU") {
    awaitingFeeClassMap.delete(chatKey);
    awaitingVanInquiryMap.delete(chatKey);
    await openSubPoll("MAIN_MENU", { skipMainBanner: true });
    return;
  }
  if (action === "OPEN_SUB_ACADEMICS") {
    if (!isRegisteredParent || !parentMatch) {
      await replyText(handleMenuOptionReply({ chatKey, choice: 5, isRegisteredParent: false, parentMatch: null }), "VERIFY_PROMPT");
      return;
    }
    await openSubPoll("PARENT_SUB_ACADEMICS");
    return;
  }
  if (action === "OPEN_SUB_FEES") {
    if (!isRegisteredParent || !parentMatch) {
      await replyText(handleMenuOptionReply({ chatKey, choice: 5, isRegisteredParent: false, parentMatch: null }), "VERIFY_PROMPT");
      return;
    }
    await openSubPoll("PARENT_SUB_FEES");
    return;
  }
  if (action === "OPEN_SUB_EXAMS_TRANSIT") {
    if (!isRegisteredParent || !parentMatch) {
      await replyText(handleMenuOptionReply({ chatKey, choice: 5, isRegisteredParent: false, parentMatch: null }), "VERIFY_PROMPT");
      return;
    }
    await openSubPoll("PARENT_SUB_EXAMS_TRANSIT");
    return;
  }
  if (action === "OPEN_VISITOR_ADMISSION_GROUPS") {
    awaitingFeeClassMap.set(chatKey, { at: Date.now() });
    await openSubPoll("VISITOR_SUB_ADMISSION_GROUP");
    return;
  }
  if (action === "OPEN_VISITOR_CAMPUS_BUS") {
    await openSubPoll("VISITOR_SUB_CAMPUS_BUS");
    return;
  }
  if (action === "OPEN_CLASS_GROUP") {
    awaitingFeeClassMap.set(chatKey, { at: Date.now() });
    await openSubPoll("VISITOR_SUB_CLASS_LIST", { group: optMeta.group || "pre" });
    return;
  }

  // Common Main Menu Leaf Actions
  if (action === "M_NOTICES" || action === "V_NOTICES") {
    await replyText(`${buildNoticesBlock()}\n\n_Main Menu ke liye *0* bhejein._`, "NOTICE");
    return;
  }
  if (action === "M_PAUSE_SIR") {
    const pauseReply = handleMenuOptionReply({
      chatKey,
      choice: isRegisteredParent ? 5 : 4,
      isRegisteredParent,
      parentMatch,
    });
    await replyText(pauseReply, "PAUSED", true);
    return;
  }
  if (action === "V_ADDRESS_CONTACT") {
    await replyText(formatAddressContactReply(), "CONTACT");
    return;
  }
  if (action === "V_VERIFY_PARENT") {
    await replyText(handleMenuOptionReply({ chatKey, choice: 5, isRegisteredParent: false, parentMatch: null }), "VERIFY_PROMPT");
    return;
  }

  // Registered Parent Level-2 Multi-Select Feature Actions
  if (action === "P_ATTENDANCE" && isRegisteredParent && parentMatch) {
    await replyText(buildParentAcademicsSectionText(parentMatch, "attendance"), "ATTENDANCE");
    return;
  }
  if (action === "P_HOMEWORK" && isRegisteredParent && parentMatch) {
    await replyText(buildParentAcademicsSectionText(parentMatch, "homework"), "HOMEWORK");
    return;
  }
  if (action === "P_ID_CARD_PDF" && isRegisteredParent && parentMatch) {
    const res = await dispatchVerifiedParentPdfSlip({
      sock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      senderName,
      isWhitelistedStaff,
      activeParent: parentMatch,
      activePhone10: senderPhone10,
      incomingText: logLabel,
      options: { preferReceiptType: "id_card" },
    });
    if (!res?.sent && !res?.noticeSent) {
      await replyText("Student ID Card PDF abhi tayyar nahi ho paya — kripya office se sampark karein.");
    }
    return;
  }
  if (action === "P_BONAFIDE_PDF" && isRegisteredParent && parentMatch) {
    const res = await dispatchVerifiedParentPdfSlip({
      sock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      senderName,
      isWhitelistedStaff,
      activeParent: parentMatch,
      activePhone10: senderPhone10,
      incomingText: logLabel,
      options: { preferReceiptType: "bonafide" },
    });
    if (!res?.sent && !res?.noticeSent) {
      await replyText("Bonafide Certificate PDF abhi uplabdh nahi ho paya — kripya office se sampark karein.");
    }
    return;
  }
  if (action === "P_ALL_ACADEMICS" && isRegisteredParent && parentMatch) {
    const fullAcad = handleMenuOptionReply({ chatKey, choice: 1, isRegisteredParent: true, parentMatch });
    await replyText(fullAcad, "ACADEMICS_ALL");
    try {
      await new Promise((r) => setTimeout(r, 700));
      await dispatchVerifiedParentPdfSlip({
        sock,
        slotId,
        chatJid,
        replyJid,
        chatKey,
        senderName,
        isWhitelistedStaff,
        activeParent: parentMatch,
        activePhone10: senderPhone10,
        incomingText: logLabel,
        options: { preferReceiptType: "id_card" },
      });
    } catch {}
    return;
  }
  if (action === "P_FEE_DETAILS" && isRegisteredParent && parentMatch) {
    const feeTxt = handleMenuOptionReply({ chatKey, choice: 2, isRegisteredParent: true, parentMatch });
    await replyText(feeTxt, "FEE_DETAILS");
    return;
  }
  if (action === "P_FEE_DEMAND_PDF" && isRegisteredParent && parentMatch) {
    const res = await dispatchVerifiedParentPdfSlip({
      sock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      senderName,
      isWhitelistedStaff,
      activeParent: parentMatch,
      activePhone10: senderPhone10,
      incomingText: logLabel,
      options: { preferReceiptType: "demand_slip" },
    });
    if (!res?.sent && !res?.noticeSent) {
      await replyText("Fee Slip PDF abhi generate nahi ho paya — kripya office me sampark karein.");
    }
    return;
  }
  if (action === "P_FEE_RECEIPT_PDF" && isRegisteredParent && parentMatch) {
    const hasPaid = (parentMatch.students || []).some(
      (k) =>
        (k?.latestPaidReceipt && (k.latestPaidReceipt.amount > 0 || k.latestPaidReceipt.receiptNo)) ||
        (k?.latestAdmissionReceipt && (k.latestAdmissionReceipt.amount > 0 || k.latestAdmissionReceipt.receiptNo))
    );
    if (!hasPaid) {
      await replyText("ℹ️ Abhi tak koi Paid Fee / Admission Receipt record me darj nahi hai. Payment ke baad official receipt PDF turant mil jayegi.");
      return;
    }
    await dispatchVerifiedParentPdfSlip({
      sock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      senderName,
      isWhitelistedStaff,
      activeParent: parentMatch,
      activePhone10: senderPhone10,
      incomingText: logLabel,
      options: { preferReceiptType: "receipt" },
    });
    return;
  }
  if (action === "P_UPI_INFO" && isRegisteredParent && parentMatch) {
    await replyText(buildParentUpiPaymentInfoText(info, parentMatch), "UPI_INFO");
    return;
  }
  if (action === "P_ALL_FEES" && isRegisteredParent && parentMatch) {
    const feeTxt = handleMenuOptionReply({ chatKey, choice: 2, isRegisteredParent: true, parentMatch });
    await replyText(`${feeTxt}\n\n${buildParentUpiPaymentInfoText(info, parentMatch)}`, "FEES_ALL");
    try {
      await new Promise((r) => setTimeout(r, 700));
      await dispatchVerifiedParentPdfSlip({
        sock,
        slotId,
        chatJid,
        replyJid,
        chatKey,
        senderName,
        isWhitelistedStaff,
        activeParent: parentMatch,
        activePhone10: senderPhone10,
        incomingText: logLabel,
        options: { preferReceiptType: "demand_slip" },
      });
    } catch {}
    return;
  }
  if ((action === "P_MARKS_TEXT" || action === "P_TRANSPORT_TEACHER") && isRegisteredParent && parentMatch) {
    const resTxt = handleMenuOptionReply({ chatKey, choice: 4, isRegisteredParent: true, parentMatch });
    await replyText(resTxt, action);
    return;
  }
  if (action === "P_MARKSHEET_PDF" && isRegisteredParent && parentMatch) {
    await dispatchVerifiedParentPdfSlip({
      sock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      senderName,
      isWhitelistedStaff,
      activeParent: parentMatch,
      activePhone10: senderPhone10,
      incomingText: logLabel,
      options: { preferReceiptType: "marksheet" },
    });
    return;
  }
  if (action === "P_ADMIT_CARD_PDF" && isRegisteredParent && parentMatch) {
    await dispatchVerifiedParentPdfSlip({
      sock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      senderName,
      isWhitelistedStaff,
      activeParent: parentMatch,
      activePhone10: senderPhone10,
      incomingText: logLabel,
      options: { preferReceiptType: "admit_card" },
    });
    return;
  }

  // Visitor Level-2 & Level-3 Actions
  if (action === "V_SELECT_CLASS_FEE") {
    const row = matchFeeChartRow(optMeta.className || optMeta.text || "", true);
    if (row) {
      awaitingFeeClassMap.set(chatKey, { at: Date.now() });
      awaitingVanInquiryMap.set(chatKey, { at: Date.now(), step: "ASK_YES_NO", classRow: row });
      const est = formatSingleClassAdmissionEstimate(row, info);
      await replyText(est, "POLL_CLASS_FEE");
      await new Promise((r) => setTimeout(r, 700));
      await openSubPoll("VISITOR_VAN_YES_NO", { className: row.className });
    } else {
      await replyText(buildAskFeeClassPrompt(info), "FEE_CLASS_PROMPT");
    }
    return;
  }
  if (action === "V_ALL_FEE_CHART") {
    const links = buildWebsiteLinks(info);
    await replyText(
      `📊 *${info.schoolName} — Sabhi Classes ka Fee Chart*\n\n${buildFeeChartLines()}\n\n` +
        `📌 *Zaroori Niyam:* Admission ke samay **1 Month ki Advance Monthly Tuition Fee** bhi saath me lagti hai (aur Van lene par 1st Month Advance Van Fee).\n` +
        `🌐 *Fee Calculator:* ${links.fees}\n_Main Menu ke liye *0* bhejein._`,
      "ALL_FEE_CHART"
    );
    return;
  }
  if (action === "V_ADMISSION_RULES") {
    const links = buildWebsiteLinks(info);
    await replyText(
      `🎓 *Naya Admission & Documents — ${info.schoolName}*\n` +
        `• *Classes:* Nursery, LKG, UKG aur Class 1 se 10 (CBSE Pattern)\n` +
        `• *Admission Fee Rule:* Admission ke samay **1 Month Advance Monthly Tuition Fee** bhi saath me jama hogi (Van lene par 1st Month Advance Van Fee).\n` +
        `• *Zaroori Documents:* Birth Certificate / Aadhar Copy, 2 Passport Photos, Pichhli Class ki Marksheet/TC (Class 1+ ke liye).\n` +
        `• 🌐 *Online Admission Form:* ${links.admission}\n` +
        `• 📞 *Office:* ${info.contact} | _Menu: *0*_`,
      "ADMISSION_RULES"
    );
    return;
  }
  if (action === "V_VAN_YES" || action === "V_VAN_NO") {
    const curState = awaitingVanInquiryMap.get(chatKey) || { at: Date.now(), step: "ASK_YES_NO", classRow: null };
    const outcome = handleActiveVanInquiryReply({
      chatKey,
      state: curState,
      incomingText: action === "V_VAN_YES" ? "haan" : "nahi",
      info,
    });
    if (outcome?.handled && outcome.reply) {
      await replyText(outcome.reply, outcome.queryTag || "VAN_INQUIRY", Boolean(outcome.needsFollowup));
    }
    return;
  }
  if (action === "V_BUS_ROUTES") {
    await replyText(formatBusRoutesReply(""), "BUS_ROUTES");
    return;
  }
  if (action === "V_CAMPUS_INFO") {
    const links = buildWebsiteLinks(info);
    await replyText(
      `🏫 *${info.schoolName} — School Timing & Campus*\n` +
        `• *Classes:* Nursery, LKG, UKG aur Class 1 se 10 tak (CBSE Pattern)\n` +
        `• *Address:* ${info.address}\n` +
        `• *Office Contact:* ${info.contact}\n` +
        `• 🏫 *Campus & Teachers:* ${links.campus}\n` +
        `• 🌐 *Full Website:* ${links.home}\n` +
        `_Main Menu ke liye *0* bhejein._`,
      "CAMPUS_INFO"
    );
    return;
  }
  if (action === "V_APP_LINK") {
    await replyText(formatAppLinkReply(), "APP_LINK");
  }
}

async function processDecryptedPollSelection({ sock, slotId, pollMeta, selectedHashes, voterJid, senderTsMs = 0, voteMsgId = "" }) {
  if (!pollMeta || !Array.isArray(pollMeta.optionsMeta)) return false;
  if (voteMsgId) {
    if (processedPollVoteIds.has(voteMsgId)) return true;
    processedPollVoteIds.add(voteMsgId);
    setTimeout(() => processedPollVoteIds.delete(voteMsgId), 10 * 60 * 1000);
  }

  const voterKey = String(voterJid || pollMeta.chatJid || "voter").replace(/:\d+@/i, "@");
  const prevTs = Number(pollMeta.lastVoterTs?.[voterKey] || 0);
  if (senderTsMs > 0 && prevTs > 0 && senderTsMs < prevTs) {
    return true;
  }
  if (!pollMeta.lastSelectedByVoter) pollMeta.lastSelectedByVoter = {};
  if (!pollMeta.lastVoterTs) pollMeta.lastVoterTs = {};

  const prevSet = new Set(Array.isArray(pollMeta.lastSelectedByVoter[voterKey]) ? pollMeta.lastSelectedByVoter[voterKey] : []);
  const currHexes = (Array.isArray(selectedHashes) ? selectedHashes : [])
    .map((h) => {
      if (!h) return "";
      if (typeof h === "string") {
        return /^[0-9a-f]{64}$/i.test(h) ? h.toLowerCase() : Buffer.from(h, "base64").toString("hex");
      }
      try {
        return Buffer.from(h).toString("hex");
      } catch {
        return "";
      }
    })
    .filter(Boolean);

  pollMeta.lastSelectedByVoter[voterKey] = currHexes;
  if (senderTsMs > 0) pollMeta.lastVoterTs[voterKey] = senderTsMs;
  scheduleChatStatePersist();

  const newlyAddedHexes = currHexes.filter((h) => !prevSet.has(h));
  if (newlyAddedHexes.length === 0) {
    return true;
  }

  for (const hex of newlyAddedHexes) {
    const matchedOpt = pollMeta.optionsMeta.find((o) => o.hashHex === hex);
    if (!matchedOpt) continue;
    try {
      await executePollOptionAction({ sock, slotId, pollMeta, optMeta: matchedOpt, voterJid });
    } catch (err) {
      console.warn(`[Slot ${slotId}] Poll action error (${matchedOpt.action}):`, err?.message || err);
    }
  }
  return true;
}

async function tryManualDecryptPollVote({ sock, pollEncVote, pollMeta, pollMsgId, voterCandidates = [] }) {
  try {
    const { decryptPollVote, jidNormalizedUser } = await getBaileys();
    if (typeof decryptPollVote !== "function" || !pollMeta?.messageSecretB64 || !pollEncVote) return null;
    const pollEncKey = Buffer.from(pollMeta.messageSecretB64, "base64");
    const norm = (j) => {
      if (!j) return "";
      try {
        return typeof jidNormalizedUser === "function" ? jidNormalizedUser(j) : String(j).replace(/:\d+@/i, "@");
      } catch {
        return String(j).replace(/:\d+@/i, "@");
      }
    };
    const creatorCands = Array.from(
      new Set([norm(sock?.user?.lid), norm(sock?.user?.id)].filter(Boolean))
    );
    const vCands = Array.from(
      new Set(
        [
          ...voterCandidates.map(norm),
          norm(pollMeta.replyJid),
          norm(pollMeta.chatJid),
          pollMeta.senderPhone10 ? `91${pollMeta.senderPhone10}@s.whatsapp.net` : "",
        ].filter(Boolean)
      )
    );
    for (const creatorJid of creatorCands) {
      for (const vJid of vCands) {
        try {
          const dec = await decryptPollVote(pollEncVote, {
            pollEncKey,
            pollCreatorJid: creatorJid,
            pollMsgId,
            voterJid: vJid,
          });
          if (dec && Array.isArray(dec.selectedOptions)) {
            return { selectedOptions: dec.selectedOptions, matchedVoterJid: vJid };
          }
        } catch {}
      }
    }
  } catch {}
  return null;
}

async function handleIncomingBaileysPollUpdates(slotId, sock, updates) {
  if (!Array.isArray(updates) || updates.length === 0) return;
  const st = slotStates[slotId];
  const ownPhone10 = normalizePhone10(st?.connectedPhone || "");

  for (const upd of updates) {
    try {
      const pollId = upd?.key?.id;
      const pollUpdates = upd?.update?.pollUpdates;
      if (!pollId || !Array.isArray(pollUpdates) || pollUpdates.length === 0) continue;

      const pollMeta = sentPollMenuStore.get(pollId);
      if (!pollMeta) continue;

      const sorted = [...pollUpdates].sort(
        (a, b) => Number(a?.senderTimestampMs || 0) - Number(b?.senderTimestampMs || 0)
      );
      for (const pUpd of sorted) {
        const voteMsgId = pUpd?.pollUpdateMessageKey?.id || "";
        if (voteMsgId && processedPollVoteIds.has(voteMsgId)) continue;

        const voterFromMe = Boolean(pUpd?.pollUpdateMessageKey?.fromMe);
        const chatPhone10 = pollMeta.senderPhone10 || extractRealPhone10FromJidOrPn(pollMeta.chatJid);
        const isOwnChat = Boolean(ownPhone10 && chatPhone10 && ownPhone10 === chatPhone10);
        if (voterFromMe && !isOwnChat) {
          if (voteMsgId) processedPollVoteIds.add(voteMsgId);
          continue;
        }

        let selectedOpts = pUpd?.vote?.selectedOptions || null;
        if (!Array.isArray(selectedOpts) && pUpd?.vote?.encPayload && pUpd?.vote?.encIv) {
          const dec = await tryManualDecryptPollVote({
            sock,
            pollEncVote: pUpd.vote,
            pollMeta,
            pollMsgId: pollId,
            voterCandidates: [
              pUpd?.pollUpdateMessageKey?.participantAlt,
              pUpd?.pollUpdateMessageKey?.participant,
              pUpd?.pollUpdateMessageKey?.remoteJidAlt,
              pUpd?.pollUpdateMessageKey?.remoteJid,
              upd?.key?.remoteJid,
            ],
          });
          if (dec?.selectedOptions) selectedOpts = dec.selectedOptions;
        }
        if (!Array.isArray(selectedOpts)) continue;

        const voterJid =
          pUpd?.pollUpdateMessageKey?.remoteJidAlt ||
          pUpd?.pollUpdateMessageKey?.remoteJid ||
          upd?.key?.remoteJid ||
          pollMeta.chatJid;
        await processDecryptedPollSelection({
          sock,
          slotId,
          pollMeta,
          selectedHashes: selectedOpts,
          voterJid,
          senderTsMs: Number(pUpd?.senderTimestampMs || 0),
          voteMsgId,
        });
      }
    } catch (err) {
      console.warn(`[Slot ${slotId}] Poll update handler warning:`, err?.message || err);
    }
  }
}

async function handleRawPollUpdateMessageFromUpsert(slotId, sock, msg) {
  const pollUpd = msg?.message?.pollUpdateMessage;
  if (!pollUpd) return false;
  const voteMsgId = msg?.key?.id || "";
  const pollId = pollUpd?.pollCreationMessageKey?.id || "";
  if (!pollId) return true;

  // Yield briefly so Baileys' primary messages.update decrypted event runs first if available
  await new Promise((r) => setTimeout(r, 250));
  if (voteMsgId && processedPollVoteIds.has(voteMsgId)) return true;

  const pollMeta = sentPollMenuStore.get(pollId);
  if (!pollMeta) return true;

  const st = slotStates[slotId];
  const ownPhone10 = normalizePhone10(st?.connectedPhone || "");
  const chatPhone10 = pollMeta.senderPhone10 || extractRealPhone10FromJidOrPn(msg?.key?.remoteJid);
  const isOwnChat = Boolean(ownPhone10 && chatPhone10 && ownPhone10 === chatPhone10);
  if (msg?.key?.fromMe && !isOwnChat) {
    if (voteMsgId) processedPollVoteIds.add(voteMsgId);
    return true;
  }

  if (pollUpd.vote?.encPayload && pollUpd.vote?.encIv) {
    const dec = await tryManualDecryptPollVote({
      sock,
      pollEncVote: pollUpd.vote,
      pollMeta,
      pollMsgId: pollId,
      voterCandidates: [
        msg?.key?.remoteJidAlt,
        msg?.key?.remoteJid,
        msg?.key?.participantAlt,
        msg?.key?.participant,
      ],
    });
    if (dec?.selectedOptions) {
      const rawUpdTs = Number(pollUpd.senderTimestampMs || msg?.messageTimestamp || 0);
      const normUpdTsMs = rawUpdTs > 0 && rawUpdTs < 1e12 ? rawUpdTs * 1000 : rawUpdTs;
      await processDecryptedPollSelection({
        sock,
        slotId,
        pollMeta,
        selectedHashes: dec.selectedOptions,
        voterJid: dec.matchedVoterJid || msg?.key?.remoteJid || pollMeta.chatJid,
        senderTsMs: normUpdTsMs,
        voteMsgId,
      });
    }
  }
  return true;
}

// ── SIR LIVE STATUS & DAILY ROUTINE CHART HELPERS ─────────────────────────────
function getIstTimeSummary() {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      weekday: "long",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(new Date());
  } catch {
    return new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
  }
}

function getAdminSlotId() {
  const n = Number(liveConfig.adminSlotId || 4);
  if (!Number.isFinite(n)) return 4;
  return Math.min(MAX_SLOTS, Math.max(1, Math.round(n)));
}

function getIstEndOfDayMs() {
  const istMins = getIstMinutesOfDay();
  // If late night (after 10:00 PM IST), keep note active for 12 hours into next morning
  if (istMins >= 22 * 60) {
    return Date.now() + 12 * 60 * 60 * 1000;
  }
  const remainingMinsToday = Math.max(120, 23 * 60 + 59 - istMins);
  return Date.now() + remainingMinsToday * 60 * 1000;
}

function getActiveAdminLiveNote() {
  const note = liveConfig.adminLiveNote;
  if (!note || typeof note !== "object") return null;
  const txt = String(note.text || "").trim();
  if (!txt) return null;
  const expiresAt = Number(note.expiresAt || 0);
  if (expiresAt > 0 && Date.now() > expiresAt) {
    liveConfig.adminLiveNote = { text: "", summary: "", setAt: 0, expiresAt: 0, isBusyNow: false, source: "" };
    return null;
  }
  return {
    text: txt,
    summary: String(note.summary || txt).trim(),
    setAt: Number(note.setAt || 0),
    expiresAt,
    isBusyNow: Boolean(note.isBusyNow),
    source: String(note.source || "WHATSAPP_SELF"),
  };
}

function formatIstShortTimeFromMs(epochMs) {
  if (!epochMs) return "";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(epochMs));
  } catch {
    return "";
  }
}

function getActiveSirStatusNote() {
  const st = liveConfig.sirLiveStatus || { mode: "AUTO", customText: "", untilMs: 0 };
  if (!st || st.mode === "AUTO") return "";
  if (Number(st.untilMs || 0) > 0 && Date.now() > Number(st.untilMs)) {
    liveConfig.sirLiveStatus = { mode: "AUTO", customText: "", untilMs: 0 };
    return "";
  }
  const remMin = Number(st.untilMs || 0) > Date.now()
    ? Math.max(1, Math.round((Number(st.untilMs) - Date.now()) / 60000))
    : 0;
  const remTag = remMin > 0 ? ` (~${remMin} min)` : "";
  if (st.mode === "DRIVING") {
    return st.customText || `Sir abhi gaadi chala rahe hain (Driving Mode${remTag}) — safe pahunch kar call ya reply karenge.`;
  }
  if (st.mode === "CLASS") {
    return st.customText || `Sir abhi class le rahe hain${remTag} — class khatam hote hi free hokar baat karenge.`;
  }
  if (st.mode === "MEETING") {
    return st.customText || `Sir abhi meeting me busy hain${remTag} — free hote hi reply karenge.`;
  }
  if (st.mode === "BUSY") {
    return st.customText || `Sir abhi kisi zaroori kaam me busy hain${remTag} — free hote hi baat karenge.`;
  }
  return st.customText || "";
}

function isAdminCurrentlyBusyNow() {
  if (getActiveSirStatusNote()) return true;
  const liveNote = getActiveAdminLiveNote();
  if (liveNote && liveNote.isBusyNow) return true;
  return false;
}

function looksLikeOtpOrSystemAlert(text) {
  const raw = String(text || "").trim();
  if (!raw) return false;
  if (/\b(?:otp|one[\s-]*time\s*password|verification\s*code|pin\s*is)\b/i.test(raw) && /\b\d{4,8}\b/.test(raw)) {
    return true;
  }
  if (/\b(?:a\/c|acct|account)\b.*\b(?:debited|credited|withdrawn|avl\s*bal)\b/i.test(raw)) {
    return true;
  }
  if (/\bdo\s*not\s*reply\b|\bautomated\s*(?:sms|alert|notification)\b/i.test(raw)) {
    return true;
  }
  return false;
}

function cancelPendingPersonalWaitTimer(chatKey) {
  if (!chatKey) return false;
  const entry = pendingPersonalWaitTimers.get(chatKey);
  if (!entry) return false;
  try {
    clearTimeout(entry.timer);
  } catch {}
  pendingPersonalWaitTimers.delete(chatKey);
  return true;
}

async function persistRoutineAndStatusToSupabase(patch = {}) {
  if (!supabase || !SCHOOL_ID) return;
  try {
    const cfgPath = `schools/${SCHOOL_ID}/whatsapp_bot_config/main`;
    const { data: existingRow } = await supabase
      .from("kv_documents")
      .select("data")
      .eq("path", cfgPath)
      .maybeSingle();
    const prevData = (existingRow?.data && typeof existingRow.data === "object") ? existingRow.data : {};
    const nextData = {
      ...prevData,
      id: "main",
      schoolId: SCHOOL_ID,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await supabase.from("kv_documents").upsert(
      {
        path: cfgPath,
        collection_path: `schools/${SCHOOL_ID}/whatsapp_bot_config`,
        doc_id: "main",
        school_id: SCHOOL_ID,
        data: nextData,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "path" }
    );
  } catch (err) {
    console.warn("[Bot] Persist routine/status warning:", err?.message || err);
  }
}

// ── SUPABASE LIVE CONFIG & PARENT DIRECTORY SYNC ──────────────────────────────
async function refreshSchoolConfigFromSupabase() {
  if (!supabase || !SCHOOL_ID) return;
  try {
    const cfgPath = `schools/${SCHOOL_ID}/whatsapp_bot_config/main`;
    const dirPath = `schools/${SCHOOL_ID}/whatsapp_bot_directory/main`;
    const logsPath = `schools/${SCHOOL_ID}/whatsapp_bot_logs/main`;
    const leadsPath = `schools/${SCHOOL_ID}/whatsapp_bot_leads/main`;
    const actionsPath = `schools/${SCHOOL_ID}/whatsapp_bot_actions/main`;
    const followupsPath = `schools/${SCHOOL_ID}/whatsapp_bot_followups/main`;
    const statePath = `schools/${SCHOOL_ID}/whatsapp_bot_state/main`;

    const [cfgRes, dirRes, logsRes, leadsRes, actionsRes, followupsRes, stateRes] = await Promise.all([
      supabase.from("kv_documents").select("data").eq("path", cfgPath).maybeSingle(),
      supabase.from("kv_documents").select("data").eq("path", dirPath).maybeSingle(),
      cachedChatLogs.length === 0
        ? supabase.from("kv_documents").select("data").eq("path", logsPath).maybeSingle()
        : Promise.resolve(null),
      cachedLeads.length === 0
        ? supabase.from("kv_documents").select("data").eq("path", leadsPath).maybeSingle()
        : Promise.resolve(null),
      cachedActions.length === 0
        ? supabase.from("kv_documents").select("data").eq("path", actionsPath).maybeSingle()
        : Promise.resolve(null),
      cachedFollowups.length === 0
        ? supabase.from("kv_documents").select("data").eq("path", followupsPath).maybeSingle()
        : Promise.resolve(null),
      !chatStateLoadedFromCloud
        ? supabase.from("kv_documents").select("data").eq("path", statePath).maybeSingle()
        : Promise.resolve(null),
    ]);

    const nowIso = new Date().toISOString();
    syncHealthState.lastRefreshAt = nowIso;
    syncHealthState.hasServiceRoleKey = Boolean(SUPABASE_SERVICE_ROLE_KEY);
    syncHealthState.lastSyncError =
      dirRes?.error?.message || cfgRes?.error?.message || "";

    if (cfgRes?.data?.data && typeof cfgRes.data.data === "object") {
      hasLoadedBotConfigFromCloud = true;
      syncHealthState.lastConfigLoadedAt = nowIso;
      const d = cfgRes.data.data;
      const nextSlots = {};
      for (const id of ALL_SLOT_IDS) {
        const key = String(id);
        const incomingSlot = d.slots?.[key];
        const localActivateUntil = locallyActivatedSlots.get(id) || 0;
        const isLocalActivateHold = localActivateUntil > Date.now();
        const isLegacyDisabledSlot5 =
          id === 5 &&
          incomingSlot &&
          incomingSlot.enabled === false &&
          !String(incomingSlot.phone || "").trim() &&
          !String(incomingSlot.ownerName || "").trim();
        const resolvedEnabled = isLocalActivateHold
          ? true
          : isLegacyDisabledSlot5
          ? true
          : incomingSlot && typeof incomingSlot.enabled === "boolean"
          ? incomingSlot.enabled
          : (liveConfig.slots[id]?.enabled ?? true);
        nextSlots[id] = {
          enabled: resolvedEnabled,
          label: String(incomingSlot?.label || liveConfig.slots[id]?.label || `Number ${id}`),
          ownerName: String(incomingSlot?.ownerName ?? liveConfig.slots[id]?.ownerName ?? "").trim(),
          phone: normalizePhone10(incomingSlot?.phone || liveConfig.slots[id]?.phone || ""),
          hasAdminPower:
            incomingSlot && typeof incomingSlot.hasAdminPower === "boolean"
              ? (isLegacyDisabledSlot5 ? true : incomingSlot.hasAdminPower)
              : (liveConfig.slots[id]?.hasAdminPower ?? true),
        };
      }

      const incomingStatus =
        d.sirLiveStatus && typeof d.sirLiveStatus === "object" ? d.sirLiveStatus : null;
      const incomingAdminLiveNote =
        d.adminLiveNote && typeof d.adminLiveNote === "object" ? d.adminLiveNote : null;

      liveConfig = {
        ...liveConfig,
        enabled: d.enabled !== false,
        replyMode: d.replyMode === "ALL_INCOMING" ? "ALL_INCOMING" : "SMART_PERSONAL_SAFE",
        autoMenuOnHi: d.autoMenuOnHi !== false,
        pollMenuEnabled: d.pollMenuEnabled === true,
        voiceNoteEnabled: d.voiceNoteEnabled !== false,
        leadCaptureEnabled: d.leadCaptureEnabled !== false,
        enableStaffAssistant: d.enableStaffAssistant === true,
        enableAiActions: d.enableAiActions !== false,
        autoFollowup24hEnabled: d.autoFollowup24hEnabled !== false,
        aiSignatureEnabled: d.aiSignatureEnabled !== false,
        aiSignatureText:
          typeof d.aiSignatureText === "string" && d.aiSignatureText.trim()
            ? d.aiSignatureText.trim().slice(0, 140)
            : "✨ _Message generated by NSTA AI_",
        humanPauseMinutes:
          d.humanPauseMinutes !== undefined &&
          d.humanPauseMinutes !== null &&
          Number.isFinite(Number(d.humanPauseMinutes)) &&
          Number(d.humanPauseMinutes) >= 0
            ? Math.min(1440, Math.round(Number(d.humanPauseMinutes)))
            : 5,
        replyEveryoneOnlyStopOnCmd: d.replyEveryoneOnlyStopOnCmd !== false,
        welcomeLetterOnFirstAnyMsg: d.welcomeLetterOnFirstAnyMsg !== false,
        outboxEnabled: d.outboxEnabled !== false,
        outboundSlotId: Number(d.outboundSlotId) >= 1 && Number(d.outboundSlotId) <= MAX_SLOTS ? Number(d.outboundSlotId) : 3,
        outboxMinDelaySec: Number(d.outboxMinDelaySec) >= 25 ? Number(d.outboxMinDelaySec) : 80,
        outboxMaxDelaySec: Number(d.outboxMaxDelaySec) >= 40 ? Number(d.outboxMaxDelaySec) : 130,
        outboxStartMinutes: Number(d.outboxStartMinutes) >= 300 ? Number(d.outboxStartMinutes) : 510,
        outboxEndMinutes: Number(d.outboxEndMinutes) >= 600 ? Number(d.outboxEndMinutes) : 1170,
        outboxDailyCap: Number(d.outboxDailyCap) >= 10 ? Number(d.outboxDailyCap) : 155,
        primarySchoolOutboxPhone:
          normalizePhone10(d.primarySchoolOutboxPhone) || DEDICATED_SCHOOL_OUTBOX_PHONE,
        primarySchoolDailyCap: Number(d.primarySchoolDailyCap) >= 20 ? Number(d.primarySchoolDailyCap) : 85,
        outboxPerSlotDailyCap: Number(d.outboxPerSlotDailyCap) >= 10 ? Number(d.outboxPerSlotDailyCap) : 35,
        allowedOutboxPhones:
          Array.isArray(d.allowedOutboxPhones) && d.allowedOutboxPhones.length > 0
            ? d.allowedOutboxPhones.map((p) => normalizePhone10(p)).filter((p) => p.length === 10)
            : [...DEFAULT_SAFE_FEE_SLIP_PHONES],
        schoolOpeningDate: String(d.schoolOpeningDate || liveConfig.schoolOpeningDate || "").trim(),
        classesStartDate: String(d.classesStartDate || liveConfig.classesStartDate || "").trim(),
        schoolOpeningNote: String(d.schoolOpeningNote || liveConfig.schoolOpeningNote || "").trim(),
        openingDateActiveForBot: d.openingDateActiveForBot === true,
        classesStartDateActiveForBot: d.classesStartDateActiveForBot === true,
        monthlyFeeBillingMode:
          d.monthlyFeeBillingMode === "SAME_OPENING_MONTH" || d.monthlyFeeBillingMode === "CUSTOM_MONTH"
            ? d.monthlyFeeBillingMode
            : "POST_STUDY_NEXT_MONTH",
        monthlyFeeStartMonth: String(d.monthlyFeeStartMonth || liveConfig.monthlyFeeStartMonth || "").trim(),
        monthlyFeeSlipStartDate: String(d.monthlyFeeSlipStartDate || liveConfig.monthlyFeeSlipStartDate || "").trim(),
        holdFeeSlipsUntilOpening: d.holdFeeSlipsUntilOpening !== false,
        monthlyFeeSlipAutoMode:
          d.monthlyFeeSlipAutoMode === "OFF" || d.monthlyFeeSlipAutoMode === "FAST_2_DAY_30_31_1"
            ? d.monthlyFeeSlipAutoMode
            : "SAFE_4_DAY_30_31_1_2",
        monthlySlipAppPushAtMidnight: d.monthlySlipAppPushAtMidnight !== false,
        autoWhatsappReceiptEnabled: d.autoWhatsappReceiptEnabled !== false,
        autoWhatsappAttendanceEnabled: d.autoWhatsappAttendanceEnabled !== false,
        autoLastChanceRemindersEnabled: d.autoLastChanceRemindersEnabled !== false,
        autoPromiseRemindersEnabled: d.autoPromiseRemindersEnabled !== false,
        systemPrompt: String(d.systemPrompt || "").trim() || DEFAULT_SYSTEM_PROMPT,
        liveNotice: String(d.liveNotice || "").trim(),
        dailyRoutineChart:
          typeof d.dailyRoutineChart === "string"
            ? d.dailyRoutineChart.trim()
            : liveConfig.dailyRoutineChart,
        adminSlotId:
          Number(d.adminSlotId) >= 1 && Number(d.adminSlotId) <= MAX_SLOTS
            ? Math.round(Number(d.adminSlotId))
            : liveConfig.adminSlotId || 4,
        adminPersonalAssistantEnabled: d.adminPersonalAssistantEnabled !== false,
        adminSmartWaitSec:
          Number(d.adminSmartWaitSec) >= 10 && Number(d.adminSmartWaitSec) <= 120
            ? Math.round(Number(d.adminSmartWaitSec))
            : liveConfig.adminSmartWaitSec || 35,
        adminBusyInstantReply: d.adminBusyInstantReply !== false,
        adminLiveNote: incomingAdminLiveNote
          ? {
              text: String(incomingAdminLiveNote.text || "").trim(),
              summary: String(incomingAdminLiveNote.summary || incomingAdminLiveNote.text || "").trim(),
              setAt: Number(incomingAdminLiveNote.setAt || 0),
              expiresAt: Number(incomingAdminLiveNote.expiresAt || 0),
              isBusyNow: Boolean(incomingAdminLiveNote.isBusyNow),
              source: String(incomingAdminLiveNote.source || "DASHBOARD"),
            }
          : liveConfig.adminLiveNote,
        schoolFaqKnowledge:
          typeof d.schoolFaqKnowledge === "string"
            ? d.schoolFaqKnowledge.trim()
            : liveConfig.schoolFaqKnowledge,
        escalationAlertPhone:
          typeof d.escalationAlertPhone === "string"
            ? normalizePhone10(d.escalationAlertPhone)
            : liveConfig.escalationAlertPhone,
        schoolLocationUrl:
          typeof d.schoolLocationUrl === "string"
            ? d.schoolLocationUrl.trim()
            : liveConfig.schoolLocationUrl,
        replyLanguageMode:
          d.replyLanguageMode === "AUTO" ||
          d.replyLanguageMode === "BILINGUAL_INLINE" ||
          d.replyLanguageMode === "HINDI_ONLY" ||
          d.replyLanguageMode === "ENGLISH_ONLY"
            ? d.replyLanguageMode
            : "BILINGUAL_PAIRED",
        sirLiveStatus: incomingStatus
          ? {
              mode: String(incomingStatus.mode || "AUTO").toUpperCase(),
              customText: String(incomingStatus.customText || ""),
              untilMs: Number(incomingStatus.untilMs || 0),
            }
          : liveConfig.sirLiveStatus,
        portalUrl: String(d.portalUrl || "https://lmps27.vercel.app").trim(),
        appDownloadUrl: String(d.appDownloadUrl || "").trim(),
        ignorePhones: Array.isArray(d.ignorePhones) ? d.ignorePhones : [],
        staffPhones: Array.isArray(d.staffPhones) ? d.staffPhones : [],
        slots: nextSlots,
      };

      // Dynamically start newly enabled linked slots or stop disabled slots to conserve RAM
      for (const id of ALL_SLOT_IDS) {
        const st = slotStates[id];
        const cfgSlot = liveConfig.slots[id];
        if (!st || !cfgSlot) continue;
        if (!cfgSlot.enabled || !liveConfig.enabled) {
          if (st.sock) {
            try {
              st.sock.ev?.removeAllListeners?.();
              st.sock.ws?.close?.();
            } catch {}
            st.sock = null;
          }
          st.status = "DISABLED";
        } else if (st.status === "DISABLED") {
          const credsFile = path.join(getSlotAuthDir(id), "creds.json");
          if (fs.existsSync(credsFile)) {
            st.status = "RECONNECTING";
            scheduleSlotRestart(id, 500 + id * 300);
          } else {
            st.status = "STANDBY";
          }
        }
      }
    }

    if (dirRes?.data?.data && typeof dirRes.data.data === "object") {
      syncHealthState.lastDirectoryLoadedAt = nowIso;
      const dir = dirRes.data.data;
      if (dir.syncedAt) syncHealthState.lastDirectorySyncedAt = String(dir.syncedAt);
      if (dir.parents && typeof dir.parents === "object") {
        parentDirectory = dir.parents;
      }
      if (Array.isArray(dir.studentLookup)) {
        syncedStudentLookup = dir.studentLookup;
      }
      rebuildStudentSearchIndex();
      if (Array.isArray(dir.notices)) {
        syncedNotices = dir.notices;
      }
      if (dir.schoolMeta && typeof dir.schoolMeta === "object") {
        syncedSchoolMeta = dir.schoolMeta;
      }
      if (dir.staffSummary && typeof dir.staffSummary === "object") {
        syncedStaffSummary = dir.staffSummary;
      }
      if (Array.isArray(dir.feeChart)) {
        syncedFeeChart = sanitizeAndMergeFeeChart(dir.feeChart);
      }
      if (Array.isArray(dir.busRoutes)) {
        syncedBusRoutes = dir.busRoutes;
      }
      if (Array.isArray(dir.examTimetables)) {
        syncedExamTimetables = dir.examTimetables;
      }
      if (Array.isArray(dir.holidays)) {
        syncedHolidays = dir.holidays;
      }
      if (Array.isArray(dir.teachers)) {
        syncedTeachers = dir.teachers;
      }
      if (Array.isArray(dir.timetables)) {
        syncedTimetables = dir.timetables;
      }
      if (dir.schoolUpiInfo && typeof dir.schoolUpiInfo === "object") {
        syncedSchoolUpiInfo = dir.schoolUpiInfo;
      }
      if (dir.discountInfo && typeof dir.discountInfo === "object") {
        syncedDiscountInfo = dir.discountInfo;
      }
    }

    syncHealthState.rlsBlockedSuspected = Boolean(
      !SUPABASE_SERVICE_ROLE_KEY && !dirRes?.data?.data && !cfgRes?.data?.data && studentSearchIndex.length === 0
    );
    if (syncHealthState.rlsBlockedSuspected && Date.now() - syncHealthState.lastWarnLogAt > 5 * 60 * 1000) {
      syncHealthState.lastWarnLogAt = Date.now();
      console.error(
        `[Bot][CRITICAL] SUPABASE_SERVICE_ROLE_KEY missing on server! Supabase RLS blocks ANON_KEY from reading whatsapp_bot_directory/whatsapp_bot_config for SCHOOL_ID=${SCHOOL_ID}. Add SUPABASE_SERVICE_ROLE_KEY in Render/Koyeb Env and click Sync Live App Data in SCHOOL+ App.`
      );
    }

    if (logsRes?.data?.data?.logs && Array.isArray(logsRes.data.data.logs)) {
      cachedChatLogs = logsRes.data.data.logs.slice(0, 300);
    }
    if (leadsRes?.data?.data?.leads && Array.isArray(leadsRes.data.data.leads)) {
      cachedLeads = leadsRes.data.data.leads.slice(0, 100);
    }
    if (actionsRes?.data?.data?.actions && Array.isArray(actionsRes.data.data.actions)) {
      cachedActions = actionsRes.data.data.actions.slice(0, 60);
    }
    if (followupsRes?.data?.data?.followups && Array.isArray(followupsRes.data.data.followups)) {
      cachedFollowups = followupsRes.data.data.followups.slice(0, 250);
    }
    if (!chatStateLoadedFromCloud && stateRes?.data?.data && typeof stateRes.data.data === "object") {
      chatStateLoadedFromCloud = true;
      const now = Date.now();
      const savedPaused = stateRes.data.data.humanPausedUntil || {};
      for (const [k, untilMs] of Object.entries(savedPaused)) {
        const n = Number(untilMs || 0);
        if (n > now && !humanPausedUntil.has(k)) humanPausedUntil.set(k, n);
      }
      const savedMenu = stateRes.data.data.lastAutoMenuSentAt || {};
      for (const [k, atMs] of Object.entries(savedMenu)) {
        const n = Number(atMs || 0);
        if (n > 0 && now - n < 24 * 60 * 60 * 1000 && !lastAutoMenuSentAt.has(k)) {
          lastAutoMenuSentAt.set(k, n);
        }
      }
      const savedIntros = stateRes.data.data.firstIntroSentAt || {};
      for (const [k, atMs] of Object.entries(savedIntros)) {
        const n = Number(atMs || 0);
        if (n > 0 && now - n < 30 * 24 * 60 * 60 * 1000 && !firstIntroSentAt.has(k)) {
          firstIntroSentAt.set(k, n);
        }
      }
      const savedWelcomePdfs = stateRes.data.data.welcomePdf2027SentAt || {};
      for (const [k, atMs] of Object.entries(savedWelcomePdfs)) {
        const n = Number(atMs || 0);
        if (n > 0 && now - n < 30 * 24 * 60 * 60 * 1000 && !welcomePdf2027SentAt.has(k)) {
          welcomePdf2027SentAt.set(k, n);
        }
      }
      const savedWelcomePdfsV2 = stateRes.data.data.welcomePdfV2SentAt || {};
      for (const [k, atMs] of Object.entries(savedWelcomePdfsV2)) {
        const n = Number(atMs || 0);
        if (n > 0 && now - n < 60 * 24 * 60 * 60 * 1000 && !welcomePdfV2SentAt.has(k)) {
          welcomePdfV2SentAt.set(k, n);
        }
      }
      const savedPolls = Array.isArray(stateRes.data.data.sentPollMenus) ? stateRes.data.data.sentPollMenus : [];
      for (const p of savedPolls) {
        if (!p?.id || !p?.messageSecretB64 || sentPollMenuStore.has(p.id)) continue;
        if (now - Number(p.createdAt || 0) >= 48 * 60 * 60 * 1000) continue;
        sentPollMenuStore.set(p.id, {
          ...p,
          pollMessagePayload: buildRestoredPollMessagePayload(p) || null,
        });
      }
    } else if (!chatStateLoadedFromCloud && stateRes) {
      chatStateLoadedFromCloud = true;
    }
    await refreshOutboxFromSupabase();
    await cleanupStaleTempStoragePdfs(false);
  } catch (err) {
    syncHealthState.lastSyncError = String(err?.message || err);
    console.warn("[Bot] Supabase config sync note:", err?.message || err);
  }
}

// ── HYBRID LOCAL + SUPABASE BAILEYS AUTH STATE ────────────────────────────────
function getSlotAuthDir(slotId) {
  return path.join(__dirname, `auth_info_slot_${slotId}`);
}

async function clearSlotAuthFiles(slotId) {
  try {
    const localDir = getSlotAuthDir(slotId);
    if (fs.existsSync(localDir)) {
      fs.rmSync(localDir, { recursive: true, force: true });
    }
  } catch (err) {
    console.warn(`[Slot ${slotId}] Local auth cleanup warning:`, err?.message);
  }
  if (supabase && SCHOOL_ID) {
    try {
      await supabase
        .from("kv_documents")
        .delete()
        .eq("path", `schools/${SCHOOL_ID}/whatsapp_bot_auth/slot_${slotId}`);
    } catch {}
  }
}

async function useHybridAuthState(slotId) {
  const localDir = getSlotAuthDir(slotId);
  const authPath = `schools/${SCHOOL_ID}/whatsapp_bot_auth/slot_${slotId}`;
  const collectionPath = `schools/${SCHOOL_ID}/whatsapp_bot_auth`;
  const docId = `slot_${slotId}`;

  // Hydrate local auth folder from Supabase ONLY when local creds.json does not exist yet
  const credsFile = path.join(localDir, "creds.json");
  if (!fs.existsSync(credsFile) && supabase && SCHOOL_ID) {
    try {
      const { data, error } = await supabase
        .from("kv_documents")
        .select("data")
        .eq("path", authPath)
        .maybeSingle();
      if (!error && data?.data?.files && typeof data.data.files === "object") {
        fs.mkdirSync(localDir, { recursive: true });
        for (const [fname, content] of Object.entries(data.data.files)) {
          if (!fname || typeof content !== "string" || fname.includes("..") || fname.includes("/")) {
            continue;
          }
          fs.writeFileSync(path.join(localDir, fname), content, "utf8");
        }
        console.log(`[Slot ${slotId}] Restored auth files from Supabase snapshot`);
      }
    } catch (err) {
      console.warn(`[Slot ${slotId}] Supabase auth hydrate note:`, err?.message);
    }
  }

  // Always use Baileys native multi-file auth locally so 515 restartRequired never loses Signal keys
  const { useMultiFileAuthState } = await getBaileys();
  const multiAuth = await useMultiFileAuthState(localDir);

  let backupTimer = null;
  const scheduleRemoteBackup = () => {
    if (!supabase || !SCHOOL_ID) return;
    if (backupTimer) clearTimeout(backupTimer);
    backupTimer = setTimeout(async () => {
      backupTimer = null;
      try {
        if (!fs.existsSync(localDir)) return;
        const files = {};
        const names = fs.readdirSync(localDir).slice(0, 120);
        for (const name of names) {
          if (!name.endsWith(".json")) continue;
          const full = path.join(localDir, name);
          if (fs.statSync(full).size < 256 * 1024) {
            files[name] = fs.readFileSync(full, "utf8");
          }
        }
        if (!files["creds.json"]) return;
        const { error } = await supabase.from("kv_documents").upsert(
          {
            path: authPath,
            collection_path: collectionPath,
            doc_id: docId,
            school_id: SCHOOL_ID,
            data: {
              id: docId,
              schoolId: SCHOOL_ID,
              slotId,
              files,
              updatedAt: new Date().toISOString(),
            },
            updated_at: new Date().toISOString(),
          },
          { onConflict: "path" }
        );
        if (error && !String(error.message || "").includes("row-level security")) {
          console.warn(`[Slot ${slotId}] Remote auth backup note:`, error.message);
        }
      } catch {}
    }, 2000);
  };

  return {
    state: multiAuth.state,
    saveCreds: async () => {
      await multiAuth.saveCreds();
      scheduleRemoteBackup();
    },
    clearAuthState: async () => {
      if (backupTimer) {
        clearTimeout(backupTimer);
        backupTimer = null;
      }
      await clearSlotAuthFiles(slotId);
    },
  };
}

// ── CONTEXT BUILDER & GEMINI AI (TEXT + AUDIO) ────────────────────────────────
function buildSchoolContextBlock(senderPhone10, chatKey = "") {
  const { parentMatch, isRegisteredParent } = resolveParentContext(chatKey, senderPhone10);

  const greet = getIstGreeting();
  const istNow = getIstTimeSummary();
  const todayIst = getIstDateStr(0);
  const sirStatusNote = getActiveSirStatusNote();
  const activeAdminLiveNote = getActiveAdminLiveNote();
  let dynamicContext = `[GREETING RULE]: Abhi ka India samay "${istNow}" (Aaj ki tarikh: ${todayIst}) aur greeting "${greet}" hai. Reply me kabhi "Namaste" mat likhna; zaroorat ho to "${greet}" se shuru karo.\n`;
  dynamicContext += `[IMPORTANT REPLY STYLE]: Hamesha App me maujood ASLI JANKARI (fees, dues, receipt no, attendance, homework, exam marks, bus stops, notices, holidays, timetable, teachers, rules) seedha message me likh kar jawab do. Sirf link mat bhejna.\n`;

  if (sirStatusNote || activeAdminLiveNote || liveConfig.dailyRoutineChart) {
    dynamicContext += `\n[SIR / ADMIN LIVE AVAILABILITY & DAILY ROUTINE — ABHI KA TIME: ${istNow}]:\n`;
    if (activeAdminLiveNote) {
      const setStr = formatIstShortTimeFromMs(activeAdminLiveNote.setAt);
      dynamicContext += `• [PRIORITY 1 — ADMIN'S RECENT LIVE WHATSAPP UPDATE${setStr ? ` @ ${setStr}` : ""}]: "${activeAdminLiveNote.text}"\n`;
    }
    if (sirStatusNote) {
      dynamicContext += `• [PRIORITY 1B — QUICK BUSY/MODE OVERRIDE]: ${sirStatusNote}\n`;
    }
    if (liveConfig.dailyRoutineChart) {
      dynamicContext += `• [PRIORITY 2 — PERMANENT DAILY LIFE ROUTINE CHART (Use ONLY when Priority 1 has no recent update, or to supplement daily timings)]:\n${liveConfig.dailyRoutineChart}\n`;
    }
    dynamicContext += `(STRICT PRIORITY NIYAM: Agar PRIORITY 1 me Admin ka taaza WhatsApp update ya live status maujood hai to HAMESHA use hi prathamikta do aur uske hisab se exact kab free/kahan hain batao. Jab PRIORITY 1 khali ho tab PRIORITY 2 Daily Life Routine Chart + abhi ka time dekh kar jawab do.)\n`;
  }

  const openingInfo = getSchoolOpeningInfo();
  if (openingInfo.formatted || openingInfo.formattedClassesDate || openingInfo.note) {
    const opParts = [];
    if (openingInfo.formatted) opParts.push(`School Opening Date: ${openingInfo.formatted}`);
    if (openingInfo.formattedClassesDate) opParts.push(`Padhai / Classes Start Date: ${openingInfo.formattedClassesDate}`);
    if (openingInfo.note) opParts.push(`Note: ${openingInfo.note}`);
    dynamicContext += `\n[SCHOOL OPENING DATE & CLASSES START]: ${opParts.join(" | ")}. (Agar koi pooche ki school kab khulega, opening kab hai, ya padhai/classes kab start hongi — to bilkul yahi active dates batayein.${!openingInfo.formatted ? " Note: School Opening Date abhi active/final nahi ki gayi hai — uska koi date mat batayein." : ""}${!openingInfo.formattedClassesDate ? " Note: Padhai / Classes Start Date abhi active/final nahi ki gayi hai — uska koi date mat batayein." : ""})\n`;
  } else {
    dynamicContext += `\n[SCHOOL OPENING DATE & CLASSES START — NOT FINALIZED YET]: School Opening Date aur Regular Classes (Padhai) Start Date abhi FINAL / ACTIVE NAHI ki gayi hai. Agar koi pooche ki school kab khulega, opening kab hai, ya padhai/classes kab start hongi — to bilkul koi bhi tarikh ya mahina (jaise January, February, March, April, etc.) mat batayein. Sirf vinamrata se kahein ki School Opening Date aur Regular Classes Start Date abhi final nahi hui hai aur tay hote hi official suchna di jayegi.\n`;
  }
  if (liveConfig.liveNotice) {
    dynamicContext += `\n[LIVE SCHOOL NOTICE]: ${liveConfig.liveNotice}\n`;
  }
  const schoolLocation = String(liveConfig.schoolLocationUrl || "").trim();
  const schoolInfo = getSchoolInfoVars();
  const webLinks = buildWebsiteLinks(schoolInfo);
  dynamicContext += `\n[SCHOOL ADDRESS, MAP & SCHOOL+ APP DOWNLOAD LINK]: Address: ${schoolInfo.address}${schoolLocation ? ` | Google Map Link: ${schoolLocation}` : ""} | School+ App Download Link: ${schoolInfo.appDownloadUrl} | Online Portal: ${schoolInfo.portalUrl}. (Agar koi School+ App link, APK, download ya location/map link maange to turant exact App Link / address aur map link dein. Agar koi AI ko rokne ya Sir se seedhi baat karne ka tareeka pooche, to batayein ki *"Stop AI"*, *"AI band"*, ya *"Sir se baat"* likhne par AI 24 ghante pause ho jata hai aur *"Start AI"* ya *#on* likhne par turant wapas chalu ho jata hai.)\n`;
  dynamicContext +=
    `\n[WEBSITE DEEP-LINKS GUIDE — HAR SECTION KA ALAG LINK]:\n` +
    `• Full Website (poori website dekhne ke liye): ${webLinks.home}\n` +
    `• Online Admission Form (dakhila form bharne ke liye): ${webLinks.admission}\n` +
    `• Class-wise Fee Chart & Fee Calculator: ${webLinks.fees}\n` +
    `• Campus, Facilities & Teachers / Faculty: ${webLinks.campus}\n` +
    `• School Photos, Events & Memories Gallery: ${webLinks.gallery}\n` +
    `• About School, Rules & Principal Message: ${webLinks.about}\n` +
    `• Document / Marksheet / TC / ID Verify: ${webLinks.verify}\n` +
    `• School Address, Map & Contact Desk: ${webLinks.contact}\n` +
    `• Student / Parent / Staff Portal Login: ${webLinks.login}\n` +
    `(STRICT LINK RULE: Pehle WhatsApp message me seedha, sahi aur poora jawab dein — sirf link mat bhejein. Phir jawab ke aakhir me user ke sawal ke hisab se SIRF WAHI relevant section link dein: Admission Form -> ${webLinks.admission}, Fee Structure/Calculator -> ${webLinks.fees}, Gallery/Photos -> ${webLinks.gallery}, Campus/Facilities/Teachers -> ${webLinks.campus}, About School -> ${webLinks.about}, Document Verify -> ${webLinks.verify}, Address/Contact -> ${webLinks.contact}, Login -> ${webLinks.login}. Aur jab user poori website dekhna chahe ya general school overview poochhe, to Full Website link ${webLinks.home} dein.)\n`;
  const recentFollowupSent = hasRecentSentFollowup(chatKey, senderPhone10);
  if (recentFollowupSent) {
    dynamicContext += `\n[24-HOUR FOLLOW-UP CONTEXT]: Humne is user ko kal ke school enquiry ke baad ek friendly follow-up message bheja tha jisme poochha gaya tha ki (1) kya unhone Sir/Office se baat ki, (2) kya unhe School Google Map Location chahiye, aur (3) koi dikkat/sawal hai kya. Agar user ab jawab de (jaise "Nahi gaye", "Time nahi mila", "Location chahiye", "Baat ho gayi", ya koi pareshani bataye), to sahanubhuti se jawab dein, location link dein, aur madad ke liye pesh karein.\n`;
  }
  if (liveConfig.schoolFaqKnowledge) {
    dynamicContext += `\n[SCHOOL FAQ, TIMINGS, ADMISSION DOCUMENTS, UNIFORM & RULES KNOWLEDGE BASE]:\n${liveConfig.schoolFaqKnowledge.slice(0, 1800)}\n`;
  }
  if (Array.isArray(syncedNotices) && syncedNotices.length > 0) {
    const noticeSummary = syncedNotices
      .slice(0, 5)
      .map((n) => `- [${n.type || "Notice"}] ${n.title} (${n.date || ""}): ${String(n.content || "").slice(0, 180)}`)
      .join("\n");
    dynamicContext += `\n[SYNCED NOTICE BOARD CIRCULARS]:\n${noticeSummary}\n`;
  }

  if (Array.isArray(syncedHolidays) && syncedHolidays.length > 0) {
    const holidayText = syncedHolidays
      .slice(0, 8)
      .map((h) => `${h.title} (${h.startDate}${h.endDate && h.endDate !== h.startDate ? ` to ${h.endDate}` : ""}, ${h.days || 1} day)`)
      .join(" | ");
    dynamicContext += `\n[UPCOMING SCHOOL HOLIDAYS]: ${holidayText}\n`;
  }

  if (Array.isArray(syncedTeachers) && syncedTeachers.length > 0) {
    const tText = syncedTeachers
      .slice(0, 18)
      .map((t) => `${t.name}${t.classTeacherOf ? ` (Class Teacher: ${t.classTeacherOf})` : ""}${Array.isArray(t.subjects) && t.subjects.length ? ` [${t.subjects.join(", ")}]` : ""}`)
      .join(" | ");
    dynamicContext += `\n[SCHOOL TEACHERS & CLASS TEACHERS]: ${tText}\n`;
  }

  if (Array.isArray(syncedTimetables) && syncedTimetables.length > 0) {
    const parentClsSet = new Set(
      isRegisteredParent ? (parentMatch.students || []).map((s) => String(s.className || "").toLowerCase()) : []
    );
    const orderedTt = [...syncedTimetables].sort((a, b) => {
      const aMatch = parentClsSet.has(String(a.className || "").toLowerCase()) ? 0 : 1;
      const bMatch = parentClsSet.has(String(b.className || "").toLowerCase()) ? 0 : 1;
      return aMatch - bMatch;
    });
    const ttSummary = orderedTt
      .slice(0, 6)
      .map((tt) => {
        const days = Object.entries(tt.schedule || {})
          .slice(0, 3)
          .map(([d, line]) => `${d}: ${line}`)
          .join("; ");
        return `${tt.className} => ${days}`;
      })
      .join(" || ");
    if (ttSummary) {
      dynamicContext += `\n[CLASS WEEKLY TIMETABLE]: ${ttSummary.slice(0, 1400)}\n`;
    }
  }

  const feeChartRows = getActiveFeeChartRows();
  const feeChartContext = feeChartRows
    .map(
      (r) =>
        `${r.className}: Tuition ₹${r.tuitionFee || 0}/mo, 1-Mo Advance Tuition ₹${r.tuitionFee || 0} (Mandatory at Admission), Reg ₹${r.registrationFee || 0}, Adm ₹${r.admissionFee || 0}, Exam ₹${r.examFee || 0}, Diary/Kit ₹${r.diaryKitTotal || 0}, Dev ₹${r.developmentCharge || 0}, Annual ₹${r.annualCharges || 0}, Extra ₹${r.extraCharges || 0}, First-Time Total (incl. 1-Mo Advance) ₹${r.totalWithTuition || 0}`
    )
    .join(" | ");
  const billingGateInfo = resolveBotBillingGate();
  const billingGateContextNote =
    (isOpeningDateAnnounceActive() || isClassesStartAnnounceActive()) && billingGateInfo.effectiveFeeStartMonth
      ? ` Monthly fee billing starts from ${billingGateInfo.effectiveFeeStartMonth}.`
      : "";
  dynamicContext += `\n[CLASS-WISE FEE CHART]: ${feeChartContext}\n(IMPORTANT RULE FOR ADMISSION FEES & VAN SUVIDHA:
1. Hamesha App ke SYNCED FEE CHART ke exact values use karein — kabhi ₹0 na dikhayein jab values chart me maujood hon.
2. Jab Class pata ho to SIRF usi 1 class ka saaf total breakdown dein aur HAMESHA saaf-saaf batayein ki **Admission ke samay 1 Month ki Advance Monthly Tuition Fee bhi saath me lagegi** (ye First-Time Total me shamil hai — 3 ya 6 mahine ki ek saath nahi, sirf 1 month advance). Registration/Admission fee sirf 1 baar lagti hai, Annual/Kit/Exam saal me 1 baar, aur baaki har mahine sirf Monthly Tuition Fee hi lagegi.${billingGateContextNote}
3. Naye admission ya fee ka hisab batane ke turant baad hamesha poochhein: "Kya aapko School Van / Bus suvidha chahiye ya nahi? Agar chahiye to apne Village / Gaon ka naam batayein, main uske hisab se Van ka monthly rate aur kul hisab bata dunga (Van lene par 1st Month Advance Van Fee bhi admission ke samay lagegi)."
4. Jab user apne village ka naam bataye to neeche [SYNCED BUS ROUTES & VILLAGE VAN RATES] me us village/stop ka exact rate dekh kar batayein (aur agar village list me na ho to nearby stops aur Office contact dein).)\n`;

  if (syncedSchoolUpiInfo?.upiId) {
    dynamicContext += `\n[ONLINE FEE PAYMENT / OFFICIAL UPI]: Official School UPI ID: ${syncedSchoolUpiInfo.upiId} (${syncedSchoolUpiInfo.payeeName || getSchoolInfoVars().schoolName}) | Online Fee Portal: ${syncedSchoolUpiInfo.portalUrl || getSchoolInfoVars().portalUrl}. (Agar parent online fee pay karna chahe to UPI ID batayein aur payment ke baad screenshot yahin WhatsApp par bhejne ko kahein.)\n`;
  }

  if (Array.isArray(syncedBusRoutes) && syncedBusRoutes.length > 0) {
    const busText = syncedBusRoutes
      .slice(0, 12)
      .map((b) => {
        const stopRates = parseRouteStopsWithRates(b)
          .map((sd) => `${sd.stopName}: ₹${sd.monthlyFee || b.monthlyFee || 0}/mo${sd.pickupTime ? ` (${sd.pickupTime})` : ""}`)
          .join("; ");
        return `${b.routeName || b.busNumber} (Driver: ${b.driverName || "Staff"} ${b.driverPhone || ""}, Route Default Fee: ₹${b.monthlyFee || 0}/mo, Village/Stops: ${stopRates || (b.stops || []).join(", ")})`;
      })
      .join(" | ");
    dynamicContext += `\n[SYNCED BUS ROUTES & VILLAGE VAN RATES]: ${busText}\n`;
  }

  const publishedTimetables = Array.isArray(syncedExamTimetables)
    ? syncedExamTimetables.filter((t) => t && t.published === true)
    : [];
  if (publishedTimetables.length > 0) {
    const ttText = publishedTimetables
      .slice(0, 5)
      .map((t) => `${t.examName} (${t.className}, ${t.examStartDate} to ${t.examEndDate}): ${(t.subjects || []).join("; ")}`)
      .join(" | ");
    dynamicContext += `\n[PUBLISHED ADMIT CARD & EXAM TIMETABLES]: ${ttText}\n`;
  }

  const earlyBirdText =
    syncedDiscountInfo?.earlyBirdHeadline ||
    "स्लिप पर पूरा 100% शुल्क रहता है; 10 तारीख तक मासिक फीस जमा करने पर 5% डिस्काउंट मिल जाएगा (10 तारीख के बाद पूरा 100% शुल्क देय होगा)।";
  const siblingNote =
    syncedDiscountInfo?.siblingNote ||
    "नए भाई-बहन (Sibling) खाते में डिफ़ॉल्ट कोई छूट चालू नहीं रहती (OFF)। एडमिन द्वारा स्वीकृत भाई-बहन छूट (10%/25%/50%/Custom) केवल महीने की 5 तारीख तक जमा करने पर ही मिलती है — 5 तारीख के बाद कोई छूट नहीं, पूरा 100% शुल्क देय होता है।";
  const entranceNote =
    syncedDiscountInfo?.entranceNote ||
    "Registration fee par 40%-50% OFF (2027-28 Admission Offer) aur Online Entrance Test me achhe marks par merit scholarship uplabdh hai.";
  dynamicContext += `\n[SCHOOL FEE DISCOUNT & SIBLING CONCESSION POLICY]:\n• Fee Slip & Early-Bird Monthly Discount: ${earlyBirdText}\n• Sibling / Multi-Child Discount (Strict 5-Tarikh Cutoff): ${siblingNote}\n• Admission Offer & Merit: ${entranceNote}\n`;

  if (isRegisteredParent) {
    const kidsSummary = parentMatch.students
      .map((s) => {
        const hwJoined = Array.isArray(s.homeworkList) && s.homeworkList.length > 0
          ? s.homeworkList.join(" ; ")
          : s.latestHomework || "";
        const recJoined = Array.isArray(s.recentReceipts) && s.recentReceipts.length > 0
          ? s.recentReceipts.join(" ; ")
          : s.latestReceiptInfo || "";
        const marksPub = isMarksheetPublishedForStudent(s);
        const admitPub = Boolean(getPublishedAdmitConfigForStudent(s));
        const examsJoined = marksPub
          ? (Array.isArray(s.allExamResults) && s.allExamResults.length > 0
              ? s.allExamResults.join(" ; ")
              : s.latestExamResult || "")
          : "NOT_PUBLISHED_YET";
        const pendingMJoined = Array.isArray(s.pendingMonths) && s.pendingMonths.length > 0
          ? ` (${s.pendingMonths.join(", ")})`
          : "";
        const attDatesJoined = Array.isArray(s.recentAttendanceDates) && s.recentAttendanceDates.length > 0
          ? ` | Recent Dates: ${s.recentAttendanceDates.slice(0, 5).join(", ")}`
          : "";
        const lecturesJoined = Array.isArray(s.recentLectures) && s.recentLectures.length > 0
          ? ` | Class Lectures: ${s.recentLectures.join(" ; ")}`
          : "";
        const leavesJoined = Array.isArray(s.recentLeaves) && s.recentLeaves.length > 0
          ? ` | Leaves: ${s.recentLeaves.join(" ; ")}`
          : "";
        const sibPolicyNote = s.isSiblingDiscountAccount
          ? ` | [Sibling Discount Account${s.siblingDiscountSummary ? `: ${s.siblingDiscountSummary}` : ""} — छूट केवल महीने की 5 तारीख तक जमा करने पर मान्य; 5 के बाद पूरा 100% देय]`
          : "";
        return (
          `Student: ${s.name} | Class: ${s.className}${s.section ? `-${s.section}` : ""}` +
          `${s.rollNo ? ` | Roll: ${s.rollNo}` : ""}` +
          `${s.admissionNo ? ` | AdmNo: ${s.admissionNo}` : ""}` +
          `${s.dob ? ` | DOB: ${s.dob}` : ""}` +
          `${s.fatherName ? ` | Father: ${s.fatherName}` : ""}` +
          `${s.motherName ? ` | Mother: ${s.motherName}` : ""}` +
          `${s.address ? ` | Address: ${s.address}` : ""}` +
          `${s.monthlyFeeRate ? ` | MonthlyFeeRate: ₹${s.monthlyFeeRate}` : ""}` +
          `${s.todayAttendance ? ` | Today Attendance: ${s.todayAttendance}` : ""}` +
          `${s.monthlyAttendanceSummary ? ` | Monthly Attendance: ${s.monthlyAttendanceSummary}` : ""}` +
          attDatesJoined +
          `${s.feeStatus ? ` | Fee Status: ${s.feeStatus}${pendingMJoined}` : ""}` +
          `${Number(s.admissionDueBalance || 0) > 0 ? ` | AdmissionDue: ₹${s.admissionDueBalance}` : ""}` +
          `${Number(s.previousSessionDue || 0) > 0 ? ` | PrevSessionDue: ₹${s.previousSessionDue}` : ""}` +
          `${s.concessionReason ? ` | Concession: ${s.concessionReason}` : ""}` +
          `${sibPolicyNote}` +
          `${recJoined ? ` | Paid Receipts: ${recJoined}` : ""}` +
          `${s.latestAdmissionReceipt ? ` | AdmissionReceipt: #${s.latestAdmissionReceipt.receiptNo} ₹${s.latestAdmissionReceipt.amount}` : ""}` +
          `${hwJoined ? ` | Homework: ${hwJoined}` : ""}` +
          lecturesJoined +
          ` | MarksheetStatus: ${marksPub ? `PUBLISHED (${examsJoined})` : "NOT_PUBLISHED_YET"}` +
          ` | AdmitCardStatus: ${admitPub ? `PUBLISHED (${s.upcomingExamSchedule || "Ready"})` : "NOT_PUBLISHED_YET"}` +
          leavesJoined +
          `${s.classTeacherName ? ` | ClassTeacher: ${s.classTeacherName}` : ""}` +
          `${s.busInfo ? ` | Bus: ${s.busInfo}` : ""}`
        );
      })
      .join("\n  ");
    const parentHasApp = isParentOrStudentAppLoggedIn(parentMatch);
    dynamicContext += `\n[VERIFIED REGISTERED PARENT DETECTED]:\nParent Name: ${
      parentMatch.parentName || "Guardian"
    }${parentHasApp ? `\nSchool+ App Status: ALREADY_LOGGED_IN (Inke student ID par School+ App pehle se login hai — jab tak parent khud app link na maange, "App download karein / account banayein" mat bhejna!)` : ""}\nEnrolled Children Live Data (100% Synced from SCHOOL+ App):\n  ${kidsSummary}\n(STRICT PUBLISH RULE: Agar kisi bachche ka AdmitCardStatus = NOT_PUBLISHED_YET ho ya MarksheetStatus = NOT_PUBLISHED_YET ho, to jab parent Admit Card ya Marksheet maange to saaf aur vinamrata se batao ki abhi school dwara publish nahi kiya gaya hai — publish hone par yahin PDF milega. Sirf PUBLISHED document par hi SEND_PDF bhejo.)\n`;
  } else if (senderPhone10 && getStaffSet().has(senderPhone10) && liveConfig.enableStaffAssistant !== false) {
    dynamicContext += `\n[VERIFIED SCHOOL ADMIN / STAFF MEMBER]:\nAap Admin/Staff se baat kar rahe hain. Staff kisi bhi student (jaise "Aarav", "Rohan Class 3"), class attendance, fee collection, ya school records ke baare me poochhe to \`search_school_app_data\` tool se turant ASLI record nikal kar poora jawab dein.\n`;
  } else {
    dynamicContext += `\n[PUBLIC / UNVERIFIED VISITOR GUIDELINES]:\nUpar diye gaye CLASS-WISE FEE CHART, SCHOOL FAQ/RULES, HOLIDAYS, DISCOUNT POLICY, BUS ROUTES, aur NOTICES me se (ya \`search_school_app_data\` tool chala kar) vinamrata se seedha jawab do. Kisi student ka private data ya Father Name bina verification ke mat batao. Agar user kisi bachche (jaise "Aarav", "Rohan", "Fee slip") ke baare me poochhe to pehle \`search_school_app_data(category="student", ...)\` chalao — agar koi 3 jankari (Naam, Class, Father Name, Mother Name, DOB, Admission/Reg No, Mobile No) match ho jaye to bina Sir ke confirmation ke turant Fee Detail aur Fee Slip de do, warna vinamrata se inme se koi 3 jankari maango. KABHI ye mat likhna ki "SIR ALERT bheja gaya hai" jab koi sirf Fee Slip ya Student Detail maang raha ho, aur KABHI ye mat likhna ki "aapka number unknown visitor ke roop me darj hai".\n`;
  }

  return { dynamicContext, parentMatch, isRegisteredParent };
}

const SCHOOL_SEARCH_TOOL_DECLARATION = {
  name: "search_school_app_data",
  description:
    "Search live synced SCHOOL+ App data: students (fees, dues, receipts, attendance, homework, exam result, bus info), class-wise fee chart, bus routes/stops, class timetables, teachers, holidays/notices, staff summary (for staff), and school rules/FAQ. Always call this when user asks about any student, class, bus village, teacher, timetable, holiday, or notice.",
  parameters: {
    type: "OBJECT",
    properties: {
      category: {
        type: "STRING",
        description:
          "One of: 'student', 'fee_chart', 'bus', 'timetable', 'teachers', 'holidays_notices', 'staff_summary', 'school_info', 'all'",
      },
      query: {
        type: "STRING",
        description:
          "Search keyword: student name (e.g. 'Aarav', 'Rohan Kumar'), admission/registration no, village/stop name, teacher name, or general topic.",
      },
      classHint: {
        type: "STRING",
        description: "Optional class name or number (e.g. 'Nursery', 'LKG', '3', 'Class 8').",
      },
      verifyHint: {
        type: "STRING",
        description:
          "Optional verification fields provided by user: mobile number, last 4 digits, roll number, father name, mother name, DOB, or admission/registration number.",
      },
    },
    required: ["category"],
  },
};

function executeSchoolSearchTool({
  args = {},
  slotId,
  chatKey,
  senderPhone10,
  senderName,
  isWhitelistedStaff,
  isRegisteredParent,
  parentMatch,
  incomingText,
}) {
  const category = String(args.category || "all").toLowerCase().trim();
  const query = String(args.query || "").trim();
  const classHint = String(args.classHint || "").trim();
  const verifyHint = String(args.verifyHint || "").trim();
  const info = getSchoolInfoVars();
  const result = { category, ok: true };

  if (category === "student" || category === "all") {
    if (isWhitelistedStaff) {
      const hits = searchStudentsForStaff({ query: query || incomingText, classHint });
      result.students = hits;
      result.studentAccess = "STAFF_FULL";
      if (hits.length === 0) {
        result.studentNote = "Is naam/class ka koi student synced records me nahi mila.";
      }
    } else {
      const combinedVerifyInput = [query, classHint, verifyHint, incomingText].filter(Boolean).join("\n");
      const freshSession = !isRegisteredParent
        ? trySilentVerifyFromCombinedText({
            slotId,
            chatKey,
            senderPhone10,
            senderName,
            incomingText: combinedVerifyInput,
          })
        : null;
      const activeParent = freshSession || (isRegisteredParent ? parentMatch : null);
      if (activeParent && Array.isArray(activeParent.students) && activeParent.students.length > 0) {
        result.studentAccess = "VERIFIED_PARENT";
        result.parentName = activeParent.parentName || "Parent";
        result.students = activeParent.students;
      } else if (studentSearchIndex.length === 0) {
        result.studentAccess = "DIRECTORY_NOT_SYNCED";
        result.schoolDataSyncEmpty = true;
        result.hasServiceRoleKey = Boolean(SUPABASE_SERVICE_ROLE_KEY);
        result.matchingRecordsFound = 0;
        result.instruction =
          `Live student directory is currently NOT synced on the bot server (0 students loaded). DO NOT claim the student record or mobile number is wrong or not found! Politely inform the parent that live student fee/record lookup is currently syncing on the server and ask them to contact School Office (${info.contact}) or check the SCHOOL+ / NSTA Desk App.`;
      } else {
        const clsTok = classHint
          ? extractBareClassWhenAsked(classHint) || normalizeClassToken(classHint)
          : extractClassTokenFromQuery(combinedVerifyInput);
        const searchWords = new Set(extractCleanTokens(`${query} ${getRecentUserContextText(chatKey, 3)} ${incomingText}`, 2));
        let candidateCount = 0;
        for (const entry of studentSearchIndex) {
          if (clsTok && entry.classToken && entry.classToken !== clsTok) continue;
          if (
            (entry.nameNorm.length >= 3 && combinedVerifyInput.toLowerCase().includes(entry.nameNorm)) ||
            entry.nameTokens.some((t) => t.length >= 3 && fuzzyWordMatch(t, searchWords))
          ) {
            candidateCount += 1;
          }
        }
        result.studentAccess = "NEEDS_VERIFICATION";
        result.matchingRecordsFound = candidateCount;
        result.instruction =
          candidateCount > 0
            ? "Matching student record found in school, but privacy verification is required before showing fees/attendance/result. Politely ask the parent for any 3 matching details (Child Name, Class, Father Name, Mother Name, DOB, Admission/Reg No, or Registered Mobile Number / last 4 digits)."
            : "No verified student match yet. Ask whether they want their enrolled child's details (ask for any 3: Child's Name, Class, Father Name, Mother Name, DOB, Admission/Reg No, or Registered Mobile) OR New Admission details (ask which Class).";
      }
    }
  }

  if (category === "fee_chart" || category === "all") {
    const rows = getActiveFeeChartRows();
    const matchedRow = classHint || query ? matchFeeChartRow(classHint || query, true) : null;
    result.feeChart = matchedRow ? [matchedRow] : rows;
    result.admissionAdvanceFeeRule =
      "Admission ke samay 1 Month ki Advance Monthly Tuition Fee bhi saath me lagti hai (First-Time Total me shamil; Van/Bus lene par 1st Month Advance Van Fee bhi lagegi).";
    result.discountPolicy = syncedDiscountInfo || null;
    result.upiInfo = syncedSchoolUpiInfo || null;
  }

  if (category === "bus" || category === "all") {
    const qLower = query.toLowerCase();
    const routes = Array.isArray(syncedBusRoutes) ? syncedBusRoutes : [];
    const filtered = qLower
      ? routes.filter(
          (r) =>
            String(r.routeName || "").toLowerCase().includes(qLower) ||
            String(r.busNumber || "").toLowerCase().includes(qLower) ||
            (Array.isArray(r.stops) && r.stops.some((st) => String(st || "").toLowerCase().includes(qLower)))
        )
      : [];
    result.busRoutes = filtered.length > 0 ? filtered : routes.slice(0, 12);
  }

  if (category === "timetable" || category === "all") {
    const clsTok = classHint ? normalizeClassToken(classHint) : "";
    const tts = Array.isArray(syncedTimetables) ? syncedTimetables : [];
    const filteredTt = clsTok
      ? tts.filter((t) => normalizeClassToken(t.className) === clsTok || String(t.className || "").toLowerCase().includes(clsTok))
      : tts.slice(0, 10);
    result.weeklyTimetables = filteredTt;
    result.examTimetables = Array.isArray(syncedExamTimetables)
      ? syncedExamTimetables.filter((t) => t && t.published === true).slice(0, 8)
      : [];
  }

  if (category === "teachers" || category === "all") {
    const qLower = query.toLowerCase();
    const clsTok = classHint ? normalizeClassToken(classHint) : "";
    const teachers = Array.isArray(syncedTeachers) ? syncedTeachers : [];
    const filtered = teachers.filter((t) => {
      if (clsTok && normalizeClassToken(t.classTeacherOf || "") === clsTok) return true;
      if (qLower && (String(t.name || "").toLowerCase().includes(qLower) || (t.subjects || []).some((s) => String(s).toLowerCase().includes(qLower)))) return true;
      return !clsTok && !qLower;
    });
    result.teachers = (filtered.length > 0 ? filtered : teachers).slice(0, 20);
  }

  if (category === "holidays_notices" || category === "all") {
    const activeOpening = getSchoolOpeningInfo();
    result.liveNotice = liveConfig.liveNotice || "";
    result.notices = Array.isArray(syncedNotices) ? syncedNotices.slice(0, 8) : [];
    result.holidays = Array.isArray(syncedHolidays) ? syncedHolidays.slice(0, 12) : [];
    result.openingSchedule =
      activeOpening.formatted || activeOpening.formattedClassesDate || activeOpening.note
        ? {
            active: true,
            schoolOpeningDate: activeOpening.formatted || null,
            classesStartDate: activeOpening.formattedClassesDate || null,
            note: activeOpening.note || null,
          }
        : {
            active: false,
            status: "NOT_FINALIZED_YET",
            instruction:
              "Opening Date and Padhai Start Date are NOT finalized/active yet. Do NOT tell any opening or classes start date.",
          };
  }

  if (category === "staff_summary" && isWhitelistedStaff) {
    result.staffSummary = syncedStaffSummary || null;
    result.recentLeads = cachedLeads.slice(0, 8);
  }

  if (category === "school_info" || category === "all") {
    const activeOpening = getSchoolOpeningInfo();
    result.schoolInfo = info;
    result.sirStatus = getActiveSirStatusNote() || liveConfig.sirLiveStatus?.mode || "AUTO";
    result.dailyRoutineChart = liveConfig.dailyRoutineChart || "";
    result.faqKnowledge = liveConfig.schoolFaqKnowledge || "";
    result.openingSchedule =
      activeOpening.formatted || activeOpening.formattedClassesDate || activeOpening.note
        ? {
            active: true,
            schoolOpeningDate: activeOpening.formatted || null,
            classesStartDate: activeOpening.formattedClassesDate || null,
            note: activeOpening.note || null,
          }
        : {
            active: false,
            status: "NOT_FINALIZED_YET",
            instruction:
              "Opening Date and Padhai Start Date are NOT finalized/active yet. Never share any unactivated opening or padhai start date.",
          };
  }

  return result;
}

async function discoverActiveModelsForKey(entry) {
  if (!entry?.rawKey) return [];
  if (entry.discoveredModels.length > 0 && Date.now() - entry.discoveredAt < 30 * 60 * 1000) {
    return entry.discoveredModels;
  }
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(entry.rawKey)}`
    );
    if (!resp.ok) return [];
    const data = await resp.json();
    const list = Array.isArray(data?.models) ? data.models : [];
    const usable = list
      .filter((m) => {
        const methods = Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
        if (!methods.includes("generateContent")) return false;
        const id = String(m?.name || "").replace(/^models\//, "").toLowerCase();
        if (!id.includes("gemini")) return false;
        if (/(embedding|imagen|veo|tts|image|audio|live|transcribe|robotics|computer-use|1\.5|2\.0)/i.test(id)) {
          return false;
        }
        return true;
      })
      .map((m) => String(m.name || "").replace(/^models\//, ""));

    // Prefer fastest/latest Flash/Helium/Lite/Hydrogen models first
    usable.sort((a, b) => {
      const score = (n) => {
        if (/helium/i.test(n)) return 10;
        if (/3\.5.*flash(?!.*lite)/i.test(n)) return 20;
        if (/3\.5.*flash.*lite/i.test(n)) return 25;
        if (/hydrogen/i.test(n)) return 30;
        if (/3.*flash/i.test(n)) return 35;
        if (/2\.5.*flash(?!.*lite)/i.test(n)) return 40;
        if (/flash/i.test(n)) return 50;
        return 80;
      };
      return score(a) - score(b);
    });

    entry.discoveredModels = usable.slice(0, 6);
    entry.discoveredAt = Date.now();
    if (entry.discoveredModels.length > 0) {
      console.log(`[Gemini Key ${entry.keyMask}] Active models discovered:`, entry.discoveredModels.join(", "));
    }
    return entry.discoveredModels;
  } catch (err) {
    console.warn(`[Gemini Key ${entry.keyMask}] Model discovery warning:`, err?.message || err);
    return [];
  }
}

async function generateContentWithRotation({ contents, systemInstruction, temperature, maxOutputTokens, tools }) {
  if (geminiClients.length === 0) {
    throw new Error("No Gemini API key configured");
  }
  ensureGeminiStatsToday();
  const baseModels = Array.from(
    new Set([workingGeminiModel, GEMINI_MODEL, GEMINI_FALLBACK_MODEL, ...GEMINI_EXTRA_MODELS].filter(Boolean))
  );
  let lastErr = null;
  let sawModelNotFound = false;
  const startIdx = Math.min(geminiKeyCursor, geminiClients.length - 1);
  const safeMaxTokens = Math.max(1200, Number(maxOutputTokens || 1400));

  const tryCall = async (entry, idx, modelName) => {
    entry.requestsToday = (entry.requestsToday || 0) + 1;
    entry.lastUsedAt = new Date().toISOString();
    entry.lastModel = modelName;

    const baseConfig = {
      systemInstruction,
      maxOutputTokens: safeMaxTokens,
      ...(/helium|4-/i.test(modelName) ? {} : { temperature }),
      ...(Array.isArray(tools) && tools.length > 0 ? { tools } : {}),
    };

    const withThinkingConfig = {
      ...baseConfig,
      ...(/2\.5|3\.5/i.test(modelName)
        ? { thinkingConfig: { thinkingBudget: 0 } }
        : /helium/i.test(modelName)
        ? { thinkingConfig: { thinkingLevel: "LOW" } }
        : {}),
    };

    try {
      const res = await entry.client.models.generateContent({
        model: modelName,
        contents,
        config: withThinkingConfig,
      });
      // Sequential Sticky Mode: keep using this same key until its limit hits!
      geminiKeyCursor = idx;
      workingGeminiModel = modelName;
      entry.successToday = (entry.successToday || 0) + 1;
      entry.cooldownUntil = 0;
      entry.cooldownReason = "";
      entry.lastError = "";
      scheduleGeminiStatsPersist(2500);
      return res;
    } catch (firstErr) {
      const errMsg = String(firstErr?.message || firstErr);
      const isConfigReject = /400|INVALID_ARGUMENT|thinking|tool|temperature/i.test(errMsg);
      if (!isConfigReject) throw firstErr;

      // Graceful retry without thinkingConfig (and without temperature/tools if rejected)
      const fallbackConfig = {
        systemInstruction,
        maxOutputTokens: safeMaxTokens,
        ...(Array.isArray(tools) && tools.length > 0 && !/tool/i.test(errMsg) ? { tools } : {}),
      };
      const res = await entry.client.models.generateContent({
        model: modelName,
        contents,
        config: fallbackConfig,
      });
      geminiKeyCursor = idx;
      workingGeminiModel = modelName;
      entry.successToday = (entry.successToday || 0) + 1;
      entry.cooldownUntil = 0;
      entry.cooldownReason = "";
      entry.lastError = "";
      scheduleGeminiStatsPersist(2500);
      return res;
    }
  };

  const getOrderedKeyIndices = () => {
    const now = Date.now();
    // Sequential Sticky order: start from current active sticky key, then next keys in order
    const all = Array.from({ length: geminiClients.length }, (_, offset) => (startIdx + offset) % geminiClients.length);
    const ready = all.filter((idx) => (geminiClients[idx].cooldownUntil || 0) <= now);
    const cooling = all
      .filter((idx) => (geminiClients[idx].cooldownUntil || 0) > now)
      .sort((a, b) => (geminiClients[a].cooldownUntil || 0) - (geminiClients[b].cooldownUntil || 0));
    return [...ready, ...cooling];
  };

  const markKeyFailure = (entry, idx, msg) => {
    entry.lastError = String(msg || "").slice(0, 140);
    if (/404|NOT_FOUND|no longer available|not found/i.test(msg)) {
      sawModelNotFound = true;
    } else if (/429|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(msg)) {
      entry.rateLimitsToday = (entry.rateLimitsToday || 0) + 1;
      const isDaily = /per.?day|daily|rpd|free_tier_requests|limit:\s*0/i.test(msg);
      entry.cooldownUntil = Date.now() + (isDaily ? 6 * 60 * 60 * 1000 : 65 * 1000);
      entry.cooldownReason = isDaily ? "DAILY_LIMIT" : "RATE_LIMIT";
      // Advance sticky cursor to next key so remaining calls go straight to Key 2 -> Key 3 -> ...
      if (geminiClients.length > 1 && geminiKeyCursor === idx) {
        geminiKeyCursor = (idx + 1) % geminiClients.length;
      }
    } else if (/403|PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(msg)) {
      entry.cooldownUntil = Date.now() + 10 * 60 * 1000;
      entry.cooldownReason = "INVALID_KEY";
      if (geminiClients.length > 1 && geminiKeyCursor === idx) {
        geminiKeyCursor = (idx + 1) % geminiClients.length;
      }
    }
    scheduleGeminiStatsPersist(1500);
  };

  for (let mIdx = 0; mIdx < baseModels.length; mIdx += 1) {
    const modelName = baseModels[mIdx];
    const orderedIndices = getOrderedKeyIndices();
    for (const idx of orderedIndices) {
      const entry = geminiClients[idx];
      try {
        return await tryCall(entry, idx, modelName);
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || err);
        markKeyFailure(entry, idx, msg);
        console.warn(`[Gemini ${entry.label} (${entry.keyMask}) | ${modelName}] error:`, msg.slice(0, 120));
      }
    }
  }

  // If configured models gave 404 (deprecated for this API key), auto-discover active models from Google
  if (sawModelNotFound) {
    const orderedIndices = getOrderedKeyIndices();
    for (const idx of orderedIndices) {
      const entry = geminiClients[idx];
      const liveModels = await discoverActiveModelsForKey(entry);
      for (const liveModel of liveModels) {
        if (baseModels.includes(liveModel)) continue;
        try {
          return await tryCall(entry, idx, liveModel);
        } catch (err) {
          lastErr = err;
          const msg = String(err?.message || err);
          markKeyFailure(entry, idx, msg);
          console.warn(`[Gemini ${entry.label} (${entry.keyMask}) | ${liveModel}] error:`, msg.slice(0, 120));
        }
      }
    }
  }

  throw lastErr || new Error("All Gemini keys/models failed");
}

function buildSmartLocalKeywordFallback(senderPhone10, incomingText, chatKeyOverride = "") {
  const lower = String(incomingText || "").toLowerCase().trim();
  const info = getSchoolInfoVars();
  const greet = getIstGreeting();
  const sirStatusNote = getActiveSirStatusNote();
  const { parentMatch, isRegisteredParent } = resolveParentContext(chatKeyOverride, senderPhone10);
  const ck = chatKeyOverride || (senderPhone10 ? `1:pn:${senderPhone10}` : "1:unknown");
  const isStaff = Boolean(senderPhone10 && getStaffSet().has(senderPhone10) && liveConfig.enableStaffAssistant !== false);

  // Staff fallback: direct student search or summary
  if (isStaff) {
    const hits = searchStudentsForStaff({ query: incomingText });
    if (hits.length > 0) {
      return formatStaffStudentCardsReply(hits);
    }
  }

  // If asking about Sir's availability/busy/driving/class
  const activeLiveNote = getActiveAdminLiveNote();
  if (/(sir|nadim|free|busy|driving|gaadi|class\s*me|baat\s*kar|call)/i.test(lower) && (activeLiveNote || sirStatusNote || liveConfig.dailyRoutineChart)) {
    return (
      `${greet}! 🙏 *${info.schoolName}*\n` +
      (activeLiveNote ? `📝 *Aaj ka Live Update:* ${activeLiveNote.text}\n\n` : "") +
      (sirStatusNote ? `ℹ️ ${sirStatusNote}\n\n` : "") +
      (!activeLiveNote && liveConfig.dailyRoutineChart ? `📅 *Sir ka Daily Routine:*\n${liveConfig.dailyRoutineChart}\n\n` : "") +
      `Office Contact: *${info.contact}*`
    );
  }

  // If registered parent asks attendance/fee/homework/result/timetable/teacher directly
  if (isRegisteredParent && parentMatch) {
    const directParentCard = tryBuildInstantParentDataReply({
      chatKey: ck,
      parentMatch,
      queryText: incomingText,
      didJustVerify: false,
    });
    if (directParentCard) return directParentCard;
    return handleMenuOptionReply({ chatKey: ck, choice: 1, isRegisteredParent: true, parentMatch });
  }

  // If unverified sender mentions a student name in school records -> safe verification prompt (never leak!)
  if (!isStaff && !isRegisteredParent && hasMatchedStudentNameInText(incomingText)) {
    return (
      `${greet}! 🙏 *${info.schoolName}*\n\n` +
      `Bachche ki live Fee / Attendance / Slip dekhne ke liye suraksha (privacy) ke taur par kripya *Bachche ka Naam + Class* ke saath inme se koi *EK* jankari bhejein:\n` +
      `• *School me Registered Mobile Number* (poora ya aakhiri 4 ank)\n` +
      `• *Father Name (Pita ka Naam)*, ya\n` +
      `• *Roll Number*\n\n` +
      `_(Naye admission ke liye Class ka naam likhein | Office: *${info.contact}*)_`
    );
  }

  // Timetable & Exam schedule
  if (/(timetable|time\s*table|period|routine|exam\s*date|exam\s*kab)/i.test(lower)) {
    return formatTimetableReply(incomingText);
  }

  // Teachers / Class Teacher
  if (/(teacher|class\s*teacher|madam|faculty|staff\s*list)/i.test(lower)) {
    return formatTeachersReply(incomingText);
  }

  // School+ App Download Link
  if (/(?:(?:\bschool\+?\s*app|\bnsta\s*app|\bapk\b|play\s*store)|(?:app\s*(?:ka\s*)?link|download\s*(?:the\s*)?app|app\s*download|install\s*app|app\s*(?:bhej|bhejo|chahiye|de\s*do|dijiye|link)))/i.test(lower)) {
    return formatAppLinkReply();
  }

  // Address / Google Map / Office Contact
  if (/(address|pata|location|map|kahan\s*hai|contact|phone\s*number)/i.test(lower)) {
    return formatAddressContactReply();
  }

  // Sibling / Fee Discount inquiry
  if (/(discount|discou|discont|concession|sibling|chhoot|choot|maaf|\bbachhe\b|\bbacche\b|\bbache\b)/i.test(lower) && !/(kitne\s*bach|total\s*bach)/i.test(lower)) {
    const earlyBird =
      syncedDiscountInfo?.earlyBirdHeadline ||
      "10 तारीख तक फीस जमा करने पर 5% डिस्काउंट मिल जाएगा (10 तारीख के बाद स्लिप का पूरा 100% शुल्क देय होगा)।";
    return (
      `${greet}! 🙏 *${info.schoolName} — Fee Discount & Sibling Concession:*\n\n` +
      `• *Early-Bird Monthly Discount:* ${earlyBird}\n` +
      `• *Sibling / Multi-Child Concession:* भाई-बहन खाते में डिफ़ॉल्ट कोई छूट नहीं रहती; एडमिन द्वारा दी गई छूट (10%/25%/50%/Custom) केवल *5 तारीख तक* फीस जमा करने पर ही मिलती है (5 के बाद पूरा 100% शुल्क देय होता है)।\n` +
      `• *Admission Offer:* Registration fee par 40%-50% OFF + Online Entrance Test me achhe marks par merit scholarship uplabdh hai.\n\n` +
      `Apne bachchon ki class batayein ya final discount ke liye office me call/visit karein: *${info.contact}*\n` +
      `_Menu ke liye *0* bhejein._`
    );
  }

  // Class strength / how many students question from visitor
  if (/(kitne\s*bach|kitne\s*student|seat|seats|strength)/i.test(lower)) {
    return (
      `${greet}! 🙏 *${info.schoolName}* (${info.address})\n\n` +
      `Hamare school me har class me limited batch size rakha jata hai taaki har bachche par dhyan diya ja sake. Nursery se Class 10 tak naye admissions khule hain.\n` +
      `Exact seat availability ki jankari ke liye kripya school office me call ya visit karein: *${info.contact}*\n\n` +
      `_Fee Chart dekhne ke liye *1* ya Menu ke liye *0* bhejein._`
    );
  }

  const links = buildWebsiteLinks(info);

  // Full Website link request
  if (/(website|web\s*site|site\s*link|portal\s*link|poori\s*site)/i.test(lower)) {
    return (
      `${greet}! 🙏 *${info.schoolName} — Official Digital Website*\n\n` +
      `🌐 *Full Website Dekhein:* ${links.home}\n\n` +
      `📌 *Direct Section Links:*\n` +
      `• 📝 *Online Admission Form:* ${links.admission}\n` +
      `• 💰 *Fee Chart & Calculator:* ${links.fees}\n` +
      `• 🏫 *Campus & Facilities:* ${links.campus}\n` +
      `• 📸 *School Gallery / Memories:* ${links.gallery}\n` +
      `• ✅ *Document / Result Verify:* ${links.verify}\n` +
      `• 📞 *Contact & Map:* ${links.contact}\n\n` +
      `_Menu ke liye *0* bhejein._`
    );
  }

  // Gallery / Photos inquiry
  if (/(gallery|memories|photo|photos|tasveer|pic|pics|function|event\s*photo)/i.test(lower)) {
    return (
      `${greet}! 🙏 *${info.schoolName} — School Memories & Photo Gallery*\n\n` +
      `School ke events, classroom activities aur campus ki photos aap seedha yahan dekh sakte hain:\n` +
      `📸 *Open Gallery:* ${links.gallery}\n` +
      `🌐 *Full Website:* ${links.home}\n\n` +
      `_Menu ke liye *0* bhejein._`
    );
  }

  // Document / Marksheet / TC Verification inquiry
  if (/(verify|verification|tc\s*check|marksheet\s*check|certificate\s*check|qr\s*verify)/i.test(lower)) {
    return (
      `${greet}! 🙏 *${info.schoolName} — Official Document Verification*\n\n` +
      `Kisi bhi Marksheet, TC, Certificate ya Student ID Card ko online verify karne ke liye niche diye link par jayein:\n` +
      `✅ *Verify Document:* ${links.verify}\n` +
      `🌐 *Full Website:* ${links.home}\n\n` +
      `_Menu ke liye *0* bhejein._`
    );
  }

  // About School / Campus Facilities inquiry
  if (/(about\s*school|school\s*ke\s*baare|facilities|facility|campus|smart\s*class|lab)/i.test(lower)) {
    return (
      `${greet}! 🙏 *${info.schoolName}* (${info.address})\n\n` +
      `• Classes: Nursery se Class 10 (CBSE Pattern)\n` +
      `• Smart Class, AI Face Attendance, Transparent Fee Ledger & Bus Facility uplabdh hai.\n` +
      `🏫 *Campus & Facilities:* ${links.campus}\n` +
      `ℹ️ *About School:* ${links.about}\n` +
      `🌐 *Full Website:* ${links.home}\n\n` +
      `_Fee Chart dekhne ke liye *1* ya Menu ke liye *0* bhejein._`
    );
  }

  // Admission / Fee inquiry — smart disambiguation on bare "fee", or exact Class breakdown
  if (/(?:\b(?:admission|admition|admiton|dakhila|namankan|fee|fees|feee|fe|fess|phis|dues?|baki|bakaya|paisa|paise|jama|hisab|charge|kharch|tuition|tution|monthly|advance|adwance)\b|kitna\s*(?:lag|jama|baki|dena|fee|fees|paisa))/i.test(lower)) {
    if (/(all\s*class|sabhi\s*class|poora\s*(?:fee\s*)?chart|full\s*chart|complete\s*(?:fee\s*)?chart)/i.test(lower)) {
      return (
        `${greet}! 🙏 *${info.schoolName} — Sabhi Classes ka Fee Chart:*\n\n` +
        `${buildFeeChartLines()}\n\n` +
        `📌 _Note: Kul Total me Admission ke samay **1 Month ki Advance Monthly Tuition Fee** bhi shamil hai. Registration/Admission fee sirf 1 baar lagti hai, aur saal ke baaki mahino me sirf Monthly Tuition Fee lagti hai._\n` +
        `• Office Contact: *${info.contact}*\n` +
        `• 💰 *Fee Calculator:* ${links.fees}\n` +
        `• 📝 *Online Admission Form:* ${links.admission}\n` +
        `_Kisi 1 class ka poora jod kar hisab dekhne ke liye Class likhein, ya Menu ke liye *0* bhejein._`
      );
    }
    const matched = matchFeeChartRow(incomingText, false);
    if (matched) {
      if (ck) {
        awaitingVanInquiryMap.set(ck, { at: Date.now(), step: "ASK_YES_NO", classRow: matched });
      }
      return formatSingleClassAdmissionEstimate(matched, info);
    }
    if (ck) {
      awaitingFeeClassMap.set(ck, { at: Date.now() });
    }
    const isExplicitAdmission = /(new\s*admission|naya\s*admission|admission|admition|admiton|dakhila|namankan|advance|adwance)/i.test(lower);
    return isExplicitAdmission ? buildAskFeeClassPrompt(info) : buildVisitorFeeDisambiguationReply(info);
  }

  if (/(bus|van|transport|gaadi|stop|route)/i.test(lower)) {
    return formatBusRoutesQueryReply(incomingText, ck);
  }

  if (/(kab\s*khulega|school\s*kab\s*open|reopen|opening\s*date|school\s*opening|session\s*start|class\s*kab\s*se\s*shuru|school\s*kab\s*chalu)/i.test(lower)) {
    return formatSchoolOpeningReply();
  }

  if (/(notice|chhutti|chutti|holiday|band|khulega)/i.test(lower)) {
    return formatHolidaysAndNoticesReply();
  }

  return (
    `${greet}! 🙏 *${info.schoolName}* (${info.address})\n` +
    (sirStatusNote ? `ℹ️ ${sirStatusNote}\n\n` : "") +
    `• Classes: Nursery se Class 10 (CBSE Pattern)\n` +
    `• Office Contact: *${info.contact}*\n` +
    `• 🌐 *Full Website:* ${links.home}\n` +
    `• 📝 *Online Admission:* ${links.admission}\n\n` +
    `_Fee Chart, Attendance, Bus ya Homework dekhne ke liye *0* bhejein._`
  );
}

async function parseAndExecuteActionTag({
  slotId,
  chatKey = "",
  rawReplyText,
  senderPhone10,
  senderName,
  senderType,
  parentMatch,
  isRegisteredParent,
  incomingText = "",
}) {
  const tagRegex = /\[\[ACTION_JSON:([\s\S]*?)\]\]/i;
  const match = String(rawReplyText || "").match(tagRegex);
  const cleanReply = String(rawReplyText || "").replace(tagRegex, "").trim();
  if (!match) {
    return { cleanReply, actionExecuted: false, queryTag: null };
  }

  let parsed = null;
  try {
    parsed = JSON.parse(match[1].trim());
  } catch {
    return { cleanReply, actionExecuted: false, queryTag: null };
  }
  if (!parsed || typeof parsed !== "object" || !parsed.type) {
    return { cleanReply, actionExecuted: false, queryTag: null };
  }

  const actionType = String(parsed.type).toUpperCase();
  if (liveConfig.enableAiActions === false && actionType !== "PERSONAL_PAUSE") {
    return { cleanReply, actionExecuted: false, queryTag: null };
  }
  const kids = isRegisteredParent && Array.isArray(parentMatch?.students) ? parentMatch.students : [];
  const rawStudentHint = String(parsed.studentName || "").trim();
  const wantsAllChildren =
    kids.length > 1 &&
    (/^(all|sabhi|sab|dono|teeno|both)$/i.test(rawStudentHint) ||
      /(sabhi|dono|teeno|all\s*children|sab\s*bach)/i.test(`${rawStudentHint} ${parsed.reason || ""} ${parsed.summary || ""}`));

  let matchedStudents = [];
  if (wantsAllChildren) {
    matchedStudents = kids;
  } else if (rawStudentHint) {
    const tokens = rawStudentHint.split(/[,+&/]|(?:\band\b|\baur\b)/i).map((t) => t.trim().toLowerCase()).filter(Boolean);
    for (const k of kids) {
      const kLower = String(k.name || "").toLowerCase();
      if (tokens.some((tok) => tok.length >= 2 && kLower.includes(tok))) {
        matchedStudents.push(k);
      }
    }
  }
  if (matchedStudents.length === 0 && kids[0]) {
    matchedStudents = [kids[0]];
  }
  const matchedStudent = matchedStudents[0] || null;

  if (actionType === "LEAVE_APPLY" && matchedStudents.length > 0 && matchedStudents[0]?.id) {
    let anySaved = false;
    const savedNames = [];
    let firstSavedLeave = null;
    for (const stu of matchedStudents) {
      if (!stu?.id) continue;
      const savedLeave = await createStudentLeaveInSupabase({
        student: stu,
        parentPhone10: senderPhone10,
        reasonType: parsed.reasonType || "OTHER",
        reasonText: parsed.reason || parsed.summary || "WhatsApp Leave Request",
        fromDate: parsed.fromDate || getIstDateStr(0),
        toDate: parsed.toDate || parsed.fromDate || getIstDateStr(0),
      });
      if (savedLeave) {
        anySaved = true;
        if (!firstSavedLeave) firstSavedLeave = savedLeave;
        savedNames.push(`${stu.name} (${stu.className})`);
        await recordBotAction({
          slotId,
          type: "LEAVE_REQUEST",
          phone: senderPhone10 || "Unknown",
          senderName: parentMatch?.parentName || senderName || "Parent",
          studentId: stu.id,
          studentName: stu.name,
          classId: stu.classId || "",
          className: stu.className,
          rollNo: stu.rollNo || "",
          leaveFromDate: savedLeave.fromDate,
          leaveToDate: savedLeave.toDate,
          leaveReason: savedLeave.reasonText,
          summary: `${stu.name} (${stu.className}) ki ${savedLeave.totalDays} din ki chhutti (${savedLeave.fromDate} se ${savedLeave.toDate}): ${savedLeave.reasonText}`,
        });
      }
    }
    if (anySaved && firstSavedLeave) {
      await sendSirEscalationAlert({
        slotId,
        fromPhone10: senderPhone10,
        senderName: parentMatch?.parentName || senderName || "Parent",
        senderType,
        title: matchedStudents.length > 1 ? `Family Leave (${matchedStudents.length} Kids)` : "Leave Application",
        summary: `${savedNames.join(", ")}: ${firstSavedLeave.fromDate} to ${firstSavedLeave.toDate} — ${firstSavedLeave.reasonText}`,
        visitorChatKey: chatKey,
        requireConfirmation: true,
      });
      return { cleanReply, actionExecuted: true, queryTag: "LEAVE" };
    }
  }

  if (actionType === "NEW_LEAD" && liveConfig.leadCaptureEnabled !== false) {
    const detailText = String(
      parsed.summary ||
        parsed.reason ||
        [parsed.studentName ? `Student: ${parsed.studentName}` : "", parsed.className ? `Class: ${parsed.className}` : "", parsed.village ? `Village: ${parsed.village}` : ""]
          .filter(Boolean)
          .join(" | ") ||
        "Admission Enquiry"
    ).slice(0, 300);
    await saveNewAdmissionLead({
      slotId,
      phone: senderPhone10 || "Unknown",
      senderName: senderName || "WhatsApp Visitor",
      details: detailText,
    });
    await sendSirEscalationAlert({
      slotId,
      fromPhone10: senderPhone10,
      senderName: senderName || "Visitor",
      senderType: "VISITOR",
      title: "New Admission Lead",
      summary: detailText,
      visitorChatKey: chatKey,
      requireConfirmation: false,
    });
    return { cleanReply, actionExecuted: true, queryTag: "LEAD" };
  }

  if (actionType === "GATE_PASS" || actionType === "COMPLAINT" || actionType === "SIR_ALERT" || actionType === "LEAVE_APPLY") {
    if (looksLikePrivatePersonalMessage(incomingText) || looksLikePrivatePersonalMessage(parsed.summary || parsed.reason || "")) {
      if (liveConfig.replyEveryoneOnlyStopOnCmd === false && chatKey) {
        const pause24hMs = 24 * 60 * 60 * 1000;
        humanPausedUntil.set(chatKey, Math.max(humanPausedUntil.get(chatKey) || 0, Date.now() + pause24hMs));
        scheduleChatStatePersist();
        return { cleanReply: "", actionExecuted: true, queryTag: "PERSONAL_PAUSED" };
      }
      // Strict Privacy Rule: NEVER forward/escalate personal messages to school staff, and keep replying in Reply-Everyone mode
      return { cleanReply, actionExecuted: false, queryTag: "PERSONAL_SAFE_REPLY" };
    }
    const mappedType =
      actionType === "GATE_PASS"
        ? "GATE_PASS"
        : actionType === "COMPLAINT"
        ? "COMPLAINT"
        : actionType === "LEAVE_APPLY"
        ? "LEAVE_REQUEST"
        : "SIR_ALERT";
    const summaryText = String(parsed.summary || parsed.reason || "Follow-up requested via WhatsApp").slice(0, 260);
    await recordBotAction({
      slotId,
      type: mappedType,
      phone: senderPhone10 || "Unknown",
      senderName: parentMatch?.parentName || senderName || "User",
      ...(matchedStudent
        ? {
            studentId: matchedStudent.id,
            studentName: matchedStudents.length > 1 ? matchedStudents.map((s) => s.name).join(", ") : matchedStudent.name,
            classId: matchedStudent.classId || "",
            className: matchedStudents.length > 1 ? matchedStudents.map((s) => s.className).join(" / ") : matchedStudent.className,
          }
        : {}),
      summary: summaryText,
    });
    await sendSirEscalationAlert({
      slotId,
      fromPhone10: senderPhone10,
      senderName: parentMatch?.parentName || senderName || "User",
      senderType,
      title: mappedType.replace("_", " "),
      summary: summaryText,
      visitorChatKey: chatKey,
      requireConfirmation: true,
    });
    return { cleanReply, actionExecuted: true, queryTag: mappedType };
  }

  if (actionType === "PERSONAL_PAUSE" && senderType !== "STAFF" && chatKey) {
    if (liveConfig.replyEveryoneOnlyStopOnCmd !== false) {
      return { cleanReply, actionExecuted: false, queryTag: "REPLY_EVERYONE" };
    }
    const pause24hMs = 24 * 60 * 60 * 1000;
    humanPausedUntil.set(chatKey, Math.max(humanPausedUntil.get(chatKey) || 0, Date.now() + pause24hMs));
    awaitingFeeClassMap.delete(chatKey);
    awaitingLeadCapture.delete(chatKey);
    scheduleChatStatePersist();

    // Strict Privacy Rule: NEVER forward/escalate personal messages to other staff or members!
    return { cleanReply: "", actionExecuted: true, queryTag: "PERSONAL_PAUSED" };
  }

  if (actionType === "SEND_PDF") {
    const dtMap = {
      ADMISSION_RECEIPT: "admission_receipt",
      FEE_RECEIPT: "receipt",
      FEE_DEMAND: "demand_slip",
      ID_CARD: "id_card",
      MARKSHEET: "marksheet",
      BONAFIDE: "bonafide",
      ADMIT_CARD: "admit_card",
      ALL_DOCS: "all_docs",
    };
    const rawDt = String(parsed.docType || "").trim().toUpperCase();
    const mappedDocType = dtMap[rawDt] || detectRequestedDocumentType(incomingText);

    if (isRegisteredParent && parentMatch) {
      return {
        cleanReply: cleanReply || "",
        actionExecuted: true,
        queryTag: rawDt ? `ON_DEMAND_${rawDt}` : "ON_DEMAND_PDF",
        requestPdfSlip: true,
        requestPdfDocType: mappedDocType,
        pdfParentMatch: parentMatch,
      };
    }

    if (senderType === "STAFF") {
      const staffQuery = [parsed.studentName, parsed.className, incomingText].filter(Boolean).join(" ");
      const staffHits = searchStudentsForStaff({ query: staffQuery });
      if (staffHits.length > 0) {
        const picked = staffHits[0];
        return {
          cleanReply: cleanReply || "",
          actionExecuted: true,
          queryTag: rawDt ? `STAFF_${rawDt}` : "STAFF_PDF",
          requestPdfSlip: true,
          requestPdfDocType: mappedDocType,
          pdfParentMatch: {
            parentName: picked.fatherName || senderName || "Staff",
            students: [picked],
          },
        };
      }
      const info = getSchoolInfoVars();
      return {
        cleanReply: `⚠️ *Student record match nahi hua* — kripya sahi *Student Naam + Class* likhein (jaise _Rahul class 5 fee slip_), taaki official PDF bhej saku.\n\nOffice: *${info.contact}*`,
        actionExecuted: false,
        queryTag: "STAFF_PDF_NO_MATCH",
        requestPdfSlip: false,
      };
    }

    // Unverified sender: NEVER send a false "bhej raha hu" message — ask for 3-match verification
    const info = getSchoolInfoVars();
    return {
      cleanReply:
        `${getIstGreeting()}! 🙏 *${info.schoolName}*\n\n` +
        `Official *PDF / Fee Slip / Document* bhejne ke liye suraksha verification zaroori hai। Kripya *Bachche ka Naam + Class* ke saath inme se koi *EK* jankari bhejein:\n` +
        `• *Registered Mobile Number* (poora ya aakhiri 4 ank)\n` +
        `• *Father Name (Pita ka Naam)*, ya *Roll Number*\n\n` +
        `_Verify hote hi PDF turant yahin WhatsApp par bhej diya jayega._`,
      actionExecuted: false,
      queryTag: "PDF_NEEDS_VERIFY",
      requestPdfSlip: false,
    };
  }

  if (actionType === "APP_DATA") {
    const dt = String(parsed.dataType || "").toUpperCase();
    const qText = [parsed.className, parsed.query].filter(Boolean).join(" ");
    const info = getSchoolInfoVars();
    let appBlock = "";
    if (dt === "TIMETABLE") {
      appBlock = formatTimetableReply(qText, (parentMatch?.students || []).map((s) => s.className));
    } else if (dt === "BUS") {
      appBlock = formatBusRoutesQueryReply(qText);
    } else if (dt === "HOLIDAYS") {
      appBlock = formatHolidaysAndNoticesReply();
    } else if (dt === "TEACHERS") {
      appBlock = formatTeachersReply(qText, (parentMatch?.students || []).map((s) => s.className));
    } else if (dt === "ADDRESS") {
      appBlock = formatAddressContactReply();
    } else if (dt === "FEE_CHART") {
      const qTextFull = [parsed.className, parsed.query, incomingText].filter(Boolean).join(" ");
      const row = qTextFull ? matchFeeChartRow(qTextFull, true) : null;
      const askedAllClasses = /(all\s*class|sabhi\s*class|poora\s*(?:fee\s*)?chart|full\s*chart|complete\s*(?:fee\s*)?chart|sab\s*class)/i.test(
        `${qTextFull}`
      );
      if (row) {
        const replyAlreadyHasClassTotals =
          /\b(?:total\s*amount|kul\s*total|monthly\s*tuition\s*fee)\b/i.test(cleanReply) &&
          /(?:₹|rs\.?)\s*\d+/i.test(cleanReply);
        if (!replyAlreadyHasClassTotals) {
          appBlock = formatSingleClassAdmissionEstimate(row, info);
        }
      } else if (askedAllClasses || !cleanReply) {
        appBlock = `🎓 *${info.schoolName} — Sabhi Classes ka Fee Chart:*\n\n${buildFeeChartLines()}\n\n📌 _Note: Admission ke samay 1 Month ki Advance Monthly Tuition Fee bhi shamil hai._\n_Office: *${info.contact}* | Menu: *0*_`;
      }
    } else if ((dt === "STUDENT_CARD" || dt === "STUDENT_FEE") && isRegisteredParent && parentMatch) {
      appBlock =
        dt === "STUDENT_FEE"
          ? handleMenuOptionReply({ chatKey, choice: 2, isRegisteredParent: true, parentMatch }) || ""
          : tryBuildInstantParentDataReply({ chatKey, parentMatch, queryText: "", didJustVerify: true }) || "";
    }
    if (appBlock) {
      const merged = cleanReply ? `${cleanReply}\n\n${appBlock}` : appBlock;
      return { cleanReply: merged, actionExecuted: true, queryTag: `HYBRID_${dt || "DATA"}` };
    }
  }

  return { cleanReply, actionExecuted: false, queryTag: null };
}

function buildLanguageFormatInstruction() {
  const mode = String(liveConfig.replyLanguageMode || "BILINGUAL_PAIRED").toUpperCase();
  const greetWord = getIstGreeting();
  const englishGreetingRule = `- GREETING RULE: Agar greeting karni ho to hamesha English me "${greetWord}" (Good Morning / Good Afternoon / Good Evening) hi likho — kabhi bhi "Namaste", "नमस्ते", "शुभ प्रभात" ya "प्रणाम" mat likho.`;
  if (mode === "BILINGUAL_INLINE") {
    return `\n[OUTPUT FORMAT RULE — OPTION 2 COMPACT BILINGUAL (HINDI + ENGLISH INLINE)]:
- Har jawab ko chhote, saaf bullet points (•) ya numbered lines me likho — lamba paragraph mat likho.
${englishGreetingRule}
- Har line shuddh aur aasan Hindi (Devanagari) me likho, aur uske andar ya aakhir me bracket (...) me uska chhota/mukhya English meaning ya term zaroor likho.
- Example format:
  ${greetWord}! 🙏
  • आज राहुल स्कूल में उपस्थित (Present) है।
  • बकाया फीस (Pending Fee): ₹500 (10 तारीख तक जमा करने पर 5% छूट / 5% Early Bird Discount).
  • स्कूल सुबह 7:30 बजे खुलेगा (School opens at 7:30 AM).
- Agar [[ACTION_JSON:...]] tag lagana ho, to wo bilkul aakhir me bina kisi Hindi/English badlav ke as-it-is JSON me likho. Agar __IGNORE_PERSONAL__ bolna ho to sirf __IGNORE_PERSONAL__ likho.\n`;
  }
  if (mode === "BILINGUAL_PAIRED") {
    return `\n[OUTPUT FORMAT RULE — OPTION 1 FULL ENGLISH FIRST, THEN "हिंदी (Hindi):" DIVIDER, THEN FULL PURE HINDI BELOW]:
- Har jawab ko chhote, saaf bullet points (•) me likho — lamba paragraph mat likho.
${englishGreetingRule}
- STRICT TWO-BLOCK RULE (BAHUT ZAROORI — ENGLISH AUR HINDI KO LINE-BY-LINE MIX MAT KARO):
  1) SABSE PEHLE POORA JAWAB shuru se aakhir tak sirf saaf **English** me likho (is pehle hisse me ek bhi Hindi shabd mat likho).
  2) Uske baad ek line chhodkar yeh divider aur heading likho:
     ───────────────
     🇮🇳 *हिंदी (Hindi):*
  3) Uske bilkul niche WAHI POORA JAWAB shuru se aakhir tak sirf shuddh aur aasan **Devanagari Hindi** me likho (is Hindi hisse me koi English ya Roman shabd mat milao — "Fee", "Admission", "Present", "Bus", "Menu" ki jagah "शुल्क", "प्रवेश", "उपस्थित", "बस", "विकल्प" likho; sirf ₹ amount, numbers, samay aur URL as-it-is rakh sakte ho).
- Example format:
  ${greetWord}! 🙏
  • Rahul is present in school today.
  • Pending fee is ₹500 (5% discount if paid before the 10th).
  • School will open at 7:30 AM.

  ───────────────
  🇮🇳 *हिंदी (Hindi):*
  • राहुल आज विद्यालय में उपस्थित है।
  • बकाया शुल्क ₹500 है (10 तारीख से पहले जमा करने पर 5% की छूट मिलेगी)।
  • विद्यालय सुबह 7:30 बजे खुलेगा।
- Agar [[ACTION_JSON:...]] tag lagana ho, to wo bilkul aakhir me bina kisi Hindi/English badlav ke as-it-is JSON me likho. Agar __IGNORE_PERSONAL__ bolna ho to sirf __IGNORE_PERSONAL__ likho.\n`;
  }
  if (mode === "HINDI_ONLY") {
    return `\n[OUTPUT FORMAT RULE — HINDI ONLY]: Poora jawab aasan aur vinamra Devanagari Hindi me chhote points me dein (sirf [[ACTION_JSON:...]] tag English JSON me rahega). ${englishGreetingRule}\n`;
  }
  if (mode === "ENGLISH_ONLY") {
    return `\n[OUTPUT FORMAT RULE — ENGLISH ONLY]: Reply in clear, polite, concise English bullet points (keep [[ACTION_JSON:...]] tag unchanged). ${englishGreetingRule}\n`;
  }
  return `\n${englishGreetingRule}\n`;
}

async function generateSmartSchoolReply({ slotId, chatKey, senderPhone10, senderName, senderType, incomingText }) {
  const fallbackReply = buildSmartLocalKeywordFallback(senderPhone10, incomingText, chatKey);

  if (geminiClients.length === 0) {
    return { reply: fallbackReply, needsFollowup: false, queryTag: "AI_FALLBACK", geminiFailed: true };
  }

  const isWhitelistedStaff = senderType === "STAFF";
  let { dynamicContext, parentMatch, isRegisteredParent } = buildSchoolContextBlock(senderPhone10, chatKey);

  // Pre-fetch matching student records into context so Gemini answers in 1 single API call (saving 50% quota!)
  let usedPreFetch = false;
  if (isWhitelistedStaff) {
    const staffClassHint = extractClassTokenFromQuery(incomingText);
    const staffHits = searchStudentsForStaff({ query: incomingText, classHint: staffClassHint });
    if (staffHits.length > 0) {
      usedPreFetch = true;
      dynamicContext += `\n[PRE-FETCHED STAFF STUDENT LOOKUP (${staffHits.length} matches)]:\n${JSON.stringify(staffHits).slice(0, 2600)}\n(Seedha upar diye gaye record se jawab dein — dobara search tool chalane ki zaroorat nahi jab tak koi aur naam na puchha jaye.)\n`;
    }
  } else if (!isRegisteredParent) {
    const recentCombined = [getRecentUserContextText(chatKey, 3, 15 * 60 * 1000), incomingText].filter(Boolean).join("\n");
    if (studentSearchIndex.length === 0) {
      const info = getSchoolInfoVars();
      dynamicContext += `\n[LIVE DIRECTORY SYNC NOTICE]: Bot server par abhi student database sync nahi hua hai (0 records loaded). Agar parent kisi student ka naam, mobile number ya class bhejkar detail/fee poochh raha hai to KABHI ye mat bolna ki "aapka mobile number/student record galat hai ya match nahi hua" — balki vinamrata se batayein ki live student record system abhi sync ho raha hai, aur turant School Office (${info.contact}) ya SCHOOL+ App se jankari lene ko kahein.\n`;
    } else if (hasMatchedStudentNameInText(recentCombined)) {
      usedPreFetch = true;
      dynamicContext += `\n[PRE-FETCHED STUDENT MATCH HINT]: School records me is naam ka student maujood hai, par abhi 3-match verification poora nahi hua hai. Bina verification student/father/fee data mat dikhana; vinamrata se inme se koi 3 jankari maang lein: Child Name, Class, Father Name, Mother Name, DOB, Admission/Reg No, ya Registered Mobile Number. (Fee Slip ya Student Detail poochhne par SIR_ALERT KABHI mat bhejna.)\n`;
    }
  }

  const history = chatHistoryMap.get(chatKey) || [];
  const formattedHistory = history
    .slice(-10)
    .map((h) => `${h.role === "user" ? "User" : "Assistant"}: ${h.text}`)
    .join("\n");

  const hybridDataRule = `\n[1-CALL HYBRID MODE RULE]: Zaroori school data upar pehle se diya hua hai — koshish karo ki 1 hi jawab me seedha poora answer de do. Agar verified parent koi bhi student document / PDF maange (Admission Receipt, Fee Receipt, Fee Demand Slip, ID Card, Marksheet, Bonafide Certificate, Admit Card, ya All Documents), to sirf 1 chhoti confirmation line likh kar aakhir me [[ACTION_JSON:{"type":"SEND_PDF","docType":"ADMISSION_RECEIPT"|"FEE_RECEIPT"|"FEE_DEMAND"|"ID_CARD"|"MARKSHEET"|"BONAFIDE"|"ADMIT_CARD"|"ALL_DOCS"}]] laga do (Bot turant official PDF bhej dega; agar parent ka Admit Card ya Marksheet abhi PUBLISHED na ho to SEND_PDF mat lagao aur saaf bol do ki abhi publish nahi kiya gaya hai). Agar poora Timetable / Bus Routes / Holidays / Teachers / All-Class Fee Chart / Student Card dikhana ho to chhote intro ke baad [[ACTION_JSON:{"type":"APP_DATA","dataType":"TIMETABLE"|"BUS"|"HOLIDAYS"|"TEACHERS"|"FEE_CHART"|"ADDRESS"|"STUDENT_CARD"|"STUDENT_FEE","className":"optional class","query":"optional keyword"}]] laga sakte ho taaki App 100% sahi chart format karke bhej de.`;

  const personalRule =
    !isWhitelistedStaff && liveConfig.replyEveryoneOnlyStopOnCmd === false
      ? `\n[PERSONAL MESSAGE AUTO-PAUSE RULE]: Agar user ka naya message school, admission, fees, slip, student, attendance, homework, result, bus, timing, teacher, leave/chhutti (bimar/shadi/gaav), ya pichhli school baatcheet se BILKUL ALAG koi saaf-suthra personal/private/dost/family baat hai (jaise "kahan ho bhai", "kal milte hain", "ghar aa jao", "personal paisa/udhar", "party/personal kaam"), to vinamrata se likho:\n"Yeh personal message lag raha hai 🙏 *NSTA AI* is chat me 24 ghante ke liye pause kar diya gaya hai — Sir free hote hi khud aapko reply karenge."\nAur jawab ke bilkul aakhir me ek line chhodkar sirf ye tag lagao: [[ACTION_JSON:{"type":"PERSONAL_PAUSE","summary":"1 line summary"}]]\n(DHYAN RAHE: Kisi bhi student ka naam, class, mobile number, fee, admission, leave message, YA ajeeb/galat spelling/samajh me na aane wale random shabdon (jaise "asdfg", "xyz", adhura/bematlab text) par PERSONAL_PAUSE KABHI mat lagana! Agar message bilkul samajh me na aaye ya galat meaning ho, to bina AI pause kiye pyaar se likho: "Kripya apna sawal thoda saaf likhein — jaise Admission, Fee, Attendance, Bus ya Sir se baat — ya Main Menu dekhne ke liye *0* bhejein.")`
      : `\n[REPLY EVERYONE RULE]: Har contact ko vinamra aur sahi jawab do (school sawal ho to poori jankari do, aur samanya ya vyaktigat baat par vinamrata se kaho ki aap apna sandesh chhod dein, free hote hi Sir khud dekhenge). KABHI AI ko khud se pause mat karo — AI sirf tab rukega jab user khud *"Stop AI"*, *"AI band"*, ya *"Sir se baat"* likhe. Personal/private baaton par SIR_ALERT ya COMPLAINT kabhi mat lagao.`;

  const actionInstruction =
    liveConfig.enableAiActions !== false
      ? `\n[2-WAY ACTION TAGGING RULE]: Agar user (1) chhutti / leave maang raha hai, ya (2) Gate Pass / Early Pickup maang raha hai, ya (3) koi shikayat/complaint kar raha hai, ya (4) naye admission enquiry ke liye apna/bachche ka naam, class, gaon ya phone number de raha hai, ya (5) document/number correction ya Admin/Principal Sir ka koi khaas personal faisla zaroori hai (NOTE: Normal Fee Slip ya Student Detail ke liye SIR_ALERT KABHI mat bhejna!), to apne normal WhatsApp jawab ke bilkul aakhir me ek line chhodkar sirf ek JSON tag likho:\n[[ACTION_JSON:{"type":"LEAVE_APPLY"|"GATE_PASS"|"COMPLAINT"|"SIR_ALERT"|"NEW_LEAD","studentName":"child ka naam ya 'ALL'","className":"optional class","village":"optional gaon","reasonType":"SICKNESS"|"WEDDING"|"TRAVEL"|"URGENT_WORK"|"OTHER","fromDate":"YYYY-MM-DD","toDate":"YYYY-MM-DD","reason":"short reason","summary":"1 line Hindi/Hinglish summary for Sir"}]]\n(Samanya sawalon par ye tag MAT lagana.)${hybridDataRule}${personalRule}`
      : `${hybridDataRule}${personalRule}`;

  const langFormatRule = buildLanguageFormatInstruction();
  const finalPrompt = `${dynamicContext}${langFormatRule}${actionInstruction}${
    formattedHistory ? `\nPichhli Baatcheet (Recent Chat History):\n${formattedHistory}\n` : ""
  }\nNaya WhatsApp Message: "${incomingText}"`;

  try {
    const tools = usedPreFetch ? undefined : [{ functionDeclarations: [SCHOOL_SEARCH_TOOL_DECLARATION] }];
    let contents = [{ role: "user", parts: [{ text: finalPrompt }] }];
    let response = await generateContentWithRotation({
      contents,
      systemInstruction: liveConfig.systemPrompt,
      temperature: 0.4,
      maxOutputTokens: 1800,
      tools,
    });

    // Execute live App Search tool calls only if Gemini specifically requests additional search
    for (let round = 0; round < 2; round += 1) {
      const fnCalls = Array.isArray(response?.functionCalls) ? response.functionCalls : [];
      if (fnCalls.length === 0) break;

      const modelContent = response?.candidates?.[0]?.content;
      if (!modelContent) break;

      const toolResponses = fnCalls.map((fc) => {
        const output =
          fc?.name === "search_school_app_data"
            ? executeSchoolSearchTool({
                args: fc.args || {},
                slotId,
                chatKey,
                senderPhone10,
                senderName,
                isWhitelistedStaff,
                isRegisteredParent: resolveParentContext(chatKey, senderPhone10).isRegisteredParent,
                parentMatch: resolveParentContext(chatKey, senderPhone10).parentMatch,
                incomingText,
              })
            : { ok: false, error: `Unknown tool: ${fc?.name || ""}` };
        recordDebugEvent(slotId, "AI_TOOL_SEARCH", {
          category: String(fc?.args?.category || "all"),
          query: String(fc?.args?.query || "").slice(0, 40),
        });
        return {
          functionResponse: {
            name: fc.name,
            response: output,
          },
        };
      });

      contents = [...contents, modelContent, { role: "user", parts: toolResponses }];
      response = await generateContentWithRotation({
        contents,
        systemInstruction: liveConfig.systemPrompt,
        temperature: 0.4,
        maxOutputTokens: 1800,
        tools,
      });
    }

    const rawReplyText = String(response?.text || "").trim();
    if (!rawReplyText) return { reply: fallbackReply, needsFollowup: false, queryTag: "AI_FALLBACK", geminiFailed: true };

    const latestCtx = resolveParentContext(chatKey, senderPhone10);
    const activeParentForTag = latestCtx.parentMatch || parentMatch;
    const isParentForTag = latestCtx.isRegisteredParent || isRegisteredParent;
    let {
      cleanReply,
      actionExecuted,
      queryTag,
      requestPdfSlip,
      requestPdfDocType,
      pdfParentMatch,
    } = await parseAndExecuteActionTag({
      slotId,
      chatKey,
      rawReplyText,
      senderPhone10,
      senderName,
      senderType,
      parentMatch: activeParentForTag,
      isRegisteredParent: isParentForTag,
      incomingText,
    });

    if (queryTag === "PERSONAL_PAUSED") {
      return { reply: "", needsFollowup: false, queryTag: "PERSONAL_PAUSED", requestPdfSlip: false, geminiFailed: false };
    }

    // Anti-hallucination guard: if Gemini claims "bhej raha hu / sending PDF" without emitting SEND_PDF tag
    const replyPromisesPdf =
      /(?:bhej\s*rah[aei]|bhej\s*diy[aei]|bhej\s*dunga|bhej\s*de\s*rah|send\s*kar\s*rah|sending|attach(?:ed)?\s*(?:hai|kar))/i.test(
        cleanReply
      ) &&
      /(?:pdf|slip|receipt|rasid|raseed|rashid|id\s*card|admit\s*card|marksheet|bonafide|certificate|document|docoment)/i.test(
        `${cleanReply} ${incomingText}`
      );
    if (!requestPdfSlip && replyPromisesPdf) {
      if (isParentForTag && activeParentForTag) {
        requestPdfSlip = true;
        requestPdfDocType = detectRequestedDocumentType(`${incomingText} ${cleanReply}`);
        pdfParentMatch = activeParentForTag;
      } else if (senderType === "STAFF") {
        const staffHits = searchStudentsForStaff({ query: incomingText });
        if (staffHits.length > 0) {
          requestPdfSlip = true;
          requestPdfDocType = detectRequestedDocumentType(`${incomingText} ${cleanReply}`);
          pdfParentMatch = { parentName: staffHits[0].fatherName || senderName || "Staff", students: [staffHits[0]] };
        }
      }
      if (!requestPdfSlip) {
        const info = getSchoolInfoVars();
        cleanReply =
          `${getIstGreeting()}! 🙏 *${info.schoolName}*\n\n` +
          `Official PDF / Fee Slip bhejne ke liye kripya *Bachche ka Naam + Class* ke saath *Registered Mobile Number* ya *Father Name* bhejein, taaki verify karke turant PDF bheja ja sake.`;
      }
    }

    const finalReply = cleanReply || (requestPdfSlip ? "" : fallbackReply);
    const nowAt = Date.now();
    const updatedHistory = [
      ...history,
      { role: "user", text: incomingText, at: nowAt },
      ...(finalReply ? [{ role: "bot", text: finalReply, at: nowAt }] : []),
    ].slice(-10);
    chatHistoryMap.set(chatKey, updatedHistory);

    return {
      reply: finalReply,
      needsFollowup: actionExecuted,
      queryTag: queryTag || "AI",
      requestPdfSlip: Boolean(requestPdfSlip),
      requestPdfDocType: requestPdfDocType || "",
      pdfParentMatch: pdfParentMatch || null,
      geminiFailed: false,
    };
  } catch (err) {
    console.warn(`[Slot ${slotId}] Gemini text reply fallback:`, err?.message || err);
    recordDebugEvent(slotId, "GEMINI_ERROR", { error: String(err?.message || err).slice(0, 120) });
    return { reply: fallbackReply, needsFollowup: false, queryTag: "AI_FALLBACK", geminiFailed: true };
  }
}

async function generateImageVisionReply({
  slotId,
  chatKey,
  senderPhone10,
  senderName,
  senderType,
  imageBuffer,
  mimeType,
  caption,
  allowGeneralPhotoExplain = false,
}) {
  if (geminiClients.length === 0 || !imageBuffer || imageBuffer.length === 0) {
    return { intent: "NONE", summary: "", reply: "" };
  }
  const { dynamicContext, parentMatch, isRegisteredParent } = buildSchoolContextBlock(senderPhone10, chatKey);
  const cleanMime = String(mimeType || "image/jpeg").split(";")[0].trim() || "image/jpeg";
  const isPersonalSafe = liveConfig.replyMode === "SMART_PERSONAL_SAFE";
  const isAdminSlot = Number(slotId) === getAdminSlotId() && liveConfig.adminPersonalAssistantEnabled !== false;
  const canExplainGeneral = Boolean(allowGeneralPhotoExplain || isAdminSlot);

  const replyRuleText = canExplainGeneral
    ? `Agar ye UPI/Fee payment screenshot hai to dhanyawad ke saath confirm karein ki note kar liya gaya hai aur sir ke confirm karte hi official fee receipt bhej di jayegi; agar ye Admission Form / School App screenshot / Fee Card hai to saaf jawab likhein (KABHI 'SIR ALERT bheja gaya hai' mat likhein); agar ye book/notebook/worksheet/question-paper ki photo hai to photo me se question padh kar step-by-step aasaan bhasha me poora hal (solution + final answer) likhein; agar user ne photo ke saath caption me pucha hai ya ye kisi general chiz/document/product/jagah/screenshot/bill/notice ki photo hai to image ko gaur se dekh kar saaf aur useful tarike se batayein ki yeh photo kis chiz ki hai, isme kya likha/dikh raha hai aur kaisi hai; SIRF tab __IGNORE_PERSONAL__ likhein jab bina kisi sawal/caption ke sirf koi Good Morning/festival/meme/family greeting forward ho.`
    : isPersonalSafe
      ? "Agar ye UPI/Fee payment screenshot hai to dhanyawad ke saath confirm karein ki note kar liya gaya hai, sir ke online aate hi confirm karke payment approve kar diya jayega aur NSTA AI ke jariye official fee receipt bhej di jayegi; agar ye Admission Form / School App screenshot / Fee Card hai to saaf jawab likhein (KABHI ye mat likhein ki 'SIR ALERT bheja gaya hai'); agar ye book/notebook/worksheet/question-paper ki photo hai ya koi student question solve karne ko bole (jaise '14 number' ya Q.14) to photo me us exact question number ko dhoondh kar step-by-step aasaan bhasha me poora hal (solution + final answer) likhein — aur agar photo dhundhli ya kati hui ho to us question ki saaf photo bhejne ko kahein; agar bilkul personal/festival/meme/family photo hai to sirf __IGNORE_PERSONAL__ likhein"
      : "Agar UPI screenshot hai to confirm karein ki note kar liya gaya hai; agar Admission Form / App screenshot / school document hai to helpful jawab likhein (bina SIR ALERT likhe); agar book/notebook/worksheet/question-paper ki photo hai (jaise koi question number solve karne ko bole) to photo me us question ko padh kar step-by-step poora hal (solution + final answer) likhein ya photo saaf na ho to saaf photo maangein";

  const instructionPrompt = `${dynamicContext}${buildLanguageFormatInstruction()}
User ne WhatsApp par ek PHOTO / SCREENSHOT bheja hai.${caption ? ` Caption: "${caption}"` : ""}
Dhyaan se image dekho aur bilkul isi format me jawab do:
INTENT: <PAYMENT_PROOF | QUESTION | PERSONAL_IGNORE>
AMOUNT: <sirf number agar fee payment screenshot hai, varna 0>
UTR: <UPI Ref / UTR / Transaction ID agar dikhe, varna NONE>
APP: <PhonePe / GPay / Paytm / BHIM / Bank / UPI>
PAID_TIME: <date aur time jo receipt par dikhe, varna NONE>
CONFIDENCE: <HIGH | MEDIUM | LOW>
STUDENT_HINT: <caption ya image me koi bachche ka naam/class ho to likhein, varna NONE>
STUDENT_NAME: <image me likha Student ka poora naam agar dikhe, varna NONE>
CLASS_NAME: <image me likhi Class agar dikhe jaise Nursery/LKG/Class 3, varna NONE>
FATHER_NAME: <image me likha Father Name agar dikhe, varna NONE>
MOTHER_NAME: <image me likha Mother Name agar dikhe, varna NONE>
DOB: <image me likhi Date of Birth agar dikhe, varna NONE>
ADM_NO: <image me likha Admission / Registration / Application No jaise LIFE-2026-00374 agar dikhe, varna NONE>
MOBILE: <image me likhe Mobile numbers comma-separated agar dikhe, varna NONE>
SUMMARY: <1 line Hindi/Hinglish saar>
REPLY: <${replyRuleText}>`;

  try {
    const response = await generateContentWithRotation({
      contents: [
        {
          inlineData: {
            mimeType: cleanMime,
            data: imageBuffer.toString("base64"),
          },
        },
        { text: instructionPrompt },
      ],
      systemInstruction: liveConfig.systemPrompt,
      temperature: 0.25,
      maxOutputTokens: 2000,
    });

    const raw = String(response?.text || "").trim();
    const grab = (key) => {
      const m = raw.match(new RegExp(`${key}:\\s*([^\\n]+)`, "i"));
      return m ? m[1].trim() : "";
    };
    const cleanOcrField = (val) => (!val || /^(none|n\/a|na|null|-)$/i.test(val.trim()) ? "" : val.trim());
    const repMatch = raw.match(/REPLY:\s*([\s\S]*)$/i);

    const intent = grab("INTENT").toUpperCase();
    const amountNum = Number(String(grab("AMOUNT") || "0").replace(/[^\d.]/g, "")) || 0;
    const rawUtr = grab("UTR");
    const utrNumber =
      rawUtr && rawUtr.toUpperCase() !== "NONE"
        ? rawUtr.replace(/\s+/g, "").toUpperCase()
        : "";
    const paymentApp = grab("APP") || "UPI";
    const paidTime = grab("PAID_TIME");
    const aiConfidence = grab("CONFIDENCE").toUpperCase() || "MEDIUM";
    const studentHint = grab("STUDENT_HINT");
    const ocrStudentName = cleanOcrField(grab("STUDENT_NAME"));
    const ocrClassName = cleanOcrField(grab("CLASS_NAME"));
    const ocrFatherName = cleanOcrField(grab("FATHER_NAME"));
    const ocrMotherName = cleanOcrField(grab("MOTHER_NAME"));
    const ocrDob = cleanOcrField(grab("DOB"));
    const ocrAdmNo = cleanOcrField(grab("ADM_NO"));
    const ocrMobile = cleanOcrField(grab("MOBILE"));
    const summary = grab("SUMMARY") || caption || "WhatsApp Photo";
    let reply = (repMatch?.[1] || "").trim();

    if (intent === "PERSONAL_IGNORE" || reply.includes("__IGNORE_PERSONAL__")) {
      return { intent: "PERSONAL_IGNORE", summary, reply: "" };
    }

    // Auto 3-Match Verification via Vision OCR (Admission Form / App Search Screenshot / Fee Card)
    let ocrVerifiedParent = null;
    let ocrJustVerified = false;
    let autoSendFeePdf = false;
    if (intent !== "PAYMENT_PROOF" && senderType !== "STAFF") {
      const ocrCombinedText = [
        caption,
        ocrStudentName ? `Student Name: ${ocrStudentName}` : "",
        ocrClassName ? `Class: ${ocrClassName}` : "",
        ocrFatherName ? `Father Name: ${ocrFatherName}` : "",
        ocrMotherName ? `Mother Name: ${ocrMotherName}` : "",
        ocrDob ? `DOB: ${ocrDob}` : "",
        ocrAdmNo ? `Admission No: ${ocrAdmNo}` : "",
        ocrMobile ? `Mobile: ${ocrMobile}` : "",
        cleanOcrField(studentHint),
        summary,
      ]
        .filter(Boolean)
        .join("\n");

      const freshSession = !isRegisteredParent
        ? trySilentVerifyFromCombinedText({
            slotId,
            chatKey,
            senderPhone10,
            senderName,
            incomingText: ocrCombinedText,
          })
        : null;
      const activeParent = freshSession || (isRegisteredParent ? parentMatch : null);
      if (activeParent && Array.isArray(activeParent.students) && activeParent.students.length > 0) {
        ocrVerifiedParent = activeParent;
        ocrJustVerified = Boolean(freshSession);
        const capPlusSum = `${caption || ""} ${summary || ""}`.toLowerCase();
        autoSendFeePdf =
          ocrJustVerified ||
          /\b(fee|fees|slip|fee\s*slip|demand\s*slip|feeslip|rasid|receipt|dues|baki|admission\s*form|form|screenshot)\b/i.test(
            capPlusSum
          );
      }
    }

    if (intent === "PAYMENT_PROOF") {
      const kids = isRegisteredParent && Array.isArray(parentMatch?.students) ? parentMatch.students : [];
      const explicitMatch =
        studentHint && studentHint.toUpperCase() !== "NONE" && studentHint.toUpperCase() !== "ALL"
          ? kids.find((k) => String(k.name || "").toLowerCase().includes(studentHint.toLowerCase()))
          : null;
      const isCombinedFamilyProof = !explicitMatch && kids.length > 1;
      const matchedStudent = explicitMatch || kids[0] || null;
      const thumbDataUrl =
        imageBuffer.length <= 220 * 1024
          ? `data:${cleanMime};base64,${imageBuffer.toString("base64")}`
          : "";
      const displayStudentName = isCombinedFamilyProof
        ? kids.map((k) => k.name).join(" + ")
        : matchedStudent?.name || "";
      const displayClassName = isCombinedFamilyProof
        ? kids.map((k) => k.className).join(" / ")
        : matchedStudent?.className || "";

      // Push directly into Pending UPI Approvals Desk (schools/${SCHOOL_ID}/upi_proofs) with strict UTR & hash dedupe
      let upiDeskStatus = "SKIPPED";
      if (supabase && SCHOOL_ID && matchedStudent) {
        try {
          const screenshotHash = crypto.createHash("sha256").update(imageBuffer).digest("hex").slice(0, 32);
          const { data: existingProofRows } = await supabase
            .from("kv_documents")
            .select("data")
            .eq("collection_path", `schools/${SCHOOL_ID}/upi_proofs`)
            .limit(300);
          const existingProofs = Array.isArray(existingProofRows)
            ? existingProofRows.map((r) => r?.data).filter(Boolean)
            : [];

          const dupUtr =
            utrNumber.length >= 6
              ? existingProofs.find(
                  (p) =>
                    (p.status === "PENDING" || p.status === "APPROVED") &&
                    String(p.utrNumber || "").trim().toUpperCase().replace(/\s+/g, "") === utrNumber
                )
              : null;
          const dupHash = existingProofs.find(
            (p) =>
              (p.status === "PENDING" || p.status === "APPROVED") &&
              String(p.screenshotHash || "").trim() === screenshotHash
          );

          if (dupUtr || dupHash) {
            upiDeskStatus = "DUPLICATE";
            const matchedDup = dupUtr || dupHash;
            reply =
              `ℹ️ Yeh UPI payment screenshot${utrNumber ? ` (UTR: *${utrNumber}*)` : ""} pehle se *${matchedDup.studentName || displayStudentName}* ke liye darj hai (${matchedDup.status}).\n` +
              `Kripya naya payment karne par hi naya screenshot bhejein.`;
          } else {
            const proofId = `wa_upi_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            let finalShotUrl = thumbDataUrl;
            try {
              const ext = cleanMime.includes("png") ? "png" : "jpg";
              const stPath = `upi_proofs/${SCHOOL_ID}/${proofId}.${ext}`;
              const { error: upErr } = await supabase.storage
                .from("whatsapp-slips")
                .upload(stPath, imageBuffer, { contentType: cleanMime, upsert: true });
              if (!upErr) {
                const { data: pubData } = supabase.storage.from("whatsapp-slips").getPublicUrl(stPath);
                if (pubData?.publicUrl) finalShotUrl = pubData.publicUrl;
              }
            } catch {}

            const monthKey = matchedStudent.feeMonth || getIstDateStr(0).slice(0, 7);
            const monthLabel = new Date(`${monthKey}-01T00:00:00`).toLocaleDateString("en-IN", {
              month: "short",
              year: "numeric",
            });
            const billedTotal = isCombinedFamilyProof
              ? kids.reduce((s, k) => s + Math.max(0, Number(k.pendingDueAmount || 0)), 0)
              : Math.max(0, Number(matchedStudent.pendingDueAmount || amountNum || 0));
            const nowIso = new Date().toISOString();
            const proofRecord = {
              id: proofId,
              schoolId: SCHOOL_ID,
              studentId: matchedStudent.id,
              studentName: displayStudentName || matchedStudent.name || "Student",
              fatherName: matchedStudent.fatherName || "",
              classId: matchedStudent.classId || "",
              className: displayClassName || "",
              rollNo: matchedStudent.rollNo || "",
              phone: senderPhone10 || "",
              month: monthKey,
              monthLabel,
              amount: amountNum > 0 ? amountNum : billedTotal,
              billedAmount: billedTotal,
              paidTime: paidTime && paidTime.toUpperCase() !== "NONE" ? paidTime : "",
              utrNumber,
              screenshotUrl: finalShotUrl,
              screenshotHash,
              note:
                amountNum > 0 || utrNumber
                  ? `WhatsApp AI Auto-Read (${paymentApp}, ${aiConfidence})${caption ? ` — "${caption.slice(0, 80)}"` : ""}`
                  : `WhatsApp Blurry/Manual Verify Screenshot (${paymentApp})${caption ? ` — "${caption.slice(0, 80)}"` : ""}`,
              status: "PENDING",
              source: "whatsapp_bot_ai",
              paymentApp,
              aiConfidence: amountNum === 0 && !utrNumber ? "LOW" : aiConfidence,
              ...(isCombinedFamilyProof
                ? {
                    isFamilyCombined: true,
                    familyAllocations: kids
                      .filter((k) => Number(k.pendingDueAmount || 0) > 0 || kids.length > 0)
                      .map((k) => ({
                        studentId: k.id,
                        studentName: k.name,
                        classId: k.classId || "",
                        className: k.className || "",
                        rollNo: k.rollNo || "",
                        month: k.feeMonth || monthKey,
                        monthLabel,
                        billedAmount: Math.max(0, Number(k.pendingDueAmount || 0)),
                      })),
                  }
                : {}),
              submittedAt: nowIso,
              createdAt: nowIso,
            };

            await supabase.from("kv_documents").upsert(
              {
                path: `schools/${SCHOOL_ID}/upi_proofs/${proofId}`,
                collection_path: `schools/${SCHOOL_ID}/upi_proofs`,
                doc_id: proofId,
                school_id: SCHOOL_ID,
                data: proofRecord,
                updated_at: nowIso,
              },
              { onConflict: "path" }
            );
            upiDeskStatus = "SAVED";
            recordDebugEvent(slotId, "WA_UPI_PROOF_CREATED", {
              proofId,
              amount: proofRecord.amount,
              utr: utrNumber || "NONE",
            });
          }
        } catch (upiErr) {
          console.warn("[Bot] Auto UPI Proof save warning:", upiErr?.message || upiErr);
        }
      }

      if (upiDeskStatus !== "DUPLICATE") {
        const schoolVars = getSchoolInfoVars();
        const hasReadableDetails = amountNum > 0 || utrNumber.length >= 6;
        const detailsLines = [];
        if (displayStudentName) {
          detailsLines.push(`• Student: *${displayStudentName}*${displayClassName ? ` (${displayClassName})` : ""}`);
        }
        if (amountNum > 0) {
          detailsLines.push(`• Amount: *₹${amountNum.toLocaleString("en-IN")}* (${paymentApp})`);
        }
        if (utrNumber) {
          detailsLines.push(`• UTR / Ref No: *${utrNumber}*`);
        }
        if (paidTime && paidTime.toUpperCase() !== "NONE") {
          detailsLines.push(`• Time: ${paidTime}`);
        }
        const unregisteredHint = !matchedStudent
          ? `\n\n📌 _Agar aapne kisi doosre number se screenshot bheja hai, toh kripya bachche ka naam aur class bhi likh dein taaki Sir jaldi confirm kar sakein._`
          : "";

        if (hasReadableDetails) {
          reply =
            `*Payment Screenshot Received ✅*\n\n` +
            `Aapka payment screenshot note kar liya gaya hai.\n` +
            `${detailsLines.join("\n")}\n\n` +
            `Sir online aate hi ise bank statement se verify karke confirm karenge. Fee payment approve hote hi aapki official *Fee Receipt* yahi WhatsApp par *NSTA AI* ke zariye bhej di jayegi. Dhanyawad! 🙏${unregisteredHint}\n\n` +
            `— *${schoolVars.schoolName}*`;
        } else {
          reply =
            `*Payment Screenshot Received ✅*\n\n` +
            `Aapka payment screenshot note kar liya gaya hai.${displayStudentName ? `\n• Student: *${displayStudentName}*${displayClassName ? ` (${displayClassName})` : ""}` : ""}\n` +
            `Sir online aate hi ise check karke approve karenge aur aapko official *Fee Receipt* yahi WhatsApp par *NSTA AI* ke zariye bhej di jayegi. Dhanyawad! 🙏${unregisteredHint}\n\n` +
            `— *${schoolVars.schoolName}*`;
        }

        await recordBotAction({
          slotId,
          type: "UPI_PAYMENT",
          phone: senderPhone10 || "Unknown",
          senderName: parentMatch?.parentName || senderName || "Parent",
          ...(matchedStudent
            ? {
                studentId: matchedStudent.id,
                studentName: displayStudentName,
                classId: matchedStudent.classId || "",
                className: displayClassName,
                rollNo: matchedStudent.rollNo || "",
                fatherName: matchedStudent.fatherName || "",
              }
            : {}),
          amount: amountNum,
          utrNumber,
          paidTime: paidTime && paidTime.toUpperCase() !== "NONE" ? paidTime : "",
          paymentApp,
          ...(thumbDataUrl ? { screenshotBase64: thumbDataUrl } : {}),
          summary: `₹${amountNum} (${paymentApp}${utrNumber ? `, UTR: ${utrNumber}` : ""})${
            displayStudentName ? ` — ${displayStudentName} (${displayClassName})` : ""
          }${upiDeskStatus === "SAVED" ? " • [UPI Verify Desk Me Bheja]" : ""}`,
        });

        await sendSirEscalationAlert({
          slotId,
          fromPhone10: senderPhone10,
          senderName: parentMatch?.parentName || senderName || "Parent",
          senderType,
          title: isCombinedFamilyProof ? `Combined Family Fee Screenshot (${kids.length} Kids)` : "Fee Payment Screenshot",
          summary: `₹${amountNum} via ${paymentApp}${utrNumber ? ` (UTR: ${utrNumber})` : ""}${
            displayStudentName ? ` — ${displayStudentName} (${displayClassName})` : ""
          }. UPI Verify Desk me 1-click approve karein.`,
          visitorChatKey: chatKey,
          requireConfirmation: true,
        });
      }
    }

    if (reply && !autoSendFeePdf) {
      recordChatHistoryTurn(chatKey, `[Photo]: ${summary}`, reply);
    }

    return {
      intent,
      summary,
      reply,
      verifiedParent: ocrVerifiedParent,
      justVerified: ocrJustVerified,
      autoSendFeePdf,
    };
  } catch (err) {
    console.warn(`[Slot ${slotId}] Gemini vision warning:`, err?.message || err);
    recordDebugEvent(slotId, "GEMINI_VISION_ERROR", { error: String(err?.message || err).slice(0, 120) });
    return { intent: "ERROR", summary: "", reply: "" };
  }
}

async function generateVoiceNoteReply({ slotId, chatKey, senderPhone10, senderName, senderType, audioBuffer, mimeType }) {
  if (geminiClients.length === 0 || !audioBuffer || audioBuffer.length === 0) {
    return {
      transcript: "Voice Note",
      reply: "Kripya apna sawal text me likh kar bhejein ya options ke liye *0* bhejein.",
      needsFollowup: false,
    };
  }

  const { dynamicContext, parentMatch, isRegisteredParent } = buildSchoolContextBlock(senderPhone10, chatKey);
  const cleanMime = String(mimeType || "audio/ogg").split(";")[0].trim() || "audio/ogg";
  const isPersonalSafe = liveConfig.replyMode === "SMART_PERSONAL_SAFE";

  const actionVoiceRule =
    liveConfig.enableAiActions !== false
      ? ` Agar voice note me chhutti/leave, gate pass ya complaint hai to REPLY ke bilkul aakhir me [[ACTION_JSON:{"type":"LEAVE_APPLY"|"GATE_PASS"|"COMPLAINT"|"SIR_ALERT","studentName":"...","reasonType":"SICKNESS"|"WEDDING"|"TRAVEL"|"URGENT_WORK"|"OTHER","fromDate":"YYYY-MM-DD","toDate":"YYYY-MM-DD","reason":"...","summary":"..."}]] lagao.`
      : "";

  const instructionPrompt = `${dynamicContext}${buildLanguageFormatInstruction()}
User ne WhatsApp par ek Voice Note (Hindi, Bhojpuri, Hinglish ya English) bheja hai. Audio ko dhyaan se suno aur niche bilkul isi format me jawab do:
SUMMARY: <User ne voice note me kya kaha uska 1 line Hindi/Hinglish saar>
REPLY: <${
    isPersonalSafe
      ? "Agar ye audio school/admission/fees/attendance/homework/bus/chhutti/sir se baat se juda hai to vinamrata se sahi chhota jawab likho; agar bilkul friend/personal/family baat hai to sirf __IGNORE_PERSONAL__ likho"
      : "User ke sawal ka vinamrata se chhota aur sahi jawab likho"
  }>${actionVoiceRule}`;

  try {
    const response = await generateContentWithRotation({
      contents: [
        {
          inlineData: {
            mimeType: cleanMime,
            data: audioBuffer.toString("base64"),
          },
        },
        { text: instructionPrompt },
      ],
      systemInstruction: liveConfig.systemPrompt,
      temperature: 0.3,
      maxOutputTokens: 1200,
    });

    const raw = String(response?.text || "").trim();
    const sumMatch = raw.match(/SUMMARY:\s*([\s\S]*?)(?:\nREPLY:|$)/i);
    const repMatch = raw.match(/REPLY:\s*([\s\S]*)$/i);

    const transcript = (sumMatch?.[1] || "Voice Note").trim();
    const rawReply = (repMatch?.[1] || raw).trim();
    if (rawReply.includes("__IGNORE_PERSONAL__")) {
      return { transcript, reply: "", needsFollowup: false };
    }

    const { cleanReply, actionExecuted } = await parseAndExecuteActionTag({
      slotId,
      chatKey,
      rawReplyText: rawReply,
      senderPhone10,
      senderName,
      senderType,
      parentMatch,
      isRegisteredParent,
    });

    const reply = cleanReply || rawReply;
    recordChatHistoryTurn(chatKey, `[Voice]: ${transcript}`, reply);

    return { transcript, reply, needsFollowup: actionExecuted };
  } catch (err) {
    console.warn(`[Slot ${slotId}] Gemini voice fallback:`, err?.message || err);
    recordDebugEvent(slotId, "GEMINI_VOICE_ERROR", { error: String(err?.message || err).slice(0, 120) });
    return {
      transcript: "Voice Note",
      reply: "Aapka voice note mila! Kripya apna sawal chhote text me likhein ya options ke liye *0* bhejein.",
      needsFollowup: false,
    };
  }
}

// ── MISSED CALL & UNLINKED CALLER WARM AI REPLY ENGINE ─────────────────────────
async function sendMissedCallWarmReply({
  sock,
  slotId,
  callerJid = "",
  callerPhone10 = "",
  callerName = "",
  source = "WHATSAPP_CALL",
  force = false,
}) {
  const cleanPhone10 =
    callerPhone10 && normalizePhone10(callerPhone10).length === 10
      ? normalizePhone10(callerPhone10)
      : extractRealPhone10FromJidOrPn(callerJid);
  const cleanLidJid = normalizeLidJid(callerJid);

  if ((!cleanPhone10 || cleanPhone10.length !== 10) && !cleanLidJid) {
    recordDebugEvent(slotId, "MISSED_CALL_SKIPPED", { source, reason: "invalid_phone", callerJid });
    return { sent: false, reason: "invalid_phone" };
  }

  const st = slotStates[slotId];
  const ownPhone10 = normalizePhone10(st?.connectedPhone || "");
  const ownLidJid = normalizeLidJid(sock?.user?.lid || "");
  if ((ownPhone10 && cleanPhone10 && cleanPhone10 === ownPhone10) || (ownLidJid && cleanLidJid && cleanLidJid === ownLidJid)) {
    recordDebugEvent(slotId, "MISSED_CALL_SKIPPED", { source, reason: "self_call", phone: cleanPhone10 || cleanLidJid });
    return { sent: false, reason: "self_call" };
  }
  if (cleanPhone10 && (getIgnoreSet().has(cleanPhone10) || getStaffSet().has(cleanPhone10) || getAllBotSlotPhonesSet().has(cleanPhone10))) {
    recordDebugEvent(slotId, "MISSED_CALL_SKIPPED", { source, reason: "ignored_or_staff", phone: cleanPhone10 });
    return { sent: false, reason: "ignored_or_staff" };
  }

  const slotCfg = liveConfig.slots?.[slotId];
  if (!liveConfig.enabled || (slotCfg && slotCfg.enabled === false)) {
    recordDebugEvent(slotId, "MISSED_CALL_SKIPPED", { source, reason: "bot_disabled", phone: cleanPhone10 || cleanLidJid });
    return { sent: false, reason: "bot_disabled" };
  }

  const chatKey = cleanPhone10 ? `${slotId}:pn:${cleanPhone10}` : `${slotId}:${cleanLidJid}`;
  const lidChatKey = cleanLidJid ? `${slotId}:${cleanLidJid}` : "";
  const pausedUntil = Math.max(
    humanPausedUntil.get(chatKey) || 0,
    lidChatKey ? humanPausedUntil.get(lidChatKey) || 0 : 0
  );
  if (!force && Date.now() < pausedUntil) {
    recordDebugEvent(slotId, "MISSED_CALL_SKIPPED", { source, reason: "human_paused", phone: cleanPhone10 || cleanLidJid });
    return { sent: false, reason: "human_paused" };
  }

  const targetIdentityKey = cleanPhone10 || cleanLidJid;
  const cooldownKey = `${source}:${targetIdentityKey}`;
  const cooldownMs = source === "WHATSAPP_CALL" ? 15 * 60 * 1000 : 4 * 60 * 60 * 1000;
  const lastSentAt = missedCallCooldownMap.get(cooldownKey) || 0;
  if (!force && Date.now() - lastSentAt < cooldownMs) {
    recordDebugEvent(slotId, "MISSED_CALL_SKIPPED", { source, reason: "cooldown", phone: targetIdentityKey });
    return { sent: false, reason: "cooldown" };
  }

  let targetJid =
    callerJid && !String(callerJid).endsWith("@lid") && !String(callerJid).endsWith("@g.us") && !String(callerJid).endsWith("@broadcast")
      ? String(callerJid).replace(/:\d+@/i, "@")
      : cleanPhone10
        ? `91${cleanPhone10}@s.whatsapp.net`
        : cleanLidJid;

  if (source === "PHONE_MISSED_CALL" && cleanPhone10 && typeof sock?.onWhatsApp === "function") {
    try {
      const checkRes = await sock.onWhatsApp(`91${cleanPhone10}`);
      const firstHit = Array.isArray(checkRes) ? checkRes[0] : null;
      if (!firstHit?.exists) {
        recordDebugEvent(slotId, "MISSED_CALL_SKIPPED", { source, reason: "not_on_whatsapp", phone: cleanPhone10 });
        return { sent: false, reason: "not_on_whatsapp" };
      }
      if (firstHit.jid) targetJid = firstHit.jid;
    } catch {}
  }

  const { parentMatch, isRegisteredParent } = cleanPhone10
    ? resolveParentContext(chatKey, cleanPhone10)
    : { parentMatch: null, isRegisteredParent: false };
  const info = getSchoolInfoVars();
  const greet = getIstGreeting();
  const sirStatusNote = getActiveSirStatusNote();
  const statusLine = sirStatusNote ? `\n_(${sirStatusNote})_` : "";

  let warmText = "";
  const warmMode = String(liveConfig.replyLanguageMode || "BILINGUAL_PAIRED").toUpperCase();
  const isPairedWarm = warmMode === "BILINGUAL_PAIRED";
  const isInlineWarm = warmMode === "BILINGUAL_INLINE";

  if (isRegisteredParent && parentMatch) {
    const kidsLabel = (parentMatch.students || [])
      .slice(0, 3)
      .map((s) => `${s.name} (${s.className})`)
      .join(", ");
    const pName = parentMatch.parentName || callerName || "Parent";
    if (isPairedWarm) {
      warmText =
        `${greet} *${pName}* Ji! 🙏 (*${info.schoolName}*)\n` +
        `• You called just now — Sir is currently taking a class or busy.${statusLine}\n` +
        `• Please write your important message here, and I will share it with Sir.\n` +
        `• Ask here for *${kidsLabel || "your child"}*'s fee receipt, attendance, or homework — I will help right away! 😊\n\n` +
        `───────────────\n` +
        `🇮🇳 *हिंदी (Hindi):*\n` +
        `• आपने अभी कॉल किया था — सर अभी कक्षा ले रहे हैं या व्यस्त हैं।\n` +
        `• कृपया अपना ज़रूरी संदेश यहीं लिखें, मैं सर तक पहुँचा दूँगा।\n` +
        `• *${kidsLabel || "अपने बच्चे"}* की शुल्क रसीद, उपस्थिति या गृहकार्य के बारे में यहीं पूछें — मैं तुरंत सहायता करूँगा! 😊`;
    } else if (isInlineWarm) {
      warmText =
        `${greet} *${pName}* जी! 🙏 (*${info.schoolName}*)\n` +
        `• आपने अभी कॉल किया था — सर अभी क्लास ले रहे हैं या व्यस्त हैं (Sir is currently taking a class or busy)।${statusLine}\n` +
        `• अपना ज़रूरी संदेश यहीं लिखें (Leave your message here), मैं सर तक पहुँचा दूँगा।\n` +
        `• *${kidsLabel || "बच्चे"}* की *फीस/रसीद (Fee/Receipt), उपस्थिति (Attendance) या होमवर्क (Homework)* पूछने के लिए यहीं लिखें — मैं तुरंत मदद करूँगा! 😊`;
    } else {
      warmText =
        `${greet} *${pName}* ji! 🙏 (*${info.schoolName}*)\n` +
        `Aapne abhi call kiya tha — lagta hai *Sir abhi class le rahe hain ya vyast hain*.${statusLine}\n\n` +
        `Aap apna zaroori sandesh yahin chhod sakte hain main Sir tak pahuncha dunga, ya agar aapko *${kidsLabel || "apne bachche"}* ki *Fee Detail / Slip, Attendance, Homework* ya school se judi koi jankari chahiye toh *main hoon na — batayein kya madad karu?* 😊`;
    }
  } else {
    if (isPairedWarm) {
      warmText =
        `${greet}! 🙏\n` +
        `Thank you for contacting *${info.schoolName}*.\n` +
        `• You called just now — Sir is currently taking a class or busy.${statusLine}\n` +
        `• Please write your message here, or ask about admission, fees, and bus routes. 😊\n` +
        `_Send *0* to view all menu options._\n\n` +
        `───────────────\n` +
        `🇮🇳 *हिंदी (Hindi):*\n` +
        `*${info.schoolName}* में संपर्क करने के लिए धन्यवाद।\n` +
        `• आपने अभी कॉल किया था — सर अभी कक्षा ले रहे हैं या व्यस्त हैं।\n` +
        `• कृपया अपना संदेश यहीं लिखें, या प्रवेश, शुल्क और बस मार्ग की जानकारी पूछें। 😊\n` +
        `_सभी विकल्प देखने के लिए *0* भेजें।_`;
    } else if (isInlineWarm) {
      warmText =
        `${greet}! 🙏 *${info.schoolName}* में संपर्क करने के लिए धन्यवाद (Thank you for contacting)।\n` +
        `• आपने अभी कॉल किया था — सर अभी क्लास ले रहे हैं या व्यस्त हैं (Sir is currently taking a class or busy)।${statusLine}\n` +
        `• अपना संदेश यहीं लिखें (Leave your message here), या *एडमिशन (Admission), फीस (Fees), बस रूट (Bus Route)* की जानकारी के लिए सवाल पूछें। 😊\n` +
        `_(विकल्प देखने के लिए / For Menu: *0* भेजें)_`;
    } else {
      warmText =
        `${greet}! 🙏 *${info.schoolName}* me sampark karne ke liye dhanyawad.\n` +
        `Aapne abhi call kiya tha — lagta hai *Sir abhi class le rahe hain ya vyast hain*.${statusLine}\n\n` +
        `Aap apna zaroori sandesh yahin chhod sakte hain main Sir tak pahuncha dunga, ya agar aapko *School, Admission, Fees, Bus Route* ya apne bachche se judi koi bhi jankari chahiye toh *main hoon na — aap batayein kya madad karu?* 😊\n` +
        `_(Options dekhne ke liye *0* bhejein)_`;
    }
  }

  try {
    const finalMsg = appendAiSignature(warmText);
    const sent = await sock.sendMessage(targetJid, { text: finalMsg });
    if (sent?.key?.id) {
      botSentMessageIds.add(sent.key.id);
      setTimeout(() => botSentMessageIds.delete(sent.key.id), 5 * 60 * 1000);
    }
    missedCallCooldownMap.set(cooldownKey, Date.now());
    lastBotReplyAt.set(chatKey, Date.now());
    recordChatHistoryTurn(chatKey, `[Missed Call via ${source}]`, warmText);
    recordInboundForSafe24hFollowup({
      slotId,
      chatKey,
      chatJid: targetJid,
      phone10: cleanPhone10,
      senderName: parentMatch?.parentName || callerName || "Caller",
      senderType: isRegisteredParent ? "PARENT" : "VISITOR",
      incomingText: `[Missed Call via ${source}]`,
    });
    recordChatLog({
      slotId,
      phone: cleanPhone10 || cleanLidJid.split("@")[0],
      senderName: parentMatch?.parentName || callerName || "Caller",
      senderType: isRegisteredParent ? "PARENT" : "VISITOR",
      queryType: "MISSED_CALL",
      incomingText: `[Missed Call — ${source}]`,
      replyPreview: warmText,
    });
    recordDebugEvent(slotId, "MISSED_CALL_AUTO_REPLIED", {
      phone: cleanPhone10 || cleanLidJid,
      targetJid,
      source,
    });
    if (liveConfig.pollMenuEnabled === true && liveConfig.autoMenuOnHi !== false) {
      try {
        await new Promise((r) => setTimeout(r, 600));
        await sendInteractivePollMenu({
          sock,
          slotId,
          chatJid: targetJid,
          replyJid: targetJid,
          chatKey,
          senderPhone10: cleanPhone10,
          senderName: parentMatch?.parentName || callerName || "Caller",
          senderType: isRegisteredParent ? "PARENT" : "VISITOR",
          kind: "MAIN_MENU",
          isRegisteredParent,
          parentMatch,
          extra: { skipMainBanner: true },
          incomingTextForFollowup: `[Missed Call via ${source}]`,
        });
      } catch (pollErr) {
        console.warn(`[Slot ${slotId}] Missed call poll attach warning:`, pollErr?.message || pollErr);
      }
    }
    return { sent: true, phone10: cleanPhone10, targetJid, isRegisteredParent };
  } catch (err) {
    console.warn(`[Slot ${slotId}] Missed call auto-reply error (${targetIdentityKey}):`, err?.message || err);
    recordDebugEvent(slotId, "MISSED_CALL_SEND_FAILED", {
      source,
      targetJid,
      error: err?.message || "send_failed",
    });
    return { sent: false, reason: err?.message || "send_failed" };
  }
}

// ── BAILEYS SOCKET RUNNER PER SLOT ────────────────────────────────────────────
function scheduleSlotRestart(slotId, delayMs) {
  const st = slotStates[slotId];
  if (!st) return;
  if (st.reconnectTimer) {
    clearTimeout(st.reconnectTimer);
    st.reconnectTimer = null;
  }
  st.reconnectTimer = setTimeout(() => {
    st.reconnectTimer = null;
    void startWhatsAppSlot(slotId);
  }, delayMs);
}

// Cached live WA Web version across all 5 slots (prevents slow handshake & timeouts when linking Slots 2-5)
const FALLBACK_WA_VERSION = [2, 3000, 1033893291];
let cachedWaVersionInfo = { version: null, fetchedAt: 0 };
let waVersionFetchInFlight = null;

async function getCachedWaVersion(fetchLatestWaWebVersion, fetchLatestBaileysVersion, forceRefresh = false) {
  const TTL_MS = 6 * 60 * 60 * 1000;
  if (!forceRefresh && Array.isArray(cachedWaVersionInfo.version) && Date.now() - cachedWaVersionInfo.fetchedAt < TTL_MS) {
    return cachedWaVersionInfo.version;
  }
  if (waVersionFetchInFlight) {
    return waVersionFetchInFlight;
  }
  waVersionFetchInFlight = (async () => {
    let resolved = FALLBACK_WA_VERSION;
    try {
      const waFn = typeof fetchLatestWaWebVersion === "function" ? () => fetchLatestWaWebVersion({}) : null;
      const bFn = typeof fetchLatestBaileysVersion === "function" ? () => fetchLatestBaileysVersion() : null;
      const fetchWithTimeout = (fn) =>
        Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 4000))]);

      let vInfo = waFn ? await fetchWithTimeout(waFn).catch(() => null) : null;
      if (!Array.isArray(vInfo?.version) && bFn) {
        vInfo = await fetchWithTimeout(bFn).catch(() => null);
      }
      if (Array.isArray(vInfo?.version) && vInfo.version.length === 3) {
        resolved = vInfo.version;
      }
    } catch {}
    cachedWaVersionInfo = { version: resolved, fetchedAt: Date.now() };
    return resolved;
  })().finally(() => {
    waVersionFetchInFlight = null;
  });
  return waVersionFetchInFlight;
}

function getSlotBrowserProfile(slotId, Browsers) {
  if (Browsers) {
    if (slotId === 1 && typeof Browsers.macOS === "function") return Browsers.macOS("Chrome");
    if (slotId === 2 && typeof Browsers.windows === "function") return Browsers.windows("Chrome");
    if (slotId === 3 && typeof Browsers.ubuntu === "function") return Browsers.ubuntu("Chrome");
    if (slotId === 4 && typeof Browsers.macOS === "function") return Browsers.macOS("Edge");
    if (slotId === 5 && typeof Browsers.windows === "function") return Browsers.windows("Edge");
  }
  const fallbacks = {
    1: ["Mac OS", "Chrome", "124.0.6367.207"],
    2: ["Windows", "Chrome", "124.0.6367.207"],
    3: ["Ubuntu", "Chrome", "124.0.6367.207"],
    4: ["Mac OS", "Edge", "124.0.2478.80"],
    5: ["Windows", "Edge", "124.0.2478.80"],
  };
  return fallbacks[slotId] || fallbacks[1];
}

async function startWhatsAppSlot(slotId) {
  const st = slotStates[slotId];
  if (!st || st.starting) return;
  const slotCfg = liveConfig.slots[slotId] || { enabled: true, label: `Number ${slotId}` };

  if (st.reconnectTimer) {
    clearTimeout(st.reconnectTimer);
    st.reconnectTimer = null;
  }

  if (!liveConfig.enabled || !slotCfg.enabled) {
    st.status = "DISABLED";
    st.qrDataUrl = "";
    st.qrString = "";
    return;
  }

  st.starting = true;
  st.status = st.status === "RECONNECTING" ? "RECONNECTING" : "CONNECTING";
  if (st.status === "CONNECTING") {
    st.lastError = "";
  }

  // Ensure any stale socket on this slot is cleanly closed before opening a new one
  if (st.sock) {
    try {
      st.sock.ev?.removeAllListeners?.();
      st.sock.ws?.close?.();
    } catch {}
    st.sock = null;
  }

  try {
    const {
      makeWASocket,
      DisconnectReason,
      Browsers,
      fetchLatestWaWebVersion,
      fetchLatestBaileysVersion,
      makeCacheableSignalKeyStore,
    } = await getBaileys();

    const auth = await useHybridAuthState(slotId);
    const silentLogger = pino({ level: "silent" });

    // Use cached live active WA Web version so Slots 2-5 start cleanly without redundant timeouts
    const version = await getCachedWaVersion(fetchLatestWaWebVersion, fetchLatestBaileysVersion);
    console.log(`[Slot ${slotId}] Starting Baileys v7 socket with WA version ${version.join(".")}`);

    const browserProfile = getSlotBrowserProfile(slotId, Browsers);

    const keysStore =
      typeof makeCacheableSignalKeyStore === "function"
        ? makeCacheableSignalKeyStore(auth.state.keys, silentLogger)
        : auth.state.keys;

    const sock = makeWASocket({
      version,
      logger: silentLogger,
      printQRInTerminal: false,
      auth: {
        creds: auth.state.creds,
        keys: keysStore,
      },
      browser: browserProfile,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
      keepAliveIntervalMs: 25000,
      getMessage: async (key) => getStoredPollMessageForBaileys(key),
    });

    st.sock = sock;
    st.starting = false;
    sock.ev.on("creds.update", auth.saveCreds);

    sock.ev.on("connection.update", async (update) => {
      if (st.sock !== sock) return; // Ignore events from superseded sockets
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          st.consecutive405Count = 0;
          st.qrString = qr;
          st.qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
          st.status = "WAITING_QR";
          if (st.pairingAt && Date.now() - st.pairingAt > 120 * 1000) {
            st.pairingCode = "";
            st.pairingPhone = "";
            st.pairingAt = 0;
          }
          console.log(`[Slot ${slotId}] QR ready — scan or pair at /qr/${slotId}`);
        } catch {
          st.lastError = "QR generate error";
        }
      }

      if (connection === "open") {
        st.consecutive405Count = 0;
        st.status = "CONNECTED";
        st.qrDataUrl = "";
        st.qrString = "";
        st.pairingCode = "";
        st.pairingPhone = "";
        st.pairingAt = 0;
        st.lastError = "";
        st.lastStatusCode = null;
        st.connectedPhone = normalizePhone10(sock.user?.id?.split(":")[0] || sock.user?.id || "");
        st.connectedName = sock.user?.name || slotCfg.label;
        console.log(`[Slot ${slotId}] Connected as ${st.connectedPhone} (${st.connectedName})`);
      } else if (connection === "close") {
        const statusCode =
          lastDisconnect?.error?.output?.statusCode || lastDisconnect?.error?.statusCode || null;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
        const isRestartRequired = statusCode === DisconnectReason.restartRequired || statusCode === 515;
        const isBadSession = statusCode === DisconnectReason.badSession || statusCode === 500;

        st.lastStatusCode = statusCode;
        st.qrDataUrl = "";
        st.qrString = "";
        st.connectedPhone = "";
        st.sock = null;
        st.starting = false;

        if (isRestartRequired) {
          // Normal expected step immediately after QR scan or 8-digit pairing code! Must reconnect fast.
          st.consecutive405Count = 0;
          st.status = "RECONNECTING";
          st.lastError = "Device paired! Final handshake reconnect ho raha hai...";
          console.log(`[Slot ${slotId}] 515 Restart Required — reconnecting immediately with saved creds`);
          scheduleSlotRestart(slotId, 400);
        } else if (isLoggedOut) {
          st.consecutive405Count = 0;
          st.status = "LOGGED_OUT";
          st.pairingCode = "";
          st.pairingPhone = "";
          st.lastError = "WhatsApp se logout ho gaya (401). Fresh QR taiyar ho raha hai...";
          await auth.clearAuthState();
          scheduleSlotRestart(slotId, 2000);
        } else if (isBadSession || statusCode === 405) {
          st.consecutive405Count = (st.consecutive405Count || 0) + 1;
          if (st.consecutive405Count >= 2) {
            cachedWaVersionInfo = { version: null, fetchedAt: 0 };
          }
          const backoffMs = Math.min(45000, 3000 * Math.pow(2, Math.min(4, st.consecutive405Count - 1)));
          st.status = "RECONNECTING";
          st.pairingCode = "";
          st.pairingPhone = "";
          st.lastError =
            statusCode === 405
              ? `Protocol handshake reset (405) — ${Math.round(backoffMs / 1000)}s me Fresh QR banega...`
              : "Session reset hua (500) — Fresh QR taiyar ho raha hai...";
          await auth.clearAuthState();
          scheduleSlotRestart(slotId, backoffMs);
        } else {
          st.status = "RECONNECTING";
          const errMsg = lastDisconnect?.error?.message || "Reconnecting...";
          st.lastError = statusCode ? `${errMsg} (Code ${statusCode})` : errMsg;
          const retryMs = statusCode === 429 ? 20000 : 4000;
          scheduleSlotRestart(slotId, retryMs);
        }
      }
    });

    sock.ev.on("messages.update", (updates) => {
      if (st.sock !== sock) return;
      handleBaileysMessageStatusUpdates(slotId, updates);
      void handleIncomingBaileysPollUpdates(slotId, sock, updates);
    });

    sock.ev.on("call", async (calls) => {
      if (st.sock !== sock || !Array.isArray(calls)) return;
      for (const call of calls) {
        try {
          if (!call?.from || call.isGroup) continue;
          const status = String(call.status || "").toLowerCase();
          recordDebugEvent(slotId, "CALL_EVENT_RECEIVED", {
            id: call.id || "",
            status,
            from: call.from,
            callerPn: call.callerPn || call.fromPn || "",
            chatId: call.chatId || "",
            fromMe: Boolean(call.fromMe),
            offline: Boolean(call.offline),
          });
          if (call.fromMe === true) continue;

          if (status === "offer" || status === "ringing") {
            if (call.id) {
              offeredCallOffers.set(call.id, {
                from: call.from,
                chatId: call.chatId,
                callerPn: call.callerPn,
                fromPn: call.fromPn,
                at: Date.now(),
              });
              setTimeout(() => offeredCallOffers.delete(call.id), 5 * 60 * 1000);
            }
            continue;
          }

          if (status === "accept") {
            if (call.id) {
              acceptedCallIds.add(call.id);
              setTimeout(() => acceptedCallIds.delete(call.id), 2 * 60 * 60 * 1000);
            }
            continue;
          }

          if (status !== "terminate" && status !== "timeout" && status !== "reject") continue;

          if (call.id && acceptedCallIds.has(call.id)) {
            acceptedCallIds.delete(call.id);
            recordDebugEvent(slotId, "MISSED_CALL_SKIPPED", {
              source: "WHATSAPP_CALL",
              reason: "call_was_answered",
              callId: call.id,
            });
            continue;
          }

          if (call.offline && call.date) {
            const callAgeMs = Date.now() - new Date(call.date).getTime();
            if (Number.isFinite(callAgeMs) && callAgeMs > 10 * 60 * 1000) {
              continue;
            }
          }

          if (call.id) {
            if (processedCallIds.has(call.id)) continue;
            processedCallIds.add(call.id);
            setTimeout(() => processedCallIds.delete(call.id), 5 * 60 * 1000);
          }

          const offerMeta = call.id ? offeredCallOffers.get(call.id) || null : null;
          if (call.id) offeredCallOffers.delete(call.id);

          await new Promise((r) => setTimeout(r, 1200));
          const resolved = await resolveCallCallerInfo(sock, call, offerMeta);
          if (!resolved.phone10 && !resolved.lidJid) {
            recordDebugEvent(slotId, "MISSED_CALL_SKIPPED", {
              source: "WHATSAPP_CALL",
              reason: "unresolved_caller",
              from: call.from,
            });
            continue;
          }

          await sendMissedCallWarmReply({
            sock,
            slotId,
            callerJid: resolved.callerJid,
            callerPhone10: resolved.phone10,
            source: "WHATSAPP_CALL",
          });
        } catch (callErr) {
          console.warn(`[Slot ${slotId}] Call event handler warning:`, callErr?.message || callErr);
          recordDebugEvent(slotId, "MISSED_CALL_HANDLER_ERR", {
            error: callErr?.message || "unknown",
          });
        }
      }
    });

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (!Array.isArray(messages) || messages.length === 0) return;
      if (type !== "notify" && type !== "append") return;

      for (const msg of messages) {
        try {
          const chatJid = msg?.key?.remoteJid;
          if (!chatJid) continue;

          // Backup Missed-Call Handler: catch Baileys CALL_MISSED_VOICE (40) / CALL_MISSED_VIDEO (41) stubs
          const stubType = msg?.messageStubType;
          const isMissedCallStub =
            stubType === 40 ||
            stubType === 41 ||
            String(stubType) === "CALL_MISSED_VOICE" ||
            String(stubType) === "CALL_MISSED_VIDEO";

          if (isMissedCallStub && !msg?.key?.fromMe) {
            if (
              !chatJid.endsWith("@g.us") &&
              chatJid !== "status@broadcast" &&
              !chatJid.endsWith("@newsletter") &&
              !chatJid.endsWith("@broadcast")
            ) {
              const stubSec = Number(msg.messageTimestamp || 0);
              const stubAgeSec = stubSec ? Date.now() / 1000 - stubSec : 0;
              if (!stubSec || stubAgeSec <= 120) {
                if (msg.key.id) {
                  if (processedMessageIds.has(msg.key.id)) continue;
                  processedMessageIds.add(msg.key.id);
                  setTimeout(() => processedMessageIds.delete(msg.key.id), 5 * 60 * 1000);
                }
                const stubPhone10 = await resolveSenderPhone10(sock, msg, chatJid);
                const preferredJid =
                  msg?.key?.remoteJidAlt && !String(msg.key.remoteJidAlt).endsWith("@lid")
                    ? msg.key.remoteJidAlt
                    : stubPhone10
                      ? `91${stubPhone10}@s.whatsapp.net`
                      : chatJid;
                recordDebugEvent(slotId, "CALL_STUB_RECEIVED", {
                  stubType: String(stubType),
                  chatJid,
                  remoteJidAlt: msg?.key?.remoteJidAlt || "",
                  resolvedPhone10: stubPhone10,
                });
                await sendMissedCallWarmReply({
                  sock,
                  slotId,
                  callerJid: preferredJid,
                  callerPhone10: stubPhone10,
                  callerName: msg.pushName || "",
                  source: "WHATSAPP_CALL",
                });
              }
            }
            continue;
          }

          if (!msg?.message) continue;

          // For 'append' sync batches, only process messages received in the last 45 seconds
          if (type === "append") {
            const msgSec = Number(msg.messageTimestamp || 0);
            if (!msgSec || Date.now() / 1000 - msgSec > 45) continue;
          }

          if (msg.key.id) {
            if (processedMessageIds.has(msg.key.id)) continue;
            processedMessageIds.add(msg.key.id);
            setTimeout(() => processedMessageIds.delete(msg.key.id), 5 * 60 * 1000);
          }

          // Rule 1: Always ignore Groups, Status broadcasts, and Channels/Newsletters
          if (
            chatJid.endsWith("@g.us") ||
            chatJid === "status@broadcast" ||
            chatJid.endsWith("@newsletter") ||
            chatJid.endsWith("@broadcast")
          ) {
            continue;
          }

          // Intercept Poll Vote Updates cleanly so they trigger Poll actions and never fall into non-text/human-pause traps
          if (msg?.message?.pollUpdateMessage) {
            await handleRawPollUpdateMessageFromUpsert(slotId, sock, msg);
            continue;
          }

          const senderPhone10 = await resolveSenderPhone10(sock, msg, chatJid);
          const chatKey = senderPhone10 ? `${slotId}:pn:${senderPhone10}` : `${slotId}:${chatJid}`;
          const incomingText = extractMessageText(msg).trim();

          // Rule 2: Human Takeover, Live Routine (#routine / #drive / #class / #busy / #free) & Manual #on / #pause Commands
          if (msg.key.fromMe) {
            if (msg.key.id && botSentMessageIds.has(msg.key.id)) {
              botSentMessageIds.delete(msg.key.id);
              continue;
            }
            const ownPhone10 = normalizePhone10(st.connectedPhone);
            const chatPhone10 = senderPhone10 || normalizePhone10(String(chatJid).split("@")[0]);
            const isOwnChat = Boolean(ownPhone10 && chatPhone10 && ownPhone10 === chatPhone10);

            const routineConfirm = await handleSirRoutineCommand({
              slotId,
              incomingText,
              phone: chatPhone10 || ownPhone10,
            });
            if (routineConfirm) {
              if (isOwnChat) {
                try {
                  const sentConfirm = await sock.sendMessage(chatJid, { text: routineConfirm });
                  if (sentConfirm?.key?.id) {
                    botSentMessageIds.add(sentConfirm.key.id);
                    setTimeout(() => botSentMessageIds.delete(sentConfirm.key.id), 5 * 60 * 1000);
                  }
                } catch {}
              }
              continue;
            }

            if (isOwnChat && incomingText) {
              const draftHelperReply = await handleSirDraftHelperCommand({
                slotId,
                incomingText,
                phone: ownPhone10 || chatPhone10,
              });
              if (draftHelperReply) {
                try {
                  const sentDraft = await sock.sendMessage(chatJid, { text: draftHelperReply });
                  if (sentDraft?.key?.id) {
                    botSentMessageIds.add(sentDraft.key.id);
                    setTimeout(() => botSentMessageIds.delete(sentDraft.key.id), 5 * 60 * 1000);
                  }
                } catch {}
                continue;
              }
              const staffConfirmOwn = await handleStaffConfirmationReply({
                slotId,
                senderPhone10: ownPhone10 || chatPhone10,
                senderName: st.connectedName || "Admin Sir",
                incomingText,
                sock,
              });
              if (staffConfirmOwn) {
                try {
                  const sentConfirm = await sock.sendMessage(chatJid, { text: staffConfirmOwn });
                  if (sentConfirm?.key?.id) {
                    botSentMessageIds.add(sentConfirm.key.id);
                    setTimeout(() => botSentMessageIds.delete(sentConfirm.key.id), 5 * 60 * 1000);
                  }
                } catch {}
                continue;
              }

              const naturalUpdateConfirm = await handleAdminNaturalSelfChatUpdate({
                slotId,
                incomingText,
                phone: ownPhone10 || chatPhone10,
              });
              if (naturalUpdateConfirm) {
                try {
                  const sentLiveConfirm = await sock.sendMessage(chatJid, { text: naturalUpdateConfirm });
                  if (sentLiveConfirm?.key?.id) {
                    botSentMessageIds.add(sentLiveConfirm.key.id);
                    setTimeout(() => botSentMessageIds.delete(sentLiveConfirm.key.id), 5 * 60 * 1000);
                  }
                } catch {}
                continue;
              }
            }

            const cmdLower = incomingText.toLowerCase().trim();
            if (/^(#on|\/on|#resume|#bot|start\s*ai|ai\s*start|resume\s*ai|ai\s*resume|ai\s*on|ai\s*chalu)$/i.test(cmdLower)) {
              humanPausedUntil.delete(chatKey);
              sessionUserTextsMap.delete(chatKey);
              scheduleChatStatePersist();
              recordDebugEvent(slotId, "RESUMED_BY_ON", { phone: chatPhone10 || "" });
              recordChatLog({
                slotId,
                phone: chatPhone10,
                senderName: "Sir (Manual)",
                senderType: "STAFF",
                queryType: "RESUME",
                incomingText: `${incomingText} (NSTA AI Resumed)`,
                replyPreview: "NSTA AI is chat ke liye turant wapas chalu ho gaya.",
              });
              continue;
            }

            if (/^(#off|#pause|\/pause)$/i.test(cmdLower)) {
              cancelPendingPersonalWaitTimer(chatKey);
              lastManualAdminMsgAt.set(chatKey, Date.now());
              const pauseMs = 24 * 60 * 60 * 1000;
              humanPausedUntil.set(chatKey, Math.max(humanPausedUntil.get(chatKey) || 0, Date.now() + pauseMs));
              scheduleChatStatePersist();
              markFollowupSkippedByHuman(chatKey, chatPhone10);
              recordDebugEvent(slotId, "PAUSED_BY_CMD", { phone: chatPhone10 || "" });
              continue;
            }

            // CRITICAL: Do NOT pause if WhatsApp Business app sent an automated Greeting / Away message,
            // or if this is a reaction / protocol / sync event with no manual content!
            if (isAutomatedWhatsAppBusinessMessage(incomingText)) {
              recordDebugEvent(slotId, "IGNORED_WA_BUSINESS_AUTO", {
                preview: incomingText.slice(0, 60),
              });
              continue;
            }
            if (!hasManualUserContent(msg)) {
              continue;
            }

            // Admin replied manually — immediately cancel any pending Smart Wait timer so AI stays silent!
            if (!isOwnChat) {
              cancelPendingPersonalWaitTimer(chatKey);
              lastManualAdminMsgAt.set(chatKey, Date.now());
            }

            // Preserve any existing longer explicit pause (like Stop AI / #off / Option 4's 24h pause!).
            // In Reply-Everyone mode, keep automatic manual-reply cooldown short (0–5 min max) so previously chatted contacts don't stay locked out!
            const isTinyHumanAck = /^(ok+|okay|kk|ji|haan|han|hm+|thik|theek|👍+|🙏+|👌+|❤️+)$/i.test(
              incomingText.trim()
            );
            const rawConfiguredMins =
              liveConfig.humanPauseMinutes !== undefined && liveConfig.humanPauseMinutes !== null
                ? Number(liveConfig.humanPauseMinutes)
                : 5;
            const effectiveAutoPauseMins =
              rawConfiguredMins <= 0
                ? 0
                : liveConfig.replyEveryoneOnlyStopOnCmd !== false
                ? Math.min(rawConfiguredMins, 5)
                : rawConfiguredMins;
            if (effectiveAutoPauseMins > 0) {
              const configuredPauseMs = effectiveAutoPauseMins * 60 * 1000;
              const pauseMs = isTinyHumanAck ? Math.min(configuredPauseMs, 3 * 60 * 1000) : configuredPauseMs;
              const nextPausedUntil = Math.max(humanPausedUntil.get(chatKey) || 0, Date.now() + pauseMs);
              humanPausedUntil.set(chatKey, nextPausedUntil);
              scheduleChatStatePersist();
            }
            markFollowupSkippedByHuman(chatKey, chatPhone10);
            recordDebugEvent(slotId, "IGNORED_FROM_ME", { hasText: Boolean(incomingText), phone: chatPhone10 || "" });
            if (!isOwnChat && chatPhone10 && incomingText) {
              const hasKnownSchoolContext =
                Boolean(parentDirectory?.[chatPhone10]) ||
                cachedChatLogs.some(
                  (l) =>
                    Number(l.slotId || 1) === Number(slotId) &&
                    l.phone === chatPhone10 &&
                    l.queryType !== "PERSONAL_PAUSED"
                );
              if (hasKnownSchoolContext) {
                const pDir = parentDirectory?.[chatPhone10];
                recordChatLog({
                  slotId,
                  phone: chatPhone10,
                  senderName: pDir?.parentName || "",
                  senderType: pDir ? "PARENT" : "VISITOR",
                  queryType: "SIR_MANUAL",
                  senderRole: "SIR",
                  incomingText: "",
                  replyPreview: incomingText,
                });
              }
            }
            continue;
          }

          const currentSlotCfg = liveConfig.slots[slotId];
          if (!liveConfig.enabled || (currentSlotCfg && currentSlotCfg.enabled === false)) {
            recordDebugEvent(slotId, "IGNORED_DISABLED");
            continue;
          }

          const pausedUntil = humanPausedUntil.get(chatKey) || 0;
          if (Date.now() < pausedUntil) {
            const resumeCmdMatch =
              /^(?:please\s+|plz\s+|bhai\s+|ji\s+)?(#on|\/on|#resume|#bot|start\s*ai|ai\s*start|resume\s*ai|ai\s*resume|ai\s*on|on\s*ai|ai\s*chalu(?:\s*karo|\s*karein|\s*kar\s*do)?|chalu\s*(?:karo\s*)?ai)[!.\s🙏👍]*$/i.test(
                String(incomingText || "").trim()
              );
            if (resumeCmdMatch) {
              humanPausedUntil.delete(chatKey);
              sessionUserTextsMap.delete(chatKey);
              scheduleChatStatePersist();
              recordDebugEvent(slotId, "RESUMED_BY_USER_ON", { phone: senderPhone10 || "" });
              const resumeReply =
                `✅ *NSTA AI* is chat me wapas chalu ho gaya hai!\n` +
                `Ab aap apna sawal poochh sakte hain ya Main Menu ke liye *0* bhejein.`;
              try {
                const target = String(chatJid).endsWith("@lid") && senderPhone10 ? `91${senderPhone10}@s.whatsapp.net` : chatJid;
                const sentMsg = await sock.sendMessage(target, { text: appendAiSignature(resumeReply) });
                if (sentMsg?.key?.id) {
                  botSentMessageIds.add(sentMsg.key.id);
                  setTimeout(() => botSentMessageIds.delete(sentMsg.key.id), 5 * 60 * 1000);
                }
              } catch {}
              continue;
            }
            recordDebugEvent(slotId, "IGNORED_HUMAN_PAUSED", { phone: senderPhone10 || "" });
            if (incomingText && senderPhone10) {
              const hasKnownSchoolContext =
                Boolean(parentDirectory?.[senderPhone10]) ||
                cachedChatLogs.some(
                  (l) =>
                    Number(l.slotId || 1) === Number(slotId) &&
                    l.phone === senderPhone10 &&
                    l.queryType !== "PERSONAL_PAUSED"
                );
              if (hasKnownSchoolContext) {
                const pDir = parentDirectory?.[senderPhone10];
                recordChatLog({
                  slotId,
                  phone: senderPhone10,
                  senderName: msg.pushName || pDir?.parentName || "",
                  senderType: pDir ? "PARENT" : "VISITOR",
                  queryType: "PAUSED_INBOUND",
                  senderRole: "PARENT_ONLY",
                  incomingText,
                  replyPreview: "",
                });
              }
            }
            continue;
          }

          const senderName = msg.pushName || "";

          // Resolve @s.whatsapp.net JID when incoming message arrived as @lid (critical for Baileys v7 sendMessage!)
          let replyJid = chatJid;
          if (String(chatJid).endsWith("@lid")) {
            if (msg?.key?.remoteJidAlt && !String(msg.key.remoteJidAlt).endsWith("@lid")) {
              replyJid = msg.key.remoteJidAlt;
            } else if (senderPhone10 && senderPhone10.length === 10) {
              replyJid = `91${senderPhone10}@s.whatsapp.net`;
            }
          }

          // Rule 3: Family / Friend Ignore List & Staff-to-Staff Silent Shield
          if (senderPhone10 && getIgnoreSet().has(senderPhone10)) {
            recordDebugEvent(slotId, "IGNORED_FAMILY_LIST");
            continue;
          }

          const isStaffOrBotPeer = Boolean(
            senderPhone10 &&
              (getStaffSet().has(senderPhone10) || getAllBotSlotPhonesSet().has(senderPhone10))
          );
          if (isStaffOrBotPeer && liveConfig.enableStaffAssistant !== true) {
            const cmdTrim = String(incomingText || "").trim();
            const isExplicitAdminSysCmd =
              /^(?:#(?:routine|class|drive|busy|free|available|status|on|off|pause|resume)\b|(?:confirm|approve|reject)\s+\d+)/i.test(
                cmdTrim
              );
            if (!isExplicitAdminSysCmd) {
              recordDebugEvent(slotId, "IGNORED_STAFF_CHAT", { phone: senderPhone10 });
              continue;
            }
          }

          const resolvedCtx = resolveParentContext(chatKey, senderPhone10);
          let parentMatch = resolvedCtx.parentMatch;
          let isRegisteredParent = resolvedCtx.isRegisteredParent;
          const isWhitelistedStaff = Boolean(
            liveConfig.enableStaffAssistant === true &&
              senderPhone10 &&
              getStaffSet().has(senderPhone10)
          );
          let senderType = isWhitelistedStaff
            ? "STAFF"
            : isRegisteredParent
            ? "PARENT"
            : "VISITOR";

          const isAdminPersonalAssistantSlot =
            Number(slotId) === getAdminSlotId() && liveConfig.adminPersonalAssistantEnabled !== false;

          // Rule 3a: Always ignore OTP / Bank / Automated Alert Messages
          if (incomingText && looksLikeOtpOrSystemAlert(incomingText)) {
            recordDebugEvent(slotId, "IGNORED_OTP_SYSTEM_ALERT", { senderType });
            continue;
          }

          // Rule 3b: Ignore Stickers / Reactions & Pure Emoji Messages (0 replies; never trigger Menu/PDF/AI)
          if (msg?.message?.stickerMessage || msg?.message?.reactionMessage) {
            recordDebugEvent(slotId, "IGNORED_STICKER_REACTION", { senderType });
            continue;
          }
          if (incomingText && isEmojiOrSymbolOnly(incomingText)) {
            recordDebugEvent(slotId, "IGNORED_EMOJI_ONLY", { senderType });
            continue;
          }

          // Rule 3c: Strict Private/Personal Message Shield on School Slots (Slots 1,2,3,5)
          // Active ONLY when replyEveryoneOnlyStopOnCmd === false (default is Reply-Everyone — Stop Only on "Stop AI" / #off)
          const pendingVanForShield = awaitingVanInquiryMap.get(chatKey);
          const hasActiveVanForShield = Boolean(pendingVanForShield && Date.now() - pendingVanForShield.at < 25 * 60 * 1000);
          if (
            liveConfig.replyEveryoneOnlyStopOnCmd === false &&
            !isAdminPersonalAssistantSlot &&
            !isWhitelistedStaff &&
            !hasActiveVanForShield &&
            incomingText &&
            looksLikePrivatePersonalMessage(incomingText)
          ) {
            const pause24hMs = 24 * 60 * 60 * 1000;
            humanPausedUntil.set(chatKey, Math.max(humanPausedUntil.get(chatKey) || 0, Date.now() + pause24hMs));
            scheduleChatStatePersist();
            recordDebugEvent(slotId, "IGNORED_PRIVATE_PERSONAL_SILENT", { senderType });
            continue;
          }

          // Rule 3d: Repeated / Same-Session Duplicate Text Blocker
          if (incomingText) {
            const repCheck = checkAndRecordSessionText(chatKey, incomingText, { isWhitelistedStaff });
            if (repCheck.duplicate) {
              recordDebugEvent(slotId, repCheck.reason || "IGNORED_SESSION_REPEAT", {
                senderType,
                preview: incomingText.slice(0, 40),
              });
              continue;
            }
          }

          const sendWelcomePdfAndTrack = async (prefix = "") => {
            await dispatchWelcomeLetterPdfToChat({
              sock,
              slotId,
              chatJid,
              replyJid,
              chatKey,
              senderPhone10,
              senderName,
              senderType,
              isRegisteredParent,
              parentMatch,
              prefix,
              incomingText,
            });
          };

          const ensureFirstMessageWelcomePdfOnce = async (prefix = "") => {
            if (isWhitelistedStaff) return false;
            if (liveConfig.firstIntroEnabled === false || liveConfig.welcomeLetterOnFirstAnyMsg === false) return false;
            if (welcomePdfV2SentAt.get(chatKey)) return false;
            await sendWelcomePdfAndTrack(prefix);
            await new Promise((r) => setTimeout(r, 900));
            return true;
          };

          const sendAndTrack = async (replyText, { skipWelcomeFirst = false } = {}) => {
            if (!skipWelcomeFirst) {
              await ensureFirstMessageWelcomePdfOnce();
            }
            const hasCustomFooter = /Powered by NSTA AI/i.test(String(replyText || ""));
            const finalOutgoingText = hasCustomFooter ? String(replyText || "").trim() : appendAiSignature(replyText);
            if (!finalOutgoingText) return;
            const targetTargets = replyJid !== chatJid ? [replyJid, chatJid] : [chatJid];
            let sentMsg = null;
            let sendErr = null;
            for (const target of targetTargets) {
              try {
                try {
                  await sock.sendPresenceUpdate("composing", target);
                } catch {}
                await new Promise((r) => setTimeout(r, 600));
                try {
                  await sock.sendPresenceUpdate("paused", target);
                } catch {}
                sentMsg = await sock.sendMessage(target, { text: finalOutgoingText });
                if (sentMsg) break;
              } catch (err) {
                sendErr = err;
                console.warn(`[Slot ${slotId}] sendMessage failed for ${target}:`, err?.message || err);
              }
            }
            if (!sentMsg) {
              recordDebugEvent(slotId, "SEND_FAILED", {
                error: String(sendErr?.message || "Unknown send error").slice(0, 120),
              });
              throw sendErr || new Error("sendMessage failed");
            }
            if (sentMsg?.key?.id) {
              botSentMessageIds.add(sentMsg.key.id);
              setTimeout(() => botSentMessageIds.delete(sentMsg.key.id), 5 * 60 * 1000);
            }
            lastBotReplyAt.set(chatKey, Date.now());
            st.repliedCount += 1;
            recordInboundForSafe24hFollowup({
              slotId,
              chatKey,
              chatJid: replyJid || chatJid,
              phone10: senderPhone10,
              senderName: parentMatch?.parentName || senderName,
              senderType,
              incomingText: incomingText || "[Media/Voice School Enquiry]",
            });
            recordDebugEvent(slotId, "REPLIED_OK", { senderType, replyMode: liveConfig.replyMode });
          };

          // Shared Baileys v7 document sender with [replyJid, chatJid] @lid fallback
          const sendPdfDocumentWithFallbackTargets = async ({ pdfBuf, fileName, caption }) => {
            const targetTargets = replyJid && replyJid !== chatJid ? [replyJid, chatJid] : [chatJid];
            let sentDoc = null;
            let lastSendErr = null;
            for (const target of targetTargets) {
              try {
                try {
                  await sock.sendPresenceUpdate("composing", target);
                } catch {}
                await new Promise((r) => setTimeout(r, 350));
                try {
                  await sock.sendPresenceUpdate("paused", target);
                } catch {}
                sentDoc = await sock.sendMessage(target, {
                  document: pdfBuf,
                  mimetype: "application/pdf",
                  fileName,
                  caption,
                });
                if (sentDoc) break;
              } catch (err) {
                lastSendErr = err;
                console.warn(`[Slot ${slotId}] Document PDF send failed for ${target}:`, err?.message || err);
              }
            }
            if (!sentDoc) {
              throw lastSendErr || new Error("Document PDF send failed on all JID targets");
            }
            if (sentDoc?.key?.id) {
              botSentMessageIds.add(sentDoc.key.id);
              setTimeout(() => botSentMessageIds.delete(sentDoc.key.id), 5 * 60 * 1000);
            }
            lastBotReplyAt.set(chatKey, Date.now());
            st.repliedCount += 1;
            return sentDoc;
          };

          const sendVerifiedParentPdfSlip = async (activeParent, activePhone10, captionPrefix = "", options = {}) => {
            await ensureFirstMessageWelcomePdfOnce();
            return dispatchVerifiedParentPdfSlip({
              sock,
              slotId,
              chatJid,
              replyJid,
              chatKey,
              senderName,
              isWhitelistedStaff,
              activeParent,
              activePhone10,
              incomingText,
              captionPrefix,
              options,
            });
          };

          // Rule 4: Voice Note Support (Hindi / Bhojpuri / Hinglish)
          const audioMsg = extractAudioMessage(msg);
          if (!incomingText && audioMsg) {
            const { downloadMediaMessage } = await getBaileys();
            if (liveConfig.voiceNoteEnabled === false || typeof downloadMediaMessage !== "function") {
              continue;
            }
            const secs = Number(audioMsg.seconds || 0);
            const bytes = Number(audioMsg.fileLength || 0);
            if (secs > 75 || bytes > 2.5 * 1024 * 1024) {
              await sendAndTrack(
                "Kripya 1 minute se chhota voice message bhejein ya apna sawal text me likh kar bhejein."
              );
              continue;
            }
            try {
              const audioBuffer = await downloadMediaMessage(
                msg,
                "buffer",
                {},
                {
                  logger: pino({ level: "silent" }),
                  reuploadRequest: sock.updateMediaMessage,
                }
              );
              const { transcript, reply, needsFollowup } = await generateVoiceNoteReply({
                slotId,
                chatKey,
                senderPhone10,
                senderName: parentMatch?.parentName || senderName,
                senderType,
                audioBuffer,
                mimeType: audioMsg.mimetype,
              });
              if (transcript && isRegisteredParent) {
                void handleInboundFeeReplyTracking({
                  slotId,
                  phone10: senderPhone10,
                  senderName: parentMatch?.parentName || senderName,
                  parentMatch,
                  incomingText: transcript,
                });
              }
              if (reply) {
                st.voiceCount += 1;
                await sendAndTrack(reply);
                recordChatLog({
                  slotId,
                  phone: senderPhone10,
                  senderName: parentMatch?.parentName || senderName,
                  senderType,
                  queryType: "VOICE",
                  incomingText: `[Voice Note]: ${transcript}`,
                  replyPreview: reply,
                  needsFollowup: Boolean(needsFollowup),
                });
              }
            } catch (voiceErr) {
              console.warn(`[Slot ${slotId}] Voice note process error:`, voiceErr?.message || voiceErr);
            }
            continue;
          }

          // Rule 5: Photo / UPI Payment Screenshot / Document Vision Reader (works with OR without caption)
          const imageMsg = extractImageMessage(msg);
          if (imageMsg) {
            const isQuestionPhotoCaption =
              Boolean(incomingText) &&
              /^(?:q\.?\s*)?\d{1,3}(?:\s*(?:no\.?|num(?:ber)?|ka|ko|solve|bana\w*))?$/i.test(incomingText.trim());
            const isGeneralPhotoQuestionCaption =
              Boolean(incomingText) &&
              (/\b(kya|kis|kaun|kaisa|kaisi|kaise|batao|bataiye|dekho|dekh|explain|read|padho|meaning|matlab|solve|answer|photo|pic|image|picture|what|which|who|how|check)\b|[?]/i.test(
                incomingText
              ) ||
                (isAdminPersonalAssistantSlot && !isEmojiOrSymbolOnly(incomingText)));
            const shouldInspectImage =
              liveConfig.enableAiActions !== false &&
              geminiClients.length > 0 &&
              (liveConfig.replyMode === "ALL_INCOMING" ||
                isRegisteredParent ||
                Boolean(incomingText && looksLikeSchoolMessage(incomingText)) ||
                isQuestionPhotoCaption ||
                isGeneralPhotoQuestionCaption ||
                isAdminPersonalAssistantSlot ||
                Date.now() - (lastBotReplyAt.get(chatKey) || 0) < 20 * 60 * 1000);

            if (shouldInspectImage) {
              const { downloadMediaMessage } = await getBaileys();
              const imgBytes = Number(imageMsg.fileLength || 0);
              if (typeof downloadMediaMessage === "function" && imgBytes <= 3.5 * 1024 * 1024) {
                try {
                  const imgBuffer = await downloadMediaMessage(
                    msg,
                    "buffer",
                    {},
                    {
                      logger: pino({ level: "silent" }),
                      reuploadRequest: sock.updateMediaMessage,
                    }
                  );
                  const visRes = await generateImageVisionReply({
                    slotId,
                    chatKey,
                    senderPhone10,
                    senderName: parentMatch?.parentName || senderName,
                    senderType,
                    imageBuffer: imgBuffer,
                    mimeType: imageMsg.mimetype,
                    caption: incomingText,
                    allowGeneralPhotoExplain: isGeneralPhotoQuestionCaption || isAdminPersonalAssistantSlot,
                  });
                  if (visRes.intent === "PERSONAL_IGNORE") {
                    recordDebugEvent(slotId, "IGNORED_PERSONAL_IMAGE", { senderType });
                    continue;
                  }
                  if (visRes.verifiedParent) {
                    parentMatch = visRes.verifiedParent;
                    isRegisteredParent = true;
                    senderType = "PARENT";
                    const vKids = (parentMatch.students || []).map((s) => `${s.name} (${s.className})`).join(", ");
                    const ocrBanner = visRes.justVerified
                      ? `✅ *3-Match Verification Poora — 100% ${makeProgressBar(100)}*\n(${vKids})\n\n`
                      : "";
                    if (visRes.autoSendFeePdf) {
                      try {
                        const ocrPdfRes = await sendVerifiedParentPdfSlip(parentMatch, senderPhone10, ocrBanner);
                        if (ocrPdfRes?.sent) continue;
                      } catch (ocrPdfErr) {
                        console.warn("[Bot] OCR Auto PDF error:", ocrPdfErr?.message || ocrPdfErr);
                      }
                    }
                    const instantCard = tryBuildInstantParentDataReply({
                      chatKey,
                      parentMatch,
                      queryText: incomingText || "fee detail",
                      didJustVerify: true,
                    });
                    if (instantCard) {
                      const fullOcrCard = ocrBanner + instantCard;
                      await sendAndTrack(fullOcrCard);
                      recordChatHistoryTurn(chatKey, `[Photo]${incomingText ? `: ${incomingText}` : ` (${visRes.summary})`}`, fullOcrCard);
                      recordChatLog({
                        slotId,
                        phone: senderPhone10,
                        senderName: parentMatch?.parentName || senderName,
                        senderType: "PARENT",
                        queryType: "VISION_3MATCH",
                        incomingText: `[Photo]${incomingText ? `: ${incomingText}` : ` (${visRes.summary})`}`,
                        replyPreview: fullOcrCard,
                      });
                      continue;
                    }
                  }
                  if (visRes.reply) {
                    const isSchoolOrPayImage =
                      visRes.intent === "PAYMENT_PROOF" ||
                      isRegisteredParent ||
                      Boolean(incomingText && looksLikeSchoolMessage(incomingText)) ||
                      isQuestionPhotoCaption;
                    if (
                      isAdminPersonalAssistantSlot &&
                      !isWhitelistedStaff &&
                      !isSchoolOrPayImage &&
                      !isAdminCurrentlyBusyNow()
                    ) {
                      scheduleOrRunAdminPersonalAssistant({
                        sock,
                        slotId,
                        chatJid,
                        replyJid,
                        chatKey,
                        senderPhone10,
                        senderName,
                        incomingText: `[Photo]${incomingText ? `: ${incomingText}` : ` (${visRes.summary})`}`,
                        prebuiltReply: visRes.reply,
                        queryTypeOverride: "VISION_PA",
                      });
                      continue;
                    }
                    await sendAndTrack(visRes.reply);
                    recordChatHistoryTurn(
                      chatKey,
                      `[Photo]${incomingText ? `: ${incomingText}` : ` (${visRes.summary})`}`,
                      visRes.reply
                    );
                    recordChatLog({
                      slotId,
                      phone: senderPhone10,
                      senderName: parentMatch?.parentName || senderName,
                      senderType,
                      queryType: visRes.intent === "PAYMENT_PROOF" ? "UPI_OCR" : "VISION",
                      incomingText: `[Photo]${incomingText ? `: ${incomingText}` : ` (${visRes.summary})`}`,
                      replyPreview: visRes.reply,
                      needsFollowup: visRes.intent === "PAYMENT_PROOF",
                    });
                    continue;
                  }
                } catch (imgErr) {
                  console.warn(`[Slot ${slotId}] Image vision error:`, imgErr?.message || imgErr);
                }
              }
            }
          }

          // Rule 5b: Other Non-Text Media (ignore empty docs/stickers/photos without caption so we never spam)
          if (!incomingText) {
            continue;
          }

          // Rule 6: Whitelisted Principal / Director / Staff Assistant, Multi-Staff Confirmation & Routine Commands
          if (isWhitelistedStaff) {
            const routineConfirm = await handleSirRoutineCommand({
              slotId,
              incomingText,
              phone: senderPhone10,
            });
            if (routineConfirm) {
              await sendAndTrack(routineConfirm);
              continue;
            }

            const staffConfirmReply = await handleStaffConfirmationReply({
              slotId,
              senderPhone10,
              senderName: senderName || "Staff",
              incomingText,
              sock,
            });
            if (staffConfirmReply) {
              await sendAndTrack(staffConfirmReply);
              continue;
            }

            if (hasExplicitPdfIntent(incomingText, false)) {
              const staffPdfHits = searchStudentsForStaff({ query: incomingText });
              if (staffPdfHits.length > 0) {
                try {
                  const picked = staffPdfHits[0];
                  const staffPdfRes = await sendVerifiedParentPdfSlip(
                    { parentName: picked.fatherName || senderName || "Staff", students: [picked] },
                    senderPhone10,
                    "",
                    { preferReceiptType: detectRequestedDocumentType(incomingText) }
                  );
                  if (staffPdfRes?.sent) continue;
                } catch (stPdfErr) {
                  console.warn("[Bot] Staff PDF send error:", stPdfErr?.message || stPdfErr);
                }
              }
            }

            const staffReply = tryHandleStaffQuery({
              slotId,
              chatKey,
              senderName: senderName || "Sir",
              incomingText,
            });
              if (staffReply) {
                await sendAndTrack(staffReply);
                recordChatHistoryTurn(chatKey, incomingText, staffReply);
                recordChatLog({
                  slotId,
                  phone: senderPhone10,
                  senderName: senderName || "Staff",
                  senderType: "STAFF",
                  queryType: "STAFF",
                  incomingText,
                  replyPreview: staffReply,
                });
                continue;
              }
              const explicitStaffSchoolQuery =
                /\b(attendance|present|absent|haziri|fee|fees|dues|baki|collection|lead|leads|student|marks|marksheet|admit\s*card|receipt|slip|rasid)\b/i.test(
                  incomingText
                ) || /^#staff\b/i.test(incomingText.trim());
              if (!explicitStaffSchoolQuery) {
                recordDebugEvent(slotId, "IGNORED_STAFF_CASUAL_CHAT", { phone: senderPhone10 });
                continue;
              }
            }

          // Rule 6b: Direct User AI Pause / Silence ("Stop AI", "AI Band", "AI Chup", "Sir se baat")
          if (!isWhitelistedStaff) {
            const pauseReqClean = String(incomingText || "")
              .toLowerCase()
              .replace(/[🙏👍!.,?]+/g, " ")
              .replace(/\s+/g, " ")
              .trim();
            const isDirectSilenceAiRequest =
              /^(?:please\s+|plz\s+|bhai\s+|bhai\s+ji\s+|ji\s+)?(?:stop\s*ai|stopai|ai\s*stop|ai\s*off|off\s*ai|bot\s*off|mute\s*ai|ai\s*mute|pause\s*ai|ai\s*pause|stop\s*bot|bot\s*stop|bot\s*band(?:\s*karo|\s*karein|\s*kar\s*do)?|ai\s*(?:band|bnd|chup|roko|ruko|ruk)(?:\s*(?:karo|karein|kar\s*do|ho\s*jao|raho|jao))?|chup\s*(?:ho\s*jao|raho|karo)\s*(?:ai|bot)?|ai\s*ko\s*(?:band|bnd|chup|roko|ruko|pause|stop)\s*(?:karo|karein|kar\s*do)?|(?:mujhe\s+|humko\s+|sirf\s+)?(?:sir|nadim\s*sir|ehsan\s*sir|shahid\s*sir|principal(?:\s*sir)?|director(?:\s*sir)?|admin|office)\s*se\s*(?:seedhi\s*|direct\s*)?(?:baat|talk)\s*(?:karni|karna|karein|kar\s*ni|hai|krni|karu)?(?:\s*hai)?)$/i.test(
                pauseReqClean
              );
            if (isDirectSilenceAiRequest) {
              const pause24hMs = 24 * 60 * 60 * 1000;
              humanPausedUntil.set(chatKey, Math.max(humanPausedUntil.get(chatKey) || 0, Date.now() + pause24hMs));
              awaitingFeeClassMap.delete(chatKey);
              awaitingVanInquiryMap.delete(chatKey);
              awaitingLeadCapture.delete(chatKey);
              scheduleChatStatePersist();
              const statusNote = getActiveSirStatusNote();
              const namePrefix = parentMatch?.parentName ? ` *${parentMatch.parentName}* Ji` : "";
              const slotOwner = getSlotOwnerName(slotId);
              const pauseReply =
                `Theek hai${namePrefix}! 👍${statusNote ? ` ${statusNote}` : ""}\n\n` +
                `🔇 *NSTA AI* is chat me agle *24 ghante* ke liye chup/pause kar diya gaya hai — aap apna message yahin chhod dein, free hote hi *${slotOwner}* khud aapse baat karenge.\n` +
                `_(Turant wapas chalu karne ke liye *"Start AI"* ya *#on* likhein)_`;
              await sendAndTrack(pauseReply, { skipWelcomeFirst: true });
              recordChatHistoryTurn(chatKey, incomingText, pauseReply);
              recordChatLog({
                slotId,
                phone: senderPhone10,
                senderName: parentMatch?.parentName || senderName,
                senderType,
                queryType: "PAUSED",
                incomingText,
                replyPreview: pauseReply,
                needsFollowup: true,
              });
              continue;
            }
          }

          // Rule 7: Smart Multi-Turn Student Verification (runs FIRST before menu/fee traps!)
          const pendingFeeClass = awaitingFeeClassMap.get(chatKey);
          const hasActiveFeeClassPrompt = Boolean(pendingFeeClass && Date.now() - pendingFeeClass.at < 20 * 60 * 1000);
          const choiceNum = parseMenuOptionChoice(incomingText);
          let effectiveIncomingText = incomingText;
          let verifiedBannerPrefix = "";
          let didJustVerify = false;

          if (!isWhitelistedStaff && !isRegisteredParent) {
            const silentMatch = trySilentVerifyFromCombinedText({
              slotId,
              chatKey,
              senderPhone10,
              senderName,
              incomingText,
            });
            if (silentMatch) {
              parentMatch = silentMatch;
              isRegisteredParent = true;
              senderType = "PARENT";
              didJustVerify = true;
              awaitingFeeClassMap.delete(chatKey);
              awaitingLeadCapture.delete(chatKey);
              const vKids = (parentMatch.students || []).map((s) => `${s.name} (${s.className})`).join(", ");
              verifiedBannerPrefix = `✅ *Verification Poora — 100% ${makeProgressBar(100)}*\n(${vKids})\n\n`;
            } else if (geminiClients.length === 0) {
              // Offline fallback: use structured 3-step prompt only when Gemini AI is unavailable
              const looksLikePureClassAnswer = Boolean(
                hasActiveFeeClassPrompt &&
                  matchFeeChartRow(incomingText, true) &&
                  incomingText.trim().split(/\s+/).length <= 3 &&
                  !/\b(slip|receipt|rasid|dues|baki)\b/i.test(incomingText) &&
                  !/(?:\+?91[\s-]?)?[6-9]\d{9}\b|\b\d{4}\b/.test(incomingText)
              );
              if (!looksLikePureClassAnswer) {
                const altOutcome = await tryVerifyOrPromptAlternateParent({
                  slotId,
                  chatKey,
                  senderPhone10,
                  senderName,
                  incomingText,
                });
                if (altOutcome.handled) {
                  await sendAndTrack(altOutcome.reply);
                  recordChatHistoryTurn(chatKey, incomingText, altOutcome.reply);
                  recordChatLog({
                    slotId,
                    phone: senderPhone10,
                    senderName,
                    senderType: "VISITOR",
                    queryType: "ALT_VERIFY",
                    incomingText,
                    replyPreview: altOutcome.reply,
                  });
                  continue;
                }
                if (altOutcome.justVerified && altOutcome.verifiedSession) {
                  parentMatch = altOutcome.verifiedSession;
                  isRegisteredParent = true;
                  senderType = "PARENT";
                  didJustVerify = true;
                  effectiveIncomingText = altOutcome.forwardText || incomingText;
                  const vKids = (parentMatch.students || []).map((s) => `${s.name} (${s.className})`).join(", ");
                  verifiedBannerPrefix = `✅ *Verification Poora — 100% ${makeProgressBar(100)}*\n(${vKids})\n\n`;
                }
              }
            }
          }

          // Rule 7b: Interactive Van Suvidha (Yes/No) & Village-Wise Rate Calculator
          const pendingVanState = awaitingVanInquiryMap.get(chatKey);
          const hasActiveVanState = Boolean(pendingVanState && Date.now() - pendingVanState.at < 25 * 60 * 1000);
          if (pendingVanState && !hasActiveVanState) {
            awaitingVanInquiryMap.delete(chatKey);
          }
          if (
            hasActiveVanState &&
            !isWhitelistedStaff &&
            !isRegisteredParent &&
            effectiveIncomingText &&
            !isGreetingOrMenuCommand(effectiveIncomingText) &&
            parseMenuOptionChoice(effectiveIncomingText) === null
          ) {
            const vTxtLower = effectiveIncomingText.toLowerCase().trim();
            const isUnrelatedTopic =
              /\b(?:solve|question|sawal|answer|homework|math|science|teacher|madam|timetable|exam|result|marks|holiday|chhutti|chutti|notice|pdf|slip|receipt|rasid|admit|marksheet|address|pata|app\s*link|apk|fee|fees|feee|fess|phis|paisa|paise|admission|admition|tuition|tution|class|kaksha|nursery|lkg|ukg)\b/i.test(
                vTxtLower
              ) ||
              (vTxtLower.includes("?") && !/\b(?:van|bus|rate|gaon|village|suvidha)\b/i.test(vTxtLower)) ||
              Boolean(matchFeeChartRow(effectiveIncomingText, true));

            const isYesNoOrVanText =
              /^(?:haan|han|ha|haa|yes|y|ji|ji\s*haan|ok|okay|h|no|nahi|nhi|nai|na|nope|ji\s*nahi|van\s*nahi|bus\s*nahi|nahi\s*chahiye|chahiye|chaiye|chahie|van\s*chahiye|bus\s*chahiye)$/i.test(
                vTxtLower.replace(/[!.,?]+/g, "").trim()
              ) ||
              /\b(?:van|bus|suvidha|gaon|gaav|gav|village|gram)\b/i.test(vTxtLower) ||
              findVillageVanRate(effectiveIncomingText).matched;

            const shouldInterceptVanTurn =
              !isUnrelatedTopic &&
              (pendingVanState.step === "ASK_VILLAGE"
                ? vTxtLower.split(/\s+/).length <= 8
                : isYesNoOrVanText);

            if (shouldInterceptVanTurn) {
              const vanOutcome = handleActiveVanInquiryReply({
                chatKey,
                state: pendingVanState,
                incomingText: effectiveIncomingText,
                info: getSchoolInfoVars(),
              });
              if (vanOutcome?.handled && vanOutcome.reply) {
                const finalVanReply = verifiedBannerPrefix + vanOutcome.reply;
                await sendAndTrack(finalVanReply);
                recordChatHistoryTurn(chatKey, incomingText, finalVanReply);
                recordChatLog({
                  slotId,
                  phone: senderPhone10,
                  senderName: senderName || "Visitor",
                  senderType: "VISITOR",
                  queryType: vanOutcome.queryTag || "VAN_INQUIRY",
                  incomingText,
                  replyPreview: finalVanReply,
                  needsFollowup: Boolean(vanOutcome.needsFollowup),
                });
                continue;
              }
            } else if (isUnrelatedTopic) {
              awaitingVanInquiryMap.delete(chatKey);
            }
          }

          // Rule 7c: Interactive Class-Wise Fee Estimator (ONLY when Menu Option 1 asked Class and user replied with a pure Class token)
          const matchedPromptClassRow =
            hasActiveFeeClassPrompt &&
            !isRegisteredParent &&
            !isGreetingOrMenuCommand(effectiveIncomingText) &&
            effectiveIncomingText.trim().split(/\s+/).length <= 3 &&
            !/\b(slip|receipt|rasid|dues|baki|attendance|result|marks|homework)\b/i.test(effectiveIncomingText) &&
            !/(?:\+?91[\s-]?)?[6-9]\d{9}\b|\b\d{4}\b/.test(effectiveIncomingText)
              ? matchFeeChartRow(effectiveIncomingText, true)
              : null;
          if (matchedPromptClassRow) {
            awaitingFeeClassMap.set(chatKey, { at: Date.now() });
            awaitingVanInquiryMap.set(chatKey, { at: Date.now(), step: "ASK_YES_NO", classRow: matchedPromptClassRow });
            const classFeeReply = formatSingleClassAdmissionEstimate(matchedPromptClassRow, getSchoolInfoVars());
            await sendAndTrack(verifiedBannerPrefix + classFeeReply);
            recordChatHistoryTurn(chatKey, incomingText, classFeeReply);
            recordChatLog({
              slotId,
              phone: senderPhone10,
              senderName: senderName || "Visitor",
              senderType: "VISITOR",
              queryType: "FEE_CLASS",
              incomingText,
              replyPreview: classFeeReply,
            });
            continue;
          }

          // Rule 8: Numeric Menu Selection (1-5) — skip if user just submitted a roll digit for verification
          const effectiveChoiceNum = didJustVerify ? null : choiceNum;
          const menuAgeMs = Date.now() - (chatMenuActiveAt.get(chatKey) || 0);
          if (effectiveChoiceNum !== null && (menuAgeMs < 30 * 60 * 1000 || liveConfig.autoMenuOnHi)) {
            const menuReply = handleMenuOptionReply({
              chatKey,
              choice: effectiveChoiceNum,
              isRegisteredParent,
              parentMatch,
            });
            if (menuReply) {
              const isPauseChoice = (isRegisteredParent && effectiveChoiceNum === 5) || (!isRegisteredParent && effectiveChoiceNum === 4);
              const finalMenuReply = verifiedBannerPrefix + menuReply;
              await sendAndTrack(finalMenuReply, { skipWelcomeFirst: isPauseChoice });
              recordChatHistoryTurn(chatKey, incomingText, finalMenuReply);
              recordChatLog({
                slotId,
                phone: senderPhone10,
                senderName: parentMatch?.parentName || senderName,
                senderType,
                queryType: isPauseChoice ? "PAUSED" : "MENU",
                incomingText: `Option ${effectiveChoiceNum}`,
                replyPreview: menuReply,
                needsFollowup: isPauseChoice,
              });
              continue;
            }
          }

          // Rule 8b: Explicit "Welcome Letter / Swagat Patra / Welcome PDF" request (works for everyone, zero 3-match needed)
          const welcomeReqClean = String(effectiveIncomingText || "").toLowerCase().trim();
          const isExplicitWelcomeLetterRequest =
            /\b(?:welcome\s*(?:letter|leter|latter|pdf|notice|card|msg|message)|swagat\s*(?:patra|letter|pdf)|welcome\s*to\s*2027|2027\s*(?:welcome\s*)?(?:letter|pdf|announcement))\b/i.test(
              welcomeReqClean
            ) ||
            /^(?:welcome|swagat)\s*(?:pdf|letter|bhejo|bhej\s*do|send|chahiye|de\s*do|dijiye)$/i.test(welcomeReqClean);
          if (isExplicitWelcomeLetterRequest) {
            const nowMs = Date.now();
            welcomePdf2027SentAt.set(chatKey, nowMs);
            firstIntroSentAt.set(chatKey, nowMs);
            const sendFollowupMenu = liveConfig.autoMenuOnHi !== false;
            if (sendFollowupMenu) {
              chatMenuActiveAt.set(chatKey, nowMs);
              lastAutoMenuSentAt.set(chatKey, nowMs);
            }
            scheduleChatStatePersist();
            await sendWelcomePdfAndTrack(verifiedBannerPrefix);
            if (sendFollowupMenu) {
              await new Promise((r) => setTimeout(r, 1400));
              await sendInteractivePollMenu({
                sock,
                slotId,
                chatJid,
                replyJid,
                chatKey,
                senderPhone10,
                senderName: parentMatch?.parentName || senderName,
                senderType,
                kind: "MAIN_MENU",
                isRegisteredParent,
                parentMatch,
                incomingTextForFollowup: incomingText || "[Welcome Greeting]",
              });
              recordChatHistoryTurn(chatKey, incomingText, `Sent Welcome Letter 2027 PDF + Interactive Quick Poll Menu`);
              recordChatLog({
                slotId,
                phone: senderPhone10,
                senderName: parentMatch?.parentName || senderName,
                senderType,
                queryType: "WELCOME_PDF_AND_MENU",
                incomingText,
                replyPreview: "Sent Welcome Letter 2027 PDF + Quick Poll Menu (Next Message)",
              });
            } else {
              recordChatHistoryTurn(chatKey, incomingText, "Sent Welcome Letter 2027 PDF (English & Hindi)");
              recordChatLog({
                slotId,
                phone: senderPhone10,
                senderName: parentMatch?.parentName || senderName,
                senderType,
                queryType: "WELCOME_PDF",
                incomingText,
                replyPreview: "Sent Welcome Letter 2027 PDF (English & Hindi)",
              });
            }
            continue;
          }

          // Rule 9: Greeting / Menu Request ("0"/"Menu" anytime; Greeting sends Welcome PDF FIRST before Menu,
          // and auto-sends Menu once per 24h; also sends Welcome PDF + Menu on first generic non-school openers)
          const menuAgeSince24hMs = Date.now() - (lastAutoMenuSentAt.get(chatKey) || 0);
          const canSendAutoMenuIn24h = menuAgeSince24hMs >= 24 * 60 * 60 * 1000;
          const hasRecentBotConversationForMenu =
            Date.now() - (lastBotReplyAt.get(chatKey) || 0) < 20 * 60 * 1000 ||
            (chatHistoryMap.get(chatKey) || []).length > 0 ||
            Boolean(hasRecentSentFollowup(chatKey, senderPhone10));
          const looksLikeDirectSchoolOrStudent =
            looksLikeSchoolMessage(effectiveIncomingText) ||
            Boolean(verifiedBannerPrefix) ||
            hasMatchedStudentNameInText(effectiveIncomingText) ||
            /(?:\+?91[\s-]?)?[6-9]\d{9}\b/.test(effectiveIncomingText) ||
            Boolean(matchFeeChartRow(effectiveIncomingText, false));

          const looksLikeExplicitAdminPersonalAsk =
            Boolean(effectiveIncomingText) &&
            /(?:\bkahan\s*(?:ho|hain|hai|h)|kaha\s*(?:ho|hain|hai|h)|free\s*(?:ho|hain|hai)|busy\s*(?:ho|hain|hai)|kab\s*(?:free|mil|aa|aao)|aaj\s*kya|call\s*(?:karu|karein|uthao)|baat\s*kar|kaise\s*ho|kya\s*haal|bhai|dost|sir\s*kahan|nadim\s*(?:bhai|sir))/i.test(
              effectiveIncomingText
            ) &&
            !looksLikeSchoolMessage(effectiveIncomingText);

          if (
            isGreetingOrMenuCommand(effectiveIncomingText) &&
            !(isAdminPersonalAssistantSlot && !isRegisteredParent && !isExplicitMenuCommand(effectiveIncomingText))
          ) {
            awaitingFeeClassMap.delete(chatKey);
            awaitingVanInquiryMap.delete(chatKey);
            awaitingLeadCapture.delete(chatKey);
            const nowMs = Date.now();
            const lastWelcomePdfAt = welcomePdf2027SentAt.get(chatKey) || 0;
            const hasSentWelcomeV2 = Boolean(welcomePdfV2SentAt.get(chatKey));
            const shouldSendIntro =
              liveConfig.firstIntroEnabled !== false &&
              ((liveConfig.welcomeLetterOnFirstAnyMsg !== false && !hasSentWelcomeV2) ||
                !lastWelcomePdfAt ||
                nowMs - lastWelcomePdfAt > 30 * 24 * 60 * 60 * 1000);
            const hasReceivedPollMenuBefore = Array.from(sentPollMenuStore.values()).some(
              (p) => p && p.chatKey === chatKey
            );
            const needsFirstPollAfterUpgrade =
              liveConfig.pollMenuEnabled === true && !hasReceivedPollMenuBefore;
            if (
              shouldSendIntro ||
              isExplicitMenuCommand(effectiveIncomingText) ||
              (liveConfig.autoMenuOnHi && (canSendAutoMenuIn24h || needsFirstPollAfterUpgrade))
            ) {
              chatMenuActiveAt.set(chatKey, nowMs);
              lastAutoMenuSentAt.set(chatKey, nowMs);
              if (shouldSendIntro) {
                welcomePdfV2SentAt.set(chatKey, nowMs);
                welcomePdf2027SentAt.set(chatKey, nowMs);
                firstIntroSentAt.set(chatKey, nowMs);
              }
              scheduleChatStatePersist();
              if (shouldSendIntro) {
                await sendWelcomePdfAndTrack(verifiedBannerPrefix);
                await new Promise((r) => setTimeout(r, 1400));
              }
              await sendInteractivePollMenu({
                sock,
                slotId,
                chatJid,
                replyJid,
                chatKey,
                senderPhone10,
                senderName: parentMatch?.parentName || senderName,
                senderType,
                kind: "MAIN_MENU",
                isRegisteredParent,
                parentMatch,
                bannerPrefix: shouldSendIntro ? "" : verifiedBannerPrefix,
                incomingTextForFollowup: incomingText || "[Menu Request]",
              });
              recordChatHistoryTurn(chatKey, incomingText, shouldSendIntro ? "Sent First-Time Welcome PDF + Interactive Poll Menu" : "Sent Interactive Poll Main Menu");
              recordChatLog({
                slotId,
                phone: senderPhone10,
                senderName: parentMatch?.parentName || senderName,
                senderType,
                queryType: shouldSendIntro ? "INTRO_AND_MENU" : "MENU",
                incomingText,
                replyPreview: shouldSendIntro ? "Sent First-Time Welcome PDF + Poll Menu" : "Sent Interactive Poll Menu",
              });
              continue;
            }
          } else if (
            !isAdminPersonalAssistantSlot &&
            !isWhitelistedStaff &&
            !isRegisteredParent &&
            liveConfig.autoMenuOnHi &&
            canSendAutoMenuIn24h &&
            !hasRecentBotConversationForMenu &&
            !looksLikeDirectSchoolOrStudent
          ) {
            const nowMs = Date.now();
            chatMenuActiveAt.set(chatKey, nowMs);
            lastAutoMenuSentAt.set(chatKey, nowMs);
            const lastWelcomePdfAt = welcomePdf2027SentAt.get(chatKey) || 0;
            const hasSentWelcomeV2 = Boolean(welcomePdfV2SentAt.get(chatKey));
            const shouldSendIntro =
              liveConfig.firstIntroEnabled !== false &&
              ((liveConfig.welcomeLetterOnFirstAnyMsg !== false && !hasSentWelcomeV2) ||
                !lastWelcomePdfAt ||
                nowMs - lastWelcomePdfAt > 30 * 24 * 60 * 60 * 1000);
            if (shouldSendIntro) {
              welcomePdfV2SentAt.set(chatKey, nowMs);
              welcomePdf2027SentAt.set(chatKey, nowMs);
              firstIntroSentAt.set(chatKey, nowMs);
            }
            scheduleChatStatePersist();
            if (shouldSendIntro) {
              await sendWelcomePdfAndTrack("");
              await new Promise((r) => setTimeout(r, 1400));
            }
            await sendInteractivePollMenu({
              sock,
              slotId,
              chatJid,
              replyJid,
              chatKey,
              senderPhone10,
              senderName: senderName || "Visitor",
              senderType,
              kind: "MAIN_MENU",
              isRegisteredParent,
              parentMatch,
              incomingTextForFollowup: incomingText || "[Auto Menu]",
            });
            recordChatHistoryTurn(chatKey, incomingText, shouldSendIntro ? "Sent First-Time Welcome PDF + Initial Poll Menu" : "Sent Initial Poll Main Menu");
            recordChatLog({
              slotId,
              phone: senderPhone10,
              senderName: senderName || "Visitor",
              senderType,
              queryType: shouldSendIntro ? "INTRO_AND_MENU_24H" : "MENU_24H",
              incomingText,
              replyPreview: shouldSendIntro ? "Sent First-Time Welcome PDF + Initial Poll Menu" : "Sent Initial Poll Main Menu",
            });
            continue;
          } else if (
            isAdminPersonalAssistantSlot &&
            !isWhitelistedStaff &&
            !isRegisteredParent &&
            (!looksLikeDirectSchoolOrStudent || looksLikeExplicitAdminPersonalAsk)
          ) {
            scheduleOrRunAdminPersonalAssistant({
              sock,
              slotId,
              chatJid,
              replyJid,
              chatKey,
              senderPhone10,
              senderName,
              incomingText: effectiveIncomingText,
            });
            continue;
          }

          // Rule 9b: Direct Visitor New-Admission Fee Chart (NEVER hijacks Fee Slip, Student Lookup, or Phone messages!)
          if (!isRegisteredParent && !isWhitelistedStaff) {
            const vLower = String(effectiveIncomingText || "").toLowerCase();
            const hasStudentDocOrPhoneHint =
              /\b(slip|fee\s*slip|demand\s*slip|feeslip|rasid|raseed|rashid|receipt|recipt|resipt|reciept|parchi|dues|baki|paid|jama|id\s*card|i\s*card|icard|admit\s*card|hall\s*ticket|marksheet|mark\s*sheet|report\s*card|bonafide|bona\s*fide|study\s*certificate|document|documents|docoment|docoments|kagaj|kaagaj|roll\s*no|father|pita|attendance|homework|result|marks|timetable|teacher|mera\s*bach|meri\s*bach)\b/i.test(
                vLower
              ) || /(?:\+?91[\s-]?)?[6-9]\d{9}\b/.test(vLower);
            const asksAllClassChart =
              /(all\s*class|sabhi\s*class|poora\s*(?:fee\s*)?chart|full\s*chart|complete\s*(?:fee\s*)?chart)/i.test(vLower);
            const matchedDirectClass = !hasStudentDocOrPhoneHint ? matchFeeChartRow(effectiveIncomingText, false) : null;
            const isExplicitAdmissionFeeRequest =
              !hasStudentDocOrPhoneHint &&
              /(new\s*admission|naya\s*admission|admission\s*fee|admition\s*fee|dakhila|namankan)/i.test(vLower) &&
              !/(discount|discou|concession|sibling|chhoot|document|aadhar|birth|age|bus|van|route|hostel|scholarship|timing|syllabus|book|seat|upi|gpay|phonepe|paytm)/i.test(
                vLower
              );

            const isStandaloneClassQuery =
              Boolean(matchedDirectClass) &&
              !hasStudentDocOrPhoneHint &&
              vLower.trim().split(/\s+/).length <= 4 &&
              !/(discount|discou|concession|sibling|chhoot|bus|van|route|hostel|scholarship|timing|syllabus|book|seat|upi|gpay|phonepe|paytm|timetable|time\s*table|homework|result|marks|teacher)/i.test(
                vLower
              );

            if (
              asksAllClassChart ||
              isStandaloneClassQuery ||
              (matchedDirectClass && isExplicitAdmissionFeeRequest) ||
              (geminiClients.length === 0 && isExplicitAdmissionFeeRequest)
            ) {
              let visitorFeeReply = "";
              if (asksAllClassChart) {
                const info = getSchoolInfoVars();
                visitorFeeReply =
                  `${getIstGreeting()}! 🙏 *${info.schoolName} — Sabhi Classes ka Fee Chart:*\n\n` +
                  `${buildFeeChartLines()}\n\n` +
                  `📌 _Note: Kul Total me Admission ke samay **1 Month ki Advance Monthly Tuition Fee** bhi shamil hai. Registration/Admission fee sirf 1 baar lagti hai, aur saal ke baaki mahino me sirf Monthly Tuition Fee lagti hai._\n` +
                  `• Office Contact: *${info.contact}*\n_Kisi 1 class ka poora hisab dekhne ke liye Class likhein, ya Menu ke liye *0* bhejein._`;
              } else if (matchedDirectClass) {
                awaitingFeeClassMap.set(chatKey, { at: Date.now() });
                awaitingVanInquiryMap.set(chatKey, { at: Date.now(), step: "ASK_YES_NO", classRow: matchedDirectClass });
                visitorFeeReply = formatSingleClassAdmissionEstimate(matchedDirectClass, getSchoolInfoVars());
              } else {
                awaitingFeeClassMap.set(chatKey, { at: Date.now() });
                visitorFeeReply = buildAskFeeClassPrompt(getSchoolInfoVars());
              }

              const finalFeeReply = verifiedBannerPrefix + visitorFeeReply;
              await sendAndTrack(finalFeeReply);
              recordChatHistoryTurn(chatKey, incomingText, finalFeeReply);
              recordChatLog({
                slotId,
                phone: senderPhone10,
                senderName: senderName || "Visitor",
                senderType: "VISITOR",
                queryType: "FEE_ESTIMATE",
                incomingText,
                replyPreview: visitorFeeReply,
              });
              continue;
            }
          }

          // Rule 9c: Registered Parent Fee Reply & Promise Date Tracking (IST "5 tarikh" roll-forward + "next week" review flag)
          if (isRegisteredParent && !isWhitelistedStaff && effectiveIncomingText) {
            const promiseTrack = await handleInboundFeeReplyTracking({
              slotId,
              phone10: senderPhone10,
              senderName: parentMatch?.parentName || senderName,
              parentMatch,
              incomingText: effectiveIncomingText,
            });
            const isShortPromiseOnly =
              effectiveIncomingText.length <= 80 &&
              !isGreetingOrMenuCommand(effectiveIncomingText) &&
              parseMenuOptionChoice(effectiveIncomingText) === null &&
              !/(\?|kitna|kya|attendance|homework|result|marks|pdf|slip|receipt|bus|timetable|leave|chhutti)/i.test(
                effectiveIncomingText
              );

            if (promiseTrack.matchedOutbox && isShortPromiseOnly && promiseTrack.confidence === "EXACT") {
              const confirmReply =
                `${verifiedBannerPrefix}Dhanyawad *${parentMatch?.parentName || senderName || "Parent"}* ji! 🙏\n` +
                `Aapki fee jama karne ki tarikh *${promiseTrack.promiseDate}* note kar li gayi hai.\n` +
                `_Online UPI ya School Office me samay par jama karne par receipt turant WhatsApp par mil jayegi._`;
              await sendAndTrack(confirmReply);
              recordChatHistoryTurn(chatKey, incomingText, confirmReply);
              recordChatLog({
                slotId,
                phone: senderPhone10,
                senderName: parentMatch?.parentName || senderName,
                senderType,
                queryType: "FEE_PROMISE",
                incomingText,
                replyPreview: confirmReply,
              });
              continue;
            }
            if (promiseTrack.matchedOutbox && isShortPromiseOnly && promiseTrack.confidence === "AMBIGUOUS") {
              const reviewReply =
                `${verifiedBannerPrefix}Dhanyawad *${parentMatch?.parentName || senderName || "Parent"}* ji! 🙏\n` +
                `Hamne aapka sandesh note kar liya hai. Agar koi exact tarikh fix ho (jaise *5 tarikh* ya *Monday*), to kripya bata dein — warna School Office jald confirm kar lega.`;
              await sendAndTrack(reviewReply);
              recordChatHistoryTurn(chatKey, incomingText, reviewReply);
              recordChatLog({
                slotId,
                phone: senderPhone10,
                senderName: parentMatch?.parentName || senderName,
                senderType,
                queryType: "FEE_PROMISE_REVIEW",
                incomingText,
                replyPreview: reviewReply,
                needsFollowup: true,
              });
              continue;
            }
          }

          // Rule 9d: Layer-1 Zero-Call App Engine for Visitor School Lookups & Flexible Rural Fee Disambiguation
          if (!isRegisteredParent && !isWhitelistedStaff) {
            const qLower = String(effectiveIncomingText || "").toLowerCase().trim();
            const hasStudentOrVerifyContext =
              hasMatchedStudentNameInText(effectiveIncomingText) ||
              /(?:\+?91[\s-]?)?[6-9]\d{9}\b/.test(qLower) ||
              /\b(slip|demand\s*slip|feeslip|rasid|raseed|rashid|receipt|recipt|resipt|reciept|parchi|dues\s*slip|baki\s*slip|id\s*card|i\s*card|icard|admit\s*card|hall\s*ticket|marksheet|mark\s*sheet|report\s*card|bonafide|bona\s*fide|study\s*certificate|document|documents|docoment|docoments|kagaj|kaagaj|roll\s*no|father|pita|mera\s*bach|meri\s*bach|attendance|homework|result|marks|leave|chhutti\s*chahiye|bimar|bukhar|tabiyat|complaint|shikayat)\b/i.test(
                qLower
              );
            const matchedClassFeeRow = matchFeeChartRow(effectiveIncomingText, false);
            const isPureBareFeeInquiry =
              !matchedClassFeeRow &&
              qLower.split(/\s+/).length <= 5 &&
              (
                /^(fee|fees|feee|fe|fess|phis|paisa|paise|baki|bakaya|dues?|hisab)$/i.test(qLower) ||
                /^(?:fee|fees|feee|fe|fess|phis|paisa|paise|baki|bakaya|dues?|hisab)(?:[\s?]*(?:detail|details|deteles|kitna|kitni|kya|batao|bataiye|bataye|chahiye|hai|h|jama|dena|lagta|lagega|lagegi))*[\s?]*$/i.test(
                  qLower
                ) ||
                /^(?:kitna|kitni)\s*(?:fee|fees|fe|fess|phis|paisa|paise|baki|bakaya|dues?|jama|dena)(?:[\s?]*(?:hai|h|lagta|lagega|lagegi|batao|bataiye))*[\s?]*$/i.test(
                  qLower
                )
              );

            let zeroCallReply = "";
            let zeroCallTag = "APP_ZERO";

            if (isPureBareFeeInquiry && !hasStudentOrVerifyContext) {
              awaitingFeeClassMap.set(chatKey, { at: Date.now() });
              zeroCallReply = buildVisitorFeeDisambiguationReply(getSchoolInfoVars());
              zeroCallTag = "FEE_DISAMBIGUATE";
            } else if (
              !hasStudentOrVerifyContext &&
              matchedClassFeeRow &&
              (/\b(fee|fees|feee|fe|fess|phis|paisa|paise|kharch|charge|tuition|tution|monthly|admission|admition|class|kaksha|kitna|batao|bataiye|detail|details)\b/i.test(qLower) || qLower.split(/\s+/).length <= 6) &&
              !/(discount|discou|concession|sibling|chhoot|bus|van|route|hostel|scholarship|timing|syllabus|book|seat|upi|gpay)/i.test(
                qLower
              )
            ) {
              awaitingFeeClassMap.set(chatKey, { at: Date.now() });
              awaitingVanInquiryMap.set(chatKey, { at: Date.now(), step: "ASK_YES_NO", classRow: matchedClassFeeRow });
              zeroCallReply = formatSingleClassAdmissionEstimate(matchedClassFeeRow, getSchoolInfoVars());
              zeroCallTag = "FEE_CLASS_ZERO";
            } else if (!hasStudentOrVerifyContext && qLower.split(/\s+/).length <= 8) {
              if (/(timetable|time\s*table|period|exam\s*date|exam\s*kab)/i.test(qLower)) {
                zeroCallReply = formatTimetableReply(effectiveIncomingText);
                zeroCallTag = "TIMETABLE_ZERO";
              } else if (/(teacher|class\s*teacher|madam|faculty)/i.test(qLower)) {
                zeroCallReply = formatTeachersReply(effectiveIncomingText);
                zeroCallTag = "TEACHERS_ZERO";
              } else if (/(?:(?:\bschool\+?\s*app|\bnsta\s*app|\bapk\b|play\s*store)|(?:app\s*(?:ka\s*)?link|download\s*(?:the\s*)?app|app\s*download|install\s*app|app\s*(?:bhej|bhejo|chahiye|de\s*do|dijiye|link)))/i.test(qLower)) {
                zeroCallReply = formatAppLinkReply();
                zeroCallTag = "APP_LINK_ZERO";
              } else if (/(address|pata|location|map|kahan\s*hai|office\s*number|contact\s*number)/i.test(qLower)) {
                zeroCallReply = formatAddressContactReply();
                zeroCallTag = "ADDRESS_ZERO";
              } else if (/(bus|van|transport|gaadi|stop|route)/i.test(qLower) && !/(fee|admission|discount)/i.test(qLower)) {
                zeroCallReply = formatBusRoutesQueryReply(effectiveIncomingText, chatKey);
                zeroCallTag = "BUS_ZERO";
              } else if (/(kab\s*khulega|school\s*kab\s*open|reopen|opening\s*date|school\s*opening|session\s*start|class\s*kab\s*se\s*shuru|padhai\s*kab|classes?\s*start|school\s*kab\s*chalu)/i.test(qLower)) {
                zeroCallReply = formatSchoolOpeningReply();
                zeroCallTag = "OPENING_ZERO";
              } else if (/(notice|holiday|chhutti\s*hai|chutti\s*hai|kab\s*band)/i.test(qLower)) {
                zeroCallReply = formatHolidaysAndNoticesReply();
                zeroCallTag = "NOTICE_ZERO";
              }
            }

            if (zeroCallReply) {
              const fullZeroReply = verifiedBannerPrefix + zeroCallReply;
              await sendAndTrack(fullZeroReply);
              recordChatHistoryTurn(chatKey, incomingText, fullZeroReply);
              recordChatLog({
                slotId,
                phone: senderPhone10,
                senderName: senderName || "Visitor",
                senderType,
                queryType: zeroCallTag,
                incomingText,
                replyPreview: fullZeroReply,
              });
              continue;
            }
          }

          // Rule 10: Pure Casual Ack Filter (never silence real questions or force auto-menu over genuine messages!)
          const hasRecentBotConversation =
            Date.now() - (lastBotReplyAt.get(chatKey) || 0) < 20 * 60 * 1000 ||
            Boolean(hasRecentSentFollowup(chatKey, senderPhone10));
          const isPureCasualAck = /^(ok+|okay|kk|hmm+|acha|achha|thk|thik|theek|thanks|thank\s*you|dhanyawad|shukriya|bye|good\s*(night|bye)|gn|👍+|🙏+|👌+|❤️+)$/i.test(
            effectiveIncomingText.trim()
          );
          if (liveConfig.replyMode === "SMART_PERSONAL_SAFE" && isPureCasualAck && hasRecentBotConversation && !didJustVerify) {
            recordDebugEvent(slotId, "IGNORED_CASUAL_ACK", { senderType });
            continue;
          }

          // Rule 10b: Zero-Gemini On-Demand PDF Slip / Receipt Reply + Instant Local Student Data Reply
          if (isRegisteredParent && parentMatch) {
            const pdfSearchSource = didJustVerify
              ? [getRecentUserContextText(chatKey, 3, 15 * 60 * 1000), effectiveIncomingText].filter(Boolean).join("\n")
              : String(effectiveIncomingText || "");
            const asksForPdf = hasExplicitPdfIntent(pdfSearchSource, didJustVerify);

            if (asksForPdf) {
              try {
                const preferReceiptType = detectRequestedDocumentType(pdfSearchSource);
                const pdfRes = await sendVerifiedParentPdfSlip(parentMatch, senderPhone10, verifiedBannerPrefix, {
                  preferReceiptType,
                });
                if (pdfRes?.sent) continue;
              } catch (pdfErr) {
                console.warn("[Bot] On-demand PDF error:", pdfErr?.message || pdfErr);
              }
            }

            const instantDataReply = tryBuildInstantParentDataReply({
              chatKey,
              parentMatch,
              queryText: effectiveIncomingText,
              didJustVerify,
            });
            if (instantDataReply) {
              const fullInstantReply = verifiedBannerPrefix + instantDataReply;
              await sendAndTrack(fullInstantReply);
              recordChatHistoryTurn(chatKey, incomingText, fullInstantReply);
              recordChatLog({
                slotId,
                phone: senderPhone10,
                senderName: parentMatch?.parentName || senderName,
                senderType,
                queryType: "INSTANT_DATA",
                incomingText,
                replyPreview: fullInstantReply,
              });
              continue;
            }
          }

          // Rule 11: Layer-2 1-Call Hybrid Gemini AI + Layer-3 Quota-Exhausted Auto-Fallback Shield
          const aiOutcome = await generateSmartSchoolReply({
            slotId,
            chatKey,
            senderPhone10,
            senderName: parentMatch?.parentName || senderName,
            senderType,
            incomingText: effectiveIncomingText,
          });

          // Layer-3: If Gemini failed/quota exhausted, activate offline multi-turn verification wizard before fallback
          if (aiOutcome?.geminiFailed && !isWhitelistedStaff && !isRegisteredParent) {
            const offlineAlt = await tryVerifyOrPromptAlternateParent({
              slotId,
              chatKey,
              senderPhone10,
              senderName,
              incomingText,
            });
            if (offlineAlt.handled) {
              await sendAndTrack(offlineAlt.reply);
              recordChatHistoryTurn(chatKey, incomingText, offlineAlt.reply);
              recordChatLog({
                slotId,
                phone: senderPhone10,
                senderName,
                senderType: "VISITOR",
                queryType: "ALT_VERIFY_OFFLINE",
                incomingText,
                replyPreview: offlineAlt.reply,
              });
              continue;
            }
            if (offlineAlt.justVerified && offlineAlt.verifiedSession) {
              const offParent = offlineAlt.verifiedSession;
              const offKids = (offParent.students || []).map((s) => `${s.name} (${s.className})`).join(", ");
              const offBanner = `✅ *Verification Poora — 100% ${makeProgressBar(100)}*\n(${offKids})\n\n`;
              const offCombinedReq = `${getRecentUserContextText(chatKey, 3, 15 * 60 * 1000)}\n${offlineAlt.forwardText || incomingText}`.toLowerCase();
              const offWantsPdf = hasExplicitPdfIntent(offCombinedReq, true);
              if (offWantsPdf) {
                try {
                  const offPdfRes = await sendVerifiedParentPdfSlip(offParent, senderPhone10, offBanner, {
                    preferReceiptType: detectRequestedDocumentType(offCombinedReq),
                  });
                  if (offPdfRes?.sent) continue;
                } catch {}
              }
              const offCard =
                tryBuildInstantParentDataReply({
                  chatKey,
                  parentMatch: offParent,
                  queryText: offlineAlt.forwardText || incomingText,
                  didJustVerify: true,
                }) || handleMenuOptionReply({ chatKey, choice: 1, isRegisteredParent: true, parentMatch: offParent });
              if (offCard) {
                const fullOff = offBanner + offCard;
                await sendAndTrack(fullOff);
                recordChatHistoryTurn(chatKey, incomingText, fullOff);
                recordChatLog({
                  slotId,
                  phone: senderPhone10,
                  senderName: offParent.parentName || senderName,
                  senderType: "PARENT",
                  queryType: "INSTANT_DATA_OFFLINE",
                  incomingText,
                  replyPreview: fullOff,
                });
                continue;
              }
            }
          }

          if (aiOutcome?.requestPdfSlip && (aiOutcome.pdfParentMatch || (isRegisteredParent && parentMatch))) {
            const targetPdfParent = aiOutcome.pdfParentMatch || parentMatch;
            let sentPdfFromAi = { sent: false, noticeSent: false };
            try {
              sentPdfFromAi = await sendVerifiedParentPdfSlip(targetPdfParent, senderPhone10, verifiedBannerPrefix, {
                preferReceiptType: aiOutcome.requestPdfDocType || detectRequestedDocumentType(effectiveIncomingText),
              });
              if (sentPdfFromAi?.sent) continue;
            } catch (pdfErr) {
              console.warn("[Bot] Hybrid PDF error:", pdfErr?.message || pdfErr);
            }
            // Never send Gemini's optimistic "bhej raha hu" text when PDF delivery actually failed
            const info = getSchoolInfoVars();
            const honestFailMsg =
              `${verifiedBannerPrefix}⚠️ *${info.schoolName} — PDF Delivery Notice*\n\n` +
              `Abhi requested PDF document generate/send karne me samasya aayi hai। Kripya dubara *PDF* likhein ya School Office *${info.contact}* par sampark karein.`;
            await sendAndTrack(honestFailMsg);
            recordChatLog({
              slotId,
              phone: senderPhone10,
              senderName: targetPdfParent?.parentName || senderName,
              senderType,
              queryType: "PDF_SEND_RETRY",
              incomingText,
              replyPreview: honestFailMsg,
            });
            continue;
          }

          const aiReply = typeof aiOutcome === "string" ? aiOutcome : aiOutcome?.reply;
          if (aiReply) {
            const fullAiReply = verifiedBannerPrefix + aiReply;
            await sendAndTrack(fullAiReply);
            if (!isRegisteredParent && !isWhitelistedStaff) {
              const aiLower = String(aiReply || "").toLowerCase();
              const inferredClass =
                matchFeeChartRow(effectiveIncomingText, false) ||
                matchFeeChartRow(aiReply, false) ||
                awaitingVanInquiryMap.get(chatKey)?.classRow ||
                null;
              if (/(?:village|gaon|gaav|gram)\s*(?:ka\s*)?naam/i.test(aiLower)) {
                awaitingVanInquiryMap.set(chatKey, {
                  at: Date.now(),
                  step: "ASK_VILLAGE",
                  classRow: inferredClass,
                });
              } else if (/(?:van|bus)\s*(?:suvidha|facility)?\s*chahiye/i.test(aiLower)) {
                awaitingVanInquiryMap.set(chatKey, {
                  at: Date.now(),
                  step: "ASK_YES_NO",
                  classRow: inferredClass,
                });
              }
            }
            if (aiOutcome?.geminiFailed) {
              recordChatHistoryTurn(chatKey, incomingText, fullAiReply);
            }
            recordChatLog({
              slotId,
              phone: senderPhone10,
              senderName: parentMatch?.parentName || senderName,
              senderType,
              queryType: (typeof aiOutcome === "object" && aiOutcome?.queryTag) || "AI",
              incomingText,
              replyPreview: fullAiReply,
              needsFollowup: Boolean(typeof aiOutcome === "object" && aiOutcome?.needsFollowup),
            });
          }
        } catch (err) {
          console.error(`[Slot ${slotId}] Message handler error:`, err?.message || err);
        }
      }
    });
  } catch (err) {
    st.starting = false;
    st.status = "ERROR";
    st.lastError = err?.message || "Socket start failed";
    scheduleSlotRestart(slotId, 8000);
  }
}

async function handleSirRoutineCommand({ slotId, incomingText, phone }) {
  const txt = String(incomingText || "").trim();
  if (!txt.startsWith("#")) return null;

  const routineSetMatch = txt.match(/^#(?:routine|chart|schedule)\s+([\s\S]+)$/i);
  if (routineSetMatch) {
    const newChart = routineSetMatch[1].trim().slice(0, 1500);
    liveConfig.dailyRoutineChart = newChart;
    await persistRoutineAndStatusToSupabase({ dailyRoutineChart: newChart });
    const confirm = `✅ *Daily Life Routine Chart Save Ho Gaya!*\n\n${newChart}\n\n_Ab AI isi time chart ke hisab se kisi ko bhi jawab dega. Dekhne ke liye *#mychart* bhejein._`;
    recordChatLog({
      slotId,
      phone,
      senderName: "Sir (Routine)",
      senderType: "STAFF",
      queryType: "ROUTINE",
      incomingText: txt,
      replyPreview: confirm,
    });
    return confirm;
  }

  if (/^#(?:mychart|showroutine|routine)$/i.test(txt)) {
    const activeNote = getActiveSirStatusNote();
    const activeLive = getActiveAdminLiveNote();
    const chartText = liveConfig.dailyRoutineChart || "Abhi koi Daily Chart save nahi hai.";
    return (
      `📅 *Sir ka Live Status & Daily Chart:*\n` +
      (activeLive ? `• *1st Priority Live Update:* "${activeLive.text}"\n` : "") +
      `• *Quick Mode Status:* *${activeNote || liveConfig.sirLiveStatus?.mode || "AUTO"}*\n\n` +
      `*2nd Priority Daily Routine Chart:*\n${chartText}\n\n` +
      `_Badalne ke liye: *#routine 8-9 Drive, 9-12 Class, 4-7 Free* | Turant status: *#drive*, *#class*, *#busy 30*, *#free* | Ya apni chat me seedha likhein jaise "Aaj 4 baje tak bazaar me hu"_`
    );
  }

  const modeMatch = txt.match(/^#(drive|driving|class|meeting|busy)(?:\s+(\d{1,3}))?(?:\s+([\s\S]+))?$/i);
  if (modeMatch) {
    const rawKey = modeMatch[1].toUpperCase();
    const mode = rawKey === "DRIVING" ? "DRIVING" : rawKey;
    const mins = Math.min(480, Math.max(5, Number(modeMatch[2] || 60)));
    const customText = String(modeMatch[3] || "").trim();
    const nextStatus = {
      mode,
      customText,
      untilMs: Date.now() + mins * 60 * 1000,
    };
    liveConfig.sirLiveStatus = nextStatus;
    await persistRoutineAndStatusToSupabase({ sirLiveStatus: nextStatus });
    const note = getActiveSirStatusNote();
    const confirm = `✅ *Status ON (${mode} — ${mins} min):*\n${note}\n\n_Wapas normal karne ke liye *#free* likhein._`;
    recordChatLog({
      slotId,
      phone,
      senderName: "Sir (Status)",
      senderType: "STAFF",
      queryType: "STATUS",
      incomingText: txt,
      replyPreview: confirm,
    });
    return confirm;
  }

  if (/^#(?:free|auto)$/i.test(txt)) {
    const nextStatus = { mode: "AUTO", customText: "", untilMs: 0 };
    const clearedNote = { text: "", summary: "", setAt: 0, expiresAt: 0, isBusyNow: false, source: "" };
    liveConfig.sirLiveStatus = nextStatus;
    liveConfig.adminLiveNote = clearedNote;
    await persistRoutineAndStatusToSupabase({ sirLiveStatus: nextStatus, adminLiveNote: clearedNote });
    const confirm = `🟢 *Sir Status: FREE / AUTO*\nLive note clear kar diya gaya hai. Ab Bot aapke Daily Routine Chart & School rules ke hisab se jawab dega.`;
    recordChatLog({
      slotId,
      phone,
      senderName: "Sir (Status)",
      senderType: "STAFF",
      queryType: "STATUS",
      incomingText: txt,
      replyPreview: confirm,
    });
    return confirm;
  }

  return null;
}

async function handleAdminNaturalSelfChatUpdate({ slotId, incomingText, phone }) {
  const txt = String(incomingText || "").trim();
  if (!txt || txt.startsWith("#") || txt.startsWith("/")) return null;
  if (liveConfig.adminPersonalAssistantEnabled === false) return null;

  const lower = txt.toLowerCase().trim();

  // Check status shortcut in own chat
  if (/^(?:aaj\s*ka\s*status|abhi\s*kya\s*status\s*hai|my\s*status|mera\s*status|mera\s*routine|daily\s*routine|live\s*update\s*kya\s*hai)\??$/i.test(lower)) {
    const activeLive = getActiveAdminLiveNote();
    const activeMode = getActiveSirStatusNote();
    const chart = liveConfig.dailyRoutineChart || "Abhi Dashboard me koi Daily Routine save nahi hai.";
    return (
      `📋 *Admin Personal Assistant (Slot ${getAdminSlotId()}) — Live Status:*\n` +
      `• *1st Priority (WhatsApp Live Update):* ${activeLive ? `"${activeLive.text}"` : "_Koi taaza update nahi_"}\n` +
      `• *Busy Mode:* ${activeMode || liveConfig.sirLiveStatus?.mode || "AUTO (Free)"}\n` +
      `• *Smart Wait:* ${Math.round(Number(liveConfig.adminSmartWaitSec || 35))} sec\n\n` +
      `*2nd Priority (Dashboard Daily Routine):*\n${chart}\n\n` +
      `_Naya update likhne ke liye bas normal message bhejein (jaise "Aaj 4 baje tak Patna me hu"), ya clear karne ke liye *"ab free hu"* likhein._`
    );
  }

  // Natural phrases to clear today's busy/live override
  if (
    /^(?:ab\s*)?(?:main\s*|mai\s*)?(?:free\s*(?:hu|hun|hoon|ho\s*gaya|ho\s*gayi)|khali\s*(?:hu|hun|hoon)|status\s*clear|note\s*clear|update\s*clear|routine\s*normal|ghar\s*aa\s*gaya|school\s*aa\s*gaya|aa\s*gaya\s*(?:hu|hoon)?|wapas\s*aa\s*gaya)[.!\s]*$/i.test(
      lower
    )
  ) {
    const nextStatus = { mode: "AUTO", customText: "", untilMs: 0 };
    const clearedNote = { text: "", summary: "", setAt: 0, expiresAt: 0, isBusyNow: false, source: "" };
    liveConfig.sirLiveStatus = nextStatus;
    liveConfig.adminLiveNote = clearedNote;
    await persistRoutineAndStatusToSupabase({ sirLiveStatus: nextStatus, adminLiveNote: clearedNote });
    return `🟢 *Live Update Clear Ho Gaya!*\nAb Slot ${getAdminSlotId()} AI aapke *Dashboard Daily Life Routine Chart* aur *Smart Wait (${liveConfig.adminSmartWaitSec || 35}s)* ke hisab se jawab dega.`;
  }

  // Guard against random saved notes, links, standalone numbers, or huge forwards
  if (/^https?:\/\//i.test(txt) || /^\+?\d{7,15}$/.test(txt) || txt.length > 420) {
    return null;
  }

  const hasExplicitPrefix = /^(?:note|status|update|schedule|aaj\s*ka\s*(?:kaam|plan|schedule)|live)\s*[:-]/i.test(txt);
  const hasScheduleOrStatusIntent =
    /\b(busy|bzy|byzy|vyast|free|kaam|kam|meeting|miting|class|padha|padhai|drive|driving|gaadi|bike|car|safar|ja\s*rah|jaa\s*rah|jara|nikal|aaunga|aunga|pahunch|patna|chhapra|chapra|siwan|nagra|bazar|bazaar|market|bank|office|school|ghar|hospital|doctor|dawai|program|shadi|function|inspection|exam|copy\s*check|call\s*(?:mat|na|nahi|nhi|baad)|phone\s*(?:nahi|nhi|silent)|reply\s*(?:baad|der|nahi)|bahar\s*(?:hu|hun|hoon|ja|jaa))\b/i.test(
      lower
    );
  const hasTimeAnchor =
    /\b(aaj|today|abhi|is\s*waqt|filhal|subah|dopahar|sham|shaam|raat|baje|pm|am|ghante|minute|min|kal|tab\s*tak|jab\s*tak|\d{1,2}[:.]\d{2})\b/i.test(
      lower
    );
  const wordCount = txt.split(/\s+/).filter(Boolean).length;

  if (!hasExplicitPrefix && !(hasScheduleOrStatusIntent && (hasTimeAnchor || wordCount >= 3))) {
    return null;
  }

  const cleanNoteText = txt
    .replace(/^(?:note|status|update|schedule|live)\s*[:-]\s*/i, "")
    .trim()
    .slice(0, 360);
  if (!cleanNoteText) return null;

  const saysFreeNow =
    /\b(?:abhi\s*free|free\s*hu\s*ab|bilkul\s*free|khali\s*hu)\b/i.test(lower) &&
    !/\b(?:baje\s*free|baad\s*free|tak\s*busy|tak\s*kaam|ke\s*baad\s*free)\b/i.test(lower);
  const isBusyNow =
    !saysFreeNow &&
    /\b(busy|bzy|byzy|vyast|kaam|meeting|miting|class|drive|driving|gaadi|ja\s*rah|jaa\s*rah|jara|nikal|bahar|hospital|doctor|bank|market|bazar|bazaar|patna|chhapra|siwan|nahi\s*utha|silent|baad\s*me|tak\s*free)\b/i.test(
      lower
    );

  const nextLiveNote = {
    text: cleanNoteText,
    summary: cleanNoteText.slice(0, 140),
    setAt: Date.now(),
    expiresAt: getIstEndOfDayMs(),
    isBusyNow,
    source: "WHATSAPP_SELF",
  };
  liveConfig.adminLiveNote = nextLiveNote;
  await persistRoutineAndStatusToSupabase({ adminLiveNote: nextLiveNote });

  recordChatLog({
    slotId,
    phone,
    senderName: "Admin (Self Live Note)",
    senderType: "STAFF",
    queryType: "ADMIN_LIVE_NOTE",
    incomingText: txt,
    replyPreview: cleanNoteText,
  });

  return (
    `📝 *Aaj ka Live Update Save Ho Gaya! (1st Priority)*\n` +
    `"${cleanNoteText}"\n` +
    `• Mode: ${isBusyNow ? "⚡ *Busy (Slot " + getAdminSlotId() + " AI turant reply karega)*" : "⏳ *Normal (Smart Wait active)*"}\n` +
    `• _Clear karne ke liye bas *"ab free hu"* likh dein._`
  );
}

function buildAdminPersonalFallbackReply({ incomingText = "" }) {
  const greet = getIstGreeting();
  const activeLiveNote = getActiveAdminLiveNote();
  const sirStatusNote = getActiveSirStatusNote();
  const ownerName = getSlotOwnerName(getAdminSlotId()) || "Sir";
  const lower = String(incomingText || "").toLowerCase();

  if (activeLiveNote) {
    return (
      `${greet}! 🙏 Main *${ownerName}* ka Personal AI Assistant hoon.\n\n` +
      `📌 *Aaj ka Live Update:* ${activeLiveNote.text}\n\n` +
      `Abhi ${ownerName} phone par uplabdh nahi hain — aap apna zaroori sandesh yahin chhod dein, free hote hi woh khud dekh lenge.`
    );
  }
  if (sirStatusNote) {
    return (
      `${greet}! 🙏 Main *${ownerName}* ka Personal AI Assistant hoon.\n\n` +
      `ℹ️ ${sirStatusNote}\n\n` +
      `Aap apna sandesh yahin likh dein, free hote hi ${ownerName} reply karenge.`
    );
  }
  if (liveConfig.dailyRoutineChart && /(kahan|kaha|free|busy|kab|time|routine|mil|call|baat)/i.test(lower)) {
    return (
      `${greet}! 🙏 Main *${ownerName}* ka Personal AI Assistant hoon.\n\n` +
      `📅 *Daily Schedule ke hisab se:*\n${liveConfig.dailyRoutineChart}\n\n` +
      `${ownerName} abhi phone se door hain — free hote hi aapka message dekh kar reply karenge.`
    );
  }
  return (
    `${greet}! 🙏 Main *${ownerName}* ka Personal AI Assistant hoon.\n` +
    `${ownerName} abhi thoda vyast hain / phone par nahi hain. Kripya apna kaam ya zaroori sandesh yahin likh dein — free hote hi woh turant reply karenge.`
  );
}

async function generateAdminPersonalAssistantReply({
  slotId,
  chatKey,
  senderPhone10,
  senderName,
  incomingText,
}) {
  const fallback = buildAdminPersonalFallbackReply({ incomingText });
  if (geminiClients.length === 0) {
    return fallback;
  }

  const istNow = getIstTimeSummary();
  const greet = getIstGreeting();
  const ownerName = getSlotOwnerName(slotId) || "Admin Sir";
  const activeLiveNote = getActiveAdminLiveNote();
  const sirStatusNote = getActiveSirStatusNote();
  const info = getSchoolInfoVars();
  const history = chatHistoryMap.get(chatKey) || [];
  const formattedHistory = history
    .slice(-8)
    .map((h) => `${h.role === "user" ? "User" : "Assistant"}: ${h.text}`)
    .join("\n");

  const priority1Block = activeLiveNote
    ? `[PRIORITY 1 — ADMIN'S RECENT WHATSAPP LIVE UPDATE (${formatIstShortTimeFromMs(activeLiveNote.setAt)})]:\n"${activeLiveNote.text}"`
    : "[PRIORITY 1 — ADMIN'S RECENT WHATSAPP LIVE UPDATE]: Koi taaza live update nahi hai.";
  const modeOverrideBlock = sirStatusNote
    ? `[QUICK STATUS OVERRIDE]: ${sirStatusNote}`
    : "";
  const priority2Block = liveConfig.dailyRoutineChart
    ? `[PRIORITY 2 — PERMANENT DAILY LIFE ROUTINE CHART]:\n${liveConfig.dailyRoutineChart}`
    : "[PRIORITY 2 — PERMANENT DAILY LIFE ROUTINE CHART]: Koi chart set nahi hai.";

  const prompt =
    `Tum *${ownerName}* (Admin — ${info.schoolName}) ke smart, vinamra aur bharosemand *Personal WhatsApp AI Assistant (NSTA AI)* ho.\n` +
    `Abhi ka India Samay (IST): ${istNow} | Greeting: ${greet}\n` +
    `Sender Name: ${senderName || "Contact"}\n\n` +
    `${priority1Block}\n` +
    (modeOverrideBlock ? `${modeOverrideBlock}\n` : "") +
    `${priority2Block}\n\n` +
    (liveConfig.liveNotice ? `[SCHOOL LIVE NOTICE]: ${liveConfig.liveNotice}\n` : "") +
    (liveConfig.schoolFaqKnowledge ? `[SCHOOL FAQ]: ${liveConfig.schoolFaqKnowledge.slice(0, 700)}\n` : "") +
    `STRICT NIYAM:\n` +
    `1. PRIORITY RULE: Agar PRIORITY 1 (taaza WhatsApp Live Update) ya Quick Status Override maujood hai, to HAMESHA usko 1st priority de kar batao ki ${ownerName} abhi kahan hain / kya kar rahe hain / kab free honge. Jab PRIORITY 1 khali ho tab PRIORITY 2 (Daily Life Routine Chart) + abhi ka samay dekh kar jawab do.\n` +
    `2. Agar user ne koi samanya sawal (general knowledge, photo ke baare me, school timing/address, ya normal baat) puchha hai jiska jawab tumhe pakka pata hai, to saaf aur madadgar jawab do.\n` +
    `3. KABHI ${ownerName} ke naam par paise/udhar, OTP, private password, ya kisi pakki mulakat/commitment ka jhootha wada mat karo — aisi chiz par vinamrata se kaho ki aap apna message chhod dein, ${ownerName} free hote hi khud confirm karenge.\n` +
    `4. Jawab chhota, polite aur natural rakho (2–4 lines, jis bhasha me message aaya ho — Hinglish/Hindi/English). Kabhi "Namaste" mat likhna; zaroorat ho to "${greet}" bolo.\n` +
    (formattedHistory ? `\nPichhli Baatcheet:\n${formattedHistory}\n` : "") +
    `\nNaya Message: "${incomingText}"`;

  try {
    const response = await generateContentWithRotation({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      systemInstruction: `Tum ${ownerName} ke Personal WhatsApp AI Assistant ho. Vinamra, short aur sachcha jawab do.`,
      temperature: 0.35,
      maxOutputTokens: 700,
    });
    const text = String(response?.text || "").replace(/\[\[ACTION_JSON:[\s\S]*?\]\]/gi, "").trim();
    return text || fallback;
  } catch (err) {
    console.warn(`[Slot ${slotId}] Admin Personal Assistant Gemini fallback:`, err?.message || err);
    return fallback;
  }
}

function scheduleOrRunAdminPersonalAssistant({
  sock,
  slotId,
  chatJid,
  replyJid,
  chatKey,
  senderPhone10 = "",
  senderName = "",
  incomingText = "",
  prebuiltReply = "",
  queryTypeOverride = "",
}) {
  const isBusyNow = isAdminCurrentlyBusyNow() && liveConfig.adminBusyInstantReply !== false;
  const waitSec = Math.min(120, Math.max(10, Number(liveConfig.adminSmartWaitSec || 35)));
  const delayMs = isBusyNow ? 800 : waitSec * 1000;

  const prev = pendingPersonalWaitTimers.get(chatKey);
  const combinedTexts = prev?.texts ? [...prev.texts] : [];
  if (incomingText) combinedTexts.push(incomingText);
  if (prev?.timer) {
    try {
      clearTimeout(prev.timer);
    } catch {}
  }

  const scheduledAt = Date.now();
  const executeReply = async () => {
    pendingPersonalWaitTimers.delete(chatKey);
    const activeSlot = slotStates[slotId];
    const activeSock = activeSlot?.sock || sock;
    if (!activeSock || !liveConfig.enabled || liveConfig.slots?.[slotId]?.enabled === false) return;
    if (liveConfig.adminPersonalAssistantEnabled === false) return;
    if ((lastManualAdminMsgAt.get(chatKey) || 0) >= scheduledAt) {
      recordDebugEvent(slotId, "ADMIN_PA_CANCELLED_MANUAL_REPLY", { phone: senderPhone10 });
      return;
    }
    if (Date.now() < (humanPausedUntil.get(chatKey) || 0)) {
      recordDebugEvent(slotId, "ADMIN_PA_CANCELLED_PAUSED", { phone: senderPhone10 });
      return;
    }

    const joinedInput = combinedTexts.join("\n").trim() || incomingText;
    const replyText =
      prebuiltReply ||
      (await generateAdminPersonalAssistantReply({
        slotId,
        chatKey,
        senderPhone10,
        senderName,
        incomingText: joinedInput,
      }));
    if (!replyText) return;

    if (
      liveConfig.firstIntroEnabled !== false &&
      liveConfig.welcomeLetterOnFirstAnyMsg !== false &&
      !welcomePdfV2SentAt.get(chatKey)
    ) {
      await dispatchWelcomeLetterPdfToChat({
        sock: activeSock,
        slotId,
        chatJid,
        replyJid,
        chatKey,
        senderPhone10,
        senderName: senderName || "Contact",
        senderType: "VISITOR",
        isRegisteredParent: false,
        parentMatch: null,
        prefix: "",
        incomingText: joinedInput,
      });
      await new Promise((r) => setTimeout(r, 900));
    }

    await sendSocketTextMessage({
      sock: activeSock,
      slotId,
      chatJid,
      replyJid,
      chatKey,
      senderPhone10,
      senderName: senderName || "Contact",
      senderType: "VISITOR",
      text: replyText,
    });
    recordChatHistoryTurn(chatKey, joinedInput, replyText);
    recordChatLog({
      slotId,
      phone: senderPhone10,
      senderName: senderName || "Contact",
      senderType: "VISITOR",
      queryType: queryTypeOverride || (isBusyNow ? "ADMIN_PA_BUSY" : "ADMIN_PA_WAIT"),
      incomingText: joinedInput,
      replyPreview: replyText,
    });
  };

  const timer = setTimeout(() => {
    void executeReply().catch((err) => {
      console.warn(`[Slot ${slotId}] Admin PA delayed reply error:`, err?.message || err);
    });
  }, delayMs);

  pendingPersonalWaitTimers.set(chatKey, {
    timer,
    scheduledAt,
    slotId,
    texts: combinedTexts,
  });

  recordDebugEvent(slotId, isBusyNow ? "ADMIN_PA_INSTANT_BUSY" : "ADMIN_PA_WAIT_SCHEDULED", {
    waitSec: isBusyNow ? 0 : waitSec,
    phone: senderPhone10 || "",
  });
}

async function handleSirDraftHelperCommand({ slotId, incomingText, phone }) {
  const txt = String(incomingText || "").trim();
  const draftMatch = txt.match(/^#(?:ai|draft)\s+([\s\S]+)$/i);
  if (!draftMatch) return null;
  const userRequest = draftMatch[1].trim();
  if (!userRequest) return null;

  const info = getSchoolInfoVars();
  if (geminiClients.length === 0) {
    return `⚠️ Gemini AI key abhi active nahi hai, isliye draft nahi ban saka.`;
  }

  const staffHits = searchStudentsForStaff({ query: userRequest });
  const studentContext =
    staffHits.length > 0
      ? `\n[MATCHING STUDENT RECORD]:\n${JSON.stringify(staffHits.slice(0, 3)).slice(0, 1800)}\n`
      : "";
  const links = buildWebsiteLinks(info);
  const prompt =
    `Tum ${info.schoolName} ke Principal/Admin Sir ke personal WhatsApp Draft Assistant ho.\n` +
    `Sir ne apni khud ki chat me yeh message draft banane ko kaha hai: "${userRequest}"\n` +
    `${studentContext}` +
    `School Contact: ${info.contact} | Website: ${links.home} | Admission Form: ${links.admission} | Fees: ${links.fees}\n` +
    `NIYAM:\n` +
    `1. Sirf ek saaf, vinamra, ready-to-forward WhatsApp message likh kar do jise Sir seedha copy/forward karke parent/user ko bhej sakein.\n` +
    `2. Koi [[ACTION_JSON:...]] tag ya extra explanation mat likho — sirf final ready message do.\n` +
    `3. Agar upar matching student data diya ho to asli fee/class/dues use karo, nakli number mat banao.`;

  try {
    const response = await generateContentWithRotation({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      systemInstruction: liveConfig.systemPrompt,
      temperature: 0.35,
      maxOutputTokens: 900,
    });
    const draftText = String(response?.text || "").replace(/\[\[ACTION_JSON:[\s\S]*?\]\]/gi, "").trim();
    if (!draftText) return `⚠️ Draft generate nahi ho paya — thoda aur detail likh kar dubara try karein.`;
    recordChatLog({
      slotId,
      phone,
      senderName: "Sir (#ai Draft)",
      senderType: "STAFF",
      queryType: "SIR_DRAFT",
      incomingText: txt,
      replyPreview: draftText,
    });
    return `✍️ *Ready-to-Forward Reply Draft:*\n\n${draftText}\n\n_(Copy ya Forward karke bhej dein)_`;
  } catch (err) {
    console.warn("[Bot] #ai draft helper warning:", err?.message || err);
    return `⚠️ Abhi Gemini API busy hai — thodi der baad dubara #ai likh kar try karein.`;
  }
}

// ── EXPRESS SERVER & QR DASHBOARD ─────────────────────────────────────────────
const app = express();
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,x-bot-pin");
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});
app.use(express.json({ limit: "4mb" }));

function checkPin(req, res) {
  if (!BOT_DASHBOARD_PIN) return true;
  const given = String(req.query?.pin || req.headers["x-bot-pin"] || "").trim();
  if (given === BOT_DASHBOARD_PIN) return true;
  if (String(req.path || "").startsWith("/api/")) {
    res.status(401).json({ ok: false, error: "Bot Dashboard PIN galat hai" });
    return false;
  }
  res.status(401).send(
    `<!doctype html><html><body style="font-family:sans-serif;background:#020617;color:#fff;padding:32px;text-align:center;">
      <h2>Bot QR Protected</h2>
      <p>URL me <code>?pin=YOUR_PIN</code> lagakar kholein.</p>
    </body></html>`
  );
  return false;
}

app.get("/", (_req, res) => {
  const slotsJson = {};
  for (const id of ALL_SLOT_IDS) {
    slotsJson[id] = {
      enabled: liveConfig.slots[id]?.enabled !== false,
      label: liveConfig.slots[id]?.label || `Number ${id}`,
      status: slotStates[id].status,
      phone: slotStates[id].connectedPhone || null,
      repliedCount: slotStates[id].repliedCount,
      voiceCount: slotStates[id].voiceCount,
    };
  }
  const geminiStatus = buildGeminiStatusPayload();
  res.json({
    ok: true,
    service: `SCHOOL+ Up to ${MAX_SLOTS}-Number WhatsApp AI Bot (Baileys v7 + Voice + Vision OCR + Safe 24h Follow-Up)`,
    version: "3.5.2",
    maxSlots: MAX_SLOTS,
    hasGeminiKey: geminiClients.length > 0,
    geminiKeyCount: geminiClients.length,
    geminiStatus,
    model: workingGeminiModel || GEMINI_MODEL,
    fallbackModel: GEMINI_FALLBACK_MODEL,
    schoolId: SCHOOL_ID,
    enabled: liveConfig.enabled,
    replyMode: liveConfig.replyMode,
    autoMenuOnHi: liveConfig.autoMenuOnHi,
    pollMenuEnabled: liveConfig.pollMenuEnabled,
    activePollCount: sentPollMenuStore.size,
    voiceNoteEnabled: liveConfig.voiceNoteEnabled,
    leadCaptureEnabled: liveConfig.leadCaptureEnabled,
    enableAiActions: liveConfig.enableAiActions,
    autoFollowup24hEnabled: liveConfig.autoFollowup24hEnabled,
    aiSignatureEnabled: liveConfig.aiSignatureEnabled,
    humanPauseMinutes: Number(liveConfig.humanPauseMinutes ?? 5),
    replyEveryoneOnlyStopOnCmd: liveConfig.replyEveryoneOnlyStopOnCmd !== false,
    welcomeLetterOnFirstAnyMsg: liveConfig.welcomeLetterOnFirstAnyMsg !== false,
    hasLocationUrl: Boolean(liveConfig.schoolLocationUrl),
    sirStatusMode: liveConfig.sirLiveStatus?.mode || "AUTO",
    adminSlotId: getAdminSlotId(),
    adminPersonalAssistantEnabled: liveConfig.adminPersonalAssistantEnabled !== false,
    adminSmartWaitSec: Number(liveConfig.adminSmartWaitSec || 35),
    hasAdminLiveNote: Boolean(getActiveAdminLiveNote()),
    hasDailyRoutineChart: Boolean(liveConfig.dailyRoutineChart),
    hasSchoolFaqKnowledge: Boolean(liveConfig.schoolFaqKnowledge),
    parentsSynced: Object.keys(parentDirectory).length,
    studentsIndexed: studentSearchIndex.length,
    hasServiceRoleKey: Boolean(SUPABASE_SERVICE_ROLE_KEY),
    syncDiagnostic: !SUPABASE_SERVICE_ROLE_KEY
      ? "MISSING_SUPABASE_SERVICE_ROLE_KEY"
      : studentSearchIndex.length === 0
      ? "DIRECTORY_NOT_SYNCED"
      : "OK",
    lastDirectorySyncedAt: syncHealthState.lastDirectorySyncedAt || null,
    lastSyncError: syncHealthState.lastSyncError || null,
    noticesSynced: syncedNotices.length,
    feeChartSynced: syncedFeeChart.length,
    busRoutesSynced: syncedBusRoutes.length,
    examTimetablesSynced: syncedExamTimetables.length,
    holidaysSynced: syncedHolidays.length,
    teachersSynced: syncedTeachers.length,
    timetablesSynced: syncedTimetables.length,
    leadsCaptured: cachedLeads.length,
    actionsCaptured: cachedActions.length,
    followupsPending: cachedFollowups.filter((f) => f.followupStatus === "PENDING").length,
    followupsSent: cachedFollowups.filter((f) => Number(f.followupSentAt || 0) > 0).length,
    outboxStats: {
      paused: Boolean(cachedOutboxDoc?.paused),
      pending: (cachedOutboxDoc?.items || []).filter((i) => i.status === "PENDING").length,
      sent: (cachedOutboxDoc?.items || []).filter((i) => i.status === "SENT").length,
      delivered: (cachedOutboxDoc?.items || []).filter((i) => Number(i.deliveryStatusCode || 0) >= 3).length,
      read: (cachedOutboxDoc?.items || []).filter((i) => Number(i.deliveryStatusCode || 0) >= 4).length,
      needsDateReview: (cachedOutboxDoc?.items || []).filter((i) => i.needsDateReview === true).length,
      skippedPaid: (cachedOutboxDoc?.items || []).filter((i) => i.status === "SKIPPED_ALREADY_PAID").length,
      failed: (cachedOutboxDoc?.items || []).filter((i) => i.status === "FAILED").length,
      sentToday: outboxDailyTracker.count,
      outboundSlotId: Number(liveConfig.outboundSlotId || 2),
      withinWindow: isWithinOutboxWindow(5),
    },
    recentLogsCount: cachedChatLogs.length,
    slots: slotsJson,
  });
});

app.get("/health", (_req, res) => {
  res.status(200).send("OK");
});

app.get("/api/logs", (req, res) => {
  if (!checkPin(req, res)) return;
  res.json({ ok: true, logs: cachedChatLogs });
});

app.get("/api/leads", (req, res) => {
  if (!checkPin(req, res)) return;
  res.json({ ok: true, leads: cachedLeads });
});

app.get("/api/actions", (req, res) => {
  if (!checkPin(req, res)) return;
  res.json({ ok: true, actions: cachedActions });
});

app.get("/api/followups", (req, res) => {
  if (!checkPin(req, res)) return;
  res.json({ ok: true, followups: cachedFollowups });
});

app.get("/api/gemini-status", (req, res) => {
  if (!checkPin(req, res)) return;
  res.json({ ok: true, geminiStatus: buildGeminiStatusPayload() });
});

app.get("/api/debug", (req, res) => {
  if (!checkPin(req, res)) return;
  const geminiStatus = buildGeminiStatusPayload();
  res.json({
    ok: true,
    version: "3.5.2",
    maxSlots: MAX_SLOTS,
    hasGeminiKey: geminiClients.length > 0,
    geminiKeyCount: geminiClients.length,
    geminiKeyMasks: geminiClients.map((c) => c.keyMask),
    geminiStatus,
    workingModel: workingGeminiModel || GEMINI_MODEL,
    replyMode: liveConfig.replyMode,
    autoMenuOnHi: liveConfig.autoMenuOnHi,
    pollMenuEnabled: liveConfig.pollMenuEnabled,
    enableAiActions: liveConfig.enableAiActions,
    autoFollowup24hEnabled: liveConfig.autoFollowup24hEnabled,
    autoLastChanceRemindersEnabled: liveConfig.autoLastChanceRemindersEnabled,
    autoPromiseRemindersEnabled: liveConfig.autoPromiseRemindersEnabled,
    aiSignatureEnabled: liveConfig.aiSignatureEnabled,
    humanPauseMinutes: Number(liveConfig.humanPauseMinutes ?? 5),
    replyEveryoneOnlyStopOnCmd: liveConfig.replyEveryoneOnlyStopOnCmd !== false,
    welcomeLetterOnFirstAnyMsg: liveConfig.welcomeLetterOnFirstAnyMsg !== false,
    withinSafeFollowupWindow: isWithinSafeFollowupWindow(),
    followupsPending: cachedFollowups.filter((f) => f.followupStatus === "PENDING").length,
    followupsSentToday: followupDailyTracker,
    sirStatusMode: liveConfig.sirLiveStatus?.mode || "AUTO",
    events: debugEvents,
  });
});

app.post("/api/run-fee-reminders", async (req, res) => {
  if (!checkPin(req, res)) return;
  const forceDay = Number(req.body?.forceDay || 0);
  const result = await runDailyFeeDiscountAndPromiseScheduler({ forceDay, manual: true });
  res.json(result);
});

// Protected Webhook for Android SIM Missed Calls -> Warm AI WhatsApp Follow-Up (12h cooldown + IST hours guard)
app.post("/api/missed-call", async (req, res) => {
  if (!checkPin(req, res)) return;
  const phone10 = normalizePhone10(req.body?.phone || req.query?.phone || "");
  if (!phone10 || phone10.length !== 10) {
    return res.status(400).json({ ok: false, error: "Valid 10-digit phone number required" });
  }
  const force = Boolean(req.body?.force === true || req.query?.force === "true");
  const istMins = getIstMinutesOfDay();
  // Safe hours 06:30 AM (390m) to 10:00 PM (1320m) IST unless forced
  if (!force && (istMins < 390 || istMins > 1320)) {
    return res.json({ ok: false, skipped: true, reason: "outside_ist_school_hours" });
  }
  const reqSlotId = Number(req.body?.slotId || 0);
  const conn = getPreferredConnectedSock(reqSlotId || 1);
  if (!conn?.sock) {
    return res.status(503).json({ ok: false, error: "No connected WhatsApp slot available" });
  }
  const callerName = String(req.body?.callerName || req.body?.name || "").trim();
  const outcome = await sendMissedCallWarmReply({
    sock: conn.sock,
    slotId: conn.slotId,
    callerPhone10: phone10,
    callerName,
    source: "PHONE_MISSED_CALL",
    force,
  });
  return res.json({ ok: Boolean(outcome?.sent), ...outcome });
});

app.post("/api/test-poll-menu", async (req, res) => {
  if (!checkPin(req, res)) return;
  const phone10 = normalizePhone10(req.body?.phone || req.query?.phone || "");
  if (!phone10 || phone10.length !== 10) {
    return res.status(400).json({ ok: false, error: "Valid 10-digit WhatsApp phone number required" });
  }
  const reqSlotId = Number(req.body?.slotId || 0);
  const conn = getPreferredConnectedSock(reqSlotId || 1);
  if (!conn?.sock) {
    return res.status(503).json({ ok: false, error: "No connected WhatsApp slot available" });
  }
  let targetJid = `91${phone10}@s.whatsapp.net`;
  if (typeof conn.sock?.onWhatsApp === "function") {
    try {
      const checkRes = await conn.sock.onWhatsApp(`91${phone10}`);
      const firstHit = Array.isArray(checkRes) ? checkRes[0] : null;
      if (firstHit?.exists === false) {
        return res.status(400).json({ ok: false, error: "Number WhatsApp par registered nahi dikh raha" });
      }
      if (firstHit?.jid) targetJid = firstHit.jid;
    } catch {}
  }
  const chatKey = `${conn.slotId}:pn:${phone10}`;
  const { parentMatch, isRegisteredParent } = resolveParentContext(chatKey, phone10);
  const outcome = await sendInteractivePollMenu({
    sock: conn.sock,
    slotId: conn.slotId,
    chatJid: targetJid,
    replyJid: targetJid,
    chatKey,
    senderPhone10: phone10,
    senderName: parentMatch?.parentName || "Test User",
    senderType: isRegisteredParent ? "PARENT" : "VISITOR",
    kind: "MAIN_MENU",
    isRegisteredParent,
    parentMatch,
    incomingTextForFollowup: "[Dashboard Test Poll]",
  });
  return res.json({
    ok: outcome?.mode === "POLL",
    mode: outcome?.mode || "UNKNOWN",
    slotId: conn.slotId,
    targetJid,
    pollMenuEnabled: liveConfig.pollMenuEnabled === true,
    version: "3.5.2",
  });
});

function buildSlotPublicState(id) {
  const st = slotStates[id];
  return {
    slotId: id,
    enabled: liveConfig.slots[id]?.enabled !== false,
    label: liveConfig.slots[id]?.label || `Number ${id}`,
    status: st.status,
    connectedPhone: st.connectedPhone || "",
    connectedName: st.connectedName || "",
    qrDataUrl: st.qrDataUrl || "",
    qrString: st.qrString || "",
    pairingCode: st.pairingCode || "",
    pairingPhone: st.pairingPhone || "",
    lastError: st.lastError || "",
    lastStatusCode: st.lastStatusCode,
    repliedCount: st.repliedCount || 0,
    voiceCount: st.voiceCount || 0,
  };
}

app.get("/api/qr-state", (req, res) => {
  if (!checkPin(req, res)) return;
  const slotsPublic = {};
  for (const id of ALL_SLOT_IDS) {
    slotsPublic[id] = buildSlotPublicState(id);
  }
  res.json({
    ok: true,
    version: "3.5.2",
    maxSlots: MAX_SLOTS,
    replyMode: liveConfig.replyMode,
    pollMenuEnabled: liveConfig.pollMenuEnabled === true,
    activePollCount: sentPollMenuStore.size,
    sirStatusMode: liveConfig.sirLiveStatus?.mode || "AUTO",
    parentsCount: Object.keys(parentDirectory).length,
    studentsIndexed: studentSearchIndex.length,
    hasServiceRoleKey: Boolean(SUPABASE_SERVICE_ROLE_KEY),
    syncDiagnostic: !SUPABASE_SERVICE_ROLE_KEY
      ? "MISSING_SUPABASE_SERVICE_ROLE_KEY"
      : studentSearchIndex.length === 0
      ? "DIRECTORY_NOT_SYNCED"
      : "OK",
    leadsCount: cachedLeads.length,
    actionsCount: cachedActions.length,
    followupsCount: cachedFollowups.length,
    outboxPending: (cachedOutboxDoc?.items || []).filter((i) => i.status === "PENDING").length,
    outboxSent: (cachedOutboxDoc?.items || []).filter((i) => i.status === "SENT").length,
    outboxDelivered: (cachedOutboxDoc?.items || []).filter((i) => Number(i.deliveryStatusCode || 0) >= 3).length,
    outboxRead: (cachedOutboxDoc?.items || []).filter((i) => Number(i.deliveryStatusCode || 0) >= 4).length,
    outboxNeedsReview: (cachedOutboxDoc?.items || []).filter((i) => i.needsDateReview === true).length,
    outboxSkippedPaid: (cachedOutboxDoc?.items || []).filter((i) => i.status === "SKIPPED_ALREADY_PAID").length,
    logsCount: cachedChatLogs.length,
    slots: slotsPublic,
  });
});

app.post("/api/start-slot/:slotId", async (req, res) => {
  if (!checkPin(req, res)) return;
  const id = Number(req.params.slotId);
  if (!slotStates[id]) return res.status(400).json({ ok: false, error: `Invalid slot (1-${MAX_SLOTS})` });
  markSlotLocallyActivated(id);
  void persistSlotActivationToSupabase(id, true);
  const st = slotStates[id];
  if (st.status !== "CONNECTED" && !st.sock && !st.starting) {
    st.lastError = "";
    st.status = "STARTING";
    void startWhatsAppSlot(id);
  }
  return res.json({ ok: true, slot: buildSlotPublicState(id) });
});

app.post("/api/pair/:slotId", async (req, res) => {
  if (!checkPin(req, res)) return;
  const id = Number(req.params.slotId);
  if (!slotStates[id]) return res.status(400).json({ ok: false, error: `Invalid slot (1-${MAX_SLOTS})` });
  markSlotLocallyActivated(id);
  void persistSlotActivationToSupabase(id, true);

  const st = slotStates[id];
  if (st.status === "CONNECTED") {
    return res.status(400).json({ ok: false, error: "Ye number pehle se connected hai!" });
  }

  const rawDigits = String(req.body?.phone || "").replace(/\D/g, "");
  const cleanPhone = rawDigits.length === 10 ? `91${rawDigits}` : rawDigits;
  if (cleanPhone.length < 11 || cleanPhone.length > 15) {
    return res.status(400).json({
      ok: false,
      error: "Sahi 10-digit WhatsApp mobile number daalein (jaise 9525400122)",
    });
  }

  try {
    // Always start from a spotless fresh socket + empty auth dir for clean companion_hello handshake
    if (st.reconnectTimer) {
      clearTimeout(st.reconnectTimer);
      st.reconnectTimer = null;
    }
    try {
      st.sock?.ev?.removeAllListeners?.();
      st.sock?.ws?.close?.();
    } catch {}
    st.sock = null;
    st.starting = false;
    st.consecutive405Count = 0;
    await clearSlotAuthFiles(id);
    st.pairingCode = "";
    st.pairingPhone = "";
    st.qrDataUrl = "";
    st.qrString = "";
    st.lastError = "";
    st.status = "CONNECTING";
    void startWhatsAppSlot(id);

    // Wait up to 22 seconds for WS Noise handshake + initial qr emission
    const waitStart = Date.now();
    while (Date.now() - waitStart < 22000) {
      if (st.sock && (st.qrString || st.status === "WAITING_QR")) break;
      if (st.status === "CONNECTED") {
        return res.json({ ok: true, connected: true });
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    if (!st.sock || typeof st.sock.requestPairingCode !== "function") {
      return res.status(503).json({
        ok: false,
        error: st.lastError || "WhatsApp server abhi connect ho raha hai. 5 second ruk kar dobara button dabayein.",
      });
    }

    // Small settle delay after WS hello before triggering companion_hello pairing code
    await new Promise((r) => setTimeout(r, 800));

    let rawCode;
    try {
      rawCode = await st.sock.requestPairingCode(cleanPhone);
    } catch (firstErr) {
      const m = String(firstErr?.message || "");
      if (m.includes("Closed") || m.includes("428")) {
        await new Promise((r) => setTimeout(r, 1500));
        if (st.sock && typeof st.sock.requestPairingCode === "function") {
          rawCode = await st.sock.requestPairingCode(cleanPhone);
        } else {
          throw firstErr;
        }
      } else {
        throw firstErr;
      }
    }
    const formatted = String(rawCode || "").match(/.{1,4}/g)?.join("-") || String(rawCode || "");
    st.pairingCode = formatted;
    st.pairingPhone = cleanPhone;
    st.pairingAt = Date.now();
    st.lastError = "";

    return res.json({ ok: true, code: formatted, phone: cleanPhone });
  } catch (err) {
    const msg = String(err?.message || "Pairing code generate failed");
    st.lastError = msg.includes("428") || msg.includes("Closed")
      ? "Connection busy tha — 8 second ruk kar 'Fresh Reset QR' ya dobara code button dabayein."
      : msg;
    return res.status(500).json({ ok: false, error: st.lastError });
  }
});

app.post("/api/reset/:slotId", async (req, res) => {
  if (!checkPin(req, res)) return;
  const id = Number(req.params.slotId);
  if (!slotStates[id]) return res.status(400).json({ ok: false, error: `Invalid slot (1-${MAX_SLOTS})` });
  markSlotLocallyActivated(id);
  void persistSlotActivationToSupabase(id, true);
  const st = slotStates[id];
  if (st.reconnectTimer) {
    clearTimeout(st.reconnectTimer);
    st.reconnectTimer = null;
  }
  try {
    st.sock?.ev?.removeAllListeners?.();
    st.sock?.ws?.close?.();
  } catch {}
  st.sock = null;
  st.starting = false;
  st.consecutive405Count = 0;
  await clearSlotAuthFiles(id);
  st.connectedPhone = "";
  st.connectedName = "";
  st.qrDataUrl = "";
  st.qrString = "";
  st.pairingCode = "";
  st.pairingPhone = "";
  st.lastError = "";
  st.status = "RECONNECTING";
  scheduleSlotRestart(id, 400);
  res.json({ ok: true });
});

app.post("/api/logout/:slotId", async (req, res) => {
  if (!checkPin(req, res)) return;
  const id = Number(req.params.slotId);
  if (!slotStates[id]) return res.status(400).json({ ok: false, error: `Invalid slot (1-${MAX_SLOTS})` });
  const st = slotStates[id];
  if (st.reconnectTimer) {
    clearTimeout(st.reconnectTimer);
    st.reconnectTimer = null;
  }
  try {
    await st.sock?.logout?.();
  } catch {}
  try {
    st.sock?.ev?.removeAllListeners?.();
    st.sock?.ws?.close?.();
  } catch {}
  st.sock = null;
  st.starting = false;
  await clearSlotAuthFiles(id);
  st.connectedPhone = "";
  st.connectedName = "";
  st.qrDataUrl = "";
  st.qrString = "";
  st.pairingCode = "";
  st.pairingPhone = "";
  st.lastError = "";
  st.status = "RECONNECTING";
  scheduleSlotRestart(id, 1000);
  res.json({ ok: true });
});

app.get("/api/export-session/:slotId", (req, res) => {
  if (!checkPin(req, res)) return;
  const id = Number(req.params.slotId);
  if (!slotStates[id]) return res.status(400).json({ ok: false, error: `Invalid slot (1-${MAX_SLOTS})` });
  const localDir = getSlotAuthDir(id);
  const credsPath = path.join(localDir, "creds.json");
  if (!fs.existsSync(credsPath)) {
    return res.status(404).json({ ok: false, error: "Is slot ka koi linked session nahi hai." });
  }
  const files = {};
  for (const name of fs.readdirSync(localDir)) {
    if (!name.endsWith(".json")) continue;
    const full = path.join(localDir, name);
    if (fs.statSync(full).size < 512 * 1024) {
      files[name] = fs.readFileSync(full, "utf8");
    }
  }
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", `attachment; filename="lmps-wa-slot${id}-session.json"`);
  res.send(
    JSON.stringify({
      type: "SCHOOL_PLUS_WA_SESSION_V1",
      slotId: id,
      exportedAt: new Date().toISOString(),
      files,
    })
  );
});

app.post("/api/import-session/:slotId", async (req, res) => {
  if (!checkPin(req, res)) return;
  const id = Number(req.params.slotId);
  if (!slotStates[id]) return res.status(400).json({ ok: false, error: `Invalid slot (1-${MAX_SLOTS})` });
  if (liveConfig.slots[id]) liveConfig.slots[id].enabled = true;

  const files = req.body?.files;
  if (!files || typeof files !== "object" || typeof files["creds.json"] !== "string") {
    return res.status(400).json({
      ok: false,
      error: "Galat session file! Sahi 'lmps-wa-slot-session.json' file chunein.",
    });
  }

  const st = slotStates[id];
  if (st.reconnectTimer) {
    clearTimeout(st.reconnectTimer);
    st.reconnectTimer = null;
  }
  try {
    st.sock?.ev?.removeAllListeners?.();
    st.sock?.ws?.close?.();
  } catch {}
  st.sock = null;
  st.starting = false;

  await clearSlotAuthFiles(id);
  const localDir = getSlotAuthDir(id);
  fs.mkdirSync(localDir, { recursive: true });
  let count = 0;
  for (const [fname, content] of Object.entries(files)) {
    if (
      !fname ||
      typeof content !== "string" ||
      !fname.endsWith(".json") ||
      fname.includes("..") ||
      fname.includes("/") ||
      fname.includes("\\")
    ) {
      continue;
    }
    fs.writeFileSync(path.join(localDir, fname), content, "utf8");
    count += 1;
  }

  st.pairingCode = "";
  st.qrDataUrl = "";
  st.qrString = "";
  st.lastError = `Session imported (${count} files) — WhatsApp se jud raha hai...`;
  st.status = "RECONNECTING";
  scheduleSlotRestart(id, 400);
  res.json({ ok: true, count });
});

function renderQrPageHtml(onlySlot = null, pinQuery = "") {
  const slotsToRender = onlySlot
    ? [onlySlot]
    : ALL_SLOT_IDS;
  const initialSlotsObj = {};
  for (const id of ALL_SLOT_IDS) {
    initialSlotsObj[id] = buildSlotPublicState(id);
  }
  const initialData = { slots: initialSlotsObj };

  const cardsHtml = slotsToRender
    .map((id) => {
      const owner = getSlotOwnerName(id);
      const powerTag = slotHasAdminPower(id) ? "🔑 Admin Power" : "💬 Parent Reply";
      const label = escapeHtml(`${owner} (${powerTag})`);
      return `
        <div class="card" id="slot-card-${id}">
          <div class="head">
            <div>
              <div class="title">QR #${id}: <span id="slot-label-${id}">${label}</span></div>
              <div class="sub" id="slot-sub-${id}">Checking status...</div>
            </div>
            <span class="badge" id="slot-badge-${id}">STARTING</span>
          </div>
          <div id="slot-body-${id}">
            <div class="wait">QR aur Linking system taiyar ho raha hai...</div>
          </div>
          <div id="slot-pair-${id}" class="pairbox">
            <div class="pairtitle">1 Mobile Hai? Phone Number se Link Karein (Bina QR Scan)</div>
            <div class="pairrow">
              <input id="pair-input-${id}" type="tel" inputmode="numeric" maxlength="15" placeholder="10-digit WhatsApp No (e.g. 9525400122)"/>
              <button class="btn primary" id="pair-btn-${id}" onclick="requestPairCode(${id})">8-Digit Code Lein</button>
            </div>
            <div id="pair-result-${id}"></div>
          </div>
          <div id="slot-export-${id}" class="pairbox" style="display:none">
            <div class="pairtitle" style="color:#6ee7b7">Session Backup (Render par Upload Karne ke Liye)</div>
            <button class="btn primary" style="width:100%" onclick="downloadSession(${id})">Session File Download Karein</button>
          </div>
          <div id="slot-import-${id}" class="pairbox">
            <div class="pairtitle" style="color:#93c5fd">Render Block Ho? Laptop/PC / Termux Session Upload Karein</div>
            <div class="pairrow">
              <input id="import-file-${id}" type="file" accept=".json,application/json" style="font-size:11px;padding:6px"/>
              <button class="btn subtle" onclick="uploadSession(${id})">Session Upload Karein</button>
            </div>
            <div id="import-result-${id}"></div>
          </div>
          <div class="actions">
            <button class="btn subtle" onclick="resetSlot(${id})">Fresh Reset QR</button>
            <button class="btn danger" id="logout-btn-${id}" style="display:none" onclick="logoutSlot(${id})">Disconnect Number</button>
          </div>
        </div>`;
    })
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>SCHOOL+ Up to ${MAX_SLOTS}-Number WhatsApp AI Bot (v3.5.2)</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;background:#020617;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;padding:16px}
    .wrap{max-width:1180px;margin:0 auto}
    h1{font-size:20px;margin:0 0 6px}
    .meta{font-size:12px;color:#94a3b8;margin-bottom:14px}
    .tip{background:#0f172a;border:1px solid #1e3a8a;border-radius:12px;padding:10px 14px;font-size:12px;color:#bfdbfe;margin-bottom:16px;line-height:1.5}
    .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:16px}
    .card{background:#0f172a;border:1px solid #1e293b;border-radius:18px;padding:16px;display:flex;flex-direction:column;gap:12px}
    .head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}
    .title{font-weight:800;font-size:15px}
    .sub{font-size:12px;color:#94a3b8;margin-top:2px}
    .badge{font-size:11px;font-weight:800;padding:4px 10px;border-radius:999px;border:1px solid #334155;white-space:nowrap}
    .qrwrap{background:#fff;padding:12px;border-radius:14px;display:block;width:max-content;margin:0 auto}
    .qrwrap img{display:block;width:230px;height:230px}
    .hint{font-size:12px;color:#cbd5e1;margin:8px 0 0;text-align:center;line-height:1.4}
    .okbox{padding:20px;border-radius:14px;background:#064e3b66;border:1px solid #10b98166;color:#6ee7b7;font-weight:700;text-align:center}
    .wait{padding:22px;border-radius:14px;background:#1e293b88;color:#cbd5e1;font-size:13px;text-align:center;line-height:1.45}
    .pairbox{background:#111827;border:1px solid #1f2937;border-radius:14px;padding:12px}
    .pairtitle{font-size:11px;font-weight:800;color:#fbbf24;text-transform:uppercase;letter-spacing:.3px;margin-bottom:8px}
    .pairrow{display:flex;gap:8px;flex-wrap:wrap}
    .pairrow input{flex:1;min-width:155px;padding:9px 11px;border-radius:9px;border:1px solid #334155;background:#020617;color:#f8fafc;font-size:13px;outline:none}
    .codebox{margin-top:10px;padding:12px;border-radius:10px;background:#052e16;border:1px solid #16a34a;text-align:center}
    .codeval{font-size:24px;font-weight:900;letter-spacing:3px;color:#86efac;font-family:ui-monospace,monospace}
    .codemsg{font-size:11px;color:#dcfce7;margin-top:6px;line-height:1.4}
    .err{margin-top:8px;font-size:12px;color:#fda4af}
    .actions{display:flex;gap:8px}
    .btn{padding:9px 12px;border-radius:10px;border:0;font-weight:700;cursor:pointer;font-size:12px;flex:1}
    .primary{background:#2563eb;color:#fff;flex:0 0 auto}
    .subtle{background:#1e293b;color:#cbd5e1}
    .danger{background:#be123c;color:#fff}
  </style>
</head>
<body>
  <div class="wrap">
    <h1>SCHOOL+ Up to ${MAX_SLOTS}-Number WhatsApp AI Bot (v3.5.2 — Classic 1–5 Menu + English→Hindi + Silent Staff)</h1>
    <div class="meta" id="top-meta">Version: <b>v3.5.2</b> · Menu: <b>${
      liveConfig.pollMenuEnabled === true ? "Poll ON" : "Classic 1–5 Text ✓"
    }</b> · Mode: <b>${escapeHtml(liveConfig.replyMode)}</b> · Parents: <b>${
    Object.keys(parentDirectory).length
  }</b> · Leads: <b>${cachedLeads.length}</b> · Logs: <b>${cachedChatLogs.length}</b> · Outbox Pending: <b>${
    (cachedOutboxDoc?.items || []).filter((i) => i.status === "PENDING").length
  }</b> · Sent: <b>${
    (cachedOutboxDoc?.items || []).filter((i) => i.status === "SENT").length
  }</b></div>
    <div class="tip">
      <b>Agar Render par QR aur 8-Digit Code dono fail ho rahe hain:</b>
      WhatsApp aksar free cloud servers (Render) ka IP temporary block kar deta hai.
      Is bot ko ek baar apne <b>School PC / Laptop (Jio/Airtel net)</b> par chalakar link karein → <b>"Session File Download Karein"</b> dabayein → aur yahan <b>"Session Upload Karein"</b> kar dein!
    </div>
    <div class="grid">${cardsHtml}</div>
  </div>
  <script>
    var pinQ = ${JSON.stringify(pinQuery)};
    var slotsVisible = ${JSON.stringify(slotsToRender)};
    var lastQrBySlot = {};
    var lastStatusBySlot = {};

    function pinSuffix() {
      return pinQ ? ("?pin=" + encodeURIComponent(pinQ)) : "";
    }

    function esc(s) {
      return String(s || "").replace(/[&<>"']/g, function(c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    }

    function applySlotState(s) {
      var id = s.slotId;
      var badge = document.getElementById("slot-badge-" + id);
      var sub = document.getElementById("slot-sub-" + id);
      var body = document.getElementById("slot-body-" + id);
      var pairBox = document.getElementById("slot-pair-" + id);
      var pairRes = document.getElementById("pair-result-" + id);
      var logoutBtn = document.getElementById("logout-btn-" + id);
      if (!badge || !body) return;

      var isConn = s.status === "CONNECTED";
      var color = isConn ? "#10b981" : s.status === "WAITING_QR" ? "#f59e0b" : "#64748b";
      badge.textContent = s.status;
      badge.style.background = color + "22";
      badge.style.color = color;
      badge.style.borderColor = color + "55";

      sub.textContent = s.connectedPhone
        ? ("Connected: +91 " + s.connectedPhone)
        : "WhatsApp Linked Devices";

      pairBox.style.display = isConn ? "none" : "block";
      var exportBox = document.getElementById("slot-export-" + id);
      var importBox = document.getElementById("slot-import-" + id);
      if (exportBox) exportBox.style.display = isConn ? "block" : "none";
      if (importBox) importBox.style.display = isConn ? "none" : "block";
      logoutBtn.style.display = isConn ? "block" : "none";

      if (isConn) {
        lastQrBySlot[id] = "";
        body.innerHTML =
          '<div class="okbox">✓ WhatsApp AI Bot Active<br/><small>Replies: ' +
          s.repliedCount +
          " · Voice Notes: " +
          s.voiceCount +
          "</small></div>";
      } else if (s.qrDataUrl) {
        // Only redraw <img> when QR string actually changes so phone camera stays locked without flicker!
        if (lastQrBySlot[id] !== s.qrString || lastStatusBySlot[id] !== s.status) {
          lastQrBySlot[id] = s.qrString;
          body.innerHTML =
            '<div class="qrwrap"><img src="' +
            s.qrDataUrl +
            '" alt="Slot ' +
            id +
            ' QR"/></div>' +
            '<p class="hint">WhatsApp → ⋮ → Linked Devices → Link a Device → QR Scan karein</p>';
        }
      } else {
        lastQrBySlot[id] = "";
        body.innerHTML =
          '<div class="wait">' +
          esc(s.lastError || "WhatsApp server se QR mangwaya ja raha hai...") +
          "</div>";
      }

      if (!isConn && s.pairingCode) {
        pairRes.innerHTML =
          '<div class="codebox">' +
          '<div class="codeval">' + esc(s.pairingCode) + '</div>' +
          '<div class="codemsg">WhatsApp → Linked Devices → Link a Device → niche <b>"Link with phone number instead"</b> dabayein aur ye code daalein (+' + esc(s.pairingPhone) + ').</div>' +
          "</div>";
      }

      lastStatusBySlot[id] = s.status;
    }

    function pollState() {
      fetch("/api/qr-state" + pinSuffix())
        .then(function(r) { return r.json(); })
        .then(function(data) {
          if (!data || !data.ok) return;
          var meta = document.getElementById("top-meta");
          if (meta) {
            meta.innerHTML =
              "Version: <b>v" + esc(data.version || "3.5.2") +
              "</b> · Menu: <b>" + (data.pollMenuEnabled === true ? "Poll ON" : "Classic 1–5 Text ✓") +
              "</b> · Mode: <b>" + esc(data.replyMode) +
              "</b> · Parents: <b>" + data.parentsCount +
              "</b> · Leads: <b>" + data.leadsCount +
              "</b> · Logs: <b>" + data.logsCount +
              "</b> · Outbox Pending: <b>" + (data.outboxPending || 0) +
              "</b> · Sent: <b>" + (data.outboxSent || 0) + "</b>";
          }
          slotsVisible.forEach(function(id) {
            if (data.slots && data.slots[id]) applySlotState(data.slots[id]);
          });
        })
        .catch(function() {});
    }

    function requestPairCode(id) {
      var input = document.getElementById("pair-input-" + id);
      var btn = document.getElementById("pair-btn-" + id);
      var resEl = document.getElementById("pair-result-" + id);
      var phone = (input && input.value || "").trim();
      if (!phone) {
        resEl.innerHTML = '<div class="err">Pehle apna 10-digit WhatsApp number likhein.</div>';
        return;
      }
      btn.disabled = true;
      btn.textContent = "Ban raha hai...";
      resEl.innerHTML = '<div class="hint" style="text-align:left">8-digit code banaya ja raha hai (4-6 sec rukhein)...</div>';
      fetch("/api/pair/" + id + pinSuffix(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone })
      })
        .then(function(r) { return r.json(); })
        .then(function(data) {
          if (data && data.ok && data.code) {
            resEl.innerHTML =
              '<div class="codebox">' +
              '<div class="codeval">' + esc(data.code) + '</div>' +
              '<div class="codemsg">WhatsApp → Linked Devices → Link a Device → <b>"Link with phone number instead"</b> me ye code daalein.</div>' +
              "</div>";
          } else {
            resEl.innerHTML = '<div class="err">' + esc((data && data.error) || "Code nahi ban paya. Fresh Reset QR dabakar try karein.") + "</div>";
          }
        })
        .catch(function() {
          resEl.innerHTML = '<div class="err">Server se sampark nahi ho paya.</div>';
        })
        .finally(function() {
          btn.disabled = false;
          btn.textContent = "8-Digit Code Lein";
          pollState();
        });
    }

    function resetSlot(id) {
      lastQrBySlot[id] = "";
      document.getElementById("pair-result-" + id).innerHTML = "";
      fetch("/api/reset/" + id + pinSuffix(), { method: "POST" })
        .then(function() { setTimeout(pollState, 1000); });
    }

    function logoutSlot(id) {
      if (!confirm("Slot " + id + " ko disconnect karna hai?")) return;
      fetch("/api/logout/" + id + pinSuffix(), { method: "POST" })
        .then(function() { setTimeout(pollState, 1200); });
    }

    function downloadSession(id) {
      window.location.href = "/api/export-session/" + id + pinSuffix();
    }

    function uploadSession(id) {
      var input = document.getElementById("import-file-" + id);
      var resEl = document.getElementById("import-result-" + id);
      var file = input && input.files && input.files[0];
      if (!file) {
        resEl.innerHTML = '<div class="err">Pehle apni downloaded session .json file chunein.</div>';
        return;
      }
      var reader = new FileReader();
      reader.onload = function() {
        try {
          var parsed = JSON.parse(String(reader.result || "{}"));
          resEl.innerHTML = '<div class="hint" style="text-align:left">Upload aur connect ho raha hai...</div>';
          fetch("/api/import-session/" + id + pinSuffix(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ files: parsed.files || parsed })
          })
            .then(function(r) { return r.json(); })
            .then(function(data) {
              if (data && data.ok) {
                resEl.innerHTML = '<div class="codemsg" style="color:#6ee7b7">Session upload ho gaya! 3 second me connect hoga.</div>';
                setTimeout(pollState, 1200);
              } else {
                resEl.innerHTML = '<div class="err">' + esc((data && data.error) || "Upload failed") + "</div>";
              }
            })
            .catch(function() {
              resEl.innerHTML = '<div class="err">Upload error.</div>';
            });
        } catch (e) {
          resEl.innerHTML = '<div class="err">Galat JSON file.</div>';
        }
      };
      reader.readAsText(file);
    }

    var initSlots = ${JSON.stringify(initialData.slots)};
    slotsVisible.forEach(function(id) {
      if (initSlots[id]) applySlotState(initSlots[id]);
    });
    setInterval(pollState, 2500);
  </script>
</body>
</html>`;
}

app.get("/qr", (req, res) => {
  if (!checkPin(req, res)) return;
  // Auto-start any enabled unlinked STANDBY slots (2..5) staggered so all 5 slots show live QRs immediately
  let delayOffset = 0;
  for (const id of ALL_SLOT_IDS) {
    const st = slotStates[id];
    const cfgSlot = liveConfig.slots[id];
    if (
      st &&
      cfgSlot?.enabled !== false &&
      (st.status === "STANDBY" || st.status === "STARTING") &&
      !st.sock &&
      !st.starting
    ) {
      const waitMs = delayOffset * 1400;
      delayOffset += 1;
      if (waitMs === 0) {
        void startWhatsAppSlot(id);
      } else {
        scheduleSlotRestart(id, waitMs);
      }
    }
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(renderQrPageHtml(null, String(req.query?.pin || "")));
});

app.get("/qr/:slotId", (req, res) => {
  if (!checkPin(req, res)) return;
  const id = Number(req.params.slotId);
  if (!slotStates[id]) return res.status(400).send(`Slot must be 1 to ${MAX_SLOTS}`);
  markSlotLocallyActivated(id);
  void persistSlotActivationToSupabase(id, true);
  if ((slotStates[id].status === "STANDBY" || slotStates[id].status === "STARTING" || slotStates[id].status === "DISABLED") && !slotStates[id].sock) {
    void startWhatsAppSlot(id);
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(renderQrPageHtml(id, String(req.query?.pin || "")));
});

// ── BOOTSTRAP ─────────────────────────────────────────────────────────────────
app.listen(PORT, async () => {
  console.log(`[Bot v3.5.2] Server started on port ${PORT} (Max Slots: ${MAX_SLOTS}, Gemini Keys: ${geminiClients.length}, Mode: SEQUENTIAL_STICKY)`);
  await refreshSchoolConfigFromSupabase();
  void flushGeminiStatsToSupabase();
  setInterval(() => void refreshSchoolConfigFromSupabase(), 45 * 1000);
  setInterval(() => void runSafe24hFollowupWorker(), 5 * 60 * 1000);
  setTimeout(() => void runSafe24hFollowupWorker(), 30 * 1000);
  setInterval(() => void runOutboxDripWorker(), 10 * 1000);
  setTimeout(() => void runOutboxDripWorker(), 15 * 1000);
  setInterval(() => void sweepOrphanedOutboxStorageFiles(), 15 * 60 * 1000);
  setTimeout(() => void sweepOrphanedOutboxStorageFiles(), 45 * 1000);
  setInterval(() => void runDailyFeeDiscountAndPromiseScheduler(), 15 * 60 * 1000);
  setTimeout(() => void runDailyFeeDiscountAndPromiseScheduler(), 60 * 1000);
  setInterval(() => void runMonthlyAutoFeeSlipQueueGenerator(), 10 * 60 * 1000);
  setTimeout(() => void runMonthlyAutoFeeSlipQueueGenerator(), 25 * 1000);

  // Instant Supabase Realtime Directory & Config Sync (updates live bot in < 2s whenever students/fees/config change in App)
  if (supabase && SCHOOL_ID) {
    try {
      supabase
        .channel(`bot_live_sync_${SCHOOL_ID}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "kv_documents", filter: `school_id=eq.${SCHOOL_ID}` },
          (payload) => {
            const p = String(payload?.new?.path || payload?.old?.path || "");
            if (
              p.includes("/whatsapp_bot_directory/") ||
              p.includes("/whatsapp_bot_config/") ||
              p.includes("/whatsapp_bot_paid/")
            ) {
              void refreshSchoolConfigFromSupabase();
            } else if (p.includes("/whatsapp_bot_outbox/")) {
              void refreshOutboxFromSupabase();
            }
          }
        )
        .subscribe();
    } catch {}
  }

  if (liveConfig.slots[1]?.enabled !== false) {
    void startWhatsAppSlot(1);
  }

  for (const id of ALL_SLOT_IDS) {
    if (id === 1) continue;
    const slotCfg = liveConfig.slots[id];
    const credsFile = path.join(getSlotAuthDir(id), "creds.json");
    if (slotCfg?.enabled === false) {
      slotStates[id].status = "DISABLED";
      slotStates[id].lastError = `Slot ${id} band hai. Link karne ke liye UI me Active karein ya '8-Digit Code Lein' / 'Fresh Reset QR' dabayein.`;
      continue;
    }
    if (fs.existsSync(credsFile)) {
      setTimeout(() => void startWhatsAppSlot(id), (id - 1) * 2800);
    } else {
      slotStates[id].status = "STANDBY";
      slotStates[id].lastError = `Slot ${id} ready hai! Link karne ke liye /qr kholein ya UI me 'QR / Code se Jodein' dabayein.`;
    }
  }
});
