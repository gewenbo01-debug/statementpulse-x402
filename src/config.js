/**
 * Core configuration for StatementPulse x402
 * (Deterministic Multi-Format Bank Statement Normalizer, Reconciliation & Double-Entry Export Engine).
 */

export const SERVICE_ID = "statementpulse-x402";
export const SERVICE_NAME = "StatementPulse x402";
export const SERVICE_VERSION = "1.0.0";
export const CANONICAL_URL = "https://statement.psyverse.fun";
export const GITHUB_REPO_URL = "https://github.com/gewenbo01-debug/statementpulse-x402";
export const GLAMA_CONNECTOR_URL =
  "https://glama.ai/mcp/connectors/io.github.gewenbo01-debug/statementpulse-x402";
export const GLAMA_BADGE_URL =
  "https://glama.ai/mcp/connectors/io.github.gewenbo01-debug/statementpulse-x402/badges/score.svg";
export const HUB_URL = "https://sovereign-ai.psyverse.fun";

export const PAY_TO_ADDRESS = "0x240C74A953Fc04Fe8cD713c68b53e94d9b449F8C";
export const BASE_USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const FACILITATOR_URL = process.env.X402_FACILITATOR_URL || "https://facilitator.payai.network";
export const PAYMENT_PORTAL = "https://psyverse.fun/payment";
export const PAYPAL_URL = "https://paypal.me/gewenbo888/19";

export const LICENSE_SIGNING_SECRET =
  process.env.STATEMENTPULSE_LICENSE_SECRET || "statementpulse-x402-ledger-secret-2026";

export const PRICING = {
  normalizeAtomic: "2000", // $0.002 USDC on Base
  reconcileAtomic: "3000", // $0.003 USDC on Base
  exportAtomic: "2000", // $0.002 USDC on Base
  kitUsd: 19,
  kitAtomic: 19_000_000,
};

export const SAMPLE_SCENARIOS = [
  { mode: "normalize", label: "Normalize & Audit · CSV / OFX / MT940 / camt.053" },
  { mode: "reconcile", label: "Invoice & PSP Payout Reconciliation · Fee Variance" },
  { mode: "export", label: "Double-Entry Journal / OFX v2 / QBO Export" },
];

export const EVM_PAYMENT_CHAINS = {
  base: {
    name: "Base Mainnet",
    chainId: 8453,
    rpcUrl: "https://mainnet.base.org",
    rpcUrls: ["https://mainnet.base.org", "https://base-rpc.publicnode.com", "https://1rpc.io/base"],
    tokens: { USDC: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 } },
    explorer: "https://basescan.org/tx/",
  },
  arbitrum: {
    name: "Arbitrum One",
    chainId: 42161,
    rpcUrl: "https://arb1.arbitrum.io/rpc",
    rpcUrls: ["https://arb1.arbitrum.io/rpc", "https://arbitrum-one-rpc.publicnode.com", "https://1rpc.io/arb"],
    tokens: {
      USDC: { address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", decimals: 6 },
      USDT: { address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", decimals: 6 },
    },
    explorer: "https://arbiscan.io/tx/",
  },
  optimism: {
    name: "Optimism",
    chainId: 10,
    rpcUrl: "https://mainnet.optimism.io",
    rpcUrls: ["https://mainnet.optimism.io", "https://optimism-rpc.publicnode.com", "https://1rpc.io/op"],
    tokens: {
      USDC: { address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", decimals: 6 },
      USDT: { address: "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58", decimals: 6 },
    },
    explorer: "https://optimistic.etherscan.io/tx/",
  },
  polygon: {
    name: "Polygon PoS",
    chainId: 137,
    rpcUrl: "https://polygon-bor-rpc.publicnode.com",
    rpcUrls: ["https://polygon-bor-rpc.publicnode.com", "https://1rpc.io/matic", "https://polygon-rpc.com"],
    tokens: {
      USDC: { address: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", decimals: 6 },
      USDT: { address: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", decimals: 6 },
    },
    explorer: "https://polygonscan.com/tx/",
  },
  ethereum: {
    name: "Ethereum Mainnet",
    chainId: 1,
    rpcUrl: "https://ethereum-rpc.publicnode.com",
    rpcUrls: ["https://ethereum-rpc.publicnode.com", "https://1rpc.io/eth", "https://cloudflare-eth.com"],
    tokens: {
      USDC: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6 },
      USDT: { address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6 },
    },
    explorer: "https://etherscan.io/tx/",
  },
};

export const STATEMENT_GUIDES = [
  {
    slug: "normalize-bank-csv-ofx-mt940-camt053-api",
    title: "Normalize Bank CSV, OFX, QBO, MT940 & ISO 20022 camt.053 via x402 ($0.002)",
    description:
      "Auto-detect and normalize messy bank CSV exports, legacy OFX/QFX/QBO SGML, SWIFT MT940, QIF, and ISO 20022 camt.053 XML into canonical integer-cents JSON with balance continuity checks.",
    summary:
      "LLM parsers drop decimal precision, break on European comma amounts, and silently hallucinate missing rows in MT940 or OFX SGML statements. StatementPulse parses 6 banking formats deterministically in 3ms with exact integer-cents balance verification from $0.002 Base USDC.",
    faqs: [
      {
        q: "How does StatementPulse avoid floating-point rounding errors?",
        a: "All amounts are parsed directly into integer minor units (cents) with sign normalization before summing opening/closing balances or categorizing cashflows.",
      },
      {
        q: "Which bank and PSP formats are supported out of the box?",
        a: "StatementPulse auto-detects ISO 20022 camt.053 XML, SWIFT MT940, OFX/QFX/QBO (both SGML v1 and XML v2), QIF, multi-dialect CSV (Stripe, Mercury, Wise, PayPal, Chase), and structured JSON.",
      },
    ],
  },
  {
    slug: "stripe-payout-bank-statement-reconciliation-api",
    title: "Reconcile Bank Deposits Against Invoices & Stripe Payouts ($0.003)",
    description:
      "Deterministically match bank statement deposits against open invoices and payment processor payouts with fee-deduction tolerance, date-window proximity, and variance flags.",
    summary:
      "A $1,000 invoice settles at $970.70 after Stripe's 2.9% + $0.30 fee, causing naive exact-amount matchers to fail 100% of PSP deposits. StatementPulse runs 3-pass matching across reference IDs, net-after-fee payouts, and counterparty similarity.",
    faqs: [
      {
        q: "How does fee-adjusted matching work?",
        a: "StatementPulse compares bank net deposits against invoice gross minus declared or inferred processor fees, surfacing exact fee variance in cents and generating balancing journal lines.",
      },
      {
        q: "Can I reconcile raw MT940 or CSV directly without pre-parsing?",
        a: "Yes. Pass raw CSV, OFX, MT940, QIF, or camt.053 text in the statement field alongside your invoices array.",
      },
    ],
  },
  {
    slug: "convert-csv-to-ofx-qbo-double-entry-journal",
    title: "Convert Any Bank Statement to OFX v2, QBO & Double-Entry Journals ($0.002)",
    description:
      "Transform CSV, MT940, QIF, or camt.053 statements into QuickBooks Web Connect QBO, valid OFX 2.0 XML, or balanced double-entry accounting journal entries.",
    summary:
      "Stop paying $29/mo for desktop CSV-to-QBO converters that break on UTF-8 memos. StatementPulse deterministically exports valid OFX 2.0, QuickBooks QBO, or balanced debit/credit journal rows with SHA-256 audit receipts.",
    faqs: [
      {
        q: "Are exported double-entry journals guaranteed to balance?",
        a: "Yes. Every transaction emits paired debit and credit legs against the cash account and mapped expense/revenue account, and the engine verifies totalDebits equals totalCredits to the cent.",
      },
      {
        q: "What QuickBooks bank ID (INTU.BID) does QBO export include?",
        a: "QBO exports embed standard QuickBooks Web Connect headers including INTU.BID, CURDEF, ACCTID, and deterministic FITID keys to prevent duplicate imports.",
      },
    ],
  },
  {
    slug: "iso-20022-camt053-swift-mt940-parser-mcp",
    title: "Zero-Dependency ISO 20022 camt.053 & SWIFT MT940 Parser for MCP Agents",
    description:
      "Connect Claude, Cursor, or OpenClaw to a read-only Streamable HTTP or stdio MCP server that parses European camt.053 XML and SWIFT MT940 corporate bank statements.",
    summary:
      "Corporate treasury agents need deterministic verification of :60F:/:62F: MT940 balances and ISO 20022 <Ntry> credit/debit indicators. StatementPulse exposes 6 read-only MCP tools with strict schemas and zero external network calls.",
    faqs: [
      {
        q: "Does StatementPulse upload bank statements to third-party servers or LLMs?",
        a: "No. Parsing, balance auditing, and reconciliation execute 100% deterministically in pure Node.js with zero third-party API calls, and you can self-host via the $19 kit or npx stdio CLI.",
      },
      {
        q: "How are duplicate transactions detected across overlapping exports?",
        a: "Each normalized entry receives a SHA-256 fingerprint combining posting date, minor-unit signed amount, currency, and normalized merchant narrative.",
      },
    ],
  },
  {
    slug: "self-hosted-bookkeeping-ledger-kit-node",
    title: "Self-Hosted Multi-Format Ledger & Reconciliation Kit ($19 One-Time)",
    description:
      "Embed deterministic CSV, OFX/QBO, QIF, MT940, and camt.053 normalization plus 3-pass invoice reconciliation directly inside your SaaS or ERP pipeline.",
    summary:
      "Ship production bank-statement ingestion without external SaaS fees or LLM hallucinations. Unlock the 8-file zero-dependency StatementPulse Ledger Kit for $19 USDC/USDT across 5 EVM chains or PayPal.",
    faqs: [
      {
        q: "What is included in the $19 StatementPulse Ledger Kit ZIP?",
        a: "Eight zero-dependency Node.js/CLI/MCP files covering format auto-detection, integer-cents parsers for 6 banking formats, balance continuity audit, 3-pass invoice reconciliation, and OFX/QBO/journal exporters.",
      },
      {
        q: "Which blockchains unlock the kit automatically?",
        a: "Submit any $19+ USDC or USDT transaction hash on Base, Arbitrum, Optimism, Polygon, or Ethereum to /api/verify-tx for instant HMAC-signed ZIP download.",
      },
    ],
  },
];
