/**
 * Content script injected on https://www.tradingview.com/*
 * Extracts live symbol, price, and percentage change from TradingView symbol or chart pages.
 */

function parseNumericText(raw) {
  if (!raw) return null;
  const cleaned = String(raw)
    .replace(/[,$\s₹€£]/g, '')
    .replace(/−/g, '-')
    .replace(/[^\d.-]/g, '');
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? num : null;
}

function extractSymbolFromUrl(href) {
  try {
    const url = new URL(href);
    const symbolParam = url.searchParams.get('symbol');
    if (symbolParam) return symbolParam.toUpperCase();

    const match = url.pathname.match(/\/symbols\/([^/]+)/i);
    if (match && match[1]) {
      return match[1].replace('-', ':').toUpperCase();
    }
  } catch {
    // ignore URL parse failure
  }
  return null;
}

function extractFromDocumentTitle(title) {
  if (!title) return { price: null, changePct: null, symbol: null };
  // Typical TradingView titles:
  // "AAPL 228.50 ▲ +1.25% — TradingView"
  // "BTCUSDT 96,420.50 ▼ −0.84% — TradingView"
  const priceMatch = title.match(/^([A-Z0-9.:_-]+)\s+([\d,]+\.?\d*)/i);
  const pctMatch = title.match(/([+-−]?\d+(?:\.\d+)?)\s*%/);
  return {
    symbol: priceMatch ? priceMatch[1].toUpperCase() : null,
    price: priceMatch ? parseNumericText(priceMatch[2]) : null,
    changePct: pctMatch ? parseNumericText(pctMatch[1]) : null,
  };
}

function extractTradingViewQuote() {
  const selectorsPrice = [
    '[data-symbol-last]',
    '.js-symbol-last',
    '[class*="lastContainer-"] [class*="last-"]',
    '[class*="priceWrapper-"] [class*="last-"]',
    '.tv-symbol-price-quote__value',
  ];

  const selectorsChangePct = [
    '.js-symbol-change-pt',
    '[class*="change-"] [class*="percent"]',
    '.tv-symbol-price-quote__change-value',
  ];

  let domPrice = null;
  for (const sel of selectorsPrice) {
    const el = document.querySelector(sel);
    if (el && el.textContent) {
      const candidate = parseNumericText(el.textContent);
      if (candidate !== null && candidate > 0) {
        domPrice = candidate;
        break;
      }
    }
  }

  let domChangePct = null;
  for (const sel of selectorsChangePct) {
    const el = document.querySelector(sel);
    if (el && el.textContent && el.textContent.includes('%')) {
      const candidate = parseNumericText(el.textContent);
      if (candidate !== null) {
        domChangePct = candidate;
        break;
      }
    }
  }

  const fromTitle = extractFromDocumentTitle(document.title);
  const urlSymbol = extractSymbolFromUrl(window.location.href);

  const legendTitle = document.querySelector(
    '[data-name="legend-source-title"], h1'
  )?.textContent?.trim();

  const price = domPrice ?? fromTitle.price;
  const changePct = domChangePct ?? fromTitle.changePct;
  const symbol = urlSymbol || fromTitle.symbol || legendTitle || null;

  return {
    ok: price !== null,
    symbol,
    price,
    changePct,
    title: document.title,
    url: window.location.href,
    source: domPrice !== null ? 'TradingView Tab DOM' : 'TradingView Page Title',
    timestamp: new Date().toISOString(),
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'EXTRACT_TV_QUOTE') {
    try {
      const quote = extractTradingViewQuote();
      sendResponse(quote);
    } catch (err) {
      sendResponse({ ok: false, error: err.message || String(err) });
    }
    return true;
  }
  return false;
});
