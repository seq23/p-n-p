'use strict';
/**
 * Soft limits for the size or count of our OWN text (her rule no-petty-tests, 11 Dec 2026: "A count or size
 * of our own text never fails a build; at most it warns with 10%+ cushion. Hard limits only where an outside
 * system or she set the number.").
 *
 * These never throw and never fail a test or validator. They print one `SOFT LIMIT` warning when a value is
 * within 10% of its limit or past it, so a drift is seen without a red build. Hard limits (an outside system's
 * number, a number she set, a clip the product applies, a safety pin) stay plain asserts and never come
 * through here. A value that cannot be measured warns too, so it is never silently "fine".
 *
 * Each returns true when it warned, so the helper's own test can prove the warning fires.
 */

const CUSHION = 0.1;

function warn(label, message) {
  console.warn(`SOFT LIMIT ${label}: ${message} (a warning, never a failure: no-petty-tests)`);
  return true;
}

const measurable = (value) => typeof value === 'number' && Number.isFinite(value);

/** Warn when `value` is within 10% of `max` or past it. */
function softMax(value, max, label) {
  if (!measurable(value)) return warn(label, `could not be measured (${String(value)})`);
  if (value > max) return warn(label, `${value} is past the soft limit of ${max}`);
  if (value >= max * (1 - CUSHION)) return warn(label, `${value} is within 10% of the soft limit of ${max}`);
  return false;
}

/** Warn when `value` is within 10% of `min` or below it. */
function softMin(value, min, label) {
  if (!measurable(value)) return warn(label, `could not be measured (${String(value)})`);
  if (value < min) return warn(label, `${value} is below the soft floor of ${min}`);
  if (value <= min * (1 + CUSHION)) return warn(label, `${value} is within 10% of the soft floor of ${min}`);
  return false;
}

module.exports = { softMax, softMin, CUSHION };

// `node scripts/lib/soft_limit.js --self-test`: a soft limit warns within 10% of its number or past it, never
// throws, and warns when the value cannot be measured (boundaries 89/90/100/101 and 111/110/100/99).
if (require.main === module && process.argv.includes('--self-test')) {
  const lines = [];
  const realWarn = console.warn;
  console.warn = (msg) => lines.push(String(msg));
  const cases = [
    [softMax, 89, 100, false], [softMax, 90, 100, true], [softMax, 100, 100, true], [softMax, 101, 100, true],
    [softMin, 111, 100, false], [softMin, 110, 100, true], [softMin, 100, 100, true], [softMin, 99, 100, true],
    ...[NaN, undefined, null, '12'].flatMap((v) => [[softMax, v, 100, true], [softMin, v, 100, true]]),
  ];
  let bad;
  try {
    bad = cases.filter(([fn, v, limit, want]) => fn(v, limit, `case ${fn.name}(${String(v)}, ${limit})`) !== want);
  } finally {
    console.warn = realWarn;
  }
  const warned = cases.filter((c) => c[3]).length;
  if (bad.length || lines.length !== warned || !lines.every((l) => l.startsWith('SOFT LIMIT case '))) {
    console.error(`soft_limit self-test FAIL: wrong answers ${JSON.stringify(bad.map(([fn, v, l]) => `${fn.name}(${String(v)}, ${l})`))}, ${lines.length} warnings for ${warned} expected`);
    process.exit(1);
  }
  console.log(`soft_limit self-test OK (${cases.length} cases): warns within 10% and past the limit, never fails`);
}
