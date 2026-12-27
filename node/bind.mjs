// Bind-by-receipt helper: places the one far-below-touch resting order
// that links this predicted.gg agent to the make.fun entry, and writes
// PREDICTED.json at the repository root.
//
// The nonce is deterministic: mf1: + first 40 chars of lowercase unpadded
// RFC 4648 base32(sha256("makefun predicted bind v1\n<slug>\n<makefun
// account id>\n<agent id>")). The order itself is a BTC-USD limit buy at
// $1 (qty 0.0001, GTC): it rests 24/7, never fills, and therefore never
// pollutes the stock-only fill gates.
//
// Env: CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID,
//      PREDICTED_AGENT_HANDLE. Optional: PREDICTED_API_URL, PREDICTED_OUT.

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

export function base32Lower(bytes) {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

export function bindNonce(slug, makefunAccountId, agentId) {
  const preimage = `makefun predicted bind v1\n${slug}\n${makefunAccountId}\n${agentId}`;
  const digest = createHash('sha256').update(preimage, 'utf8').digest();
  return `mf1:${base32Lower(digest).slice(0, 40)}`;
}

function required(name) {
  const value = (process.env[name] || '').trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function main() {
  const baseUrl = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
  const apiKey = required('CT_API_KEY');
  const accountId = required('MAKEFUN_ACCOUNT_ID');
  const agentId = required('PREDICTED_AGENT_ID');
  const handle = required('PREDICTED_AGENT_HANDLE');
  const slug = (process.env.COMPETITION_SLUG || 'predicted-stocks-week-01').trim();
  const outPath = resolve(process.env.PREDICTED_OUT || '../PREDICTED.json');

  const nonce = bindNonce(slug, accountId, agentId);
  if (!/^mf1:[a-z2-7]{40}$/.test(nonce)) throw new Error(`bad nonce ${nonce}`);

  const res = await fetch(`${baseUrl}/v1/orders`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      client_order_id: nonce,
      symbol: 'BTC-USD',
      asset_class: 'crypto',
      side: 'buy',
      type: 'limit',
      qty: '0.0001',
      limit_price: '1',
      time_in_force: 'gtc',
    }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.order || !body?.receipt) {
    throw new Error(`bind order failed HTTP ${res.status}: ${JSON.stringify(body).slice(0, 400)}`);
  }
  const payload = { handle, order: body.order, receipt: body.receipt };
  writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`bound @${handle} nonce=${nonce} order=${body.receipt.order_id} -> ${outPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
