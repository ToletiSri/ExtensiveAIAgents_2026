/**
 * Default watchlist, helper to build custom watchlist entries,
 * trading strategies, and Gemini model presets.
 */

export const DEFAULT_WATCHLIST = [
  {
    id: 'AAPL',
    name: 'Apple Inc.',
    assetType: 'stock',
    exchange: 'NASDAQ',
    tvSymbol: 'NASDAQ:AAPL',
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-AAPL/',
    currency: 'USD',
  },
  {
    id: 'NVDA',
    name: 'NVIDIA Corp.',
    assetType: 'stock',
    exchange: 'NASDAQ',
    tvSymbol: 'NASDAQ:NVDA',
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-NVDA/',
    currency: 'USD',
  },
  {
    id: 'MSFT',
    name: 'Microsoft Corp.',
    assetType: 'stock',
    exchange: 'NASDAQ',
    tvSymbol: 'NASDAQ:MSFT',
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-MSFT/',
    currency: 'USD',
  },
  {
    id: 'TSLA',
    name: 'Tesla Inc.',
    assetType: 'stock',
    exchange: 'NASDAQ',
    tvSymbol: 'NASDAQ:TSLA',
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-TSLA/',
    currency: 'USD',
  },
  {
    id: 'AMZN',
    name: 'Amazon.com Inc.',
    assetType: 'stock',
    exchange: 'NASDAQ',
    tvSymbol: 'NASDAQ:AMZN',
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-AMZN/',
    currency: 'USD',
  },
  {
    id: 'RELIANCE',
    name: 'Reliance Industries',
    assetType: 'stock',
    exchange: 'NSE',
    tvSymbol: 'NSE:RELIANCE',
    tvUrl: 'https://www.tradingview.com/symbols/NSE-RELIANCE/',
    currency: 'INR',
  },
  {
    id: 'TCS',
    name: 'Tata Consultancy Services',
    assetType: 'stock',
    exchange: 'NSE',
    tvSymbol: 'NSE:TCS',
    tvUrl: 'https://www.tradingview.com/symbols/NSE-TCS/',
    currency: 'INR',
  },
  {
    id: 'BTC',
    name: 'Bitcoin',
    assetType: 'crypto',
    exchange: 'BINANCE',
    tvSymbol: 'BINANCE:BTCUSDT',
    tvUrl: 'https://www.tradingview.com/symbols/BTCUSDT/',
    binanceSymbol: 'BTCUSDT',
    currency: 'USDT',
  },
  {
    id: 'SOL',
    name: 'Solana',
    assetType: 'crypto',
    exchange: 'BINANCE',
    tvSymbol: 'BINANCE:SOLUSDT',
    tvUrl: 'https://www.tradingview.com/symbols/SOLUSDT/',
    binanceSymbol: 'SOLUSDT',
    currency: 'USDT',
  },
  {
    id: 'BNB',
    name: 'BNB',
    assetType: 'crypto',
    exchange: 'BINANCE',
    tvSymbol: 'BINANCE:BNBUSDT',
    tvUrl: 'https://www.tradingview.com/symbols/BNBUSDT/',
    binanceSymbol: 'BNBUSDT',
    currency: 'USDT',
  },
  {
    id: 'ETH',
    name: 'Ethereum',
    assetType: 'crypto',
    exchange: 'BINANCE',
    tvSymbol: 'BINANCE:ETHUSDT',
    tvUrl: 'https://www.tradingview.com/symbols/ETHUSDT/',
    binanceSymbol: 'ETHUSDT',
    currency: 'USDT',
  },
];

// Backward-compatible alias for any callers importing WATCHLIST
export const WATCHLIST = DEFAULT_WATCHLIST;

export const STRATEGIES = [
  {
    id: 'momentum_breakout',
    name: 'Momentum Breakout',
    description: 'Enter trend continuation when price shows strong upward/downward momentum with volume.',
  },
  {
    id: 'rsi_mean_reversion',
    name: 'RSI Mean Reversion',
    description: 'Look for oversold bounces or overbought pullbacks relative to short-term moving averages.',
  },
  {
    id: 'ema_crossover',
    name: 'EMA Crossover',
    description: 'Evaluate short-term EMA vs SMA trend alignment for swing entries.',
  },
  {
    id: 'volatility_scalp',
    name: 'Volatility Scalp',
    description: 'Tight stop-loss and take-profit intraday setup around daily high/low range.',
  },
];

export const MODEL_PRESETS = [
  {
    id: 'gemini-3.5-flash-lite',
    provider: 'gemini',
    label: 'Gemini 3.5 Flash-Lite',
    inputPer1M: 0.30,
    outputPer1M: 2.50,
  },
  {
    id: 'gemini-3.8-flash',
    provider: 'gemini',
    label: 'Gemini 3.8 Flash',
    inputPer1M: 0.75,
    outputPer1M: 3.75,
  },
  {
    id: 'gemini-3.6-flash',
    provider: 'gemini',
    label: 'Gemini 3.6 Flash',
    inputPer1M: 0.75,
    outputPer1M: 3.75,
  },
  {
    id: 'gemini-3.5-flash',
    provider: 'gemini',
    label: 'Gemini 3.5 Flash',
    inputPer1M: 1.50,
    outputPer1M: 9.00,
  },
];

/**
 * Builds a normalized watchlist entry from user input (e.g., "GOOGL" + "NASDAQ",
 * "INFY" + "NSE", "DOGE" + "BINANCE", or explicit "NYSE:ORCL").
 */
export function createWatchlistItem(rawInput, marketKind = 'NASDAQ') {
  const cleaned = String(rawInput || '').toUpperCase().trim();
  if (!cleaned) return null;

  if (cleaned.includes(':')) {
    const [exchange, ticker] = cleaned.split(':');
    if (!exchange || !ticker) return null;
    const isCrypto = exchange === 'BINANCE' || ticker.endsWith('USDT');
    return {
      id: ticker.replace(/USDT$/, ''),
      name: ticker,
      assetType: isCrypto ? 'crypto' : 'stock',
      exchange,
      tvSymbol: `${exchange}:${ticker}`,
      tvUrl: isCrypto
        ? `https://www.tradingview.com/symbols/${ticker}/`
        : `https://www.tradingview.com/symbols/${exchange}-${ticker}/`,
      binanceSymbol: exchange === 'BINANCE' ? ticker : undefined,
      currency: exchange === 'NSE' || exchange === 'BSE' ? 'INR' : isCrypto ? 'USDT' : 'USD',
    };
  }

  if (marketKind === 'BINANCE') {
    const base = cleaned.replace(/USDT$/, '');
    const pair = `${base}USDT`;
    return {
      id: base,
      name: base,
      assetType: 'crypto',
      exchange: 'BINANCE',
      tvSymbol: `BINANCE:${pair}`,
      tvUrl: `https://www.tradingview.com/symbols/${pair}/`,
      binanceSymbol: pair,
      currency: 'USDT',
    };
  }

  const exchange = marketKind || 'NASDAQ';
  return {
    id: cleaned,
    name: cleaned,
    assetType: 'stock',
    exchange,
    tvSymbol: `${exchange}:${cleaned}`,
    tvUrl: `https://www.tradingview.com/symbols/${exchange}-${cleaned}/`,
    currency: exchange === 'NSE' || exchange === 'BSE' ? 'INR' : 'USD',
  };
}

export function findWatchlistItem(symbolOrTvSymbol, watchlist = DEFAULT_WATCHLIST) {
  const key = String(symbolOrTvSymbol || '').toUpperCase().trim();
  return (
    watchlist.find(
      (item) =>
        item.id === key ||
        item.tvSymbol.toUpperCase() === key ||
        (item.binanceSymbol && item.binanceSymbol === key)
    ) || null
  );
}
