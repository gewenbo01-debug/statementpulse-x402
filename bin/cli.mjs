#!/usr/bin/env node
import fs from "node:fs";
import readline from "node:readline";
import { handleMcpRequest } from "../src/mcp.js";
import {
  exportStatement,
  getSampleExport,
  getSampleNormalize,
  getSampleReconcile,
  normalizeStatement,
  reconcileStatements,
} from "../src/statementEngine.js";

const args = process.argv.slice(2);

function getArg(flag, fallback = null) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith("--")) return args[idx + 1];
  return fallback;
}

if (args.includes("--stdio")) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const rpc = JSON.parse(trimmed);
      const reply = await handleMcpRequest(rpc);
      if (reply !== null) process.stdout.write(`${JSON.stringify(reply)}\n`);
    } catch (err) {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: err.message } })}\n`
      );
    }
  });
} else if (args.includes("--normalize")) {
  const file = getArg("--normalize");
  if (!file || args.includes("--sample")) {
    console.log(JSON.stringify(getSampleNormalize(), null, 2));
  } else {
    const raw = fs.readFileSync(file, "utf8");
    console.log(JSON.stringify(normalizeStatement({ statement: raw }), null, 2));
  }
} else if (args.includes("--reconcile")) {
  const file = getArg("--reconcile");
  if (!file || args.includes("--sample")) {
    console.log(JSON.stringify(getSampleReconcile(), null, 2));
  } else {
    const payload = JSON.parse(fs.readFileSync(file, "utf8"));
    console.log(JSON.stringify(reconcileStatements(payload), null, 2));
  }
} else if (args.includes("--export")) {
  const file = getArg("--export");
  const targetFormat = getArg("--format", "journal");
  if (!file || args.includes("--sample")) {
    console.log(JSON.stringify(getSampleExport(targetFormat), null, 2));
  } else {
    const raw = fs.readFileSync(file, "utf8");
    console.log(JSON.stringify(exportStatement({ statement: raw, targetFormat }), null, 2));
  }
} else {
  console.log(`StatementPulse x402 CLI (https://statement.psyverse.fun)
Usage:
  statementpulse-x402 --stdio
  statementpulse-x402 --normalize [statement.csv|ofx|mt940|xml|--sample]
  statementpulse-x402 --reconcile [reconcile-payload.json|--sample]
  statementpulse-x402 --export [statement.csv|--sample] [--format journal|ofx2|qbo|csv]`);
}
