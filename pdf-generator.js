const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");

const logoBufferCache = new Map(); // logoUrl -> { buf: Buffer | null, fetchedAt: number }
const localAssetCache = new Map(); // relPath -> Buffer | null
const LOGO_CACHE_TTL_MS = 60 * 60 * 1000;

function loadLocalAssetBuffer(relPath) {
  if (localAssetCache.has(relPath)) return localAssetCache.get(relPath);
  const candidates = [
    path.join(__dirname, relPath),
    path.join(process.cwd(), relPath),
    path.join(process.cwd(), "whatsapp-bot", relPath),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const buf = fs.readFileSync(p);
        localAssetCache.set(relPath, buf);
        return buf;
      }
    } catch {
      // keep trying candidates
    }
  }
  localAssetCache.set(relPath, null);
  return null;
}

function registerDevanagariFonts(doc) {
  const regCandidates = [
    path.join(__dirname, "fonts", "NotoSansDevanagari-Regular.ttf"),
    "/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf",
  ];
  const boldCandidates = [
    path.join(__dirname, "fonts", "NotoSansDevanagari-Bold.ttf"),
    "/usr/share/fonts/truetype/noto/NotoSansDevanagari-Bold.ttf",
  ];
  const latinRegCandidates = [
    path.join(__dirname, "fonts", "LiberationSans-Regular.ttf"),
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
  ];
  const latinBoldCandidates = [
    path.join(__dirname, "fonts", "LiberationSans-Bold.ttf"),
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
  ];
  const findFirst = (arr) =>
    arr.find((p) => {
      try {
        return fs.existsSync(p);
      } catch {
        return false;
      }
    });
  const regPath = findFirst(regCandidates);
  const boldPath = findFirst(boldCandidates);
  const latinRegPath = findFirst(latinRegCandidates);
  const latinBoldPath = findFirst(latinBoldCandidates);
  let hasLatin = false;
  try {
    if (regPath) doc.registerFont("NotoDeva", regPath);
    if (boldPath) doc.registerFont("NotoDevaBold", boldPath);
    if (latinRegPath) {
      doc.registerFont("LatinReg", latinRegPath);
      hasLatin = true;
    }
    if (latinBoldPath) {
      doc.registerFont("LatinBold", latinBoldPath);
    }
    return { hasDeva: Boolean(regPath), hasLatin };
  } catch {
    return { hasDeva: false, hasLatin: false };
  }
}

function drawMixedParagraph(doc, rawText, x, y, opts = {}) {
  const {
    width = 300,
    fontSize = 8,
    color = "#1e293b",
    lineGap = 1.8,
    align = "left",
    bold = false,
    hasDeva = false,
    hasLatin = false,
  } = opts;
  const textStr = String(rawText || "");
  if (!textStr) return y;

  const latinRegFont = hasLatin ? "LatinReg" : "Helvetica";
  const latinBoldFont = hasLatin ? "LatinBold" : "Helvetica-Bold";

  // Parse **bold** spans first
  const parseBoldSpans = (lineStr) => {
    const spans = [];
    const boldRe = /\*\*(.+?)\*\*/g;
    let lastIdx = 0;
    let m;
    while ((m = boldRe.exec(lineStr)) !== null) {
      if (m.index > lastIdx) spans.push({ text: lineStr.slice(lastIdx, m.index), isBold: bold });
      spans.push({ text: m[1], isBold: true });
      lastIdx = boldRe.lastIndex;
    }
    if (lastIdx < lineStr.length) spans.push({ text: lineStr.slice(lastIdx), isBold: bold });
    return spans;
  };

  // Split a span into word/space tokens, and within each token split Devanagari vs Latin runs
  const tokenizeLine = (lineStr) => {
    const spans = parseBoldSpans(lineStr);
    const words = []; // each entry: { isSpace, parts: [{ text, fontName, width }] }
    const devaRe = /([\u0900-\u097F][\u0900-\u097F\u0964\u09650-9.,:;!?()\-—–/'"•]*)/g;

    const splitIntoWordPieces = (str, isBold) => {
      const pieces = str.match(/\s+|\S+/g) || [];
      for (const piece of pieces) {
        const isSpace = /^\s+$/.test(piece);
        if (isSpace) {
          doc.font(latinRegFont).fontSize(fontSize);
          words.push({
            isSpace: true,
            width: doc.widthOfString(piece),
            parts: [{ text: piece, fontName: latinRegFont, width: doc.widthOfString(piece) }],
          });
          continue;
        }
        const subParts = [];
        if (!hasDeva || !/[\u0900-\u097F]/.test(piece)) {
          const fn = isBold ? latinBoldFont : latinRegFont;
          doc.font(fn).fontSize(fontSize);
          subParts.push({ text: piece, fontName: fn, width: doc.widthOfString(piece) });
        } else {
          let dLast = 0;
          let dm;
          devaRe.lastIndex = 0;
          while ((dm = devaRe.exec(piece)) !== null) {
            if (dm.index > dLast) {
              const seg = piece.slice(dLast, dm.index);
              const fn = isBold ? latinBoldFont : latinRegFont;
              doc.font(fn).fontSize(fontSize);
              subParts.push({ text: seg, fontName: fn, width: doc.widthOfString(seg) });
            }
            const dSeg = dm[1];
            const dFn = isBold ? "NotoDevaBold" : "NotoDeva";
            try {
              doc.font(dFn).fontSize(fontSize);
            } catch {
              doc.font(isBold ? latinBoldFont : latinRegFont).fontSize(fontSize);
            }
            subParts.push({ text: dSeg, fontName: dFn, width: doc.widthOfString(dSeg) });
            dLast = devaRe.lastIndex;
          }
          if (dLast < piece.length) {
            const seg = piece.slice(dLast);
            const fn = isBold ? latinBoldFont : latinRegFont;
            doc.font(fn).fontSize(fontSize);
            subParts.push({ text: seg, fontName: fn, width: doc.widthOfString(seg) });
          }
        }
        const totalW = subParts.reduce((s, p) => s + p.width, 0);
        words.push({ isSpace: false, width: totalW, parts: subParts });
      }
    };

    for (const sp of spans) {
      splitIntoWordPieces(sp.text, sp.isBold);
    }
    return words;
  };

  const lineStep = fontSize * 1.28 + lineGap;
  const rawLines = textStr.split("\n");
  let curY = y;

  doc.fillColor(color).fontSize(fontSize);

  for (const rawLine of rawLines) {
    if (!rawLine.trim()) {
      curY += lineStep * 0.65;
      continue;
    }
    const tokens = tokenizeLine(rawLine);
    const wrappedLines = [];
    let currentLine = [];
    let currentW = 0;

    for (const tok of tokens) {
      if (tok.isSpace && currentLine.length === 0) continue;
      if (!tok.isSpace && currentLine.length > 0 && currentW + tok.width > width) {
        // Trim trailing space
        while (currentLine.length > 0 && currentLine[currentLine.length - 1].isSpace) {
          const popped = currentLine.pop();
          currentW -= popped.width;
        }
        wrappedLines.push({ tokens: currentLine, width: currentW });
        currentLine = [tok];
        currentW = tok.width;
      } else {
        currentLine.push(tok);
        currentW += tok.width;
      }
    }
    while (currentLine.length > 0 && currentLine[currentLine.length - 1].isSpace) {
      const popped = currentLine.pop();
      currentW -= popped.width;
    }
    if (currentLine.length > 0) {
      wrappedLines.push({ tokens: currentLine, width: currentW });
    }

    for (const wl of wrappedLines) {
      let drawX = x;
      if (align === "center") {
        drawX = x + Math.max(0, (width - wl.width) / 2);
      } else if (align === "right") {
        drawX = x + Math.max(0, width - wl.width);
      }
      for (const tok of wl.tokens) {
        for (const p of tok.parts) {
          try {
            doc.font(p.fontName).fontSize(fontSize);
          } catch {
            doc.font(latinRegFont).fontSize(fontSize);
          }
          doc.text(p.text, drawX, curY, { lineBreak: false });
          drawX += p.width;
        }
      }
      curY += lineStep;
    }
  }
  return curY;
}

function toPdfSafeText(raw, fallback = "") {
  const s = String(raw ?? fallback ?? "")
    .replace(/₹/g, "Rs. ")
    .replace(/[•●▪]/g, "-")
    .replace(/[—–]/g, "-")
    .replace(/[✓✅]/g, "OK")
    .replace(/[✗✘❌]/g, "X")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/तारीख तक/g, "of Month")
    .replace(/तारीख/g, "Date")
    .replace(/शीघ्र जमा करें/g, "Pay Soon")
    .replace(/चालू माह शुल्क/g, "Current Month Fee")
    .replace(/नि:शुल्क शिक्षा/g, "100% Free Education")
    .replace(/भाई-बहन छूट/g, "Sibling Concession")
    .replace(/बकाया शुल्क तकादा पर्ची/g, "Fee Demand Slip")
    .replace(/प्रवेश शुल्क रसीद/g, "Admission Fee Receipt")
    .replace(/मासिक शुल्क रसीद/g, "Monthly Fee Receipt")
    .replace(/[^\x20-\x7E\n]/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+\|\s+\|/g, " | ")
    .trim();
  return s || fallback;
}

function formatRs(num) {
  const n = Math.max(0, Math.round(Number(num || 0)));
  return `Rs. ${n.toLocaleString("en-IN")}`;
}

function numberToWordsIn(num) {
  const n = Math.max(0, Math.round(Number(num || 0)));
  if (n === 0) return "Zero Rupees Only";
  const a = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
    "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
  ];
  const b = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const twoDigits = (x) => (x < 20 ? a[x] : `${b[Math.floor(x / 10)]}${x % 10 ? ` ${a[x % 10]}` : ""}`);
  const threeDigits = (x) => {
    const h = Math.floor(x / 100);
    const r = x % 100;
    return `${h ? `${a[h]} Hundred${r ? " " : ""}` : ""}${r ? twoDigits(r) : ""}`.trim();
  };
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  const parts = [];
  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return `${parts.join(" ").trim()} Rupees Only`;
}

function formatPdfDate(isoOrDate) {
  try {
    const d = isoOrDate ? new Date(isoOrDate) : new Date();
    if (Number.isNaN(d.getTime())) return String(isoOrDate || "").slice(0, 16);
    return d.toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function getAcademicSessionLabel() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

function getGradeLabel(pct) {
  const p = Number(pct || 0);
  if (p >= 91) return "A+";
  if (p >= 81) return "A";
  if (p >= 71) return "B+";
  if (p >= 61) return "B";
  if (p >= 51) return "C+";
  if (p >= 41) return "C";
  if (p >= 33) return "D";
  return "F";
}

function isSupportedRasterImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return false;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isJpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return isPng || isJpg;
}

function resolvePublicAssetUrl(rawUrl, schoolVars = {}) {
  const clean = String(rawUrl || "").trim();
  if (!clean) return "";
  if (clean.startsWith("data:image/") || /^https?:\/\//i.test(clean)) return clean;
  if (clean.startsWith("/")) {
    const base = String(schoolVars.portalUrl || "https://lmps27.vercel.app").replace(/\/+$/, "");
    return `${base}${clean}`;
  }
  return clean;
}

async function fetchLogoBuffer(logoUrl, schoolVars = {}) {
  const clean = resolvePublicAssetUrl(logoUrl, schoolVars);
  if (!clean) return null;

  const cached = logoBufferCache.get(clean);
  if (cached && Date.now() - cached.fetchedAt < LOGO_CACHE_TTL_MS) {
    return cached.buf;
  }

  let result = null;
  try {
    if (clean.startsWith("data:image/")) {
      const m = clean.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/i);
      if (m && m[2]) {
        const buf = Buffer.from(m[2].replace(/\s+/g, ""), "base64");
        if (buf.length <= 2 * 1024 * 1024 && isSupportedRasterImage(buf)) {
          result = buf;
        }
      }
    } else if (/^https?:\/\//i.test(clean) && typeof fetch === "function") {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      try {
        const res = await fetch(clean, { signal: controller.signal });
        if (res.ok) {
          const ab = await res.arrayBuffer();
          if (ab && ab.byteLength > 16 && ab.byteLength <= 2 * 1024 * 1024) {
            const buf = Buffer.from(ab);
            if (isSupportedRasterImage(buf)) {
              result = buf;
            }
          }
        }
      } finally {
        clearTimeout(timer);
      }
    }
  } catch {
    result = null;
  }

  if (logoBufferCache.size > 32) {
    const firstKey = logoBufferCache.keys().next().value;
    if (firstKey) logoBufferCache.delete(firstKey);
  }
  logoBufferCache.set(clean, { buf: result, fetchedAt: Date.now() });
  return result;
}

async function makeQrPngBuffer(text, width = 140) {
  const payload = String(text || "").trim();
  if (!payload || typeof QRCode?.toBuffer !== "function") return null;
  try {
    return await QRCode.toBuffer(payload, {
      type: "png",
      width,
      margin: 1,
      errorCorrectionLevel: "M",
    });
  } catch {
    return null;
  }
}

async function resolveSignatoryForDoc(docKey, item = {}, schoolVars = {}) {
  const routing = (item.signatureRouting || schoolVars.signatureRouting || {})[docKey] || "principal";
  const candidates = {
    principal: {
      url: item.principalSignatureUrl || schoolVars.principalSignatureUrl || "",
      name: schoolVars.principalName || "Principal",
      title: "Principal",
    },
    director: {
      url: item.directorSignatureUrl || schoolVars.directorSignatureUrl || "",
      name: schoolVars.directorName || "Director",
      title: "Director",
    },
    manager: {
      url: item.managerSignatureUrl || schoolVars.managerSignatureUrl || "",
      name: schoolVars.managerName || "Manager",
      title: "Manager",
    },
    accountant: {
      url: item.accountantSignatureUrl || schoolVars.accountantSignatureUrl || "",
      name: schoolVars.accountantName || item.collectedByName || "Accountant",
      title: "Accounts Officer",
    },
    exam_controller: {
      url: item.examControllerSignatureUrl || schoolVars.examControllerSignatureUrl || "",
      name: schoolVars.examControllerName || "Exam Controller",
      title: "Controller of Examinations",
    },
  };

  let picked = candidates[routing] || candidates.principal;
  if (!picked.url) {
    const fallbacks = [candidates.principal, candidates.director, candidates.manager, candidates.accountant];
    const withUrl = fallbacks.find((c) => Boolean(c.url));
    if (withUrl) picked = withUrl;
  }
  const buf = picked.url ? await fetchLogoBuffer(picked.url, schoolVars) : null;
  return {
    buf,
    name: toPdfSafeText(picked.name, "Authorized Signatory"),
    title: toPdfSafeText(picked.title, "Authorized Signatory"),
  };
}

/**
 * Attaches stream collectors WITHOUT calling doc.end() prematurely.
 * Caller MUST invoke handle.finalize() after all drawing is completed.
 */
function setupPdfBuffer(doc) {
  const chunks = [];
  const promise = new Promise((resolve, reject) => {
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  return {
    finalize() {
      doc.end();
      return promise;
    },
  };
}

function drawBox(doc, x, y, w, h, { radius = 0, fill = null, stroke = null, lineWidth = 0.8 } = {}) {
  doc.save();
  doc.lineWidth(lineWidth);
  if (radius > 0) {
    doc.roundedRect(x, y, w, h, radius);
  } else {
    doc.rect(x, y, w, h);
  }
  if (fill && stroke) {
    doc.fillAndStroke(fill, stroke);
  } else if (fill) {
    doc.fill(fill);
  } else if (stroke) {
    doc.stroke(stroke);
  }
  doc.restore();
}

function drawOuterPageFrame(doc, pageWidth, pageHeight, primaryColor) {
  drawBox(doc, 8, 8, pageWidth - 16, pageHeight - 16, {
    radius: 6,
    stroke: primaryColor,
    lineWidth: 1.5,
  });
  drawBox(doc, 12, 12, pageWidth - 24, pageHeight - 24, {
    radius: 4,
    stroke: "#cbd5e1",
    lineWidth: 0.6,
  });
}

function getSchoolInitials(schoolName) {
  const words = toPdfSafeText(schoolName, "SCHOOL")
    .split(/\s+/)
    .filter((w) => w.length > 0 && /[A-Za-z0-9]/.test(w));
  if (words.length >= 2) {
    return words
      .slice(0, 4)
      .map((w) => w[0].toUpperCase())
      .join("");
  }
  return (words[0] || "SCH").slice(0, 4).toUpperCase();
}

function drawOfficialHeader(
  doc,
  pageWidth,
  {
    schoolName,
    schoolAddress,
    schoolPhone,
    affiliation,
    bannerTitle,
    logoBuf,
    headerBg = "#1e3a8a",
    subTextColor = "#dbeafe",
    badgeBg = "#fbbf24",
    badgeTextColor = "#0f172a",
  }
) {
  const headerTop = 14;
  const headerLeft = 14;
  const headerW = pageWidth - 28;
  const headerH = 82;

  drawBox(doc, headerLeft, headerTop, headerW, headerH, {
    radius: 4,
    fill: headerBg,
  });

  const emblemX = headerLeft + 10;
  const emblemY = headerTop + 11;
  const emblemSize = 46;
  drawBox(doc, emblemX, emblemY, emblemSize, emblemSize, {
    radius: 6,
    fill: "#ffffff",
    stroke: badgeBg,
    lineWidth: 1.4,
  });

  let drewImage = false;
  if (logoBuf) {
    try {
      doc.image(logoBuf, emblemX + 3, emblemY + 3, {
        fit: [emblemSize - 6, emblemSize - 6],
        align: "center",
        valign: "center",
      });
      drewImage = true;
    } catch {
      drewImage = false;
    }
  }
  if (!drewImage) {
    const initials = getSchoolInitials(schoolName);
    doc
      .fillColor(headerBg)
      .font("Helvetica-Bold")
      .fontSize(initials.length >= 4 ? 10.5 : 12.5)
      .text(initials, emblemX, emblemY + 16, {
        width: emblemSize,
        align: "center",
        lineBreak: false,
      });
  }

  const textX = emblemX + emblemSize + 10;
  const textW = headerW - (emblemSize + 28);
  const nameUpper = toPdfSafeText(schoolName, "School Name").toUpperCase();
  const titleFontSize = nameUpper.length > 32 ? 10.5 : nameUpper.length > 24 ? 12 : 13.5;

  doc
    .fillColor("#ffffff")
    .font("Helvetica-Bold")
    .fontSize(titleFontSize)
    .text(nameUpper, textX, headerTop + 10, {
      width: textW,
      align: "center",
      lineBreak: false,
    });

  const subParts = [];
  if (affiliation) subParts.push(toPdfSafeText(affiliation));
  if (schoolAddress) subParts.push(toPdfSafeText(schoolAddress));
  if (schoolPhone) subParts.push(`Ph: ${toPdfSafeText(schoolPhone)}`);
  const subLine = subParts.join(" | ").slice(0, 96);

  if (subLine) {
    doc
      .fillColor(subTextColor)
      .font("Helvetica")
      .fontSize(7.4)
      .text(subLine, textX, headerTop + 28, {
        width: textW,
        align: "center",
        lineBreak: false,
      });
  }

  const pillW = Math.min(textW - 4, headerW - 74);
  const pillX = textX + Math.max(0, (textW - pillW) / 2);
  drawBox(doc, pillX, headerTop + 48, pillW, 20, {
    radius: 4,
    fill: badgeBg,
  });
  doc
    .fillColor(badgeTextColor)
    .font("Helvetica-Bold")
    .fontSize(8.3)
    .text(toPdfSafeText(bannerTitle, "OFFICIAL DOCUMENT"), pillX + 4, headerTop + 54, {
      width: pillW - 8,
      align: "center",
      lineBreak: false,
    });

  return headerTop + headerH + 8;
}

function drawSignatureAndQrBlock(
  doc,
  { x, y, w, qrBuf, qrLabel, sig, secondSig = null }
) {
  let cursorX = x;
  if (qrBuf) {
    drawBox(doc, cursorX, y, 52, 52, { radius: 4, fill: "#ffffff", stroke: "#cbd5e1", lineWidth: 0.7 });
    try {
      doc.image(qrBuf, cursorX + 3, y + 3, { fit: [46, 46] });
    } catch {}
    if (qrLabel) {
      doc.fillColor("#475569").font("Helvetica-Bold").fontSize(6.2).text(qrLabel, cursorX - 2, y + 54, {
        width: 56,
        align: "center",
        lineBreak: false,
      });
    }
    cursorX += 62;
  }

  const sigSlotW = 148;
  const rightSigX = x + w - sigSlotW;
  if (sig) {
    if (sig.buf) {
      try {
        doc.image(sig.buf, rightSigX + 32, y + 4, { fit: [84, 24], align: "center" });
      } catch {}
    }
    doc.save().strokeColor("#64748b").lineWidth(0.7).moveTo(rightSigX + 10, y + 31).lineTo(rightSigX + sigSlotW - 4, y + 31).stroke().restore();
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(7.8).text(sig.name, rightSigX, y + 34, {
      width: sigSlotW,
      align: "center",
      lineBreak: false,
    });
    doc.fillColor("#64748b").font("Helvetica").fontSize(6.8).text(sig.title, rightSigX, y + 44, {
      width: sigSlotW,
      align: "center",
      lineBreak: false,
    });
  }

  if (secondSig) {
    const midSigX = Math.max(cursorX + 4, rightSigX - sigSlotW - 8);
    if (secondSig.buf) {
      try {
        doc.image(secondSig.buf, midSigX + 28, y + 4, { fit: [84, 24], align: "center" });
      } catch {}
    }
    doc.save().strokeColor("#64748b").lineWidth(0.7).moveTo(midSigX + 10, y + 31).lineTo(midSigX + sigSlotW - 10, y + 31).stroke().restore();
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(7.6).text(secondSig.name, midSigX, y + 34, {
      width: sigSlotW - 6,
      align: "center",
      lineBreak: false,
    });
    doc.fillColor("#64748b").font("Helvetica").fontSize(6.6).text(secondSig.title, midSigX, y + 44, {
      width: sigSlotW - 6,
      align: "center",
      lineBreak: false,
    });
  }
}

async function generateFeeDemandPdfBuffer(item, schoolVars = {}) {
  const kids =
    Array.isArray(item.children) && item.children.length > 0
      ? item.children
      : [
          {
            studentId: item.studentId,
            studentName: item.studentName || "Student",
            className: item.className || "",
            rollNo: item.rollNo || "",
            admissionNo: item.admissionNo || "",
            monthlyAmount: Number(item.monthlyAmount || item.amount || 0),
            oldArrears: Number(item.oldArrears || 0),
            balanceDue: Number(item.balanceDue || item.amount || 0),
            lastPaidAmount: Number(item.lastPaidAmount || 0),
            lastPaidDate: item.lastPaidDate || "",
            lastDueAmount: Number(item.lastDueAmount || 0),
            lastDueDate: item.lastDueDate || "",
            feeItems: Array.isArray(item.feeItems) ? item.feeItems : [],
          },
        ];

  const isFamily = kids.length > 1;
  const singleFeeRows = [];
  if (!isFamily) {
    const k0 = kids[0];
    if (Array.isArray(k0.feeItems) && k0.feeItems.length > 0) {
      k0.feeItems.slice(0, 7).forEach((fi) => {
        const dueAmt = Number(fi?.due ?? fi?.amount ?? 0);
        const conAmt = Number(fi?.con ?? 0);
        const paidAmt = Number(fi?.paid ?? 0);
        const balAmt = Math.max(0, dueAmt - conAmt - paidAmt) || Number(fi?.amount || 0);
        if (fi && (dueAmt > 0 || balAmt > 0)) {
          singleFeeRows.push({
            label: toPdfSafeText(fi.label || fi.name || "Fee Head"),
            due: dueAmt || balAmt,
            con: conAmt,
            paid: paidAmt,
            bal: balAmt,
          });
        }
      });
    }
    if (singleFeeRows.length === 0) {
      const mAmt = Number(k0.monthlyAmount || k0.balanceDue || 0);
      singleFeeRows.push({
        label: `Current Month Fee (${toPdfSafeText(item.monthLabel || item.month, "Monthly")})`,
        due: mAmt,
        con: 0,
        paid: 0,
        bal: mAmt,
      });
    }
    if (Number(k0.oldArrears || 0) > 0 && !singleFeeRows.some((r) => /arrear|previous/i.test(r.label))) {
      const arrAmt = Number(k0.oldArrears || 0);
      singleFeeRows.push({
        label: "Previous Pending Arrears",
        due: arrAmt,
        con: 0,
        paid: 0,
        bal: arrAmt,
      });
    }
  }

  const pageWidth = 450;
  const listRowCount = isFamily ? kids.length : singleFeeRows.length;
  const rowUnitH = isFamily ? 30 : 20;
  const remarkH = item.customRemark ? 24 : 0;
  const baseBodyH = isFamily ? 452 : 488;
  const pageHeight = Math.max(610, baseBodyH + listRowCount * rowUnitH + remarkH);

  const schoolName = toPdfSafeText(item.schoolName || schoolVars.schoolName, "Life Maker Public School");
  const schoolAddress = toPdfSafeText(item.schoolAddress || schoolVars.address, "");
  const schoolPhone = toPdfSafeText(item.schoolPhone || schoolVars.contact, "");
  const affiliation = toPdfSafeText(item.schoolAffiliation || schoolVars.affiliation, "");
  const upiId = toPdfSafeText(item.upiId || schoolVars.upiId || "", "");
  const portalUrl = toPdfSafeText(schoolVars.portalUrl || "https://lmps27.vercel.app", "https://lmps27.vercel.app");
  const totalDue = Number(item.balanceDue || kids.reduce((s, k) => s + Number(k.balanceDue || 0), 0));

  const verifyUrl = `${portalUrl}/?verify=1&type=demand&id=${encodeURIComponent(
    String(kids[0]?.studentId || item.studentId || "SLIP")
  )}&amt=${Math.round(totalDue)}`;
  const upiUri = upiId
    ? `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(schoolName)}&am=${Math.max(
        1,
        Math.round(totalDue)
      )}&cu=INR&tn=${encodeURIComponent(`Fee-${toPdfSafeText(kids[0]?.studentName || "Student")}`)}`
    : "";

  const [logoBuf, verifyQrBuf, upiQrBuf, sig] = await Promise.all([
    fetchLogoBuffer(item.schoolLogoUrl || schoolVars.logoUrl, schoolVars),
    makeQrPngBuffer(verifyUrl, 120),
    upiUri ? makeQrPngBuffer(upiUri, 120) : Promise.resolve(null),
    resolveSignatoryForDoc("feeDemandSlip", item, schoolVars),
  ]);

  const doc = new PDFDocument({
    size: [pageWidth, pageHeight],
    margins: { top: 8, bottom: 8, left: 10, right: 10 },
    autoFirstPage: true,
  });
  const pdfHandle = setupPdfBuffer(doc);

  drawOuterPageFrame(doc, pageWidth, pageHeight, "#1e3a8a");

  let y = drawOfficialHeader(doc, pageWidth, {
    schoolName,
    schoolAddress,
    schoolPhone,
    affiliation,
    bannerTitle: isFamily
      ? `COMBINED FAMILY FEE DEMAND SLIP (${kids.length} CHILDREN)`
      : "OFFICIAL FEE DEMAND SLIP",
    logoBuf,
    headerBg: "#0f172a",
    subTextColor: "#cbd5e1",
    badgeBg: "#fbbf24",
    badgeTextColor: "#0f172a",
  });

  // Meta Strip
  drawBox(doc, 20, y, pageWidth - 40, 38, {
    radius: 5,
    fill: "#f1f5f9",
    stroke: "#cbd5e1",
  });
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8.5);
  doc.text(`Billing Month: ${toPdfSafeText(item.monthLabel || item.month || "Current")}`, 30, y + 7, {
    width: 215,
    lineBreak: false,
  });
  doc.text(`Session: ${getAcademicSessionLabel()}`, pageWidth - 155, y + 7, {
    width: 125,
    align: "right",
    lineBreak: false,
  });
  doc.font("Helvetica").fontSize(8).fillColor("#475569");
  doc.text(`Parent / Guardian: ${toPdfSafeText(item.parentName, "Parent / Guardian")}`, 30, y + 21, {
    width: 230,
    lineBreak: false,
  });
  doc.text(
    `Due Date: ${toPdfSafeText(item.dueDate, "10th of Month")}  |  Issued: ${formatPdfDate(item.createdAt)}`,
    pageWidth - 220,
    y + 21,
    { width: 190, align: "right", lineBreak: false }
  );
  y += 45;

  if (isFamily) {
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(9.2).text("Children Fee Breakdown & History:", 20, y, {
      lineBreak: false,
    });
    y += 14;

    drawBox(doc, 20, y, pageWidth - 40, 20, { fill: "#1e293b" });
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(7.8);
    doc.text("Student & Class", 28, y + 6, { width: 165, lineBreak: false });
    doc.text("Last Pay", 195, y + 6, { width: 52, align: "right", lineBreak: false });
    doc.text("Monthly", 250, y + 6, { width: 52, align: "right", lineBreak: false });
    doc.text("Arrears", 305, y + 6, { width: 52, align: "right", lineBreak: false });
    doc.text("Total Due", 360, y + 6, { width: 62, align: "right", lineBreak: false });
    y += 20;

    kids.forEach((kid, idx) => {
      const rowH = 30;
      drawBox(doc, 20, y, pageWidth - 40, rowH, {
        fill: idx % 2 === 0 ? "#ffffff" : "#f8fafc",
        stroke: "#cbd5e1",
        lineWidth: 0.5,
      });
      doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8.2).text(
        `${idx + 1}. ${toPdfSafeText(kid.studentName, "Student")}`,
        28,
        y + 5,
        { width: 165, lineBreak: false }
      );
      doc.fillColor("#475569").font("Helvetica").fontSize(7.2).text(
        `${toPdfSafeText(kid.className, "")}${kid.rollNo ? ` | Roll: ${toPdfSafeText(kid.rollNo)}` : ""}`,
        28,
        y + 17,
        { width: 165, lineBreak: false }
      );
      doc.fillColor("#047857").font("Helvetica").fontSize(7.8).text(
        Number(kid.lastPaidAmount || 0) > 0 ? formatRs(kid.lastPaidAmount) : "-",
        195,
        y + 10,
        { width: 52, align: "right", lineBreak: false }
      );
      doc.fillColor("#1e293b").fontSize(8);
      doc.text(formatRs(kid.monthlyAmount), 250, y + 10, { width: 52, align: "right", lineBreak: false });
      doc.text(formatRs(kid.oldArrears), 305, y + 10, { width: 52, align: "right", lineBreak: false });
      doc.font("Helvetica-Bold").fillColor("#be123c").text(formatRs(kid.balanceDue), 360, y + 10, {
        width: 62,
        align: "right",
        lineBreak: false,
      });
      y += rowH;
    });
    y += 8;
  } else {
    const kid = kids[0];
    drawBox(doc, 20, y, pageWidth - 40, 48, {
      radius: 5,
      fill: "#ffffff",
      stroke: "#cbd5e1",
    });
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(10.5).text(
      toPdfSafeText(kid.studentName, "Student"),
      30,
      y + 7,
      { width: pageWidth - 60, lineBreak: false }
    );
    doc.fillColor("#334155").font("Helvetica").fontSize(8.2);
    doc.text(
      `Class: ${toPdfSafeText(kid.className, "Class")}   |   Roll No: ${toPdfSafeText(
        kid.rollNo,
        "-"
      )}   |   Adm No: ${toPdfSafeText(kid.admissionNo, "-")}`,
      30,
      y + 22,
      { width: pageWidth - 60, lineBreak: false }
    );
    doc.text(`Registered Parent Mobile: ${item.phone10 ? `+91 ${toPdfSafeText(item.phone10)}` : "-"}`, 30, y + 34, {
      width: pageWidth - 60,
      lineBreak: false,
    });
    y += 54;

    // Fee History Strip (LAST PAY & LAST BAKAYA) matching School+ Demand Slip
    const lpAmt = Number(kid.lastPaidAmount || item.lastPaidAmount || 0);
    const lpDate = toPdfSafeText(kid.lastPaidDate || item.lastPaidDate || "", "-");
    const ldAmt = Number(kid.lastDueAmount || item.lastDueAmount || 0);
    const ldDate = toPdfSafeText(kid.lastDueDate || item.lastDueDate || "", "-");
    const halfW = (pageWidth - 46) / 2;

    drawBox(doc, 20, y, halfW, 30, { radius: 4, fill: "#ecfdf5", stroke: "#86efac", lineWidth: 0.7 });
    doc.fillColor("#065f46").font("Helvetica-Bold").fontSize(7.2).text("LAST PAY", 28, y + 5, { width: 70, lineBreak: false });
    doc.fillColor("#047857").font("Helvetica-Bold").fontSize(9).text(lpAmt > 0 ? formatRs(lpAmt) : "Rs. 0", 28, y + 16, {
      width: 90,
      lineBreak: false,
    });
    doc.fillColor("#334155").font("Helvetica").fontSize(7).text(lpDate !== "-" ? `Date: ${lpDate}` : "No prior receipt", 100, y + 17, {
      width: halfW - 86,
      align: "right",
      lineBreak: false,
    });

    const box2X = 20 + halfW + 6;
    drawBox(doc, box2X, y, halfW, 30, { radius: 4, fill: "#fffbeb", stroke: "#fcd34d", lineWidth: 0.7 });
    doc.fillColor("#92400e").font("Helvetica-Bold").fontSize(7.2).text("LAST BAKAYA", box2X + 8, y + 5, {
      width: 80,
      lineBreak: false,
    });
    doc.fillColor("#b45309").font("Helvetica-Bold").fontSize(9).text(ldAmt > 0 ? formatRs(ldAmt) : "Rs. 0", box2X + 8, y + 16, {
      width: 90,
      lineBreak: false,
    });
    doc.fillColor("#334155").font("Helvetica").fontSize(7).text(ldDate !== "-" ? `Ref: ${ldDate}` : "Nil", box2X + 84, y + 17, {
      width: halfW - 92,
      align: "right",
      lineBreak: false,
    });
    y += 36;

    // Itemized Fee Table (Sl. | Fee Particulars | Due | Con | Bal)
    drawBox(doc, 20, y, pageWidth - 40, 20, { fill: "#1e293b" });
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(7.8);
    doc.text("Sl.", 26, y + 6, { width: 22, lineBreak: false });
    doc.text("Fee Particulars", 50, y + 6, { width: 175, lineBreak: false });
    doc.text("Due", 228, y + 6, { width: 58, align: "right", lineBreak: false });
    doc.text("Con", 290, y + 6, { width: 48, align: "right", lineBreak: false });
    doc.text("Bal Due", 342, y + 6, { width: 80, align: "right", lineBreak: false });
    y += 20;

    singleFeeRows.forEach((row, idx) => {
      drawBox(doc, 20, y, pageWidth - 40, 20, {
        fill: idx % 2 === 0 ? "#ffffff" : "#f8fafc",
        stroke: "#cbd5e1",
        lineWidth: 0.5,
      });
      doc.fillColor("#475569").font("Helvetica").fontSize(7.8).text(`${idx + 1}.`, 26, y + 6, {
        width: 22,
        lineBreak: false,
      });
      doc.fillColor("#1e293b").font("Helvetica").fontSize(8).text(row.label, 50, y + 6, {
        width: 175,
        lineBreak: false,
      });
      doc.text(formatRs(row.due), 228, y + 6, { width: 58, align: "right", lineBreak: false });
      doc.fillColor("#047857").text(row.con > 0 ? formatRs(row.con) : "-", 290, y + 6, {
        width: 48,
        align: "right",
        lineBreak: false,
      });
      doc.font("Helvetica-Bold").fillColor("#0f172a").text(formatRs(row.bal), 342, y + 6, {
        width: 80,
        align: "right",
        lineBreak: false,
      });
      y += 20;
    });
    y += 8;
  }

  // Grand Total Payable Box
  const hasSiblingDiscAcc = Boolean(
    item.isSiblingDiscountAccount || kids.some((k) => Boolean(k && k.isSiblingDiscountAccount))
  );

  drawBox(doc, 20, y, pageWidth - 40, 30, {
    radius: 5,
    fill: "#fff1f2",
    stroke: "#fda4af",
    lineWidth: 1,
  });
  doc.fillColor("#9f1239").font("Helvetica-Bold").fontSize(10);
  doc.text(isFamily ? "TOTAL FAMILY BALANCE DUE (100%):" : "100% GROSS TOTAL BALANCE DUE:", 30, y + 9, {
    width: 255,
    lineBreak: false,
  });
  doc.text(formatRs(totalDue), pageWidth - 155, y + 9, {
    width: 125,
    align: "right",
    lineBreak: false,
  });
  y += 36;

  if (hasSiblingDiscAcc) {
    drawBox(doc, 20, y, pageWidth - 40, 32, {
      radius: 5,
      fill: "#fffbeb",
      stroke: "#f59e0b",
    });
    doc.fillColor("#92400e").font("Helvetica-Bold").fontSize(7.6).text("Sibling Concession Cutoff Notice (Only Till 5th):", 28, y + 5);
    doc.font("Helvetica").fontSize(7.2).text(
      "Sibling concession applies ONLY if paid on or before the 5th of the month. After the 5th, full 100% slip fee applies.",
      28,
      y + 15,
      { width: pageWidth - 56 }
    );
    y += 38;
  } else {
    const slabs = Array.isArray(item.discountSlabs) ? item.discountSlabs : [];
    const slabText =
      slabs.length > 0
        ? slabs
            .map((s) => `By Day ${s.uptoDay}: ${s.discountType === "fixed" ? `Rs.${s.discountValue}` : `${s.discountValue}%`} OFF`)
            .join(" | ")
        : "Pay by 10th of the month to get 5% discount";
    drawBox(doc, 20, y, pageWidth - 40, 32, {
      radius: 5,
      fill: "#ecfdf5",
      stroke: "#6ee7b7",
    });
    doc.fillColor("#065f46").font("Helvetica-Bold").fontSize(7.6).text("Early Payment Discount Offer:", 28, y + 5);
    doc.font("Helvetica").fontSize(7.2).text(`${slabText}. After due date, full 100% slip balance applies.`, 28, y + 15, {
      width: pageWidth - 56,
    });
    y += 38;
  }

  if (item.customRemark) {
    doc.fillColor("#334155").font("Helvetica-Oblique").fontSize(7.8).text(
      `Note: ${toPdfSafeText(item.customRemark)}`,
      20,
      y,
      { width: pageWidth - 40 }
    );
    y += 20;
  }

  // Scan & Pay UPI Box + Parent Undertaking Strip
  const payBoxY = Math.max(y, pageHeight - 160);
  drawBox(doc, 20, payBoxY, pageWidth - 40, 60, {
    radius: 5,
    fill: "#eff6ff",
    stroke: "#93c5fd",
  });
  if (upiQrBuf) {
    drawBox(doc, 26, payBoxY + 5, 50, 50, { radius: 4, fill: "#ffffff", stroke: "#1d4ed8", lineWidth: 0.8 });
    try {
      doc.image(upiQrBuf, 29, payBoxY + 8, { fit: [44, 44] });
    } catch {}
  }
  const payTxtX = upiQrBuf ? 84 : 28;
  const payTxtW = pageWidth - payTxtX - 28;
  doc.fillColor("#1e3a8a").font("Helvetica-Bold").fontSize(8.2).text(
    upiQrBuf ? "SCAN & PAY ONLINE VIA UPI (INSTANT RECEIPT):" : "HOW TO PAY ONLINE / ACCOUNTS COUNTER:",
    payTxtX,
    payBoxY + 7,
    { width: payTxtW, lineBreak: false }
  );
  doc.fillColor("#1e293b").font("Helvetica").fontSize(7.5);
  if (upiId) {
    doc.text(`1. Scan QR or pay via PhonePe / GPay / Paytm to UPI ID: ${upiId}`, payTxtX, payBoxY + 21, {
      width: payTxtW,
      lineBreak: false,
    });
    doc.text("2. Send payment screenshot on this WhatsApp chat for instant verified receipt.", payTxtX, payBoxY + 34, {
      width: payTxtW,
      lineBreak: false,
    });
  } else {
    doc.text(`Pay at School Accounts Counter or Online Portal: ${portalUrl}`, payTxtX, payBoxY + 21, {
      width: payTxtW,
      lineBreak: false,
    });
    doc.text("Reply on this WhatsApp with payment screenshot after UPI transfer.", payTxtX, payBoxY + 34, {
      width: payTxtW,
      lineBreak: false,
    });
  }

  // Parent Undertaking + Verify QR + Authority Signatory Footer
  const sigY = payBoxY + 66;
  drawBox(doc, 80, sigY + 4, 178, 44, { radius: 4, fill: "#f8fafc", stroke: "#cbd5e1", lineWidth: 0.6 });
  doc.fillColor("#475569").font("Helvetica-Bold").fontSize(6.8).text("PARENT / GUARDIAN UNDERTAKING", 86, sigY + 9, {
    width: 166,
    lineBreak: false,
  });
  doc.fillColor("#64748b").font("Helvetica").fontSize(6.5).text(
    "I acknowledge the due fee above and agree to clear dues before cutoff date.",
    86,
    sigY + 19,
    { width: 166 }
  );

  drawSignatureAndQrBlock(doc, {
    x: 20,
    y: sigY,
    w: pageWidth - 40,
    qrBuf: verifyQrBuf,
    qrLabel: "Verify Slip",
    sig,
  });

  doc.fillColor("#64748b").font("Helvetica").fontSize(6.8).text(
    "Official SCHOOL+ Fee Demand Slip | Digital QR Verification Enabled | Ignore if already paid.",
    20,
    pageHeight - 23,
    { width: pageWidth - 40, align: "center", lineBreak: false }
  );

  return pdfHandle.finalize();
}

async function generateFeeReceiptPdfBuffer(item, schoolVars = {}) {
  const kidItems = Array.isArray(item.children?.[0]?.feeItems)
    ? item.children[0].feeItems.filter((fi) => fi && (Number(fi.amount || 0) > 0 || Number(fi.due || 0) > 0 || Number(fi.paid || 0) > 0)).slice(0, 8)
    : [];

  const rowsCount = Math.max(1, kidItems.length);
  const pageWidth = 450;
  const pageHeight = Math.max(545, 455 + rowsCount * 20);

  const schoolName = toPdfSafeText(item.schoolName || schoolVars.schoolName, "Life Maker Public School");
  const schoolAddress = toPdfSafeText(item.schoolAddress || schoolVars.address, "");
  const schoolPhone = toPdfSafeText(item.schoolPhone || schoolVars.contact, "");
  const affiliation = toPdfSafeText(item.schoolAffiliation || schoolVars.affiliation, "");
  const portalUrl = toPdfSafeText(schoolVars.portalUrl || "https://lmps27.vercel.app", "https://lmps27.vercel.app");

  const isAdmissionReceipt =
    item.receiptCategory === "admission" ||
    /adm/i.test(String(item.receiptNo || "")) ||
    /admission/i.test(String(item.receiptTitle || ""));
  const bannerBadgeTitle = toPdfSafeText(
    item.receiptTitle,
    isAdmissionReceipt ? "OFFICIAL ADMISSION FEE RECEIPT" : "OFFICIAL MONTHLY FEE RECEIPT"
  );

  const paidNum = Math.max(0, Number(item.amount || 0));
  const remBal = Math.max(0, Number(item.balanceDue || 0));
  const recNo = toPdfSafeText(item.receiptNo, "RCP-OFFICIAL");
  const verifyUrl = `${portalUrl}/?verify=1&type=receipt&id=${encodeURIComponent(recNo)}&amt=${Math.round(paidNum)}`;

  const [logoBuf, verifyQrBuf, sig] = await Promise.all([
    fetchLogoBuffer(item.schoolLogoUrl || schoolVars.logoUrl, schoolVars),
    makeQrPngBuffer(verifyUrl, 120),
    resolveSignatoryForDoc("feeReceipt", item, schoolVars),
  ]);

  const doc = new PDFDocument({
    size: [pageWidth, pageHeight],
    margins: { top: 8, bottom: 8, left: 10, right: 10 },
    autoFirstPage: true,
  });
  const pdfHandle = setupPdfBuffer(doc);

  const headerBg = isAdmissionReceipt ? "#1e3a8a" : "#065f46";
  const badgeBg = isAdmissionReceipt ? "#fbbf24" : "#a7f3d0";
  const badgeText = isAdmissionReceipt ? "#0f172a" : "#064e3b";

  drawOuterPageFrame(doc, pageWidth, pageHeight, headerBg);

  let y = drawOfficialHeader(doc, pageWidth, {
    schoolName,
    schoolAddress,
    schoolPhone,
    affiliation,
    bannerTitle: bannerBadgeTitle,
    logoBuf,
    headerBg,
    subTextColor: isAdmissionReceipt ? "#dbeafe" : "#d1fae5",
    badgeBg,
    badgeTextColor: badgeText,
  });

  // Meta Box
  drawBox(doc, 20, y, pageWidth - 40, 44, {
    radius: 5,
    fill: "#f8fafc",
    stroke: "#cbd5e1",
  });
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8.8);
  doc.text(`Receipt No: ${recNo}`, 30, y + 7, { width: 215, lineBreak: false });
  doc.text(`Date: ${formatPdfDate(item.paidDate || item.createdAt)}`, pageWidth - 180, y + 7, {
    width: 150,
    align: "right",
    lineBreak: false,
  });
  doc.fillColor("#475569").font("Helvetica").fontSize(7.8);
  doc.text(
    isAdmissionReceipt
      ? `Category: ${toPdfSafeText(item.monthLabel || "Admission Fee")}`
      : `Fee Month: ${toPdfSafeText(item.monthLabel || item.month || "-")}`,
    30,
    y + 23,
    { width: 175, lineBreak: false }
  );
  const collectorStr = item.collectedByRole || item.collectedByName
    ? ` | By: ${toPdfSafeText(item.collectedByName || item.collectedByRole)}`
    : "";
  doc.text(
    `Mode: ${toPdfSafeText(item.paymentMode, "Verified")}${collectorStr} | Session: ${getAcademicSessionLabel()}`,
    pageWidth - 260,
    y + 23,
    { width: 230, align: "right", lineBreak: false }
  );
  y += 51;

  // Student Details Card
  drawBox(doc, 20, y, pageWidth - 40, 52, {
    radius: 5,
    fill: "#ffffff",
    stroke: "#cbd5e1",
  });
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(10.8).text(
    toPdfSafeText(item.studentName, "Student"),
    30,
    y + 8,
    { width: pageWidth - 60, lineBreak: false }
  );
  doc.fillColor("#334155").font("Helvetica").fontSize(8.2);
  doc.text(
    `Class: ${toPdfSafeText(item.className, "-")}   |   Roll No: ${toPdfSafeText(
      item.rollNo,
      "-"
    )}   |   Adm No: ${toPdfSafeText(item.admissionNo, "-")}`,
    30,
    y + 23,
    { width: pageWidth - 60, lineBreak: false }
  );
  doc.text(
    `Father / Guardian: ${toPdfSafeText(item.parentName, "Parent")}  ${
      item.phone10 ? `(+91 ${toPdfSafeText(item.phone10)})` : ""
    }`,
    30,
    y + 36,
    { width: pageWidth - 60, lineBreak: false }
  );
  y += 59;

  // 5-Column Particulars Table Header matching OfficialFeeReceiptModal
  drawBox(doc, 20, y, pageWidth - 40, 20, { fill: "#0f172a" });
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(7.8);
  doc.text("Sl.", 26, y + 6, { width: 20, lineBreak: false });
  doc.text("Payment Particulars / Fee Heads", 48, y + 6, { width: 175, lineBreak: false });
  doc.text("Due", 226, y + 6, { width: 60, align: "right", lineBreak: false });
  doc.text("Con", 290, y + 6, { width: 52, align: "right", lineBreak: false });
  doc.text("Paid", 346, y + 6, { width: 76, align: "right", lineBreak: false });
  y += 20;

  if (kidItems.length > 0) {
    kidItems.forEach((fi, idx) => {
      const rowPaid = Number(fi.paid ?? fi.amount ?? 0);
      const rowCon = Number(fi.con ?? 0);
      const rowDue = Number(fi.due ?? fi.amount ?? rowPaid + rowCon);
      drawBox(doc, 20, y, pageWidth - 40, 20, {
        fill: idx % 2 === 0 ? "#ffffff" : "#f8fafc",
        stroke: "#cbd5e1",
        lineWidth: 0.5,
      });
      doc.fillColor("#475569").font("Helvetica").fontSize(7.8).text(`${idx + 1}.`, 26, y + 6, {
        width: 20,
        lineBreak: false,
      });
      doc
        .fillColor("#1e293b")
        .font("Helvetica")
        .fontSize(8)
        .text(toPdfSafeText(fi.label || fi.name || "School Fee"), 48, y + 6, {
          width: 175,
          lineBreak: false,
        });
      doc.text(formatRs(rowDue), 226, y + 6, { width: 60, align: "right", lineBreak: false });
      doc.fillColor("#b45309").text(rowCon > 0 ? formatRs(rowCon) : "-", 290, y + 6, {
        width: 52,
        align: "right",
        lineBreak: false,
      });
      doc.font("Helvetica-Bold").fillColor("#065f46").text(formatRs(rowPaid), 346, y + 6, {
        width: 76,
        align: "right",
        lineBreak: false,
      });
      y += 20;
    });
  } else {
    drawBox(doc, 20, y, pageWidth - 40, 22, {
      fill: "#ffffff",
      stroke: "#cbd5e1",
      lineWidth: 0.5,
    });
    doc.fillColor("#475569").font("Helvetica").fontSize(8).text("1.", 26, y + 7, { width: 20, lineBreak: false });
    doc
      .fillColor("#1e293b")
      .font("Helvetica")
      .fontSize(8.2)
      .text(
        isAdmissionReceipt
          ? `Admission Fee Payment (${toPdfSafeText(item.monthLabel || "Admission Fee")})`
          : `School Fee Payment (${toPdfSafeText(item.monthLabel || item.month || "Monthly")})`,
        48,
        y + 7,
        { width: 175, lineBreak: false }
      );
    doc.text(formatRs(paidNum + remBal), 226, y + 7, { width: 60, align: "right", lineBreak: false });
    doc.text("-", 290, y + 7, { width: 52, align: "right", lineBreak: false });
    doc.font("Helvetica-Bold").fillColor("#065f46").text(formatRs(paidNum), 346, y + 7, {
      width: 76,
      align: "right",
      lineBreak: false,
    });
    y += 22;
  }

  y += 10;

  // Paid Total Highlight Box + Amount in Words
  drawBox(doc, 20, y, pageWidth - 40, 62, {
    radius: 5,
    fill: "#ecfdf5",
    stroke: "#34d399",
    lineWidth: 1,
  });
  doc.fillColor("#065f46").font("Helvetica-Bold").fontSize(11);
  doc.text("TOTAL AMOUNT RECEIVED:", 30, y + 8, { width: 230, lineBreak: false });
  doc.text(formatRs(paidNum), pageWidth - 165, y + 8, { width: 135, align: "right", lineBreak: false });
  doc.fillColor("#334155").font("Helvetica-Oblique").fontSize(7.6).text(
    `In Words: ${numberToWordsIn(paidNum)}`,
    30,
    y + 25,
    { width: pageWidth - 60, lineBreak: false }
  );
  doc.font("Helvetica-Bold").fontSize(8.4).fillColor(remBal > 0 ? "#b45309" : "#047857");
  doc.text(
    remBal > 0 ? `Remaining Balance Due: ${formatRs(remBal)}` : "Status: PAID IN FULL (Balance Due: Rs. 0)",
    30,
    y + 42,
    { width: pageWidth - 60, lineBreak: false }
  );

  // Verify QR Code + Role-Routed Signature Footer
  const sigY = pageHeight - 98;
  doc.fillColor("#334155").font("Helvetica").fontSize(7.4).text(
    "Thank you for your timely fee payment.\nFee once paid is non-refundable.",
    82,
    sigY + 14,
    { width: 175 }
  );
  drawSignatureAndQrBlock(doc, {
    x: 20,
    y: sigY,
    w: pageWidth - 40,
    qrBuf: verifyQrBuf,
    qrLabel: "Verify Receipt",
    sig,
  });

  drawBox(doc, 20, pageHeight - 32, pageWidth - 40, 16, {
    radius: 3,
    fill: "#f1f5f9",
  });
  doc.fillColor("#475569").font("Helvetica").fontSize(6.8).text(
    "Official SCHOOL+ Digital Receipt | Verified directly from School ERP Records.",
    24,
    pageHeight - 28,
    { width: pageWidth - 48, align: "center", lineBreak: false }
  );

  return pdfHandle.finalize();
}

async function generateStudentDocumentPdfBuffer(docType, student = {}, parentInfo = {}, schoolVars = {}) {
  const kind = String(docType || "id_card").toLowerCase();
  const schoolName = toPdfSafeText(schoolVars.schoolName, "Life Maker Public School");
  const schoolAddress = toPdfSafeText(schoolVars.address, "");
  const schoolPhone = toPdfSafeText(schoolVars.contact, "");
  const affiliation = toPdfSafeText(schoolVars.affiliation, "");
  const portalUrl = toPdfSafeText(schoolVars.portalUrl || "https://lmps27.vercel.app", "https://lmps27.vercel.app");

  const stuName = toPdfSafeText(student.name, "Student");
  const cls = toPdfSafeText(student.className, "-");
  const sec = toPdfSafeText(student.section, "");
  const classFull = sec ? `${cls} - ${sec}` : cls;
  const roll = toPdfSafeText(student.rollNo, "-");
  const admNo = toPdfSafeText(student.admissionNo, "-");
  const father = toPdfSafeText(student.fatherName || parentInfo.parentName, "Parent / Guardian");
  const mother = toPdfSafeText(student.motherName, "-");
  const dob = toPdfSafeText(student.dob, "-");
  const address = toPdfSafeText(student.address, "-");
  const phone10 = toPdfSafeText(parentInfo.phone10, "-");
  const blood = toPdfSafeText(student.bloodGroup, "-");
  const busInfo = toPdfSafeText(student.busInfo, "Self / Not Opted");
  const issuedDate = formatPdfDate(new Date().toISOString());

  const sigRouteKey =
    kind === "id_card"
      ? "idCard"
      : kind === "marksheet"
      ? "marksheet"
      : kind === "admit_card"
      ? "admitCard"
      : "bonafide";

  const verifyUrl = `${portalUrl}/?verify=1&type=${encodeURIComponent(kind)}&id=${encodeURIComponent(
    admNo !== "-" ? admNo : String(student.id || "STU")
  )}`;

  const [logoBuf, stuPhotoBuf, verifyQrBuf, mainSig] = await Promise.all([
    fetchLogoBuffer(schoolVars.logoUrl, schoolVars),
    fetchLogoBuffer(student.photoUrl, schoolVars),
    makeQrPngBuffer(verifyUrl, 120),
    resolveSignatoryForDoc(sigRouteKey, {}, schoolVars),
  ]);

  if (kind === "id_card") {
    const pageWidth = 390;
    const pageHeight = 545;
    const doc = new PDFDocument({
      size: [pageWidth, pageHeight],
      margins: { top: 8, bottom: 8, left: 10, right: 10 },
      autoFirstPage: true,
    });
    const pdfHandle = setupPdfBuffer(doc);

    drawOuterPageFrame(doc, pageWidth, pageHeight, "#1e3a8a");
    let y = drawOfficialHeader(doc, pageWidth, {
      schoolName,
      schoolAddress,
      schoolPhone,
      affiliation,
      bannerTitle: "OFFICIAL STUDENT IDENTITY CARD",
      logoBuf,
      headerBg: "#1e3a8a",
      subTextColor: "#dbeafe",
      badgeBg: "#fbbf24",
      badgeTextColor: "#0f172a",
    });

    const cardBoxH = 62;
    drawBox(doc, 20, y, pageWidth - 40, cardBoxH, {
      radius: 5,
      fill: "#eff6ff",
      stroke: "#93c5fd",
      lineWidth: 1,
    });
    if (stuPhotoBuf) {
      drawBox(doc, 26, y + 6, 44, 50, { radius: 4, fill: "#ffffff", stroke: "#1e3a8a", lineWidth: 0.9 });
      try {
        doc.image(stuPhotoBuf, 28, y + 8, { fit: [40, 46], align: "center", valign: "center" });
      } catch {}
    }
    const nameX = stuPhotoBuf ? 78 : 26;
    const nameW = stuPhotoBuf ? pageWidth - 104 : pageWidth - 52;
    const nameAlign = stuPhotoBuf ? "left" : "center";
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(12.5).text(stuName, nameX, y + 12, {
      width: nameW,
      align: nameAlign,
      lineBreak: false,
    });
    doc.fillColor("#1e3a8a").font("Helvetica-Bold").fontSize(8.6).text(
      `Class: ${classFull}   |   Roll No: ${roll}   |   Session: ${getAcademicSessionLabel()}`,
      nameX,
      y + 34,
      { width: nameW, align: nameAlign, lineBreak: false }
    );
    y += cardBoxH + 8;

    const rows = [
      ["Admission / Reg No", admNo],
      ["Father's Name", father],
      ["Mother's Name", mother],
      ["Date of Birth", dob],
      ["Registered Mobile", phone10 !== "-" ? `+91 ${phone10}` : "-"],
      ["Blood Group", blood],
      ["Bus / Transport", busInfo],
      ["Residential Address", address],
      ["Valid Session / Issued", `${getAcademicSessionLabel()} (Issued: ${issuedDate})`],
    ];
    rows.forEach(([label, val], idx) => {
      drawBox(doc, 20, y, pageWidth - 40, 24, {
        fill: idx % 2 === 0 ? "#ffffff" : "#f8fafc",
        stroke: "#cbd5e1",
        lineWidth: 0.5,
      });
      doc.fillColor("#475569").font("Helvetica-Bold").fontSize(7.8).text(label, 28, y + 7, {
        width: 118,
        lineBreak: false,
      });
      doc.fillColor("#0f172a").font("Helvetica").fontSize(8).text(String(val).slice(0, 40), 150, y + 7, {
        width: pageWidth - 178,
        lineBreak: false,
      });
      y += 24;
    });

    const sigY = pageHeight - 92;
    drawSignatureAndQrBlock(doc, {
      x: 20,
      y: sigY,
      w: pageWidth - 40,
      qrBuf: verifyQrBuf,
      qrLabel: "Verify ID",
      sig: mainSig,
    });

    doc.fillColor("#64748b").font("Helvetica").fontSize(6.8).text(
      "Official Digital Student ID Card | SCHOOL+ Verified Identity",
      20,
      pageHeight - 24,
      { width: pageWidth - 40, align: "center", lineBreak: false }
    );
    return pdfHandle.finalize();
  }

  if (kind === "marksheet") {
    const structuredList = Array.isArray(student.structuredExamResults) ? student.structuredExamResults : [];
    const latestExam = structuredList[0] || null;

    // Build subject rows from structuredExamResults OR parse fallback allExamResults strings
    let subjRows = [];
    let activeExamTitle = latestExam?.examName || "Annual Examination";
    let totalObt = Number(latestExam?.obtained || 0);
    let totalMax = Number(latestExam?.max || 0);

    if (latestExam && Array.isArray(latestExam.subjects) && latestExam.subjects.length > 0) {
      subjRows = latestExam.subjects.slice(0, 14).map((s) => {
        const mx = Number(s.maxMarks || 100);
        const ob = s.absent ? 0 : Number(s.marks || 0);
        const pct = mx > 0 ? Math.round((ob / mx) * 100) : 0;
        return {
          name: toPdfSafeText(s.name, "Subject"),
          max: mx,
          obtText: s.absent ? "AB" : String(ob),
          pctText: s.absent ? "-" : `${pct}%`,
          grade: s.absent ? "AB" : getGradeLabel(pct),
        };
      });
    } else if (Array.isArray(student.allExamResults) && student.allExamResults.length > 0) {
      // Fallback: render parsed exam lines cleanly into table rows
      const firstLine = String(student.allExamResults[0] || "");
      const mTitle = firstLine.match(/^([^:(\[]+)/);
      if (mTitle && mTitle[1]) activeExamTitle = mTitle[1].trim();
      const bracketMatch = firstLine.match(/\[([^\]]+)\]/);
      if (bracketMatch && bracketMatch[1]) {
        const parts = bracketMatch[1].split(",").map((p) => p.trim()).filter(Boolean);
        parts.slice(0, 12).forEach((p) => {
          const kv = p.match(/^(.+?):\s*(Absent|(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?))$/i);
          if (kv) {
            const isAb = /^absent$/i.test(kv[2]);
            const ob = isAb ? 0 : Number(kv[3] || 0);
            const mx = isAb ? 100 : Number(kv[4] || 100);
            if (!isAb) {
              totalObt += ob;
              totalMax += mx;
            }
            const pct = mx > 0 ? Math.round((ob / mx) * 100) : 0;
            subjRows.push({
              name: toPdfSafeText(kv[1], "Subject"),
              max: mx,
              obtText: isAb ? "AB" : String(ob),
              pctText: isAb ? "-" : `${pct}%`,
              grade: isAb ? "AB" : getGradeLabel(pct),
            });
          }
        });
      }
    }

    const rowCount = Math.max(1, subjRows.length);
    const pageWidth = 470;
    const pageHeight = Math.max(540, 385 + rowCount * 22);

    const examControllerSig = await resolveSignatoryForDoc("admitCard", {}, schoolVars);

    const doc = new PDFDocument({
      size: [pageWidth, pageHeight],
      margins: { top: 8, bottom: 8, left: 10, right: 10 },
      autoFirstPage: true,
    });
    const pdfHandle = setupPdfBuffer(doc);

    drawOuterPageFrame(doc, pageWidth, pageHeight, "#1e1b4b");
    let y = drawOfficialHeader(doc, pageWidth, {
      schoolName,
      schoolAddress,
      schoolPhone,
      affiliation,
      bannerTitle: `ACADEMIC TRANSCRIPT & PROGRESS REPORT (${getAcademicSessionLabel()})`,
      logoBuf,
      headerBg: "#1e1b4b",
      subTextColor: "#e0e7ff",
      badgeBg: "#fbbf24",
      badgeTextColor: "#0f172a",
    });

    // Student Dossier Card + Photo
    drawBox(doc, 20, y, pageWidth - 40, 64, {
      radius: 5,
      fill: "#f8fafc",
      stroke: "#cbd5e1",
    });
    if (stuPhotoBuf) {
      drawBox(doc, pageWidth - 76, y + 6, 46, 52, { radius: 4, fill: "#ffffff", stroke: "#312e81", lineWidth: 0.8 });
      try {
        doc.image(stuPhotoBuf, pageWidth - 74, y + 8, { fit: [42, 48], align: "center", valign: "center" });
      } catch {}
    }
    const infoW = stuPhotoBuf ? pageWidth - 115 : pageWidth - 60;
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text(stuName, 30, y + 7, {
      width: infoW,
      lineBreak: false,
    });
    doc.fillColor("#334155").font("Helvetica").fontSize(8.1);
    doc.text(`Class: ${classFull}   |   Roll No: ${roll}   |   Adm No: ${admNo}`, 30, y + 23, {
      width: infoW,
      lineBreak: false,
    });
    doc.text(`Father: ${father}   |   Mother: ${mother}`, 30, y + 36, {
      width: infoW,
      lineBreak: false,
    });
    doc.font("Helvetica-Bold").fillColor("#312e81").text(
      `Examination: ${toPdfSafeText(activeExamTitle, "Annual Examination")}`,
      30,
      y + 49,
      { width: infoW, lineBreak: false }
    );
    y += 72;

    // Subject Marks Table Header
    drawBox(doc, 20, y, pageWidth - 40, 22, { fill: "#0f172a" });
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8);
    doc.text("Sl.", 26, y + 7, { width: 22, lineBreak: false });
    doc.text("Subject / Book", 50, y + 7, { width: 175, lineBreak: false });
    doc.text("Max", 228, y + 7, { width: 48, align: "center", lineBreak: false });
    doc.text("Obtained", 280, y + 7, { width: 58, align: "center", lineBreak: false });
    doc.text("%", 342, y + 7, { width: 48, align: "center", lineBreak: false });
    doc.text("Grade", 394, y + 7, { width: 48, align: "center", lineBreak: false });
    y += 22;

    if (subjRows.length > 0) {
      subjRows.forEach((row, idx) => {
        drawBox(doc, 20, y, pageWidth - 40, 22, {
          fill: idx % 2 === 0 ? "#ffffff" : "#f8fafc",
          stroke: "#cbd5e1",
          lineWidth: 0.5,
        });
        doc.fillColor("#475569").font("Helvetica").fontSize(8).text(`${idx + 1}.`, 26, y + 7, {
          width: 22,
          lineBreak: false,
        });
        doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8.1).text(row.name, 50, y + 7, {
          width: 175,
          lineBreak: false,
        });
        doc.font("Helvetica").text(String(row.max), 228, y + 7, { width: 48, align: "center", lineBreak: false });
        doc.font("Helvetica-Bold").fillColor(row.obtText === "AB" ? "#dc2626" : "#0f172a").text(row.obtText, 280, y + 7, {
          width: 58,
          align: "center",
          lineBreak: false,
        });
        doc.text(row.pctText, 342, y + 7, { width: 48, align: "center", lineBreak: false });
        doc.fillColor("#1e3a8a").text(row.grade, 394, y + 7, { width: 48, align: "center", lineBreak: false });
        y += 22;
      });
    } else {
      drawBox(doc, 20, y, pageWidth - 40, 28, { fill: "#ffffff", stroke: "#cbd5e1" });
      doc.fillColor("#475569").font("Helvetica").fontSize(8.2).text(
        "Published examination marks details are available in SCHOOL+ Portal.",
        28,
        y + 9,
        { width: pageWidth - 56, align: "center" }
      );
      y += 28;
    }

    y += 10;
    const grandPct = totalMax > 0 ? Math.round((totalObt / totalMax) * 100) : 0;
    const grandGrade = totalMax > 0 ? getGradeLabel(grandPct) : "-";
    const passed = grandPct >= 33;

    // Result Summary Strip matching ExamResultsPanel
    drawBox(doc, 20, y, pageWidth - 40, 34, {
      radius: 5,
      fill: "#eef2ff",
      stroke: "#818cf8",
      lineWidth: 1,
    });
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8.6);
    doc.text(`Grand Total: ${totalObt} / ${totalMax}`, 30, y + 11, { width: 145, lineBreak: false });
    doc.text(`Percentage: ${grandPct}%`, 180, y + 11, { width: 95, lineBreak: false });
    doc.text(`Grade: ${grandGrade}`, 280, y + 11, { width: 65, lineBreak: false });
    doc.fillColor(passed ? "#15803d" : "#dc2626").text(`Result: ${passed ? "PASSED" : "NEEDS IMP."}`, 348, y + 11, {
      width: 92,
      align: "right",
      lineBreak: false,
    });

    const sigY = pageHeight - 98;
    drawSignatureAndQrBlock(doc, {
      x: 20,
      y: sigY,
      w: pageWidth - 40,
      qrBuf: verifyQrBuf,
      qrLabel: "Verify Result",
      sig: mainSig,
      secondSig: examControllerSig,
    });

    doc.fillColor("#64748b").font("Helvetica").fontSize(7).text(
      `Issued: ${issuedDate} | Official Digital Marksheet | SCHOOL+ Academic Records`,
      20,
      pageHeight - 25,
      { width: pageWidth - 40, align: "center", lineBreak: false }
    );
    return pdfHandle.finalize();
  }

  if (kind === "admit_card") {
    const ttRows = Array.isArray(student.admitScheduleRows) ? student.admitScheduleRows.slice(0, 12) : [];
    const examTitle = toPdfSafeText(student.admitCardExamName || "ANNUAL EXAMINATION", "ANNUAL EXAMINATION");
    const centerName = toPdfSafeText(student.admitCenterName || `${schoolName} Campus`, `${schoolName} Campus`);
    const scheduleFallback = toPdfSafeText(
      student.upcomingExamSchedule,
      "Carry this Admit Card & Student ID to Examination Hall."
    );

    const rowCount = Math.max(1, ttRows.length);
    const pageWidth = 470;
    const pageHeight = Math.max(540, 395 + rowCount * 22);

    const principalSig = await resolveSignatoryForDoc("admitCard", {}, schoolVars);

    const doc = new PDFDocument({
      size: [pageWidth, pageHeight],
      margins: { top: 8, bottom: 8, left: 10, right: 10 },
      autoFirstPage: true,
    });
    const pdfHandle = setupPdfBuffer(doc);

    drawOuterPageFrame(doc, pageWidth, pageHeight, "#0f766e");
    let y = drawOfficialHeader(doc, pageWidth, {
      schoolName,
      schoolAddress,
      schoolPhone,
      affiliation,
      bannerTitle: `OFFICIAL ADMIT CARD - ${examTitle.toUpperCase()} (${getAcademicSessionLabel()})`,
      logoBuf,
      headerBg: "#0f766e",
      subTextColor: "#ccfbf1",
      badgeBg: "#fef08a",
      badgeTextColor: "#134e4a",
    });

    // Candidate Box + Photo
    drawBox(doc, 20, y, pageWidth - 40, 74, {
      radius: 5,
      fill: "#ffffff",
      stroke: "#cbd5e1",
    });
    if (stuPhotoBuf) {
      drawBox(doc, pageWidth - 78, y + 8, 48, 56, { radius: 4, fill: "#ffffff", stroke: "#0f766e", lineWidth: 0.9 });
      try {
        doc.image(stuPhotoBuf, pageWidth - 76, y + 10, { fit: [44, 52], align: "center", valign: "center" });
      } catch {}
    }
    const admitTxtW = stuPhotoBuf ? pageWidth - 115 : pageWidth - 60;
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text(stuName, 30, y + 8, {
      width: admitTxtW,
      lineBreak: false,
    });
    doc.fillColor("#334155").font("Helvetica").fontSize(8.2);
    doc.text(`Class: ${classFull}   |   Roll No: ${roll}   |   Adm No: ${admNo}`, 30, y + 24, {
      width: admitTxtW,
      lineBreak: false,
    });
    doc.text(`Father: ${father}   |   DOB: ${dob}`, 30, y + 38, {
      width: admitTxtW,
      lineBreak: false,
    });
    doc.font("Helvetica-Bold").fillColor("#0f766e").text(`Exam Center: ${centerName}`, 30, y + 53, {
      width: admitTxtW,
      lineBreak: false,
    });
    y += 82;

    // Examination Timetable Table
    drawBox(doc, 20, y, pageWidth - 40, 22, { fill: "#134e4a" });
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(7.8);
    doc.text("Date", 28, y + 7, { width: 72, lineBreak: false });
    doc.text("Subject", 104, y + 7, { width: 155, lineBreak: false });
    doc.text("Timing", 262, y + 7, { width: 105, lineBreak: false });
    doc.text("Room / Sitting", 370, y + 7, { width: 74, align: "right", lineBreak: false });
    y += 22;

    if (ttRows.length > 0) {
      ttRows.forEach((row, idx) => {
        drawBox(doc, 20, y, pageWidth - 40, 22, {
          fill: idx % 2 === 0 ? "#ffffff" : "#f0fdfa",
          stroke: "#cbd5e1",
          lineWidth: 0.5,
        });
        doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(7.8).text(toPdfSafeText(row.date, "-"), 28, y + 7, {
          width: 72,
          lineBreak: false,
        });
        const subjTxt = row.secondSubject ? `${row.subject} / ${row.secondSubject}` : row.subject;
        doc.font("Helvetica-Bold").text(toPdfSafeText(subjTxt, "Subject"), 104, y + 7, {
          width: 155,
          lineBreak: false,
        });
        doc.font("Helvetica").fillColor("#334155").text(toPdfSafeText(row.time, "-"), 262, y + 7, {
          width: 105,
          lineBreak: false,
        });
        const sitRoom = [row.room, row.sitting ? `${row.sitting} Sit` : ""].filter(Boolean).join(" • ") || "-";
        doc.text(toPdfSafeText(sitRoom, "-"), 370, y + 7, {
          width: 74,
          align: "right",
          lineBreak: false,
        });
        y += 22;
      });
    } else {
      drawBox(doc, 20, y, pageWidth - 40, 38, { fill: "#f0fdfa", stroke: "#5eead4" });
      doc.fillColor("#0f172a").font("Helvetica").fontSize(8.2).text(scheduleFallback, 28, y + 9, {
        width: pageWidth - 56,
      });
      y += 38;
    }

    y += 10;
    drawBox(doc, 20, y, pageWidth - 40, 36, { radius: 4, fill: "#f8fafc", stroke: "#cbd5e1", lineWidth: 0.6 });
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(7.5).text("Important Exam Instructions:", 28, y + 5);
    doc.fillColor("#475569").font("Helvetica").fontSize(7).text(
      "1. Reach exam hall 20 minutes before commencement. 2. Carry this Admit Card & Student ID. Electronic gadgets strictly prohibited.",
      28,
      y + 16,
      { width: pageWidth - 56 }
    );

    const sigY = pageHeight - 98;
    drawSignatureAndQrBlock(doc, {
      x: 20,
      y: sigY,
      w: pageWidth - 40,
      qrBuf: verifyQrBuf,
      qrLabel: "Verify Admit",
      sig: principalSig,
    });

    doc.fillColor("#64748b").font("Helvetica").fontSize(7).text(
      `Issued: ${issuedDate} | Official Digital Admit Card | SCHOOL+ Verified`,
      20,
      pageHeight - 25,
      { width: pageWidth - 40, align: "center", lineBreak: false }
    );
    return pdfHandle.finalize();
  }

  // Default: BONAFIDE / STUDY CERTIFICATE
  const pageWidth = 480;
  const pageHeight = 475;
  const doc = new PDFDocument({
    size: [pageWidth, pageHeight],
    margins: { top: 8, bottom: 8, left: 10, right: 10 },
    autoFirstPage: true,
  });
  const pdfHandle = setupPdfBuffer(doc);

  drawOuterPageFrame(doc, pageWidth, pageHeight, "#1e293b");
  let y = drawOfficialHeader(doc, pageWidth, {
    schoolName,
    schoolAddress,
    schoolPhone,
    affiliation,
    bannerTitle: "BONAFIDE / STUDY CERTIFICATE",
    logoBuf,
    headerBg: "#1e293b",
    subTextColor: "#cbd5e1",
    badgeBg: "#fde68a",
    badgeTextColor: "#0f172a",
  });

  y += 4;
  doc.fillColor("#334155").font("Helvetica-Bold").fontSize(8.8).text(`Ref / Adm No: ${admNo}`, 24, y, {
    width: 220,
    lineBreak: false,
  });
  doc.text(`Issued Date: ${issuedDate}`, pageWidth - 190, y, { width: 166, align: "right", lineBreak: false });
  y += 22;

  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text("TO WHOMSOEVER IT MAY CONCERN", 24, y, {
    width: pageWidth - 48,
    align: "center",
    lineBreak: false,
  });
  y += 22;

  drawBox(doc, 24, y, pageWidth - 48, 138, {
    radius: 6,
    fill: "#f8fafc",
    stroke: "#cbd5e1",
  });
  doc.fillColor("#1e293b").font("Helvetica").fontSize(9.8).text(
    `This is to certify that ${stuName}, son/daughter of Mr. ${father} and Mrs. ${mother}, bearing Admission No. ${admNo}${
      roll !== "-" ? ` (Roll No. ${roll})` : ""
    }, is a bonafide regular student of Class ${classFull} for Academic Session ${getAcademicSessionLabel()} at ${schoolName}.`,
    36,
    y + 16,
    { width: pageWidth - 72, lineGap: 4 }
  );
  doc.fontSize(8.8).fillColor("#334155").text(
    `Date of Birth (as per school records): ${dob}\nResidential Address: ${address}`,
    36,
    y + 88,
    { width: pageWidth - 72, lineGap: 4 }
  );

  const sigY = pageHeight - 98;
  drawSignatureAndQrBlock(doc, {
    x: 24,
    y: sigY,
    w: pageWidth - 48,
    qrBuf: verifyQrBuf,
    qrLabel: "Verify Cert",
    sig: mainSig,
  });

  doc.fillColor("#64748b").font("Helvetica").fontSize(7).text(
    "Verified from Official SCHOOL+ Student Directory. For physical stamped copy, visit School Office.",
    24,
    pageHeight - 25,
    { width: pageWidth - 48, align: "center", lineBreak: false }
  );
  return pdfHandle.finalize();
}

async function generateWelcomeLetterPdfBuffer({
  slotId = 1,
  ownerName = "Nadim Sir",
  schoolVars = {},
  parentMatch = null,
  isRegisteredParent = false,
  skipAppDownloadPromo = false,
} = {}) {
  const pageWidth = 595.28; // A4 portrait width (pt)
  const pageHeight = 841.89; // A4 portrait height (pt)
  const doc = new PDFDocument({
    size: [pageWidth, pageHeight],
    margins: { top: 8, bottom: 8, left: 12, right: 12 },
    autoFirstPage: true,
  });
  const pdfHandle = setupPdfBuffer(doc);
  const { hasDeva, hasLatin } = registerDevanagariFonts(doc);
  const fReg = hasLatin ? "LatinReg" : "Helvetica";
  const fBold = hasLatin ? "LatinBold" : "Helvetica-Bold";

  const schoolName = toPdfSafeText(schoolVars.schoolName || "LIFE MAKER PUBLIC SCHOOL", "LIFE MAKER PUBLIC SCHOOL");
  const schoolAddress = toPdfSafeText(schoolVars.address || "Official Digital Campus", "Official Digital Campus");
  const schoolPhone = toPdfSafeText(schoolVars.contact || "", "");
  const cleanOwner = toPdfSafeText(ownerName || "Sir", "Sir");
  const rawDirName = String(schoolVars.directorName || "").trim();
  const rawPrinName = String(schoolVars.principalName || "").trim();
  const cleanDirInput = /^(director(?:\s*sir)?)$/i.test(rawDirName) ? "" : rawDirName;
  const cleanPrinInput = /^(principal(?:\s*sir)?)$/i.test(rawPrinName) ? "" : rawPrinName;
  const directorDisplay = toPdfSafeText(cleanDirInput || "Ehsan Sir", "Ehsan Sir");
  const principalDisplay = toPdfSafeText(cleanPrinInput || "Shahid Khan Sir", "Shahid Khan Sir");
  const appUrl = String(schoolVars.appDownloadUrl || schoolVars.portalUrl || "https://lmps27.vercel.app").trim();
  const parentName = isRegisteredParent && parentMatch?.parentName ? toPdfSafeText(parentMatch.parentName, "") : "";

  const [fetchedSchoolLogo, appQrBuf] = await Promise.all([
    fetchLogoBuffer(schoolVars.logoUrl || "/branding/lmps-default-logo.png", schoolVars),
    skipAppDownloadPromo ? Promise.resolve(null) : makeQrPngBuffer(appUrl, 130),
  ]);
  const schoolLogoBuf = fetchedSchoolLogo || loadLocalAssetBuffer("assets/school-logo.png");
  const schoolPlusLogoBuf =
    loadLocalAssetBuffer("assets/schoolplus-logo.png") ||
    (await fetchLogoBuffer("/branding/schoolplus-splash-logo.png", schoolVars));

  const cardX = 18;
  const cardW = pageWidth - 36; // 559.28 pt
  const topCardY = 14;
  const cardH = 388;
  const bottomCardY = 438;

  const drawScissorMark = (cx, cy) => {
    doc.save();
    doc.strokeColor("#475569").lineWidth(0.9);
    doc.circle(cx, cy - 3, 2.3).stroke();
    doc.circle(cx, cy + 3, 2.3).stroke();
    doc.moveTo(cx + 2, cy - 2).lineTo(cx + 10, cy + 3).stroke();
    doc.moveTo(cx + 2, cy + 2).lineTo(cx + 10, cy - 3).stroke();
    doc.restore();
  };

  const drawWelcomeFooter = (fy, isHindi) => {
    const fH = 56;
    drawBox(doc, cardX + 8, fy, cardW - 16, fH, {
      radius: 5,
      fill: "#f8fafc",
      stroke: "#cbd5e1",
      lineWidth: 0.7,
    });
    // Vertical dividers separating Left Management | Center Thanks | Right Developer+Logo
    doc.save();
    doc.strokeColor("#cbd5e1").lineWidth(0.6);
    doc.moveTo(cardX + 184, fy + 6).lineTo(cardX + 184, fy + fH - 6).stroke();
    doc.moveTo(cardX + 368, fy + 6).lineTo(cardX + 368, fy + fH - 6).stroke();
    doc.restore();

    // Left Side: Director & Principal
    if (isHindi && hasDeva) {
      drawMixedParagraph(doc, "**विद्यालय प्रबंधन (Management)**", cardX + 15, fy + 6, {
        width: 164,
        fontSize: 6.7,
        color: "#0f766e",
        hasDeva,
        hasLatin,
      });
      drawMixedParagraph(doc, `निदेशक (Director): **${directorDisplay}**`, cardX + 15, fy + 19, {
        width: 164,
        fontSize: 7.4,
        color: "#0f172a",
        hasDeva,
        hasLatin,
      });
      drawMixedParagraph(doc, `प्रधानाचार्य (Principal): **${principalDisplay}**`, cardX + 15, fy + 33, {
        width: 164,
        fontSize: 7.4,
        color: "#0f172a",
        hasDeva,
        hasLatin,
      });
    } else {
      doc.fillColor("#0f766e").font(fBold).fontSize(6.6).text("SCHOOL MANAGEMENT", cardX + 15, fy + 7, {
        width: 164,
        lineBreak: false,
      });
      drawMixedParagraph(doc, `Director: **${directorDisplay}**`, cardX + 15, fy + 20, {
        width: 164,
        fontSize: 7.8,
        color: "#0f172a",
        hasDeva: false,
        hasLatin,
      });
      drawMixedParagraph(doc, `Principal: **${principalDisplay}**`, cardX + 15, fy + 34, {
        width: 164,
        fontSize: 7.8,
        color: "#0f172a",
        hasDeva: false,
        hasLatin,
      });
    }

    // Center: Appreciation & Ecosystem
    if (isHindi && hasDeva) {
      drawMixedParagraph(doc, `**${schoolName}** से जुड़ने के लिए धन्यवाद!`, cardX + 190, fy + 12, {
        width: 172,
        fontSize: 7.3,
        color: "#0f172a",
        align: "center",
        hasDeva,
        hasLatin,
      });
      doc.fillColor("#64748b").font(fBold).fontSize(6.7).text(
        "Powered by NSTA AI | School+ Ecosystem",
        cardX + 190,
        fy + 33,
        { width: 172, align: "center", lineBreak: false }
      );
    } else {
      doc.fillColor("#0f172a").font(fBold).fontSize(7.4).text(
        `Thank you for being a part of\n${schoolName}!`,
        cardX + 190,
        fy + 10,
        { width: 172, align: "center", lineGap: 1.5 }
      );
      doc.fillColor("#64748b").font(fBold).fontSize(6.7).text(
        "Powered by NSTA AI | School+ Ecosystem",
        cardX + 190,
        fy + 37,
        { width: 172, align: "center", lineBreak: false }
      );
    }

    // Right Side: School+ App Logo + Developer NADIM ANWAR
    const rightStartX = cardX + 375;
    if (schoolPlusLogoBuf) {
      try {
        drawBox(doc, rightStartX, fy + 8, 40, 40, { radius: 6, fill: "#0f172a", stroke: "#d97706", lineWidth: 0.9 });
        doc.image(schoolPlusLogoBuf, rightStartX + 2, fy + 10, { fit: [36, 36], align: "center", valign: "center" });
      } catch {
        drawBox(doc, rightStartX, fy + 8, 40, 40, { radius: 6, fill: "#0f172a", stroke: "#d97706" });
        doc.fillColor("#fde68a").font(fBold).fontSize(8).text("S+", rightStartX, fy + 22, { width: 40, align: "center" });
      }
    }
    const devTextX = schoolPlusLogoBuf ? rightStartX + 46 : rightStartX + 4;
    const devTextW = cardX + cardW - 14 - devTextX;
    if (isHindi && hasDeva) {
      drawMixedParagraph(doc, "**ऐप व AI निर्माता (Developer)**", devTextX, fy + 9, {
        width: devTextW,
        fontSize: 6.4,
        color: "#b45309",
        hasDeva,
        hasLatin,
      });
    } else {
      doc.fillColor("#b45309").font(fBold).fontSize(6.3).text("DEVELOPED BY", devTextX, fy + 10, {
        width: devTextW,
        lineBreak: false,
      });
    }
    doc.fillColor("#0f172a").font(fBold).fontSize(9.2).text("NADIM ANWAR", devTextX, fy + 21, {
      width: devTextW,
      lineBreak: false,
    });
    doc.fillColor("#475569").font(fReg).fontSize(6.6).text("School+ App & NSTA AI", devTextX, fy + 34, {
      width: devTextW,
      lineBreak: false,
    });
  };

  // ==================== 1. TOP HALF: ENGLISH WELCOME LETTER ====================
  drawBox(doc, cardX, topCardY, cardW, cardH, { radius: 8, fill: "#ffffff", stroke: "#0f172a", lineWidth: 1.3 });
  drawBox(doc, cardX + 2, topCardY + 2, cardW - 4, 46, { radius: 6, fill: "#0f172a" });
  drawBox(doc, cardX + 2, topCardY + 46, cardW - 4, 2.5, { fill: "#d97706" });

  if (schoolLogoBuf) {
    try {
      drawBox(doc, cardX + 10, topCardY + 7, 36, 36, { radius: 6, fill: "#ffffff", stroke: "#fde68a", lineWidth: 0.8 });
      doc.image(schoolLogoBuf, cardX + 12, topCardY + 9, { fit: [32, 32], align: "center", valign: "center" });
    } catch {
      // skip if invalid logo
    }
  }
  const topTitleX = schoolLogoBuf ? cardX + 54 : cardX + 14;
  doc.fillColor("#fde68a").font(fBold).fontSize(10.6).text(
    `WELCOME LETTER FROM ${schoolName.toUpperCase()}`,
    topTitleX,
    topCardY + 10,
    { width: 390, lineBreak: false }
  );
  doc.fillColor("#e2e8f0").font(fReg).fontSize(7.4).text(
    `${schoolAddress}${schoolPhone ? `  |  Office: ${schoolPhone}` : ""}  |  WhatsApp Desk: ${cleanOwner}`,
    topTitleX,
    topCardY + 27,
    { width: 390, lineBreak: false }
  );
  drawBox(doc, cardX + cardW - 96, topCardY + 12, 86, 22, { radius: 4, fill: "#fef3c7", stroke: "#f59e0b", lineWidth: 0.6 });
  doc.fillColor("#92400e").font(fBold).fontSize(7.2).text("WELCOME TO 2027", cardX + cardW - 96, topCardY + 19, {
    width: 86,
    align: "center",
    lineBreak: false,
  });

  // Greeting & Announcement Box (English)
  const annY = topCardY + 54;
  drawBox(doc, cardX + 8, annY, cardW - 16, 56, { radius: 5, fill: "#fffbeb", stroke: "#f59e0b", lineWidth: 0.8 });
  drawMixedParagraph(
    doc,
    `**Good Morning${parentName ? `, ${parentName} Ji` : ""}! Welcome to ${schoolName}!**`,
    cardX + 16,
    annY + 6,
    { width: cardW - 32, fontSize: 8.3, color: "#0f172a", hasDeva: false, hasLatin }
  );
  drawMixedParagraph(
    doc,
    `**IMPORTANT ANNOUNCEMENT - 1 JANUARY 2027:** From **1 January 2027**, **NSTA AI** is officially available on this WhatsApp account! Whenever **${cleanOwner}** is unavailable, I will assist you instantly. You can get school-related information and services directly through this WhatsApp chat.`,
    cardX + 16,
    annY + 20,
    { width: cardW - 32, fontSize: 7.45, color: "#1e293b", lineGap: 1.5, hasDeva: false, hasLatin }
  );

  // Middle Columns (English)
  const midY = annY + 62;
  const midH = skipAppDownloadPromo ? 204 : 140;
  const leftW = 318;
  const rightX = cardX + 8 + leftW + 8;
  const rightW = cardW - 16 - leftW - 8;

  drawBox(doc, cardX + 8, midY, leftW, midH, { radius: 5, fill: "#f8fafc", stroke: "#cbd5e1", lineWidth: 0.7 });
  doc.fillColor("#0f172a").font(fBold).fontSize(8.2).text("What Can I Help You With?", cardX + 16, midY + 7);
  const enBullets = [
    "- New Admissions & Admission Enquiries",
    "- Monthly Fees & Automatic Fee Reminders",
    "- Instant Fee Slips & Payment Receipts (PDF)",
    "- Admit Cards & Student ID Cards (PDF)",
    "- Marksheet & Examination Results",
    "- Student Attendance & Homework Updates",
    "- School Bus Routes & Related Information",
  ];
  doc.fillColor("#334155").font(fReg).fontSize(skipAppDownloadPromo ? 8.1 : 7.35).text(
    enBullets.join("\n"),
    cardX + 16,
    midY + 21,
    { width: leftW - 16, lineGap: skipAppDownloadPromo ? 4.2 : 2.3 }
  );

  drawBox(doc, rightX, midY, rightW, midH, { radius: 5, fill: "#f0f9ff", stroke: "#7dd3fc", lineWidth: 0.7 });
  doc.fillColor("#0369a1").font(fBold).fontSize(8.1).text(`Talk Directly to ${cleanOwner}`, rightX + 10, midY + 7, {
    width: rightW - 20,
  });
  drawMixedParagraph(
    doc,
    `Simply type **"Sir se baat"** or **"Stop AI"** in this chat.\n\nAI replies will pause for **24 hours** so you can communicate directly with **${cleanOwner}**.\n\nTo activate AI again anytime, simply send **#on**.`,
    rightX + 10,
    midY + 23,
    { width: rightW - 20, fontSize: skipAppDownloadPromo ? 7.9 : 7.3, color: "#0f172a", lineGap: skipAppDownloadPromo ? 2.8 : 1.7, hasDeva: false, hasLatin }
  );
  doc.fillColor("#0369a1").font(fBold).fontSize(6.8).text(
    "Tip: Send 0 anytime for Quick Menu.",
    rightX + 10,
    midY + midH - 14,
    { width: rightW - 20, lineBreak: false }
  );

  if (!skipAppDownloadPromo) {
    const appBoxY = midY + midH + 6;
    drawBox(doc, cardX + 8, appBoxY, cardW - 16, 58, { radius: 5, fill: "#ecfdf5", stroke: "#34d399", lineWidth: 0.75 });
    const textW = appQrBuf ? cardW - 86 : cardW - 32;
    drawMixedParagraph(
      doc,
      `**Download the School+ App & Message Reading Facility:**`,
      cardX + 16,
      appBoxY + 6,
      { width: textW, fontSize: 7.7, color: "#065f46", hasDeva: false, hasLatin }
    );
    drawMixedParagraph(
      doc,
      `Trouble reading messages? **NSTA AI** reads messages aloud in the **School+** App! Create your account & link your child by scanning their **Student Digital ID Card QR code**.  Download: **${appUrl}**`,
      cardX + 16,
      appBoxY + 19,
      { width: textW, fontSize: 7.05, color: "#064e3b", lineGap: 1.4, hasDeva: false, hasLatin }
    );
    if (appQrBuf) {
      const qrX = cardX + cardW - 64;
      drawBox(doc, qrX, appBoxY + 4, 48, 50, { radius: 4, fill: "#ffffff", stroke: "#10b981", lineWidth: 0.6 });
      doc.image(appQrBuf, qrX + 4, appBoxY + 5, { width: 40, height: 40 });
      doc.fillColor("#065f46").font(fBold).fontSize(5.4).text("SCAN APP", qrX, appBoxY + 46, {
        width: 48,
        align: "center",
        lineBreak: false,
      });
    }
  }

  drawWelcomeFooter(topCardY + cardH - 62, false);

  // ==================== MIDDLE PAPER CUT LINE ====================
  const cutY = 420;
  drawScissorMark(20, cutY);
  doc.save();
  doc.strokeColor("#64748b").lineWidth(0.9).dash(5, { space: 4 });
  doc.moveTo(36, cutY).lineTo(pageWidth - 20, cutY).stroke();
  doc.undash();
  doc.restore();
  drawBox(doc, pageWidth / 2 - 82, cutY - 8, 164, 16, { radius: 4, fill: "#ffffff", stroke: "#94a3b8", lineWidth: 0.6 });
  if (hasDeva) {
    drawMixedParagraph(doc, "CUT HERE  |  **यहाँ से काटें**", pageWidth / 2 - 82, cutY - 4.5, {
      width: 164,
      fontSize: 7.1,
      color: "#334155",
      align: "center",
      hasDeva,
      hasLatin,
    });
  } else {
    doc.fillColor("#334155").font(fBold).fontSize(7.2).text("CUT HERE", pageWidth / 2 - 82, cutY - 4, {
      width: 164,
      align: "center",
      lineBreak: false,
    });
  }

  // ==================== 2. BOTTOM HALF: HINDI WELCOME LETTER ====================
  drawBox(doc, cardX, bottomCardY, cardW, cardH, { radius: 8, fill: "#ffffff", stroke: "#064e3b", lineWidth: 1.3 });
  drawBox(doc, cardX + 2, bottomCardY + 2, cardW - 4, 46, { radius: 6, fill: "#064e3b" });
  drawBox(doc, cardX + 2, bottomCardY + 46, cardW - 4, 2.5, { fill: "#d97706" });

  if (schoolLogoBuf) {
    try {
      drawBox(doc, cardX + 10, bottomCardY + 7, 36, 36, { radius: 6, fill: "#ffffff", stroke: "#fde68a", lineWidth: 0.8 });
      doc.image(schoolLogoBuf, cardX + 12, bottomCardY + 9, { fit: [32, 32], align: "center", valign: "center" });
    } catch {
      // skip if invalid logo
    }
  }
  const botTitleX = schoolLogoBuf ? cardX + 54 : cardX + 14;
  if (hasDeva) {
    drawMixedParagraph(
      doc,
      `**लाइफ मेकर पब्लिक स्कूल की ओर से स्वागत पत्र**`,
      botTitleX,
      bottomCardY + 8,
      { width: 390, fontSize: 10.6, color: "#fde68a", hasDeva, hasLatin }
    );
    drawMixedParagraph(
      doc,
      `${schoolName}  |  स्वागत है 2027  |  व्हाट्सएप डेस्क: **${cleanOwner}**`,
      botTitleX,
      bottomCardY + 26,
      { width: 390, fontSize: 7.4, color: "#d1fae5", hasDeva, hasLatin }
    );
  } else {
    doc.fillColor("#fde68a").font(fBold).fontSize(10.6).text(
      `WELCOME LETTER FROM ${schoolName.toUpperCase()}`,
      botTitleX,
      bottomCardY + 10,
      { width: 390, lineBreak: false }
    );
  }
  drawBox(doc, cardX + cardW - 96, bottomCardY + 12, 86, 22, { radius: 4, fill: "#fef3c7", stroke: "#f59e0b", lineWidth: 0.6 });
  doc.fillColor("#92400e").font(fBold).fontSize(7.2).text("WELCOME TO 2027", cardX + cardW - 96, bottomCardY + 19, {
    width: 86,
    align: "center",
    lineBreak: false,
  });

  // Greeting & Announcement Box (Hindi)
  const hAnnY = bottomCardY + 54;
  drawBox(doc, cardX + 8, hAnnY, cardW - 16, 58, { radius: 5, fill: "#fffbeb", stroke: "#f59e0b", lineWidth: 0.8 });
  if (hasDeva) {
    drawMixedParagraph(
      doc,
      `**सुप्रभात${parentName ? `, ${parentName} जी` : ""}! ${schoolName} में आपका हार्दिक स्वागत है!**`,
      cardX + 16,
      hAnnY + 5,
      { width: cardW - 32, fontSize: 8.1, color: "#0f172a", hasDeva, hasLatin }
    );
    drawMixedParagraph(
      doc,
      `**महत्वपूर्ण सूचना - 1 जनवरी 2027:** **1 जनवरी 2027** से इस व्हाट्सएप अकाउंट पर **NSTA AI** आधिकारिक रूप से उपलब्ध है! जब भी **${cleanOwner}** उपलब्ध नहीं होंगे, मैं तुरंत आपकी सहायता करूँगा। विद्यालय से जुड़ी सभी जानकारी एवं सेवाएँ आप सीधे इस व्हाट्सएप चैट से प्राप्त कर सकते हैं।`,
      cardX + 16,
      hAnnY + 19,
      { width: cardW - 32, fontSize: 7.25, color: "#1e293b", lineGap: 1.4, hasDeva, hasLatin }
    );
  }

  // Middle Columns (Hindi)
  const hMidY = hAnnY + 64;
  const hMidH = skipAppDownloadPromo ? 202 : 138;
  drawBox(doc, cardX + 8, hMidY, leftW, hMidH, { radius: 5, fill: "#f8fafc", stroke: "#cbd5e1", lineWidth: 0.7 });
  if (hasDeva) {
    drawMixedParagraph(doc, "**मैं आपकी क्या-क्या सहायता कर सकता हूँ?**", cardX + 16, hMidY + 6, {
      width: leftW - 16,
      fontSize: 8,
      color: "#064e3b",
      hasDeva,
      hasLatin,
    });
    const hiBullets = [
      "- नया प्रवेश (New Admission) एवं प्रवेश जानकारी",
      "- मासिक शुल्क (Monthly Fee) व शुल्क सूचना",
      "- तुरंत शुल्क पर्ची (Fee Slip) व भुगतान रसीद (PDF)",
      "- प्रवेश पत्र (Admit Card) व पहचान पत्र (ID Card PDF)",
      "- अंकपत्र (Marksheet) एवं परीक्षा परिणाम (Result)",
      "- छात्र उपस्थिति (Attendance) व गृहकार्य (Homework)",
      "- विद्यालय बस मार्ग (Bus Routes) एवं अन्य जानकारी",
    ];
    drawMixedParagraph(doc, hiBullets.join("\n"), cardX + 16, hMidY + 21, {
      width: leftW - 16,
      fontSize: skipAppDownloadPromo ? 7.6 : 7.05,
      color: "#334155",
      lineGap: skipAppDownloadPromo ? 3.5 : 1.75,
      hasDeva,
      hasLatin,
    });
  }

  drawBox(doc, rightX, hMidY, rightW, hMidH, { radius: 5, fill: "#f0f9ff", stroke: "#7dd3fc", lineWidth: 0.7 });
  if (hasDeva) {
    drawMixedParagraph(doc, `**सीधे ${cleanOwner} से बात करनी है?**`, rightX + 10, hMidY + 6, {
      width: rightW - 20,
      fontSize: 7.9,
      color: "#0369a1",
      hasDeva,
      hasLatin,
    });
    drawMixedParagraph(
      doc,
      `बस **"Sir se baat"** या **"Stop AI"** लिखकर भेजें।\n\nइस चैट में AI उत्तर **24 घंटे** के लिए रुक जाएगा ताकि आप सीधे **${cleanOwner}** से बात कर सकें।\n\nAI को कभी भी फिर से चालू करने के लिए **#on** भेजें।`,
      rightX + 10,
      hMidY + 22,
      { width: rightW - 20, fontSize: skipAppDownloadPromo ? 7.5 : 7, color: "#0f172a", lineGap: skipAppDownloadPromo ? 2.4 : 1.45, hasDeva, hasLatin }
    );
    drawMixedParagraph(doc, `मेनू के लिए चैट में **0** भेजें।`, rightX + 10, hMidY + hMidH - 15, {
      width: rightW - 20,
      fontSize: 6.7,
      color: "#0369a1",
      hasDeva,
      hasLatin,
    });
  }

  if (!skipAppDownloadPromo) {
    const hAppBoxY = hMidY + hMidH + 6;
    drawBox(doc, cardX + 8, hAppBoxY, cardW - 16, 58, { radius: 5, fill: "#ecfdf5", stroke: "#34d399", lineWidth: 0.75 });
    const textW = appQrBuf ? cardW - 86 : cardW - 32;
    if (hasDeva) {
      drawMixedParagraph(
        doc,
        `**School+ ऐप डाउनलोड और संदेश सुनने की सुविधा:**`,
        cardX + 16,
        hAppBoxY + 5,
        { width: textW, fontSize: 7.6, color: "#065f46", hasDeva, hasLatin }
      );
      drawMixedParagraph(
        doc,
        `संदेश पढ़ने में दिक्कत हो रही है? **School+** ऐप में **NSTA AI** संदेश पढ़कर सुनाता है! अपना खाता बनाएँ और छात्र के **डिजिटल ID कार्ड** का QR स्कैन करके बच्चे को जोड़ें।  लिंक: **${appUrl}**`,
        cardX + 16,
        hAppBoxY + 18,
        { width: textW, fontSize: 6.95, color: "#064e3b", lineGap: 1.3, hasDeva, hasLatin }
      );
    }
    if (appQrBuf) {
      const qrX = cardX + cardW - 64;
      drawBox(doc, qrX, hAppBoxY + 4, 48, 50, { radius: 4, fill: "#ffffff", stroke: "#10b981", lineWidth: 0.6 });
      doc.image(appQrBuf, qrX + 4, hAppBoxY + 5, { width: 40, height: 40 });
      doc.fillColor("#065f46").font(fBold).fontSize(5.4).text("SCAN APP", qrX, hAppBoxY + 46, {
        width: 48,
        align: "center",
        lineBreak: false,
      });
    }
  }

  drawWelcomeFooter(bottomCardY + cardH - 62, true);

  return pdfHandle.finalize();
}

module.exports = {
  generateFeeDemandPdfBuffer,
  generateFeeReceiptPdfBuffer,
  generateStudentDocumentPdfBuffer,
  generateWelcomeLetterPdfBuffer,
  toPdfSafeText,
};
