const PDFDocument = require("pdfkit");

const logoBufferCache = new Map(); // logoUrl -> { buf: Buffer | null, fetchedAt: number }
const LOGO_CACHE_TTL_MS = 60 * 60 * 1000;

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

function isSupportedRasterImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return false;
  // PNG: 89 50 4E 47
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  // JPEG: FF D8 FF
  const isJpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return isPng || isJpg;
}

async function fetchLogoBuffer(logoUrl) {
  const clean = String(logoUrl || "").trim();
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

  if (logoBufferCache.size > 24) {
    const firstKey = logoBufferCache.keys().next().value;
    if (firstKey) logoBufferCache.delete(firstKey);
  }
  logoBufferCache.set(clean, { buf: result, fetchedAt: Date.now() });
  return result;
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

  // Left School Logo / Emblem Badge
  const emblemX = headerLeft + 10;
  const emblemY = headerTop + 11;
  const emblemSize = 44;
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
      .text(initials, emblemX, emblemY + 15, {
        width: emblemSize,
        align: "center",
        lineBreak: false,
      });
  }

  // Right / Center Institutional Title Area
  const textX = emblemX + emblemSize + 10;
  const textW = headerW - (emblemSize + 28);
  const nameUpper = toPdfSafeText(schoolName, "School Name").toUpperCase();
  const titleFontSize = nameUpper.length > 30 ? 11 : nameUpper.length > 23 ? 12.5 : 14;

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
  const subLine = subParts.join(" | ").slice(0, 95);

  if (subLine) {
    doc
      .fillColor(subTextColor)
      .font("Helvetica")
      .fontSize(7.6)
      .text(subLine, textX, headerTop + 28, {
        width: textW,
        align: "center",
        lineBreak: false,
      });
  }

  // Document Title Pill / Strip
  const pillW = Math.min(textW - 8, headerW - 80);
  const pillX = textX + Math.max(0, (textW - pillW) / 2);
  drawBox(doc, pillX, headerTop + 48, pillW, 20, {
    radius: 4,
    fill: badgeBg,
  });
  doc
    .fillColor(badgeTextColor)
    .font("Helvetica-Bold")
    .fontSize(8.5)
    .text(toPdfSafeText(bannerTitle, "OFFICIAL DOCUMENT"), pillX + 4, headerTop + 54, {
      width: pillW - 8,
      align: "center",
      lineBreak: false,
    });

  return headerTop + headerH + 8;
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
            earlyDiscount: Number(item.earlyDiscount || 0),
            netPayableWithDiscount: Number(item.netPayableWithDiscount ?? item.balanceDue ?? 0),
            discountLabel: item.discountLabel || "",
            feeItems: Array.isArray(item.feeItems) ? item.feeItems : [],
          },
        ];

  const isFamily = kids.length > 1;
  const singleFeeRows = [];
  if (!isFamily) {
    const k0 = kids[0];
    if (Array.isArray(k0.feeItems) && k0.feeItems.length > 0) {
      k0.feeItems.slice(0, 7).forEach((fi) => {
        if (fi && Number(fi.amount || 0) > 0) {
          singleFeeRows.push([toPdfSafeText(fi.label || fi.name || "Fee Head"), formatRs(fi.amount)]);
        }
      });
    }
    if (singleFeeRows.length === 0) {
      singleFeeRows.push([
        `Current Month Fee (${toPdfSafeText(item.monthLabel || item.month, "Monthly")})`,
        formatRs(k0.monthlyAmount || k0.balanceDue),
      ]);
    }
    if (Number(k0.oldArrears || 0) > 0) {
      singleFeeRows.push(["Previous Pending Arrears", formatRs(k0.oldArrears)]);
    }
  }

  const pageWidth = 440;
  const listRowCount = isFamily ? kids.length : singleFeeRows.length;
  const rowUnitH = isFamily ? 30 : 20;
  const remarkH = item.customRemark ? 24 : 0;
  const baseBodyH = isFamily ? 335 : 378;
  const pageHeight = Math.max(540, baseBodyH + listRowCount * rowUnitH + remarkH);

  const logoBuf = await fetchLogoBuffer(item.schoolLogoUrl || schoolVars.logoUrl);

  const doc = new PDFDocument({
    size: [pageWidth, pageHeight],
    margins: { top: 8, bottom: 8, left: 10, right: 10 },
    autoFirstPage: true,
  });
  const pdfHandle = setupPdfBuffer(doc);

  const schoolName = toPdfSafeText(item.schoolName || schoolVars.schoolName, "Life Maker Public School");
  const schoolAddress = toPdfSafeText(item.schoolAddress || schoolVars.address, "");
  const schoolPhone = toPdfSafeText(item.schoolPhone || schoolVars.contact, "");
  const affiliation = toPdfSafeText(item.schoolAffiliation || schoolVars.affiliation, "");
  const upiId = toPdfSafeText(item.upiId || schoolVars.upiId || "", "");
  const portalUrl = toPdfSafeText(schoolVars.portalUrl || "https://lmps27.vercel.app", "");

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
    headerBg: "#1e3a8a",
    subTextColor: "#dbeafe",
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
    width: 210,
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
    pageWidth - 210,
    y + 21,
    { width: 180, align: "right", lineBreak: false }
  );
  y += 46;

  if (isFamily) {
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(9.5).text("Children Fee Breakdown:", 20, y, {
      lineBreak: false,
    });
    y += 14;

    drawBox(doc, 20, y, pageWidth - 40, 20, { fill: "#1e293b" });
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8);
    doc.text("Student & Class", 28, y + 6, { width: 175, lineBreak: false });
    doc.text("Monthly", 206, y + 6, { width: 58, align: "right", lineBreak: false });
    doc.text("Arrears", 268, y + 6, { width: 58, align: "right", lineBreak: false });
    doc.text("Total Due", 330, y + 6, { width: 82, align: "right", lineBreak: false });
    y += 20;

    kids.forEach((kid, idx) => {
      const rowH = 30;
      drawBox(doc, 20, y, pageWidth - 40, rowH, {
        fill: idx % 2 === 0 ? "#ffffff" : "#f8fafc",
        stroke: "#cbd5e1",
        lineWidth: 0.5,
      });
      doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8.5).text(
        `${idx + 1}. ${toPdfSafeText(kid.studentName, "Student")}`,
        28,
        y + 5,
        { width: 175, lineBreak: false }
      );
      doc.fillColor("#475569").font("Helvetica").fontSize(7.5).text(
        `${toPdfSafeText(kid.className, "")}${kid.rollNo ? ` | Roll: ${toPdfSafeText(kid.rollNo)}` : ""}${
          kid.admissionNo ? ` | Adm: ${toPdfSafeText(kid.admissionNo)}` : ""
        }`,
        28,
        y + 17,
        { width: 175, lineBreak: false }
      );
      doc.fillColor("#1e293b").font("Helvetica").fontSize(8.5);
      doc.text(formatRs(kid.monthlyAmount), 206, y + 10, { width: 58, align: "right", lineBreak: false });
      doc.text(formatRs(kid.oldArrears), 268, y + 10, { width: 58, align: "right", lineBreak: false });
      doc.font("Helvetica-Bold").fillColor("#be123c").text(formatRs(kid.balanceDue), 330, y + 10, {
        width: 82,
        align: "right",
        lineBreak: false,
      });
      y += rowH;
    });
    y += 10;
  } else {
    const kid = kids[0];
    drawBox(doc, 20, y, pageWidth - 40, 52, {
      radius: 5,
      fill: "#ffffff",
      stroke: "#cbd5e1",
    });
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(10.5).text(
      toPdfSafeText(kid.studentName, "Student"),
      30,
      y + 8,
      { width: pageWidth - 60, lineBreak: false }
    );
    doc.fillColor("#334155").font("Helvetica").fontSize(8.3);
    doc.text(
      `Class: ${toPdfSafeText(kid.className, "Class")}   |   Roll No: ${toPdfSafeText(
        kid.rollNo,
        "-"
      )}   |   Adm No: ${toPdfSafeText(kid.admissionNo, "-")}`,
      30,
      y + 24,
      { width: pageWidth - 60, lineBreak: false }
    );
    doc.text(`Registered Parent Mobile: ${item.phone10 ? `+91 ${toPdfSafeText(item.phone10)}` : "-"}`, 30, y + 37, {
      width: pageWidth - 60,
      lineBreak: false,
    });
    y += 60;

    drawBox(doc, 20, y, pageWidth - 40, 20, { fill: "#1e293b" });
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8.5);
    doc.text("Sl.", 28, y + 6, { width: 24, lineBreak: false });
    doc.text("Fee Particulars", 54, y + 6, { width: 250, lineBreak: false });
    doc.text("Due Amount", pageWidth - 115, y + 6, { width: 85, align: "right", lineBreak: false });
    y += 20;

    singleFeeRows.forEach(([label, val], idx) => {
      drawBox(doc, 20, y, pageWidth - 40, 20, {
        fill: idx % 2 === 0 ? "#ffffff" : "#f8fafc",
        stroke: "#cbd5e1",
        lineWidth: 0.5,
      });
      doc.fillColor("#475569").font("Helvetica").fontSize(8).text(`${idx + 1}.`, 28, y + 6, {
        width: 24,
        lineBreak: false,
      });
      doc.fillColor("#1e293b").font("Helvetica").fontSize(8.5).text(label, 54, y + 6, {
        width: 250,
        lineBreak: false,
      });
      doc.font("Helvetica-Bold").text(val, pageWidth - 115, y + 6, {
        width: 85,
        align: "right",
        lineBreak: false,
      });
      y += 20;
    });
    y += 10;
  }

  // Grand Total Payable Box
  const totalDue = Number(item.balanceDue || kids.reduce((s, k) => s + Number(k.balanceDue || 0), 0));
  const hasSiblingDiscAcc = Boolean(
    item.isSiblingDiscountAccount || kids.some((k) => Boolean(k && k.isSiblingDiscountAccount))
  );

  drawBox(doc, 20, y, pageWidth - 40, 32, {
    radius: 5,
    fill: "#fff1f2",
    stroke: "#fda4af",
    lineWidth: 1,
  });
  doc.fillColor("#9f1239").font("Helvetica-Bold").fontSize(10.5);
  doc.text(isFamily ? "TOTAL FAMILY BALANCE DUE (100%):" : "TOTAL BALANCE DUE (100%):", 30, y + 10, {
    width: 250,
    lineBreak: false,
  });
  doc.text(formatRs(totalDue), pageWidth - 155, y + 10, {
    width: 125,
    align: "right",
    lineBreak: false,
  });
  y += 40;

  if (hasSiblingDiscAcc) {
    drawBox(doc, 20, y, pageWidth - 40, 36, {
      radius: 5,
      fill: "#fffbeb",
      stroke: "#f59e0b",
    });
    doc.fillColor("#92400e").font("Helvetica-Bold").fontSize(8).text("Sibling Concession Cutoff Notice (Only Till 5th):", 28, y + 6);
    doc.font("Helvetica").fontSize(7.6).text(
      "Sibling concession applies ONLY if paid on or before the 5th of the month. After the 5th, NO discount applies and full 100% slip fee is payable.",
      28,
      y + 17,
      { width: pageWidth - 56 }
    );
    y += 44;
  } else {
    const slabs = Array.isArray(item.discountSlabs) ? item.discountSlabs : [];
    const slabText =
      slabs.length > 0
        ? slabs
            .map((s) => `By Day ${s.uptoDay}: ${s.discountType === "fixed" ? `Rs.${s.discountValue}` : `${s.discountValue}%`} OFF`)
            .join(" | ")
        : "Pay by 10th of the month to get 5% discount";
    drawBox(doc, 20, y, pageWidth - 40, 34, {
      radius: 5,
      fill: "#ecfdf5",
      stroke: "#6ee7b7",
    });
    doc.fillColor("#065f46").font("Helvetica-Bold").fontSize(8).text("Early Payment Discount Offer:", 28, y + 6);
    doc.font("Helvetica").fontSize(7.6).text(`${slabText}. After due date, full 100% slip balance applies.`, 28, y + 17, {
      width: pageWidth - 56,
    });
    y += 42;
  }

  if (item.customRemark) {
    doc.fillColor("#334155").font("Helvetica-Oblique").fontSize(8).text(
      `Note: ${toPdfSafeText(item.customRemark)}`,
      20,
      y,
      { width: pageWidth - 40 }
    );
    y += 22;
  }

  // Payment Instructions Footer Box
  const payY = Math.max(y, pageHeight - 92);
  drawBox(doc, 20, payY, pageWidth - 40, 52, {
    radius: 5,
    fill: "#eff6ff",
    stroke: "#93c5fd",
  });
  doc.fillColor("#1e3a8a").font("Helvetica-Bold").fontSize(8.5).text("HOW TO PAY ONLINE / ACCOUNTS COUNTER:", 28, payY + 7);
  doc.fillColor("#1e293b").font("Helvetica").fontSize(7.8);
  if (upiId) {
    doc.text(`1. Pay via PhonePe / GPay / Paytm to Official UPI ID: ${upiId}`, 28, payY + 20, {
      width: pageWidth - 56,
      lineBreak: false,
    });
    doc.text("2. Send payment screenshot on this WhatsApp chat for instant verification & official receipt.", 28, payY + 33, {
      width: pageWidth - 56,
      lineBreak: false,
    });
  } else {
    doc.text(`Pay at School Accounts Counter or Online Portal: ${portalUrl}`, 28, payY + 20, {
      width: pageWidth - 56,
      lineBreak: false,
    });
    doc.text("Reply on this WhatsApp with payment screenshot after UPI transfer for instant receipt.", 28, payY + 33, {
      width: pageWidth - 56,
      lineBreak: false,
    });
  }

  doc.fillColor("#64748b").font("Helvetica").fontSize(7).text(
    "Automated Official SCHOOL+ Demand Slip | Digital Verification Enabled | If already paid, ignore.",
    20,
    pageHeight - 27,
    { width: pageWidth - 40, align: "center", lineBreak: false }
  );

  return pdfHandle.finalize();
}

async function generateFeeReceiptPdfBuffer(item, schoolVars = {}) {
  const kidItems = Array.isArray(item.children?.[0]?.feeItems)
    ? item.children[0].feeItems.filter((fi) => fi && Number(fi.amount || 0) > 0).slice(0, 7)
    : [];

  const rowsCount = Math.max(1, kidItems.length);
  const pageWidth = 440;
  const pageHeight = Math.max(490, 412 + rowsCount * 20);

  const logoBuf = await fetchLogoBuffer(item.schoolLogoUrl || schoolVars.logoUrl);

  const doc = new PDFDocument({
    size: [pageWidth, pageHeight],
    margins: { top: 8, bottom: 8, left: 10, right: 10 },
    autoFirstPage: true,
  });
  const pdfHandle = setupPdfBuffer(doc);

  const schoolName = toPdfSafeText(item.schoolName || schoolVars.schoolName, "Life Maker Public School");
  const schoolAddress = toPdfSafeText(item.schoolAddress || schoolVars.address, "");
  const schoolPhone = toPdfSafeText(item.schoolPhone || schoolVars.contact, "");
  const affiliation = toPdfSafeText(item.schoolAffiliation || schoolVars.affiliation, "");
  const principalName = toPdfSafeText(schoolVars.principalName, "Principal / Authorized Signatory");

  const isAdmissionReceipt =
    item.receiptCategory === "admission" ||
    /adm/i.test(String(item.receiptNo || "")) ||
    /admission/i.test(String(item.receiptTitle || ""));
  const bannerBadgeTitle = toPdfSafeText(
    item.receiptTitle,
    isAdmissionReceipt ? "OFFICIAL ADMISSION FEE RECEIPT" : "OFFICIAL MONTHLY FEE RECEIPT"
  );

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
  drawBox(doc, 20, y, pageWidth - 40, 42, {
    radius: 5,
    fill: "#f8fafc",
    stroke: "#cbd5e1",
  });
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8.8);
  doc.text(`Receipt No: ${toPdfSafeText(item.receiptNo, "RCP-OFFICIAL")}`, 30, y + 7, {
    width: 215,
    lineBreak: false,
  });
  doc.text(`Date: ${formatPdfDate(item.paidDate || item.createdAt)}`, pageWidth - 175, y + 7, {
    width: 145,
    align: "right",
    lineBreak: false,
  });
  doc.fillColor("#475569").font("Helvetica").fontSize(8);
  doc.text(
    isAdmissionReceipt
      ? `Category: ${toPdfSafeText(item.monthLabel || "Admission Fee")}`
      : `Fee Month: ${toPdfSafeText(item.monthLabel || item.month || "-")}`,
    30,
    y + 23,
    { width: 175, lineBreak: false }
  );
  doc.text(
    `Mode: ${toPdfSafeText(item.paymentMode, "Verified")}  |  Session: ${getAcademicSessionLabel()}`,
    pageWidth - 230,
    y + 23,
    { width: 200, align: "right", lineBreak: false }
  );
  y += 50;

  // Student Details Card
  drawBox(doc, 20, y, pageWidth - 40, 54, {
    radius: 5,
    fill: "#ffffff",
    stroke: "#cbd5e1",
  });
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text(
    toPdfSafeText(item.studentName, "Student"),
    30,
    y + 8,
    { width: pageWidth - 60, lineBreak: false }
  );
  doc.fillColor("#334155").font("Helvetica").fontSize(8.3);
  doc.text(
    `Class: ${toPdfSafeText(item.className, "-")}   |   Roll No: ${toPdfSafeText(
      item.rollNo,
      "-"
    )}   |   Adm No: ${toPdfSafeText(item.admissionNo, "-")}`,
    30,
    y + 24,
    { width: pageWidth - 60, lineBreak: false }
  );
  doc.text(
    `Father / Guardian: ${toPdfSafeText(item.parentName, "Parent")}  ${
      item.phone10 ? `(+91 ${toPdfSafeText(item.phone10)})` : ""
    }`,
    30,
    y + 38,
    { width: pageWidth - 60, lineBreak: false }
  );
  y += 62;

  // Particulars Table Header
  drawBox(doc, 20, y, pageWidth - 40, 20, { fill: "#0f172a" });
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8.2);
  doc.text("Sl.", 28, y + 6, { width: 22, lineBreak: false });
  doc.text("Payment Particulars / Fee Heads", 52, y + 6, { width: 220, lineBreak: false });
  doc.text("Due", 275, y + 6, { width: 65, align: "right", lineBreak: false });
  doc.text("Paid", 345, y + 6, { width: 65, align: "right", lineBreak: false });
  y += 20;

  const paidNum = Math.max(0, Number(item.amount || 0));
  const remBal = Math.max(0, Number(item.balanceDue || 0));

  if (kidItems.length > 0) {
    kidItems.forEach((fi, idx) => {
      const rowPaid = Number(fi.paid ?? fi.amount ?? 0);
      const rowDue = Number(fi.due ?? fi.amount ?? rowPaid);
      drawBox(doc, 20, y, pageWidth - 40, 20, {
        fill: idx % 2 === 0 ? "#ffffff" : "#f8fafc",
        stroke: "#cbd5e1",
        lineWidth: 0.5,
      });
      doc.fillColor("#475569").font("Helvetica").fontSize(8).text(`${idx + 1}.`, 28, y + 6, {
        width: 22,
        lineBreak: false,
      });
      doc
        .fillColor("#1e293b")
        .font("Helvetica")
        .fontSize(8.3)
        .text(toPdfSafeText(fi.label || fi.name || "School Fee"), 52, y + 6, {
          width: 220,
          lineBreak: false,
        });
      doc.text(formatRs(rowDue), 275, y + 6, { width: 65, align: "right", lineBreak: false });
      doc.font("Helvetica-Bold").fillColor("#065f46").text(formatRs(rowPaid), 345, y + 6, {
        width: 65,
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
    doc.fillColor("#475569").font("Helvetica").fontSize(8).text("1.", 28, y + 7, { width: 22, lineBreak: false });
    doc
      .fillColor("#1e293b")
      .font("Helvetica")
      .fontSize(8.5)
      .text(
        isAdmissionReceipt
          ? `Admission Fee Payment (${toPdfSafeText(item.monthLabel || "Admission Fee")})`
          : `School Fee Payment (${toPdfSafeText(item.monthLabel || item.month || "Monthly")})`,
        52,
        y + 7,
        { width: 220, lineBreak: false }
      );
    doc.text(formatRs(paidNum + remBal), 275, y + 7, { width: 65, align: "right", lineBreak: false });
    doc.font("Helvetica-Bold").fillColor("#065f46").text(formatRs(paidNum), 345, y + 7, {
      width: 65,
      align: "right",
      lineBreak: false,
    });
    y += 22;
  }

  y += 10;

  // Paid Total Highlight Box
  drawBox(doc, 20, y, pageWidth - 40, 52, {
    radius: 5,
    fill: "#ecfdf5",
    stroke: "#34d399",
    lineWidth: 1,
  });
  doc.fillColor("#065f46").font("Helvetica-Bold").fontSize(11.5);
  doc.text("TOTAL AMOUNT RECEIVED:", 30, y + 9, { width: 230, lineBreak: false });
  doc.text(formatRs(paidNum), pageWidth - 165, y + 9, { width: 135, align: "right", lineBreak: false });
  doc.fontSize(8.8).fillColor(remBal > 0 ? "#b45309" : "#047857");
  doc.text(
    remBal > 0 ? `Remaining Balance Due: ${formatRs(remBal)}` : "Status: PAID IN FULL (Balance Due: Rs. 0)",
    30,
    y + 31,
    { width: pageWidth - 60, lineBreak: false }
  );

  // Signature & Footer
  const sigImgBuf = await fetchLogoBuffer(item.principalSignatureUrl || schoolVars.principalSignatureUrl);
  const sigY = pageHeight - 64;
  doc.fillColor("#334155").font("Helvetica").fontSize(7.5).text(
    "Thank you for your timely fee payment.",
    20,
    sigY + 4,
    { width: 210, lineBreak: false }
  );
  if (sigImgBuf) {
    try {
      doc.image(sigImgBuf, pageWidth - 115, sigY - 20, { fit: [88, 22], align: "right" });
    } catch {}
  }
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8).text(
    principalName,
    pageWidth - 200,
    sigY + 3,
    { width: 178, align: "right", lineBreak: false }
  );
  doc.fillColor("#64748b").font("Helvetica").fontSize(7).text(
    "Authorized Signatory (Digitally Verified)",
    pageWidth - 200,
    sigY + 14,
    { width: 178, align: "right", lineBreak: false }
  );

  drawBox(doc, 20, pageHeight - 36, pageWidth - 40, 18, {
    radius: 3,
    fill: "#f1f5f9",
  });
  doc.fillColor("#475569").font("Helvetica").fontSize(7).text(
    "Official SCHOOL+ Digital Receipt | Verified directly from School ERP Records.",
    24,
    pageHeight - 31,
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
  const principalName = toPdfSafeText(schoolVars.principalName, "Principal / Authorized Signatory");
  const portalUrl = toPdfSafeText(schoolVars.portalUrl || "https://lmps27.vercel.app", "");
  const [logoBuf, sigImgBuf, stuPhotoBuf] = await Promise.all([
    fetchLogoBuffer(schoolVars.logoUrl),
    fetchLogoBuffer(schoolVars.principalSignatureUrl),
    fetchLogoBuffer(student.photoUrl),
  ]);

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

  if (kind === "id_card") {
    const pageWidth = 380;
    const pageHeight = 505;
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

    const cardBoxH = 58;
    drawBox(doc, 20, y, pageWidth - 40, cardBoxH, {
      radius: 5,
      fill: "#eff6ff",
      stroke: "#93c5fd",
      lineWidth: 1,
    });
    if (stuPhotoBuf) {
      drawBox(doc, 26, y + 6, 42, 46, { radius: 4, fill: "#ffffff", stroke: "#1e3a8a", lineWidth: 0.8 });
      try {
        doc.image(stuPhotoBuf, 28, y + 8, { fit: [38, 42], align: "center", valign: "center" });
      } catch {}
    }
    const nameX = stuPhotoBuf ? 74 : 26;
    const nameW = stuPhotoBuf ? pageWidth - 100 : pageWidth - 52;
    const nameAlign = stuPhotoBuf ? "left" : "center";
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(12.5).text(stuName, nameX, y + 11, {
      width: nameW,
      align: nameAlign,
      lineBreak: false,
    });
    doc.fillColor("#1e3a8a").font("Helvetica-Bold").fontSize(8.8).text(
      `Class: ${classFull}   |   Roll No: ${roll}   |   Session: ${getAcademicSessionLabel()}`,
      nameX,
      y + 33,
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
      doc.fillColor("#475569").font("Helvetica-Bold").fontSize(8).text(label, 28, y + 7, {
        width: 118,
        lineBreak: false,
      });
      doc.fillColor("#0f172a").font("Helvetica").fontSize(8.2).text(String(val).slice(0, 40), 150, y + 7, {
        width: pageWidth - 178,
        lineBreak: false,
      });
      y += 24;
    });

    const sigY = pageHeight - 56;
    if (sigImgBuf) {
      try {
        doc.image(sigImgBuf, pageWidth - 108, sigY - 20, { fit: [82, 20], align: "right" });
      } catch {}
    }
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8).text(principalName, pageWidth - 190, sigY + 2, {
      width: 168,
      align: "right",
      lineBreak: false,
    });
    doc.fillColor("#64748b").font("Helvetica").fontSize(7).text(
      "Official Digital Student ID Card (SCHOOL+ Verified)",
      20,
      pageHeight - 28,
      { width: pageWidth - 40, align: "center", lineBreak: false }
    );
    return pdfHandle.finalize();
  }

  if (kind === "marksheet") {
    const examList =
      Array.isArray(student.allExamResults) && student.allExamResults.length > 0
        ? student.allExamResults.slice(0, 8)
        : student.latestExamResult
        ? [student.latestExamResult]
        : ["No exam marks synced yet. Please check SCHOOL+ App or School Office."];

    const pageWidth = 460;
    // Pre-calculate exact dynamic row heights so long marks summaries never clip or spill
    const measureDoc = new PDFDocument({ size: [pageWidth, 600], margins: { top: 8, bottom: 8, left: 10, right: 10 } });
    measureDoc.font("Helvetica").fontSize(8.5);
    const rowHeights = examList.map((line) => {
      const safe = toPdfSafeText(line);
      const h = measureDoc.heightOfString(safe, { width: pageWidth - 68 });
      return Math.max(26, Math.ceil(h) + 14);
    });
    measureDoc.end();

    const totalRowsH = rowHeights.reduce((a, b) => a + b, 0);
    const pageHeight = Math.max(460, 278 + totalRowsH);

    const doc = new PDFDocument({
      size: [pageWidth, pageHeight],
      margins: { top: 8, bottom: 8, left: 10, right: 10 },
      autoFirstPage: true,
    });
    const pdfHandle = setupPdfBuffer(doc);

    drawOuterPageFrame(doc, pageWidth, pageHeight, "#312e81");
    let y = drawOfficialHeader(doc, pageWidth, {
      schoolName,
      schoolAddress,
      schoolPhone,
      affiliation,
      bannerTitle: `EXAM PROGRESS REPORT / MARKSHEET (${getAcademicSessionLabel()})`,
      logoBuf,
      headerBg: "#312e81",
      subTextColor: "#e0e7ff",
      badgeBg: "#fde68a",
      badgeTextColor: "#1e1b4b",
    });

    drawBox(doc, 20, y, pageWidth - 40, 56, {
      radius: 5,
      fill: "#f8fafc",
      stroke: "#cbd5e1",
    });
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text(stuName, 30, y + 8, {
      width: pageWidth - 60,
      lineBreak: false,
    });
    doc.fillColor("#334155").font("Helvetica").fontSize(8.3);
    doc.text(`Class: ${classFull}   |   Roll No: ${roll}   |   Adm No: ${admNo}`, 30, y + 25, {
      width: pageWidth - 60,
      lineBreak: false,
    });
    doc.text(
      `Father: ${father}   |   Class Teacher: ${toPdfSafeText(student.classTeacherName, "-")}`,
      30,
      y + 39,
      { width: pageWidth - 60, lineBreak: false }
    );
    y += 66;

    drawBox(doc, 20, y, pageWidth - 40, 22, { fill: "#1e293b" });
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8.5).text(
      "Examination Results & Subject-Wise Performance",
      30,
      y + 7,
      { width: pageWidth - 60, lineBreak: false }
    );
    y += 22;

    examList.forEach((line, idx) => {
      const rh = rowHeights[idx] || 28;
      drawBox(doc, 20, y, pageWidth - 40, rh, {
        fill: idx % 2 === 0 ? "#ffffff" : "#f8fafc",
        stroke: "#cbd5e1",
        lineWidth: 0.5,
      });
      doc.fillColor("#0f172a").font("Helvetica").fontSize(8.5).text(toPdfSafeText(line), 30, y + 7, {
        width: pageWidth - 68,
      });
      y += rh;
    });

    const sigY = pageHeight - 56;
    doc.fillColor("#334155").font("Helvetica").fontSize(7.8).text(
      `Class Teacher: ${toPdfSafeText(student.classTeacherName, "Assigned Teacher")}`,
      24,
      sigY + 2,
      { width: 200, lineBreak: false }
    );
    if (sigImgBuf) {
      try {
        doc.image(sigImgBuf, pageWidth - 115, sigY - 20, { fit: [88, 20], align: "right" });
      } catch {}
    }
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8).text(principalName, pageWidth - 210, sigY + 2, {
      width: 186,
      align: "right",
      lineBreak: false,
    });

    doc.fillColor("#64748b").font("Helvetica").fontSize(7.2).text(
      `Generated: ${issuedDate} | Official Digital Marksheet Summary (SCHOOL+ Verified)`,
      20,
      pageHeight - 29,
      { width: pageWidth - 40, align: "center", lineBreak: false }
    );
    return pdfHandle.finalize();
  }

  if (kind === "admit_card") {
    const scheduleText = toPdfSafeText(
      student.upcomingExamSchedule,
      "Upcoming exam timetable will be updated by School Office. Please carry this Admit Card and School ID on exam days."
    );
    const pageWidth = 460;
    const measureDoc = new PDFDocument({ size: [pageWidth, 600], margins: { top: 8, bottom: 8, left: 10, right: 10 } });
    measureDoc.font("Helvetica").fontSize(8.5);
    const schedTextH = measureDoc.heightOfString(scheduleText, { width: pageWidth - 64 });
    measureDoc.end();
    const schedBoxH = Math.max(92, Math.ceil(schedTextH) + 42);
    const pageHeight = Math.max(470, 326 + schedBoxH);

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
      bannerTitle: `OFFICIAL EXAMINATION ADMIT CARD (${getAcademicSessionLabel()})`,
      logoBuf,
      headerBg: "#0f766e",
      subTextColor: "#ccfbf1",
      badgeBg: "#fef08a",
      badgeTextColor: "#134e4a",
    });

    drawBox(doc, 20, y, pageWidth - 40, 74, {
      radius: 5,
      fill: "#ffffff",
      stroke: "#cbd5e1",
    });
    if (stuPhotoBuf) {
      drawBox(doc, pageWidth - 78, y + 8, 48, 56, { radius: 4, fill: "#ffffff", stroke: "#0f766e", lineWidth: 0.8 });
      try {
        doc.image(stuPhotoBuf, pageWidth - 76, y + 10, { fit: [44, 52], align: "center", valign: "center" });
      } catch {}
    }
    const admitTxtW = stuPhotoBuf ? pageWidth - 115 : pageWidth - 60;
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text(stuName, 30, y + 9, {
      width: admitTxtW,
      lineBreak: false,
    });
    doc.fillColor("#334155").font("Helvetica").fontSize(8.5);
    doc.text(`Class: ${classFull}   |   Roll No: ${roll}`, 30, y + 26, { width: admitTxtW, lineBreak: false });
    doc.text(`Admission No: ${admNo}   |   Date of Birth: ${dob}`, 30, y + 41, {
      width: admitTxtW,
      lineBreak: false,
    });
    doc.text(`Father's Name: ${father}`, 30, y + 56, { width: admitTxtW, lineBreak: false });
    y += 84;

    drawBox(doc, 20, y, pageWidth - 40, schedBoxH, {
      radius: 5,
      fill: "#f0fdfa",
      stroke: "#5eead4",
    });
    doc.fillColor("#115e59").font("Helvetica-Bold").fontSize(9.5).text("Exam Schedule / Timetable Details:", 30, y + 10);
    doc.fillColor("#0f172a").font("Helvetica").fontSize(8.5).text(scheduleText, 30, y + 28, {
      width: pageWidth - 64,
    });
    y += schedBoxH + 12;

    doc.fillColor("#475569").font("Helvetica").fontSize(8).text(
      "Important Instructions: 1. Reach exam hall 15 minutes before reporting time. 2. Carry this Admit Card & School ID Card.",
      20,
      y,
      { width: pageWidth - 40 }
    );

    const sigY = pageHeight - 56;
    if (sigImgBuf) {
      try {
        doc.image(sigImgBuf, pageWidth - 115, sigY - 20, { fit: [88, 20], align: "right" });
      } catch {}
    }
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8).text(
      `${principalName} / Controller of Exam`,
      pageWidth - 230,
      sigY + 2,
      { width: 206, align: "right", lineBreak: false }
    );
    doc.fillColor("#64748b").font("Helvetica").fontSize(7.2).text(
      `Issued: ${issuedDate} | Official Digital Admit Card${portalUrl ? ` | ${portalUrl}` : ""}`,
      20,
      pageHeight - 29,
      { width: pageWidth - 40, align: "center", lineBreak: false }
    );
    return pdfHandle.finalize();
  }

  // Default: BONAFIDE / STUDY CERTIFICATE
  const pageWidth = 480;
  const pageHeight = 460;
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
  y += 24;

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
  y += 164;

  if (sigImgBuf) {
    try {
      doc.image(sigImgBuf, pageWidth - 118, y - 22, { fit: [92, 22], align: "right" });
    } catch {}
  }
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(9).text(principalName, pageWidth - 220, y + 2, {
    width: 196,
    align: "right",
    lineBreak: false,
  });
  doc.fillColor("#64748b").font("Helvetica").fontSize(7.5).text(
    "Authorized Signatory & School Seal",
    pageWidth - 220,
    y + 14,
    { width: 196, align: "right", lineBreak: false }
  );

  doc.fillColor("#64748b").font("Helvetica").fontSize(7.2).text(
    "Verified from Official SCHOOL+ Student Directory. For physical stamped copy, please visit School Office.",
    24,
    pageHeight - 30,
    { width: pageWidth - 48, align: "center", lineBreak: false }
  );
  return pdfHandle.finalize();
}

module.exports = {
  generateFeeDemandPdfBuffer,
  generateFeeReceiptPdfBuffer,
  generateStudentDocumentPdfBuffer,
  toPdfSafeText,
};
