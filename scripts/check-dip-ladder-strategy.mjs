import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { adjust0050ForSplits, adjust00631LForSplits } from '../app/price-adjustments.ts';
import { projectLadder, rungAmounts, runDipLadderBacktest } from '../app/dip-ladder-backtest.ts';

const close = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: got ${actual}, expected ${expected}`);

const article = {
  capitalWan: 1000, targetPct: 70, stepPct: 10, amountPct: 5, maxRungs: 5,
  reference: 'start', refill: false, maMode: 'off', allocation: 'equal', cashRatePct: 0,
  commissionPct: 0, discount: 10, taxPct: 0, startDate: '2000-01-01', endDate: '2099-12-31',
};

// 1. 文章的簡化模型：從 100 元、700 萬正二＋300 萬現金出發
const projection = projectLadder(
  { price: 100, shares: 70_000, cash: 3_000_000, refPrice: 100, rungsUsed: 0, refTotal: 10_000_000 },
  article,
);
assert.equal(projection.buys.length, 5);
assert.ok(projection.buys.every((buy) => buy.amount === 500_000), 'each rung invests 50 萬');
close(projection.bottomAsset, 5_364_087, 1, '正二市值 at 50 元 (536.41 萬)');
close(projection.bottomCash, 500_000, 0.01, '剩餘現金 50 萬');
close(projection.bottomTotal, 5_864_087, 1, '總資產 at 50 元 (586.41 萬)');
close(projection.breakevenPrice, 88.55, 0.01, '回本價 88.55 元');
close(projection.reboundPct, 77.1, 0.05, '從 50 元反彈 77.1%');
const at = (price) => projection.scenarios.find((row) => Math.abs(row.price - price) < 1e-6)?.total;
close(at(60), 6_936_905, 1, '60 元 → 693.69 萬');
close(at(80), 9_082_540, 1, '80 元 → 908.25 萬');
close(at(100), 11_228_175, 1, '100 元 → 1,122.82 萬');

// 1b. 金字塔 1:2:3:4:5：同樣 250 萬，每份 16.67 萬（阿良的正二人生）
const pyramidAmounts = rungAmounts({ ...article, allocation: 'pyramid' });
[166_667, 333_333, 500_000, 666_667, 833_333].forEach((v, i) => close(pyramidAmounts[i], v, 1, `pyramid rung ${i + 1}`));
close(pyramidAmounts.reduce((a, b) => a + b, 0), 2_500_000, 0.01, 'pyramid budget is still 250 萬');
const pyramid = projectLadder(
  { price: 100, shares: 70_000, cash: 3_000_000, refPrice: 100, rungsUsed: 0, refTotal: 10_000_000 },
  { ...article, allocation: 'pyramid' },
);
close(pyramid.bottomAsset, 5_546_958, 1, '金字塔正二市值 at 50 元 (554.70 萬)');
close(pyramid.bottomTotal, 6_046_958, 1, '金字塔總資產 at 50 元 (604.70 萬)');
close(pyramid.breakevenPrice, 85.63, 0.01, '金字塔回本價 85.63 元');

// 2. 回測引擎跑同一條價格路徑，結果要和簡化模型一致
const day = (i) => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10);
const path = [100, 95, 90, 85, 80, 70, 60, 50, 60, 70, 80, 88.56, 90, 100, 110];
const rows = path.map((price, i) => ({ date: day(i), open: price, high: price, low: price, close: price }));
const synthetic = runDipLadderBacktest(rows, article);
assert.equal(synthetic.dipCount, 5, 'five dip buys on the way down');
close(synthetic.curve[7].total, 5_864_087, 1, 'backtest total at 50 元');
assert.equal(synthetic.cycles.length, 1);
const cycle = synthetic.cycles[0];
assert.equal(cycle.assetRecoveredDate, day(11), 'total assets recover at 88.56 元, before the price does');
assert.equal(cycle.priceRecoveredDate, day(13), 'price recovers at 100 元');
assert.equal(cycle.holdRecoveredDate, day(13), '七三不加碼 only recovers when the price does');
close(cycle.invested, 2_500_000, 0.01, 'invested 250 萬 in the cycle');

// 同一天跌穿多階，每階各加碼一次
const gap = runDipLadderBacktest(['2020-01-01', '2020-01-02'].map((date, i) => ({ date, open: 0, high: 0, low: 0, close: [100, 65][i] })), article);
assert.equal(gap.dipCount, 3, 'a gap through −10/−20/−30% buys three rungs');

// 回到參考價補回現金
const refill = runDipLadderBacktest(rows, { ...article, refill: true });
const refillTrade = refill.trades.find((trade) => trade.kind === 'refill');
assert.ok(refillTrade && refillTrade.date === day(13), 'refill happens when the price gets back to the reference');
close(refillTrade.ratio, 70, 0.01, 'refill restores the 70% target');

const pyramidRun = runDipLadderBacktest(rows, { ...article, allocation: 'pyramid' });
close(pyramidRun.curve[7].total, 6_046_958, 1, 'backtest total at 50 元 with the pyramid');
assert.deepEqual(pyramidRun.trades.filter((t) => t.kind === 'dip').map((t) => Math.round(t.amount)), [166_667, 333_333, 500_000, 666_667, 833_333]);

// 3. 真實 00631L 資料
const real = adjust00631LForSplits(JSON.parse(await readFile(new URL('../public/data/00631L.json', import.meta.url), 'utf8'))).rows;
const settings = { ...article, reference: 'peak', commissionPct: 0.1425, discount: 1.8, taxPct: 0.1, cashRatePct: 1 };
for (const variant of [{ refill: false }, { refill: true }, { reference: 'start' }, { allocation: 'pyramid' }, { allocation: 'pyramid', refill: true }]) {
  const result = runDipLadderBacktest(real, { ...settings, ...variant });
  const cap = variant.allocation === 'pyramid' ? 833_334 : 500_000.01;
  assert.ok(result.curve.length > 2800, 'expected a full-history daily curve');
  assert.ok(result.curve.every((p) => p.asset >= 0 && p.cash >= -0.01), 'positions must never become negative');
  assert.ok(result.trades.filter((t) => t.kind === 'dip').every((t) => t.amount <= cap), 'each rung is capped at its own amount');
  assert.ok(Number.isFinite(result.ending) && result.ending > 0 && Number.isFinite(result.hold.ending));
  for (const c of result.cycles) {
    assert.ok(c.rungs >= 1 && c.rungs <= 5 && c.invested <= 2_500_000 + 0.01, 'cycle bookkeeping');
    if (c.assetRecoveredDate && c.priceRecoveredDate) assert.ok(c.assetRecoveredDate <= c.priceRecoveredDate, 'assets never recover after the price');
  }
  console.log(`PASS ${JSON.stringify(variant)}: ${result.dipCount} dip buys, ${result.cycles.length} cycles, ending ${Math.round(result.ending / 1e4)} 萬 vs 七三不加碼 ${Math.round(result.hold.ending / 1e4)} 萬, MDD ${Math.round(result.mddAmount / 1e4)} 萬 vs ${Math.round(result.hold.mddAmount / 1e4)} 萬`);
}
// 4. 年線出一半（0050 240 日均線）
const base = adjust0050ForSplits(JSON.parse(await readFile(new URL('../public/data/0050.json', import.meta.url), 'utf8'))).rows;
assert.throws(() => runDipLadderBacktest(real, { ...settings, maMode: 'side' }, []), /0050/, 'needs 0050 data');
const plain = runDipLadderBacktest(real, settings, base);
for (const maMode of ['pool', 'side']) {
  const result = runDipLadderBacktest(real, { ...settings, maMode }, base);
  const signals = result.trades.filter((t) => t.kind === 'maSell' || t.kind === 'maBuy');
  assert.ok(result.maExits > 10, 'the year line is crossed many times since 2014');
  signals.forEach((t, i) => assert.equal(t.kind, i % 2 === 0 ? 'maSell' : 'maBuy', 'sells and buy-backs alternate'));
  assert.ok(signals.filter((t) => t.kind === 'maSell').every((t, i, all) => i === 0 || t.date > all[i - 1].date));
  assert.ok(result.curve.every((p) => p.asset >= 0 && p.cash >= -0.01), 'positions must never become negative');
  if (maMode === 'side') {
    // 另存的錢不拿來加碼：加碼次數和不用年線時一樣
    assert.equal(result.dipCount, plain.dipCount, 'side money is never used by the ladder');
  } else {
    assert.ok(result.dipCount > plain.dipCount, 'pooled money gives the ladder more rungs');
  }
  // 2026/11 跌破年線那天 00631L 已經大跌，隔天開盤才賣
  const nov = signals.find((t) => t.kind === 'maSell' && t.date >= '2026-11-01');
  if (nov) assert.equal(nov.date, '2026-11-20', 'acts on the next open after the 11/19 close below the year line');
  console.log(`PASS 年線 ${maMode}: 出一半 ${result.maExits} 次、加碼 ${result.dipCount} 次, ending ${Math.round(result.ending / 1e4)} 萬, MDD ${Math.round(result.mddAmount / 1e4)} 萬 (${result.mddPct.toFixed(1)}%)`);
}
// 起始已在年線下：只先買一半
const belowStart = runDipLadderBacktest(real, { ...settings, maMode: 'side', startDate: '2026-11-20' }, base);
close(belowStart.curve[0].ratio, 35, 0.5, 'start below the year line with half the 00631L');

console.log('PASS: article model 536.41 萬 / 586.41 萬 / 88.55 元；金字塔 554.70 萬 / 604.70 萬 / 85.63 元');
