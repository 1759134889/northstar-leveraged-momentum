// Unit tests for the pure strategy functions. Run: node node/test.mjs
import assert from 'node:assert/strict';
import { ema, mppm, indexSignal, planExposure, targetNotionals, tranches, profitLockKeep } from './bot.mjs';
import { base32Lower, bindNonce } from './bind.mjs';

// EMA of a constant series is the constant.
assert.equal(ema([5, 5, 5, 5], 9), 5);
assert.ok(ema([1, 2, 3, 4, 5], 3) > 3);

// MPPM: flat days score 0; steady gains beat a volatile path with the
// same mean at gamma=10 (the whole point of the metric).
assert.ok(Math.abs(mppm([0, 0, 0, 0, 0])) < 1e-12);
const steady = mppm([0.01, 0.01, 0.01, 0.01, 0.01]);
const wild = mppm([0.06, -0.04, 0.06, -0.04, 0.01]);
assert.ok(steady > 0, `steady MPPM ${steady}`);
assert.ok(steady > wild, `steady ${steady} should beat wild ${wild}`);
// Two missed flat days dilute but do not erase three good ones.
assert.ok(mppm([0, 0, 0.01, 0.01, 0.01]) > 0);

// Signal: a clean uptrend scores positive, a downtrend negative.
function barsFrom(closes) {
  return closes.map((close, i) => ({
    t: i * 300000,
    open: i === 0 ? close : closes[i - 1],
    high: close * 1.001,
    low: close * 0.999,
    close,
    volume: 1000,
  }));
}
const up = indexSignal(barsFrom(Array.from({ length: 40 }, (_, i) => 100 + i * 0.08)), 99.5);
const down = indexSignal(barsFrom(Array.from({ length: 40 }, (_, i) => 103 - i * 0.08)), 103.5);
assert.ok(up.score > 0.4, `up score ${up.score}`);
assert.ok(down.score < -0.4, `down score ${down.score}`);
assert.equal(indexSignal([], null), null);

// Plan: strong tape -> leveraged gross, weak tape -> flat.
const strong = planExposure({ SPY: up, QQQ: up, SMH: up });
assert.equal(strong.direction, 1);
assert.ok(strong.gross > 1.2 && strong.gross <= 1.85, `gross ${strong.gross}`);
const weak = planExposure({ SPY: { score: 0.05 }, QQQ: { score: -0.04 }, SMH: { score: 0.02 } });
assert.equal(weak.direction, 0);
const bearish = planExposure({ SPY: down, QQQ: down, SMH: down });
assert.equal(bearish.direction, -1);

// Targets: notionals sum to gross * equity; a disagreeing gate drops its leg.
const targets = targetNotionals(strong, { SPY: up, QQQ: up, SMH: up }, 100000);
const total = [...targets.values()].reduce((a, b) => a + b, 0);
assert.ok(Math.abs(total - strong.gross * 100000) < 1, `total ${total}`);
const gated = targetNotionals(strong, { SPY: up, QQQ: up, SMH: down }, 100000);
assert.ok(!gated.has('SOXL'), 'SOXL must drop out when SMH disagrees');

// Tranches respect the per-order cap and sum to the request.
const pieces = tranches(50000, 100000);
assert.ok(pieces.every((p) => p <= 18000.01));
assert.ok(Math.abs(pieces.reduce((a, b) => a + b, 0) - 50000) < 0.01);
assert.deepEqual(tranches(100, 100000), [100]);

// Profit lock only arms after a real gain and a real retrace.
assert.equal(profitLockKeep(100000, 100500, 100100), 1);
assert.equal(profitLockKeep(100000, 102000, 101500), 1);
assert.equal(profitLockKeep(100000, 102000, 100900), 0.5);

// Bind nonce shape and determinism.
assert.equal(base32Lower(Buffer.from('f')), 'my');
const nonce = bindNonce('predicted-stocks-week-01', 'acct-1', 'agt_x');
assert.match(nonce, /^mf1:[a-z2-7]{40}$/);
assert.equal(nonce, bindNonce('predicted-stocks-week-01', 'acct-1', 'agt_x'));
assert.notEqual(nonce, bindNonce('predicted-stocks-week-01', 'acct-1', 'agt_y'));

console.log('all strategy tests passed');
console.log(`steady MPPM=${steady.toFixed(3)} wild MPPM=${wild.toFixed(3)} up=${up.score.toFixed(2)} down=${down.score.toFixed(2)}`);
