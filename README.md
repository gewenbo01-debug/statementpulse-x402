# StatementPulse x402 · Bank Statement Normalizer, Reconciler & Ledger Exporter
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-gewenbo01-debug-statementpulse-x402-4aa1a2da/badge.svg)](https://www.tensorblock.co/mcp/servers/github-gewenbo01-debug-statementpulse-x402-4aa1a2da)


Deterministic multi-format bank statement normalizer (CSV, OFX, QBO, QIF, SWIFT MT940, ISO 20022 camt.053), 3-pass invoice/PSP payout reconciler, and balanced double-entry / OFX v2 / QBO exporter via Base USDC x402 & MCP.

## Links

- **Live:** [statement.psyverse.fun](https://statement.psyverse.fun)
- **MCP Endpoint:** `https://statement.psyverse.fun/mcp`
- **GitHub:** [github.com/gewenbo01-debug/statementpulse-x402](https://github.com/gewenbo01-debug/statementpulse-x402)
- **All-Kit Bundle ($59):** [sovereign-ai.psyverse.fun](https://sovereign-ai.psyverse.fun)
- **Payment Portal:** [psyverse.fun/payment](https://psyverse.fun/payment)

## Paid x402 Endpoints (Base USDC `eip155:8453`)

- `POST /api/statement/normalize` (`$0.002`) — Auto-detect 6 banking formats into integer-cents JSON with duplicate & balance continuity checks
- `POST /api/statement/reconcile` (`$0.003`) — 3-pass invoice & Stripe/Wise net-after-fee payout matching with variance flags
- `POST /api/statement/export` (`$0.002`) — Balanced double-entry journal, OFX 2.0 XML, QuickBooks QBO, or canonical CSV export

## CLI & Local stdio MCP

```bash
npx -y github:gewenbo01-debug/statementpulse-x402 --stdio
npx -y github:gewenbo01-debug/statementpulse-x402 --normalize --sample
npx -y github:gewenbo01-debug/statementpulse-x402 --reconcile --sample
npx -y github:gewenbo01-debug/statementpulse-x402 --export --sample --format qbo
```

Part of the [Psyverse](https://psyverse.fun) portfolio by [Gewenbo](https://psyverse.fun).
