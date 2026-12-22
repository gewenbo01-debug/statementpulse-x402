/**
 * Shared HTTP router for Aliyun FC Gateway, Vercel Serverless (api/index.js), and local Node server (server.js).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CANONICAL_URL,
  PAY_TO_ADDRESS,
  PRICING,
  SERVICE_ID,
  SERVICE_NAME,
  SERVICE_VERSION,
  STATEMENT_GUIDES,
} from "./config.js";
import { buildLlmsTxt, buildMcpManifest, buildOpenApiSpec, buildX402Catalog } from "./discovery.js";
import { MCP_TOOLS, handleMcpRequest } from "./mcp.js";
import { renderBadgeSvg, renderGuidePage, renderHomePage, renderReportPage } from "./pages.js";
import {
  exportStatement,
  getCalibratedSampleInvoices,
  getCalibratedSampleStatementCsv,
  getSampleExport,
  getSampleNormalize,
  getSampleReconcile,
  normalizeStatement,
  reconcileStatements,
  validateStatementInput,
} from "./statementEngine.js";
import {
  buildSampleZipBuffer,
  buildZipBuffer,
  getKitManifest,
  verifyKitToken,
  verifyOnChainStablecoinOrder,
} from "./txVerifier.js";
import {
  buildCompactPaymentHeader,
  buildPaymentRequiredBody,
  encodeBase64Json,
  extractPaymentHeader,
  verifyAndSettleX402,
} from "./x402.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "..", "public");

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, PAYMENT-SIGNATURE, X-PAYMENT, Authorization",
    "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE",
    ...extra,
  };
}

function sendRaw(req, res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, corsHeaders(headers));
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  res.end(body);
}

function sendJson(req, res, statusCode, data, extraHeaders = {}) {
  sendRaw(req, res, statusCode, JSON.stringify(data, null, 2), {
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
}

function sendHtml(req, res, statusCode, html) {
  sendRaw(req, res, statusCode, html, {
    "Content-Type": "text/html; charset=utf-8",
  });
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function getBaseUrl(req) {
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  if (host.includes("statement.psyverse.fun")) return CANONICAL_URL;
  if (!host) return CANONICAL_URL;
  const proto =
    req.headers["x-forwarded-proto"] ||
    (host.startsWith("127.0.0.1") || host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

async function handlePaidX402Route({
  req,
  res,
  baseUrl,
  amountAtomic,
  description,
  bazaarMeta,
  validateInput,
  runner,
}) {
  const resourceUrl = `${baseUrl}${new URL(req.url, baseUrl).pathname}`;
  const paymentPayload = extractPaymentHeader(req.headers);

  if (!paymentPayload) {
    const body = buildPaymentRequiredBody({ amountAtomic, resourceUrl, description, bazaarMeta });
    const encoded = encodeBase64Json(body);
    return sendJson(req, res, 402, body, {
      "PAYMENT-REQUIRED":
        encoded.length <= 8192 ? encoded : buildCompactPaymentHeader({ amountAtomic, resourceUrl, description }),
    });
  }

  const inputError = validateInput ? validateInput() : null;
  if (inputError) {
    return sendJson(req, res, 400, { error: inputError });
  }

  let settled;
  try {
    settled = await verifyAndSettleX402({
      paymentPayload,
      amountAtomic,
      resourceUrl,
      description,
    });
  } catch (err) {
    return sendJson(req, res, 400, { error: err?.message || "Invalid request parameters" });
  }

  if (!settled.ok) {
    const body = {
      ...buildPaymentRequiredBody({ amountAtomic, resourceUrl, description, bazaarMeta }),
      verificationFailedReason: settled.reason,
    };
    const encoded = encodeBase64Json(body);
    return sendJson(req, res, 402, body, {
      "PAYMENT-REQUIRED":
        encoded.length <= 8192 ? encoded : buildCompactPaymentHeader({ amountAtomic, resourceUrl, description }),
    });
  }

  const result = await runner();
  const receiptHeader = encodeBase64Json({
    success: true,
    payer: settled.payer,
    settlement: settled.settlement,
  });
  return sendJson(req, res, 200, { ...result, paymentSettled: true, payer: settled.payer }, {
    "PAYMENT-RESPONSE": receiptHeader,
    "X-PAYMENT-RESPONSE": receiptHeader,
  });
}

function servePublicAsset(req, res, filename, contentType) {
  const filePath = path.join(PUBLIC_DIR, filename);
  if (!fs.existsSync(filePath)) return false;
  const buf = fs.readFileSync(filePath);
  sendRaw(req, res, 200, buf, {
    "Content-Type": contentType,
    "Cache-Control": "public, max-age=3600",
  });
  return true;
}

export async function routeRequest(req, res) {
  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders());
      res.end();
      return;
    }

    const baseUrl = getBaseUrl(req);
    const parsedUrl = new URL(req.url || "/", baseUrl);
    const pathname = parsedUrl.pathname;

    if (pathname === "/" && (req.method === "GET" || req.method === "HEAD")) {
      return sendHtml(req, res, 200, renderHomePage(baseUrl));
    }

    if (pathname === "/icon.svg" && (req.method === "GET" || req.method === "HEAD")) {
      if (servePublicAsset(req, res, "icon.svg", "image/svg+xml")) return;
    }
    if (pathname === "/og.png" && (req.method === "GET" || req.method === "HEAD")) {
      if (servePublicAsset(req, res, "og.png", "image/png")) return;
    }
    if (pathname === "/logo-400.png" && (req.method === "GET" || req.method === "HEAD")) {
      if (servePublicAsset(req, res, "logo-400.png", "image/png")) return;
    }

    if (pathname === "/robots.txt" && (req.method === "GET" || req.method === "HEAD")) {
      return sendRaw(
        req,
        res,
        200,
        `User-agent: *\nAllow: /\nSitemap: ${CANONICAL_URL}/sitemap.xml\n`,
        { "Content-Type": "text/plain; charset=utf-8" }
      );
    }

    if (pathname === "/sitemap.xml" && (req.method === "GET" || req.method === "HEAD")) {
      const urls = [
        `${CANONICAL_URL}/`,
        `${CANONICAL_URL}/report`,
        ...STATEMENT_GUIDES.map((g) => `${CANONICAL_URL}/guides/${g.slug}`),
      ];
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
        .map((u) => `  <url><loc>${u}</loc></url>`)
        .join("\n")}\n</urlset>\n`;
      return sendRaw(req, res, 200, xml, { "Content-Type": "application/xml; charset=utf-8" });
    }

    if (pathname === "/llms.txt" && (req.method === "GET" || req.method === "HEAD")) {
      return sendRaw(req, res, 200, buildLlmsTxt(baseUrl), { "Content-Type": "text/plain; charset=utf-8" });
    }

    if (
      (pathname === "/.well-known/x402.json" || pathname === "/.well-known/x402") &&
      (req.method === "GET" || req.method === "HEAD")
    ) {
      return sendJson(req, res, 200, buildX402Catalog(baseUrl));
    }

    if (pathname === "/.well-known/mcp.json" && (req.method === "GET" || req.method === "HEAD")) {
      return sendJson(req, res, 200, buildMcpManifest(baseUrl));
    }

    if (pathname === "/openapi.json" && (req.method === "GET" || req.method === "HEAD")) {
      return sendJson(req, res, 200, buildOpenApiSpec(baseUrl));
    }

    if (pathname.startsWith("/guides/") && (req.method === "GET" || req.method === "HEAD")) {
      const slug = pathname.replace("/guides/", "").replace(/\/$/, "");
      const guide = STATEMENT_GUIDES.find((g) => g.slug === slug);
      if (!guide) return sendJson(req, res, 404, { error: "Guide not found" });
      return sendHtml(req, res, 200, renderGuidePage(guide));
    }

    if (pathname === "/badge.svg" && (req.method === "GET" || req.method === "HEAD")) {
      const mode = parsedUrl.searchParams.get("mode") || "normalize";
      const svg = renderBadgeSvg({ label: `StatementPulse ${mode}`, status: "6 Formats · x402" });
      return sendRaw(req, res, 200, svg, {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      });
    }

    if (pathname === "/report" && (req.method === "GET" || req.method === "HEAD")) {
      const mode = parsedUrl.searchParams.get("mode") || "normalize";
      const report =
        mode === "reconcile"
          ? getSampleReconcile()
          : mode === "export"
          ? getSampleExport("journal")
          : getSampleNormalize();
      return sendHtml(req, res, 200, renderReportPage({ mode, report }));
    }

    if (pathname === "/api/health" && (req.method === "GET" || req.method === "HEAD")) {
      return sendJson(req, res, 200, {
        ok: true,
        service: SERVICE_ID,
        name: SERVICE_NAME,
        version: SERVICE_VERSION,
        canonicalUrl: CANONICAL_URL,
        payTo: PAY_TO_ADDRESS,
        network: "eip155:8453",
        runtime: "pure-node-zero-dep",
        supportedFormats: ["csv", "ofx", "qbo", "qif", "mt940", "camt053", "json"],
        mcpTools: MCP_TOOLS.length,
        paidEndpoints: [
          { path: "/api/statement/normalize", usd: 0.002 },
          { path: "/api/statement/reconcile", usd: 0.003 },
          { path: "/api/statement/export", usd: 0.002 },
        ],
      });
    }

    if (pathname === "/api/sample/normalize" && (req.method === "GET" || req.method === "HEAD")) {
      return sendJson(req, res, 200, getSampleNormalize());
    }
    if (pathname === "/api/sample/reconcile" && (req.method === "GET" || req.method === "HEAD")) {
      return sendJson(req, res, 200, getSampleReconcile());
    }
    if (pathname === "/api/sample/export" && (req.method === "GET" || req.method === "HEAD")) {
      const targetFormat = parsedUrl.searchParams.get("targetFormat") || "journal";
      return sendJson(req, res, 200, getSampleExport(targetFormat));
    }

    if (pathname === "/api/preview" && req.method === "POST") {
      const body = await readJsonBody(req);
      const mode = String(body.mode || "normalize").toLowerCase();
      const hasStatement = Boolean(body.statement || body.raw || body.data || body.csv || body.transactions);
      const params = hasStatement
        ? body
        : {
            ...body,
            sample: true,
            statement: getCalibratedSampleStatementCsv(),
            invoices: Array.isArray(body.invoices) ? body.invoices : getCalibratedSampleInvoices(),
          };
      const errMsg = validateStatementInput(params, mode === "reconcile" ? "reconcile" : "normalize");
      if (errMsg) return sendJson(req, res, 400, { error: errMsg });
      if (mode === "reconcile") return sendJson(req, res, 200, reconcileStatements(params));
      if (mode === "export") return sendJson(req, res, 200, exportStatement(params));
      return sendJson(req, res, 200, normalizeStatement(params));
    }

    if (pathname === "/api/kit-manifest" && (req.method === "GET" || req.method === "HEAD")) {
      return sendJson(req, res, 200, getKitManifest());
    }

    if (pathname === "/api/sample-kit" && (req.method === "GET" || req.method === "HEAD")) {
      const zip = buildSampleZipBuffer();
      return sendRaw(req, res, 200, zip, {
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="statementpulse-sample-kit.zip"',
      });
    }

    if (pathname === "/api/verify-tx" && req.method === "POST") {
      const body = await readJsonBody(req);
      const result = await verifyOnChainStablecoinOrder({ chain: body.chain, txHash: body.txHash });
      return sendJson(req, res, result.status || 200, result);
    }

    if (pathname === "/api/download-kit" && (req.method === "GET" || req.method === "HEAD")) {
      const token = parsedUrl.searchParams.get("token") || "";
      const verified = verifyKitToken(token);
      if (!verified.valid) return sendJson(req, res, 403, { error: verified.reason });
      const zip = buildZipBuffer();
      return sendRaw(req, res, 200, zip, {
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="statementpulse-ledger-kit-v1.0.zip"',
      });
    }

    // Paid x402 route 1: /api/statement/normalize ($0.002 Base USDC)
    if (pathname === "/api/statement/normalize" && (req.method === "GET" || req.method === "POST" || req.method === "HEAD")) {
      const params =
        req.method === "POST"
          ? await readJsonBody(req)
          : {
              format: parsedUrl.searchParams.get("format") || "auto",
              currency: parsedUrl.searchParams.get("currency") || "USD",
              statement: parsedUrl.searchParams.get("statement") || undefined,
              sample: parsedUrl.searchParams.get("statement") ? false : true,
            };
      const hasRaw = Boolean(params.statement ?? params.raw ?? params.data ?? params.csv ?? params.transactions);
      const normalized = hasRaw ? params : { ...params, sample: true };
      return handlePaidX402Route({
        req,
        res,
        baseUrl,
        amountAtomic: PRICING.normalizeAtomic,
        description:
          "Normalize CSV, OFX, QBO, QIF, MT940, and ISO 20022 camt.053 statements into integer-cents JSON with balance continuity audit ($0.002 Base USDC)",
        bazaarMeta: {
          method: req.method === "POST" ? "POST" : "GET",
          queryParams: { format: "auto", currency: "USD", sample: "true" },
          bodyParams: { format: "auto", currency: "USD", sample: true },
          outputExample: getSampleNormalize(),
        },
        validateInput: () => validateStatementInput(normalized, "normalize"),
        runner: () => normalizeStatement(normalized),
      });
    }

    // Paid x402 route 2: /api/statement/reconcile ($0.003 Base USDC)
    if (pathname === "/api/statement/reconcile" && (req.method === "GET" || req.method === "POST" || req.method === "HEAD")) {
      const params =
        req.method === "POST"
          ? await readJsonBody(req)
          : {
              dateWindowDays: Number(parsedUrl.searchParams.get("dateWindowDays") || 7),
              sample: true,
            };
      const hasRaw = Boolean(params.statement ?? params.raw ?? params.csv ?? params.transactions);
      const normalized = hasRaw && Array.isArray(params.invoices) ? params : { ...params, sample: true };
      return handlePaidX402Route({
        req,
        res,
        baseUrl,
        amountAtomic: PRICING.reconcileAtomic,
        description:
          "3-pass reconciliation of bank deposits against invoices and Stripe/Wise payouts with fee variance detection ($0.003 Base USDC)",
        bazaarMeta: {
          method: req.method === "POST" ? "POST" : "GET",
          queryParams: { dateWindowDays: "7", sample: "true" },
          bodyParams: { dateWindowDays: 7, amountToleranceCents: 2500, sample: true },
          outputExample: getSampleReconcile(),
        },
        validateInput: () => validateStatementInput(normalized, "reconcile"),
        runner: () => reconcileStatements(normalized),
      });
    }

    // Paid x402 route 3: /api/statement/export ($0.002 Base USDC)
    if (pathname === "/api/statement/export" && (req.method === "GET" || req.method === "POST" || req.method === "HEAD")) {
      const params =
        req.method === "POST"
          ? await readJsonBody(req)
          : {
              targetFormat: parsedUrl.searchParams.get("targetFormat") || "journal",
              sample: true,
            };
      const hasRaw = Boolean(params.statement ?? params.raw ?? params.csv ?? params.transactions);
      const normalized = hasRaw ? params : { ...params, sample: true };
      return handlePaidX402Route({
        req,
        res,
        baseUrl,
        amountAtomic: PRICING.exportAtomic,
        description:
          "Export bank statements to balanced double-entry journals, OFX v2 XML, QuickBooks QBO, or canonical CSV ($0.002 Base USDC)",
        bazaarMeta: {
          method: req.method === "POST" ? "POST" : "GET",
          queryParams: { targetFormat: "journal", sample: "true" },
          bodyParams: { targetFormat: "journal", cashAccount: "1010 Operating Bank", sample: true },
          outputExample: getSampleExport("journal"),
        },
        validateInput: () => validateStatementInput(normalized, "export"),
        runner: () => exportStatement(normalized),
      });
    }

    if (pathname === "/mcp" && req.method === "POST") {
      const rpc = await readJsonBody(req);
      const reply = await handleMcpRequest(rpc, { baseUrl, headers: req.headers });
      if (reply === null) {
        res.writeHead(202, corsHeaders());
        res.end();
        return;
      }
      return sendJson(req, res, 200, reply);
    }

    if (pathname === "/mcp" && (req.method === "GET" || req.method === "HEAD")) {
      return sendJson(req, res, 200, {
        service: SERVICE_ID,
        name: SERVICE_NAME,
        transport: "streamable-http",
        endpoint: `${baseUrl}/mcp`,
        tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
      });
    }

    return sendJson(req, res, 404, { error: "Not found", path: pathname });
  } catch (err) {
    return sendJson(req, res, 500, { error: err?.message || "Internal server error" });
  }
}
