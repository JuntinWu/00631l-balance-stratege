import type { OhlcRow } from './price-adjustments';

/**
 * 低檔加碼（正二腰斬逢低加碼）
 *
 * 1. 起始：目標比例（預設 70%）買進 00631L，其餘留現金。
 * 2. 00631L 收盤價相對「參考價」每多跌一個級距（預設 10 個百分點），
 *    以收盤價加碼「起始資金 × 加碼比例」（預設 5%），最多加碼 N 階（預設 5 階）；
 *    現金不夠就投入剩下的現金。同一天跌穿多階，每階各加碼一次。
 * 3. 參考價：
 *    - peak（預設）：收盤前高。收盤回到前高或以上，本輪結束、階梯重新啟用。
 *    - start：起始配置日的收盤價（文章原版的「原始價格」），回到起始價才重新啟用。
 * 4. （選項）收盤回到參考價時，賣出正二把現金補回起始比例，讓下一輪大跌還有子彈。
 * 5. 對照組「七三不加碼」：同樣起始配置，之後完全不動。
 */
export type DipLadderSettings = {
  capitalWan: number;
  targetPct: number;
  stepPct: number;
  amountPct: number;
  maxRungs: number;
  reference: 'peak' | 'start';
  refill: boolean;
  cashRatePct: number;
  commissionPct: number;
  discount: number;
  taxPct: number;
  startDate: string;
  endDate: string;
};

export type DipLadderPoint = {
  date: string;
  total: number;
  asset: number;
  cash: number;
  ratio: number;
  /** 七三不加碼對照組 */
  hold: number;
  price: number;
  refPrice: number;
};

export type DipLadderTrade = {
  date: string;
  kind: 'open' | 'dip' | 'refill';
  label: string;
  price: number;
  /** 相對參考價的跌幅（%） */
  dropPct: number;
  /** 買進為正、賣出為負 */
  amount: number;
  cashAfter: number;
  ratio: number;
};

export type DipLadderCycle = {
  refDate: string;
  refPrice: number;
  /** 參考日收盤後的總資產（回本目標） */
  refTotal: number;
  troughDate: string;
  troughPrice: number;
  maxDropPct: number;
  /** 本輪最低總資產 */
  lowTotal: number;
  rungs: number;
  invested: number;
  /** 總資產回到 refTotal 的日期與當天 00631L 價格 */
  assetRecoveredDate?: string;
  assetRecoveredPrice?: number;
  /** 七三不加碼的總資產回到它自己參考日資產的日期 */
  holdRecoveredDate?: string;
  /** 00631L 收盤回到參考價的日期 */
  priceRecoveredDate?: string;
};

export type DipLadderSummary = {
  ending: number;
  totalReturn: number;
  cagr: number;
  mddAmount: number;
  mddPct: number;
  mddDate: string;
};

export type DipLadderResult = DipLadderSummary & {
  curve: DipLadderPoint[];
  trades: DipLadderTrade[];
  cycles: DipLadderCycle[];
  annual: Array<{ year: string; returnPct: number; ending: number }>;
  initial: number;
  years: number;
  buyFee: number;
  sellCost: number;
  dipCount: number;
  hold: DipLadderSummary;
  /** 期末狀態，給情境試算用 */
  state: LadderState;
};

export type LadderState = {
  price: number;
  shares: number;
  cash: number;
  refPrice: number;
  /** 本輪已觸發的階數 */
  rungsUsed: number;
  /** 回本目標：參考日總資產 */
  refTotal: number;
};

export type LadderProjection = {
  /** 依階梯一路跌到最後一階的加碼紀錄 */
  buys: Array<{ price: number; dropPct: number; amount: number; value: number }>;
  bottomPrice: number;
  bottomAsset: number;
  bottomCash: number;
  bottomTotal: number;
  /** 總資產回到 refTotal 所需的 00631L 價格（無法回本為 undefined） */
  breakevenPrice?: number;
  /** 從最低階反彈幾 % 才回本 */
  reboundPct?: number;
  /** 不同價格下的總資產 */
  scenarios: Array<{ price: number; vsRefPct: number; total: number; breakeven?: boolean }>;
};

const DAY_MS = 86_400_000;
const EPS = 1e-9;

function validate(settings: DipLadderSettings) {
  const { capitalWan, targetPct, stepPct, amountPct, maxRungs, cashRatePct } = settings;
  if (!Number.isFinite(capitalWan) || capitalWan < 1) throw new Error('起始資金至少需要 1 萬元。');
  if (!Number.isFinite(targetPct) || targetPct < 1 || targetPct > 100) throw new Error('正二起始比例須介於 1% 和 100%。');
  if (!Number.isFinite(stepPct) || stepPct <= 0 || stepPct >= 100) throw new Error('加碼級距須介於 0% 和 100%。');
  if (!Number.isFinite(amountPct) || amountPct <= 0 || amountPct > 100) throw new Error('每次加碼比例須介於 0% 和 100%。');
  if (!Number.isInteger(maxRungs) || maxRungs < 1 || maxRungs > 20) throw new Error('最多加碼次數須為 1 到 20 的整數。');
  if (stepPct * maxRungs >= 100) throw new Error('加碼級距 × 次數須小於 100%，否則最後一階的價格會小於等於 0。');
  if (!Number.isFinite(cashRatePct) || cashRatePct < 0 || cashRatePct > 20) throw new Error('現金年利率須介於 0% 和 20%。');
}

export function summarize(points: Array<{ date: string; value: number }>, initial: number, years: number): DipLadderSummary {
  let peak = points[0]?.value ?? initial;
  let mddAmount = 0;
  let mddPct = 0;
  let mddDate = points[0]?.date ?? '';
  for (const point of points) {
    peak = Math.max(peak, point.value);
    const loss = point.value - peak;
    if (loss < mddAmount) {
      mddAmount = loss;
      mddPct = peak > 0 ? loss / peak * 100 : 0;
      mddDate = point.date;
    }
  }
  const ending = points.at(-1)?.value ?? initial;
  return {
    ending,
    totalReturn: (ending / initial - 1) * 100,
    cagr: (Math.pow(Math.max(ending / initial, 1e-9), 1 / years) - 1) * 100,
    mddAmount,
    mddPct,
    mddDate,
  };
}

export function runDipLadderBacktest(rows: OhlcRow[], settings: DipLadderSettings): DipLadderResult {
  validate(settings);
  const series = rows.filter((row) => row.date >= settings.startDate && row.date <= settings.endDate);
  if (series.length < 2) throw new Error('所選期間至少需要 2 個交易日。');

  const initial = settings.capitalWan * 10_000;
  const target = settings.targetPct / 100;
  const rungAmount = initial * settings.amountPct / 100;
  const buyFee = (settings.commissionPct / 100) * (settings.discount / 10);
  const sellCost = buyFee + settings.taxPct / 100;
  const dailyRate = settings.cashRatePct / 100;

  const first = series[0];
  const openSpend = initial * target;
  let shares = openSpend / (1 + buyFee) / first.close;
  let cash = initial - openSpend;
  const holdShares = shares;
  let holdCash = cash;

  let refPrice = first.close;
  let refDate = first.date;
  let refTotal = initial - openSpend * buyFee / (1 + buyFee);
  let holdRefTotal = refTotal;
  let rungsUsed = 0;
  let cycle: DipLadderCycle | undefined;
  const cycles: DipLadderCycle[] = [];
  const curve: DipLadderPoint[] = [];
  const trades: DipLadderTrade[] = [];
  const ratioAt = (price: number) => {
    const total = shares * price + cash;
    return total > 0 ? shares * price / total * 100 : 0;
  };

  trades.push({
    date: first.date, kind: 'open', label: '起始建倉', price: first.close, dropPct: 0,
    amount: openSpend, cashAfter: cash, ratio: ratioAt(first.close),
  });

  let previousDate = first.date;
  for (let index = 0; index < series.length; index += 1) {
    const row = series[index];
    const price = row.close;
    if (index > 0) {
      const days = (Date.parse(row.date) - Date.parse(previousDate)) / DAY_MS;
      const growth = Math.pow(1 + dailyRate, days / 365);
      cash *= growth;
      holdCash *= growth;
      previousDate = row.date;

      if (price >= refPrice - EPS) {
        if (cycle) {
          // 價格回到參考價的這天，總資產與對照組一定也回本了（若還沒記錄）
          if (!cycle.assetRecoveredDate && shares * price + cash >= cycle.refTotal - EPS) {
            cycle.assetRecoveredDate = row.date;
            cycle.assetRecoveredPrice = price;
          }
          if (!cycle.holdRecoveredDate && holdShares * price + holdCash >= holdRefTotal - EPS) cycle.holdRecoveredDate = row.date;
          cycle.priceRecoveredDate = row.date;
          cycles.push(cycle);
          cycle = undefined;
          if (settings.refill) {
            const asset = shares * price;
            const total = asset + cash;
            const gross = (asset - target * total) / (1 - target * sellCost);
            if (gross > 1) {
              shares -= gross / price;
              cash += gross * (1 - sellCost);
              trades.push({
                date: row.date, kind: 'refill', label: '回到參考價・補回現金', price, dropPct: 0,
                amount: -gross, cashAfter: cash, ratio: ratioAt(price),
              });
            }
          }
        }
        rungsUsed = 0;
        refDate = row.date;
        if (settings.reference === 'peak') refPrice = price;
        refTotal = shares * price + cash;
        holdRefTotal = holdShares * price + holdCash;
      } else {
        const dropPct = (1 - price / refPrice) * 100;
        while (rungsUsed < settings.maxRungs && dropPct + EPS >= (rungsUsed + 1) * settings.stepPct) {
          rungsUsed += 1;
          if (!cycle) {
            cycle = {
              refDate, refPrice, refTotal, troughDate: row.date, troughPrice: price, maxDropPct: dropPct,
              lowTotal: shares * price + cash, rungs: 0, invested: 0,
            };
          }
          const spend = Math.min(cash, rungAmount);
          if (spend > 1) {
            shares += spend / (1 + buyFee) / price;
            cash -= spend;
          }
          cycle.rungs = rungsUsed;
          cycle.invested += Math.max(0, spend);
          trades.push({
            date: row.date, kind: 'dip',
            label: spend > 1 ? `第 ${rungsUsed} 階加碼（−${(rungsUsed * settings.stepPct).toFixed(0)}%）` : `第 ${rungsUsed} 階・現金不足`,
            price, dropPct, amount: Math.max(0, spend), cashAfter: cash, ratio: ratioAt(price),
          });
        }
      }
    }

    const asset = shares * price;
    const total = asset + cash;
    const hold = holdShares * price + holdCash;
    if (cycle) {
      const dropPct = (1 - price / cycle.refPrice) * 100;
      if (dropPct > cycle.maxDropPct) {
        cycle.maxDropPct = dropPct;
        cycle.troughDate = row.date;
        cycle.troughPrice = price;
      }
      cycle.lowTotal = Math.min(cycle.lowTotal, total);
      if (!cycle.assetRecoveredDate && total >= cycle.refTotal - EPS) {
        cycle.assetRecoveredDate = row.date;
        cycle.assetRecoveredPrice = price;
      }
      if (!cycle.holdRecoveredDate && hold >= holdRefTotal - EPS) {
        cycle.holdRecoveredDate = row.date;
      }
    }
    curve.push({ date: row.date, total, asset, cash, ratio: total > 0 ? asset / total * 100 : 0, hold, price, refPrice });
  }
  if (cycle) cycles.push(cycle);

  const years = Math.max((Date.parse(series.at(-1)!.date) - Date.parse(first.date)) / (365.25 * DAY_MS), 1 / 365.25);
  const annual: DipLadderResult['annual'] = [];
  let priorEnding = initial;
  const yearEnds = new Map<string, DipLadderPoint>();
  for (const point of curve) yearEnds.set(point.date.slice(0, 4), point);
  for (const [year, point] of yearEnds) {
    annual.push({ year, returnPct: (point.total / priorEnding - 1) * 100, ending: point.total });
    priorEnding = point.total;
  }

  const last = curve.at(-1)!;
  return {
    ...summarize(curve.map((point) => ({ date: point.date, value: point.total })), initial, years),
    curve,
    trades,
    cycles,
    annual,
    initial,
    years,
    buyFee,
    sellCost,
    dipCount: trades.filter((trade) => trade.kind === 'dip' && trade.amount > 0).length,
    hold: summarize(curve.map((point) => ({ date: point.date, value: point.hold })), initial, years),
    state: { price: last.price, shares, cash, refPrice, rungsUsed, refTotal: cycle ? cycle.refTotal : refTotal },
  };
}

/**
 * 從某個持倉狀態出發，假設 00631L 從目前價格依階梯一路跌到最後一階，
 * 每階照規則加碼，算出最低點的總資產、回本價與反彈情境。
 * 沒有交易成本與利息，等同文章的簡化模型。
 */
export function projectLadder(
  state: LadderState,
  settings: Pick<DipLadderSettings, 'stepPct' | 'maxRungs' | 'amountPct' | 'capitalWan'>,
  buyFee = 0,
): LadderProjection {
  const rungAmount = settings.capitalWan * 10_000 * settings.amountPct / 100;
  let shares = state.shares;
  let cash = state.cash;
  const buys: LadderProjection['buys'] = [];
  const bottomPrice = state.refPrice * (1 - settings.maxRungs * settings.stepPct / 100);
  for (let rung = state.rungsUsed + 1; rung <= settings.maxRungs; rung += 1) {
    const price = state.refPrice * (1 - rung * settings.stepPct / 100);
    const amount = Math.min(cash, rungAmount);
    if (amount > 1) {
      shares += amount / (1 + buyFee) / price;
      cash -= amount;
    }
    buys.push({ price, dropPct: rung * settings.stepPct, amount: Math.max(0, amount), value: 0 });
  }
  // 每筆加碼（含起始部位）跌到最低階時的市值
  const lowest = Math.min(bottomPrice, state.price);
  for (const buy of buys) buy.value = buy.amount / (1 + buyFee) / buy.price * lowest;

  const bottomAsset = shares * lowest;
  const bottomTotal = bottomAsset + cash;
  const breakevenPrice = shares > 0 && state.refTotal > cash ? (state.refTotal - cash) / shares : undefined;
  const levels = new Set<number>([lowest, state.refPrice]);
  for (let rung = settings.maxRungs - 1; rung >= 1; rung -= 1) {
    const price = state.refPrice * (1 - rung * settings.stepPct / 100);
    if (price > lowest + EPS) levels.add(price);
  }
  const scenarios: LadderProjection['scenarios'] = [...levels].sort((a, b) => a - b).map((price) => ({
    price, vsRefPct: (price / state.refPrice - 1) * 100, total: shares * price + cash,
  }));
  if (breakevenPrice !== undefined) {
    // 回本價剛好落在某個價位（例如沒有現金時就是參考價），直接標記那一列
    const same = scenarios.find((row) => Math.abs(row.price - breakevenPrice) < 0.005);
    if (same) same.breakeven = true;
    else {
      scenarios.push({ price: breakevenPrice, vsRefPct: (breakevenPrice / state.refPrice - 1) * 100, total: state.refTotal, breakeven: true });
      scenarios.sort((a, b) => a.price - b.price);
    }
  }
  return {
    buys,
    bottomPrice: lowest,
    bottomAsset,
    bottomCash: cash,
    bottomTotal,
    breakevenPrice,
    reboundPct: breakevenPrice !== undefined ? (breakevenPrice / lowest - 1) * 100 : undefined,
    scenarios,
  };
}
