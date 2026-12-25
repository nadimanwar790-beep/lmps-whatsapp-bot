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

const DEFAULT_SYSTEM_PROMPT = `Tum Life Maker Public School (Affour, Nagra, Saran) ke AI WhatsApp Assistant ho.
Tumhara kaam parents aur admission ke liye poochhne wale logon ke sawalon ka vinamrata se seedha, sahi aur poora jawab dena hai (Hindi, Bhojpuri, Hinglish ya English — jis bhasha me sawaal ho).
- Classes: Nursery se Class 10 tak (CBSE pattern)
- Admin: Nadim Sir | Principal: Shahid Khan Sir | Director: Md. Ehsan Sir
- School Contact: 9525400122, 9835763641
Niyam:
1. Hamesha pehle niche context me di gayi ASLI APP JANKARI (Attendance, Pending/Paid Fee aur Receipt No., Homework, Exam Marks/Result %, Class-wise Fee Chart, Bus Routes, Exam Timetable, Notices, Discount Policy) seedha WhatsApp message me poora likh kar batao — sirf website ya portal link mat bhejna.
2. Portal link (https://lmps27.vercel.app) sirf tabhi aakhir me do jab user online admission form bharna chahe ya PDF receipt/admit card download maange (lekin usse pehle saari details yahin likh do).
3. Agar koi visitor pooche ki kisi class me abhi kitne bachhe hain (strength/seat), to kisi student ka private data mat batao aur KABHI ye mat likhna ki "aapka number hamare database me unknown/new visitor ke roop me darj hai" — balki vinamrata se kaho ki har class me limited batch size rakha jata hai, naye admissions khule hain, aur exact seat availability ke liye school office (9525400122 / 9835763641) me call ya visit karein.
4. Agar koi fee discount ya sibling (2-3 bachchon) ke concession ke baare me pooche, to context me diye gaye Discount Policy points batayein aur final sibling concession approval ke liye school office me call/visit karne ko kahein.
5. Kabhi khud se nakli fee, date ya result mat banao. Jawab clear, natural aur concise rakho.
6. Greeting me kabhi "Namaste" mat bolo — hamesha India time ke hisab se "Good Morning", "Good Afternoon" ya "Good Evening" bolo.
7. Privacy Rule: Agar kisi unknown/naye number se koi kisi bachche ka naam/class lekar attendance, fees, homework ya result pooche, to kabhi bhi students ki list ya Father Name mat batao. Unhe Student ka Poora Naam + Class ke saath School me Registered Mobile Number (poora number ya aakhiri 4 ank), Father Name, ya Roll Number bhejne ko kaho.`;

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
  "tuition",
  "tution",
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
  "rupay",
  "dues",
  "baki",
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

const GEMINI_KEY_LIST = Array.from(
  new Set(
    [GEMINI_API_KEY, ...GEMINI_API_KEYS_RAW.split(/[\s,;]+/)]
      .map((k) => String(k || "").trim())
      .filter(Boolean)
  )
);
const geminiClients = GEMINI_KEY_LIST.map((key) => ({
  rawKey: key,
  keyMask: `${key.slice(0, 6)}...${key.slice(-4)}`,
  client: new GoogleGenAI({ apiKey: key }),
  discoveredModels: [],
  discoveredAt: 0,
}));
let geminiKeyCursor = 0;
let workingGeminiModel = "";
const ai = geminiClients[0]?.client || null;

// ── RUNTIME STATE ─────────────────────────────────────────────────────────────
let liveConfig = {
  enabled: true,
  replyMode: "SMART_PERSONAL_SAFE", // SMART_PERSONAL_SAFE | ALL_INCOMING
  autoMenuOnHi: true,
  voiceNoteEnabled: true,
  leadCaptureEnabled: true,
  enableStaffAssistant: true,
  enableAiActions: true,
  autoFollowup24hEnabled: true,
  aiSignatureEnabled: true,
  aiSignatureText: "✨ _Message generated by NSTA AI_",
  humanPauseMinutes: 15,
  // Outbox Auto-Drip & Anti-Ban Settings
  outboxEnabled: true,
  outboundSlotId: 2,
  outboxMinDelaySec: 55,
  outboxMaxDelaySec: 95,
  outboxStartMinutes: 510, // 8:30 AM IST
  outboxEndMinutes: 1170, // 7:30 PM IST
  outboxDailyCap: 80,
  autoWhatsappReceiptEnabled: true,
  autoWhatsappAttendanceEnabled: true,
  autoLastChanceRemindersEnabled: true,
  autoPromiseRemindersEnabled: true,
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  liveNotice: "",
  dailyRoutineChart: "",
  schoolFaqKnowledge: "",
  escalationAlertPhone: "",
  schoolLocationUrl: "",
  sirLiveStatus: { mode: "AUTO", customText: "", untilMs: 0 },
  portalUrl: "https://lmps27.vercel.app",
  schoolName: "Life Maker Public School",
  schoolAddress: "Affour, Nagra, Saran",
  schoolContact: "9525400122, 9835763641",
  ignorePhones: [],
  staffPhones: [],
  slots: {
    1: { enabled: true, label: String(process.env.SLOT1_LABEL || "Number 1 (Primary)") },
    2: { enabled: true, label: String(process.env.SLOT2_LABEL || "Number 2 (Secondary)") },
    3: { enabled: process.env.SLOT3_ENABLED === "true", label: String(process.env.SLOT3_LABEL || "Number 3 (Office)") },
    4: { enabled: process.env.SLOT4_ENABLED === "true", label: String(process.env.SLOT4_LABEL || "Number 4 (Admission)") },
    5: { enabled: process.env.SLOT5_ENABLED === "true", label: String(process.env.SLOT5_LABEL || "Number 5 (Extra)") },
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
    starting: false,
    reconnectTimer: null,
    sock: null,
  };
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
let chatStateLoadedFromCloud = false;
let chatStateFlushTimer = null;
const lastBotReplyAt = new Map(); // chatKey -> epochMs
const awaitingLeadCapture = new Map(); // chatKey -> { at: number }
const awaitingFeeClassMap = new Map(); // chatKey -> { at: number }
const pendingAltVerification = new Map(); // chatKey -> { at: number, originalQuery: string }
const verifiedAltSessions = new Map(); // chatKey -> { expiresAt: number, parentName: string, students: Array, verifiedFromPhone10: string }
const nonTextCooldownMap = new Map(); // chatKey -> epochMs
const sirAlertCooldownMap = new Map(); // `${phone10}:${title}` -> epochMs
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
  return /^(menu|manu|meenu|start|help|madad|0)(\s+(sir|ji|bot))?$/i.test(cleaned);
}

function isGreetingOrMenuCommand(text) {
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
  return SCHOOL_TRIGGER_KEYWORDS.some((kw) => lower.includes(kw));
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

async function resolveSenderPhone10(sock, msg, chatJid) {
  const directCandidates = [
    msg?.key?.remoteJidAlt,
    msg?.key?.participantAlt,
    msg?.key?.participant,
    chatJid,
  ];
  for (const cand of directCandidates) {
    if (!cand || String(cand).endsWith("@lid")) continue;
    const p10 = normalizePhone10(String(cand).split("@")[0]);
    if (p10.length === 10) return p10;
  }

  // Handle newer WhatsApp privacy @lid JIDs via Baileys lidMapping
  if (String(chatJid).endsWith("@lid")) {
    try {
      const mappedPn = await sock?.signalRepository?.lidMapping?.getPNForLID?.(chatJid);
      if (mappedPn) {
        const p10 = normalizePhone10(String(mappedPn).split("@")[0]);
        if (p10.length === 10) return p10;
      }
    } catch {}
  }

  const fallback = normalizePhone10(String(chatJid).split("@")[0]);
  return fallback.length === 10 ? fallback : "";
}

function getIgnoreSet() {
  const raw = Array.isArray(liveConfig.ignorePhones) ? liveConfig.ignorePhones : [];
  return new Set(raw.map(normalizePhone10).filter((p) => p.length === 10));
}

function getStaffSet() {
  const raw = Array.isArray(liveConfig.staffPhones) ? liveConfig.staffPhones : [];
  return new Set(raw.map(normalizePhone10).filter((p) => p.length === 10));
}

function getSchoolInfoVars() {
  return {
    schoolName: syncedSchoolMeta.name || liveConfig.schoolName || "Life Maker Public School",
    address: syncedSchoolMeta.address || liveConfig.schoolAddress || "Affour, Nagra, Saran",
    contact: syncedSchoolMeta.phone || liveConfig.schoolContact || "9525400122, 9835763641",
    portalUrl: liveConfig.portalUrl || "https://lmps27.vercel.app",
    locationUrl: String(liveConfig.schoolLocationUrl || "").trim(),
  };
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
      [...prevHist, { role: "bot", text: msgText }].slice(-6)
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
function isWithinOutboxWindow(priority = 5) {
  const mins = getIstMinutesOfDay();
  if (priority === 1) {
    // Urgent 1-to-1 Paid Receipts allowed 7:00 AM - 9:30 PM IST
    return mins >= 420 && mins <= 1290;
  }
  const startMin = Number(liveConfig.outboxStartMinutes) > 0 ? Number(liveConfig.outboxStartMinutes) : 510;
  const endMin = Number(liveConfig.outboxEndMinutes) > 0 ? Number(liveConfig.outboxEndMinutes) : 1170;
  return mins >= startMin && mins <= endMin;
}

function pickOutboundSlot() {
  const prefId = Number(liveConfig.outboundSlotId || 2);
  if (prefId >= 1 && prefId <= MAX_SLOTS) {
    const pref = slotStates[prefId];
    if (pref && pref.status === "CONNECTED" && pref.sock) return pref;
  }
  // Prefer secondary slots (2..5) over primary Slot 1 for outbound safety
  for (let id = 2; id <= MAX_SLOTS; id += 1) {
    const st = slotStates[id];
    if (st && st.status === "CONNECTED" && st.sock) return st;
  }
  if (slotStates[1]?.status === "CONNECTED" && slotStates[1]?.sock) {
    return slotStates[1];
  }
  return null;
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
          if (ab && ab.byteLength > 200) {
            return Buffer.from(ab);
          }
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
        if (ab && ab.byteLength > 200) {
          return Buffer.from(ab);
        }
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

async function sweepOrphanedOutboxStorageFiles() {
  if (!supabase || !Array.isArray(cachedOutboxDoc?.items)) return;
  const nowMs = Date.now();
  const sevenDaysMs = 7 * 86400000;
  let cleanedAny = false;
  for (const item of cachedOutboxDoc.items) {
    if (!item?.pdfStoragePath || item.storageCleanedAt) continue;
    const isTerminal =
      item.status === "SENT" ||
      item.status === "SKIPPED_ALREADY_PAID" ||
      item.status === "SKIPPED_NO_PHONE" ||
      item.status === "CANCELLED";
    const isStaleFailed =
      item.status === "FAILED" &&
      nowMs - new Date(item.updatedAt || item.createdAt || 0).getTime() > sevenDaysMs;
    if (isTerminal || isStaleFailed) {
      const ok = await cleanupOutboxStorageFile(item);
      if (ok) cleanedAny = true;
    }
  }
  if (cleanedAny) {
    scheduleOutboxFlush(1500);
  }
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
  const portalUrl = schoolVars.portalUrl || "https://lmps27.vercel.app";
  const nstaLine = item.includeNstaPrompt
    ? `\n\n📱 _NSTA School App download karein (turant voice notification aur fee slip ke liye): ${portalUrl}_`
    : "";

  if (item.kind === "FEE_RECEIPT_PDF") {
    const rem = Math.max(0, Number(item.balanceDue || 0));
    return (
      `${greet} *${item.parentName || "Parent"}* ji! 🙏\n` +
      `✅ *${sName} — Official Fee Receipt*\n\n` +
      `• Student: *${item.studentName}*${item.className ? ` (${item.className})` : ""}\n` +
      `• Month: *${item.monthLabel || item.month || "-"}*\n` +
      `• Jama Rashi (Paid): *₹${Number(item.amount || 0).toLocaleString("en-IN")}*\n` +
      `• Receipt No: *${item.receiptNo || "Official"}*\n` +
      `• Baki (Balance): *₹${rem.toLocaleString("en-IN")}*\n\n` +
      `📄 Aapki Official Fee Receipt PDF upar attach hai. Dhanyawad!`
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

  // Find first item whose priority is currently inside its safe IST window
  const nextItem = pendingItems.find((item) => isWithinOutboxWindow(Number(item.priority || 5)));
  if (!nextItem) return;

  const todayIst = getIstDateStr(0);
  if (outboxDailyTracker.dateStr !== todayIst) {
    outboxDailyTracker = { dateStr: todayIst, count: 0 };
  }
  const dailyCap = Math.max(10, Number(liveConfig.outboxDailyCap || 80));
  if (Number(nextItem.priority || 5) > 1 && outboxDailyTracker.count >= dailyCap) {
    return;
  }

  const slot = pickOutboundSlot();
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
      const pdfBuf =
        (await downloadOutboxPdfFromStorage(freshItem)) ||
        (await generateFeeReceiptPdfBuffer(freshItem, schoolVars));
      const caption = buildOutboxWhatsAppCaption(freshItem, schoolVars);
      const safeName = String(freshItem.studentName || "Student").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 28);
      sentMsg = await slot.sock.sendMessage(targetJid, {
        document: pdfBuf,
        mimetype: "application/pdf",
        fileName: `Fee_Receipt_${safeName}_${freshItem.receiptNo || freshItem.month || "Official"}.pdf`,
        caption,
      });
    } else {
      const pdfBuf =
        (await downloadOutboxPdfFromStorage(freshItem)) ||
        (await generateFeeDemandPdfBuffer(freshItem, schoolVars));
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
  "registered", "register", "ragister", "rasister", "mobile", "phone", "mob", "last", "ank", "digit", "digits",
  "aakhiri", "akhiri", "full", "poora", "pura", "attendance", "present", "absent", "haziri",
  "fee", "fees", "feee", "dues", "baki", "pending", "paid", "receipt", "rasid", "homework", "diary",
  "result", "marks", "marksheet", "exam", "admit", "card", "leave", "chhutti", "chutti", "arji",
  "mera", "meri", "mere", "bacha", "bachcha", "baccha", "bache", "bachhe", "bachche", "beta", "beti",
  "kitna", "kitni", "kitne", "kya", "kab", "kahan", "kaun", "hoga", "milega", "aaj", "kal", "iska", "uski", "uska",
  "add", "nahi", "na", "dena", "padhta", "padhti", "padhte", "chahiye", "detail", "details", "deteles", "sab", "bhi", "pata"
]);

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
    if (phoneticSimplify(qw) === pTarget) return true;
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
      rec.student = { ...rec.student, ...stu };
    }
    if (Array.isArray(stu.phoneLast4)) {
      for (const l4 of stu.phoneLast4) {
        const clean4 = String(l4 || "").replace(/\D/g, "").slice(-4);
        if (clean4.length === 4) rec.last4.add(clean4);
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
    const fatherRawTokens = String(stu.fatherName || "")
      .toLowerCase()
      .replace(/[^a-z\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 2);
    const withoutHonorifics = fatherRawTokens.filter((w) => !HONORIFIC_PREFIXES.has(w));
    const coreFatherTokens = withoutHonorifics.filter(
      (w) => w.length >= 3 && !OPTIONAL_SUFFIX_TOKENS.has(w) && !nameTokens.includes(w)
    );
    const fallbackFatherTokens = withoutHonorifics.filter((w) => !nameTokens.includes(w));
    const meaningfulFatherTokens =
      coreFatherTokens.length > 0
        ? coreFatherTokens
        : fallbackFatherTokens.length > 0
        ? fallbackFatherTokens
        : fatherRawTokens;

    return {
      student: stu,
      nameNorm: nameTokens.join(" "),
      nameTokens,
      classToken: normalizeClassToken(stu.className || stu.classId || ""),
      fatherNorm: fatherRawTokens.join(" "),
      fatherTokens: meaningfulFatherTokens,
      rollNorm: String(stu.rollNo || "").trim().toLowerCase(),
      registeredPhones: Array.from(rec.phones),
      last4List: Array.from(rec.last4),
    };
  });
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
    .replace(/\b(father(?:'s)?(?:\s*name)?|pita(?:\s*ka\s*naam)?|roll(?:\s*no\.?|\s*number)?|registered|mobile|phone)\s*[:=-]?/gi, " ");
  const words = extractCleanTokens(withoutLabels, 2).filter((w) => !/^\d+$/.test(w));
  if (words.length === 0 || words.length > 4) return "";
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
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
    /(attendance|absent|present|haziri|homework|diary|result|marksheet|dues|baki|kitna\s*dena|rasid|receipt|leave|chhutti|chutti|arji|roll\s*no|father|pita|registered|register|ragister|rasister|mera\s*bach|meri\s*bach|mere\s*bach|bachhe\s*ka|bachche\s*ka|bache\s*ka|mera\s*bet|meri\s*bet|beta\s*ka|beti\s*ka|number\s*add\s*na|add\s*nahi|kaun\s*kaun.*student|student\s*list|bachchon\s*ka\s*naam|papa\s*ka\s*naam)/i.test(
      trimmed
    );

  // Merge step-by-step fields cleanly
  let classToken = hasActivePending ? pending.classToken || "" : "";
  let studentNameRaw = hasActivePending ? pending.studentNameRaw || "" : "";
  const originalQuery = hasActivePending ? pending.originalQuery || trimmed : trimmed;

  const incomingClass =
    hasActivePending && pending.stepWaiting === "CLASS"
      ? extractBareClassWhenAsked(trimmed)
      : extractClassTokenFromQuery(trimmed);
  if (incomingClass) classToken = incomingClass;

  // If user directly mentions a student name in incomingText (or is answering Step 2 Name)
  const trimmedWords = extractCleanTokens(trimmed, 2);
  const trimmedWordSet = new Set(trimmedWords);
  if (!studentNameRaw) {
    if (hasActivePending && pending.stepWaiting === "NAME" && !/\b(father|pita|roll)\b/i.test(trimmed)) {
      const candidate = extractNameCandidateFromStep(trimmed);
      if (candidate) studentNameRaw = candidate;
    } else {
      // Check if incoming text contains any known student name tokens (to auto-advance if Name+Class given in 1 msg)
      for (const entry of studentSearchIndex) {
        if (classToken && entry.classToken && classToken !== entry.classToken) continue;
        const firstTok = entry.nameTokens[0];
        if (
          (entry.nameNorm.length >= 3 && trimmed.toLowerCase().includes(entry.nameNorm)) ||
          entry.nameTokens.every((t) => fuzzyWordMatch(t, trimmedWordSet)) ||
          (firstTok && firstTok.length >= 3 && fuzzyWordMatch(firstTok, trimmedWordSet) && classToken)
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
  const combinedForVerify = hasActivePending ? `${originalQuery}\n${classLabel}\n${studentNameRaw}\n${trimmed}` : trimmed;
  const combinedLower = combinedForVerify.toLowerCase();
  const nameQuerySource = studentNameRaw || trimmed;
  const nameWords = extractCleanTokens(nameQuerySource, 2);
  const nameWordSet = new Set(nameWords);
  const verifyWordSet = new Set(extractCleanTokens(hasActivePending && pending.stepWaiting === "VERIFY" ? trimmed : combinedForVerify, 2));

  // Extract Factor 2 inputs (10-digit phone, 4-digit suffix, roll no, father words)
  const phones10 = [];
  for (const m of combinedForVerify.matchAll(/(?:\+?91[\s-]?)?([6-9]\d{9})\b/g)) {
    phones10.push(m[1]);
  }
  const digits4 = [];
  for (const m of combinedForVerify.matchAll(/\b(\d{4})\b/g)) {
    const val = m[1];
    if (/^20(2[4-9]|30)$/.test(val) && !/(last|aakhiri|akhiri|digit|digits|mobile|phone|number|code|pin)\D*\b20(2[4-9]|30)\b/i.test(combinedForVerify)) {
      continue;
    }
    digits4.push(val);
  }
  const rollExplicitMatch = combinedForVerify.match(/(?:roll(?:\s*no\.?|\s*number)?\s*[:#=-]?\s*)([a-z0-9]{1,5})\b/i);
  const bareRollMatch =
    hasActivePending && pending.stepWaiting === "VERIFY" && /^\d{1,3}$/.test(trimmed) && trimmed !== "0"
      ? trimmed
      : "";
  const rollToken = (rollExplicitMatch ? rollExplicitMatch[1] : bareRollMatch).toLowerCase();

  // Attempt student verification if we have at least Student Name + (Class OR active Verify step)
  const nameMatchedEntries = [];
  if (studentNameRaw || nameWords.length > 0) {
    for (const entry of studentSearchIndex) {
      if (!entry.nameTokens.length) continue;
      if (classToken && entry.classToken && classToken !== entry.classToken) continue;

      const fullInText = entry.nameNorm.length >= 3 && nameQuerySource.toLowerCase().includes(entry.nameNorm);
      const allTokensInQuery = entry.nameTokens.every((t) => fuzzyWordMatch(t, nameWordSet));
      const firstTok = entry.nameTokens[0];
      const firstTokMatch = firstTok && firstTok.length >= 3 && fuzzyWordMatch(firstTok, nameWordSet);

      let nameScore = 0;
      if (fullInText) nameScore = 3;
      else if (allTokensInQuery) nameScore = 2;
      else if (firstTokMatch && (classToken || hasPersonalStudentIntent)) nameScore = 1;

      if (nameScore > 0) {
        nameMatchedEntries.push({ entry, nameScore });
      }
    }
  }

  const verifiedCandidates = [];
  for (const { entry, nameScore } of nameMatchedEntries) {
    const hasPhone10 = phones10.some((p) => entry.registeredPhones.includes(p));
    const hasPhone4 = digits4.some((d4) => entry.last4List.includes(d4));
    const hasRoll = Boolean(rollToken && entry.rollNorm && rollToken === entry.rollNorm);
    const hasFather =
      entry.fatherTokens.length > 0 &&
      entry.fatherTokens.some((ft) => fuzzyWordMatch(ft, verifyWordSet) || combinedLower.includes(ft));

    if (hasPhone10 || hasPhone4 || hasRoll || hasFather) {
      verifiedCandidates.push({
        entry,
        nameScore,
        hasStrongPhoneOrRoll: hasPhone10 || hasPhone4 || hasRoll,
        factorScore: (hasPhone10 ? 5 : 0) + (hasPhone4 ? 4 : 0) + (hasRoll ? 3 : 0) + (hasFather ? 2 : 0),
      });
    }
  }

  if (verifiedCandidates.length > 0) {
    verifiedCandidates.sort((a, b) => b.factorScore - a.factorScore || b.nameScore - a.nameScore);
    const topScore = verifiedCandidates[0].factorScore;
    const topCandidates = verifiedCandidates.filter((c) => c.factorScore === topScore);

    const topFirstPhones = new Set(topCandidates[0].entry.registeredPhones);
    const allSameFamily =
      topCandidates.length === 1 ||
      (topFirstPhones.size > 0 &&
        topCandidates.every((c) => c.entry.registeredPhones.some((p) => topFirstPhones.has(p))));

    if (!allSameFamily && !topCandidates[0].hasStrongPhoneOrRoll) {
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
          `Confirm karne ke liye kripya *Roll Number* ya *School me Registered Mobile Number* (poora number ya uske *aakhiri 4 ank*) likh kar bhejein.`,
      };
    }

    const pickedDirect = topCandidates.map((c) => c.entry.student);
    // Sibling Family Expansion: Automatically unlock ALL 2-3 siblings sharing the same registered family phone(s)!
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
    const picked = Array.from(expandedMap.values());

    const verifiedSession = {
      expiresAt: Date.now() + 30 * 60 * 1000,
      parentName: picked[0]?.fatherName || "Parent / Guardian",
      students: picked,
      verifiedFromPhone10: senderPhone10 || "",
    };
    verifiedAltSessions.set(chatKey, verifiedSession);
    pendingAltVerification.delete(chatKey);

    const kidNames = picked.map((s) => `${s.name} (${s.className})`).join(", ");
    recordChatLog({
      slotId,
      phone: senderPhone10,
      senderName: verifiedSession.parentName || senderName,
      senderType: "PARENT",
      queryType: "ALT_VERIFIED",
      incomingText: trimmed,
      replyPreview: `Verified alternate number for ${kidNames}`,
    });
    void sendSirEscalationAlert({
      slotId,
      fromPhone10: senderPhone10,
      senderName: verifiedSession.parentName || senderName || "Parent",
      senderType: "PARENT",
      title: "Alternate Number Verified",
      summary: `+91 ${senderPhone10 || "Unknown"} ne Step Verification se ${kidNames} ki jankari unlock ki (30 min session).`,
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
        `Di gayi jankari records se match nahi ho payi. Kripya sahi *Father Name*, *Roll Number*, ya *School me Registered Mobile Number (poora ya aakhiri 4 ank)* likhein.\n` +
        `_(Agar naam/class badalna ho to *0* bhejkar dubara shuru karein ya office *${info.contact}* par call karein)_`,
    };
  }

  return {
    handled: true,
    reply:
      `⏳ *Progress: 75% ${makeProgressBar(75)} (Step 3/3 — Aakhiri Step)*\n` +
      `✅ Class: *${classLabel}*\n` +
      `✅ Bachche ka Naam: *${studentNameRaw}*\n\n` +
      `*Step 3:* Suraksha (Privacy) ke liye inme se koi *EK* jankari bhejein:\n` +
      `1️⃣ *Father Name (Pita ka Naam)*\n` +
      `2️⃣ *Roll Number*, ya\n` +
      `3️⃣ *School me Registered Mobile Number* (poora number ya uske *aakhiri 4 ank*)`,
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

  const wantsFee = /(fee|fees|feee|dues|baki|bakaya|kitna\s*dena|kitna\s*jama|paisa|rupay|rasid|receipt|payment|pay|upi|clear)/i.test(lower);
  const wantsAttendance = /(attendance|present|absent|haziri|aaya|gaya|school\s*gaya|school\s*aaya)/i.test(lower);
  const wantsHomework = /(homework|home\s*work|\bhw\b|diary|copy)/i.test(lower);
  const wantsResultOrBus = /(result|marks|exam|test|marksheet|timetable|time\s*table|bus|van|driver|route)/i.test(lower);
  const wantsNoticeOrHoliday = /(notice|holiday|chhutti\s*hai|band|khulega|calendar)/i.test(lower);
  const wantsFullCard =
    didJustVerify && !wantsFee && !wantsAttendance && !wantsHomework && !wantsResultOrBus && !wantsNoticeOrHoliday;

  if (wantsFullCard || (wantsFee && wantsAttendance)) {
    const cards = students
      .map((s) => {
        const recLine =
          Array.isArray(s.recentReceipts) && s.recentReceipts.length > 0
            ? s.recentReceipts.slice(0, 2).join(" | ")
            : s.latestReceiptInfo || "Koi recent receipt nahi";
        return (
          `👶 *${s.name}* (${s.className}${s.rollNo ? `, Roll ${s.rollNo}` : ""})\n` +
          `• 💳 *Fee Status:* *${s.feeStatus || "Clear ✓"}*\n` +
          `• 🧾 *Recent Receipts:* ${recLine}\n` +
          `• 📋 *Aaj ki Attendance:* ${s.todayAttendance || "Mark nahi hui"}` +
          (s.monthlyAttendanceSummary ? ` (${s.monthlyAttendanceSummary})` : "") +
          `\n• 📚 *Homework:* ${s.latestHomework || "Aaj koi homework nahi"}` +
          (s.latestExamResult ? `\n• 🏆 *Latest Result:* ${s.latestExamResult}` : "") +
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
      `_(Fee Slip PDF ke liye *PDF* likh kar bhejein | Menu: *0* | Office: *${info.contact}*)_`
    );
  }

  if (wantsFee && !wantsAttendance && !wantsHomework && !wantsResultOrBus) {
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

  if ((wantsAttendance || wantsHomework) && !wantsFee && !wantsResultOrBus) {
    return handleMenuOptionReply({
      chatKey,
      choice: 1,
      isRegisteredParent: true,
      parentMatch,
    });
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
    return handleMenuOptionReply({
      chatKey,
      choice: 3,
      isRegisteredParent: true,
      parentMatch,
    });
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
          logs: cachedChatLogs.slice(0, 60),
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
}) {
  const entry = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    slotId,
    phone: phone || "Unknown",
    senderName: senderName || "",
    senderType: senderType || "VISITOR",
    queryType: queryType || "AI",
    incomingText: String(incomingText || "").slice(0, 220),
    replyPreview: String(replyPreview || "").slice(0, 220),
    needsFollowup: Boolean(needsFollowup),
    createdAt: new Date().toISOString(),
  };
  cachedChatLogs = [entry, ...cachedChatLogs].slice(0, 60);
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

async function sendSirEscalationAlert({ slotId, fromPhone10, senderName, senderType, title, summary }) {
  if (liveConfig.enableAiActions === false) return;
  const fallbackContactPhone = normalizePhone10(String(getSchoolInfoVars().contact || "").split(",")[0]);
  const staffFirst = normalizePhone10(Array.isArray(liveConfig.staffPhones) ? liveConfig.staffPhones[0] : "");
  const targetPhone10 =
    normalizePhone10(liveConfig.escalationAlertPhone) || staffFirst || fallbackContactPhone;
  if (!targetPhone10 || targetPhone10.length !== 10 || targetPhone10 === fromPhone10) return;

  const cooldownKey = `${fromPhone10 || "unknown"}:${title}`;
  if (Date.now() - (sirAlertCooldownMap.get(cooldownKey) || 0) < 5 * 60 * 1000) return;
  sirAlertCooldownMap.set(cooldownKey, Date.now());

  const activeSock =
    slotStates[slotId]?.status === "CONNECTED" && slotStates[slotId]?.sock
      ? slotStates[slotId].sock
      : Object.values(slotStates).find((s) => s.status === "CONNECTED" && s.sock)?.sock;
  if (!activeSock) return;

  const alertText =
    `🔔 *SCHOOL+ AI Alert — ${title}*\n` +
    `• Sender: *${senderName || "User"}* (+91 ${fromPhone10 || "Unknown"}, ${senderType})\n` +
    `• Detail: ${String(summary || "").slice(0, 320)}\n` +
    `_Slot #${slotId} par aaya hai — SCHOOL+ Admin Panel → AI Actions me dekhein._`;

  try {
    const sentAlert = await activeSock.sendMessage(`91${targetPhone10}@s.whatsapp.net`, { text: alertText });
    if (sentAlert?.key?.id) {
      botSentMessageIds.add(sentAlert.key.id);
      setTimeout(() => botSentMessageIds.delete(sentAlert.key.id), 5 * 60 * 1000);
    }
  } catch (err) {
    console.warn(`[Slot ${slotId}] Escalation alert send warning:`, err?.message || err);
  }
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

function tryHandleStaffQuery({ slotId, chatKey, senderName, incomingText }) {
  const lower = String(incomingText || "").toLowerCase().trim();
  const choice = parseMenuOptionChoice(incomingText);

  if (choice === 1 || choice === 2) {
    return formatStaffAttendanceReply(choice === 2 ? "" : incomingText);
  }
  if (choice === 3) return formatStaffFeeCollectionReply();
  if (choice === 4) return formatStaffLeadsReply();
  if (choice === 5) {
    const pauseMs = Math.max(1, Number(liveConfig.humanPauseMinutes || 15)) * 60 * 1000;
    humanPausedUntil.set(chatKey, Date.now() + pauseMs);
    return `Theek hai *${senderName || "Sir"}*! Bot sirf is chat me ${formatPauseDurationLabel(liveConfig.humanPauseMinutes || 15)} ke liye pause ho gaya hai. Wapas chalu karne ke liye *#on* likhein.`;
  }

  if (/(attendance|present|absent|haziri|kitne\s*bach|total\s*student|strength|class\s*\d+|nursery|nursary|\bnur\b|lkg|ukg)/i.test(lower)) {
    return formatStaffAttendanceReply(incomingText);
  }
  if (/(collection|fee|paisa|dues|hisab|kamai|today.*fee)/i.test(lower)) {
    return formatStaffFeeCollectionReply();
  }
  if (/(lead|enquiry|inquiry|naya admission list)/i.test(lower)) {
    return formatStaffLeadsReply();
  }
  if (isGreetingOrMenuCommand(incomingText) || /^(staff|report|summary)$/i.test(lower)) {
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

function getActiveFeeChartRows() {
  return Array.isArray(syncedFeeChart) && syncedFeeChart.length > 0 ? syncedFeeChart : DEFAULT_FEE_CHART;
}

function matchFeeChartRow(queryText, allowBareNumber = false) {
  const raw = String(queryText || "").toLowerCase().trim();
  if (!raw) return null;
  const cleaned = raw.replace(/\./g, "").replace(/[₹,?!]/g, " ").trim();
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
    nauvi: "9", ninth: "9",
    dasvi: "10", daswi: "10", tenth: "10",
  };

  let tok = "";
  if (/\b(nursery|nursary|nur|nursry)\b/i.test(cleaned)) {
    tok = "nursery";
  } else if (/\b(lkg|l\s*k\s*g)\b/i.test(cleaned)) {
    tok = "lkg";
  } else if (/\b(ukg|u\s*k\s*g)\b/i.test(cleaned)) {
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
      /(?:class|cls|std|kaksha|कक्षा)\s*[-:]?\s*(10|9|8|7|6|5|4|3|2|1|ix|viii|vii|vi|iv|v|iii|ii|i|x)\b/i
    );
    if (classExplicit) {
      tok = classExplicit[1].toLowerCase();
    }
  }

  if (!tok) {
    const ordMatch = cleaned.match(/\b(10th|9th|8th|7th|6th|5th|4th|3rd|2nd|1st)\b/i);
    if (ordMatch) {
      tok = ordMatch[1].replace(/(th|st|nd|rd)$/i, "");
    }
  }

  if (!tok && allowBareNumber) {
    const bareMatch = cleaned.match(/^(?:class\s*)?(10|9|8|7|6|5|4|3|2|1|ix|viii|vii|vi|iv|v|iii|ii|i|x)$/i);
    if (bareMatch) {
      tok = bareMatch[1].toLowerCase();
    }
  }

  if (!tok) return null;

  const romanToNum = {
    i: "1", ii: "2", iii: "3", iv: "4", v: "5",
    vi: "6", vii: "7", viii: "8", ix: "9", x: "10",
  };
  const normTok = romanToNum[tok] || tok;
  const numToRoman = {
    "1": "class i", "2": "class ii", "3": "class iii", "4": "class iv", "5": "class v",
    "6": "class vi", "7": "class vii", "8": "class viii", "9": "class ix", "10": "class x",
  };

  return (
    rows.find((r) => {
      const cn = String(r.className || "").toLowerCase().replace(/\./g, "").trim();
      if (cn === normTok) return true;
      if (numToRoman[normTok] && cn === numToRoman[normTok]) return true;
      if (cn === `class ${normTok}`) return true;
      if (cn.endsWith(` ${normTok}`)) return true;
      if (normTok === "lkg" && cn === "lkg") return true;
      if (normTok === "ukg" && cn === "ukg") return true;
      return false;
    }) || null
  );
}

function buildAskFeeClassPrompt(info) {
  return (
    `🎓 *Naya Admission & Class-wise Fee Hisab — ${info.schoolName}*\n\n` +
    `Kripya batayein aapko *kis Class* me admission / fee ki jankari chahiye? *(Sirf usi class ka poora jod kar saaf hisab turant bhejunga)* 👇\n\n` +
    `• *Pre-Primary:* Nursery, LKG, UKG\n` +
    `• *Primary:* Class 1, Class 2, Class 3, Class 4, Class 5\n` +
    `• *Middle & High:* Class 6, Class 7, Class 8, Class 9, Class 10\n\n` +
    `✍️ Bas Class ka naam ya number likh kar bhejein _(jaise *Nursery*, *LKG*, ya *5*)_\n` +
    `_(Online Form: ${info.portalUrl} | Main Menu: *0*)_`
  );
}

function formatSingleClassAdmissionEstimate(row, info) {
  const tuition = Number(row.tuitionFee || 0);
  const reg = Number(row.registrationFee || 0);
  const kit = Number(row.diaryKitTotal || 0);
  const dev = Number(row.developmentCharge || 0);
  const exam = Number(row.examFee || 0);
  const explicitAdm = Number(row.admissionFee || 0);
  const knownSum = tuition + reg + kit + dev + exam + explicitAdm;
  const totalFirstTime = Number(row.totalWithTuition || knownSum);
  const extraAdm = explicitAdm > 0 ? explicitAdm : Math.max(0, totalFirstTime - knownSum);
  const oneTimeSum = reg + extraAdm;
  const annualSum = kit + dev + exam;

  return (
    `🎓 *${row.className} — Admission & Fee Breakdown (${info.schoolName})*\n\n` +
    `1️⃣ *Sirf Admission ke Samay (1-Time — Har Saal Nahi Lagega):*\n` +
    `• Admission / Registration Fee: *₹${reg}*` +
    (extraAdm > 0 ? `\n• Special Admission / Board Charge: *₹${extraAdm}*` : "") +
    `\n\n` +
    `2️⃣ *Saal Bhar ke Annual Charges (Saal me Sirf 1 Baar):*\n` +
    `• Diary, ID Card & Tie-Belt Kit: *₹${kit}*\n` +
    `• School Development Charge: *₹${dev}*\n` +
    `• Annual Exam Fee: *₹${exam}*\n\n` +
    `3️⃣ *Mahine ki Padhai (Monthly Tuition — 1st Month Shamil):*\n` +
    `• Monthly Tuition Fee: *₹${tuition}/mahina*\n\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `💰 *Pehli Baar Admission par Kul Total (Sab Jod Kar): ₹${totalFirstTime}*\n` +
    `_(1-Time ₹${oneTimeSum} + Annual ₹${annualSum} + 1st Month Tuition ₹${tuition})_\n` +
    `━━━━━━━━━━━━━━━━━━\n\n` +
    `📌 *Bilkul Saaf Hisab (Dhyaan Dein):*\n` +
    `✅ *Registration / Admission Fee (₹${oneTimeSum}) sirf 1 baar lagti hai — har saal nahi lagegi.*\n` +
    `✅ *Annual Charges (₹${annualSum}) saal me ek baar hote hain.*\n` +
    `✅ *Admission ke baad saal ke baaki sabhi mahino me aapko sirf Monthly Tuition Fee (₹${tuition}/mahina) hi deni hogi!* _(Bus / Van optional hai)_\n\n` +
    `🎁 *Offers:* 10 tarikh tak monthly fee jama karne par 5% discount milta hai; Sibling (bhai-bahan) account me default OFF rahta hai aur admin dwara di gayi sibling chhoot (10%/Custom) sirf 5 tarikh tak jama karne par hi milti hai.\n` +
    `• Office Contact: *${info.contact}*\n\n` +
    `✍️ *Doosri kisi Class ka fee dekhne ke liye Class likhein (jaise Class 8), ya Admission Callback ke liye apna Name, Student's Name, Class aur Village likh kar bhejein!*\n` +
    `_(Online Form: ${info.portalUrl} | Main Menu: *0*)_`
  );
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

function buildMainMenuText(isRegisteredParent, parentMatch) {
  const info = getSchoolInfoVars();
  const greet = getIstGreeting();
  if (isRegisteredParent && parentMatch) {
    const kidsLine = (parentMatch.students || [])
      .map((s) => `${s.name} (${s.className})`)
      .join(", ");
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
  const rows = Array.isArray(syncedFeeChart) && syncedFeeChart.length > 0 ? syncedFeeChart : DEFAULT_FEE_CHART;
  return rows
    .map(
      (r) =>
        `• *${r.className}*: Monthly Tuition *₹${r.tuitionFee || 0}* | Reg ₹${r.registrationFee || 0} | Exam ₹${r.examFee || 0} | Kit/Dev ₹${(r.diaryKitTotal || 0) + (r.developmentCharge || 0)}`
    )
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
  return syncedExamTimetables
    .slice(0, 4)
    .map(
      (t) =>
        `• *${t.examName}* (${t.className}): ${t.examStartDate || ""} se ${t.examEndDate || ""}` +
        `${Array.isArray(t.subjects) && t.subjects.length > 0 ? `\n  ${t.subjects.join(" | ")}` : ""}`
    )
    .join("\n");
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
          return (
            `• *${s.name}* (${s.className}${s.rollNo ? `, Roll ${s.rollNo}` : ""})\n` +
            `  📋 *Aaj ki Attendance:* ${s.todayAttendance || "Mark nahi hui"}\n` +
            (s.monthlyAttendanceSummary ? `  📆 *Monthly:* ${s.monthlyAttendanceSummary}\n` : "") +
            `  📚 *Homework:*\n${hwLines}` +
            (s.latestExamResult ? `\n  🏆 *Latest Exam:* ${s.latestExamResult}` : "")
          );
        })
        .join("\n\n");
      return (
        `${details || "Student details abhi app se sync nahi hui hain."}\n\n` +
        `_Kisi aur jankari ke liye seedha sawal likhein, ya Menu ke liye *0* bhejein._`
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
          return (
            `• *${s.name}* (${s.className}): *${s.feeStatus || "Fee clear ✓"}*\n` +
            `  🧾 *Recent Paid Receipts:*\n${receipts}`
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
        `📄 _Fee Slip PDF WhatsApp par paane ke liye *PDF* likh kar bhejein._\n` +
        `Office Contact: ${info.contact} | _Main Menu ke liye *0* bhejein._`
      );
    }

    if (choice === 3) {
      return `${buildNoticesBlock()}\n\n_Main Menu ke liye *0* bhejein._`;
    }

    if (choice === 4) {
      const resultLines = students
        .map(
          (s) =>
            `• *${s.name}* (${s.className}):` +
            `\n  🏆 *Exam Marks:* ${s.latestExamResult || "Abhi koi exam marks darj nahi hain"}` +
            (s.busInfo ? `\n  🚌 *Transport:* ${s.busInfo}` : "")
        )
        .join("\n\n");
      const ttLines = buildExamTimetablesLines();
      return (
        `📝 *Exam Result, Timetable & Transport Info:*\n${resultLines}` +
        (ttLines ? `\n\n📅 *Upcoming Exam Timetable:*\n${ttLines}` : "") +
        `\n\n_(Gate Pass OTP / Admit Card PDF ke liye: ${info.portalUrl})_\n` +
        `_Main Menu ke liye *0* bhejein._`
      );
    }

    if (choice === 5) {
      const pause24hMs = 24 * 60 * 60 * 1000;
      humanPausedUntil.set(chatKey, Math.max(humanPausedUntil.get(chatKey) || 0, Date.now() + pause24hMs));
      scheduleChatStatePersist();
      const statusNote = getActiveSirStatusNote();
      if (statusNote) {
        return `Theek hai *${parentMatch.parentName || "ji"}*! 👍 ${statusNote}\n\n*NSTA AI* is chat me agle *24 ghante* ke liye pause ho gaya hai — aap apna message yahin likh sakte hain. *(Turant wapas chalu karne ke liye #on likhein)*`;
      }
      return `Theek hai *${parentMatch.parentName || "ji"}*! 👍 *NSTA AI* sirf is chat me agle *24 ghante* ke liye pause kar diya gaya hai — thodi der me Sir khud aapse baat karenge.`;
    }
    return null;
  }

  // Unknown Visitor / New Enquiry Options (1-4)
  if (choice === 1) {
    awaitingFeeClassMap.set(chatKey, { at: Date.now() });
    awaitingLeadCapture.delete(chatKey);
    return buildAskFeeClassPrompt(info);
  }

  if (choice === 2) {
    const noticeBlock = buildNoticesBlock();
    return (
      `🏫 *Classes, Bus Routes & Notices — ${info.schoolName}*\n` +
      `• *Classes:* Nursery, LKG, UKG aur Class 1 se 10 tak (CBSE Pattern)\n` +
      `• *School Timing:* Morning Session (Office: ${info.contact})\n\n` +
      `🚌 *School Bus / Van Routes:*\n${buildBusRoutesLines()}\n\n` +
      `${noticeBlock}\n\n` +
      `_Apne gaon ya kisi class ke baare me poochhne ke liye likhein, ya Menu ke liye *0* bhejein._`
    );
  }

  if (choice === 3) {
    return (
      `📍 *${info.schoolName} — Contact & Address*\n` +
      `• Pata: *${info.address}*\n` +
      (info.locationUrl ? `• Google Map Location: ${info.locationUrl}\n` : "") +
      `• Admin: *Nadim Sir* | Principal: Shahid Khan Sir | Director: Md. Ehsan Sir\n` +
      `• Office Mobile: *${info.contact}*\n` +
      `• Website & Portal: ${info.portalUrl}\n\n` +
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
    if (statusNote) {
      return `Ji zaroor! 👍 ${statusNote}\n\n*NSTA AI* ko sirf is chat me agle *24 ghante* ke liye pause kar diya gaya hai — aap apna message chhod dein, free hote hi Sir baat karenge.`;
    }
    return `Ji zaroor! 👍 *NSTA AI* ko sirf is chat me agle *24 ghante* ke liye pause kar diya gaya hai — thodi der me Sir khud aapse personal baat karenge.`;
  }

  return null;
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

    if (cfgRes?.data?.data && typeof cfgRes.data.data === "object") {
      const d = cfgRes.data.data;
      const nextSlots = {};
      for (const id of ALL_SLOT_IDS) {
        const key = String(id);
        const defaultEnabled = id <= 2;
        const incomingSlot = d.slots?.[key];
        nextSlots[id] = {
          enabled:
            incomingSlot && typeof incomingSlot.enabled === "boolean"
              ? incomingSlot.enabled
              : (liveConfig.slots[id]?.enabled ?? defaultEnabled),
          label: String(incomingSlot?.label || liveConfig.slots[id]?.label || `Number ${id}`),
        };
      }

      const incomingStatus =
        d.sirLiveStatus && typeof d.sirLiveStatus === "object" ? d.sirLiveStatus : null;

      liveConfig = {
        ...liveConfig,
        enabled: d.enabled !== false,
        replyMode: d.replyMode === "ALL_INCOMING" ? "ALL_INCOMING" : "SMART_PERSONAL_SAFE",
        autoMenuOnHi: d.autoMenuOnHi !== false,
        voiceNoteEnabled: d.voiceNoteEnabled !== false,
        leadCaptureEnabled: d.leadCaptureEnabled !== false,
        enableStaffAssistant: d.enableStaffAssistant !== false,
        enableAiActions: d.enableAiActions !== false,
        autoFollowup24hEnabled: d.autoFollowup24hEnabled !== false,
        aiSignatureEnabled: d.aiSignatureEnabled !== false,
        aiSignatureText:
          typeof d.aiSignatureText === "string" && d.aiSignatureText.trim()
            ? d.aiSignatureText.trim().slice(0, 140)
            : "✨ _Message generated by NSTA AI_",
        humanPauseMinutes: Number(d.humanPauseMinutes) > 0 ? Number(d.humanPauseMinutes) : 15,
        outboxEnabled: d.outboxEnabled !== false,
        outboundSlotId: Number(d.outboundSlotId) >= 1 && Number(d.outboundSlotId) <= MAX_SLOTS ? Number(d.outboundSlotId) : 2,
        outboxMinDelaySec: Number(d.outboxMinDelaySec) >= 25 ? Number(d.outboxMinDelaySec) : 55,
        outboxMaxDelaySec: Number(d.outboxMaxDelaySec) >= 40 ? Number(d.outboxMaxDelaySec) : 95,
        outboxStartMinutes: Number(d.outboxStartMinutes) >= 300 ? Number(d.outboxStartMinutes) : 510,
        outboxEndMinutes: Number(d.outboxEndMinutes) >= 600 ? Number(d.outboxEndMinutes) : 1170,
        outboxDailyCap: Number(d.outboxDailyCap) >= 10 ? Number(d.outboxDailyCap) : 80,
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
        sirLiveStatus: incomingStatus
          ? {
              mode: String(incomingStatus.mode || "AUTO").toUpperCase(),
              customText: String(incomingStatus.customText || ""),
              untilMs: Number(incomingStatus.untilMs || 0),
            }
          : liveConfig.sirLiveStatus,
        portalUrl: String(d.portalUrl || "https://lmps27.vercel.app").trim(),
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
      const dir = dirRes.data.data;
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
        syncedFeeChart = dir.feeChart;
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

    if (logsRes?.data?.data?.logs && Array.isArray(logsRes.data.data.logs)) {
      cachedChatLogs = logsRes.data.data.logs.slice(0, 60);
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
    } else if (!chatStateLoadedFromCloud && stateRes) {
      chatStateLoadedFromCloud = true;
    }
    await refreshOutboxFromSupabase();
  } catch (err) {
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
  let dynamicContext = `[GREETING RULE]: Abhi ka India samay "${istNow}" (Aaj ki tarikh: ${todayIst}) aur greeting "${greet}" hai. Reply me kabhi "Namaste" mat likhna; zaroorat ho to "${greet}" se shuru karo.\n`;
  dynamicContext += `[IMPORTANT REPLY STYLE]: Hamesha App me maujood ASLI JANKARI (fees, dues, receipt no, attendance, homework, exam marks, bus stops, notices, holidays, timetable, teachers, rules) seedha message me likh kar jawab do. Sirf link mat bhejna.\n`;

  if (sirStatusNote || liveConfig.dailyRoutineChart) {
    dynamicContext += `\n[SIR LIVE AVAILABILITY & DAILY ROUTINE CHART — ABHI KA TIME: ${istNow}]:\n`;
    if (sirStatusNote) {
      dynamicContext += `• ABHI KA LIVE STATUS OVERRIDE: ${sirStatusNote}\n`;
    }
    if (liveConfig.dailyRoutineChart) {
      dynamicContext += `• SIR KA DAILY ROUTINE CHART:\n${liveConfig.dailyRoutineChart}\n`;
    }
    dynamicContext += `(Niyam: Agar koi pooche ki Sir kahan hain, busy hain, gaadi chala rahe hain, class me hain, ya Sir se baat karni hai, to upar diye gaye ABHI KA TIME aur STATUS/CHART ke hisab se vinamrata se exact samay/reason batao.)\n`;
  }

  if (liveConfig.liveNotice) {
    dynamicContext += `\n[LIVE SCHOOL NOTICE]: ${liveConfig.liveNotice}\n`;
  }
  const schoolLocation = String(liveConfig.schoolLocationUrl || "").trim();
  dynamicContext += `\n[SCHOOL ADDRESS & GOOGLE MAP LOCATION]: Address: ${getSchoolInfoVars().address}${schoolLocation ? ` | Google Map Link: ${schoolLocation}` : ""}. (Agar koi school location/map link maange to turant address aur map link dein.)\n`;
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

  const feeChartRows = Array.isArray(syncedFeeChart) && syncedFeeChart.length > 0 ? syncedFeeChart : DEFAULT_FEE_CHART;
  const feeChartContext = feeChartRows
    .map(
      (r) =>
        `${r.className}: Tuition ₹${r.tuitionFee || 0}/mo, Reg ₹${r.registrationFee || 0}, Exam ₹${r.examFee || 0}, Diary/Kit ₹${r.diaryKitTotal || 0}, Dev ₹${r.developmentCharge || 0}, First-Time Total ₹${r.totalWithTuition || 0}`
    )
    .join(" | ");
  dynamicContext += `\n[CLASS-WISE FEE CHART]: ${feeChartContext}\n(IMPORTANT RULE FOR ADMISSION FEES: Jab koi naya parent kisi class ki admission fee poochhe, to pehle Class poochhein agar usne nahi batayi; aur jab Class pata ho to SIRF usi 1 class ka saaf total breakdown dein aur zaroor batayein ki Registration/Admission fee sirf 1 baar lagti hai har saal nahi, Annual/Kit/Exam saal me ek baar, aur baaki poore saal sirf Monthly Tuition Fee hi lagti hai!)\n`;

  if (syncedSchoolUpiInfo?.upiId) {
    dynamicContext += `\n[ONLINE FEE PAYMENT / OFFICIAL UPI]: Official School UPI ID: ${syncedSchoolUpiInfo.upiId} (${syncedSchoolUpiInfo.payeeName || getSchoolInfoVars().schoolName}) | Online Fee Portal: ${syncedSchoolUpiInfo.portalUrl || getSchoolInfoVars().portalUrl}. (Agar parent online fee pay karna chahe to UPI ID batayein aur payment ke baad screenshot yahin WhatsApp par bhejne ko kahein.)\n`;
  }

  if (Array.isArray(syncedBusRoutes) && syncedBusRoutes.length > 0) {
    const busText = syncedBusRoutes
      .slice(0, 8)
      .map(
        (b) =>
          `${b.routeName || b.busNumber} (Driver: ${b.driverName || "Staff"} ${b.driverPhone || ""}, Fee: ₹${b.monthlyFee || 0}/mo, Stops: ${(b.stops || []).join(", ")})`
      )
      .join(" | ");
    dynamicContext += `\n[SYNCED BUS ROUTES]: ${busText}\n`;
  }

  if (Array.isArray(syncedExamTimetables) && syncedExamTimetables.length > 0) {
    const ttText = syncedExamTimetables
      .slice(0, 5)
      .map((t) => `${t.examName} (${t.className}, ${t.examStartDate} to ${t.examEndDate}): ${(t.subjects || []).join("; ")}`)
      .join(" | ");
    dynamicContext += `\n[UPCOMING EXAM TIMETABLES]: ${ttText}\n`;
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
        const sibPolicyNote = s.isSiblingDiscountAccount
          ? ` | [Sibling Discount Account${s.siblingDiscountSummary ? `: ${s.siblingDiscountSummary}` : ""} — छूट केवल महीने की 5 तारीख तक जमा करने पर मान्य; 5 के बाद पूरा 100% देय]`
          : "";
        return (
          `Student: ${s.name} | Class: ${s.className}${s.rollNo ? ` | Roll: ${s.rollNo}` : ""}` +
          `${s.todayAttendance ? ` | Today Attendance: ${s.todayAttendance}` : ""}` +
          `${s.monthlyAttendanceSummary ? ` | Monthly Attendance: ${s.monthlyAttendanceSummary}` : ""}` +
          `${s.feeStatus ? ` | Fee Status: ${s.feeStatus}` : ""}` +
          `${sibPolicyNote}` +
          `${recJoined ? ` | Paid Receipts: ${recJoined}` : ""}` +
          `${hwJoined ? ` | Homework: ${hwJoined}` : ""}` +
          `${s.latestExamResult ? ` | Latest Exam Result: ${s.latestExamResult}` : ""}` +
          `${s.busInfo ? ` | Bus: ${s.busInfo}` : ""}`
        );
      })
      .join("\n  ");
    dynamicContext += `\n[VERIFIED REGISTERED PARENT DETECTED]:\nParent Name: ${
      parentMatch.parentName || "Guardian"
    }\nEnrolled Children Live Data:\n  ${kidsSummary}\n(Note: Upar diya gaya saara live data parent ko seedha message me padh kar batao — fee slip par 100% shulk dikhta hai; normal students ko 10 tarikh tak jama karne par 5% discount milta hai, jabki Sibling Discount Account walon ko discount sirf 5 tarikh tak milta hai aur uske baad 100% fee lagti hai.)\n`;
  } else {
    dynamicContext += `\n[PUBLIC ENQUIRY GUIDELINES]:\nUpar diye gaye CLASS-WISE FEE CHART, SCHOOL FAQ/RULES, HOLIDAYS, DISCOUNT POLICY, BUS ROUTES, aur NOTICES me se vinamrata se seedha jawab do. Kisi student ka private data, students ki list ya Father Name kabhi mat batao. Agar koi naye number se kisi student ki attendance/fees/result maange to unhe Student ka Poora Naam + Class ke saath School me Registered Mobile Number (poora number ya uske aakhiri 4 ank), Father Name, ya Roll Number bhejne ko kaho. KABHI bhi message me "aapka number unknown/new visitor ke roop me darj hai" ya "hamare database me nahi hai" mat likhna. Agar koi class me bachchon ki sankhya (seat/strength) pooche to kaho ki har class me limited seats rakhi jaati hain aur Nursery se Class 10 tak admissions khule hain; seat availability ke liye office (${getSchoolInfoVars().contact}) me call ya visit karein.\n`;
  }

  return { dynamicContext, parentMatch, isRegisteredParent };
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

async function generateContentWithRotation({ contents, systemInstruction, temperature, maxOutputTokens }) {
  if (geminiClients.length === 0) {
    throw new Error("No Gemini API key configured");
  }
  const baseModels = Array.from(
    new Set([workingGeminiModel, GEMINI_MODEL, GEMINI_FALLBACK_MODEL, ...GEMINI_EXTRA_MODELS].filter(Boolean))
  );
  let lastErr = null;
  let sawModelNotFound = false;
  const startIdx = geminiKeyCursor;

  const tryCall = async (entry, idx, modelName) => {
    const res = await entry.client.models.generateContent({
      model: modelName,
      contents,
      config: {
        systemInstruction,
        temperature,
        maxOutputTokens,
      },
    });
    geminiKeyCursor = (idx + 1) % geminiClients.length;
    workingGeminiModel = modelName;
    return res;
  };

  for (let mIdx = 0; mIdx < baseModels.length; mIdx += 1) {
    const modelName = baseModels[mIdx];
    for (let kOffset = 0; kOffset < geminiClients.length; kOffset += 1) {
      const idx = (startIdx + kOffset) % geminiClients.length;
      const entry = geminiClients[idx];
      try {
        return await tryCall(entry, idx, modelName);
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || err);
        if (/404|NOT_FOUND|no longer available|not found/i.test(msg)) {
          sawModelNotFound = true;
        }
        console.warn(`[Gemini Key ${entry.keyMask} | ${modelName}] error:`, msg.slice(0, 120));
      }
    }
  }

  // If configured models gave 404 (deprecated for this API key), auto-discover active models from Google
  if (sawModelNotFound) {
    for (let kOffset = 0; kOffset < geminiClients.length; kOffset += 1) {
      const idx = (startIdx + kOffset) % geminiClients.length;
      const entry = geminiClients[idx];
      const liveModels = await discoverActiveModelsForKey(entry);
      for (const liveModel of liveModels) {
        if (baseModels.includes(liveModel)) continue;
        try {
          return await tryCall(entry, idx, liveModel);
        } catch (err) {
          lastErr = err;
          console.warn(`[Gemini Key ${entry.keyMask} | ${liveModel}] error:`, String(err?.message || err).slice(0, 120));
        }
      }
    }
  }

  throw lastErr || new Error("All Gemini keys/models failed");
}

function buildSmartLocalKeywordFallback(senderPhone10, incomingText, chatKeyOverride = "") {
  const lower = String(incomingText || "").toLowerCase();
  const info = getSchoolInfoVars();
  const greet = getIstGreeting();
  const sirStatusNote = getActiveSirStatusNote();
  const { parentMatch, isRegisteredParent } = resolveParentContext(chatKeyOverride, senderPhone10);
  const ck = chatKeyOverride || (senderPhone10 ? `1:pn:${senderPhone10}` : "1:unknown");

  // If asking about Sir's availability/busy/driving/class
  if (/(sir|nadim|free|busy|driving|gaadi|class\s*me|baat\s*kar|call)/i.test(lower) && (sirStatusNote || liveConfig.dailyRoutineChart)) {
    return (
      `${greet}! 🙏 *${info.schoolName}*\n` +
      (sirStatusNote ? `ℹ️ ${sirStatusNote}\n\n` : "") +
      (liveConfig.dailyRoutineChart ? `📅 *Sir ka Daily Routine:*\n${liveConfig.dailyRoutineChart}\n\n` : "") +
      `Office Contact: *${info.contact}*`
    );
  }

  // If registered parent asks attendance/fee/homework/result directly
  if (isRegisteredParent && parentMatch) {
    if (/(fee|dues|rasid|receipt|paisa|kitna\s*baki)/i.test(lower)) {
      return handleMenuOptionReply({ chatKey: ck, choice: 2, isRegisteredParent: true, parentMatch });
    }
    if (/(attendance|present|absent|haziri|homework|diary)/i.test(lower)) {
      return handleMenuOptionReply({ chatKey: ck, choice: 1, isRegisteredParent: true, parentMatch });
    }
    if (/(result|exam|marks|bus|van|timetable)/i.test(lower)) {
      return handleMenuOptionReply({ chatKey: ck, choice: 4, isRegisteredParent: true, parentMatch });
    }
    const studentNameHit = (parentMatch.students || []).some((s) => {
      const fn = String(s?.name || "").toLowerCase().split(/\s+/)[0];
      return fn && fn.length >= 3 && lower.includes(fn);
    });
    if (studentNameHit || /(detail|status|report|jankari|profile|batao)/i.test(lower)) {
      return handleMenuOptionReply({ chatKey: ck, choice: 1, isRegisteredParent: true, parentMatch });
    }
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

  // Admission / Fee inquiry — give direct class fee breakdown (1-time vs annual vs monthly) or ask Class first!
  if (/(admission|admition|admiton|dakhila|namankan|fee|fees|feee|charge|kharch|tuition|tution|monthly|kitna\s*lag)/i.test(lower)) {
    if (/(all\s*class|sabhi\s*class|poora\s*(?:fee\s*)?chart|full\s*chart|complete\s*(?:fee\s*)?chart)/i.test(lower)) {
      return (
        `${greet}! 🙏 *${info.schoolName} — Sabhi Classes ka Fee Chart:*\n\n` +
        `${buildFeeChartLines()}\n\n` +
        `📌 _Note: Registration fee sirf 1 baar lagti hai, aur saal ke baaki mahino me sirf Monthly Tuition Fee lagti hai._\n` +
        `• Office Contact: *${info.contact}*\n_Kisi 1 class ka poora jod kar hisab dekhne ke liye Class likhein, ya Menu ke liye *0* bhejein._`
      );
    }
    const matched = matchFeeChartRow(incomingText, false);
    if (matched) {
      return formatSingleClassAdmissionEstimate(matched, info);
    }
    if (ck) {
      awaitingFeeClassMap.set(ck, { at: Date.now() });
    }
    return buildAskFeeClassPrompt(info);
  }

  if (/(bus|van|transport|gaadi|stop|route)/i.test(lower)) {
    return `${greet}! 🙏 *${info.schoolName} Bus / Van Routes:*\n\n${buildBusRoutesLines()}\n\n_Menu ke liye *0* bhejein._`;
  }

  if (/(notice|chhutti|chutti|holiday|band|khulega)/i.test(lower)) {
    return `${greet}! 🙏 *${info.schoolName}:*\n\n${buildNoticesBlock()}\n\n_Menu ke liye *0* bhejein._`;
  }

  return (
    `${greet}! 🙏 *${info.schoolName}* (${info.address})\n` +
    (sirStatusNote ? `ℹ️ ${sirStatusNote}\n\n` : "") +
    `• Classes: Nursery se Class 10 (CBSE Pattern)\n` +
    `• Office Contact: *${info.contact}*\n\n` +
    `_Fee Chart, Attendance, Bus ya Homework dekhne ke liye *0* bhejein._`
  );
}

async function parseAndExecuteActionTag({
  slotId,
  rawReplyText,
  senderPhone10,
  senderName,
  senderType,
  parentMatch,
  isRegisteredParent,
}) {
  const tagRegex = /\[\[ACTION_JSON:([\s\S]*?)\]\]/i;
  const match = String(rawReplyText || "").match(tagRegex);
  const cleanReply = String(rawReplyText || "").replace(tagRegex, "").trim();
  if (!match || liveConfig.enableAiActions === false) {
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
      });
      return { cleanReply, actionExecuted: true, queryTag: "LEAVE" };
    }
  }

  if (actionType === "GATE_PASS" || actionType === "COMPLAINT" || actionType === "SIR_ALERT" || actionType === "LEAVE_APPLY") {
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
    });
    return { cleanReply, actionExecuted: true, queryTag: mappedType };
  }

  return { cleanReply, actionExecuted: false, queryTag: null };
}

async function generateSmartSchoolReply({ slotId, chatKey, senderPhone10, senderName, senderType, incomingText }) {
  const fallbackReply = buildSmartLocalKeywordFallback(senderPhone10, incomingText, chatKey);

  if (geminiClients.length === 0) {
    return { reply: fallbackReply, needsFollowup: false, queryTag: "AI" };
  }

  const { dynamicContext, parentMatch, isRegisteredParent } = buildSchoolContextBlock(senderPhone10, chatKey);
  const history = chatHistoryMap.get(chatKey) || [];
  const formattedHistory = history
    .slice(-6)
    .map((h) => `${h.role === "user" ? "User" : "Assistant"}: ${h.text}`)
    .join("\n");

  const actionInstruction =
    liveConfig.enableAiActions !== false
      ? `\n[2-WAY ACTION TAGGING RULE]: Agar user (1) chhutti / leave maang raha hai, ya (2) Gate Pass / Early Pickup maang raha hai, ya (3) koi shikayat/complaint kar raha hai, ya (4) aisa zaroori kaam hai jisme Admin/Principal Sir ka personal faisla zaroori hai (jaise 3 bachchon ka special fee discount approve karna, TC lena, urgent callback), to apne normal WhatsApp jawab ke bilkul aakhir me ek line chhodkar sirf ek JSON tag likho:\n[[ACTION_JSON:{"type":"LEAVE_APPLY"|"GATE_PASS"|"COMPLAINT"|"SIR_ALERT","studentName":"child ka naam ya 'ALL' agar sabhi bachchon ke liye ho","reasonType":"SICKNESS"|"WEDDING"|"TRAVEL"|"URGENT_WORK"|"OTHER","fromDate":"YYYY-MM-DD","toDate":"YYYY-MM-DD","reason":"short reason","summary":"1 line Hindi/Hinglish summary for Sir"}]]\n(Samanya sawalon par ye tag MAT lagana.)`
      : "";

  const finalPrompt = `${dynamicContext}${actionInstruction}${
    formattedHistory ? `\nPichhli Baatcheet:\n${formattedHistory}\n` : ""
  }\nNaya WhatsApp Message: "${incomingText}"`;

  try {
    const response = await generateContentWithRotation({
      contents: finalPrompt,
      systemInstruction: liveConfig.systemPrompt,
      temperature: 0.35,
      maxOutputTokens: 560,
    });

    const rawReplyText = String(response?.text || "").trim();
    if (!rawReplyText) return { reply: fallbackReply, needsFollowup: false, queryTag: "AI" };

    const { cleanReply, actionExecuted, queryTag } = await parseAndExecuteActionTag({
      slotId,
      rawReplyText,
      senderPhone10,
      senderName,
      senderType,
      parentMatch,
      isRegisteredParent,
    });

    const finalReply = cleanReply || fallbackReply;
    const updatedHistory = [
      ...history,
      { role: "user", text: incomingText },
      { role: "bot", text: finalReply },
    ].slice(-6);
    chatHistoryMap.set(chatKey, updatedHistory);

    return {
      reply: finalReply,
      needsFollowup: actionExecuted,
      queryTag: queryTag || "AI",
    };
  } catch (err) {
    console.warn(`[Slot ${slotId}] Gemini text reply fallback:`, err?.message || err);
    recordDebugEvent(slotId, "GEMINI_ERROR", { error: String(err?.message || err).slice(0, 120) });
    return { reply: fallbackReply, needsFollowup: false, queryTag: "AI" };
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
}) {
  if (geminiClients.length === 0 || !imageBuffer || imageBuffer.length === 0) {
    return { intent: "NONE", summary: "", reply: "" };
  }
  const { dynamicContext, parentMatch, isRegisteredParent } = buildSchoolContextBlock(senderPhone10, chatKey);
  const cleanMime = String(mimeType || "image/jpeg").split(";")[0].trim() || "image/jpeg";
  const isPersonalSafe = liveConfig.replyMode === "SMART_PERSONAL_SAFE";

  const instructionPrompt = `${dynamicContext}
User ne WhatsApp par ek PHOTO / SCREENSHOT bheja hai.${caption ? ` Caption: "${caption}"` : ""}
Dhyaan se image dekho aur bilkul isi format me jawab do:
INTENT: <PAYMENT_PROOF | QUESTION | PERSONAL_IGNORE>
AMOUNT: <sirf number agar fee payment screenshot hai, varna 0>
UTR: <UPI Ref / UTR / Transaction ID agar dikhe, varna NONE>
APP: <PhonePe / GPay / Paytm / BHIM / Bank / UPI>
PAID_TIME: <date aur time jo receipt par dikhe, varna NONE>
CONFIDENCE: <HIGH | MEDIUM | LOW>
STUDENT_HINT: <caption ya image me koi bachche ka naam/class ho to likhein, varna NONE>
SUMMARY: <1 line Hindi/Hinglish saar>
REPLY: <${
    isPersonalSafe
      ? "Agar ye UPI/Fee payment screenshot hai to dhanyawad ke saath confirm karein ki note kar liya gaya hai, sir ke online aate hi confirm karke payment approve kar diya jayega aur NSTA AI ke jariye official fee receipt bhej di jayegi; agar school notice/book/homework/admission form ka sawal hai to helpful jawab likhein; agar bilkul personal/festival/meme/family photo hai to sirf __IGNORE_PERSONAL__ likhein"
      : "Agar UPI screenshot hai to confirm karein ki note kar liya gaya hai, sir online aate hi verify karke receipt NSTA AI se bhejenge; agar school sawal/document hai to helpful jawab likhein"
  }>`;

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
      maxOutputTokens: 480,
    });

    const raw = String(response?.text || "").trim();
    const grab = (key) => {
      const m = raw.match(new RegExp(`${key}:\\s*([^\\n]+)`, "i"));
      return m ? m[1].trim() : "";
    };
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
    const summary = grab("SUMMARY") || caption || "WhatsApp Photo";
    let reply = (repMatch?.[1] || "").trim();

    if (intent === "PERSONAL_IGNORE" || reply.includes("__IGNORE_PERSONAL__")) {
      return { intent: "PERSONAL_IGNORE", summary, reply: "" };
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
        });
      }
    }

    if (reply) {
      const history = chatHistoryMap.get(chatKey) || [];
      chatHistoryMap.set(
        chatKey,
        [...history, { role: "user", text: `[Photo]: ${summary}` }, { role: "bot", text: reply }].slice(-6)
      );
    }

    return { intent, summary, reply };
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

  const instructionPrompt = `${dynamicContext}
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
      maxOutputTokens: 460,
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
      rawReplyText: rawReply,
      senderPhone10,
      senderName,
      senderType,
      parentMatch,
      isRegisteredParent,
    });

    const reply = cleanReply || rawReply;
    const history = chatHistoryMap.get(chatKey) || [];
    chatHistoryMap.set(
      chatKey,
      [...history, { role: "user", text: `[Voice]: ${transcript}` }, { role: "bot", text: reply }].slice(-6)
    );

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

    // Fetch live active WA Web version first (prevents 2026 "Couldn't link device" handshake rejections)
    let version = [2, 3000, 1033893291];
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
        version = vInfo.version;
      }
    } catch {}
    console.log(`[Slot ${slotId}] Starting Baileys v7 socket with WA version ${version.join(".")}`);

    const browserProfile =
      Browsers && typeof Browsers.macOS === "function"
        ? Browsers.macOS("Chrome")
        : ["Mac OS", "Chrome", "124.0.6367.207"];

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
    });

    st.sock = sock;
    st.starting = false;
    sock.ev.on("creds.update", auth.saveCreds);

    sock.ev.on("connection.update", async (update) => {
      if (st.sock !== sock) return; // Ignore events from superseded sockets
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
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
          st.status = "RECONNECTING";
          st.lastError = "Device paired! Final handshake reconnect ho raha hai...";
          console.log(`[Slot ${slotId}] 515 Restart Required — reconnecting immediately with saved creds`);
          scheduleSlotRestart(slotId, 400);
        } else if (isLoggedOut) {
          st.status = "LOGGED_OUT";
          st.pairingCode = "";
          st.pairingPhone = "";
          st.lastError = "WhatsApp se logout ho gaya (401). Fresh QR taiyar ho raha hai...";
          await auth.clearAuthState();
          scheduleSlotRestart(slotId, 2000);
        } else if (isBadSession || statusCode === 405) {
          st.status = "RECONNECTING";
          st.pairingCode = "";
          st.pairingPhone = "";
          st.lastError =
            statusCode === 405
              ? "Protocol handshake reset (405) — Fresh QR taiyar ho raha hai..."
              : "Session reset hua (500) — Fresh QR taiyar ho raha hai...";
          await auth.clearAuthState();
          scheduleSlotRestart(slotId, 2500);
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
    });

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (!Array.isArray(messages) || messages.length === 0) return;
      if (type !== "notify" && type !== "append") return;

      for (const msg of messages) {
        try {
          if (!msg?.message || !msg?.key?.remoteJid) continue;
          const chatJid = msg.key.remoteJid;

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

            const cmdLower = incomingText.toLowerCase();
            if (/^(#on|\/on|#resume|#bot)$/i.test(cmdLower)) {
              humanPausedUntil.delete(chatKey);
              scheduleChatStatePersist();
              recordDebugEvent(slotId, "RESUMED_BY_ON", { phone: chatPhone10 || "" });
              recordChatLog({
                slotId,
                phone: chatPhone10,
                senderName: "Sir (Manual)",
                senderType: "STAFF",
                queryType: "RESUME",
                incomingText: "#on (NSTA AI Resumed)",
                replyPreview: "NSTA AI is chat ke liye turant wapas chalu ho gaya.",
              });
              continue;
            }

            if (/^(#off|#pause|\/pause)$/i.test(cmdLower)) {
              const pauseMs = Math.max(5, Number(liveConfig.humanPauseMinutes || 15)) * 60 * 1000;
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

            // Preserve any existing longer pause (like Option 4's 24h pause!) — NEVER shorten an active 24h pause when Sir replies!
            const isTinyHumanAck = /^(ok+|okay|kk|ji|haan|han|hm+|thik|theek|👍+|🙏+|👌+|❤️+)$/i.test(
              incomingText.trim()
            );
            const configuredPauseMs = Math.max(1, Number(liveConfig.humanPauseMinutes || 15)) * 60 * 1000;
            const pauseMs = isTinyHumanAck ? Math.min(configuredPauseMs, 3 * 60 * 1000) : configuredPauseMs;
            const nextPausedUntil = Math.max(humanPausedUntil.get(chatKey) || 0, Date.now() + pauseMs);
            humanPausedUntil.set(chatKey, nextPausedUntil);
            scheduleChatStatePersist();
            markFollowupSkippedByHuman(chatKey, chatPhone10);
            recordDebugEvent(slotId, "IGNORED_FROM_ME", { hasText: Boolean(incomingText), phone: chatPhone10 || "" });
            continue;
          }

          const currentSlotCfg = liveConfig.slots[slotId];
          if (!liveConfig.enabled || (currentSlotCfg && currentSlotCfg.enabled === false)) {
            recordDebugEvent(slotId, "IGNORED_DISABLED");
            continue;
          }

          const pausedUntil = humanPausedUntil.get(chatKey) || 0;
          if (Date.now() < pausedUntil) {
            recordDebugEvent(slotId, "IGNORED_HUMAN_PAUSED", { phone: senderPhone10 || "" });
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

          // Rule 3: Family / Friend Ignore List
          if (senderPhone10 && getIgnoreSet().has(senderPhone10)) {
            recordDebugEvent(slotId, "IGNORED_FAMILY_LIST");
            continue;
          }

          const resolvedCtx = resolveParentContext(chatKey, senderPhone10);
          let parentMatch = resolvedCtx.parentMatch;
          let isRegisteredParent = resolvedCtx.isRegisteredParent;
          const isWhitelistedStaff = Boolean(
            liveConfig.enableStaffAssistant !== false &&
              senderPhone10 &&
              getStaffSet().has(senderPhone10)
          );
          let senderType = isWhitelistedStaff
            ? "STAFF"
            : isRegisteredParent
            ? "PARENT"
            : "VISITOR";

          const sendAndTrack = async (replyText) => {
            const finalOutgoingText = appendAiSignature(replyText);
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
            const shouldInspectImage =
              liveConfig.enableAiActions !== false &&
              geminiClients.length > 0 &&
              (liveConfig.replyMode === "ALL_INCOMING" ||
                isRegisteredParent ||
                Boolean(incomingText && looksLikeSchoolMessage(incomingText)) ||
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
                  });
                  if (visRes.intent === "PERSONAL_IGNORE") {
                    recordDebugEvent(slotId, "IGNORED_PERSONAL_IMAGE", { senderType });
                    continue;
                  }
                  if (visRes.reply) {
                    await sendAndTrack(visRes.reply);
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

          // Rule 5b: Other Non-Text Media (stickers/empty docs/ignored photos without caption)
          if (!incomingText) {
            const lastAlert = nonTextCooldownMap.get(chatKey) || 0;
            if (Date.now() - lastAlert > 30 * 60 * 1000 && liveConfig.replyMode === "ALL_INCOMING") {
              nonTextCooldownMap.set(chatKey, Date.now());
              await sendAndTrack(
                "Kripya apna sawal text ya chhote voice message me bhejein, ya school office me call karein."
              );
            }
            continue;
          }

          // Rule 6: Whitelisted Principal / Director / Staff Assistant & Routine Commands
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

            const staffReply = tryHandleStaffQuery({
              slotId,
              chatKey,
              senderName: senderName || "Sir",
              incomingText,
            });
            if (staffReply) {
              await sendAndTrack(staffReply);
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
          }

          // Rule 7: Smart Admission Lead Capture Follow-up (Only capture when message has lead/contact info, NOT when asking a school FAQ or selecting a class!)
          const pendingLead = awaitingLeadCapture.get(chatKey);
          const pendingFeeClass = awaitingFeeClassMap.get(chatKey);
          const hasActiveFeeClassPrompt = Boolean(pendingFeeClass && Date.now() - pendingFeeClass.at < 20 * 60 * 1000);
          const choiceNum = parseMenuOptionChoice(incomingText);
          const looksLikeClassSelection = Boolean(matchFeeChartRow(incomingText, hasActiveFeeClassPrompt));
          const looksLikeVisitorQuestion =
            incomingText.includes("?") ||
            looksLikeClassSelection ||
            /\b(kitna|kitni|kitne|kya|kab|kaise|kahan|hoga|milega|jayegi|aayegi|lagta|lagti|fee|fees|feee|tuition|tution|admission|admition|bus|van|timing|time|uniform|dress|document|documents|syllabus|book|books|discount|concession|seat|seats|holiday|chhutti|chutti|result|exam|teacher)\b/i.test(
              incomingText
            );
          const hasExplicitLeadDetails = /\b(naam|name|mera|my\s*name|gaon|gaav|gram|village|father|pita|ward|beta|beti|address|pata|call\s*me|call\s*kar)\b/i.test(
            incomingText
          );
          if (
            pendingLead &&
            Date.now() - pendingLead.at < 20 * 60 * 1000 &&
            !hasActiveFeeClassPrompt &&
            !looksLikeClassSelection &&
            !isRegisteredParent &&
            choiceNum === null &&
            !isGreetingOrMenuCommand(incomingText) &&
            (!looksLikeVisitorQuestion || hasExplicitLeadDetails)
          ) {
            awaitingLeadCapture.delete(chatKey);
            await saveNewAdmissionLead({
              slotId,
              phone: senderPhone10 || chatJid.split("@")[0],
              senderName: senderName || "WhatsApp Visitor",
              details: incomingText,
            });
            await sendSirEscalationAlert({
              slotId,
              fromPhone10: senderPhone10,
              senderName: senderName || "Visitor",
              senderType: "VISITOR",
              title: "New Admission Lead",
              summary: incomingText,
            });
            const confirmMsg =
              `Dhanyawad ji! 🙏 Aapki admission enquiry School Office me darj ho gayi hai.\n` +
              `Hamari team jald hi aapse sampark karegi.\n\n_Main Menu ke liye *0* bhejein._`;
            await sendAndTrack(confirmMsg);
            recordChatLog({
              slotId,
              phone: senderPhone10,
              senderName: senderName || "Admission Lead",
              senderType: "VISITOR",
              queryType: "LEAD",
              incomingText,
              replyPreview: confirmMsg,
              needsFollowup: true,
            });
            continue;
          }

          // Rule 7b: Safe 2-Step Verification for Unregistered / Alternate Parent Numbers (skip when answering Fee Class prompt)
          let effectiveIncomingText = incomingText;
          let verifiedBannerPrefix = "";
          let didJustVerify = false;
          if (!isWhitelistedStaff && !isRegisteredParent && !(hasActiveFeeClassPrompt && looksLikeClassSelection)) {
            const altOutcome = await tryVerifyOrPromptAlternateParent({
              slotId,
              chatKey,
              senderPhone10,
              senderName,
              incomingText,
            });
            if (altOutcome.handled) {
              await sendAndTrack(altOutcome.reply);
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

          // Rule 7c: Interactive Class-Wise Fee Estimator (when Option 1 asked "Kis Class ka fee chahiye?")
          if (
            hasActiveFeeClassPrompt &&
            !isRegisteredParent &&
            !isGreetingOrMenuCommand(effectiveIncomingText)
          ) {
            const matchedClassRow = matchFeeChartRow(effectiveIncomingText, true);
            if (matchedClassRow) {
              awaitingFeeClassMap.delete(chatKey);
              if (liveConfig.leadCaptureEnabled !== false) {
                awaitingLeadCapture.set(chatKey, { at: Date.now() });
              }
              const classFeeReply = formatSingleClassAdmissionEstimate(matchedClassRow, getSchoolInfoVars());
              await sendAndTrack(verifiedBannerPrefix + classFeeReply);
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
              await sendAndTrack(verifiedBannerPrefix + menuReply);
              const isPauseChoice = (isRegisteredParent && effectiveChoiceNum === 5) || (!isRegisteredParent && effectiveChoiceNum === 4);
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

          // Rule 9: Greeting / Menu Request ("0"/"Menu" anytime; Greetings once per 24h automatically)
          const menuAgeSince24hMs = Date.now() - (lastAutoMenuSentAt.get(chatKey) || 0);
          const canSendAutoMenuIn24h = menuAgeSince24hMs >= 24 * 60 * 60 * 1000;
          if (isGreetingOrMenuCommand(effectiveIncomingText)) {
            awaitingFeeClassMap.delete(chatKey);
            awaitingLeadCapture.delete(chatKey);
            if (liveConfig.autoMenuOnHi) {
              if (isExplicitMenuCommand(effectiveIncomingText) || canSendAutoMenuIn24h) {
                const nowMs = Date.now();
                chatMenuActiveAt.set(chatKey, nowMs);
                lastAutoMenuSentAt.set(chatKey, nowMs);
                scheduleChatStatePersist();
                const menuMsg = buildMainMenuText(isRegisteredParent, parentMatch);
                await sendAndTrack(verifiedBannerPrefix + menuMsg);
                recordChatLog({
                  slotId,
                  phone: senderPhone10,
                  senderName: parentMatch?.parentName || senderName,
                  senderType,
                  queryType: "MENU",
                  incomingText,
                  replyPreview: "Sent Main Menu (24h Window)",
                });
                continue;
              }
              if (liveConfig.replyMode === "SMART_PERSONAL_SAFE") {
                recordDebugEvent(slotId, "MENU_ALREADY_SENT_24H", { senderType });
                continue;
              }
            }
            if (isRegisteredParent && liveConfig.replyMode === "SMART_PERSONAL_SAFE") {
              continue;
            }
          }

          // Rule 9b: Direct Visitor Fee / Class-wise Admission Estimator (0 Gemini cost, asks Class if missing)
          if (!isRegisteredParent && !isWhitelistedStaff) {
            const vLower = String(effectiveIncomingText || "").toLowerCase();
            const isPureFeeQuestion =
              /(admission|admition|admiton|dakhila|namankan|fee|fees|feee|tuition|tution|monthly\s*fee|kitna\s*lag)/i.test(vLower) &&
              !/(discount|discou|concession|sibling|chhoot|document|aadhar|aadhaar|birth|age|bus|van|route|hostel|scholarship|timing|time|syllabus|book|seat|kitne\s*bach|upi|gpay|phonepe|paytm|receipt)/i.test(vLower);
            const matchedDirectClass = matchFeeChartRow(effectiveIncomingText, false);

            if (isPureFeeQuestion || (matchedDirectClass && vLower.split(/\s+/).length <= 5 && !/\b(result|exam|timetable|homework|attendance|seat|teacher)\b/i.test(vLower))) {
              let visitorFeeReply = "";
              if (/(all\s*class|sabhi\s*class|poora\s*(?:fee\s*)?chart|full\s*chart|complete\s*(?:fee\s*)?chart)/i.test(vLower)) {
                const info = getSchoolInfoVars();
                visitorFeeReply =
                  `${getIstGreeting()}! 🙏 *${info.schoolName} — Sabhi Classes ka Fee Chart:*\n\n` +
                  `${buildFeeChartLines()}\n\n` +
                  `📌 _Note: Registration fee sirf 1 baar lagti hai, aur saal ke baaki mahino me sirf Monthly Tuition Fee lagti hai._\n` +
                  `• Office Contact: *${info.contact}*\n_Kisi 1 class ka poora hisab dekhne ke liye Class likhein, ya Menu ke liye *0* bhejein._`;
              } else if (matchedDirectClass) {
                awaitingFeeClassMap.delete(chatKey);
                if (liveConfig.leadCaptureEnabled !== false) {
                  awaitingLeadCapture.set(chatKey, { at: Date.now() });
                }
                visitorFeeReply = formatSingleClassAdmissionEstimate(matchedDirectClass, getSchoolInfoVars());
              } else {
                awaitingFeeClassMap.set(chatKey, { at: Date.now() });
                visitorFeeReply = buildAskFeeClassPrompt(getSchoolInfoVars());
              }

              await sendAndTrack(verifiedBannerPrefix + visitorFeeReply);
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

          // Rule 10: Smart 24-Hour Once-Per-Chat Auto Menu & Personal Protection Mode
          // Any non-paused chat that hasn't received the Menu in the last 24h gets the Menu ONCE on their message
          // (including after a 24h Option-4 pause expires!). Inside 24h, personal chats stay protected.
          const isSchoolQuery = looksLikeSchoolMessage(effectiveIncomingText) || Boolean(verifiedBannerPrefix);
          const hasRecentBotConversation =
            Date.now() - (lastBotReplyAt.get(chatKey) || 0) < 20 * 60 * 1000 ||
            Boolean(hasRecentSentFollowup(chatKey, senderPhone10));
          const isPureCasualAck = /^(ok+|okay|kk|hmm+|acha|achha|thk|thik|theek|thanks|thank\s*you|dhanyawad|shukriya|bye|good\s*(night|bye)|gn|👍+|🙏+|👌+|❤️+)$/i.test(
            effectiveIncomingText.trim()
          );
          if (
            liveConfig.replyMode === "SMART_PERSONAL_SAFE" &&
            !isSchoolQuery &&
            !(hasRecentBotConversation && !isPureCasualAck)
          ) {
            if (liveConfig.autoMenuOnHi && canSendAutoMenuIn24h && !isWhitelistedStaff) {
              const nowMs = Date.now();
              chatMenuActiveAt.set(chatKey, nowMs);
              lastAutoMenuSentAt.set(chatKey, nowMs);
              scheduleChatStatePersist();
              const menuMsg = buildMainMenuText(isRegisteredParent, parentMatch);
              await sendAndTrack(verifiedBannerPrefix + menuMsg);
              recordChatLog({
                slotId,
                phone: senderPhone10,
                senderName: parentMatch?.parentName || senderName,
                senderType,
                queryType: "MENU_24H",
                incomingText,
                replyPreview: "Sent 24h Once-Per-Chat Menu",
              });
              continue;
            }
            recordDebugEvent(slotId, "IGNORED_PERSONAL_SAFE", { senderType });
            continue;
          }

          // Rule 10b: Zero-Gemini On-Demand PDF Slip / Receipt Reply + Instant Local Student Data Reply
          if (isRegisteredParent && parentMatch) {
            const reqLower = String(effectiveIncomingText || "").toLowerCase().trim();
            const asksForPdf =
              /^(pdf|slip|fee\s*slip|demand\s*slip|receipt\s*pdf)$/i.test(reqLower) ||
              ((/\b(pdf|slip|rasid|receipt)\b/i.test(reqLower)) &&
                (/\b(bhej|bhejo|send|chahiye|de\s*do|download|nikal|banake)\b/i.test(reqLower)));

            if (asksForPdf && Array.isArray(parentMatch.students) && parentMatch.students.length > 0) {
              try {
                const kidsList = parentMatch.students;
                const schoolVars = {
                  ...getSchoolInfoVars(),
                  upiId: syncedSchoolUpiInfo?.upiId || "",
                };
                const totalDue = kidsList.reduce(
                  (sum, k) => sum + Math.max(0, Number(k.pendingDueAmount || 0)),
                  0
                );
                const firstKid = kidsList[0];

                if (totalDue > 0) {
                  const unpaidKids = kidsList.filter((k) => Number(k.pendingDueAmount || 0) > 0);
                  const slipItem = {
                    kind: unpaidKids.length > 1 ? "FAMILY_FEE_DEMAND_PDF" : "FEE_DEMAND_PDF",
                    phone10: senderPhone10 || "",
                    parentName: parentMatch.parentName || "Parent",
                    studentId: unpaidKids[0].id,
                    studentName: unpaidKids.map((k) => k.name).join(", "),
                    className: unpaidKids.map((k) => k.className).join(" / "),
                    rollNo: unpaidKids[0].rollNo || "",
                    month: unpaidKids[0].feeMonth || getIstDateStr(0).slice(0, 7),
                    monthLabel: unpaidKids[0].feeMonth || "Current Due",
                    balanceDue: totalDue,
                    monthlyAmount: unpaidKids.reduce((s, k) => s + Number(k.monthlyAmount || k.pendingDueAmount || 0), 0),
                    oldArrears: unpaidKids.reduce((s, k) => s + Number(k.oldArrears || 0), 0),
                    earlyDiscount: 0,
                    netPayableWithDiscount: totalDue,
                    upiId: syncedSchoolUpiInfo?.upiId || "",
                    children: unpaidKids.map((k) => ({
                      studentId: k.id,
                      studentName: k.name,
                      className: k.className,
                      rollNo: k.rollNo || "",
                      monthlyAmount: Number(k.monthlyAmount || k.pendingDueAmount || 0),
                      oldArrears: Number(k.oldArrears || 0),
                      balanceDue: Number(k.pendingDueAmount || 0),
                    })),
                  };
                  const pdfBuf = await generateFeeDemandPdfBuffer(slipItem, schoolVars);
                  const caption = `${verifiedBannerPrefix}${buildOutboxWhatsAppCaption(slipItem, schoolVars)}`;
                  const target = replyJid || chatJid;
                  const sentPdf = await sock.sendMessage(target, {
                    document: pdfBuf,
                    mimetype: "application/pdf",
                    fileName: `${unpaidKids.length > 1 ? "Family_Fee_Slip" : "Fee_Demand_Slip"}_${senderPhone10 || "Student"}.pdf`,
                    caption,
                  });
                  if (sentPdf?.key?.id) {
                    botSentMessageIds.add(sentPdf.key.id);
                    setTimeout(() => botSentMessageIds.delete(sentPdf.key.id), 5 * 60 * 1000);
                  }
                  recordChatLog({
                    slotId,
                    phone: senderPhone10,
                    senderName: parentMatch?.parentName || senderName,
                    senderType,
                    queryType: "ON_DEMAND_PDF",
                    incomingText,
                    replyPreview: `Sent ${slipItem.kind} PDF (₹${totalDue})`,
                  });
                  continue;
                } else if (firstKid) {
                  // Fees are clear — generate Official Paid Summary Receipt PDF (0 AI cost)
                  const recItem = {
                    kind: "FEE_RECEIPT_PDF",
                    phone10: senderPhone10 || "",
                    parentName: parentMatch.parentName || "Parent",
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
                  const target = replyJid || chatJid;
                  const sentPdf = await sock.sendMessage(target, {
                    document: pdfBuf,
                    mimetype: "application/pdf",
                    fileName: `Fee_Clear_Receipt_${senderPhone10 || "Student"}.pdf`,
                    caption:
                      `${verifiedBannerPrefix}✅ *${schoolVars.schoolName} — Fee Clear Summary*\n` +
                      kidsList.map((k) => `• *${k.name}* (${k.className}): *${k.feeStatus || "Paid / Clear ✓"}*`).join("\n") +
                      `\n\n📄 Official Fee Status PDF upar attach hai.`,
                  });
                  if (sentPdf?.key?.id) {
                    botSentMessageIds.add(sentPdf.key.id);
                    setTimeout(() => botSentMessageIds.delete(sentPdf.key.id), 5 * 60 * 1000);
                  }
                  recordChatLog({
                    slotId,
                    phone: senderPhone10,
                    senderName: parentMatch?.parentName || senderName,
                    senderType,
                    queryType: "ON_DEMAND_PDF",
                    incomingText,
                    replyPreview: "Sent Fee Clear Receipt PDF",
                  });
                  continue;
                }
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

          // Rule 11: Gemini AI Full Natural Answer with Live App Context + 2-Way Actions
          const aiOutcome = await generateSmartSchoolReply({
            slotId,
            chatKey,
            senderPhone10,
            senderName: parentMatch?.parentName || senderName,
            senderType,
            incomingText: effectiveIncomingText,
          });
          const aiReply = typeof aiOutcome === "string" ? aiOutcome : aiOutcome?.reply;
          if (aiReply) {
            const fullAiReply = verifiedBannerPrefix + aiReply;
            await sendAndTrack(fullAiReply);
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
    const chartText = liveConfig.dailyRoutineChart || "Abhi koi Daily Chart save nahi hai.";
    return (
      `📅 *Sir ka Live Status & Daily Chart:*\n` +
      `• Abhi ka Status: *${activeNote || liveConfig.sirLiveStatus?.mode || "AUTO"}*\n\n` +
      `${chartText}\n\n` +
      `_Badalne ke liye likhein: *#routine 8-9 Drive, 9-12 Class, 4-7 Free* | Turant status: *#drive*, *#class*, *#busy 30*, *#free*_`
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
    liveConfig.sirLiveStatus = nextStatus;
    await persistRoutineAndStatusToSupabase({ sirLiveStatus: nextStatus });
    const confirm = `🟢 *Sir Status: FREE / AUTO*\nAb Bot aapke Daily Routine Chart & School rules ke hisab se jawab dega.`;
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

// ── EXPRESS SERVER & QR DASHBOARD ─────────────────────────────────────────────
const app = express();
app.use(express.json({ limit: "4mb" }));

function checkPin(req, res) {
  if (!BOT_DASHBOARD_PIN) return true;
  const given = String(req.query?.pin || req.headers["x-bot-pin"] || "").trim();
  if (given === BOT_DASHBOARD_PIN) return true;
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
  res.json({
    ok: true,
    service: `SCHOOL+ Up to ${MAX_SLOTS}-Number WhatsApp AI Bot (Baileys v7 + Voice + Vision OCR + Safe 24h Follow-Up)`,
    version: "3.0.1",
    maxSlots: MAX_SLOTS,
    hasGeminiKey: geminiClients.length > 0,
    geminiKeyCount: geminiClients.length,
    model: workingGeminiModel || GEMINI_MODEL,
    fallbackModel: GEMINI_FALLBACK_MODEL,
    schoolId: SCHOOL_ID,
    enabled: liveConfig.enabled,
    replyMode: liveConfig.replyMode,
    autoMenuOnHi: liveConfig.autoMenuOnHi,
    voiceNoteEnabled: liveConfig.voiceNoteEnabled,
    leadCaptureEnabled: liveConfig.leadCaptureEnabled,
    enableAiActions: liveConfig.enableAiActions,
    autoFollowup24hEnabled: liveConfig.autoFollowup24hEnabled,
    aiSignatureEnabled: liveConfig.aiSignatureEnabled,
    hasLocationUrl: Boolean(liveConfig.schoolLocationUrl),
    sirStatusMode: liveConfig.sirLiveStatus?.mode || "AUTO",
    hasDailyRoutineChart: Boolean(liveConfig.dailyRoutineChart),
    hasSchoolFaqKnowledge: Boolean(liveConfig.schoolFaqKnowledge),
    parentsSynced: Object.keys(parentDirectory).length,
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

app.get("/api/debug", (req, res) => {
  if (!checkPin(req, res)) return;
  res.json({
    ok: true,
    version: "3.0.1",
    maxSlots: MAX_SLOTS,
    hasGeminiKey: geminiClients.length > 0,
    geminiKeyCount: geminiClients.length,
    workingModel: workingGeminiModel || GEMINI_MODEL,
    replyMode: liveConfig.replyMode,
    autoMenuOnHi: liveConfig.autoMenuOnHi,
    enableAiActions: liveConfig.enableAiActions,
    autoFollowup24hEnabled: liveConfig.autoFollowup24hEnabled,
    autoLastChanceRemindersEnabled: liveConfig.autoLastChanceRemindersEnabled,
    autoPromiseRemindersEnabled: liveConfig.autoPromiseRemindersEnabled,
    aiSignatureEnabled: liveConfig.aiSignatureEnabled,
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
    version: "3.0.1",
    maxSlots: MAX_SLOTS,
    replyMode: liveConfig.replyMode,
    sirStatusMode: liveConfig.sirLiveStatus?.mode || "AUTO",
    parentsCount: Object.keys(parentDirectory).length,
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

app.post("/api/pair/:slotId", async (req, res) => {
  if (!checkPin(req, res)) return;
  const id = Number(req.params.slotId);
  if (!slotStates[id]) return res.status(400).json({ ok: false, error: `Invalid slot (1-${MAX_SLOTS})` });
  if (liveConfig.slots[id]) liveConfig.slots[id].enabled = true;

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
    await clearSlotAuthFiles(id);
    st.pairingCode = "";
    st.pairingPhone = "";
    st.qrDataUrl = "";
    st.qrString = "";
    st.lastError = "";
    st.status = "CONNECTING";
    void startWhatsAppSlot(id);

    // Wait up to 12 seconds for WS Noise handshake + initial qr emission
    const waitStart = Date.now();
    while (Date.now() - waitStart < 12000) {
      if (st.sock && st.qrString) break;
      if (st.status === "CONNECTED") {
        return res.json({ ok: true, connected: true });
      }
      await new Promise((r) => setTimeout(r, 300));
    }

    if (!st.sock || typeof st.sock.requestPairingCode !== "function") {
      return res.status(503).json({
        ok: false,
        error: "WhatsApp server abhi connect ho raha hai. 5 second ruk kar dobara button dabayein.",
      });
    }

    // Small settle delay after WS hello before triggering companion_hello pairing code
    await new Promise((r) => setTimeout(r, 1500));

    const rawCode = await st.sock.requestPairingCode(cleanPhone);
    const formatted = String(rawCode || "").match(/.{1,4}/g)?.join("-") || String(rawCode || "");
    st.pairingCode = formatted;
    st.pairingPhone = cleanPhone;
    st.pairingAt = Date.now();
    st.lastError = "";

    return res.json({ ok: true, code: formatted, phone: cleanPhone });
  } catch (err) {
    const msg = String(err?.message || "Pairing code generate failed");
    st.lastError = msg.includes("428") || msg.includes("Closed")
      ? "Connection busy tha — 10 second ruk kar 'Fresh Reset QR' dabayein."
      : msg;
    return res.status(500).json({ ok: false, error: st.lastError });
  }
});

app.post("/api/reset/:slotId", async (req, res) => {
  if (!checkPin(req, res)) return;
  const id = Number(req.params.slotId);
  if (!slotStates[id]) return res.status(400).json({ ok: false, error: `Invalid slot (1-${MAX_SLOTS})` });
  if (liveConfig.slots[id]) liveConfig.slots[id].enabled = true;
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
  st.connectedPhone = "";
  st.connectedName = "";
  st.qrDataUrl = "";
  st.qrString = "";
  st.pairingCode = "";
  st.pairingPhone = "";
  st.lastError = "";
  st.status = "RECONNECTING";
  scheduleSlotRestart(id, 600);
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
  const slotsToRender = onlySlot ? [onlySlot] : ALL_SLOT_IDS;
  const initialSlotsObj = {};
  for (const id of ALL_SLOT_IDS) {
    initialSlotsObj[id] = buildSlotPublicState(id);
  }
  const initialData = { slots: initialSlotsObj };

  const cardsHtml = slotsToRender
    .map((id) => {
      const label = escapeHtml(liveConfig.slots[id]?.label || `Number ${id}`);
      return `
        <div class="card" id="slot-card-${id}">
          <div class="head">
            <div>
              <div class="title">Slot ${id}: <span id="slot-label-${id}">${label}</span></div>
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
  <title>SCHOOL+ Up to ${MAX_SLOTS}-Number WhatsApp AI Bot (v3.0)</title>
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
    <h1>SCHOOL+ Up to ${MAX_SLOTS}-Number WhatsApp AI Bot (v3.2 — PDF Outbox + Family Mode + 24h Follow-Up)</h1>
    <div class="meta" id="top-meta">Mode: <b>${escapeHtml(liveConfig.replyMode)}</b> · Parents: <b>${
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
              "Mode: <b>" + esc(data.replyMode) +
              "</b> · Parents: <b>" + data.parentsCount +
              "</b> · Leads: <b>" + data.leadsCount +
              "</b> · Logs: <b>" + data.logsCount + "</b>";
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
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(renderQrPageHtml(null, String(req.query?.pin || "")));
});

app.get("/qr/:slotId", (req, res) => {
  if (!checkPin(req, res)) return;
  const id = Number(req.params.slotId);
  if (!slotStates[id]) return res.status(400).send(`Slot must be 1 to ${MAX_SLOTS}`);
  if (liveConfig.slots[id]) liveConfig.slots[id].enabled = true;
  if ((slotStates[id].status === "STANDBY" || slotStates[id].status === "STARTING" || slotStates[id].status === "DISABLED") && !slotStates[id].sock) {
    void startWhatsAppSlot(id);
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(renderQrPageHtml(id, String(req.query?.pin || "")));
});

// ── BOOTSTRAP ─────────────────────────────────────────────────────────────────
app.listen(PORT, async () => {
  console.log(`[Bot v3.2.0] Server started on port ${PORT} (Max Slots: ${MAX_SLOTS}, Gemini Keys: ${geminiClients.length})`);
  await refreshSchoolConfigFromSupabase();
  setInterval(() => void refreshSchoolConfigFromSupabase(), 45 * 1000);
  setInterval(() => void runSafe24hFollowupWorker(), 5 * 60 * 1000);
  setTimeout(() => void runSafe24hFollowupWorker(), 30 * 1000);
  setInterval(() => void runOutboxDripWorker(), 10 * 1000);
  setTimeout(() => void runOutboxDripWorker(), 15 * 1000);
  setInterval(() => void sweepOrphanedOutboxStorageFiles(), 15 * 60 * 1000);
  setTimeout(() => void sweepOrphanedOutboxStorageFiles(), 45 * 1000);
  setInterval(() => void runDailyFeeDiscountAndPromiseScheduler(), 15 * 60 * 1000);
  setTimeout(() => void runDailyFeeDiscountAndPromiseScheduler(), 60 * 1000);

  if (liveConfig.slots[1]?.enabled !== false) {
    void startWhatsAppSlot(1);
  }

  for (const id of ALL_SLOT_IDS) {
    if (id === 1) continue;
    const slotCfg = liveConfig.slots[id];
    const credsFile = path.join(getSlotAuthDir(id), "creds.json");
    if (slotCfg?.enabled === false) {
      slotStates[id].status = "STANDBY";
      slotStates[id].lastError = `Slot ${id} standby par hai. Link karne ke liye Session Upload karein ya '8-Digit Code Lein' / 'Fresh Reset QR' dabayein.`;
      continue;
    }
    if (fs.existsSync(credsFile)) {
      setTimeout(() => void startWhatsAppSlot(id), (id - 1) * 2800);
    } else {
      slotStates[id].status = "STANDBY";
      slotStates[id].lastError = `Slot ${id} standby par hai. Link karne ke liye '8-Digit Code Lein', 'Fresh Reset QR' ya 'Session Upload' karein.`;
    }
  }
});
