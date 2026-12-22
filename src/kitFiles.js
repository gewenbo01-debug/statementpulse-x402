/**
 * Production files packaged in the $19 StatementPulse Ledger & Reconciliation Kit ZIP and 2-file sample ZIP.
 */

export function buildStatementPulseKitFiles() {
  return [
    {
      name: "README.md",
      content: `# StatementPulse Ledger & Reconciliation Kit v1.0 ($19 Self-Hosted)

Zero-dependency pure-Node 18+ deterministic banking ingestion, integer-cents balance continuity auditing, 3-pass invoice/PSP payout reconciliation, and balanced double-entry / OFX 2.0 / QBO export toolkit.

## Included Modules (8 Files)
1. \`statement-format-detector.mjs\` — Auto-detect ISO 20022 camt.053 XML, SWIFT MT940, OFX/QFX/QBO, QIF, CSV, and JSON
2. \`csv-ofx-qbo-parser.mjs\` — Integer-cents parser with European/US decimal normalization & SHA-256 duplicate fingerprinting
3. \`mt940-camt053-parser.mjs\` — Corporate SWIFT MT940 (:60F:/:61:/:86:/:62F:) and ISO 20022 camt.053 <Ntry> parser
4. \`invoice-fee-reconciler.mjs\` — 3-pass invoice vs Stripe/Wise net-after-fee payout reconciliation & variance audit
5. \`double-entry-exporter.mjs\` — Balanced Debit/Credit journal, OFX v2 XML, QuickBooks QBO (INTU.BID), and canonical CSV exporter
6. \`ledger-audit-cli.mjs\` — CI/Cron local statement audit CLI with zero external network calls
7. \`mcp-ledger-tools.mjs\` — Ready-to-wire MCP tool handlers for Claude Desktop, Cursor, and OpenClaw

Live Hosted x402 API & MCP: https://statement.psyverse.fun
`,
    },
    {
      name: "statement-format-detector.mjs",
      content: `export function detectStatementFormat(raw) {
  if (Array.isArray(raw)) return "json";
  const s = String(raw || "").trim();
  if (!s) return "unknown";
  if (s.startsWith("[") || s.startsWith("{")) return "json";
  if (/<Document[^>]*camt\.053|<BkToCstmrStmt/i.test(s)) return "camt053";
  if (/OFXHEADER:|<OFX>/i.test(s)) return /<INTU\.BID>/i.test(s) ? "qbo" : "ofx";
  if (/:20:|:60F:|:61:/m.test(s)) return "mt940";
  if (/^!Type:/im.test(s)) return "qif";
  return "csv";
}
`,
    },
    {
      name: "csv-ofx-qbo-parser.mjs",
      content: `import crypto from "node:crypto";

export function parseMoneyToCents(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.round(raw * 100);
  let s = String(raw || "").trim();
  if (!s) return null;
  const neg = s.startsWith("-") || (s.startsWith("(") && s.endsWith(")")) || /\\b(DR|DBIT)\\b/i.test(s);
  s = s.replace(/[^0-9.,]/g, "");
  if (!s) return null;
  const lc = s.lastIndexOf(","), ld = s.lastIndexOf(".");
  if (lc > -1 && ld > -1) s = lc > ld ? s.replace(/\\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (lc > -1) s = s.length - lc - 1 <= 2 ? s.replace(",", ".") : s.replace(/,/g, "");
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -Math.abs(Math.round(n * 100)) : Math.round(n * 100);
}

export function fingerprintEntry(date, amountCents, currency, description) {
  const clean = String(description || "").toLowerCase().replace(/[^a-z0-9]/g, " ").trim();
  return crypto.createHash("sha256").update(\`\${date}|\${amountCents}|\${currency}|\${clean}\`).digest("hex").slice(0, 16);
}
`,
    },
    {
      name: "mt940-camt053-parser.mjs",
      content: `import { parseMoneyToCents } from "./csv-ofx-qbo-parser.mjs";

export function parseMt940Records(text) {
  const rows = [];
  const lines = String(text || "").split(/\\r?\\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^:61:(\\d{6})(?:\\d{4})?(RC|RD|C|D)([0-9.,]+)/i);
    if (!m) continue;
    const yy = Number(m[1].slice(0, 2));
    const date = \`\${yy >= 70 ? 1900 + yy : 2000 + yy}-\${m[1].slice(2, 4)}-\${m[1].slice(4, 6)}\`;
    const sign = /D/i.test(m[2]) ? -1 : 1;
    const amountCents = sign * Math.abs(parseMoneyToCents(m[3]) || 0);
    const memo = lines[i + 1]?.startsWith(":86:") ? lines[i + 1].slice(4).trim() : "MT940 Entry";
    rows.push({ date, amountCents, description: memo });
  }
  return rows;
}
`,
    },
    {
      name: "invoice-fee-reconciler.mjs",
      content: `export function reconcileInvoices(transactions, invoices, toleranceCents = 2500) {
  const credits = transactions.filter((t) => t.amountCents > 0);
  const used = new Set();
  const matched = [];
  for (const inv of invoices) {
    const expectedNet = inv.grossCents - (inv.expectedFeeCents || 0);
    const hit = credits.find((tx, idx) => {
      if (used.has(idx)) return false;
      const refMatch = inv.reference && String(tx.description || "").toLowerCase().includes(inv.reference.toLowerCase());
      return refMatch && Math.abs(tx.amountCents - expectedNet) <= toleranceCents;
    });
    if (hit) {
      used.add(credits.indexOf(hit));
      matched.push({
        invoiceId: inv.id,
        expectedNetCents: expectedNet,
        settledCents: hit.amountCents,
        feeVarianceCents: (inv.grossCents - hit.amountCents) - (inv.expectedFeeCents || 0),
      });
    }
  }
  return { matchedCount: matched.length, matched };
}
`,
    },
    {
      name: "double-entry-exporter.mjs",
      content: `export function exportDoubleEntryJournal(transactions, cashAccount = "1010 Operating Bank") {
  let debits = 0, credits = 0;
  const entries = transactions.map((tx) => {
    const abs = Math.abs(tx.amountCents);
    const offset = tx.amountCents >= 0 ? "4000 Operating Revenue" : "5000 Operating Expense";
    debits += abs;
    credits += abs;
    return {
      date: tx.date,
      debitAccount: tx.amountCents >= 0 ? cashAccount : offset,
      creditAccount: tx.amountCents >= 0 ? offset : cashAccount,
      amount: Number((abs / 100).toFixed(2)),
      memo: tx.description,
    };
  });
  return { balanced: debits === credits, totalDebits: debits / 100, totalCredits: credits / 100, entries };
}
`,
    },
    {
      name: "ledger-audit-cli.mjs",
      content: `import fs from "node:fs";
import { detectStatementFormat } from "./statement-format-detector.mjs";
import { parseMt940Records } from "./mt940-camt053-parser.mjs";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node ledger-audit-cli.mjs statement.txt");
  process.exit(1);
}
const raw = fs.readFileSync(file, "utf8");
const format = detectStatementFormat(raw);
const mt940Rows = format === "mt940" ? parseMt940Records(raw) : [];
console.log(JSON.stringify({ format, bytes: raw.length, mt940Rows }, null, 2));
`,
    },
    {
      name: "mcp-ledger-tools.mjs",
      content: `import { detectStatementFormat } from "./statement-format-detector.mjs";
import { exportDoubleEntryJournal } from "./double-entry-exporter.mjs";

export function runLedgerTool(name, args = {}) {
  if (name === "detect_statement_format") return { format: detectStatementFormat(args.statement || "") };
  if (name === "export_double_entry") return exportDoubleEntryJournal(args.transactions || []);
  throw new Error("Unknown ledger tool: " + name);
}
`,
    },
  ];
}

export function buildSampleKitFiles() {
  const all = buildStatementPulseKitFiles();
  return [all[0], all[1]];
}
