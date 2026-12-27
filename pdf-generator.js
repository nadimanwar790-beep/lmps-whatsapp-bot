const PDFDocument = require("pdfkit");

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
    .replace(/[^\x20-\x7E\n]/g, " ")
    .replace(/[ \t]{2,}/g, " ")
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

function collectPdfBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.end();
  });
}

async function generateFeeDemandPdfBuffer(item, schoolVars = {}) {
  const kids = Array.isArray(item.children) && item.children.length > 0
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
  const pageWidth = 420;
  const extraHeight = isFamily ? Math.min(180, (kids.length - 1) * 44) : 0;
  const pageHeight = 560 + extraHeight;

  const doc = new PDFDocument({
    size: [pageWidth, pageHeight],
    margins: { top: 18, bottom: 18, left: 22, right: 22 },
  });
  const bufPromise = collectPdfBuffer(doc);

  const schoolName = toPdfSafeText(item.schoolName || schoolVars.schoolName, "School Name");
  const schoolAddress = toPdfSafeText(item.schoolAddress || schoolVars.address, "");
  const schoolPhone = toPdfSafeText(item.schoolPhone || schoolVars.contact, "");
  const upiId = toPdfSafeText(item.upiId || schoolVars.upiId || "", "");
  const portalUrl = toPdfSafeText(schoolVars.portalUrl || "https://lmps27.vercel.app", "");

  // Header Banner
  doc.rect(0, 0, pageWidth, 82).fill("#1e3a8a");
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(14).text(schoolName, 22, 16, {
    width: pageWidth - 44,
    align: "center",
  });
  if (schoolAddress || schoolPhone) {
    doc.font("Helvetica").fontSize(8.5).fillColor("#dbeafe").text(
      [schoolAddress, schoolPhone ? `Ph: ${schoolPhone}` : ""].filter(Boolean).join(" | "),
      22,
      36,
      { width: pageWidth - 44, align: "center" }
    );
  }
  doc.roundedRect(105, 54, pageWidth - 210, 18, 4).fill("#fbbf24");
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(9).text(
    isFamily ? `COMBINED FAMILY FEE DEMAND SLIP (${kids.length} CHILDREN)` : "FEE DEMAND SLIP (A6 / A5)",
    105,
    59,
    { width: pageWidth - 210, align: "center" }
  );

  let y = 96;

  // Meta Strip
  doc.roundedRect(22, y, pageWidth - 44, 34, 6).fill("#f1f5f9").stroke("#cbd5e1");
  doc.fillColor("#334155").font("Helvetica-Bold").fontSize(8.5);
  doc.text(`Month: ${toPdfSafeText(item.monthLabel || item.month || "Current")}`, 32, y + 7);
  doc.text(`Issued: ${formatPdfDate(item.createdAt)}`, pageWidth - 150, y + 7, { width: 120, align: "right" });
  doc.font("Helvetica").fontSize(8).fillColor("#475569");
  doc.text(`Parent: ${toPdfSafeText(item.parentName, "Parent / Guardian")}`, 32, y + 20);
  doc.text(`Due Date: ${toPdfSafeText(item.dueDate, "10th of Month")}`, pageWidth - 165, y + 20, {
    width: 135,
    align: "right",
  });
  y += 44;

  // Student(s) Section
  if (isFamily) {
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(9.5).text("Children Fee Breakdown:", 22, y);
    y += 15;

    // Table Header
    doc.rect(22, y, pageWidth - 44, 20).fill("#1e293b");
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8);
    doc.text("Student & Class", 28, y + 6, { width: 170 });
    doc.text("Monthly", 200, y + 6, { width: 55, align: "right" });
    doc.text("Arrears", 260, y + 6, { width: 55, align: "right" });
    doc.text("Total Due", 320, y + 6, { width: 70, align: "right" });
    y += 20;

    kids.forEach((kid, idx) => {
      const rowH = 30;
      doc.rect(22, y, pageWidth - 44, rowH).fill(idx % 2 === 0 ? "#ffffff" : "#f8fafc").stroke("#e2e8f0");
      doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8.5).text(
        `${idx + 1}. ${toPdfSafeText(kid.studentName, "Student")}`,
        28,
        y + 5,
        { width: 168, lineBreak: false }
      );
      doc.fillColor("#475569").font("Helvetica").fontSize(7.5).text(
        `${toPdfSafeText(kid.className, "")}${kid.rollNo ? ` | Roll: ${toPdfSafeText(kid.rollNo)}` : ""}`,
        28,
        y + 17,
        { width: 168, lineBreak: false }
      );
      doc.fillColor("#1e293b").font("Helvetica").fontSize(8.5);
      doc.text(formatRs(kid.monthlyAmount), 200, y + 10, { width: 55, align: "right" });
      doc.text(formatRs(kid.oldArrears), 260, y + 10, { width: 55, align: "right" });
      doc.font("Helvetica-Bold").fillColor("#be123c").text(formatRs(kid.balanceDue), 320, y + 10, {
        width: 70,
        align: "right",
      });
      y += rowH;
    });
    y += 10;
  } else {
    const kid = kids[0];
    doc.roundedRect(22, y, pageWidth - 44, 54, 6).fill("#ffffff").stroke("#cbd5e1");
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(10.5).text(
      toPdfSafeText(kid.studentName, "Student"),
      32,
      y + 8
    );
    doc.fillColor("#334155").font("Helvetica").fontSize(8.5);
    doc.text(
      `Class: ${toPdfSafeText(kid.className, "Class")}   |   Roll No: ${toPdfSafeText(kid.rollNo, "-")}   |   Adm No: ${toPdfSafeText(kid.admissionNo, "-")}`,
      32,
      y + 24
    );
    doc.text(`Registered Parent Phone: +91 ${toPdfSafeText(item.phone10, "-")}`, 32, y + 38);
    y += 64;

    // Fee Breakdown Table
    doc.rect(22, y, pageWidth - 44, 20).fill("#1e293b");
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8.5);
    doc.text("Fee Particulars", 30, y + 6);
    doc.text("Amount", pageWidth - 110, y + 6, { width: 80, align: "right" });
    y += 20;

    const rows = [];
    if (Array.isArray(kid.feeItems) && kid.feeItems.length > 0) {
      kid.feeItems.slice(0, 6).forEach((fi) => {
        if (fi && Number(fi.amount || 0) > 0) {
          rows.push([toPdfSafeText(fi.label || fi.name || "Fee Head"), formatRs(fi.amount)]);
        }
      });
    }
    if (rows.length === 0) {
      rows.push([`Current Month Fee (${toPdfSafeText(item.monthLabel || item.month, "Monthly")})`, formatRs(kid.monthlyAmount || kid.balanceDue)]);
    }
    if (Number(kid.oldArrears || 0) > 0) {
      rows.push(["Previous Pending Arrears", formatRs(kid.oldArrears)]);
    }

    rows.forEach(([label, val], idx) => {
      doc.rect(22, y, pageWidth - 44, 20).fill(idx % 2 === 0 ? "#ffffff" : "#f8fafc").stroke("#e2e8f0");
      doc.fillColor("#1e293b").font("Helvetica").fontSize(8.5).text(label, 30, y + 6, { width: 255 });
      doc.font("Helvetica-Bold").text(val, pageWidth - 110, y + 6, { width: 80, align: "right" });
      y += 20;
    });
    y += 10;
  }

  // Grand Total Payable Box (Always shows 100% balance due — NO pre-deducted %)
  const totalDue = Number(item.balanceDue || kids.reduce((s, k) => s + Number(k.balanceDue || 0), 0));
  const hasSiblingDiscAcc = Boolean(
    item.isSiblingDiscountAccount || kids.some((k) => Boolean(k && k.isSiblingDiscountAccount))
  );

  doc.roundedRect(22, y, pageWidth - 44, 34, 6).fill("#fff1f2").stroke("#fecdd3");
  doc.fillColor("#9f1239").font("Helvetica-Bold").fontSize(11);
  doc.text(isFamily ? "TOTAL FAMILY BALANCE DUE (100%):" : "TOTAL BALANCE DUE (100%):", 32, y + 10);
  doc.text(formatRs(totalDue), pageWidth - 150, y + 10, { width: 120, align: "right" });
  y += 42;

  // Payment Offer / Strict Sibling 5th Cutoff Notice
  if (hasSiblingDiscAcc) {
    doc.roundedRect(22, y, pageWidth - 44, 34, 5).fill("#fffbeb").stroke("#f59e0b");
    doc.fillColor("#92400e").font("Helvetica-Bold").fontSize(8).text("Sibling Concession Cutoff Notice (Only Till 5th):", 30, y + 6);
    doc.font("Helvetica").fontSize(8).text(
      "Sibling concession applies ONLY if paid on or before the 5th of the month. After the 5th, NO discount applies and full 100% slip fee is payable.",
      30,
      y + 18,
      { width: pageWidth - 60 }
    );
    y += 42;
  } else {
    const slabs = Array.isArray(item.discountSlabs) ? item.discountSlabs : [];
    const slabText = slabs.length > 0
      ? slabs
          .map((s) => `By Day ${s.uptoDay}: ${s.discountType === "fixed" ? `Rs.${s.discountValue}` : `${s.discountValue}%`} OFF`)
          .join(" | ")
      : "Pay by 10th of the month to get 5% discount";
    doc.roundedRect(22, y, pageWidth - 44, 34, 5).fill("#ecfdf5").stroke("#a7f3d0");
    doc.fillColor("#065f46").font("Helvetica-Bold").fontSize(8).text("Early Payment Discount Offer:", 30, y + 6);
    doc.font("Helvetica").fontSize(8).text(`${slabText}. After due date, full 100% slip balance applies.`, 30, y + 18, {
      width: pageWidth - 60,
    });
    y += 42;
  }

  if (item.customRemark) {
    doc.fillColor("#334155").font("Helvetica-Oblique").fontSize(8).text(
      `Note: ${toPdfSafeText(item.customRemark)}`,
      22,
      y,
      { width: pageWidth - 44 }
    );
    y += 22;
  }

  // Payment Instructions Footer Box
  doc.roundedRect(22, Math.max(y, pageHeight - 92), pageWidth - 44, 54, 6).fill("#eff6ff").stroke("#bfdbfe");
  const payY = Math.max(y, pageHeight - 92);
  doc.fillColor("#1e3a8a").font("Helvetica-Bold").fontSize(8.5).text("HOW TO PAY ONLINE:", 30, payY + 8);
  doc.fillColor("#1e293b").font("Helvetica").fontSize(8);
  if (upiId) {
    doc.text(`1. Pay via PhonePe/GPay/Paytm to Official UPI ID: ${upiId}`, 30, payY + 21);
    doc.text("2. Send payment screenshot back on this WhatsApp chat for instant verification.", 30, payY + 34);
  } else {
    doc.text(`Pay at School Accounts Counter or Online Portal: ${portalUrl}`, 30, payY + 22);
    doc.text("Reply on this WhatsApp with payment screenshot after UPI transfer.", 30, payY + 35);
  }

  doc.fillColor("#64748b").font("Helvetica").fontSize(7).text(
    "Automated Official Demand Slip | If already paid recently, please ignore.",
    22,
    pageHeight - 24,
    { width: pageWidth - 44, align: "center" }
  );

  return bufPromise;
}

async function generateFeeReceiptPdfBuffer(item, schoolVars = {}) {
  const kidItems = Array.isArray(item.children?.[0]?.feeItems)
    ? item.children[0].feeItems.filter((fi) => fi && Number(fi.amount || 0) > 0).slice(0, 6)
    : [];
  const pageWidth = 420;
  const pageHeight = Math.max(470, 392 + Math.max(1, kidItems.length) * 20);

  const doc = new PDFDocument({
    size: [pageWidth, pageHeight],
    margins: { top: 18, bottom: 18, left: 22, right: 22 },
  });
  const bufPromise = collectPdfBuffer(doc);

  const schoolName = toPdfSafeText(item.schoolName || schoolVars.schoolName, "School Name");
  const schoolAddress = toPdfSafeText(item.schoolAddress || schoolVars.address, "");
  const schoolPhone = toPdfSafeText(item.schoolPhone || schoolVars.contact, "");
  const isAdmissionReceipt =
    item.receiptCategory === "admission" ||
    /adm/i.test(String(item.receiptNo || "")) ||
    /admission/i.test(String(item.receiptTitle || ""));
  const bannerBadgeTitle = toPdfSafeText(
    item.receiptTitle,
    isAdmissionReceipt ? "OFFICIAL ADMISSION FEE RECEIPT" : "OFFICIAL FEE PAYMENT RECEIPT"
  );

  // Header Banner (Emerald Green)
  doc.rect(0, 0, pageWidth, 82).fill("#065f46");
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(14).text(schoolName, 22, 16, {
    width: pageWidth - 44,
    align: "center",
  });
  if (schoolAddress || schoolPhone) {
    doc.font("Helvetica").fontSize(8.5).fillColor("#d1fae5").text(
      [schoolAddress, schoolPhone ? `Ph: ${schoolPhone}` : ""].filter(Boolean).join(" | "),
      22,
      36,
      { width: pageWidth - 44, align: "center" }
    );
  }
  doc.roundedRect(78, 54, pageWidth - 156, 18, 4).fill("#a7f3d0");
  doc.fillColor("#064e3b").font("Helvetica-Bold").fontSize(9).text(bannerBadgeTitle, 78, 59, {
    width: pageWidth - 156,
    align: "center",
  });

  let y = 98;
  doc.roundedRect(22, y, pageWidth - 44, 38, 6).fill("#f8fafc").stroke("#cbd5e1");
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(9);
  doc.text(`Receipt No: ${toPdfSafeText(item.receiptNo, "RCP-OFFICIAL")}`, 32, y + 8);
  doc.text(`Date: ${formatPdfDate(item.paidDate || item.createdAt)}`, pageWidth - 150, y + 8, { width: 120, align: "right" });
  doc.fillColor("#475569").font("Helvetica").fontSize(8.5);
  doc.text(
    isAdmissionReceipt
      ? `Fee Type: ${toPdfSafeText(item.monthLabel || "Admission Fee")}`
      : `Fee Month: ${toPdfSafeText(item.monthLabel || item.month || "-")}`,
    32,
    y + 23
  );
  doc.text(`Mode: ${toPdfSafeText(item.paymentMode, "Verified Payment")}`, pageWidth - 170, y + 23, {
    width: 140,
    align: "right",
  });
  y += 50;

  // Student Details Box
  doc.roundedRect(22, y, pageWidth - 44, 58, 6).fill("#ffffff").stroke("#cbd5e1");
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text(
    toPdfSafeText(item.studentName, "Student"),
    32,
    y + 9
  );
  doc.fillColor("#334155").font("Helvetica").fontSize(8.5);
  doc.text(
    `Class: ${toPdfSafeText(item.className, "-")}   |   Roll No: ${toPdfSafeText(item.rollNo, "-")}   |   Adm No: ${toPdfSafeText(item.admissionNo, "-")}`,
    32,
    y + 26
  );
  doc.text(`Parent / Guardian: ${toPdfSafeText(item.parentName, "Parent")} (+91 ${toPdfSafeText(item.phone10, "-")})`, 32, y + 40);
  y += 70;

  // Particulars Table
  doc.rect(22, y, pageWidth - 44, 20).fill("#0f172a");
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8.5);
  doc.text("Payment Description", 30, y + 6);
  doc.text("Paid Amount", pageWidth - 120, y + 6, { width: 90, align: "right" });
  y += 20;

  if (kidItems.length > 0) {
    kidItems.forEach((fi, idx) => {
      doc.rect(22, y, pageWidth - 44, 20).fill(idx % 2 === 0 ? "#ffffff" : "#f8fafc").stroke("#e2e8f0");
      doc.fillColor("#1e293b").font("Helvetica").fontSize(8.5).text(toPdfSafeText(fi.label || fi.name || "School Fee"), 30, y + 6, { width: 250 });
      doc.font("Helvetica-Bold").text(formatRs(fi.amount), pageWidth - 120, y + 6, { width: 90, align: "right" });
      y += 20;
    });
  } else {
    doc.rect(22, y, pageWidth - 44, 22).fill("#ffffff").stroke("#e2e8f0");
    doc.fillColor("#1e293b").font("Helvetica").fontSize(8.5).text(
      isAdmissionReceipt
        ? `Admission Fee Payment (${toPdfSafeText(item.monthLabel || "Admission Fee")})`
        : `School Fee Payment (${toPdfSafeText(item.monthLabel || item.month || "Monthly")})`,
      30,
      y + 7
    );
    doc.font("Helvetica-Bold").text(formatRs(item.amount), pageWidth - 120, y + 7, { width: 90, align: "right" });
    y += 22;
  }

  y += 12;

  // Paid Total Highlight Box
  const remBal = Math.max(0, Number(item.balanceDue || 0));
  doc.roundedRect(22, y, pageWidth - 44, 54, 6).fill("#ecfdf5").stroke("#6ee7b7");
  doc.fillColor("#065f46").font("Helvetica-Bold").fontSize(12);
  doc.text("AMOUNT RECEIVED:", 32, y + 10);
  doc.text(formatRs(item.amount), pageWidth - 160, y + 10, { width: 130, align: "right" });
  doc.fontSize(9).fillColor(remBal > 0 ? "#b45309" : "#047857");
  doc.text(
    remBal > 0 ? `Remaining Balance Due: ${formatRs(remBal)}` : "Status: PAID IN FULL (Balance Due: Rs. 0)",
    32,
    y + 32
  );

  doc.fillColor("#64748b").font("Helvetica").fontSize(8).text(
    "Thank you for your timely fee payment!",
    22,
    pageHeight - 50,
    { width: pageWidth - 44, align: "center" }
  );
  doc.fontSize(7).text(
    "This is a computer-generated official SCHOOL+ receipt. No physical signature is required.",
    22,
    pageHeight - 32,
    { width: pageWidth - 44, align: "center" }
  );

  return bufPromise;
}

async function generateStudentDocumentPdfBuffer(docType, student = {}, parentInfo = {}, schoolVars = {}) {
  const kind = String(docType || "id_card").toLowerCase();
  const schoolName = toPdfSafeText(schoolVars.schoolName, "School Name");
  const schoolAddress = toPdfSafeText(schoolVars.address, "");
  const schoolPhone = toPdfSafeText(schoolVars.contact, "");
  const portalUrl = toPdfSafeText(schoolVars.portalUrl || "", "");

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
    const pageWidth = 360;
    const pageHeight = 470;
    const doc = new PDFDocument({ size: [pageWidth, pageHeight], margins: { top: 16, bottom: 16, left: 20, right: 20 } });
    const bufPromise = collectPdfBuffer(doc);

    doc.rect(0, 0, pageWidth, 80).fill("#1e3a8a");
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(13).text(schoolName, 18, 14, { width: pageWidth - 36, align: "center" });
    if (schoolAddress || schoolPhone) {
      doc.font("Helvetica").fontSize(8).fillColor("#dbeafe").text([schoolAddress, schoolPhone ? `Ph: ${schoolPhone}` : ""].filter(Boolean).join(" | "), 18, 33, { width: pageWidth - 36, align: "center" });
    }
    doc.roundedRect(95, 52, pageWidth - 190, 18, 4).fill("#fbbf24");
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8.5).text("STUDENT IDENTITY CARD", 95, 57, { width: pageWidth - 190, align: "center" });

    let y = 96;
    doc.roundedRect(20, y, pageWidth - 40, 56, 6).fill("#eff6ff").stroke("#bfdbfe");
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(13).text(stuName, 28, y + 10, { width: pageWidth - 56, align: "center" });
    doc.fillColor("#1e3a8a").font("Helvetica-Bold").fontSize(9.5).text(`Class: ${classFull}   |   Roll No: ${roll}`, 28, y + 32, { width: pageWidth - 56, align: "center" });
    y += 68;

    const rows = [
      ["Admission / Reg No", admNo],
      ["Father's Name", father],
      ["Mother's Name", mother],
      ["Date of Birth", dob],
      ["Registered Mobile", phone10 !== "-" ? `+91 ${phone10}` : "-"],
      ["Blood Group", blood],
      ["Bus / Route", busInfo],
      ["Address", address],
      ["Issued Date", issuedDate],
    ];
    rows.forEach(([label, val], idx) => {
      doc.rect(20, y, pageWidth - 40, 24).fill(idx % 2 === 0 ? "#ffffff" : "#f8fafc").stroke("#e2e8f0");
      doc.fillColor("#475569").font("Helvetica-Bold").fontSize(8).text(label, 28, y + 7, { width: 115 });
      doc.fillColor("#0f172a").font("Helvetica").fontSize(8.5).text(val, 146, y + 7, { width: pageWidth - 174, lineBreak: false });
      y += 24;
    });

    doc.fillColor("#64748b").font("Helvetica").fontSize(7.5).text("Official Digital Student ID Card (SCHOOL+ Verified)", 20, pageHeight - 28, { width: pageWidth - 40, align: "center" });
    return bufPromise;
  }

  if (kind === "marksheet") {
    const examList = Array.isArray(student.allExamResults) && student.allExamResults.length > 0
      ? student.allExamResults.slice(0, 8)
      : student.latestExamResult
      ? [student.latestExamResult]
      : ["No exam marks synced yet. Please check SCHOOL+ App or School Office."];
    const pageWidth = 440;
    const pageHeight = Math.max(460, 320 + examList.length * 28);
    const doc = new PDFDocument({ size: [pageWidth, pageHeight], margins: { top: 18, bottom: 18, left: 22, right: 22 } });
    const bufPromise = collectPdfBuffer(doc);

    doc.rect(0, 0, pageWidth, 82).fill("#312e81");
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(14).text(schoolName, 22, 16, { width: pageWidth - 44, align: "center" });
    if (schoolAddress || schoolPhone) {
      doc.font("Helvetica").fontSize(8.5).fillColor("#e0e7ff").text([schoolAddress, schoolPhone ? `Ph: ${schoolPhone}` : ""].filter(Boolean).join(" | "), 22, 36, { width: pageWidth - 44, align: "center" });
    }
    doc.roundedRect(90, 54, pageWidth - 180, 18, 4).fill("#fde68a");
    doc.fillColor("#1e1b4b").font("Helvetica-Bold").fontSize(9).text("EXAM PROGRESS REPORT / MARKSHEET", 90, 59, { width: pageWidth - 180, align: "center" });

    let y = 96;
    doc.roundedRect(22, y, pageWidth - 44, 58, 6).fill("#f8fafc").stroke("#cbd5e1");
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text(stuName, 32, y + 8);
    doc.fillColor("#334155").font("Helvetica").fontSize(8.5);
    doc.text(`Class: ${classFull}   |   Roll No: ${roll}   |   Adm No: ${admNo}`, 32, y + 25);
    doc.text(`Father: ${father}   |   Class Teacher: ${toPdfSafeText(student.classTeacherName, "-")}`, 32, y + 40);
    y += 70;

    doc.rect(22, y, pageWidth - 44, 22).fill("#1e293b");
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8.5).text("Exam Results & Marks Summary", 30, y + 7);
    y += 22;

    examList.forEach((line, idx) => {
      doc.rect(22, y, pageWidth - 44, 26).fill(idx % 2 === 0 ? "#ffffff" : "#f8fafc").stroke("#e2e8f0");
      doc.fillColor("#0f172a").font("Helvetica").fontSize(8.5).text(toPdfSafeText(line), 30, y + 8, { width: pageWidth - 60 });
      y += 26;
    });

    doc.fillColor("#64748b").font("Helvetica").fontSize(7.5).text(`Generated: ${issuedDate} | Official Digital Marksheet Summary (SCHOOL+)`, 22, pageHeight - 28, { width: pageWidth - 44, align: "center" });
    return bufPromise;
  }

  if (kind === "admit_card") {
    const pageWidth = 440;
    const pageHeight = 470;
    const doc = new PDFDocument({ size: [pageWidth, pageHeight], margins: { top: 18, bottom: 18, left: 22, right: 22 } });
    const bufPromise = collectPdfBuffer(doc);

    doc.rect(0, 0, pageWidth, 82).fill("#0f766e");
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(14).text(schoolName, 22, 16, { width: pageWidth - 44, align: "center" });
    if (schoolAddress || schoolPhone) {
      doc.font("Helvetica").fontSize(8.5).fillColor("#ccfbf1").text([schoolAddress, schoolPhone ? `Ph: ${schoolPhone}` : ""].filter(Boolean).join(" | "), 22, 36, { width: pageWidth - 44, align: "center" });
    }
    doc.roundedRect(95, 54, pageWidth - 190, 18, 4).fill("#fef08a");
    doc.fillColor("#134e4a").font("Helvetica-Bold").fontSize(9).text("EXAMINATION ADMIT CARD", 95, 59, { width: pageWidth - 190, align: "center" });

    let y = 98;
    doc.roundedRect(22, y, pageWidth - 44, 78, 6).fill("#ffffff").stroke("#cbd5e1");
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text(stuName, 32, y + 10);
    doc.fillColor("#334155").font("Helvetica").fontSize(8.5);
    doc.text(`Class: ${classFull}   |   Roll No: ${roll}`, 32, y + 28);
    doc.text(`Admission No: ${admNo}   |   DOB: ${dob}`, 32, y + 43);
    doc.text(`Father's Name: ${father}`, 32, y + 58);
    y += 92;

    doc.roundedRect(22, y, pageWidth - 44, 110, 6).fill("#f0fdfa").stroke("#99f6e4");
    doc.fillColor("#115e59").font("Helvetica-Bold").fontSize(9.5).text("Exam Schedule / Details:", 32, y + 10);
    doc.fillColor("#0f172a").font("Helvetica").fontSize(8.5).text(
      toPdfSafeText(student.upcomingExamSchedule, "Upcoming exam timetable will be updated by School Office. Please carry this Admit Card and School ID on exam days."),
      32,
      y + 28,
      { width: pageWidth - 64 }
    );
    y += 126;

    doc.fillColor("#475569").font("Helvetica").fontSize(8).text("Instructions: 1. Reach exam hall 15 minutes before reporting time. 2. Clear any pending fee dues prior to exam.", 22, y, { width: pageWidth - 44 });
    doc.fillColor("#64748b").font("Helvetica").fontSize(7.5).text(`Issued: ${issuedDate} | Official Digital Admit Card${portalUrl ? ` | ${portalUrl}` : ""}`, 22, pageHeight - 28, { width: pageWidth - 44, align: "center" });
    return bufPromise;
  }

  // Default: BONAFIDE / STUDY CERTIFICATE
  const pageWidth = 460;
  const pageHeight = 440;
  const doc = new PDFDocument({ size: [pageWidth, pageHeight], margins: { top: 20, bottom: 20, left: 26, right: 26 } });
  const bufPromise = collectPdfBuffer(doc);

  doc.rect(0, 0, pageWidth, 84).fill("#1e293b");
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(14).text(schoolName, 24, 16, { width: pageWidth - 48, align: "center" });
  if (schoolAddress || schoolPhone) {
    doc.font("Helvetica").fontSize(8.5).fillColor("#cbd5e1").text([schoolAddress, schoolPhone ? `Ph: ${schoolPhone}` : ""].filter(Boolean).join(" | "), 24, 36, { width: pageWidth - 48, align: "center" });
  }
  doc.roundedRect(100, 56, pageWidth - 200, 18, 4).fill("#e2e8f0");
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(9).text("BONAFIDE / STUDY CERTIFICATE", 100, 61, { width: pageWidth - 200, align: "center" });

  let y = 104;
  doc.fillColor("#334155").font("Helvetica-Bold").fontSize(9).text(`Ref / Adm No: ${admNo}`, 26, y);
  doc.text(`Date: ${issuedDate}`, pageWidth - 160, y, { width: 134, align: "right" });
  y += 28;

  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text("TO WHOMSOEVER IT MAY CONCERN", 26, y, { width: pageWidth - 52, align: "center" });
  y += 26;

  doc.roundedRect(26, y, pageWidth - 52, 130, 6).fill("#f8fafc").stroke("#cbd5e1");
  doc.fillColor("#1e293b").font("Helvetica").fontSize(10).text(
    `This is to certify that ${stuName}, son/daughter of Mr. ${father} and Mrs. ${mother}, bearing Admission No. ${admNo}${roll !== "-" ? ` (Roll No. ${roll})` : ""}, is a bonafide regular student of Class ${classFull} at ${schoolName}.`,
    38,
    y + 16,
    { width: pageWidth - 76, lineGap: 4 }
  );
  doc.fontSize(9).fillColor("#334155").text(
    `Date of Birth (as per school records): ${dob}\nResidential Address: ${address}`,
    38,
    y + 84,
    { width: pageWidth - 76, lineGap: 4 }
  );
  y += 155;

  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(9).text("Principal / Authorized Signatory", pageWidth - 210, y, { width: 184, align: "right" });
  doc.fillColor("#64748b").font("Helvetica").fontSize(7.5).text(
    "Verified from Official SCHOOL+ Student Directory. For physical stamped copy, please visit School Office.",
    26,
    pageHeight - 30,
    { width: pageWidth - 52, align: "center" }
  );
  return bufPromise;
}

module.exports = {
  generateFeeDemandPdfBuffer,
  generateFeeReceiptPdfBuffer,
  generateStudentDocumentPdfBuffer,
  toPdfSafeText,
};
