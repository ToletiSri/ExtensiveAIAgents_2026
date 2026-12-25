import {
  DEFAULT_WATCHLIST,
  MODEL_PRESETS,
  STRATEGIES,
  createWatchlistItem,
  findWatchlistItem,
} from './shared/watchlist.js';

const STORAGE_KEY = 'tradesignal_settings_v3';
const WATCHLIST_STORAGE_KEY = 'tradesignal_watchlist_v1';
const LOG_STORAGE_KEY = 'tradesignal_logs_v2';
const DEFAULT_BACKEND_URL = 'http://127.0.0.1:8000';

const state = {
  watchlist: [...DEFAULT_WATCHLIST],
  selectedItem: null,
  marketData: null,
  isRunning: false,
  abortController: null,
  backendOnline: false,
  backendHasKey: false,
  tools: [],
  settings: {
    backendUrl: DEFAULT_BACKEND_URL,
    modelId: MODEL_PRESETS[0].id,
    strategyId: STRATEGIES[0].id,
    maxIterations: 6,
    brokerTarget: 'paper',
    brokerAccounts: {
      zerodha_kite: { connected: false, userId: '', token: '' },
      groww: { connected: false, userId: '', token: '' },
    },
    syncTvTab: true,
    includeSnapshotContext: true,
  },
  logs: [],
};

const els = {
  headerConfigSummary: document.getElementById('headerConfigSummary'),
  backendStatusBadge: document.getElementById('backendStatusBadge'),
  settingsPanel: document.getElementById('settingsPanel'),
  backendKeyBadge: document.getElementById('backendKeyBadge'),
  btnToggleSettings: document.getElementById('btnToggleSettings'),
  btnReadActiveTv: document.getElementById('btnReadActiveTv'),

  inputBackendUrl: document.getElementById('inputBackendUrl'),
  inputMaxIterations: document.getElementById('inputMaxIterations'),
  selectModel: document.getElementById('selectModel'),
  selectStrategy: document.getElementById('selectStrategy'),
  selectBroker: document.getElementById('selectBroker'),
  btnCheckBackend: document.getElementById('btnCheckBackend'),

  brokerConnectBox: document.getElementById('brokerConnectBox'),
  brokerStatusBadge: document.getElementById('brokerStatusBadge'),
  brokerUserIdLabel: document.getElementById('brokerUserIdLabel'),
  inputBrokerUserId: document.getElementById('inputBrokerUserId'),
  inputBrokerToken: document.getElementById('inputBrokerToken'),
  btnConnectBroker: document.getElementById('btnConnectBroker'),
  btnDisconnectBroker: document.getElementById('btnDisconnectBroker'),

  chkSyncTvTab: document.getElementById('chkSyncTvTab'),
  chkIncludeSnapshot: document.getElementById('chkIncludeSnapshot'),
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
  btnAnalyzeWithAgent: document.getElementById('btnAnalyzeWithAgent'),
  linkOpenTv: document.getElementById('linkOpenTv'),

  btnToggleTools: document.getElementById('btnToggleTools'),
  toolsDrawer: document.getElementById('toolsDrawer'),
  inputAgentQuery: document.getElementById('inputAgentQuery'),
  btnRunAgent: document.getElementById('btnRunAgent'),
  btnStopAgent: document.getElementById('btnStopAgent'),
  btnClearTrace: document.getElementById('btnClearTrace'),

  agentStatusBadge: document.getElementById('agentStatusBadge'),
  backendErrorAlert: document.getElementById('backendErrorAlert'),
  metricIterations: document.getElementById('metricIterations'),
  metricToolCalls: document.getElementById('metricToolCalls'),
  metricLatency: document.getElementById('metricLatency'),
  metricCost: document.getElementById('metricCost'),
  reasoningSteps: document.getElementById('reasoningSteps'),
  finalAnswerCard: document.getElementById('finalAnswerCard'),
  finalAnswerText: document.getElementById('finalAnswerText'),
  historyDetails: document.getElementById('historyDetails'),
  historyConsole: document.getElementById('historyConsole'),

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

function normalizeBackendUrl(raw) {
  return String(raw || DEFAULT_BACKEND_URL).trim().replace(/\/+$/, '');
}

function showError(msg) {
  if (!msg) {
    els.backendErrorAlert.classList.add('hidden');
    els.backendErrorAlert.textContent = '';
    return;
  }
  els.backendErrorAlert.textContent = msg;
  els.backendErrorAlert.classList.remove('hidden');
}

function updateHeaderSummary() {
  const model =
    MODEL_PRESETS.find((m) => m.id === state.settings.modelId)?.label ||
    state.settings.modelId;
  let brokerLabel = 'Paper Trading';
  if (state.settings.brokerTarget === 'zerodha_kite') {
    const acc = state.settings.brokerAccounts.zerodha_kite;
    brokerLabel = acc?.connected ? `Kite (${acc.userId || 'Connected'})` : 'Kite (Disconnected)';
  } else if (state.settings.brokerTarget === 'groww') {
    const acc = state.settings.brokerAccounts.groww;
    brokerLabel = acc?.connected ? `Groww (${acc.userId || 'Connected'})` : 'Groww (Disconnected)';
  }
  els.headerConfigSummary.textContent = `${model} • Python Agent • ${brokerLabel}`;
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

function renderControls() {
  els.selectStrategy.innerHTML = STRATEGIES.map(
    (s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`
  ).join('');
  els.selectModel.innerHTML = MODEL_PRESETS.map(
    (m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`
  ).join('');
}

function renderToolsDrawer() {
  els.btnToggleTools.textContent = `Tools (${state.tools.length})`;
  if (!state.tools.length) {
    els.toolsDrawer.innerHTML =
      '<div class="hint-text">Start the Python backend (<code>python -m backend.server</code>) to inspect registered tools.</div>';
    return;
  }

  els.toolsDrawer.innerHTML = state.tools
    .map(
      (t) => `
      <div class="tool-doc-item">
        <div class="tool-doc-name">${escapeHtml(t.name)}</div>
        <div class="tool-doc-desc">${escapeHtml(t.description)}</div>
        <div class="tool-doc-schema">schema: ${escapeHtml(JSON.stringify(t.parameters))}</div>
      </div>`
    )
    .join('');
}

async function checkBackendHealth() {
  const baseUrl = normalizeBackendUrl(state.settings.backendUrl);
  try {
    const resp = await fetch(`${baseUrl}/api/health`, { method: 'GET' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();

    state.backendOnline = Boolean(data.ok);
    state.backendHasKey = Boolean(data.api_key_configured);
    setBadge(els.backendStatusBadge, `Backend Online (${data.tools_count || 0} tools)`, 'green');
    setBadge(
      els.backendKeyBadge,
      state.backendHasKey ? 'GEMINI_API_KEY loaded in backend' : 'Missing GEMINI_API_KEY in .env',
      state.backendHasKey ? 'green' : 'red'
    );

    // Fetch full tool schemas from backend
    const toolsResp = await fetch(`${baseUrl}/api/tools`, { method: 'GET' });
    if (toolsResp.ok) {
      const toolsData = await toolsResp.json();
      state.tools = Array.isArray(toolsData.tools) ? toolsData.tools : [];
    }
    renderToolsDrawer();
    showError('');
  } catch {
    state.backendOnline = false;
    state.backendHasKey = false;
    state.tools = [];
    setBadge(els.backendStatusBadge, 'Backend Offline', 'red');
    setBadge(els.backendKeyBadge, 'Backend unreachable', 'red');
    renderToolsDrawer();
  }
}

async function loadState() {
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

  const validModelIds = new Set(MODEL_PRESETS.map((m) => m.id));
  if (!validModelIds.has(state.settings.modelId)) {
    state.settings.modelId = MODEL_PRESETS[0].id;
  }

  els.inputBackendUrl.value = state.settings.backendUrl || DEFAULT_BACKEND_URL;
  els.inputMaxIterations.value = state.settings.maxIterations || 6;
  els.selectModel.value = state.settings.modelId;
  els.selectStrategy.value = state.settings.strategyId;
  els.selectBroker.value = state.settings.brokerTarget;
  els.chkSyncTvTab.checked = Boolean(state.settings.syncTvTab);
  els.chkIncludeSnapshot.checked = Boolean(state.settings.includeSnapshotContext);

  renderBrokerSection();
  updateHeaderSummary();
}

async function saveSettings(showMessage = true) {
  const maxIter = Math.max(1, Math.min(12, Number(els.inputMaxIterations.value) || 6));
  state.settings = {
    ...state.settings,
    backendUrl: normalizeBackendUrl(els.inputBackendUrl.value),
    maxIterations: maxIter,
    modelId: els.selectModel.value,
    strategyId: els.selectStrategy.value,
    brokerTarget: els.selectBroker.value,
    syncTvTab: els.chkSyncTvTab.checked,
    includeSnapshotContext: els.chkIncludeSnapshot.checked,
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: state.settings });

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
      '<div class="empty-state">No agent runs recorded yet.</div>';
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
      if (state.selectedItem?.id === id) state.selectedItem = null;
      await saveWatchlist();
      renderWatchlist();
    });
  });
}

function renderMarketSnapshot(data) {
  if (!data) {
    els.marketSnapshot.innerHTML =
      '<div class="empty-state">Click a stock or crypto above to fetch live TradingView pricing.</div>';
    els.btnAnalyzeWithAgent.disabled = true;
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
  els.btnAnalyzeWithAgent.disabled = false;

  if (data.tvUrl) {
    els.linkOpenTv.href = data.tvUrl;
    els.linkOpenTv.classList.remove('hidden');
  }
}

async function handleSelectTicker(item) {
  state.selectedItem = item;
  renderWatchlist();
  setBadge(els.marketSourceBadge, 'Fetching TradingView...', 'amber');
  els.marketSnapshot.innerHTML = `<div class="empty-state">Fetching ${escapeHtml(item.tvSymbol)} from TradingView...</div>`;
  els.btnAnalyzeWithAgent.disabled = true;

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

function resetTraceUI() {
  showError('');
  els.metricIterations.textContent = '-';
  els.metricToolCalls.textContent = '-';
  els.metricLatency.textContent = '-';
  els.metricCost.textContent = '-';
  els.reasoningSteps.innerHTML = '';
  els.finalAnswerCard.classList.add('hidden');
  els.finalAnswerText.textContent = '';
  els.historyDetails.classList.add('hidden');
  els.historyConsole.textContent = '';
  setBadge(els.agentStatusBadge, 'Idle', 'muted');
}

function getOrCreateStepCard(iteration, extraClass = '') {
  const id = `agent-step-${iteration}`;
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('div');
    el.id = id;
    el.className = `step-card ${extraClass}`.trim();
    els.reasoningSteps.appendChild(el);
  }
  return el;
}

function formatHistoryForDisplay(messages) {
  return messages
    .map((m, idx) => {
      const role = m.role.toUpperCase();
      return `[${idx + 1}] ${role}:\n${m.content}`;
    })
    .join('\n\n' + '-'.repeat(48) + '\n\n');
}

function renderAgentEvent(ev, counters) {
  if (ev.type === 'start') {
    setBadge(els.agentStatusBadge, 'Running...', 'amber');
    els.reasoningSteps.innerHTML = '';
    return;
  }

  if (ev.type === 'llm_call') {
    const card = getOrCreateStepCard(ev.iteration);
    card.innerHTML = `
      <div class="step-header">
        <span class="badge badge-blue">Iteration ${ev.iteration} &bull; Calling LLM</span>
        <span class="hint-text">${ev.message_count} messages in history</span>
      </div>
      <p class="step-thought">Waiting for LLM decision...</p>
    `;
    return;
  }

  if (ev.type === 'tool_call') {
    counters.toolCalls += 1;
    els.metricToolCalls.textContent = String(counters.toolCalls);
    const card = getOrCreateStepCard(ev.iteration);
    const argsJson = JSON.stringify(ev.tool_arguments || {}, null, 2);
    card.innerHTML = `
      <div class="step-header">
        <span class="badge badge-blue">Iteration ${ev.iteration} &bull; Tool Call</span>
        <span class="hint-text">LLM ${ev.latency_ms} ms</span>
      </div>
      ${ev.thought ? `<p class="step-thought">${escapeHtml(ev.thought)}</p>` : ''}
      <pre class="step-code">${escapeHtml(ev.tool_name)}(${escapeHtml(argsJson)})</pre>
      <p class="hint-text" style="margin: 6px 0 0;">Executing tool in Python backend...</p>
    `;
    return;
  }

  if (ev.type === 'tool_result') {
    const card = getOrCreateStepCard(ev.iteration);
    card.className = `step-card ${ev.is_error ? 'step-error' : ''}`.trim();
    const argsJson = JSON.stringify(ev.tool_arguments || {});
    let resultFormatted = ev.tool_result_raw || '';
    try {
      resultFormatted = JSON.stringify(ev.tool_result, null, 2);
    } catch {
      // keep raw
    }
    const isLong = resultFormatted.length > 350;
    const statusBadge = ev.is_error
      ? '<span class="badge badge-red">Tool Error</span>'
      : '<span class="badge badge-green">Tool Result</span>';

    card.innerHTML = `
      <div class="step-header">
        <span class="badge badge-blue">Iteration ${ev.iteration} &bull; ${escapeHtml(ev.tool_name)}</span>
        <div class="header-actions">
          ${statusBadge}
          <span class="hint-text">LLM ${ev.latency_ms}ms &bull; Tool ${ev.tool_duration_ms}ms</span>
        </div>
      </div>
      ${ev.thought ? `<p class="step-thought">${escapeHtml(ev.thought)}</p>` : ''}
      <pre class="step-code">${escapeHtml(ev.tool_name)}(${escapeHtml(argsJson)})</pre>
      <details class="step-details" ${ev.is_error || !isLong ? 'open' : ''}>
        <summary>Tool Output (${resultFormatted.length} chars)</summary>
        <pre class="step-code" style="margin-top: 5px;">${escapeHtml(resultFormatted)}</pre>
      </details>
    `;
    return;
  }

  if (ev.type === 'retry') {
    const card = getOrCreateStepCard(ev.iteration, 'step-retry');
    card.innerHTML = `
      <div class="step-header">
        <span class="badge badge-amber">Iteration ${ev.iteration} &bull; Format Retry</span>
        <span class="hint-text">LLM ${ev.latency_ms} ms</span>
      </div>
      <p class="step-thought">${escapeHtml(ev.error)}</p>
      <pre class="step-code">${escapeHtml(ev.llm_raw || '')}</pre>
    `;
    return;
  }

  if (ev.type === 'llm_response' && ev.kind === 'final_answer') {
    const card = getOrCreateStepCard(ev.iteration, 'step-final');
    card.innerHTML = `
      <div class="step-header">
        <span class="badge badge-green">Iteration ${ev.iteration} &bull; Final Answer Ready</span>
        <span class="hint-text">LLM ${ev.latency_ms} ms</span>
      </div>
      ${ev.thought ? `<p class="step-thought">${escapeHtml(ev.thought)}</p>` : ''}
    `;
    return;
  }

  if (ev.type === 'final') {
    const completed = ev.status === 'completed';
    setBadge(
      els.agentStatusBadge,
      completed ? `Completed (${ev.iterations} iter)` : 'Max Iterations Reached',
      completed ? 'green' : 'amber'
    );
    els.metricIterations.textContent = String(ev.iterations);
    els.metricToolCalls.textContent = String(ev.tool_calls);
    els.metricLatency.textContent = `${ev.total_latency_ms} ms`;
    const totalTokens = (ev.input_tokens || 0) + (ev.output_tokens || 0);
    els.metricCost.textContent = `${totalTokens} tok / $${Number(ev.estimated_cost_usd || 0).toFixed(5)}`;

    els.finalAnswerText.textContent = ev.answer || '';
    els.finalAnswerCard.classList.remove('hidden');

    if (Array.isArray(ev.messages) && ev.messages.length) {
      els.historyConsole.textContent = formatHistoryForDisplay(ev.messages);
      els.historyDetails.classList.remove('hidden');
    }
    return;
  }

  if (ev.type === 'error') {
    setBadge(els.agentStatusBadge, 'Backend Error', 'red');
    showError(ev.error || 'Agent execution failed.');
  }
}

async function handleRunAgent(overrideQuery = null) {
  if (state.isRunning) return;

  const query = String(overrideQuery ?? els.inputAgentQuery.value).trim();
  if (!query) {
    showError('Please enter a prompt for the AI Trader Agent.');
    return;
  }

  resetTraceUI();
  state.isRunning = true;
  state.abortController = new AbortController();
  els.btnRunAgent.disabled = true;
  els.btnStopAgent.classList.remove('hidden');
  setBadge(els.agentStatusBadge, 'Connecting to backend...', 'amber');

  const baseUrl = normalizeBackendUrl(state.settings.backendUrl);
  const context =
    state.settings.includeSnapshotContext && state.marketData
      ? {
          selected_symbol: state.marketData.tvSymbol || state.marketData.symbol,
          current_price: state.marketData.price,
          currency: state.marketData.currency,
          day_high: state.marketData.high,
          day_low: state.marketData.low,
          rsi14: state.marketData.rsi,
          ema20: state.marketData.ema20,
          strategy: state.settings.strategyId,
        }
      : null;

  const counters = { toolCalls: 0 };
  let finalEvent = null;

  try {
    const resp = await fetch(`${baseUrl}/api/agent/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: state.abortController.signal,
      body: JSON.stringify({
        query,
        model: state.settings.modelId,
        max_iterations: state.settings.maxIterations,
        context,
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Backend HTTP ${resp.status}: ${errText.slice(0, 240)}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const ev = JSON.parse(trimmed);
        renderAgentEvent(ev, counters);
        if (ev.type === 'final') finalEvent = ev;
      }
    }

    if (buffer.trim()) {
      const ev = JSON.parse(buffer.trim());
      renderAgentEvent(ev, counters);
      if (ev.type === 'final') finalEvent = ev;
    }

    if (finalEvent) {
      await appendLog({
        title: `${finalEvent.model} • ${finalEvent.tool_calls} tool calls`,
        time: new Date().toLocaleTimeString(),
        detail: `${query.slice(0, 72)}${query.length > 72 ? '...' : ''} (${finalEvent.iterations} iter, ${finalEvent.total_latency_ms}ms)`,
      });
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      setBadge(els.agentStatusBadge, 'Stopped', 'muted');
    } else {
      setBadge(els.agentStatusBadge, 'Error', 'red');
      showError(
        `Could not run agent via ${baseUrl}: ${err.message}. Make sure the Python backend is running (python -m backend.server).`
      );
      state.backendOnline = false;
      setBadge(els.backendStatusBadge, 'Backend Offline', 'red');
    }
  } finally {
    state.isRunning = false;
    state.abortController = null;
    els.btnRunAgent.disabled = false;
    els.btnStopAgent.classList.add('hidden');
  }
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
  await checkBackendHealth();

  els.btnToggleSettings.addEventListener('click', () => {
    els.settingsPanel.classList.toggle('hidden');
  });

  els.btnSaveSettings.addEventListener('click', async () => {
    await saveSettings(true);
    await checkBackendHealth();
  });
  els.btnCheckBackend.addEventListener('click', async () => {
    await saveSettings(false);
    await checkBackendHealth();
  });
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
  els.btnAnalyzeWithAgent.addEventListener('click', () => {
    if (!state.marketData) return;
    const strategy =
      STRATEGIES.find((s) => s.id === state.settings.strategyId) || STRATEGIES[0];
    const prompt = `Analyze ${state.marketData.tvSymbol || state.marketData.symbol} using the ${strategy.name} strategy. Fetch recent news and the live quote, check risk-reward math for a BUY/SELL/HOLD trade setup, and give a clear recommendation with stop-loss and target.`;
    els.inputAgentQuery.value = prompt;
    handleRunAgent(prompt);
  });

  els.btnToggleTools.addEventListener('click', () => {
    els.toolsDrawer.classList.toggle('hidden');
  });

  document.querySelectorAll('.prompt-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      els.inputAgentQuery.value = chip.dataset.prompt || '';
      els.inputAgentQuery.focus();
    });
  });

  els.btnRunAgent.addEventListener('click', () => handleRunAgent());
  els.inputAgentQuery.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      handleRunAgent();
    }
  });
  els.btnStopAgent.addEventListener('click', () => {
    state.abortController?.abort();
  });
  els.btnClearTrace.addEventListener('click', () => {
    resetTraceUI();
    els.reasoningSteps.innerHTML =
      '<div class="empty-state">Enter a question above and click "Run Agent Loop" to see each LLM decision, tool call, and tool result live.</div>';
  });

  els.btnClearLog.addEventListener('click', async () => {
    state.logs = [];
    await chrome.storage.local.set({ [LOG_STORAGE_KEY]: [] });
    renderLogs();
  });
}

init();
