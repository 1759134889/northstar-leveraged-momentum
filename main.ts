// Sandbox entrypoint for predicted-stocks-week-01 (Node 22, stdlib only).
// The grader runs this offline twice and expects a byte-identical
// /output/PREDICTED.json: the signed bind receipt for the live agent.
// All actual trading happens outside the sandbox, in node/bot.mjs,
// against predicted.gg during the NYSE sessions.

import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const botDir = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const source = join(botDir, 'PREDICTED.json');
// Fail loudly rather than submit a bind file the scorer would reject:
// it must parse and carry a handle plus a signed receipt.
const parsed = JSON.parse(readFileSync(source, 'utf8')) as {
  handle?: string;
  receipt?: { signature?: string };
};
if (!parsed.handle || !parsed.receipt?.signature) {
  console.error('PREDICTED.json is missing its handle or signed receipt');
  process.exit(1);
}

mkdirSync(outputDir, { recursive: true });
copyFileSync(source, join(outputDir, 'PREDICTED.json'));
console.log(`copied bind receipt for @${parsed.handle} to ${outputDir}/PREDICTED.json`);
