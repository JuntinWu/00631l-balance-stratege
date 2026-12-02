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
 * 6. （選項）年線防守：0050 收盤跌破 240 日均線，下一個交易日開盤賣出一半正二；
 *    0050 收盤站回年線，下一個交易日開盤買回。賣得的錢可以
 *    - pool：併入加碼現金（低檔加碼可以動用），站回年線時買回「當初賣得的金額」（以現金為限）；
 *    - side：另外保留、不拿來加碼，站回年線時全數買回。
 *    起始配置日若已在年線下，只先買一半。
 */
export type MaMode = 'off' | 'pool' | 'side';
/** equal＝每階一樣；pyramid＝第 k 階加碼 k 份（1:2:3:4:5），總預算相同 */
export type Allocation = 'equal' | 'pyramid';

/**
 * 每一階的加碼金額（元）。總預算＝起始資金 × 每次加碼比例 × 階數，
 * 金字塔把同一筆預算按 1:2:…:N 分到各階。
 */
export function rungAmounts(settings: Pick<DipLadderSettings, 'capitalWan' | 'amountPct' | 'maxRungs' | 'allocation'>) {
  const n = Math.max(1, Math.floor(settings.maxRungs));
  const budget = settings.capitalWan * 10_000 * settings.amountPct / 100 * n;
  if (settings.allocation !== 'pyramid') return Array.from({ length: n }, () => budget / n);
  const units = n * (n + 1) / 2;
  return Array.from({ length: n }, (_, index) => budget * (index + 1) / units);
}

export type DipLadderSettings = {
  capitalWan: number;
  targetPct: number;
  stepPct: number;
  amountPct: number;
  maxRungs: number;
  reference: 'peak' | 'start';
  refill: boolean;
  maMode: MaMode;
  allocation: Allocation;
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
  kind: 'open' | 'dip' | 'refill' | 'maSell' | 'maBuy';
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
  yearLineFrom?: string;
  /** 年線出一半的次數 */
  maExits: number;
  /** 期末另外保留的年線資金（side 模式） */
  reserve: number;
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
  /** 不拿來加碼、但算在總資產裡的現金（年線另存資金） */
  reserve?: number;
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

/** 0050 每日收盤與 240 日均線（前 239 天沒有均線） */
export function buildYearLine(baseRows: OhlcRow[], days = 240) {
  const result = new Map<string, { close: number; ma: number }>();
  let sum = 0;
  baseRows.forEach((row, index) => {
    sum += row.close;
    if (index >= days) sum -= baseRows[index - days].close;
    if (index >= days - 1) result.set(row.date, { close: row.close, ma: sum / days });
  });
  return result;
}

export function runDipLadderBacktest(rows: OhlcRow[], settings: DipLadderSettings, baseRows: OhlcRow[] = []): DipLadderResult {
  validate(settings);
  const series = rows.filter((row) => row.date >= settings.startDate && row.date <= settings.endDate);
  if (series.length < 2) throw new Error('所選期間至少需要 2 個交易日。');
  const useMa = settings.maMode !== 'off';
  const yearLine = useMa ? buildYearLine(baseRows) : new Map<string, { close: number; ma: number }>();
  if (useMa && !yearLine.size) throw new Error('年線防守需要 0050 資料，請稍候資料載入完成。');
  /** 年線開始有值的第一天（之前不判斷訊號，維持滿配置） */
  const yearLineFrom = useMa ? [...yearLine.keys()][0] : undefined;

  const initial = settings.capitalWan * 10_000;
  const target = settings.targetPct / 100;
  const amounts = rungAmounts(settings);
  const buyFee = (settings.commissionPct / 100) * (settings.discount / 10);
  const sellCost = buyFee + settings.taxPct / 100;
  const dailyRate = settings.cashRatePct / 100;

  const first = series[0];
  const openSpend = initial * target;
  let shares = openSpend / (1 + buyFee) / first.close;
  let cash = initial - openSpend;
  const holdShares = shares;
  let holdCash = cash;
  // 年線防守狀態
  let side = 0;
  let halved = false;
  let soldNet = 0;
  let pending: 'sell' | 'buy' | undefined;
  const firstSignal = yearLine.get(first.date);
  const startsBelow = Boolean(useMa && firstSignal && firstSignal.close < firstSignal.ma);
  if (startsBelow) {
    shares /= 2;
    soldNet = openSpend / 2;
    if (settings.maMode === 'side') side += soldNet;
    else cash += soldNet;
    halved = true;
  }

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
    const total = shares * price + cash + side;
    return total > 0 ? shares * price / total * 100 : 0;
  };

  trades.push({
    date: first.date, kind: 'open', label: startsBelow ? '起始建倉・已在年線下只買一半' : '起始建倉', price: first.close, dropPct: 0,
    amount: startsBelow ? openSpend / 2 : openSpend, cashAfter: cash, ratio: ratioAt(first.close),
  });

  let previousDate = first.date;
  for (let index = 0; index < series.length; index += 1) {
    const row = series[index];
    const price = row.close;
    if (index > 0) {
      const days = (Date.parse(row.date) - Date.parse(previousDate)) / DAY_MS;
      const growth = Math.pow(1 + dailyRate, days / 365);
      cash *= growth;
      side *= growth;
      holdCash *= growth;
      previousDate = row.date;

      // 年線訊號：前一天收盤決定，今天開盤成交
      const openPrice = row.open > 0 ? row.open : row.close;
      if (pending === 'sell') {
        const sold = shares / 2;
        const gross = sold * openPrice;
        soldNet = gross * (1 - sellCost);
        shares -= sold;
        if (settings.maMode === 'side') side += soldNet;
        else cash += soldNet;
        halved = true;
        trades.push({
          date: row.date, kind: 'maSell', label: '0050 跌破年線・賣出一半', price: openPrice, dropPct: Math.max(0, (1 - openPrice / refPrice) * 100),
          amount: -gross, cashAfter: cash + side, ratio: ratioAt(openPrice),
        });
      } else if (pending === 'buy') {
        const spend = settings.maMode === 'side' ? side : Math.min(cash, soldNet);
        if (settings.maMode === 'side') side = 0;
        else cash -= spend;
        if (spend > 1) shares += spend / (1 + buyFee) / openPrice;
        halved = false;
        trades.push({
          date: row.date, kind: 'maBuy', label: spend > 1 ? '0050 站回年線・買回' : '0050 站回年線・現金已用完', price: openPrice, dropPct: Math.max(0, (1 - openPrice / refPrice) * 100),
          amount: Math.max(0, spend), cashAfter: cash + side, ratio: ratioAt(openPrice),
        });
      }
      pending = undefined;

      if (price >= refPrice - EPS) {
        if (cycle) {
          // 價格回到參考價的這天，總資產與對照組一定也回本了（若還沒記錄）
          if (!cycle.assetRecoveredDate && shares * price + cash + side >= cycle.refTotal - EPS) {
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
        refTotal = shares * price + cash + side;
        holdRefTotal = holdShares * price + holdCash;
      } else {
        const dropPct = (1 - price / refPrice) * 100;
        while (rungsUsed < settings.maxRungs && dropPct + EPS >= (rungsUsed + 1) * settings.stepPct) {
          rungsUsed += 1;
          if (!cycle) {
            cycle = {
              refDate, refPrice, refTotal, troughDate: row.date, troughPrice: price, maxDropPct: dropPct,
              lowTotal: shares * price + cash + side, rungs: 0, invested: 0,
            };
          }
          const spend = Math.min(cash, amounts[rungsUsed - 1]);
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

    if (useMa) {
      const signal = yearLine.get(row.date);
      if (signal) {
        const below = signal.close < signal.ma;
        if (below && !halved) pending = 'sell';
        else if (!below && halved) pending = 'buy';
      }
    }

    const asset = shares * price;
    const total = asset + cash + side;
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
    curve.push({ date: row.date, total, asset, cash: cash + side, ratio: total > 0 ? asset / total * 100 : 0, hold, price, refPrice });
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
    yearLineFrom,
    maExits: trades.filter((trade) => trade.kind === 'maSell').length,
    reserve: side,
    hold: summarize(curve.map((point) => ({ date: point.date, value: point.hold })), initial, years),
    state: { price: last.price, shares, cash, refPrice, rungsUsed, refTotal: cycle ? cycle.refTotal : refTotal, reserve: side },
  };
}

/**
 * 從某個持倉狀態出發，假設 00631L 從目前價格依階梯一路跌到最後一階，
 * 每階照規則加碼，算出最低點的總資產、回本價與反彈情境。
 * 沒有交易成本與利息，等同文章的簡化模型。
 */
export function projectLadder(
  state: LadderState,
  settings: Pick<DipLadderSettings, 'stepPct' | 'maxRungs' | 'amountPct' | 'capitalWan' | 'allocation'>,
  buyFee = 0,
): LadderProjection {
  const amounts = rungAmounts(settings);
  let shares = state.shares;
  let cash = state.cash;
  const buys: LadderProjection['buys'] = [];
  const bottomPrice = state.refPrice * (1 - settings.maxRungs * settings.stepPct / 100);
  for (let rung = state.rungsUsed + 1; rung <= settings.maxRungs; rung += 1) {
    const price = state.refPrice * (1 - rung * settings.stepPct / 100);
    const amount = Math.min(cash, amounts[rung - 1]);
    if (amount > 1) {
      shares += amount / (1 + buyFee) / price;
      cash -= amount;
    }
    buys.push({ price, dropPct: rung * settings.stepPct, amount: Math.max(0, amount), value: 0 });
  }
  // 每筆加碼（含起始部位）跌到最低階時的市值
  const lowest = Math.min(bottomPrice, state.price);
  for (const buy of buys) buy.value = buy.amount / (1 + buyFee) / buy.price * lowest;

  const reserve = state.reserve ?? 0;
  const bottomAsset = shares * lowest;
  const bottomTotal = bottomAsset + cash + reserve;
  const breakevenPrice = shares > 0 && state.refTotal > cash + reserve ? (state.refTotal - cash - reserve) / shares : undefined;
  const levels = new Set<number>([lowest, state.refPrice]);
  for (let rung = settings.maxRungs - 1; rung >= 1; rung -= 1) {
    const price = state.refPrice * (1 - rung * settings.stepPct / 100);
    if (price > lowest + EPS) levels.add(price);
  }
  const scenarios: LadderProjection['scenarios'] = [...levels].sort((a, b) => a - b).map((price) => ({
    price, vsRefPct: (price / state.refPrice - 1) * 100, total: shares * price + cash + reserve,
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
