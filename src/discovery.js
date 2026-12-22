/**
 * Discovery descriptors for StatementPulse x402:
 * /.well-known/x402.json, /.well-known/mcp.json, /openapi.json, /llms.txt
 */

import {
  BASE_USDC_ADDRESS,
  CANONICAL_URL,
  GITHUB_REPO_URL,
  HUB_URL,
  PAYMENT_PORTAL,
  PAY_TO_ADDRESS,
  PRICING,
  SAMPLE_SCENARIOS,
  SERVICE_ID,
  SERVICE_NAME,
  SERVICE_VERSION,
} from "./config.js";
import { getSampleExport, getSampleNormalize, getSampleReconcile } from "./statementEngine.js";

function buildAccept(amountAtomic, description, resourceUrl) {
  return [
    {
      scheme: "exact",
      network: "eip155:8453",
      amount: String(amountAtomic),
      asset: BASE_USDC_ADDRESS,
      payTo: PAY_TO_ADDRESS,
      maxTimeoutSeconds: 120,
      extra: {
        name: "USD Coin",
        version: "2",
        resource: resourceUrl,
        description,
      },
    },
  ];
}

export function buildX402Catalog(baseUrl = CANONICAL_URL) {
  const endpoints = [
    {
      method: "POST",
      url: `${baseUrl}/api/statement/normalize`,
      pricing: "$0.002 USDC (Base)",
      description:
        "Auto-detect and normalize CSV, OFX, QBO, QIF, SWIFT MT940, and ISO 20022 camt.053 statements into integer-cents JSON with duplicate & balance checks ($0.002 Base USDC)",
      accepts: buildAccept(
        PRICING.normalizeAtomic,
        "Normalize CSV/OFX/QBO/MT940/camt.053 bank statement & audit balance ($0.002 Base USDC)",
        `${baseUrl}/api/statement/normalize`
      ),
    },
    {
      method: "POST",
      url: `${baseUrl}/api/statement/reconcile`,
      pricing: "$0.003 USDC (Base)",
      description:
        "3-pass deterministic reconciliation of bank deposits against open invoices & Stripe/Wise payouts with fee variance detection ($0.003 Base USDC)",
      accepts: buildAccept(
        PRICING.reconcileAtomic,
        "3-pass invoice & PSP payout reconciliation with fee variance audit ($0.003 Base USDC)",
        `${baseUrl}/api/statement/reconcile`
      ),
    },
    {
      method: "POST",
      url: `${baseUrl}/api/statement/export`,
      pricing: "$0.002 USDC (Base)",
      description:
        "Export any bank statement into balanced double-entry accounting journals, OFX v2 XML, QuickBooks QBO, or canonical CSV ($0.002 Base USDC)",
      accepts: buildAccept(
        PRICING.exportAtomic,
        "Export bank statement to double-entry journal, OFX v2, or QBO ($0.002 Base USDC)",
        `${baseUrl}/api/statement/export`
      ),
    },
  ];

  return {
    version: "x402/2",
    x402Version: 2,
    service: `${SERVICE_NAME} — Multi-Format Bank Statement Normalizer, Reconciliation & Double-Entry Export Engine`,
    payTo: PAY_TO_ADDRESS,
    network: "eip155:8453",
    sampleUrl: `${baseUrl}/api/sample/normalize`,
    resources: [
      `${baseUrl}/api/statement/normalize`,
      `${baseUrl}/api/statement/reconcile`,
      `${baseUrl}/api/statement/export`,
    ],
    accepts: endpoints[0].accepts,
    endpoints,
    discovery: {
      mcp: `${baseUrl}/mcp`,
      mcpManifest: `${baseUrl}/.well-known/mcp.json`,
      openapi: `${baseUrl}/openapi.json`,
      llms: `${baseUrl}/llms.txt`,
    },
    hub: HUB_URL,
  };
}

export function buildMcpManifest(baseUrl = CANONICAL_URL) {
  return {
    name: SERVICE_ID,
    displayName: SERVICE_NAME,
    version: SERVICE_VERSION,
    description:
      "Deterministic CSV, OFX, QBO, QIF, MT940, and ISO 20022 camt.053 bank statement normalizer, invoice reconciler, and ledger exporter.",
    url: baseUrl,
    remotes: [{ type: "streamable-http", url: `${baseUrl}/mcp` }],
    x402: {
      network: "eip155:8453",
      asset: BASE_USDC_ADDRESS,
      payTo: PAY_TO_ADDRESS,
      endpoints: [
        { path: "/api/statement/normalize", method: "POST", priceUsd: "0.002", amountAtomic: PRICING.normalizeAtomic },
        { path: "/api/statement/reconcile", method: "POST", priceUsd: "0.003", amountAtomic: PRICING.reconcileAtomic },
        { path: "/api/statement/export", method: "POST", priceUsd: "0.002", amountAtomic: PRICING.exportAtomic },
      ],
    },
    repository: GITHUB_REPO_URL,
  };
}

export function buildOpenApiSpec(baseUrl = CANONICAL_URL) {
  const sampleNorm = getSampleNormalize();
  const sampleRec = getSampleReconcile();
  const sampleExp = getSampleExport("journal");
  return {
    openapi: "3.1.0",
    info: {
      title: SERVICE_NAME,
      version: SERVICE_VERSION,
      description:
        "Zero-dependency deterministic bank statement normalizer (CSV, OFX, QBO, QIF, MT940, camt.053), 3-pass invoice/PSP reconciler, and double-entry ledger exporter.",
      contact: {
        name: "Psyverse",
        url: PAYMENT_PORTAL,
      },
      "x-guidance": `1. Test FREE /api/health, /api/sample/normalize, /api/sample/reconcile, /api/sample/export, or /mcp first. 2. Paid x402 routes require EIP-3009 USDC on Base (eip155:8453) to ${PAY_TO_ADDRESS} via PAYMENT-SIGNATURE ($0.002-$0.003). 3. Unlock the $19 StatementPulse Ledger Kit ZIP via POST /api/verify-tx.`,
    },
    servers: [{ url: baseUrl }],
    paths: {
      "/api/health": {
        get: {
          operationId: "getHealth",
          summary: "Service health and endpoint pricing",
          security: [],
          responses: { "200": { description: "Healthy service status JSON" } },
        },
      },
      "/api/sample/normalize": {
        get: {
          operationId: "getSampleNormalize",
          summary: "Deterministic offline bank statement normalization & balance continuity sample",
          security: [],
          responses: { "200": { description: "Normalized statement JSON", content: { "application/json": { example: sampleNorm } } } },
        },
      },
      "/api/sample/reconcile": {
        get: {
          operationId: "getSampleReconcile",
          summary: "Deterministic offline invoice & Stripe payout reconciliation sample",
          security: [],
          responses: { "200": { description: "Reconciliation report JSON", content: { "application/json": { example: sampleRec } } } },
        },
      },
      "/api/sample/export": {
        get: {
          operationId: "getSampleExport",
          summary: "Deterministic offline double-entry journal / OFX v2 / QBO export sample",
          security: [],
          responses: { "200": { description: "Exported ledger JSON", content: { "application/json": { example: sampleExp } } } },
        },
      },
      "/api/statement/normalize": {
        post: {
          operationId: "normalizeBankStatement",
          summary: "Normalize CSV/OFX/QBO/QIF/MT940/camt.053 into canonical integer-cents JSON ($0.002 Base USDC)",
          "x-payment-info": {
            protocols: [{ x402: { network: "eip155:8453", asset: "USDC" } }],
            price: { mode: "fixed", amount: "0.002", currency: "USD" },
          },
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    statement: { type: "string", description: "Raw CSV, OFX, QBO, QIF, MT940, or camt.053 XML" },
                    format: { type: "string", default: "auto" },
                    currency: { type: "string", default: "USD" },
                    sample: { type: "boolean", default: true },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "Normalized bank statement JSON", content: { "application/json": { example: sampleNorm } } },
            "402": { description: "x402 Payment Required ($0.002 USDC Base)" },
          },
        },
      },
      "/api/statement/reconcile": {
        post: {
          operationId: "reconcileBankStatement",
          summary: "Reconcile bank deposits against open invoices & PSP payouts ($0.003 Base USDC)",
          "x-payment-info": {
            protocols: [{ x402: { network: "eip155:8453", asset: "USDC" } }],
            price: { mode: "fixed", amount: "0.003", currency: "USD" },
          },
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    statement: { type: "string" },
                    invoices: { type: "array", items: { type: "object" } },
                    dateWindowDays: { type: "number", default: 7 },
                    amountToleranceCents: { type: "number", default: 2500 },
                    sample: { type: "boolean", default: true },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "3-pass reconciliation result JSON", content: { "application/json": { example: sampleRec } } },
            "402": { description: "x402 Payment Required ($0.003 USDC Base)" },
          },
        },
      },
      "/api/statement/export": {
        post: {
          operationId: "exportBankStatement",
          summary: "Export bank statement to double-entry journal, OFX v2, QBO, or CSV ($0.002 Base USDC)",
          "x-payment-info": {
            protocols: [{ x402: { network: "eip155:8453", asset: "USDC" } }],
            price: { mode: "fixed", amount: "0.002", currency: "USD" },
          },
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    statement: { type: "string" },
                    targetFormat: { type: "string", enum: ["journal", "ofx2", "qbo", "csv"], default: "journal" },
                    cashAccount: { type: "string", default: "1010 Operating Bank" },
                    sample: { type: "boolean", default: true },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "Exported ledger output JSON", content: { "application/json": { example: sampleExp } } },
            "402": { description: "x402 Payment Required ($0.002 USDC Base)" },
          },
        },
      },
      "/mcp": {
        post: {
          operationId: "callMcp",
          summary: "Streamable HTTP MCP endpoint",
          security: [],
          responses: { "200": { description: "JSON-RPC 2.0 MCP response" } },
        },
      },
    },
  };
}

export function buildLlmsTxt(baseUrl = CANONICAL_URL) {
  return `# ${SERVICE_NAME}
> Deterministic Multi-Format Bank Statement Normalizer (CSV, OFX, QBO, QIF, MT940, camt.053), Reconciliation & Double-Entry Export API via Base USDC x402 & MCP.

## Base URL
${baseUrl}

## Free Endpoints
- GET ${baseUrl}/api/health
- GET ${baseUrl}/api/sample/normalize
- GET ${baseUrl}/api/sample/reconcile
- GET ${baseUrl}/api/sample/export
- GET ${baseUrl}/api/sample-kit
- POST ${baseUrl}/mcp (Streamable HTTP MCP, 6 read-only tools)

## Paid x402 Endpoints (Base USDC eip155:8453 -> ${PAY_TO_ADDRESS})
- POST/GET ${baseUrl}/api/statement/normalize ($0.002 USDC) — Auto-detect & normalize 6 bank statement formats into integer-cents JSON
- POST/GET ${baseUrl}/api/statement/reconcile ($0.003 USDC) — 3-pass invoice & Stripe/Wise payout reconciliation with fee variance detection
- POST/GET ${baseUrl}/api/statement/export ($0.002 USDC) — Export to balanced double-entry journals, OFX v2 XML, QBO, or CSV

## Self-Hosted StatementPulse Ledger Kit ($19 USDC/USDT on Base/Arbitrum/Optimism/Polygon/Ethereum or PayPal)
- POST ${baseUrl}/api/verify-tx {"chain":"base","txHash":"0x..."}
- Bundle Hub ($59): ${HUB_URL}
- Scenarios: ${SAMPLE_SCENARIOS.map((s) => s.mode).join(", ")}
`;
}
