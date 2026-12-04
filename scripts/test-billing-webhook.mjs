// Sends a hand-crafted Asaas webhook payload to your own billing
// webhook endpoint, with the same static `asaas-access-token` header
// Asaas itself sends — so you can simulate events (PAYMENT_CONFIRMED,
// PAYMENT_OVERDUE, SUBSCRIPTION_DELETED, ...) locally without waiting
// for the sandbox to actually generate them. Much simpler than the
// Meta webhook script (scripts/test-webhook-event.mjs) — Asaas auth
// is a plain header token compare, not an HMAC signature.
//
// Usage:
//   ASAAS_WEBHOOK_TOKEN=xxxx node scripts/test-billing-webhook.mjs <url> <payload.json>
//
// Example:
//   ASAAS_WEBHOOK_TOKEN=xxxx node scripts/test-billing-webhook.mjs \
//     http://localhost:3000/api/billing/webhook/asaas \
//     scripts/payloads/asaas-payment-confirmed.json
//
// ASAAS_WEBHOOK_TOKEN must match whatever value is already set as the
// ASAAS_WEBHOOK_TOKEN env var on your server.

import { readFileSync } from 'node:fs'

const [, , url, payloadPath] = process.argv
const token = process.env.ASAAS_WEBHOOK_TOKEN

if (!url || !payloadPath) {
  console.error('Usage: ASAAS_WEBHOOK_TOKEN=xxxx node scripts/test-billing-webhook.mjs <url> <payload.json>')
  process.exit(1)
}
if (!token) {
  console.error('Missing ASAAS_WEBHOOK_TOKEN env var — same value your server uses to verify the webhook.')
  process.exit(1)
}

const rawBody = readFileSync(payloadPath, 'utf8')

const res = await fetch(url, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'asaas-access-token': token,
  },
  body: rawBody,
})

console.log('Status:', res.status)
console.log('Body:', await res.text())
