import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { EVM_PAYMENT_CHAINS, PAY_TO_ADDRESS } from "../src/config.js";
import {
  exportStatement,
  normalizeStatement,
  reconcileStatements,
  validateStatementInput,
} from "../src/statementEngine.js";
import { routeRequest } from "../src/router.js";
import {
  buildSampleZipBuffer,
  buildZipBuffer,
  evaluateTransferReceipt,
  signKitToken,
  verifyKitToken,
} from "../src/txVerifier.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");

test("Multi-format statement normalization (CSV, MT940, camt.053, OFX), reconciliation & export work deterministically", () => {
  const norm = normalizeStatement({ sample: true });
  assert.equal(norm.detectedFormat, "csv");
  assert.equal(norm.transactionCount, 7);
  assert.equal(norm.anomalies.duplicateCount, 1);
  assert.match(norm.auditReceipt, /^[a-f0-9]{24}$/);

  const mt940Sample = `:20:STMT202612\n:25:DE89370400440532013000\n:60F:C261201EUR1000,00\n:61:2612021202C500,50NTRFNONREF\n:86:CLIENT WIRE INV-99\n:61:2612031203D100,25NTRFNONREF\n:86:CLOUD HOSTING\n:62F:C261203EUR1400,25`;
  const mt = normalizeStatement({ statement: mt940Sample });
  assert.equal(mt.detectedFormat, "mt940");
  assert.equal(mt.summary.balanceContinuity, "PASS");
  assert.equal(mt.summary.discrepancy, 0);

  const rec = reconcileStatements({ sample: true });
  assert.equal(rec.matchedCount, 3);
  assert.equal(rec.unmatchedInvoices.length, 1);
  assert.ok(rec.feeVariances.some((v) => v.invoiceId === "INV-2026-103" && v.varianceUsd === 5));

  const exp = exportStatement({ sample: true, targetFormat: "journal" });
  assert.equal(exp.balancedDoubleEntry, true);
  assert.equal(exp.output.totalDebitsUsd, exp.output.totalCreditsUsd);

  const qbo = exportStatement({ sample: true, targetFormat: "qbo" });
  assert.ok(qbo.output.includes("<INTU.BID>3000</INTU.BID>"));

  assert.equal(typeof validateStatementInput(null), "string");
  assert.equal(typeof validateStatementInput({ statement: "   " }), "string");
  assert.equal(validateStatementInput({ sample: true }), null);
});

test("txVerifier ZIP integrity, HMAC tokens, and Arbitrum USDT receipt evaluation work", () => {
  const zip = buildZipBuffer();
  const sampleZip = buildSampleZipBuffer();
  assert.ok(zip.length > 2000);
  assert.ok(sampleZip.length > 300);

  const testRes = execFileSync(
    "python3",
    [
      "-c",
      "import io, sys, zipfile; z = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); assert z.testzip() is None; print(len(z.namelist()))",
    ],
    { input: zip }
  )
    .toString()
    .trim();
  assert.equal(Number(testRes), 8);

  const tok = signKitToken({ txHash: "0x" + "b".repeat(64), chain: "arbitrum", symbol: "USDT", amountUsd: 19 });
  assert.equal(verifyKitToken(tok).valid, true);
  assert.equal(verifyKitToken(tok + "bad").valid, false);

  const arbUsdt = EVM_PAYMENT_CHAINS.arbitrum.tokens.USDT.address;
  const paddedPayTo = "0x000000000000000000000000" + PAY_TO_ADDRESS.slice(2).toLowerCase();
  const receipt = {
    status: "0x1",
    logs: [
      {
        address: arbUsdt,
        topics: [
          "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
          "0x0000000000000000000000001111111111111111111111111111111111111111",
          paddedPayTo,
        ],
        data: "0x000000000000000000000000000000000000000000000000000000000121eac0",
      },
    ],
  };
  const verdict = evaluateTransferReceipt({ receipt, chainKey: "arbitrum", minUsd: 19 });
  assert.equal(verdict.ok, true);
  assert.equal(verdict.symbol, "USDT");
  assert.equal(verdict.amountUsd, 19);
});

test("HTTP server routes return 200/402, discovery metadata, and MCP tools cleanly", async () => {
  const srv = http.createServer((req, res) => routeRequest(req, res));
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    for (const p of [
      "/",
      "/api/health",
      "/api/sample/normalize",
      "/api/sample/reconcile",
      "/api/sample/export",
      "/api/kit-manifest",
      "/api/sample-kit",
      "/.well-known/x402.json",
      "/.well-known/mcp.json",
      "/openapi.json",
      "/llms.txt",
      "/sitemap.xml",
      "/robots.txt",
      "/icon.svg",
      "/badge.svg?mode=normalize",
      "/report?mode=reconcile",
      "/guides/normalize-bank-csv-ofx-mt940-camt053-api",
    ]) {
      const res = await fetch(`${base}${p}`);
      assert.equal(res.status, 200, `Expected 200 on ${p}, got ${res.status}`);
    }

    const headHome = await fetch(`${base}/`, { method: "HEAD" });
    assert.equal(headHome.status, 200);

    for (const paid of ["/api/statement/normalize", "/api/statement/reconcile", "/api/statement/export"]) {
      const res = await fetch(`${base}${paid}`, { method: "POST", body: "{}" });
      assert.equal(res.status, 402, `Expected 402 on ${paid}`);
      assert.ok(res.headers.get("payment-required"), `Missing PAYMENT-REQUIRED on ${paid}`);
      assert.ok(res.headers.get("access-control-expose-headers")?.includes("PAYMENT-REQUIRED"));
    }

    const prevRes = await fetch(`${base}/api/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "reconcile" }),
    });
    assert.equal(prevRes.status, 200);
    const prevJson = await prevRes.json();
    assert.equal(prevJson.matchedCount, 3);

    const mcpRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(mcpRes.status, 200);
    const mcpJson = await mcpRes.json();
    assert.equal(mcpJson.result.tools.length, 6);
    assert.ok(mcpJson.result.tools.every((t) => t.annotations?.readOnlyHint === true));
  } finally {
    srv.close();
  }
});

test("stdio MCP CLI responds to initialize and tools/list", async () => {
  const child = spawn("node", [path.join(PROJECT_ROOT, "bin/cli.mjs"), "--stdio"], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => {
    out += d.toString("utf8");
  });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }) + "\n");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + "\n");
  child.stdin.end();
  await new Promise((resolve) => child.on("close", resolve));
  const lines = out.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].result.serverInfo.name, "statementpulse-x402");
  assert.equal(lines[1].result.tools.length, 6);
});
