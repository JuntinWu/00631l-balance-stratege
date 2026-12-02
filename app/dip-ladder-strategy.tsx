'use client';

import { useMemo, useRef, useState } from 'react';
import { build0050Benchmark } from './0050-benchmark';
import LineChart, { BASE_BENCHMARK_COLOR, BASE_BENCHMARK_LABEL, compactMoney } from './asset-chart';
import DrawdownChart, { DrawdownMetric } from './drawdown-chart';
import {
  projectLadder,
  rungAmounts,
  runDipLadderBacktest,
  summarize,
  type DipLadderPoint,
  type DipLadderSettings,
  type DipLadderSummary,
  type LadderState,
} from './dip-ladder-backtest';
import type { OhlcRow } from './price-adjustments';

const defaults: DipLadderSettings = {
  capitalWan: 1000,
  targetPct: 70,
  stepPct: 10,
  amountPct: 5,
  maxRungs: 5,
  reference: 'peak',
  refill: false,
  maMode: 'off',
  allocation: 'equal',
  cashRatePct: 1,
  commissionPct: 0.1425,
  discount: 1.8,
  taxPct: 0.1,
  startDate: '',
  endDate: '',
};

const money = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 });
const percent = (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
const wan = (value: number) => `${(value / 10_000).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 萬`;
const wanShort = (yuan: number) => `${(yuan / 10_000).toLocaleString('zh-TW', { maximumFractionDigits: 2 })} 萬`;
const slash = (date?: string) => date ? date.replaceAll('-', '/') : '—';
const daysBetween = (from?: string, to?: string) => from && to ? Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) : undefined;

const COLORS = { total: '#d99a1e', hold: '#4786aa', dip: '#c34c3e', exit: '#7b5d94' };
const MA_LABEL: Record<DipLadderSettings['maMode'], string> = {
  off: '不用年線',
  pool: '跌破年線出一半・錢併入加碼現金',
  side: '跌破年線出一半・錢另存',
};

function StrategyChart({ points, benchmark, log, dipDates, exitDates }: { points: DipLadderPoint[]; benchmark: ReadonlyMap<string, number>; log: boolean; dipDates: ReadonlySet<string>; exitDates: ReadonlySet<string> }) {
  const width = 1080;
  const height = 330;
  const pad = { left: 70, right: 20, top: 22, bottom: 42 };
  const sampled = useMemo(() => {
    const step = Math.max(1, Math.ceil(points.length / 720));
    return points.map((point, index) => ({ point, index })).filter(({ index }) => index % step === 0 || index === points.length - 1);
  }, [points]);
  const values = points.flatMap((point) => [point.total, point.hold, benchmark.get(point.date) ?? point.total]);
  const max = Math.max(...values, 1);
  const min = log ? Math.max(1, Math.min(...values) * 0.9) : 0;
  const scale = (value: number) => log
    ? (Math.log(Math.max(value, min)) - Math.log(min)) / Math.max(1e-9, Math.log(max) - Math.log(min))
    : value / max;
  const x = (index: number) => pad.left + index / Math.max(1, points.length - 1) * (width - pad.left - pad.right);
  const y = (value: number) => pad.top + (1 - scale(value)) * (height - pad.top - pad.bottom);
  const line = (pick: (point: DipLadderPoint) => number | undefined) => {
    let started = false;
    return sampled.map(({ point, index }) => {
      const value = pick(point);
      if (value === undefined) return '';
      const command = started ? 'L' : 'M';
      started = true;
      return `${command}${x(index).toFixed(1)},${y(value).toFixed(1)}`;
    }).join(' ');
  };
  const ticks = [0, .25, .5, .75, 1].map((t) => log ? Math.exp(Math.log(min) + t * (Math.log(max) - Math.log(min))) : max * t);
  const dateTicks = [0, .25, .5, .75, 1].map((t) => Math.round(t * (points.length - 1)));
  const dipDays = points.map((point, index) => ({ point, index })).filter(({ point }) => dipDates.has(point.date));
  const exitDays = points.map((point, index) => ({ point, index })).filter(({ point }) => exitDates.has(point.date));
  return <div className="chart-wrap">
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="低檔加碼、七三不加碼與 100% 持有 0050 的資產曲線">
      {ticks.map((tick) => <g key={tick}>
        <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} className="grid-line" />
        <text x={pad.left - 12} y={y(tick) + 4} textAnchor="end" className="axis-label">{compactMoney(tick)}</text>
      </g>)}
      {dateTicks.map((index) => <text key={index} x={x(index)} y={height - 14} textAnchor="middle" className="axis-label">{points[index]?.date.slice(0, 7).replace('-', '/')}</text>)}
      <path d={line((point) => benchmark.get(point.date))} fill="none" stroke={BASE_BENCHMARK_COLOR} strokeWidth="2.2" strokeDasharray="7 4" />
      <path d={line((point) => point.hold)} fill="none" stroke={COLORS.hold} strokeWidth="2.2" />
      <path d={line((point) => point.total)} fill="none" stroke={COLORS.total} strokeWidth="2.8" strokeLinejoin="round" />
      {exitDays.map(({ point, index }) => <rect key={`exit-${point.date}`} x={x(index) - 4} y={y(point.total) - 4} width="8" height="8" fill={COLORS.exit} stroke="white" strokeWidth="1.2"><title>{`${slash(point.date)} 0050 跌破年線・賣出一半`}</title></rect>)}
      {dipDays.map(({ point, index }) => <circle key={point.date} cx={x(index)} cy={y(point.total)} r="4.5" fill={COLORS.dip} stroke="white" strokeWidth="1.5"><title>{`${slash(point.date)} 加碼・00631L ${point.price.toFixed(2)}`}</title></circle>)}
    </svg>
    <div className="legend">
      <span><i style={{ background: COLORS.total }} />低檔加碼</span>
      <span><i style={{ background: COLORS.hold }} />七三不加碼</span>
      <span><i className="benchmark-swatch" style={{ color: BASE_BENCHMARK_COLOR }} />{BASE_BENCHMARK_LABEL}</span>
      <span><i style={{ background: COLORS.dip }} />加碼日</span>
      {exitDays.length > 0 && <span><i style={{ background: COLORS.exit, borderRadius: 0 }} />年線出一半</span>}
    </div>
  </div>;
}

function Projection({ state, settings, title, note }: {
  state: LadderState;
  settings: DipLadderSettings;
  title: string;
  note: string;
}) {
  const projection = projectLadder(state, settings);
  const startValue = state.shares * projection.bottomPrice;
  return <div className="ladder-projection">
    <p className="setting-help">{note}</p>
    <div className="two-column ladder-columns">
      <article className="panel">
        <div className="panel-title"><h3>{title}</h3><span>跌到 {projection.bottomPrice.toFixed(2)} 元時每筆部位的市值</span></div>
        <div className="table-wrap full"><table>
          <thead><tr><th>買進價格</th><th>相對參考價</th><th>投入金額</th><th>跌至 {projection.bottomPrice.toFixed(2)} 元後市值</th></tr></thead>
          <tbody>
            <tr><td>{state.price.toFixed(2)} 元<small className="muted-cell">（{state.rungsUsed || state.price < state.refPrice ? '目前持有' : '起始部位'}）</small></td><td className={state.price < state.refPrice ? 'negative' : ''}>{state.price < state.refPrice ? percent((state.price / state.refPrice - 1) * 100) : '—'}</td><td>{wan(state.shares * state.price)}<small className="muted-cell">（現值）</small></td><td>{wan(startValue)}</td></tr>
            {projection.buys.map((buy, index) => <tr key={index}><td>{buy.price.toFixed(2)} 元</td><td className="negative">−{buy.dropPct.toFixed(0)}%</td><td>{buy.amount > 0 ? wan(buy.amount) : '現金不足'}</td><td>{wan(buy.value)}</td></tr>)}
            <tr className="total-row"><td>正二合計</td><td /><td /><td>{wan(projection.bottomAsset)}</td></tr>
            <tr className="total-row"><td>剩餘現金</td><td /><td /><td>{wan(projection.bottomCash)}</td></tr>
            {(state.reserve ?? 0) > 1 && <tr className="total-row"><td>年線另存資金</td><td /><td /><td>{wan(state.reserve ?? 0)}<small className="muted-cell">（不拿來加碼）</small></td></tr>}
            <tr className="total-row"><td>總資產</td><td /><td /><td>{wan(projection.bottomTotal)}<small className="muted-cell">（{percent((projection.bottomTotal / state.refTotal - 1) * 100)}）</small></td></tr>
          </tbody>
        </table></div>
      </article>
      <article className="panel breakeven-card">
        <span>總資產回到 {wan(state.refTotal)} 的正二價格</span>
        <strong>{projection.breakevenPrice !== undefined ? `${projection.breakevenPrice.toFixed(2)} 元` : '—'}</strong>
        {projection.reboundPct !== undefined && projection.breakevenPrice !== undefined && <p>
          從 {projection.bottomPrice.toFixed(2)} 元反彈 <b>{percent(projection.reboundPct)}</b>，
          仍比參考價 {state.refPrice.toFixed(2)} 元低 <b>{Math.max(0, (1 - projection.breakevenPrice / state.refPrice) * 100).toFixed(2)}%</b>。
          不加碼的話，正二要反彈 {percent((state.refPrice / projection.bottomPrice - 1) * 100)} 才回到參考價。
        </p>}
      </article>
    </div>
    <article className="panel">
      <div className="panel-title"><h3>不同反彈價位的總資產</h3><span>持倉固定在最低階加碼完的狀態</span></div>
      <div className="table-wrap full"><table>
        <thead><tr><th>正二價格</th><th>相對參考價</th><th>總資產</th><th>相對回本目標</th></tr></thead>
        <tbody>{projection.scenarios.map((row, index) => <tr key={index} className={row.breakeven ? 'breakeven-row' : ''}>
          <td>{row.price.toFixed(2)} 元{row.breakeven && <b>　回本價</b>}</td>
          <td className={row.vsRefPct < 0 ? 'negative' : ''}>{percent(row.vsRefPct)}</td>
          <td>{wan(row.total)}</td>
          <td className={row.total >= state.refTotal - 1 ? 'positive' : 'negative'}>{percent((row.total / state.refTotal - 1) * 100)}</td>
        </tr>)}</tbody>
      </table></div>
    </article>
  </div>;
}

export default function DipLadderStrategy({ baseRows, leveragedRows }: { baseRows: OhlcRow[]; leveragedRows: OhlcRow[] }) {
  const [draft, setDraft] = useState(defaults);
  const [applied, setApplied] = useState(defaults);
  const [projectFrom, setProjectFrom] = useState<'fresh' | 'current'>('fresh');
  const [log, setLog] = useState(true);
  const resultRef = useRef<HTMLElement>(null);
  const earliest = leveragedRows[0]?.date ?? '';
  const latest = leveragedRows.at(-1)?.date ?? '';
  const startDate = draft.startDate || earliest;
  const endDate = draft.endDate || latest;

  const { result, alternate, noMa, otherAllocation, error } = useMemo(() => {
    if (!leveragedRows.length) return { result: null, alternate: null, noMa: null, otherAllocation: null, error: '' };
    const settings = { ...applied, startDate: applied.startDate || earliest, endDate: applied.endDate || latest };
    try {
      return {
        result: runDipLadderBacktest(leveragedRows, settings, baseRows),
        alternate: runDipLadderBacktest(leveragedRows, { ...settings, refill: !settings.refill }, baseRows),
        noMa: settings.maMode === 'off' ? null : runDipLadderBacktest(leveragedRows, { ...settings, maMode: 'off' }, baseRows),
        otherAllocation: runDipLadderBacktest(leveragedRows, { ...settings, allocation: settings.allocation === 'pyramid' ? 'equal' : 'pyramid' }, baseRows),
        error: '',
      };
    } catch (reason) {
      return { result: null, alternate: null, noMa: null, otherAllocation: null, error: reason instanceof Error ? reason.message : '回測失敗。' };
    }
  }, [applied, leveragedRows, baseRows, earliest, latest]);

  const benchmark = useMemo(() => result
    ? build0050Benchmark(result.curve, baseRows, result.initial, result.buyFee, 'close')
    : new Map<string, number>(), [result, baseRows]);
  const benchmarkSummary = useMemo<DipLadderSummary | undefined>(() => {
    if (!result || !benchmark.size) return undefined;
    return summarize([...benchmark].map(([date, value]) => ({ date, value })), result.initial, result.years);
  }, [result, benchmark]);
  const drawdownPoints = useMemo(() => result?.curve.map((point) => ({ date: point.date, value: point.total })) ?? [], [result]);
  const ratioPoints = useMemo(() => result?.curve ?? [], [result]);
  const dipDates = useMemo(() => new Set(result?.trades.filter((trade) => trade.kind === 'dip' && trade.amount > 0).map((trade) => trade.date)), [result]);
  const exitDates = useMemo(() => new Set(result?.trades.filter((trade) => trade.kind === 'maSell').map((trade) => trade.date)), [result]);

  const set = <K extends keyof DipLadderSettings>(key: K, value: DipLadderSettings[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const num = (key: 'capitalWan' | 'targetPct' | 'stepPct' | 'amountPct' | 'maxRungs' | 'cashRatePct' | 'commissionPct' | 'discount' | 'taxPct') =>
    (event: React.ChangeEvent<HTMLInputElement>) => set(key, Number(event.target.value));
  const rungs = Array.from({ length: Math.max(0, Math.min(20, Math.floor(draft.maxRungs) || 0)) }, (_, index) => index + 1);
  const draftAmounts = rungAmounts({ ...draft, maxRungs: Math.max(1, rungs.length) });
  const budgetWan = draftAmounts.reduce((sum, value) => sum + value, 0);
  const isPyramid = draft.allocation === 'pyramid';
  const unitYuan = draftAmounts[0] ?? 0;
  const refName = applied.reference === 'peak' ? '收盤前高' : '起始價';

  const freshState: LadderState | undefined = result ? (() => {
    const price = result.state.price;
    const capital = applied.capitalWan * 10_000;
    return { price, shares: capital * applied.targetPct / 100 / price, cash: capital * (1 - applied.targetPct / 100), refPrice: price, rungsUsed: 0, refTotal: capital };
  })() : undefined;
  const currentState = result?.state;
  const shownCycles = result?.cycles.filter((cycle) => cycle.invested > 0 || !cycle.priceRecoveredDate) ?? [];
  const emptyCycles = (result?.cycles.length ?? 0) - shownCycles.length;
  const inDrawdown = currentState ? currentState.price < currentState.refPrice - 1e-9 : false;

  const refillNote = (refill: boolean) => refill ? '回到參考價補回現金' : '不補回現金（文章原版）';
  const allocName = (allocation: DipLadderSettings['allocation']) => allocation === 'pyramid' ? '金字塔加碼' : '低檔加碼';
  const maNote = applied.maMode === 'off' ? '' : `・${MA_LABEL[applied.maMode]}`;
  const rows: Array<{ name: string; note: string; summary?: DipLadderSummary; highlight?: boolean }> = result && alternate ? [
    { name: allocName(applied.allocation), note: `${refillNote(applied.refill)}${maNote}`, summary: result, highlight: true },
    ...(otherAllocation ? [{ name: allocName(applied.allocation === 'pyramid' ? 'equal' : 'pyramid'), note: `${applied.allocation === 'pyramid' ? '每階平均' : '1:2:3:4:5'}・${refillNote(applied.refill)}${maNote}`, summary: otherAllocation }] : []),
    { name: allocName(applied.allocation), note: `${refillNote(!applied.refill)}${maNote}`, summary: alternate },
    ...(noMa ? [{ name: allocName(applied.allocation), note: `${refillNote(applied.refill)}・不用年線`, summary: noMa }] : []),
    { name: '七三不加碼', note: `${applied.targetPct}／${100 - applied.targetPct} 建倉後不動`, summary: result.hold },
    { name: '100% 0050', note: '同本金一次買進，含息還原', summary: benchmarkSummary },
  ] : [];

  return <div className="strategy-pane dip-strategy">
    <section className="workspace" id="dip-settings">
      <div className="section-heading"><div><span>01</span><h2>正二腰斬，逢低加碼</h2></div><p>保留現金，跌越深買越多</p></div>
      <div className="conversion-rule ladder-rule">
        <div>
          <span>00631L 相對{draft.reference === 'peak' ? '收盤前高' : '起始價'}</span>
          <strong>{isPyramid ? `每跌 ${draft.stepPct} 個百分點，多加碼一份（每份 ${wanShort(unitYuan)}）` : `每跌 ${draft.stepPct} 個百分點，加碼 ${wanShort(unitYuan)}`}</strong>
          <p>起始 {draft.targetPct}% 正二、{100 - draft.targetPct}% 現金。最多加碼 {draft.maxRungs} 次，共 {wanShort(budgetWan)}{isPyramid ? `，按 ${rungs.join(':')} 越跌買越多` : ''}；{draft.refill ? '收盤回到參考價時賣出正二，把現金補回起始比例。' : '漲回去也不賣，現金用完就不再加碼。'}{draft.maMode !== 'off' && ' 另外，0050 跌破年線時先賣出一半正二，站回年線再買回。'}</p>
        </div>
        <ol style={{ gridTemplateColumns: `repeat(${Math.min(rungs.length, 5) || 1}, 1fr)` }}>
          {rungs.map((rung) => <li key={rung}><b>−{(rung * draft.stepPct).toFixed(0)}%</b><span>{isPyramid ? `${rung} 份・` : ''}加碼 {wanShort(draftAmounts[rung - 1] ?? 0)}</span><em>累計 {wanShort(draftAmounts.slice(0, rung).reduce((sum, value) => sum + value, 0))}</em></li>)}
        </ol>
      </div>
      <form onSubmit={(event) => {
        event.preventDefault();
        setApplied(draft);
        requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: 'smooth' }));
      }}>
        <div className="setting-block">
          <h3>回測期間</h3>
          <div className="form-grid dates">
            <label className="field"><span>開始日期</span><div className="input-shell"><input type="date" required value={startDate} min={earliest} max={endDate} onChange={(event) => set('startDate', event.target.value)} /></div></label>
            <label className="field"><span>結束日期</span><div className="input-shell"><input type="date" required value={endDate} min={startDate} max={latest} onChange={(event) => set('endDate', event.target.value)} /></div></label>
          </div>
        </div>
        <div className="setting-block">
          <h3>資金配置</h3>
          <div className="form-grid">
            <label className="field"><span>起始資金</span><div className="input-shell"><input type="number" required min={1} value={draft.capitalWan || ''} onChange={num('capitalWan')} /><b>萬元</b></div></label>
            <label className="field"><span>正二起始比例</span><div className="input-shell"><input type="number" required min={1} max={100} step={1} value={draft.targetPct || ''} onChange={num('targetPct')} /><b>%</b></div></label>
            <label className="field"><span>現金年利率</span><div className="input-shell"><input type="number" min={0} max={20} step={0.1} value={draft.cashRatePct} onChange={num('cashRatePct')} /><b>%</b></div></label>
          </div>
        </div>
        <div className="setting-block">
          <h3>加碼階梯</h3>
          <div className="form-grid">
            <label className="field"><span>加碼級距</span><div className="input-shell"><input type="number" required min={1} max={50} step={1} value={draft.stepPct || ''} onChange={num('stepPct')} /><b>%</b></div></label>
            <label className="field"><span>{draft.allocation === 'pyramid' ? '平均每階加碼（起始資金的）' : '每次加碼（起始資金的）'}</span><div className="input-shell"><input type="number" required min={0.5} max={100} step={0.5} value={draft.amountPct || ''} onChange={num('amountPct')} /><b>%</b></div></label>
            <label className="field"><span>最多加碼次數</span><div className="input-shell"><input type="number" required min={1} max={20} step={1} value={draft.maxRungs || ''} onChange={num('maxRungs')} /><b>次</b></div></label>
            <label className="field allocation-field"><span>加碼分配</span><div className="input-shell"><select value={draft.allocation} onChange={(event) => set('allocation', event.target.value as DipLadderSettings['allocation'])}>
              <option value="equal">平均（每階一樣）</option>
              <option value="pyramid">金字塔 1:2:3:4:5（越跌買越多）</option>
            </select></div></label>
            <label className="field"><span>跌幅參考價</span><div className="input-shell"><select value={draft.reference} onChange={(event) => set('reference', event.target.value as DipLadderSettings['reference'])}>
              <option value="peak">收盤前高（創新高後重新啟用）</option>
              <option value="start">起始配置日價格（文章原版）</option>
            </select></div></label>
          </div>
          <label className="weekly-filter">
            <input type="checkbox" checked={draft.refill} onChange={(event) => set('refill', event.target.checked)} />
            <span>收盤回到參考價時，賣出正二把現金補回 {100 - draft.targetPct}%</span>
          </label>
          <p className="setting-help">金字塔分配時，總預算不變（起始資金 × 平均每階比例 × 次數），第 k 階加碼 k 份；預設 250 萬分成 15 份，每份 16.67 萬。以 00631L 收盤價判斷、以收盤價成交；同一天跌穿多階，每階各加碼一次。現金不夠一份時，投入剩下的現金。收盤回到參考價，本輪結束、階梯重新啟用。</p>
        </div>
        <div className="setting-block">
          <h3>年線防守（選項）</h3>
          <div className="form-grid">
            <label className="field ma-mode-field"><span>0050 跌破 240 日年線</span><div className="input-shell"><select value={draft.maMode} onChange={(event) => set('maMode', event.target.value as DipLadderSettings['maMode'])}>
              <option value="off">不使用（文章原版）</option>
              <option value="pool">出一半，賣的錢併入加碼現金</option>
              <option value="side">出一半，賣的錢另存、站回才買回</option>
            </select></div></label>
          </div>
          <p className="setting-help">0050 收盤跌破 240 日均線，下一個交易日開盤賣出一半正二；收盤站回年線，下一個交易日開盤買回。「併入加碼現金」時，賣得的錢可以拿來低檔加碼，站回年線時買回當初賣得的金額（以剩下的現金為限）；「另存」時這筆錢不碰，站回年線全數買回。起始日已在年線下，就只先買一半。0050 年線要累積 240 個交易日，2014/12 以前不判斷。</p>
        </div>
        <details className="costs">
          <summary>交易成本設定 <span>買進 {(draft.commissionPct * draft.discount / 10).toFixed(4)}%・賣出另計證交稅 {draft.taxPct}%</span></summary>
          <div className="form-grid">
            <label className="field"><span>手續費牌告</span><div className="input-shell"><input type="number" step={0.0001} value={draft.commissionPct} onChange={num('commissionPct')} /><b>%</b></div></label>
            <label className="field"><span>手續費折數</span><div className="input-shell"><input type="number" step={0.1} value={draft.discount} onChange={num('discount')} /><b>折</b></div></label>
            <label className="field"><span>證交稅（賣出）</span><div className="input-shell"><input type="number" step={0.01} value={draft.taxPct} onChange={num('taxPct')} /><b>%</b></div></label>
          </div>
        </details>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="run-button" disabled={!earliest}><span>▶</span>執行低檔加碼回測<small>收盤價觸發、收盤價成交</small></button>
      </form>
    </section>

    {result && freshState && currentState && <section className="workspace" id="dip-scenario">
      <div className="section-heading"><div><span>02</span><h2>腰斬試算：要漲回多少才回本？</h2></div><p>文章的簡化模型，套用你的參數</p></div>
      <div className="segmented" role="tablist" aria-label="試算起點">
        <button type="button" role="tab" aria-selected={projectFrom === 'fresh'} className={projectFrom === 'fresh' ? 'active' : ''} onClick={() => setProjectFrom('fresh')}>今天重新配置</button>
        <button type="button" role="tab" aria-selected={projectFrom === 'current'} className={projectFrom === 'current' ? 'active' : ''} onClick={() => setProjectFrom('current')}>回測期末的持倉</button>
      </div>
      {projectFrom === 'fresh'
        ? <Projection
            state={freshState}
            settings={applied}
            title={`從 ${freshState.price.toFixed(2)} 元一路跌 ${(applied.stepPct * applied.maxRungs).toFixed(0)}%`}
            note={`假設 ${slash(latest)} 以收盤價 ${freshState.price.toFixed(2)} 元重新配置 ${money.format(applied.capitalWan)} 萬（${applied.targetPct}% 正二），之後正二每跌 ${applied.stepPct} 個百分點加碼一次。不計交易成本、利息，也沒有每日槓桿重設的波動耗損，跟文章一樣只用價格比例計算。`}
          />
        : <Projection
            state={currentState}
            settings={applied}
            title={inDrawdown ? `已加碼 ${currentState.rungsUsed} 階，剩下階梯跌完` : `從前高 ${currentState.refPrice.toFixed(2)} 元一路跌下去`}
            note={inDrawdown
              ? `回測期末（${slash(latest)}）00631L 收 ${currentState.price.toFixed(2)} 元，距${refName} ${currentState.refPrice.toFixed(2)} 元 −${((1 - currentState.price / currentState.refPrice) * 100).toFixed(2)}%，本輪已加碼 ${currentState.rungsUsed} 階、剩 ${wan(currentState.cash)} 現金。下表假設剩下的階梯全部觸發，回本目標是參考日的總資產。`
              : `回測期末（${slash(latest)}）00631L 收在${refName}，持有 ${wan(currentState.shares * currentState.price)} 正二、${wan(currentState.cash)} 現金。下表假設從這裡依階梯一路跌下去。`}
          />}
    </section>}

    {result && <section className="results" id="dip-results" ref={resultRef}>
      <div className="results-head">
        <div><p className="eyebrow">BUY THE DIP LADDER</p><h2>回測結果</h2></div>
        <div className="strategy-chip">{applied.targetPct}% 正二・每跌 {applied.stepPct}% {applied.allocation === 'pyramid' ? `金字塔加碼共 ${applied.amountPct * applied.maxRungs}%` : `加碼 ${applied.amountPct}%`}<b>{refName}・{applied.refill ? '回本補現金' : '不補現金'}{applied.maMode !== 'off' ? `・年線出一半（${applied.maMode === 'pool' ? '併入現金' : '另存'}）` : ''}</b></div>
      </div>
      <div className="metrics">
        <article className="metric primary"><span>期末資產</span><strong>{money.format(result.ending)}<small>元</small></strong><p>起始 {money.format(result.initial)} 元</p></article>
        <article className="metric"><span>總報酬率</span><strong className={result.totalReturn >= 0 ? 'positive' : 'negative'}>{percent(result.totalReturn)}</strong><p>七三不加碼 {percent(result.hold.totalReturn)}</p></article>
        {result.years < 1
          ? <article className="metric"><span>期間報酬（未滿一年，不年化）</span><strong className={result.totalReturn >= 0 ? 'positive' : 'negative'}>{percent(result.totalReturn)}</strong><p>約 {Math.max(1, Math.round(result.years * 12))} 個月</p></article>
          : <article className="metric"><span>複合年化報酬率</span><strong className={result.cagr >= 0 ? 'positive' : 'negative'}>{percent(result.cagr)}</strong><p>七三不加碼 {percent(result.hold.cagr)}</p></article>}
        <DrawdownMetric points={drawdownPoints} />
        <article className="metric"><span>低檔加碼</span><strong>{result.dipCount}<small>次</small></strong><p>{applied.maMode !== 'off' ? `年線出一半 ${result.maExits} 次・` : ''}期末現金 {compactMoney(result.curve.at(-1)!.cash)}・正二 {result.curve.at(-1)!.ratio.toFixed(1)}%</p></article>
      </div>

      <article className="panel">
        <div className="panel-title"><h3>{rows.length} 種做法比較</h3><span>同一段期間、同樣起始資金</span></div>
        <div className="table-wrap"><table>
          <thead><tr><th>做法</th><th>說明</th><th>期末資產</th><th>{result.years < 1 ? '期間報酬' : '年化報酬'}</th><th>最大回撤金額</th><th>當時跌幅</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={`${row.name}-${row.note}`} className={row.highlight ? 'highlight-row' : ''}>
            <td><b>{row.name}</b></td><td>{row.note}</td>
            {row.summary ? <>
              <td>{wan(row.summary.ending)}</td>
              <td className={(result.years < 1 ? row.summary.totalReturn : row.summary.cagr) >= 0 ? 'positive' : 'negative'}>{percent(result.years < 1 ? row.summary.totalReturn : row.summary.cagr)}</td>
              <td className="negative">−{wan(Math.abs(row.summary.mddAmount))}</td>
              <td className="negative">{row.summary.mddPct.toFixed(2)}%</td>
            </> : <td colSpan={4}>期間內沒有 0050 資料</td>}
          </tr>)}</tbody>
        </table></div>
      </article>

      <article className="panel chart-panel">
        <div className="panel-title"><h3>資產權益曲線</h3><span>
          <label className="inline-toggle"><input type="checkbox" checked={log} onChange={(event) => setLog(event.target.checked)} />對數刻度</label>
        </span></div>
        <StrategyChart points={result.curve} benchmark={benchmark} log={log} dipDates={dipDates} exitDates={exitDates} />
      </article>
      <article className="panel drawdown-panel"><div className="panel-title"><h3>資產最大回撤</h3><span>每日總資產相對歷史前高的金額差</span></div><DrawdownChart points={drawdownPoints} label="低檔加碼策略資產回撤" /></article>

      <details className="panel trade-panel" open>
        <summary><span>每輪下跌：資產比價格先回本嗎？</span><b>{shownCycles.length} 輪{emptyCycles > 0 && `・另 ${emptyCycles} 輪現金已用完`}</b></summary>
        <div className="table-wrap"><table>
          <thead><tr><th>參考日</th><th>參考價</th><th>最低點</th><th>最大跌幅</th><th>加碼</th><th>資產回本日</th><th>當時正二價格</th><th>價格回本日</th><th>資產提前</th><th>七三不加碼回本日</th></tr></thead>
          <tbody>{shownCycles.map((cycle, index) => {
            const lead = daysBetween(cycle.assetRecoveredDate, cycle.priceRecoveredDate);
            return <tr key={index}>
              <td>{slash(cycle.refDate)}</td>
              <td>{cycle.refPrice.toFixed(2)}</td>
              <td>{slash(cycle.troughDate)}・{cycle.troughPrice.toFixed(2)}</td>
              <td className="negative">−{cycle.maxDropPct.toFixed(1)}%</td>
              <td>{cycle.rungs} 階・{cycle.invested > 0 ? compactMoney(cycle.invested) : '現金不足'}</td>
              <td className={cycle.assetRecoveredDate ? 'buy' : ''}>{cycle.assetRecoveredDate ? slash(cycle.assetRecoveredDate) : '尚未回本'}</td>
              <td>{cycle.assetRecoveredPrice !== undefined ? `${cycle.assetRecoveredPrice.toFixed(2)}（${percent((cycle.assetRecoveredPrice / cycle.refPrice - 1) * 100)}）` : '—'}</td>
              <td>{cycle.priceRecoveredDate ? slash(cycle.priceRecoveredDate) : '尚未回到參考價'}</td>
              <td className={lead ? 'positive' : ''}>{lead !== undefined ? (lead > 0 ? `早 ${lead} 天` : '同一天') : cycle.assetRecoveredDate ? '價格尚未回本' : '—'}</td>
              <td>{cycle.holdRecoveredDate ? slash(cycle.holdRecoveredDate) : '尚未回本'}</td>
            </tr>;
          })}</tbody>
        </table></div>
        <p className="backtest-note">「資產回本」＝總資產回到參考日收盤後的總資產。表中只列有加碼、或還沒回到參考價的輪次；{emptyCycles > 0 ? `另外 ${emptyCycles} 輪跌破第一階時現金已經用完，資產和價格同一天回本，跟七三不加碼一樣。` : ''}{!applied.refill && emptyCycles > 0 ? '想讓每輪都有子彈，可以勾選「補回現金」。' : ''}</p>
      </details>

      <div className="two-column">
        <article className="panel"><div className="panel-title"><h3>00631L 占比走勢</h3><span>加碼後上升，{applied.refill ? '回到參考價補回現金時下降' : '不會主動降回'}{applied.maMode !== 'off' ? '；跌破年線時減半' : ''}</span></div><LineChart points={ratioPoints} ratio /></article>
        <article className="panel annual-panel"><div className="panel-title"><h3>逐年報酬</h3><span>{result.annual.length} 個年度</span></div><div className="annual-list">{result.annual.map((row) => <div key={row.year}><b>{row.year}</b><span className={row.returnPct >= 0 ? 'positive' : 'negative'}>{percent(row.returnPct)}</span><em>{compactMoney(row.ending)}</em></div>)}</div></article>
      </div>

      <details className="panel trade-panel">
        <summary><span>交易明細</span><b>{result.trades.length} 筆</b></summary>
        <div className="table-wrap"><table>
          <thead><tr><th>日期</th><th>動作</th><th>00631L 收盤</th><th>距參考價</th><th>金額</th><th>剩餘現金</th><th>成交後正二占比</th></tr></thead>
          <tbody>{result.trades.map((trade, index) => <tr key={index}>
            <td>{slash(trade.date)}</td>
            <td className={trade.amount < 0 ? 'sell' : trade.amount > 0 ? 'buy' : ''}>{trade.label}</td>
            <td>{trade.price.toFixed(2)}</td>
            <td className={trade.dropPct > 0 ? 'negative' : ''}>{trade.dropPct > 0 ? `−${trade.dropPct.toFixed(2)}%` : '—'}</td>
            <td>{trade.amount === 0 ? '—' : `${trade.amount < 0 ? '賣出 ' : '買進 '}${money.format(Math.abs(trade.amount))} 元`}</td>
            <td>{money.format(trade.cashAfter)} 元</td>
            <td>{trade.ratio.toFixed(1)}%</td>
          </tr>)}</tbody>
        </table></div>
      </details>
    </section>}

    <section className="method" id="dip-method">
      <div><span>03</span><h2>計算方式</h2></div>
      <ol>
        <li><b>起始配置</b><p>起始配置日以 00631L 收盤價買進設定比例（預設 70%），其餘留現金；現金依年利率日複利計息。</p></li>
        <li><b>階梯加碼</b><p>00631L 收盤價相對參考價每多跌一個級距（預設 10 個百分點），以當天收盤價加碼一份「起始資金 × 加碼比例」（預設 5%＝50 萬）。每階只觸發一次，同一天跌穿多階就各加碼一次；現金不足一份時投入剩下的現金。</p></li>
        <li><b>加碼分配</b><p>平均：每階加碼一樣多。金字塔：總預算相同，第 k 階加碼 k 份（1:2:3:4:5），越跌買越多。真的跌到最後一階時，金字塔的平均成本較低、回本價也較低；只跌一兩階時，金字塔投入的錢比較少。</p></li>
        <li><b>參考價與重新啟用</b><p>預設用收盤前高：收盤創新高就更新參考價。也可改成起始配置日的價格（文章原版），之後所有跌幅都以那天為準。收盤回到參考價時，本輪結束、階梯重新啟用。</p></li>
        <li><b>（選項）補回現金</b><p>收盤回到參考價、且本輪有加碼過時，賣出正二把配置調回起始比例，讓下一次大跌還有現金可用。賣出計入手續費與 0.1% 證交稅。</p></li>
        <li><b>（選項）年線防守</b><p>0050 以含息還原價計算 240 日均線。收盤跌破年線，下一個交易日開盤賣出一半 00631L；收盤站回年線，下一個交易日開盤買回。賣得的錢可以併入加碼現金，或另外保留到站回年線才買回。賣出計入手續費與 0.1% 證交稅。</p></li>
        <li><b>回本判斷</b><p>參考日收盤後的總資產就是回本目標。「資產回本日」是總資產第一次回到這個金額的日子，和 00631L 收盤回到參考價的日子比較，就能看出逢低加碼讓資產提前多少天回本。</p></li>
        <li><b>腰斬試算</b><p>直接套用文章的簡化模型：價格依階梯一路跌到最後一階，再計算不同反彈價位的總資產與回本價。這個試算不含交易成本、利息與每日槓桿重設的波動耗損，真實路徑請看上面的回測。</p></li>
      </ol>
    </section>
  </div>;
}
