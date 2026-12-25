import { DEFAULT_WATCHLIST, findWatchlistItem } from './shared/watchlist.js';

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch(() => {});
  }
});

chrome.runtime.onStartup?.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch(() => {});
  }
});

function waitForTabComplete(tabId, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        chrome.tabs.onUpdated.removeListener(onUpdated);
        clearTimeout(timer);
        resolve();
      }
    };

    const onUpdated = (updatedTabId, info) => {
      if (updatedTabId === tabId && info.status === 'complete') {
        // Give TradingView client JS a brief moment to hydrate the price quote
        setTimeout(finish, 900);
      }
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
    const timer = setTimeout(finish, timeoutMs);

    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError) {
        finish();
        return;
      }
      if (tab?.status === 'complete') {
        setTimeout(finish, 500);
      }
    });
  });
}

async function queryTradingViewTabDom(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, {
      type: 'EXTRACT_TV_QUOTE',
    });
    if (response?.ok) return response;
  } catch {
    // Content script might not be injected yet if tab existed before extension install
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js'],
    });
    const retryResponse = await chrome.tabs.sendMessage(tabId, {
      type: 'EXTRACT_TV_QUOTE',
    });
    return retryResponse?.ok ? retryResponse : null;
  } catch {
    return null;
  }
}

async function openOrSyncTradingViewTab(item) {
  const existingTabs = await chrome.tabs.query({
    url: ['https://www.tradingview.com/*'],
  });

  let targetTab = existingTabs.find((t) => t.active) || existingTabs[0];

  if (targetTab) {
    const alreadyOnSymbol =
      targetTab.url &&
      (targetTab.url.includes(item.tvSymbol.replace(':', '-')) ||
        targetTab.url.includes(item.tvSymbol) ||
        (item.binanceSymbol && targetTab.url.includes(item.binanceSymbol)));

    if (!alreadyOnSymbol) {
      targetTab = await chrome.tabs.update(targetTab.id, {
        url: item.tvUrl,
        active: false,
      });
      await waitForTabComplete(targetTab.id);
    }
  } else {
    targetTab = await chrome.tabs.create({
      url: item.tvUrl,
      active: false,
    });
    await waitForTabComplete(targetTab.id);
  }

  // Poll briefly if TradingView hydrated asynchronously
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const quote = await queryTradingViewTabDom(targetTab.id);
    if (quote?.ok && quote.price > 0) {
      return { ...quote, tabId: targetTab.id };
    }
    await new Promise((r) => setTimeout(r, 700));
  }

  return null;
}

async function fetchTradingViewScanner(tvSymbol) {
  const fields = 'close,change,high,low,volume,RSI,EMA20,SMA50';
  const url = `https://scanner.tradingview.com/symbol?symbol=${encodeURIComponent(
    tvSymbol
  )}&fields=${fields}`;
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`TradingView Scanner HTTP ${resp.status}`);
  }
  const data = await resp.json();
  if (typeof data?.close !== 'number') {
    throw new Error('TradingView Scanner returned no close price.');
  }
  return {
    price: data.close,
    changePct: typeof data.change === 'number' ? Number(data.change.toFixed(2)) : null,
    high: typeof data.high === 'number' ? data.high : null,
    low: typeof data.low === 'number' ? data.low : null,
    volume: typeof data.volume === 'number' ? Math.round(data.volume) : null,
    rsi: typeof data.RSI === 'number' ? Number(data.RSI.toFixed(2)) : null,
    ema20: typeof data.EMA20 === 'number' ? Number(data.EMA20.toFixed(2)) : null,
    sma50: typeof data.SMA50 === 'number' ? Number(data.SMA50.toFixed(2)) : null,
    source: 'TradingView Scanner API',
    timestamp: new Date().toISOString(),
  };
}

async function fetchBinanceTicker(binanceSymbol) {
  const url = `https://api.binance.com/api/v3/ticker/24hr?symbol=${encodeURIComponent(
    binanceSymbol
  )}`;
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Binance API HTTP ${resp.status}`);
  }
  const data = await resp.json();
  const price = Number.parseFloat(data.lastPrice);
  if (!Number.isFinite(price)) {
    throw new Error('Invalid Binance lastPrice.');
  }
  return {
    price,
    changePct: Number.parseFloat(data.priceChangePercent),
    high: Number.parseFloat(data.highPrice),
    low: Number.parseFloat(data.lowPrice),
    volume: Math.round(Number.parseFloat(data.volume)),
    rsi: null,
    ema20: null,
    sma50: null,
    source: 'Binance Public API (Fallback)',
    timestamp: new Date().toISOString(),
  };
}

async function getMarketData({ item, syncTab }) {
  let tabQuote = null;
  let scannerQuote = null;
  let fallbackQuote = null;
  const errors = [];

  const tasks = [];
  if (syncTab) {
    tasks.push(
      openOrSyncTradingViewTab(item)
        .then((res) => {
          tabQuote = res;
        })
        .catch((err) => errors.push(`TV Tab: ${err.message}`))
    );
  }

  tasks.push(
    fetchTradingViewScanner(item.tvSymbol)
      .then((res) => {
        scannerQuote = res;
      })
      .catch((err) => errors.push(`TV Scanner: ${err.message}`))
  );

  await Promise.all(tasks);

  if (!tabQuote && !scannerQuote && item.binanceSymbol) {
    try {
      fallbackQuote = await fetchBinanceTicker(item.binanceSymbol);
    } catch (err) {
      errors.push(`Binance: ${err.message}`);
    }
  }

  const primary = tabQuote || scannerQuote || fallbackQuote;
  if (!primary) {
    return {
      ok: false,
      error: `Unable to fetch live market data (${errors.join('; ') || 'No source responded'}).`,
    };
  }

  const merged = {
    symbol: item.id,
    name: item.name,
    tvSymbol: item.tvSymbol,
    tvUrl: item.tvUrl,
    assetType: item.assetType,
    currency: item.currency,
    price: tabQuote?.price ?? scannerQuote?.price ?? fallbackQuote?.price,
    changePct:
      tabQuote?.changePct ??
      scannerQuote?.changePct ??
      fallbackQuote?.changePct ??
      null,
    high: scannerQuote?.high ?? fallbackQuote?.high ?? null,
    low: scannerQuote?.low ?? fallbackQuote?.low ?? null,
    volume: scannerQuote?.volume ?? fallbackQuote?.volume ?? null,
    rsi: scannerQuote?.rsi ?? null,
    ema20: scannerQuote?.ema20 ?? null,
    sma50: scannerQuote?.sma50 ?? null,
    source:
      tabQuote && scannerQuote
        ? 'TradingView Tab DOM + Scanner'
        : primary.source,
    timestamp: primary.timestamp,
  };

  return { ok: true, marketData: merged };
}

async function readActiveTradingViewTab() {
  const [activeTab] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  });

  if (!activeTab?.url?.startsWith('https://www.tradingview.com/')) {
    return {
      ok: false,
      error: 'Active tab is not a TradingView page (https://www.tradingview.com/...).',
    };
  }

  const quote = await queryTradingViewTabDom(activeTab.id);
  if (!quote?.ok) {
    return {
      ok: false,
      error: 'Could not extract price from the active TradingView tab.',
    };
  }

  const stored = await chrome.storage.local.get(['tradesignal_watchlist_v1']);
  const watchlist = Array.isArray(stored.tradesignal_watchlist_v1)
    ? stored.tradesignal_watchlist_v1
    : DEFAULT_WATCHLIST;
  const matched = findWatchlistItem(quote.symbol, watchlist);
  let scannerExtras = null;
  const tvSym = matched?.tvSymbol || quote.symbol;
  if (tvSym) {
    try {
      scannerExtras = await fetchTradingViewScanner(tvSym);
    } catch {
      // optional enrichment
    }
  }

  return {
    ok: true,
    marketData: {
      symbol: matched?.id || quote.symbol || 'UNKNOWN',
      name: matched?.name || quote.symbol || 'TradingView Active Symbol',
      tvSymbol: tvSym,
      tvUrl: quote.url,
      assetType:
        matched?.assetType ||
        (/USDT|BTC|ETH|SOL|BNB/i.test(tvSym || '') ? 'crypto' : 'stock'),
      currency: matched?.currency || (/NSE:/i.test(tvSym || '') ? 'INR' : 'USD'),
      price: quote.price,
      changePct: quote.changePct ?? scannerExtras?.changePct ?? null,
      high: scannerExtras?.high ?? null,
      low: scannerExtras?.low ?? null,
      volume: scannerExtras?.volume ?? null,
      rsi: scannerExtras?.rsi ?? null,
      ema20: scannerExtras?.ema20 ?? null,
      sma50: scannerExtras?.sma50 ?? null,
      source: quote.source,
      timestamp: quote.timestamp,
    },
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'GET_MARKET_DATA') {
    getMarketData(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === 'READ_ACTIVE_TRADINGVIEW_TAB') {
    readActiveTradingViewTab()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  return false;
});
