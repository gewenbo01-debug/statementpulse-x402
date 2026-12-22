/**
 * Pure-Node deterministic bank statement normalizer, balance continuity auditor,
 * 3-pass invoice/payout reconciler, and OFX v2 / QBO / Double-Entry journal exporter.
 * Zero external dependencies. Integer minor-unit (cents) arithmetic throughout.
 */

import crypto from "node:crypto";

const CATEGORY_RULES = [
  { category: "payment_processing_fee", re: /\b(stripe fee|processing fee|paypal fee|wise fee|wire fee|bank charge|fx fee|interchange)\b/i },
  { category: "refund_chargeback", re: /\b(refund|chargeback|dispute|reversal|returned)\b/i },
  { category: "tax_vat", re: /\b(irs|hmrc|vat|gst|sales tax|withholding|tax payment|customs|duty)\b/i },
  { category: "payroll_contractor", re: /\b(payroll|gusto|deel|rippling|salary|contractor|stipend)\b/i },
  { category: "cloud_infra", re: /\b(aws|amazon web services|vercel|cloudflare|gcp|google cloud|azure|digitalocean|hetzner|supabase|neon)\b/i },
  { category: "saas_subscription", re: /\b(anthropic|openai|github|figma|linear|notion|slack|datadog|sentry|hubspot|zoom|adobe)\b/i },
  { category: "fx_transfer", re: /\b(transfer|internal|sweep|treasury|fx conversion|wise transfer|mercury savings)\b/i },
  { category: "customer_payout", re: /\b(payout|settlement|invoice|inv-|stripe transfer|shopify payout|gumroad|lemon squeezy|client payment)\b/i },
];

function sha256Hex(text) {
  return crypto.createHash("sha256").update(String(text || ""), "utf8").digest("hex");
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function centsToUsd(cents) {
  return Number((Number(cents || 0) / 100).toFixed(2));
}

function parseMoneyToCents(raw, forceSign = null) {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const c = Math.round(raw * 100);
    if (forceSign === -1) return -Math.abs(c);
    if (forceSign === 1) return Math.abs(c);
    return c;
  }
  let s = String(raw).trim();
  if (!s) return null;

  let neg = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    neg = true;
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith("-")) {
    neg = true;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) {
    s = s.slice(1).trim();
  }
  if (/\b(DR|D|DBIT)\b/i.test(s)) neg = true;
  if (/\b(CR|C|CRDT)\b/i.test(s)) neg = false;

  s = s.replace(/[^0-9.,]/g, "");
  if (!s) return null;

  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  let normalized = s;

  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) {
      // European: 1.234,56
      normalized = s.replace(/\./g, "").replace(",", ".");
    } else {
      // US: 1,234.56
      normalized = s.replace(/,/g, "");
    }
  } else if (lastComma > -1) {
    const after = s.length - lastComma - 1;
    if (after === 1 || after === 2) {
      normalized = s.replace(",", ".");
    } else {
      normalized = s.replace(/,/g, "");
    }
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) return null;
  let cents = Math.round(num * 100);
  if (neg) cents = -Math.abs(cents);
  if (forceSign === -1) cents = -Math.abs(cents);
  if (forceSign === 1) cents = Math.abs(cents);
  return cents;
}

function normalizeDateIso(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d{8}/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  // YYMMDD (MT940)
  if (/^\d{6}$/.test(s)) {
    const yy = Number(s.slice(0, 2));
    const yyyy = yy >= 70 ? 1900 + yy : 2000 + yy;
    return `${yyyy}-${s.slice(2, 4)}-${s.slice(4, 6)}`;
  }
  // MM/DD/YYYY or DD/MM/YYYY or MM/DD'YY (QIF)
  const qif = s.match(/^(\d{1,2})[\/\-'](\d{1,2})[\/\-'](\d{2,4})$/);
  if (qif) {
    let a = Number(qif[1]);
    let b = Number(qif[2]);
    let y = Number(qif[3]);
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    let month = a;
    let day = b;
    if (a > 12 && b <= 12) {
      day = a;
      month = b;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(y).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

function classifyTransaction(description, amountCents, explicitCategory) {
  if (explicitCategory && typeof explicitCategory === "string" && explicitCategory.trim()) {
    return explicitCategory.trim().toLowerCase().replace(/\s+/g, "_");
  }
  const text = String(description || "");
  for (const rule of CATEGORY_RULES) {
    if (rule.re.test(text)) return rule.category;
  }
  return amountCents >= 0 ? "revenue_inflow" : "operating_expense";
}

function cleanMerchantKey(desc) {
  return String(desc || "")
    .toLowerCase()
    .replace(/\b(pos|ach|wire|debit|credit|purchase|payment|sq \*|tst\*|stripe|pp\*)\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 4)
    .join("_") || "unknown";
}

function detectFormat(raw) {
  if (Array.isArray(raw) || (raw && typeof raw === "object" && Array.isArray(raw.transactions))) {
    return "json";
  }
  const text = String(raw || "").trim();
  if (!text) return "unknown";
  if (/<\s*(Document|BkToCstmrStmt)\b/i.test(text) || /<Ntry\b/i.test(text)) return "camt053";
  if (/OFXHEADER\s*:|<OFX\b|<STMTTRN\b/i.test(text)) return "ofx";
  if (/^!Type:/im.test(text)) return "qif";
  if (/:60[FM]:|:61:|:62[FM]:/m.test(text)) return "mt940";
  if (text.startsWith("[") || text.startsWith("{")) return "json";
  return "csv";
}

function parseCamt053(xml) {
  const iban = xml.match(/<IBAN>\s*([^<\s]+)\s*<\/IBAN>/i)?.[1] || "CAMT053-ACCT";
  let defaultCurrency = xml.match(/<Ccy>\s*([A-Z]{3})\s*<\/Ccy>/i)?.[1] || "USD";

  let openingBalanceCents = null;
  let closingBalanceCents = null;
  const balBlocks = xml.match(/<Bal>[\s\S]*?<\/Bal>/gi) || [];
  for (const b of balBlocks) {
    const code = b.match(/<Cd>\s*([A-Z0-9]+)\s*<\/Cd>/i)?.[1] || "";
    const amtMatch = b.match(/<Amt(?:\s+Ccy="([A-Z]{3})")?[^>]*>\s*([^<]+)\s*<\/Amt>/i);
    const ind = b.match(/<CdtDbtInd>\s*(CRDT|DBIT)\s*<\/CdtDbtInd>/i)?.[1] || "CRDT";
    if (amtMatch) {
      if (amtMatch[1]) defaultCurrency = amtMatch[1];
      const sign = ind.toUpperCase() === "DBIT" ? -1 : 1;
      const cents = parseMoneyToCents(amtMatch[2], sign);
      if (code === "OPBD" || code === "PRCD") openingBalanceCents = cents;
      if (code === "CLBD" || code === "CLAV") closingBalanceCents = cents;
    }
  }

  const entries = xml.match(/<Ntry>[\s\S]*?<\/Ntry>/gi) || [];
  const rows = entries.map((entry, idx) => {
    const amtMatch = entry.match(/<Amt(?:\s+Ccy="([A-Z]{3})")?[^>]*>\s*([^<]+)\s*<\/Amt>/i);
    const ccy = (amtMatch?.[1] || defaultCurrency || "USD").toUpperCase();
    const ind = entry.match(/<CdtDbtInd>\s*(CRDT|DBIT)\s*<\/CdtDbtInd>/i)?.[1] || "CRDT";
    const sign = ind.toUpperCase() === "DBIT" ? -1 : 1;
    const amountCents = parseMoneyToCents(amtMatch?.[2] || "0", sign) ?? 0;

    const bookDt = entry.match(/<BookgDt>[\s\S]*?<(?:Dt|DtTm)>\s*([^<]+)\s*<\/(?:Dt|DtTm)>/i)?.[1];
    const valDt = entry.match(/<ValDt>[\s\S]*?<(?:Dt|DtTm)>\s*([^<]+)\s*<\/(?:Dt|DtTm)>/i)?.[1];
    const date = normalizeDateIso(bookDt || valDt) || "1970-01-01";

    const ref =
      entry.match(/<AcctSvcrRef>\s*([^<]+)\s*<\/AcctSvcrRef>/i)?.[1] ||
      entry.match(/<NtryRef>\s*([^<]+)\s*<\/NtryRef>/i)?.[1] ||
      entry.match(/<EndToEndId>\s*([^<]+)\s*<\/EndToEndId>/i)?.[1] ||
      `CAMT-${idx + 1}`;

    const nm =
      entry.match(/<Cdtr>[\s\S]*?<Nm>\s*([^<]+)\s*<\/Nm>/i)?.[1] ||
      entry.match(/<Dbtr>[\s\S]*?<Nm>\s*([^<]+)\s*<\/Nm>/i)?.[1] ||
      "";
    const ustrd = entry.match(/<Ustrd>\s*([^<]+)\s*<\/Ustrd>/i)?.[1] || "";
    const description = [nm.trim(), ustrd.trim()].filter(Boolean).join(" — ") || `ISO20022 Entry ${ref}`;

    return { date, description, amountCents, currency: ccy, reference: ref.trim() };
  });

  return {
    accountId: iban,
    currency: defaultCurrency,
    openingBalanceCents,
    closingBalanceCents,
    rows,
  };
}

function parseMt940(text) {
  const accountId = text.match(/^:25:([^\r\n]+)/m)?.[1]?.trim() || "MT940-ACCT";
  let currency = "USD";
  let openingBalanceCents = null;
  let closingBalanceCents = null;

  const openM = text.match(/^:60[FM]:([CD])(\d{6})([A-Z]{3})([0-9,.\s]+)/m);
  if (openM) {
    currency = openM[3];
    openingBalanceCents = parseMoneyToCents(openM[4], openM[1] === "D" ? -1 : 1);
  }
  const closeM = text.match(/^:62[FM]:([CD])(\d{6})([A-Z]{3})([0-9,.\s]+)/m);
  if (closeM) {
    currency = closeM[3];
    closingBalanceCents = parseMoneyToCents(closeM[4], closeM[1] === "D" ? -1 : 1);
  }

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const rows = [];
  let current = null;
  let in86 = false;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (line.startsWith(":61:")) {
      if (current) rows.push(current);
      in86 = false;
      const body = line.slice(4).trim();
      const m = body.match(/^(\d{6})(?:\d{4})?(R?[CD])[A-Z]?([0-9,]+)([A-Z]{4})([^\s/]*)(?:\/\/([^\s]+))?(.*)$/);
      if (m) {
        const date = normalizeDateIso(m[1]) || "1970-01-01";
        const isDebit = m[2].endsWith("D");
        const amountCents = parseMoneyToCents(m[3], isDebit ? -1 : 1) ?? 0;
        const reference = (m[6] || m[5] || `MT940-${rows.length + 1}`).trim();
        current = {
          date,
          amountCents,
          currency,
          reference,
          description: `${m[4]} ${reference}`.trim(),
        };
      } else {
        current = null;
      }
    } else if (line.startsWith(":86:")) {
      in86 = true;
      if (current) current.description = line.slice(4).trim();
    } else if (line.startsWith(":")) {
      in86 = false;
    } else if (in86 && current && line.trim()) {
      current.description = `${current.description} ${line.trim()}`.trim();
    }
  }
  if (current) rows.push(current);

  return { accountId, currency, openingBalanceCents, closingBalanceCents, rows };
}

function extractOfxTag(block, tag) {
  const xmlRe = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i");
  const mXml = block.match(xmlRe);
  if (mXml) return mXml[1].trim();
  const sgmlRe = new RegExp(`<${tag}>([^<\\r\\n]+)`, "i");
  const mSgml = block.match(sgmlRe);
  return mSgml ? mSgml[1].trim() : "";
}

function parseOfx(text) {
  const currency = (extractOfxTag(text, "CURDEF") || "USD").toUpperCase();
  const accountId = extractOfxTag(text, "ACCTID") || "OFX-ACCT";
  const balStr = extractOfxTag(text, "BALAMT");
  const closingBalanceCents = balStr ? parseMoneyToCents(balStr) : null;

  const chunks = text.split(/<STMTTRN>/i).slice(1);
  const rows = chunks
    .map((chunk, idx) => {
      const endIdx = chunk.search(/<\/STMTTRN>|<\/BANKTRANLIST>/i);
      const block = endIdx >= 0 ? chunk.slice(0, endIdx) : chunk;
      const dtPosted = extractOfxTag(block, "DTPOSTED");
      const trnAmt = extractOfxTag(block, "TRNAMT");
      const fitId = extractOfxTag(block, "FITID") || `OFX-${idx + 1}`;
      const name = extractOfxTag(block, "NAME");
      const memo = extractOfxTag(block, "MEMO");
      const trnType = extractOfxTag(block, "TRNTYPE");
      const amountCents = parseMoneyToCents(trnAmt);
      if (amountCents === null) return null;
      const date = normalizeDateIso(dtPosted) || "1970-01-01";
      const description = [name, memo].filter(Boolean).join(" — ") || `${trnType || "TXN"} ${fitId}`;
      return { date, description, amountCents, currency, reference: fitId };
    })
    .filter(Boolean);

  return { accountId, currency, openingBalanceCents: null, closingBalanceCents, rows };
}

function parseQif(text) {
  const blocks = text.split(/\^\s*(?:\r?\n|$)/);
  const rows = [];
  for (const b of blocks) {
    const lines = b.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    let date = null;
    let amountCents = null;
    let payee = "";
    let memo = "";
    let reference = "";
    let category = "";
    for (const line of lines) {
      if (line.startsWith("!")) continue;
      const code = line[0];
      const val = line.slice(1).trim();
      if (code === "D") date = normalizeDateIso(val);
      else if (code === "T" || code === "U") amountCents = parseMoneyToCents(val);
      else if (code === "P") payee = val;
      else if (code === "M") memo = val;
      else if (code === "N") reference = val;
      else if (code === "L") category = val;
    }
    if (amountCents !== null) {
      rows.push({
        date: date || "1970-01-01",
        description: [payee, memo].filter(Boolean).join(" — ") || "QIF Transaction",
        amountCents,
        currency: "USD",
        reference: reference || `QIF-${rows.length + 1}`,
        explicitCategory: category || undefined,
      });
    }
  }
  return { accountId: "QIF-ACCT", currency: "USD", openingBalanceCents: null, closingBalanceCents: null, rows };
}

function splitCsvLine(line, delimiter) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function detectDelimiter(headerLine) {
  const candidates = [",", ";", "\t", "|"];
  let best = ",";
  let bestCount = -1;
  for (const d of candidates) {
    const count = splitCsvLine(headerLine, d).length;
    if (count > bestCount) {
      bestCount = count;
      best = d;
    }
  }
  return best;
}

function findColumn(headers, patterns) {
  for (const p of patterns) {
    const idx = headers.findIndex((h) => p.test(h));
    if (idx !== -1) return idx;
  }
  return -1;
}

function parseCsv(text, fallbackCurrency = "USD") {
  const lines = text.replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { accountId: "CSV-ACCT", currency: fallbackCurrency, openingBalanceCents: null, closingBalanceCents: null, rows: [] };
  }
  const delimiter = detectDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter).map((h) => h.toLowerCase().trim());

  const dateCol = findColumn(headers, [/^date$/, /post.*date|created|utc|timestamp|booking.*date|txn.*date/, /date/]);
  const descCol = findColumn(headers, [/^description$/, /narrative|memo|payee|merchant|counterparty|name|details|title/]);
  const amtCol = findColumn(headers, [/^net$/, /^amount$/, /amount\s*\(|total/]);
  const debitCol = findColumn(headers, [/^debit$/, /withdrawal|outflow|paid out/]);
  const creditCol = findColumn(headers, [/^credit$/, /deposit|inflow|paid in/]);
  const feeCol = findColumn(headers, [/^fee$/, /fees|commission/]);
  const grossCol = findColumn(headers, [/^gross$/]);
  const currCol = findColumn(headers, [/^currency$/, /ccy/]);
  const refCol = findColumn(headers, [/^id$/, /reference|fitid|txn_id|transaction_id|ref/]);
  const balCol = findColumn(headers, [/^balance$/, /running.*balance/]);
  const catCol = findColumn(headers, [/^category$/, /^type$/]);

  const rows = [];
  let firstBalance = null;
  let firstAmount = null;
  let lastBalance = null;
  let detectedCurrency = fallbackCurrency;

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    if (cols.every((c) => !c)) continue;
    const date = normalizeDateIso(dateCol >= 0 ? cols[dateCol] : cols[0]) || "1970-01-01";
    const description =
      (descCol >= 0 ? cols[descCol] : "") ||
      cols.find((c, idx) => idx !== dateCol && idx !== amtCol && /[a-zA-Z]{3}/.test(c)) ||
      `CSV Row ${i}`;
    const ccy = ((currCol >= 0 ? cols[currCol] : "") || fallbackCurrency).toUpperCase().slice(0, 3) || fallbackCurrency;
    detectedCurrency = ccy;

    let amountCents = null;
    if (debitCol >= 0 || creditCol >= 0) {
      const dr = debitCol >= 0 ? parseMoneyToCents(cols[debitCol], -1) : null;
      const cr = creditCol >= 0 ? parseMoneyToCents(cols[creditCol], 1) : null;
      if (cr !== null && cr !== 0) amountCents = cr;
      else if (dr !== null && dr !== 0) amountCents = dr;
    }
    if (amountCents === null && amtCol >= 0) {
      amountCents = parseMoneyToCents(cols[amtCol]);
    }
    if (amountCents === null && grossCol >= 0) {
      const g = parseMoneyToCents(cols[grossCol]) ?? 0;
      const f = feeCol >= 0 ? Math.abs(parseMoneyToCents(cols[feeCol]) ?? 0) : 0;
      amountCents = g - f;
    }
    if (amountCents === null) continue;

    const feeCents = feeCol >= 0 ? Math.abs(parseMoneyToCents(cols[feeCol]) ?? 0) : 0;
    const grossCents = grossCol >= 0 ? parseMoneyToCents(cols[grossCol]) : null;
    const balCents = balCol >= 0 ? parseMoneyToCents(cols[balCol]) : null;
    if (balCents !== null) {
      if (firstBalance === null) {
        firstBalance = balCents;
        firstAmount = amountCents;
      }
      lastBalance = balCents;
    }

    rows.push({
      date,
      description: description.trim(),
      amountCents,
      feeCents,
      grossCents,
      balanceCents: balCents,
      currency: ccy,
      reference: (refCol >= 0 ? cols[refCol] : "") || `CSV-${i}`,
      explicitCategory: catCol >= 0 ? cols[catCol] : undefined,
    });
  }

  const openingBalanceCents = firstBalance !== null && firstAmount !== null ? firstBalance - firstAmount : null;
  return {
    accountId: "CSV-ACCT",
    currency: detectedCurrency,
    openingBalanceCents,
    closingBalanceCents: lastBalance,
    rows,
  };
}

function parseJsonRows(raw, fallbackCurrency = "USD") {
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  const list = Array.isArray(parsed) ? parsed : parsed.transactions || [];
  const accountId = (!Array.isArray(parsed) && parsed.accountId) || "JSON-ACCT";
  const currency = ((!Array.isArray(parsed) && parsed.currency) || fallbackCurrency).toUpperCase();
  const openingBalanceCents =
    !Array.isArray(parsed) && parsed.openingBalance !== undefined
      ? parseMoneyToCents(parsed.openingBalance)
      : null;
  const closingBalanceCents =
    !Array.isArray(parsed) && parsed.closingBalance !== undefined
      ? parseMoneyToCents(parsed.closingBalance)
      : null;

  const rows = list
    .map((item, idx) => {
      const amountCents =
        item.amountCents !== undefined
          ? Math.round(Number(item.amountCents))
          : parseMoneyToCents(item.amount ?? item.net ?? item.value);
      if (amountCents === null) return null;
      return {
        date: normalizeDateIso(item.date || item.postedAt || item.createdAt) || "1970-01-01",
        description: String(item.description || item.memo || item.payee || `TXN-${idx + 1}`),
        amountCents,
        feeCents: item.fee !== undefined ? Math.abs(parseMoneyToCents(item.fee) ?? 0) : 0,
        grossCents: item.gross !== undefined ? parseMoneyToCents(item.gross) : null,
        currency: String(item.currency || currency).toUpperCase(),
        reference: String(item.reference || item.id || item.fitId || `JSON-${idx + 1}`),
        explicitCategory: item.category,
      };
    })
    .filter(Boolean);

  return { accountId, currency, openingBalanceCents, closingBalanceCents, rows };
}

export function getCalibratedSampleStatementCsv() {
  return [
    "Date,Description,Gross,Fee,Net,Currency,Reference,Balance",
    "2026-12-01,STRIPE PAYOUT INV-2026-101 ACME CLOUD,1000.00,29.30,970.70,USD,po_9001,10970.70",
    "2026-12-03,AWS CLOUD INFRASTRUCTURE BILL,-245.50,0.00,-245.50,USD,ch_aws_12,10725.20",
    "2026-12-05,STRIPE PAYOUT INV-2026-102 NORTHSTAR LABS,2500.00,72.80,2427.20,USD,po_9002,13152.40",
    "2026-12-06,VERCEL PRO HOSTING,-20.00,0.00,-20.00,USD,ch_vrc_01,13132.40",
    "2026-12-06,VERCEL PRO HOSTING,-20.00,0.00,-20.00,USD,ch_vrc_01_dup,13112.40",
    "2026-12-08,GUSTO CONTRACTOR PAYROLL,-1800.00,0.00,-1800.00,USD,ach_pay_77,11312.40",
    "2026-12-10,WISE CLIENT WIRE INV-2026-103 EUROTECH,1485.00,15.00,1470.00,USD,tr_wise_88,12782.40",
  ].join("\n");
}

export function getCalibratedSampleInvoices() {
  return [
    { id: "INV-2026-101", date: "2026-11-30", counterparty: "Acme Cloud Inc", grossAmount: 1000.0, expectedFee: 29.3, currency: "USD", reference: "INV-2026-101" },
    { id: "INV-2026-102", date: "2026-12-04", counterparty: "Northstar Labs", grossAmount: 2500.0, expectedFee: 72.8, currency: "USD", reference: "INV-2026-102" },
    { id: "INV-2026-103", date: "2026-12-09", counterparty: "Eurotech GmbH", grossAmount: 1485.0, expectedFee: 10.0, currency: "USD", reference: "INV-2026-103" },
    { id: "INV-2026-104", date: "2026-12-11", counterparty: "Helios Robotics", grossAmount: 850.0, expectedFee: 0.0, currency: "USD", reference: "INV-2026-104" },
  ];
}

export function normalizeStatement(input = {}) {
  const payload = input.sample ? getCalibratedSampleStatementCsv() : input.statement ?? input.raw ?? input.data ?? input.csv ?? input.transactions;
  if (!payload || (typeof payload === "string" && !payload.trim())) {
    throw new Error("Provide 'statement' (CSV, OFX, QBO, QIF, MT940, camt.053 XML, or JSON array) or sample=true.");
  }

  const format = input.format && input.format !== "auto" ? String(input.format).toLowerCase() : detectFormat(payload);
  const fallbackCurrency = String(input.currency || "USD").toUpperCase();

  let parsed;
  if (format === "camt053") parsed = parseCamt053(String(payload));
  else if (format === "mt940") parsed = parseMt940(String(payload));
  else if (format === "ofx" || format === "qbo" || format === "qfx") parsed = parseOfx(String(payload));
  else if (format === "qif") parsed = parseQif(String(payload));
  else if (format === "json") parsed = parseJsonRows(payload, fallbackCurrency);
  else parsed = parseCsv(String(payload), fallbackCurrency);

  const openingCents =
    input.openingBalance !== undefined ? parseMoneyToCents(input.openingBalance) : parsed.openingBalanceCents;
  const closingCents =
    input.closingBalance !== undefined ? parseMoneyToCents(input.closingBalance) : parsed.closingBalanceCents;

  const seenFingerprints = new Map();
  const duplicateAlerts = [];
  const feeAnomalies = [];
  const byCategory = {};
  let inflowsCents = 0;
  let outflowsCents = 0;
  let totalFeesCents = 0;

  const transactions = parsed.rows.map((row, index) => {
    const category = classifyTransaction(row.description, row.amountCents, row.explicitCategory);
    const merchantKey = cleanMerchantKey(row.description);
    const fingerprint = sha256Hex(`${row.date}|${row.amountCents}|${row.currency}|${merchantKey}`).slice(0, 16);

    if (seenFingerprints.has(fingerprint)) {
      duplicateAlerts.push({
        fingerprint,
        firstIndex: seenFingerprints.get(fingerprint),
        duplicateIndex: index,
        date: row.date,
        amount: centsToUsd(row.amountCents),
        description: row.description,
      });
    } else {
      seenFingerprints.set(fingerprint, index);
    }

    if (row.feeCents && row.grossCents && Math.abs(row.grossCents) > 0) {
      const feeRatioPct = round2((row.feeCents / Math.abs(row.grossCents)) * 100);
      if (feeRatioPct > 4.5) {
        feeAnomalies.push({
          reference: row.reference,
          description: row.description,
          feeRatioPct,
          feeUsd: centsToUsd(row.feeCents),
        });
      }
    }

    if (row.amountCents >= 0) inflowsCents += row.amountCents;
    else outflowsCents += Math.abs(row.amountCents);
    totalFeesCents += row.feeCents || 0;

    if (!byCategory[category]) byCategory[category] = { count: 0, netUsd: 0, cents: 0 };
    byCategory[category].count += 1;
    byCategory[category].cents += row.amountCents;
    byCategory[category].netUsd = centsToUsd(byCategory[category].cents);

    return {
      index,
      date: row.date,
      direction: row.amountCents >= 0 ? "credit" : "debit",
      amount: centsToUsd(row.amountCents),
      amountCents: row.amountCents,
      currency: row.currency,
      description: row.description,
      merchantKey,
      category,
      reference: row.reference,
      fee: row.feeCents ? centsToUsd(row.feeCents) : 0,
      fingerprint,
    };
  });

  const netChangeCents = inflowsCents - outflowsCents;
  let balanceContinuity = "NOT_PROVIDED";
  let discrepancyCents = 0;
  let expectedClosingBalance = null;
  if (openingCents !== null && closingCents !== null) {
    expectedClosingBalance = centsToUsd(openingCents + netChangeCents);
    discrepancyCents = closingCents - (openingCents + netChangeCents);
    balanceContinuity = discrepancyCents === 0 ? "PASS" : "MISMATCH";
  }

  const categoryBreakdown = Object.fromEntries(
    Object.entries(byCategory).map(([k, v]) => [k, { count: v.count, netUsd: v.netUsd }])
  );

  const coreResult = {
    detectedFormat: format,
    accountId: parsed.accountId,
    currency: parsed.currency,
    transactionCount: transactions.length,
    summary: {
      totalInflows: centsToUsd(inflowsCents),
      totalOutflows: centsToUsd(outflowsCents),
      netCashflow: centsToUsd(netChangeCents),
      totalFees: centsToUsd(totalFeesCents),
      openingBalance: openingCents !== null ? centsToUsd(openingCents) : null,
      closingBalance: closingCents !== null ? centsToUsd(closingCents) : null,
      expectedClosingBalance,
      balanceContinuity,
      discrepancy: centsToUsd(discrepancyCents),
    },
    anomalies: {
      duplicateCount: duplicateAlerts.length,
      duplicates: duplicateAlerts,
      highFeeCount: feeAnomalies.length,
      highFees: feeAnomalies,
    },
    categoryBreakdown,
    transactions,
  };

  return {
    ...coreResult,
    auditReceipt: sha256Hex(JSON.stringify({ format, count: transactions.length, summary: coreResult.summary })).slice(0, 24),
  };
}

function tokenSet(str) {
  return new Set(
    String(str || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2)
  );
}

function jaccardSimilarity(a, b) {
  const sa = tokenSet(a);
  const sb = tokenSet(b);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

function daysBetween(d1, d2) {
  const t1 = Date.parse(d1);
  const t2 = Date.parse(d2);
  if (Number.isNaN(t1) || Number.isNaN(t2)) return 999;
  return Math.abs(t1 - t2) / 86_400_000;
}

export function reconcileStatements(input = {}) {
  const useSample = Boolean(input.sample);
  const normalized = normalizeStatement(
    useSample
      ? { sample: true }
      : { statement: input.statement ?? input.raw ?? input.csv ?? input.transactions, format: input.format, currency: input.currency }
  );
  const rawInvoices = useSample ? getCalibratedSampleInvoices() : input.invoices || input.expectedEntries || [];
  if (!Array.isArray(rawInvoices) || rawInvoices.length === 0) {
    throw new Error("Provide 'invoices' array or sample=true.");
  }

  const dateWindowDays = Number(input.dateWindowDays ?? 7);
  const amountToleranceCents = Number(input.amountToleranceCents ?? 2500); // $25 tolerance for wire/FX variance

  const invoices = rawInvoices.map((inv, i) => {
    const grossCents = parseMoneyToCents(inv.grossAmount ?? inv.amount ?? 0) ?? 0;
    const expectedFeeCents = parseMoneyToCents(inv.expectedFee ?? inv.feeAmount ?? 0) ?? 0;
    return {
      id: String(inv.id || inv.reference || `INV-${i + 1}`),
      date: normalizeDateIso(inv.date || inv.dueDate || inv.issuedAt) || "1970-01-01",
      counterparty: String(inv.counterparty || inv.customer || inv.client || ""),
      reference: String(inv.reference || inv.id || ""),
      currency: String(inv.currency || normalized.currency || "USD").toUpperCase(),
      grossCents,
      expectedFeeCents,
      expectedNetCents: grossCents - expectedFeeCents,
    };
  });

  const creditTxns = normalized.transactions.filter((t) => t.amountCents > 0);
  const usedTxnIdx = new Set();
  const usedInvId = new Set();
  const matchedPairs = [];
  const feeVariances = [];

  for (const inv of invoices) {
    let best = null;
    let bestScore = -1;

    for (const tx of creditTxns) {
      if (usedTxnIdx.has(tx.index)) continue;
      if (tx.currency !== inv.currency) continue;
      const dayGap = daysBetween(inv.date, tx.date);
      if (dayGap > dateWindowDays) continue;

      const refInDesc =
        (inv.reference && tx.description.toLowerCase().includes(inv.reference.toLowerCase())) ||
        (inv.id && tx.description.toLowerCase().includes(inv.id.toLowerCase())) ||
        (inv.reference && tx.reference.toLowerCase() === inv.reference.toLowerCase());

      const exactNetDiff = Math.abs(tx.amountCents - inv.expectedNetCents);
      const grossDiff = Math.abs(tx.amountCents - inv.grossCents);
      const nameSim = jaccardSimilarity(inv.counterparty, tx.description);

      let matchType = null;
      let score = 0;
      if (refInDesc && (exactNetDiff === 0 || grossDiff === 0)) {
        matchType = "exact_reference_and_amount";
        score = 100 - dayGap;
      } else if (refInDesc && exactNetDiff <= amountToleranceCents) {
        matchType = "reference_with_fee_variance";
        score = 88 - dayGap;
      } else if (exactNetDiff === 0 && (nameSim >= 0.2 || dayGap <= 3)) {
        matchType = "net_payout_amount_and_window";
        score = 80 + nameSim * 15 - dayGap;
      } else if (nameSim >= 0.3 && exactNetDiff <= amountToleranceCents) {
        matchType = "counterparty_and_tolerant_amount";
        score = 65 + nameSim * 20 - dayGap;
      }

      if (matchType && score > bestScore) {
        bestScore = score;
        best = { tx, matchType, dayGap, netDiffCents: tx.amountCents - inv.expectedNetCents };
      }
    }

    if (best) {
      usedTxnIdx.add(best.tx.index);
      usedInvId.add(inv.id);
      const impliedFeeCents = inv.grossCents - best.tx.amountCents;
      const feeVarianceCents = impliedFeeCents - inv.expectedFeeCents;
      matchedPairs.push({
        invoiceId: inv.id,
        counterparty: inv.counterparty,
        transactionIndex: best.tx.index,
        bankReference: best.tx.reference,
        bankDate: best.tx.date,
        matchType: best.matchType,
        invoiceGrossUsd: centsToUsd(inv.grossCents),
        expectedNetUsd: centsToUsd(inv.expectedNetCents),
        settledBankUsd: best.tx.amount,
        impliedFeeUsd: centsToUsd(impliedFeeCents),
        feeVarianceUsd: centsToUsd(feeVarianceCents),
      });
      if (feeVarianceCents !== 0) {
        feeVariances.push({
          invoiceId: inv.id,
          expectedFeeUsd: centsToUsd(inv.expectedFeeCents),
          actualImpliedFeeUsd: centsToUsd(impliedFeeCents),
          varianceUsd: centsToUsd(feeVarianceCents),
        });
      }
    }
  }

  const unmatchedInvoices = invoices
    .filter((inv) => !usedInvId.has(inv.id))
    .map((inv) => ({
      invoiceId: inv.id,
      date: inv.date,
      counterparty: inv.counterparty,
      grossUsd: centsToUsd(inv.grossCents),
      expectedNetUsd: centsToUsd(inv.expectedNetCents),
      currency: inv.currency,
    }));

  const unmatchedBankCredits = creditTxns
    .filter((tx) => !usedTxnIdx.has(tx.index))
    .map((tx) => ({
      transactionIndex: tx.index,
      date: tx.date,
      amountUsd: tx.amount,
      description: tx.description,
      reference: tx.reference,
    }));

  const totalMatchedUsd = round2(matchedPairs.reduce((s, p) => s + p.settledBankUsd, 0));
  const totalUnreconciledUsd = round2(unmatchedInvoices.reduce((s, inv) => s + inv.expectedNetUsd, 0));
  const reconciliationRatePct = round2((matchedPairs.length / invoices.length) * 100);

  return {
    statementFormat: normalized.detectedFormat,
    currency: normalized.currency,
    invoiceCount: invoices.length,
    matchedCount: matchedPairs.length,
    reconciliationRatePct,
    totalMatchedUsd,
    totalUnreconciledUsd,
    matchedPairs,
    feeVariances,
    unmatchedInvoices,
    unmatchedBankCredits,
    auditReceipt: sha256Hex(JSON.stringify({ matchedCount: matchedPairs.length, totalMatchedUsd, totalUnreconciledUsd })).slice(0, 24),
  };
}

function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function exportStatement(input = {}) {
  const targetFormat = String(input.targetFormat || input.exportFormat || "journal").toLowerCase();
  if (!["ofx2", "qbo", "journal", "csv"].includes(targetFormat)) {
    throw new Error("Unsupported targetFormat. Use 'journal', 'ofx2', 'qbo', or 'csv'.");
  }
  const normalized = normalizeStatement(
    input.sample
      ? { sample: true }
      : { statement: input.statement ?? input.raw ?? input.csv ?? input.transactions, format: input.format, currency: input.currency }
  );

  let output = null;
  let balancedDoubleEntry = null;

  if (targetFormat === "journal") {
    const entries = [];
    let totalDebitsCents = 0;
    let totalCreditsCents = 0;
    const cashAccount = String(input.cashAccount || "1010 Operating Cash");

    for (const tx of normalized.transactions) {
      const absCents = Math.abs(tx.amountCents);
      const absUsd = centsToUsd(absCents);
      const offsetAccount =
        tx.amountCents >= 0
          ? tx.category === "customer_payout"
            ? "1200 Accounts Receivable"
            : "4000 Operating Revenue"
          : `5000 ${tx.category.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}`;

      const debitAccount = tx.amountCents >= 0 ? cashAccount : offsetAccount;
      const creditAccount = tx.amountCents >= 0 ? offsetAccount : cashAccount;
      totalDebitsCents += absCents;
      totalCreditsCents += absCents;

      entries.push({
        date: tx.date,
        reference: tx.reference,
        debitAccount,
        creditAccount,
        amount: absUsd,
        currency: tx.currency,
        memo: tx.description,
        fingerprint: tx.fingerprint,
      });
    }

    balancedDoubleEntry = totalDebitsCents === totalCreditsCents;
    output = {
      cashAccount,
      balanced: balancedDoubleEntry,
      totalDebitsUsd: centsToUsd(totalDebitsCents),
      totalCreditsUsd: centsToUsd(totalCreditsCents),
      entryCount: entries.length,
      entries,
    };
  } else if (targetFormat === "ofx2" || targetFormat === "qbo") {
    const trns = normalized.transactions
      .map((tx) => {
        const dt = tx.date.replace(/-/g, "") + "120000";
        const type = tx.amountCents >= 0 ? "CREDIT" : "DEBIT";
        return `          <STMTTRN>\n            <TRNTYPE>${type}</TRNTYPE>\n            <DTPOSTED>${dt}</DTPOSTED>\n            <TRNAMT>${tx.amount.toFixed(2)}</TRNAMT>\n            <FITID>${escapeXml(tx.fingerprint)}</FITID>\n            <NAME>${escapeXml(tx.description.slice(0, 32))}</NAME>\n            <MEMO>${escapeXml(tx.description)}</MEMO>\n          </STMTTRN>`;
      })
      .join("\n");
    const intuTag = targetFormat === "qbo" ? "\n      <INTU.BID>3000</INTU.BID>" : "";
    const balAmt = normalized.summary.closingBalance !== null ? normalized.summary.closingBalance.toFixed(2) : normalized.summary.netCashflow.toFixed(2);
    output = `<?xml version="1.0" encoding="UTF-8"?>\n<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>\n<OFX>\n  <SIGNONMSGSRSV1>\n    <SONRS>\n      <STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>\n      <LANGUAGE>ENG</LANGUAGE>${intuTag}\n    </SONRS>\n  </SIGNONMSGSRSV1>\n  <BANKMSGSRSV1>\n    <STMTTRNRS>\n      <TRNUID>1</TRNUID>\n      <STMTRS>\n        <CURDEF>${escapeXml(normalized.currency)}</CURDEF>\n        <BANKACCTFROM><BANKID>000000000</BANKID><ACCTID>${escapeXml(normalized.accountId)}</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>\n        <BANKTRANLIST>\n${trns}\n        </BANKTRANLIST>\n        <LEDGERBAL><BALAMT>${balAmt}</BALAMT><DTASOF>${new Date().toISOString().slice(0, 10).replace(/-/g, "")}120000</DTASOF></LEDGERBAL>\n      </STMTRS>\n    </STMTTRNRS>\n  </BANKMSGSRSV1>\n</OFX>`;
  } else {
    const csvLines = ["date,direction,amount,currency,category,reference,fingerprint,description"];
    for (const tx of normalized.transactions) {
      const safeDesc = `"${String(tx.description).replace(/"/g, '""')}"`;
      csvLines.push(
        [tx.date, tx.direction, tx.amount.toFixed(2), tx.currency, tx.category, tx.reference, tx.fingerprint, safeDesc].join(",")
      );
    }
    output = csvLines.join("\n");
  }

  return {
    sourceFormat: normalized.detectedFormat,
    targetFormat,
    transactionCount: normalized.transactionCount,
    currency: normalized.currency,
    balancedDoubleEntry,
    output,
    auditReceipt: sha256Hex(JSON.stringify({ targetFormat, count: normalized.transactionCount, receipt: normalized.auditReceipt })).slice(0, 24),
  };
}

export function validateStatementInput(body, mode = "normalize") {
  if (!body || typeof body !== "object") return "Request body must be a JSON object.";
  if (body.sample) return null;
  const raw = body.statement ?? body.raw ?? body.data ?? body.csv ?? body.transactions;
  if (!raw || (typeof raw === "string" && !raw.trim())) {
    return "Missing 'statement' (CSV, OFX, QBO, QIF, MT940, camt.053 XML, or JSON array). Pass sample: true for calibrated demo.";
  }
  if (mode === "reconcile" && (!Array.isArray(body.invoices) || body.invoices.length === 0)) {
    return "Missing 'invoices' array for reconciliation. Pass sample: true for calibrated demo.";
  }
  return null;
}

export function getSampleNormalize() {
  return normalizeStatement({ sample: true });
}

export function getSampleReconcile() {
  return reconcileStatements({ sample: true });
}

export function getSampleExport(targetFormat = "journal") {
  return exportStatement({ sample: true, targetFormat });
}
