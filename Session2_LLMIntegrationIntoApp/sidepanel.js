import { getBrokerAdapter } from './brokers/brokerAdapter.js';
import { runSchemaValidatedStream } from './llmClient.js';
import {
  DEFAULT_WATCHLIST,
  MODEL_PRESETS,
  STRATEGIES,
  createWatchlistItem,
  findWatchlistItem,
} from './shared/watchlist.js';

const STORAGE_KEY = 'tradesignal_settings_v2';
const WATCHLIST_STORAGE_KEY = 'tradesignal_watchlist_v1';
const LOG_STORAGE_KEY = 'tradesignal_logs_v1';

const state = {
  watchlist: [...DEFAULT_WATCHLIST],
  selectedItem: null,
  marketData: null,
  lastSignal: null,
  isRunning: false,
  envGeminiKey: '',
  settings: {
    geminiKeyOverride: '',
    modelId: MODEL_PRESETS[0].id,
    strategyId: STRATEGIES[0].id,
    brokerTarget: 'paper',
    brokerAccounts: {
      zerodha_kite: { connected: false, userId: '', token: '' },
      groww: { connected: false, userId: '', token: '' },
    },
    syncTvTab: true,
    autoAnalyze: true,
    useNativeSchema: true,
    demoRetry: false,
  },
  logs: [],
};

const els = {
  headerConfigSummary: document.getElementById('headerConfigSummary'),
  settingsPanel: document.getElementById('settingsPanel'),
  envKeyBadge: document.getElementById('envKeyBadge'),
  btnToggleSettings: document.getElementById('btnToggleSettings'),
  btnReadActiveTv: document.getElementById('btnReadActiveTv'),

  inputGeminiKey: document.getElementById('inputGeminiKey'),
  selectModel: document.getElementById('selectModel'),
  selectStrategy: document.getElementById('selectStrategy'),
  selectBroker: document.getElementById('selectBroker'),

  brokerConnectBox: document.getElementById('brokerConnectBox'),
  brokerStatusBadge: document.getElementById('brokerStatusBadge'),
  brokerUserIdLabel: document.getElementById('brokerUserIdLabel'),
  inputBrokerUserId: document.getElementById('inputBrokerUserId'),
  inputBrokerToken: document.getElementById('inputBrokerToken'),
  btnConnectBroker: document.getElementById('btnConnectBroker'),
  btnDisconnectBroker: document.getElementById('btnDisconnectBroker'),

  chkSyncTvTab: document.getElementById('chkSyncTvTab'),
  chkAutoAnalyze: document.getElementById('chkAutoAnalyze'),
  chkNativeSchema: document.getElementById('chkNativeSchema'),
  chkDemoRetry: document.getElementById('chkDemoRetry'),
  btnSaveSettings: document.getElementById('btnSaveSettings'),
  settingsSavedMsg: document.getElementById('settingsSavedMsg'),

  watchlistCountBadge: document.getElementById('watchlistCountBadge'),
  btnResetWatchlist: document.getElementById('btnResetWatchlist'),
  stocksList: document.getElementById('stocksList'),
  cryptoList: document.getElementById('cryptoList'),
  addTickerForm: document.getElementById('addTickerForm'),
  inputNewTicker: document.getElementById('inputNewTicker'),
  selectTickerExchange: document.getElementById('selectTickerExchange'),

  marketSourceBadge: document.getElementById('marketSourceBadge'),
  marketSnapshot: document.getElementById('marketSnapshot'),
  btnAnalyze: document.getElementById('btnAnalyze'),
  linkOpenTv: document.getElementById('linkOpenTv'),

  validationBadge: document.getElementById('validationBadge'),
  retryAlert: document.getElementById('retryAlert'),
  metricAttempts: document.getElementById('metricAttempts'),
  metricLatency: document.getElementById('metricLatency'),
  metricTokens: document.getElementById('metricTokens'),
  metricCost: document.getElementById('metricCost'),
  streamConsole: document.getElementById('streamConsole'),

  signalCard: document.getElementById('signalCard'),
  signalActionBadge: document.getElementById('signalActionBadge'),
  signalSummary: document.getElementById('signalSummary'),
  btnExecuteOrder: document.getElementById('btnExecuteOrder'),

  executionLog: document.getElementById('executionLog'),
  btnClearLog: document.getElementById('btnClearLog'),
};

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function setBadge(el, text, variant = 'muted') {
  el.textContent = text;
  el.className = `badge badge-${variant}`;
}

async function loadEnvFileKey() {
  try {
    const envUrl = chrome.runtime.getURL('.env');
    const resp = await fetch(envUrl);
    if (!resp.ok) return '';
    const text = await resp.text();
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx === -1) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key === 'GEMINI_API_KEY' && val && !val.includes('your-gemini')) {
        return val;
      }
    }
  } catch {
    // .env file not present; user can configure key in Settings or add .env
  }
  return '';
}

function getEffectiveGeminiKey() {
  return (state.settings.geminiKeyOverride || state.envGeminiKey || '').trim();
}

function updateKeyStatusBadge() {
  if (state.settings.geminiKeyOverride) {
    setBadge(els.envKeyBadge, 'Using Settings override', 'amber');
  } else if (state.envGeminiKey) {
    setBadge(els.envKeyBadge, 'Loaded from .env', 'green');
  } else {
    setBadge(els.envKeyBadge, 'Missing GEMINI_API_KEY', 'red');
  }
}

function updateHeaderSummary() {
  const model =
    MODEL_PRESETS.find((m) => m.id === state.settings.modelId)?.label ||
    state.settings.modelId;
  const strategy =
    STRATEGIES.find((s) => s.id === state.settings.strategyId)?.name ||
    state.settings.strategyId;

  let brokerLabel = 'Paper Trading';
  if (state.settings.brokerTarget === 'zerodha_kite') {
    const acc = state.settings.brokerAccounts.zerodha_kite;
    brokerLabel = acc?.connected ? `Kite (${acc.userId || 'Connected'})` : 'Kite (Disconnected)';
  } else if (state.settings.brokerTarget === 'groww') {
    const acc = state.settings.brokerAccounts.groww;
    brokerLabel = acc?.connected ? `Groww (${acc.userId || 'Connected'})` : 'Groww (Disconnected)';
  }

  els.headerConfigSummary.textContent = `${model} • ${strategy} • ${brokerLabel}`;
}

function renderBrokerSection() {
  const broker = els.selectBroker.value;
  if (broker === 'paper') {
    els.brokerConnectBox.classList.add('hidden');
    return;
  }

  els.brokerConnectBox.classList.remove('hidden');
  const acc = state.settings.brokerAccounts[broker] || {
    connected: false,
    userId: '',
    token: '',
  };

  els.brokerUserIdLabel.textContent =
    broker === 'zerodha_kite' ? 'Zerodha Kite Client ID' : 'Groww Account Email / ID';
  els.inputBrokerUserId.value = acc.userId || '';
  els.inputBrokerToken.value = acc.token || '';

  if (acc.connected) {
    setBadge(els.brokerStatusBadge, `Connected (${acc.userId || 'Sandbox'})`, 'green');
    els.btnDisconnectBroker.classList.remove('hidden');
    els.btnConnectBroker.textContent = 'Update Connection';
  } else {
    setBadge(els.brokerStatusBadge, 'Disconnected', 'muted');
    els.btnDisconnectBroker.classList.add('hidden');
    els.btnConnectBroker.textContent = 'Connect Broker Account';
  }
}

async function loadState() {
  state.envGeminiKey = await loadEnvFileKey();

  const stored = await chrome.storage.local.get([
    STORAGE_KEY,
    WATCHLIST_STORAGE_KEY,
    LOG_STORAGE_KEY,
  ]);

  if (stored[STORAGE_KEY]) {
    state.settings = {
      ...state.settings,
      ...stored[STORAGE_KEY],
      brokerAccounts: {
        ...state.settings.brokerAccounts,
        ...(stored[STORAGE_KEY].brokerAccounts || {}),
      },
    };
  }

  if (Array.isArray(stored[WATCHLIST_STORAGE_KEY]) && stored[WATCHLIST_STORAGE_KEY].length > 0) {
    state.watchlist = stored[WATCHLIST_STORAGE_KEY];
  }

  if (Array.isArray(stored[LOG_STORAGE_KEY])) {
    state.logs = stored[LOG_STORAGE_KEY];
  }

  // Migrate retired Gemini 2.x model IDs saved in chrome.storage.local
  const validModelIds = new Set(MODEL_PRESETS.map((m) => m.id));
  if (!validModelIds.has(state.settings.modelId)) {
    state.settings.modelId = MODEL_PRESETS[0].id;
    await chrome.storage.local.set({ [STORAGE_KEY]: state.settings });
  }

  els.inputGeminiKey.value = state.settings.geminiKeyOverride || '';
  els.selectModel.value = state.settings.modelId;
  els.selectStrategy.value = state.settings.strategyId;
  els.selectBroker.value = state.settings.brokerTarget;
  els.chkSyncTvTab.checked = Boolean(state.settings.syncTvTab);
  els.chkAutoAnalyze.checked = Boolean(state.settings.autoAnalyze);
  els.chkNativeSchema.checked = Boolean(state.settings.useNativeSchema);
  els.chkDemoRetry.checked = Boolean(state.settings.demoRetry);

  updateKeyStatusBadge();
  renderBrokerSection();
  updateHeaderSummary();

  if (!getEffectiveGeminiKey()) {
    els.settingsPanel.classList.remove('hidden');
  }
}

async function saveSettings(showMessage = true) {
  state.settings = {
    ...state.settings,
    geminiKeyOverride: els.inputGeminiKey.value.trim(),
    modelId: els.selectModel.value,
    strategyId: els.selectStrategy.value,
    brokerTarget: els.selectBroker.value,
    syncTvTab: els.chkSyncTvTab.checked,
    autoAnalyze: els.chkAutoAnalyze.checked,
    useNativeSchema: els.chkNativeSchema.checked,
    demoRetry: els.chkDemoRetry.checked,
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: state.settings });

  updateKeyStatusBadge();
  renderBrokerSection();
  updateHeaderSummary();

  if (showMessage) {
    els.settingsSavedMsg.textContent = 'Saved!';
    setTimeout(() => {
      els.settingsSavedMsg.textContent = '';
    }, 2000);
  }
}

async function saveWatchlist() {
  await chrome.storage.local.set({ [WATCHLIST_STORAGE_KEY]: state.watchlist });
}

async function appendLog(entry) {
  state.logs.unshift(entry);
  state.logs = state.logs.slice(0, 25);
  await chrome.storage.local.set({ [LOG_STORAGE_KEY]: state.logs });
  renderLogs();
}

function renderLogs() {
  if (!state.logs.length) {
    els.executionLog.innerHTML =
      '<div class="empty-state">No simulated orders or runs recorded yet.</div>';
    return;
  }

  els.executionLog.innerHTML = state.logs
    .map(
      (log) => `
      <div class="log-item">
        <div><strong>${escapeHtml(log.title)}</strong> <span class="ticker-sub">${escapeHtml(log.time)}</span></div>
        <div>${escapeHtml(log.detail)}</div>
      </div>`
    )
    .join('');
}

function renderControls() {
  els.selectStrategy.innerHTML = STRATEGIES.map(
    (s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`
  ).join('');

  els.selectModel.innerHTML = MODEL_PRESETS.map(
    (m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`
  ).join('');
}

function renderWatchlist() {
  const stocks = state.watchlist.filter((w) => w.assetType === 'stock');
  const cryptos = state.watchlist.filter((w) => w.assetType === 'crypto');

  setBadge(
    els.watchlistCountBadge,
    `${stocks.length} stocks • ${cryptos.length} crypto`,
    'muted'
  );

  const makeChip = (item) => {
    const active = state.selectedItem?.id === item.id ? 'active' : '';
    return `<div class="ticker-chip ${active}">
      <button class="ticker-select-btn" data-select-id="${escapeHtml(item.id)}" title="Fetch ${escapeHtml(item.tvSymbol)}">
        <span>${escapeHtml(item.id)}</span>
        <span class="ticker-sub">${escapeHtml(item.exchange)}</span>
      </button>
      <button class="ticker-remove-btn" data-remove-id="${escapeHtml(item.id)}" title="Remove ${escapeHtml(item.id)}">&times;</button>
    </div>`;
  };

  els.stocksList.innerHTML = stocks.length
    ? stocks.map(makeChip).join('')
    : '<span class="hint-text">No stocks in watchlist. Add one below.</span>';
  els.cryptoList.innerHTML = cryptos.length
    ? cryptos.map(makeChip).join('')
    : '<span class="hint-text">No crypto in watchlist. Add one below.</span>';

  document.querySelectorAll('[data-select-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.watchlist.find((w) => w.id === btn.dataset.selectId);
      if (item) handleSelectTicker(item);
    });
  });

  document.querySelectorAll('[data-remove-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.removeId;
      state.watchlist = state.watchlist.filter((w) => w.id !== id);
      if (state.selectedItem?.id === id) {
        state.selectedItem = null;
      }
      await saveWatchlist();
      renderWatchlist();
    });
  });
}

function renderMarketSnapshot(data) {
  if (!data) {
    els.marketSnapshot.innerHTML =
      '<div class="empty-state">Click a stock or crypto above to fetch live TradingView pricing.</div>';
    els.btnAnalyze.disabled = true;
    els.linkOpenTv.classList.add('hidden');
    return;
  }

  const chg = data.changePct;
  const chgClass = chg > 0 ? 'pos' : chg < 0 ? 'neg' : '';
  const chgStr = chg !== null && chg !== undefined ? `${chg > 0 ? '+' : ''}${chg}%` : 'N/A';

  els.marketSnapshot.innerHTML = `
    <div class="market-stat">
      <span>Symbol</span>
      <strong>${escapeHtml(data.tvSymbol || data.symbol)}</strong>
    </div>
    <div class="market-stat">
      <span>Live Price (${escapeHtml(data.currency || 'USD')})</span>
      <strong>${escapeHtml(data.price)} <span class="${chgClass}">(${escapeHtml(chgStr)})</span></strong>
    </div>
    <div class="market-stat">
      <span>Day High / Low</span>
      <strong>${data.high ?? 'N/A'} / ${data.low ?? 'N/A'}</strong>
    </div>
    <div class="market-stat">
      <span>RSI(14) / EMA(20)</span>
      <strong>${data.rsi ?? 'N/A'} / ${data.ema20 ?? 'N/A'}</strong>
    </div>
  `;

  setBadge(els.marketSourceBadge, data.source || 'TradingView', 'green');
  els.btnAnalyze.disabled = false;

  if (data.tvUrl) {
    els.linkOpenTv.href = data.tvUrl;
    els.linkOpenTv.classList.remove('hidden');
  }
}

function renderSignalCard(signal) {
  state.lastSignal = signal;
  if (!signal) {
    els.signalCard.classList.add('hidden');
    return;
  }

  els.signalCard.classList.remove('hidden');
  const variant =
    signal.action === 'BUY' ? 'green' : signal.action === 'SELL' ? 'red' : 'amber';
  setBadge(
    els.signalActionBadge,
    `${signal.action} (${Math.round(signal.confidence * 100)}%)`,
    variant
  );

  els.signalSummary.innerHTML = `
    <div class="signal-levels">
      <div class="market-stat"><span>Current Price</span><strong>${escapeHtml(signal.currentPrice)}</strong></div>
      <div class="market-stat"><span>Day High / Low</span><strong>${escapeHtml(signal.dayHigh)} / ${escapeHtml(signal.dayLow)}</strong></div>
      <div class="market-stat"><span>Stop Loss</span><strong>${escapeHtml(signal.stopLoss)}</strong></div>
      <div class="market-stat"><span>Target Price</span><strong>${escapeHtml(signal.targetPrice)}</strong></div>
    </div>
    <div>
      <div class="group-label">Reason &bull; ${escapeHtml(signal.currentTime)}</div>
      <p class="signal-reason">${escapeHtml(signal.reason)}</p>
    </div>
  `;
}

async function handleSelectTicker(item) {
  state.selectedItem = item;
  renderWatchlist();
  renderSignalCard(null);
  setBadge(els.marketSourceBadge, 'Fetching TradingView...', 'amber');
  els.marketSnapshot.innerHTML = `<div class="empty-state">Fetching ${escapeHtml(item.tvSymbol)} from TradingView...</div>`;
  els.btnAnalyze.disabled = true;

  const response = await chrome.runtime.sendMessage({
    type: 'GET_MARKET_DATA',
    item,
    syncTab: state.settings.syncTvTab,
  });

  if (!response?.ok) {
    setBadge(els.marketSourceBadge, 'Fetch Failed', 'red');
    els.marketSnapshot.innerHTML = `<div class="empty-state">${escapeHtml(
      response?.error || 'Could not reach TradingView.'
    )}</div>`;
    return;
  }

  state.marketData = response.marketData;
  renderMarketSnapshot(state.marketData);

  if (state.settings.autoAnalyze) {
    if (getEffectiveGeminiKey()) {
      await handleAnalyze();
    } else {
      els.streamConsole.textContent =
        'Price fetched! Add GEMINI_API_KEY in .env (or enter an override in Settings), then click "Analyze & Stream JSON".';
    }
  }
}

async function handleReadActiveTv() {
  setBadge(els.marketSourceBadge, 'Reading Active Tab...', 'amber');
  const response = await chrome.runtime.sendMessage({
    type: 'READ_ACTIVE_TRADINGVIEW_TAB',
  });

  if (!response?.ok) {
    setBadge(els.marketSourceBadge, 'Tab Read Failed', 'red');
    els.marketSnapshot.innerHTML = `<div class="empty-state">${escapeHtml(
      response?.error || 'Open a TradingView tab first.'
    )}</div>`;
    return;
  }

  state.marketData = response.marketData;
  state.selectedItem =
    findWatchlistItem(response.marketData.symbol, state.watchlist) || null;
  renderWatchlist();
  renderMarketSnapshot(state.marketData);
}

async function handleAnalyze() {
  if (!state.marketData || state.isRunning) return;

  const modelId = state.settings.modelId;
  const strategy =
    STRATEGIES.find((s) => s.id === state.settings.strategyId) || STRATEGIES[0];
  const apiKey = getEffectiveGeminiKey();

  if (!apiKey) {
    els.settingsPanel.classList.remove('hidden');
    setBadge(els.validationBadge, 'Missing Gemini Key', 'red');
    els.streamConsole.textContent =
      'Please add GEMINI_API_KEY in .env or enter an override key in Settings.';
    return;
  }

  state.isRunning = true;
  els.btnAnalyze.disabled = true;
  els.retryAlert.classList.add('hidden');
  renderSignalCard(null);
  els.metricAttempts.textContent = '...';
  els.metricLatency.textContent = '...';
  els.metricTokens.textContent = '...';
  els.metricCost.textContent = '...';

  try {
    const result = await runSchemaValidatedStream({
      modelId,
      apiKey,
      marketData: state.marketData,
      strategy,
      useNativeSchema: state.settings.useNativeSchema,
      simulateValidationFailure: state.settings.demoRetry,
      onAttemptStart: (attempt) => {
        setBadge(
          els.validationBadge,
          attempt === 1 ? 'Streaming Attempt 1...' : 'Retrying Attempt 2...',
          'amber'
        );
        els.streamConsole.textContent = '';
      },
      onToken: (_delta, fullText) => {
        els.streamConsole.textContent = fullText;
        els.streamConsole.scrollTop = els.streamConsole.scrollHeight;
      },
      onValidationFailed: (attempt, errorMsg) => {
        els.retryAlert.textContent = `Attempt ${attempt} validation failed: ${errorMsg}. Automatically retrying once with error feedback...`;
        els.retryAlert.classList.remove('hidden');
      },
    });

    els.metricAttempts.textContent = `${result.attempts} / 2`;
    els.metricLatency.textContent = `${result.latencyMs} ms`;
    els.metricTokens.textContent = `${result.inputTokens} / ${result.outputTokens}`;
    els.metricCost.textContent = `$${result.costUsd.toFixed(6)}`;

    if (result.passed) {
      setBadge(
        els.validationBadge,
        result.attempts === 1 ? 'Valid JSON (1st Try)' : 'Valid JSON (Recovered on Retry)',
        'green'
      );
      els.streamConsole.textContent = JSON.stringify(result.parsedJson, null, 2);
      renderSignalCard(result.parsedJson);
    } else {
      setBadge(els.validationBadge, 'Validation Failed After Retry', 'red');
      els.retryAlert.textContent = `Attempt 1: ${result.firstError} | Attempt 2: ${result.finalError}`;
      els.retryAlert.classList.remove('hidden');
    }

    await appendLog({
      title: `${modelId} • ${state.marketData.symbol} (${strategy.id})`,
      time: new Date().toLocaleTimeString(),
      detail: `${result.passed ? 'PASS' : 'FAIL'} | 1stTryValid=${
        result.firstAttemptValid
      } | Attempts=${result.attempts} | ${result.latencyMs}ms | $${result.costUsd.toFixed(6)}`,
    });
  } catch (err) {
    setBadge(els.validationBadge, 'Request Error', 'red');
    els.streamConsole.textContent = `Error: ${err.message}`;
  } finally {
    state.isRunning = false;
    els.btnAnalyze.disabled = !state.marketData;
  }
}

async function handleExecuteOrder() {
  if (!state.lastSignal) return;
  const target = state.settings.brokerTarget;
  const account = state.settings.brokerAccounts[target] || {};
  const adapter = getBrokerAdapter(target, account);
  const receipt = await adapter.placeOrder(state.lastSignal);
  await appendLog({
    title: `${receipt.broker} • ${receipt.status}`,
    time: new Date().toLocaleTimeString(),
    detail: receipt.executed
      ? `${receipt.action} ${receipt.symbol} @ ${receipt.entryPrice} (SL: ${receipt.stopLoss}, Target: ${receipt.targetPrice})`
      : receipt.message,
  });
}

async function handleConnectBroker(connect) {
  const broker = els.selectBroker.value;
  if (broker === 'paper') return;

  if (!connect) {
    state.settings.brokerAccounts[broker] = { connected: false, userId: '', token: '' };
  } else {
    const userId = els.inputBrokerUserId.value.trim();
    const token = els.inputBrokerToken.value.trim();
    if (!userId || !token) {
      els.settingsSavedMsg.textContent = 'Enter Client ID and API Key/Token to connect.';
      return;
    }
    state.settings.brokerAccounts[broker] = { connected: true, userId, token };
  }

  await saveSettings(false);
  els.settingsSavedMsg.textContent = connect ? 'Broker connected (frontend session).' : 'Broker disconnected.';
  setTimeout(() => {
    els.settingsSavedMsg.textContent = '';
  }, 2500);
}

async function init() {
  renderControls();
  await loadState();
  renderWatchlist();
  renderLogs();

  els.btnToggleSettings.addEventListener('click', () => {
    els.settingsPanel.classList.toggle('hidden');
  });

  els.btnSaveSettings.addEventListener('click', () => saveSettings(true));
  els.selectModel.addEventListener('change', () => saveSettings(false));
  els.selectStrategy.addEventListener('change', () => saveSettings(false));
  els.selectBroker.addEventListener('change', () => saveSettings(false));

  els.btnConnectBroker.addEventListener('click', () => handleConnectBroker(true));
  els.btnDisconnectBroker.addEventListener('click', () => handleConnectBroker(false));

  els.addTickerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const item = createWatchlistItem(
      els.inputNewTicker.value,
      els.selectTickerExchange.value
    );
    if (!item) return;

    if (!state.watchlist.some((w) => w.id === item.id && w.exchange === item.exchange)) {
      state.watchlist.push(item);
      await saveWatchlist();
      renderWatchlist();
    }
    els.inputNewTicker.value = '';
  });

  els.btnResetWatchlist.addEventListener('click', async () => {
    state.watchlist = [...DEFAULT_WATCHLIST];
    await saveWatchlist();
    renderWatchlist();
  });

  els.btnReadActiveTv.addEventListener('click', handleReadActiveTv);
  els.btnAnalyze.addEventListener('click', handleAnalyze);
  els.btnExecuteOrder.addEventListener('click', handleExecuteOrder);
  els.btnClearLog.addEventListener('click', async () => {
    state.logs = [];
    await chrome.storage.local.set({ [LOG_STORAGE_KEY]: [] });
    renderLogs();
  });
}

init();
