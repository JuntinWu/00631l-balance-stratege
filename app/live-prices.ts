import type { OhlcRow } from './price-adjustments';

/**
 * 頁面載入時，向 FinMind 抓「內建 JSON 最後一天之後」的日 K，接在後面。
 *
 * 內建 JSON 與 scripts/update-data.mjs 同一口徑：原始價格（未還原分割，分割由 price-adjustments.ts
 * 在瀏覽器處理），除息日之前的價格乘上 after_price / before_price（含息還原）。
 * 所以補進來的新日 K 直接用原始價；若新區間內有除息，就把除息日之前的所有價格（含舊資料）一起乘上係數。
 *
 * FinMind 日 K 在收盤後才有當天資料；盤中只會補到前一個交易日。
 */
export type LiveResult = {
  rows: OhlcRow[];
  /** 補進來的交易日數 */
  added: number;
  /** 最新一筆的日期 */
  lastDate: string;
  /** 抓取失敗或資料異常時的原因（rows 仍為內建資料） */
  error?: string;
};

const API = 'https://api.finmindtrade.com/api/v4/data';
const CACHE_MS = 30 * 60 * 1000;
const round = (value: number) => Math.round(value * 1e6) / 1e6;

/** 台北時間的今天（YYYY-MM-DD） */
export function taipeiToday(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

type FinMindPrice = { date: string; open: number; max: number; min: number; close: number };
type FinMindDividend = { date: string; before_price: number; after_price: number };
type Fetched = { prices: FinMindPrice[]; dividends: FinMindDividend[] };

async function finmind<T>(dataset: string, id: string, start: string, end: string): Promise<T[]> {
  const params = new URLSearchParams({ dataset, data_id: id, start_date: start, end_date: end });
  const response = await fetch(`${API}?${params}`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json() as { status?: number; msg?: string; data?: unknown };
  if (payload.status !== 200 || !Array.isArray(payload.data)) throw new Error(payload.msg ?? 'no data');
  return payload.data as T[];
}

function readCache(key: string): Fetched | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const cached = JSON.parse(raw) as { t: number; data: Fetched };
    return Date.now() - cached.t < CACHE_MS ? cached.data : null;
  } catch {
    return null;
  }
}

function writeCache(key: string, data: Fetched) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ t: Date.now(), data }));
  } catch {
    /* 無痕模式或容量不足時略過快取 */
  }
}

/** 純函式：把抓到的資料併進內建資料（可單獨測試） */
export function mergeLive(rows: OhlcRow[], fetched: Fetched): LiveResult {
  const last = rows.at(-1);
  if (!last) return { rows, added: 0, lastDate: '' };
  const fresh = fetched.prices
    .filter((row) => row.date > last.date && Number(row.close) > 0)
    .map((row) => ({ date: row.date, open: Number(row.open), high: Number(row.max), low: Number(row.min), close: Number(row.close) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!fresh.length) return { rows, added: 0, lastDate: last.date };

  // 新的除息事件（因子 0.8～1，與 update-data.mjs 相同；分割這種大幅調整不在這裡處理）
  const events = fetched.dividends
    .filter((item) => item.date > last.date)
    .map((item) => ({ date: item.date, factor: Number(item.after_price) / Number(item.before_price) }))
    .filter((event) => Number.isFinite(event.factor) && event.factor > 0.8 && event.factor < 1);

  // 防呆：接縫處跳動過大（例如尚未處理的分割）就不採用即時資料
  const gap = fresh[0].open / last.close;
  const dividendFactor = events.length && events[0].date <= fresh[0].date ? events[0].factor : 1;
  if (!(gap > 0.6 * dividendFactor && gap < 1.6)) {
    return { rows, added: 0, lastDate: last.date, error: `${fresh[0].date} 價格與前一日差距過大（${gap.toFixed(2)} 倍），可能有分割，暫不採用即時資料` };
  }

  let merged = [...rows, ...fresh];
  for (const event of events) {
    merged = merged.map((row) => row.date < event.date
      ? { date: row.date, open: round(row.open * event.factor), high: round(row.high * event.factor), low: round(row.low * event.factor), close: round(row.close * event.factor) }
      : row);
  }
  return { rows: merged, added: fresh.length, lastDate: fresh.at(-1)!.date };
}

/**
 * 補齊到今天的日 K。失敗時回傳原資料與錯誤訊息，不會丟例外。
 * @param dividends 是否需要處理除息（會配息的 ETF，例如 0050）
 */
export async function extendWithLive(id: string, rows: OhlcRow[], dividends = false): Promise<LiveResult> {
  const last = rows.at(-1)?.date;
  if (!last) return { rows, added: 0, lastDate: '' };
  const start = nextDay(last);
  const end = taipeiToday();
  if (start > end) return { rows, added: 0, lastDate: last };

  const key = `live:${id}:${last}:${end}`;
  try {
    let fetched = readCache(key);
    if (!fetched) {
      const [prices, divs] = await Promise.all([
        finmind<FinMindPrice>('TaiwanStockPrice', id, start, end),
        dividends ? finmind<FinMindDividend>('TaiwanStockDividendResult', id, start, end) : Promise.resolve([]),
      ]);
      fetched = { prices, dividends: divs };
      writeCache(key, fetched);
    }
    return mergeLive(rows, fetched);
  } catch (reason) {
    return { rows, added: 0, lastDate: last, error: `${id} 即時資料抓取失敗（${reason instanceof Error ? reason.message : reason}）` };
  }
}
