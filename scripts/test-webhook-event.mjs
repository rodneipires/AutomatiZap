// Sends a hand-crafted WhatsApp webhook payload to your own webhook
// endpoint, signed exactly the way Meta signs real deliveries (HMAC-SHA256
// of the raw body, using META_APP_SECRET) — so you can test events whose
// sample payload in Meta's dashboard isn't editable (phone_number_quality_update,
// user_preferences, etc.) with YOUR real phone_number_id / contact phone
// instead of Meta's generic placeholder values.
//
// Usage:
//   META_APP_SECRET=xxxx node scripts/test-webhook-event.mjs <url> <payload.json>
//
// Example:
//   META_APP_SECRET=xxxx node scripts/test-webhook-event.mjs \
//     http://localhost:3000/api/whatsapp/webhook \
//     scripts/payloads/user-preferences.json
//
// META_APP_SECRET is the same "App Secret" from Meta → App Settings →
// Basic — whatever value is already set as the META_APP_SECRET env var
// on your server.

import { readFileSync } from 'node:fs'
import crypto from 'node:crypto'

const [, , url, payloadPath] = process.argv
const secret = process.env.META_APP_SECRET

if (!url || !payloadPath) {
  console.error('Usage: META_APP_SECRET=xxxx node scripts/test-webhook-event.mjs <url> <payload.json>')
  process.exit(1)
}
if (!secret) {
  console.error('Missing META_APP_SECRET env var — same value your server uses to verify signatures.')
  process.exit(1)
}

const rawBody = readFileSync(payloadPath, 'utf8')
const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex')

const res = await fetch(url, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-hub-signature-256': signature,
  },
  body: rawBody,
})

console.log('Status:', res.status)
console.log('Body:', await res.text())
