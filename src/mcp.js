/**
 * Streamable HTTP & stdio MCP Server for StatementPulse x402.
 */

import {
  CANONICAL_URL,
  PRICING,
  SERVICE_ID,
  SERVICE_NAME,
  SERVICE_VERSION,
} from "./config.js";
import {
  exportStatement,
  getSampleExport,
  getSampleNormalize,
  getSampleReconcile,
  normalizeStatement,
  reconcileStatements,
  validateStatementInput,
} from "./statementEngine.js";
import { buildPaymentRequiredBody, extractPaymentHeader, verifyAndSettleX402 } from "./x402.js";

const TOOL_LIST = [
  {
    name: "normalize_bank_statement",
    description:
      "Auto-detect and normalize bank CSV, OFX/QFX/QBO, QIF, SWIFT MT940, or ISO 20022 camt.053 statements into canonical integer-cents JSON with duplicate & balance continuity checks.",
    annotations: {
      title: "Multi-Format Bank Statement Normalizer",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        statement: { type: "string", description: "Raw CSV, OFX, QBO, QIF, MT940, or camt.053 XML text" },
        format: { type: "string", enum: ["auto", "csv", "ofx", "qbo", "qif", "mt940", "camt053", "json"], description: "Optional explicit input format" },
        currency: { type: "string", description: "Fallback ISO 4217 currency (default USD)" },
        sample: { type: "boolean", description: "Use calibrated sample multi-payout CSV statement" },
      },
    },
  },
  {
    name: "reconcile_statement_invoices",
    description:
      "Run 3-pass deterministic reconciliation of bank deposits against open invoices and Stripe/Wise payouts with fee-adjusted tolerance and variance flags.",
    annotations: {
      title: "Invoice & PSP Payout Reconciler",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        statement: { type: "string", description: "Raw bank statement text" },
        invoices: { type: "array", items: { type: "object" }, description: "Invoices array [{ id, date, counterparty, grossAmount, expectedFee, currency, reference }]" },
        dateWindowDays: { type: "number", minimum: 0, maximum: 90, description: "Max settlement date gap in days (default 7)" },
        amountToleranceCents: { type: "number", minimum: 0, description: "Max net variance tolerance in cents (default 2500)" },
        sample: { type: "boolean", description: "Use calibrated sample statement & invoice set" },
      },
    },
  },
  {
    name: "export_statement_ledger",
    description:
      "Convert any CSV, OFX, QBO, QIF, MT940, or camt.053 statement into balanced double-entry accounting journals, OFX 2.0 XML, QuickBooks QBO, or canonical CSV.",
    annotations: {
      title: "Double-Entry & OFX/QBO Ledger Exporter",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        statement: { type: "string", description: "Raw bank statement text" },
        targetFormat: { type: "string", enum: ["journal", "ofx2", "qbo", "csv"], description: "Target output format (default journal)" },
        cashAccount: { type: "string", description: "Ledger cash account name for double-entry export" },
        sample: { type: "boolean", description: "Use calibrated sample statement" },
      },
    },
  },
  {
    name: "get_statementpulse_health",
    description: "Check StatementPulse x402 deterministic banking parser status and endpoint pricing.",
    annotations: {
      title: "StatementPulse Service Health",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: "preview_statementpulse_sample",
    description: "Return calibrated offline sample outputs for statement normalization, invoice reconciliation, or double-entry export.",
    annotations: {
      title: "StatementPulse Sample Preview",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        mode: { type: "string", enum: ["normalize", "reconcile", "export"], description: "Sample scenario to return" },
        targetFormat: { type: "string", enum: ["journal", "ofx2", "qbo", "csv"], description: "Export format when mode=export" },
      },
    },
  },
  {
    name: "get_statementpulse_pricing",
    description: "Return Base USDC x402 per-call pricing ($0.002-$0.003) and $19 5-chain self-hosted StatementPulse Ledger Kit details.",
    annotations: {
      title: "StatementPulse Pricing & Kit Info",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
];

export const MCP_TOOLS = TOOL_LIST;

function jsonContent(obj) {
  return { content: [{ type: "text", text: JSON.stringify(obj, null, 2) }] };
}

export async function handleMcpRequest(rpc, { baseUrl = CANONICAL_URL, headers = {} } = {}) {
  if (!rpc || typeof rpc !== "object") {
    return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } };
  }
  const { id, method, params } = rpc;
  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return null;
  }
  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: SERVICE_ID, version: SERVICE_VERSION },
      },
    };
  }
  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: TOOL_LIST } };
  }
  if (method === "tools/call") {
    const toolName = params?.name;
    const args = params?.arguments || {};
    try {
      if (toolName === "get_statementpulse_health") {
        return {
          jsonrpc: "2.0",
          id,
          result: jsonContent({
            ok: true,
            service: SERVICE_ID,
            name: SERVICE_NAME,
            version: SERVICE_VERSION,
            canonicalUrl: CANONICAL_URL,
            runtime: "pure-node-zero-dep",
            supportedFormats: ["csv", "ofx", "qbo", "qif", "mt940", "camt053", "json"],
          }),
        };
      }
      if (toolName === "preview_statementpulse_sample") {
        const mode = String(args.mode || "normalize");
        const data =
          mode === "reconcile"
            ? getSampleReconcile()
            : mode === "export"
            ? getSampleExport(args.targetFormat || "journal")
            : getSampleNormalize();
        return { jsonrpc: "2.0", id, result: jsonContent(data) };
      }
      if (toolName === "get_statementpulse_pricing") {
        return {
          jsonrpc: "2.0",
          id,
          result: jsonContent({
            service: SERVICE_NAME,
            network: "eip155:8453",
            endpoints: [
              { path: "/api/statement/normalize", usd: 0.002 },
              { path: "/api/statement/reconcile", usd: 0.003 },
              { path: "/api/statement/export", usd: 0.002 },
            ],
            selfHostedKitUsd: PRICING.kitUsd,
            url: `${baseUrl}/#kit`,
          }),
        };
      }

      const paymentPayload = extractPaymentHeader(headers);

      if (toolName === "normalize_bank_statement") {
        if (args.sample === true || (!args.statement && !args.raw && !args.csv)) {
          return { jsonrpc: "2.0", id, result: jsonContent(normalizeStatement({ ...args, sample: true })) };
        }
        const errMsg = validateStatementInput(args, "normalize");
        if (errMsg) return { jsonrpc: "2.0", id, result: { isError: true, ...jsonContent({ error: errMsg }) } };
        if (paymentPayload) {
          const settled = await verifyAndSettleX402({
            paymentPayload,
            amountAtomic: PRICING.normalizeAtomic,
            resourceUrl: `${baseUrl}/api/statement/normalize`,
            description: "Normalize CSV/OFX/QBO/MT940/camt.053 bank statement ($0.002 Base USDC)",
          });
          if (!settled.ok) {
            return {
              jsonrpc: "2.0",
              id,
              result: {
                isError: true,
                ...jsonContent(
                  buildPaymentRequiredBody({
                    amountAtomic: PRICING.normalizeAtomic,
                    resourceUrl: `${baseUrl}/api/statement/normalize`,
                    description: "Normalize CSV/OFX/QBO/MT940/camt.053 bank statement ($0.002 Base USDC)",
                  })
                ),
              },
            };
          }
        }
        return { jsonrpc: "2.0", id, result: jsonContent(normalizeStatement(args)) };
      }

      if (toolName === "reconcile_statement_invoices") {
        if (args.sample === true || (!args.statement && !Array.isArray(args.invoices))) {
          return { jsonrpc: "2.0", id, result: jsonContent(reconcileStatements({ ...args, sample: true })) };
        }
        const errMsg = validateStatementInput(args, "reconcile");
        if (errMsg) return { jsonrpc: "2.0", id, result: { isError: true, ...jsonContent({ error: errMsg }) } };
        if (paymentPayload) {
          const settled = await verifyAndSettleX402({
            paymentPayload,
            amountAtomic: PRICING.reconcileAtomic,
            resourceUrl: `${baseUrl}/api/statement/reconcile`,
            description: "3-pass invoice & PSP payout reconciliation ($0.003 Base USDC)",
          });
          if (!settled.ok) {
            return {
              jsonrpc: "2.0",
              id,
              result: {
                isError: true,
                ...jsonContent(
                  buildPaymentRequiredBody({
                    amountAtomic: PRICING.reconcileAtomic,
                    resourceUrl: `${baseUrl}/api/statement/reconcile`,
                    description: "3-pass invoice & PSP payout reconciliation ($0.003 Base USDC)",
                  })
                ),
              },
            };
          }
        }
        return { jsonrpc: "2.0", id, result: jsonContent(reconcileStatements(args)) };
      }

      if (toolName === "export_statement_ledger") {
        if (args.sample === true || (!args.statement && !args.raw && !args.csv)) {
          return { jsonrpc: "2.0", id, result: jsonContent(exportStatement({ ...args, sample: true })) };
        }
        const errMsg = validateStatementInput(args, "export");
        if (errMsg) return { jsonrpc: "2.0", id, result: { isError: true, ...jsonContent({ error: errMsg }) } };
        if (paymentPayload) {
          const settled = await verifyAndSettleX402({
            paymentPayload,
            amountAtomic: PRICING.exportAtomic,
            resourceUrl: `${baseUrl}/api/statement/export`,
            description: "Export bank statement to double-entry journal, OFX v2, or QBO ($0.002 Base USDC)",
          });
          if (!settled.ok) {
            return {
              jsonrpc: "2.0",
              id,
              result: {
                isError: true,
                ...jsonContent(
                  buildPaymentRequiredBody({
                    amountAtomic: PRICING.exportAtomic,
                    resourceUrl: `${baseUrl}/api/statement/export`,
                    description: "Export bank statement to double-entry journal, OFX v2, or QBO ($0.002 Base USDC)",
                  })
                ),
              },
            };
          }
        }
        return { jsonrpc: "2.0", id, result: jsonContent(exportStatement(args)) };
      }

      return { jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown tool: ${toolName}` } };
    } catch (err) {
      return { jsonrpc: "2.0", id, result: { isError: true, ...jsonContent({ error: err?.message || "Tool execution failed" }) } };
    }
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
}
