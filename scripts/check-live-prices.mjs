import assert from 'node:assert/strict';
import { mergeLive, taipeiToday } from '../app/live-prices.ts';

const base = [
  { date: '2026-11-24', open: 100, high: 101, low: 99, close: 100 },
  { date: '2026-11-25', open: 100, high: 102, low: 98, close: 101 },
];
const p = (date, close) => ({ date, open: close, max: close + 1, min: close - 1, close });

// 1) 正常補齊：只接最後一天之後的資料，舊資料不變
const a = mergeLive(base, { prices: [p('2026-11-25', 999), p('2026-11-26', 102), p('2026-11-27', 103)], dividends: [] });
assert.equal(a.added, 2);
assert.equal(a.lastDate, '2026-11-27');
assert.deepEqual(a.rows.slice(0, 2), base, 'existing rows untouched');
assert.deepEqual(a.rows[2], { date: '2026-11-26', open: 102, high: 103, low: 101, close: 102 }, 'max/min map to high/low');

// 2) 新區間內除息：除息日之前（含舊資料）全部乘上 after/before
const b = mergeLive(base, { prices: [p('2026-11-26', 102), p('2026-11-27', 97)], dividends: [{ date: '2026-11-27', before_price: 102, after_price: 96.9 }] });
const f = 96.9 / 102;
assert.equal(b.added, 2);
assert.ok(Math.abs(b.rows[0].close - 100 * f) < 1e-5 && Math.abs(b.rows[2].close - 102 * f) < 1e-5, 'pre-ex-date rows scaled');
assert.equal(b.rows[3].close, 97, 'ex-date row is raw');

// 3) 接縫跳動過大（像沒處理的分割）→ 不採用
const c = mergeLive(base, { prices: [p('2026-11-26', 4.6)], dividends: [] });
assert.equal(c.added, 0);
assert.equal(c.rows, base);
assert.match(c.error, /差距過大/);

// 4) 沒有新資料
assert.equal(mergeLive(base, { prices: [p('2026-11-25', 101)], dividends: [] }).added, 0);

// 台北日期：UTC 2026-11-30 17:00 = 台北 12/1 01:00
assert.equal(taipeiToday(new Date('2026-11-30T17:00:00Z')), '2026-12-01');
console.log('PASS: live merge（補齊、除息還原、分割防呆、台北日期）');
