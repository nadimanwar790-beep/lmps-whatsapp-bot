const express = require("express");
const QRCode = require("qrcode");
const pino = require("pino");
const fs = require("fs");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
const { GoogleGenAI } = require("@google/genai");
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  initAuthCreds,
  BufferJSON,
  fetchLatestBaileysVersion,
} = require("@whiskeysockets/baileys");

// ── ENV & DEFAULTS ────────────────────────────────────────────────────────────
const PORT = Number(process.env.PORT || 3000);
const GEMINI_API_KEY = String(process.env.GEMINI_API_KEY || "").trim();
const GEMINI_MODEL = String(process.env.GEMINI_MODEL || "gemini-2.5-flash").trim();
const SCHOOL_ID = String(process.env.SCHOOL_ID || "SCH-001").trim();
const SUPABASE_URL = String(
  process.env.SUPABASE_URL || "https://mcdwtjpiekqpusnfjnco.supabase.co"
).trim();
const SUPABASE_ANON_KEY = String(
  process.env.SUPABASE_ANON_KEY || "sb_publishable_n5m3wcMptKipbj1uOI4jSg_YmhdwnXB"
).trim();
const BOT_DASHBOARD_PIN = String(process.env.BOT_DASHBOARD_PIN || "").trim();

const DEFAULT_SYSTEM_PROMPT = `Tum Life Maker Public School (Affour, Nagra, Saran) ke AI WhatsApp Assistant ho.
Tumhara kaam parents aur new admission visitors ke sawalon ka vinamrata se chhota, clear aur sahi jawab dena hai (Hindi, Hinglish ya English — jis bhasha me sawaal ho).
- Classes: Nursery se Class 10 tak (CBSE pattern)
- Online Admission & Portal: https://lmps27.vercel.app
- Principal: Shahid Khan Sir | Director: Md. Ehsan Hussain Sir
- School Contact: 9525400122, 9835763641
Niyam:
1. Agar unknown visitor ho to sirf upar di gayi public school jankari aur admission link do — kisi student ka personal data bilkul mat batao.
2. Agar verified parent ka data context me diya gaya ho, to sirf wahi verified info vinamrata se batao.
3. Agar koi aisi baat pooche jo context me nahi hai (jaise special fee discount, personal complaint, ya urgent transfer), to kaho: "Is vishay par sahi jankari ke liye kripya school office me call ya visit karein (9525400122 / 9835763641)."
4. Kabhi khud se nakli fee, date ya result mat banao. Jawab 3-5 line me chhota aur saaf rakho.`;

const SCHOOL_TRIGGER_KEYWORDS = [
  "school",
  "admission",
  "admit",
  "fee",
  "fees",
  "paisa",
  "dues",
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
  "id",
  "card",
  "gate",
  "pass",
  "notice",
  "class",
  "nursery",
  "lkg",
  "ukg",
  "tc",
  "marksheet",
  "fees",
  "kahan",
  "address",
  "location",
  "contact",
  "number",
  "scholarship",
  "ptm",
  "meeting",
  "स्कूल",
  "एडमिशन",
  "फीस",
  "छुट्टी",
  "बस",
  "परीक्षा",
  "रिजल्ट",
  "होमवर्क",
  "समय",
  "क्लास",
];

// ── CLIENTS ───────────────────────────────────────────────────────────────────
const supabase =
  SUPABASE_URL && SUPABASE_ANON_KEY
    ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
    : null;

const ai = GEMINI_API_KEY ? new GoogleGenAI({ apiKey: GEMINI_API_KEY }) : null;

// ── RUNTIME STATE ─────────────────────────────────────────────────────────────
let liveConfig = {
  enabled: true,
  replyMode: "SMART_PERSONAL_SAFE", // SMART_PERSONAL_SAFE | ALL_INCOMING
  humanPauseMinutes: 120,
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  liveNotice: "",
  portalUrl: "https://lmps27.vercel.app",
  ignorePhones: [],
  slots: {
    1: { enabled: true, label: String(process.env.SLOT1_LABEL || "Number 1 (Primary)") },
    2: { enabled: true, label: String(process.env.SLOT2_LABEL || "Number 2 (Secondary)") },
  },
};

// Map<10DigitPhone, { parentName, students: Array<{ name, className, rollNo, feeDueAmount, feeStatus }> }>
let parentDirectory = {};

const slotStates = {
  1: {
    slotId: 1,
    status: "STARTING",
    qrDataUrl: "",
    connectedPhone: "",
    connectedName: "",
    lastError: "",
    repliedCount: 0,
    sock: null,
  },
  2: {
    slotId: 2,
    status: "STARTING",
    qrDataUrl: "",
    connectedPhone: "",
    connectedName: "",
    lastError: "",
    repliedCount: 0,
    sock: null,
  },
};

// Memory & Safety Trackers
const botSentMessageIds = new Set(); // Track IDs sent by bot so we distinguish human vs bot in fromMe
const humanPausedUntil = new Map(); // key: `${slotId}:${chatJid}` -> timestampMs
const chatHistoryMap = new Map(); // key: `${slotId}:${chatJid}` -> Array<{ role, text }>
const nonTextCooldownMap = new Map(); // key: `${slotId}:${chatJid}` -> timestampMs

// ── HELPERS ───────────────────────────────────────────────────────────────────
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

function looksLikeSchoolMessage(text) {
  const lower = String(text || "").toLowerCase().trim();
  if (!lower) return false;
  if (lower.includes("?")) return true;
  return SCHOOL_TRIGGER_KEYWORDS.some((kw) => lower.includes(kw));
}

function extractMessageText(msg) {
  const m = msg?.message;
  if (!m) return "";
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage?.caption) return m.imageMessage.caption;
  if (m.videoMessage?.caption) return m.videoMessage.caption;
  if (m.documentMessage?.caption) return m.documentMessage.caption;
  if (m.ephemeralMessage?.message) {
    return extractMessageText({ message: m.ephemeralMessage.message });
  }
  if (m.viewOnceMessage?.message) {
    return extractMessageText({ message: m.viewOnceMessage.message });
  }
  return "";
}

function getIgnoreSet() {
  const raw = Array.isArray(liveConfig.ignorePhones) ? liveConfig.ignorePhones : [];
  return new Set(raw.map(normalizePhone10).filter((p) => p.length === 10));
}

// ── SUPABASE LIVE CONFIG & PARENT DIRECTORY SYNC ──────────────────────────────
async function refreshSchoolConfigFromSupabase() {
  if (!supabase || !SCHOOL_ID) return;
  try {
    const cfgPath = `schools/${SCHOOL_ID}/whatsapp_bot_config/main`;
    const dirPath = `schools/${SCHOOL_ID}/whatsapp_bot_directory/main`;

    const [cfgRes, dirRes] = await Promise.all([
      supabase.from("kv_documents").select("data").eq("path", cfgPath).maybeSingle(),
      supabase.from("kv_documents").select("data").eq("path", dirPath).maybeSingle(),
    ]);

    if (cfgRes?.data?.data && typeof cfgRes.data.data === "object") {
      const d = cfgRes.data.data;
      liveConfig = {
        ...liveConfig,
        enabled: d.enabled !== false,
        replyMode:
          d.replyMode === "ALL_INCOMING" ? "ALL_INCOMING" : "SMART_PERSONAL_SAFE",
        humanPauseMinutes: Number(d.humanPauseMinutes) > 0 ? Number(d.humanPauseMinutes) : 120,
        systemPrompt: String(d.systemPrompt || "").trim() || DEFAULT_SYSTEM_PROMPT,
        liveNotice: String(d.liveNotice || "").trim(),
        portalUrl: String(d.portalUrl || "https://lmps27.vercel.app").trim(),
        ignorePhones: Array.isArray(d.ignorePhones) ? d.ignorePhones : [],
        slots: {
          1: {
            enabled: d.slots?.["1"]?.enabled !== false,
            label: String(d.slots?.["1"]?.label || liveConfig.slots[1].label),
          },
          2: {
            enabled: d.slots?.["2"]?.enabled !== false,
            label: String(d.slots?.["2"]?.label || liveConfig.slots[2].label),
          },
        },
      };
    }

    if (dirRes?.data?.data?.parents && typeof dirRes.data.data.parents === "object") {
      parentDirectory = dirRes.data.data.parents;
    }
  } catch (err) {
    console.warn("[Bot] Supabase config sync note:", err?.message || err);
  }
}

// ── SUPABASE PERSISTENT BAILEYS AUTH STATE ────────────────────────────────────
async function useSupabaseAuthState(slotId) {
  if (!supabase || !SCHOOL_ID) {
    const localDir = path.join(__dirname, `auth_info_slot_${slotId}`);
    return await useMultiFileAuthState(localDir);
  }

  const authPath = `schools/${SCHOOL_ID}/whatsapp_bot_auth/slot_${slotId}`;
  const collectionPath = `schools/${SCHOOL_ID}/whatsapp_bot_auth`;
  const docId = `slot_${slotId}`;

  let store = { creds: initAuthCreds(), keys: {} };
  try {
    const { data } = await supabase
      .from("kv_documents")
      .select("data")
      .eq("path", authPath)
      .maybeSingle();
    if (data?.data?.payload) {
      const parsed = JSON.parse(data.data.payload, BufferJSON.reviver);
      if (parsed && parsed.creds) {
        store = {
          creds: parsed.creds,
          keys: parsed.keys || {},
        };
      }
    }
  } catch (err) {
    console.warn(`[Slot ${slotId}] Could not read Supabase auth state, starting fresh:`, err?.message);
  }

  let flushTimer = null;
  const flushToSupabase = async () => {
    try {
      const serialized = JSON.stringify(store, BufferJSON.replacer);
      await supabase.from("kv_documents").upsert(
        {
          path: authPath,
          collection_path: collectionPath,
          doc_id: docId,
          school_id: SCHOOL_ID,
          data: {
            id: docId,
            schoolId: SCHOOL_ID,
            slotId,
            payload: serialized,
            updatedAt: new Date().toISOString(),
          },
          updated_at: new Date().toISOString(),
        },
        { onConflict: "path" }
      );
    } catch (err) {
      console.warn(`[Slot ${slotId}] Auth persist warning:`, err?.message);
    }
  };

  const scheduleFlush = () => {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flushToSupabase();
    }, 350);
  };

  return {
    state: {
      creds: store.creds,
      keys: {
        get: async (type, ids) => {
          const result = {};
          const bucket = store.keys[type] || {};
          for (const id of ids) {
            if (bucket[id] !== undefined) {
              result[id] = bucket[id];
            }
          }
          return result;
        },
        set: async (data) => {
          for (const category of Object.keys(data)) {
            if (!store.keys[category]) store.keys[category] = {};
            for (const id of Object.keys(data[category])) {
              const val = data[category][id];
              if (val) {
                store.keys[category][id] = val;
              } else {
                delete store.keys[category][id];
              }
            }
          }
          scheduleFlush();
        },
      },
    },
    saveCreds: async () => {
      await flushToSupabase();
    },
    clearAuthState: async () => {
      store = { creds: initAuthCreds(), keys: {} };
      try {
        await supabase.from("kv_documents").delete().eq("path", authPath);
      } catch {}
    },
  };
}

// ── GEMINI AI REPLY GENERATOR ─────────────────────────────────────────────────
async function generateSmartSchoolReply({ slotId, chatJid, senderPhone10, incomingText }) {
  if (!ai) {
    return "School AI assistant abhi configure ho raha hai. Jankari ke liye kripya school office me sampark karein.";
  }

  const parentMatch = senderPhone10 ? parentDirectory[senderPhone10] : null;
  const isRegisteredParent = Boolean(parentMatch && Array.isArray(parentMatch.students) && parentMatch.students.length > 0);

  let dynamicContext = "";
  if (liveConfig.liveNotice) {
    dynamicContext += `\n[LIVE SCHOOL NOTICE]: ${liveConfig.liveNotice}\n`;
  }
  if (isRegisteredParent) {
    const kidsSummary = parentMatch.students
      .map(
        (s) =>
          `Student: ${s.name} | Class: ${s.className}${s.rollNo ? ` | Roll: ${s.rollNo}` : ""}${
            s.feeStatus ? ` | Fee Status: ${s.feeStatus}` : ""
          }`
      )
      .join("\n  ");
    dynamicContext += `\n[VERIFIED REGISTERED PARENT DETECTED]:\nParent Name: ${
      parentMatch.parentName || "Guardian"
    }\nEnrolled Children:\n  ${kidsSummary}\nParent Portal: ${liveConfig.portalUrl}\n(Note: Parent ko unke bachche ka naam lekar vinamrata se jawab do aur portal par details dekhne ka sujhav do.)\n`;
  } else {
    dynamicContext += `\n[VISITOR TYPE]: Unknown / New Enquiry Number (NOT in parent database). Sirf public school jankari & admission info do (${liveConfig.portalUrl}). Kisi student ka koi data mat batao.\n`;
  }

  const historyKey = `${slotId}:${chatJid}`;
  const history = chatHistoryMap.get(historyKey) || [];
  const formattedHistory = history
    .slice(-5)
    .map((h) => `${h.role === "user" ? "User" : "Assistant"}: ${h.text}`)
    .join("\n");

  const finalPrompt = `${dynamicContext}${
    formattedHistory ? `\nPichhli Baatcheet:\n${formattedHistory}\n` : ""
  }\nNaya WhatsApp Message: "${incomingText}"`;

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: finalPrompt,
    config: {
      systemInstruction: liveConfig.systemPrompt,
      temperature: 0.35,
      maxOutputTokens: 320,
    },
  });

  const replyText = String(response?.text || "").trim();
  if (!replyText) return "";

  const updatedHistory = [...history, { role: "user", text: incomingText }, { role: "bot", text: replyText }].slice(-6);
  chatHistoryMap.set(historyKey, updatedHistory);

  return replyText;
}

// ── BAILEYS SOCKET RUNNER PER SLOT ────────────────────────────────────────────
async function startWhatsAppSlot(slotId) {
  const st = slotStates[slotId];
  const slotCfg = liveConfig.slots[slotId] || { enabled: true, label: `Number ${slotId}` };

  if (!liveConfig.enabled || !slotCfg.enabled) {
    st.status = "DISABLED";
    st.qrDataUrl = "";
    return;
  }

  st.status = "CONNECTING";
  st.lastError = "";

  try {
    const auth = await useSupabaseAuthState(slotId);
    let version;
    try {
      const vInfo = await fetchLatestBaileysVersion();
      version = vInfo.version;
    } catch {}

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      logger: pino({ level: "silent" }),
      auth: auth.state,
      browser: ["SCHOOL+ AI Bot", "Chrome", "122.0.0"],
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });

    st.sock = sock;
    sock.ev.on("creds.update", auth.saveCreds);

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          st.qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
          st.status = "WAITING_QR";
          console.log(`[Slot ${slotId}] QR ready — scan at /qr/${slotId}`);
        } catch (e) {
          st.lastError = "QR generate error";
        }
      }

      if (connection === "open") {
        st.status = "CONNECTED";
        st.qrDataUrl = "";
        st.lastError = "";
        st.connectedPhone = normalizePhone10(sock.user?.id?.split(":")[0] || sock.user?.id || "");
        st.connectedName = sock.user?.name || slotCfg.label;
        console.log(`[Slot ${slotId}] Connected as ${st.connectedPhone} (${st.connectedName})`);
      } else if (connection === "close") {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;
        st.qrDataUrl = "";
        st.connectedPhone = "";
        st.sock = null;

        if (isLoggedOut) {
          st.status = "LOGGED_OUT";
          st.lastError = "WhatsApp se logout ho gaya. Naya QR scan karne ke liye Re-link dabayein.";
          if (typeof auth.clearAuthState === "function") {
            await auth.clearAuthState();
          }
          setTimeout(() => void startWhatsAppSlot(slotId), 3000);
        } else {
          st.status = "RECONNECTING";
          st.lastError = lastDisconnect?.error?.message || "Reconnecting...";
          setTimeout(() => void startWhatsAppSlot(slotId), 5000);
        }
      }
    });

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify" || !Array.isArray(messages)) return;

      for (const msg of messages) {
        try {
          if (!msg?.message || !msg?.key?.remoteJid) continue;
          const chatJid = msg.key.remoteJid;

          // Rule 1: Always ignore Groups, Status broadcasts, and Channels/Newsletters
          if (
            chatJid.endsWith("@g.us") ||
            chatJid === "status@broadcast" ||
            chatJid.endsWith("@newsletter") ||
            chatJid.endsWith("@broadcast")
          ) {
            continue;
          }

          // Rule 2: Human Takeover Detection (when Sir manually replies from phone!)
          if (msg.key.fromMe) {
            if (msg.key.id && botSentMessageIds.has(msg.key.id)) {
              botSentMessageIds.delete(msg.key.id);
              continue; // Bot's own message
            }
            // Human sent a message from phone -> pause bot in this chat!
            const pauseMs = Math.max(5, Number(liveConfig.humanPauseMinutes || 120)) * 60 * 1000;
            humanPausedUntil.set(`${slotId}:${chatJid}`, Date.now() + pauseMs);
            continue;
          }

          // Respect master & slot toggles dynamically
          const currentSlotCfg = liveConfig.slots[slotId];
          if (!liveConfig.enabled || (currentSlotCfg && currentSlotCfg.enabled === false)) {
            continue;
          }

          // Check if currently paused by Human Takeover
          const pausedUntil = humanPausedUntil.get(`${slotId}:${chatJid}`) || 0;
          if (Date.now() < pausedUntil) {
            continue;
          }

          // Resolve 10-digit sender phone cleanly (handles @lid fallback via remoteJidAlt if present)
          const rawJidForPhone = msg.key.remoteJidAlt || chatJid;
          const senderPhone10 = normalizePhone10(rawJidForPhone.split("@")[0]);

          // Rule 3: Family / Friend Ignore List
          if (senderPhone10 && getIgnoreSet().has(senderPhone10)) {
            continue;
          }

          const incomingText = extractMessageText(msg).trim();

          // Non-text media (voice note / photo / sticker without text) fallback
          if (!incomingText) {
            const cooldownKey = `${slotId}:${chatJid}`;
            const lastAlert = nonTextCooldownMap.get(cooldownKey) || 0;
            if (Date.now() - lastAlert > 30 * 60 * 1000 && liveConfig.replyMode === "ALL_INCOMING") {
              nonTextCooldownMap.set(cooldownKey, Date.now());
              const sent = await sock.sendMessage(chatJid, {
                text: "Kripya apna sawal text me likh kar bhejein ya school office number par call karein.",
              });
              if (sent?.key?.id) botSentMessageIds.add(sent.key.id);
            }
            continue;
          }

          const isRegisteredParent = Boolean(senderPhone10 && parentDirectory[senderPhone10]);

          // Rule 4: Smart Personal Protection Mode
          if (liveConfig.replyMode === "SMART_PERSONAL_SAFE") {
            const isSchoolQuery = looksLikeSchoolMessage(incomingText);
            if (isRegisteredParent && !isSchoolQuery) {
              // Known number + casual message (not school question) -> don't disturb personal chat
              continue;
            }
            if (!isRegisteredParent && !isSchoolQuery && incomingText.split(/\s+/).length <= 3) {
              // Wait — for short unknown messages like "Hi", "Hello", "Namaste", reply ONLY if it looks like greeting or enquiry
              const isGreeting = /^(hi+|hello+|hey+|namaste|salam|assalam|good\s*(morning|afternoon|evening)|sir+|madam+)/i.test(
                incomingText
              );
              if (!isGreeting) continue;
            }
          }

          // Natural typing indicator + short human-like pause
          try {
            await sock.sendPresenceUpdate("composing", chatJid);
          } catch {}
          await new Promise((r) => setTimeout(r, 900));

          const reply = await generateSmartSchoolReply({
            slotId,
            chatJid,
            senderPhone10,
            incomingText,
          });

          try {
            await sock.sendPresenceUpdate("paused", chatJid);
          } catch {}

          if (reply) {
            const sentMsg = await sock.sendMessage(chatJid, { text: reply });
            if (sentMsg?.key?.id) {
              botSentMessageIds.add(sentMsg.key.id);
              setTimeout(() => botSentMessageIds.delete(sentMsg.key.id), 5 * 60 * 1000);
            }
            st.repliedCount += 1;
          }
        } catch (err) {
          console.error(`[Slot ${slotId}] Message handler error:`, err?.message || err);
        }
      }
    });
  } catch (err) {
    st.status = "ERROR";
    st.lastError = err?.message || "Socket start failed";
    setTimeout(() => void startWhatsAppSlot(slotId), 10000);
  }
}

// ── EXPRESS SERVER & QR DASHBOARD ─────────────────────────────────────────────
const app = express();
app.use(express.json());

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
  res.json({
    ok: true,
    service: "SCHOOL+ 2-Number WhatsApp AI Bot",
    model: GEMINI_MODEL,
    schoolId: SCHOOL_ID,
    enabled: liveConfig.enabled,
    replyMode: liveConfig.replyMode,
    parentsSynced: Object.keys(parentDirectory).length,
    slots: {
      1: {
        label: liveConfig.slots[1]?.label,
        status: slotStates[1].status,
        phone: slotStates[1].connectedPhone || null,
        repliedCount: slotStates[1].repliedCount,
      },
      2: {
        label: liveConfig.slots[2]?.label,
        status: slotStates[2].status,
        phone: slotStates[2].connectedPhone || null,
        repliedCount: slotStates[2].repliedCount,
      },
    },
  });
});

app.get("/health", (_req, res) => {
  res.status(200).send("OK");
});

app.post("/api/logout/:slotId", async (req, res) => {
  if (!checkPin(req, res)) return;
  const id = Number(req.params.slotId);
  if (id !== 1 && id !== 2) return res.status(400).json({ ok: false, error: "Invalid slot" });
  const st = slotStates[id];
  try {
    await st.sock?.logout?.();
  } catch {}
  try {
    const localDir = path.join(__dirname, `auth_info_slot_${id}`);
    if (fs.existsSync(localDir)) fs.rmSync(localDir, { recursive: true, force: true });
    if (supabase && SCHOOL_ID) {
      await supabase
        .from("kv_documents")
        .delete()
        .eq("path", `schools/${SCHOOL_ID}/whatsapp_bot_auth/slot_${id}`);
    }
  } catch {}
  st.connectedPhone = "";
  st.qrDataUrl = "";
  st.status = "RECONNECTING";
  setTimeout(() => void startWhatsAppSlot(id), 1500);
  res.json({ ok: true });
});

function renderQrPageHtml(onlySlot = null, pinQuery = "") {
  const slotsToRender = onlySlot ? [onlySlot] : [1, 2];
  const cards = slotsToRender
    .map((id) => {
      const st = slotStates[id];
      const label = escapeHtml(liveConfig.slots[id]?.label || `Number ${id}`);
      const isConnected = st.status === "CONNECTED";
      const badgeColor = isConnected
        ? "#10b981"
        : st.status === "WAITING_QR"
        ? "#f59e0b"
        : "#64748b";
      return `
        <div class="card">
          <div class="head">
            <div>
              <div class="title">Slot ${id}: ${label}</div>
              <div class="sub">${
                st.connectedPhone ? `Connected: +91 ${escapeHtml(st.connectedPhone)}` : "Linked Devices QR"
              }</div>
            </div>
            <span class="badge" style="background:${badgeColor}22;color:${badgeColor};border-color:${badgeColor}55">${escapeHtml(
        st.status
      )}</span>
          </div>
          ${
            isConnected
              ? `<div class="okbox">✓ WhatsApp AI Bot Active<br/><small>Replies sent: ${st.repliedCount}</small></div>
                 <button class="btn danger" onclick="logoutSlot(${id})">Disconnect / Naya Number Link Karein</button>`
              : st.qrDataUrl
              ? `<div class="qrwrap"><img src="${st.qrDataUrl}" alt="Slot ${id} QR"/></div>
                 <p class="hint">WhatsApp → 3 Dots (⋮) → Linked Devices → Link a Device → Scan Karein</p>`
              : `<div class="wait">${escapeHtml(st.lastError || "QR taiyar ho raha hai... 3 second me auto-refresh hoga")}</div>`
          }
        </div>`;
    })
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>SCHOOL+ WhatsApp AI Bot QR</title>
  <style>
    body{margin:0;background:#020617;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;padding:20px}
    .wrap{max-width:860px;margin:0 auto}
    h1{font-size:20px;margin:0 0 6px}
    .meta{font-size:12px;color:#94a3b8;margin-bottom:18px}
    .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px}
    .card{background:#0f172a;border:1px solid #1e293b;border-radius:18px;padding:18px}
    .head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:14px}
    .title{font-weight:800;font-size:15px}
    .sub{font-size:12px;color:#94a3b8;margin-top:2px}
    .badge{font-size:11px;font-weight:800;padding:4px 10px;border-radius:999px;border:1px solid}
    .qrwrap{background:#fff;padding:12px;border-radius:14px;display:inline-block;margin:4px auto}
    .qrwrap img{display:block;width:240px;height:240px}
    .hint{font-size:12px;color:#cbd5e1;margin-top:10px}
    .okbox{padding:24px;border-radius:14px;background:#064e3b66;border:1px solid #10b98166;color:#6ee7b7;font-weight:700;text-align:center;margin-bottom:12px}
    .wait{padding:28px;border-radius:14px;background:#1e293b88;color:#cbd5e1;font-size:13px;text-align:center}
    .btn{width:100%;padding:10px;border-radius:10px;border:0;font-weight:700;cursor:pointer;font-size:12px}
    .danger{background:#be123c;color:#fff}
  </style>
</head>
<body>
  <div class="wrap">
    <h1>SCHOOL+ 2-Number WhatsApp AI Bot</h1>
    <div class="meta">Mode: <b>${escapeHtml(liveConfig.replyMode)}</b> · Parents Synced: <b>${
    Object.keys(parentDirectory).length
  }</b> · Bulk messages NSTA Messenger se jate hain</div>
    <div class="grid">${cards}</div>
  </div>
  <script>
    var pinQ = ${JSON.stringify(pinQuery)};
    function logoutSlot(id) {
      if (!confirm("Slot " + id + " ko disconnect karna hai?")) return;
      fetch("/api/logout/" + id + (pinQ ? ("?pin=" + encodeURIComponent(pinQ)) : ""), { method: "POST" })
        .then(function(){ setTimeout(function(){ location.reload(); }, 1200); });
    }
    setTimeout(function(){ location.reload(); }, 4000);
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
  if (id !== 1 && id !== 2) return res.status(400).send("Slot must be 1 or 2");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(renderQrPageHtml(id, String(req.query?.pin || "")));
});

// ── BOOTSTRAP ─────────────────────────────────────────────────────────────────
app.listen(PORT, async () => {
  console.log(`[Bot] Server started on port ${PORT}`);
  await refreshSchoolConfigFromSupabase();
  setInterval(() => void refreshSchoolConfigFromSupabase(), 45 * 1000);
  void startWhatsAppSlot(1);
  setTimeout(() => void startWhatsAppSlot(2), 2500);
});
