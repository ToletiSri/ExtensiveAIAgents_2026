import { MODEL_PRESETS } from './watchlist.js';

/**
 * Quote + Trade Signal JSON Schema for streaming Gemini responses.
 */
export const TRADE_SIGNAL_JSON_SCHEMA = {
  type: 'object',
  required: [
    'symbol',
    'assetType',
    'currentPrice',
    'dayHigh',
    'dayLow',
    'currentTime',
    'action',
    'stopLoss',
    'targetPrice',
    'confidence',
    'reason',
  ],
  properties: {
    symbol: { type: 'string' },
    assetType: { type: 'string', enum: ['stock', 'crypto'] },
    currentPrice: { type: 'number', exclusiveMinimum: 0 },
    dayHigh: { type: 'number', minimum: 0 },
    dayLow: { type: 'number', minimum: 0 },
    currentTime: { type: 'string' },
    action: { type: 'string', enum: ['BUY', 'SELL', 'HOLD'] },
    stopLoss: { type: 'number', minimum: 0 },
    targetPrice: { type: 'number', minimum: 0 },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    reason: { type: 'string' },
  },
};

/**
 * Gemini responseSchema subset.
 */
export const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: TRADE_SIGNAL_JSON_SCHEMA.required,
  properties: {
    symbol: { type: 'STRING' },
    assetType: { type: 'STRING', enum: ['stock', 'crypto'] },
    currentPrice: { type: 'NUMBER' },
    dayHigh: { type: 'NUMBER' },
    dayLow: { type: 'NUMBER' },
    currentTime: { type: 'STRING' },
    action: { type: 'STRING', enum: ['BUY', 'SELL', 'HOLD'] },
    stopLoss: { type: 'NUMBER' },
    targetPrice: { type: 'NUMBER' },
    confidence: { type: 'NUMBER' },
    reason: { type: 'STRING' },
  },
};

export const SYSTEM_PROMPT = `You are a quantitative trading signal assistant embedded in a Chrome trading-bot extension.
Given a live TradingView market snapshot, evaluate the requested strategy and return ONLY a single raw JSON object that strictly conforms to the provided JSON Schema.
Rules:
1. Return ONLY valid JSON. Do NOT wrap in markdown code fences (\`\`\`json) and do NOT include any prose before or after the JSON.
2. Echo the exact market quote values (symbol, assetType, currentPrice, dayHigh, dayLow, currentTime) using 0 for dayHigh/dayLow only if unavailable.
3. Ensure numeric risk-reward consistency:
   - If action is "BUY": stopLoss must be strictly less than currentPrice, and targetPrice must be strictly greater than currentPrice.
   - If action is "SELL": stopLoss must be strictly greater than currentPrice, and targetPrice must be strictly less than currentPrice.
   - If action is "HOLD": stopLoss and targetPrice must be >= 0.
4. confidence must be between 0 and 1. reason must be a concise 1-2 sentence explanation.`;

export function buildUserPrompt({ marketData, strategy }) {
  const currentTime = marketData.timestamp || new Date().toISOString();
  return `Analyze the following TradingView market snapshot and produce the Quote + Trade Signal JSON.

Market Snapshot:
- symbol: ${marketData.symbol}
- tradingViewSymbol: ${marketData.tvSymbol || marketData.symbol}
- assetType: ${marketData.assetType}
- currency: ${marketData.currency || 'USD'}
- currentPrice: ${marketData.price}
- dayHigh: ${marketData.high ?? 0}
- dayLow: ${marketData.low ?? 0}
- changePct: ${marketData.changePct ?? 'N/A'}
- volume: ${marketData.volume ?? 'N/A'}
- rsi14: ${marketData.rsi ?? 'N/A'}
- ema20: ${marketData.ema20 ?? 'N/A'}
- sma50: ${marketData.sma50 ?? 'N/A'}
- currentTime: ${currentTime}
- dataSource: ${marketData.source || 'TradingView'}

Selected Strategy: ${strategy.id} (${strategy.name}) - ${strategy.description}

Required JSON Schema:
${JSON.stringify(TRADE_SIGNAL_JSON_SCHEMA, null, 2)}

Respond with ONLY the raw JSON object.`;
}

export function buildRetryPrompt({ originalUserPrompt, failedReply, validationError }) {
  return `${originalUserPrompt}

IMPORTANT CORRECTION REQUIRED:
Your previous response failed JSON/schema validation with the following error:
${validationError}

Previous invalid output:
${failedReply}

Fix the error and return ONLY a single valid raw JSON object matching the exact schema. Do not include markdown fences or any extra text.`;
}

/**
 * Strictly validates the LLM reply against TRADE_SIGNAL_JSON_SCHEMA and trading invariants.
 */
export function validateTradeSignal(rawText, expectedContext = {}) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { valid: false, error: 'Empty response from model.' };
  }

  const trimmed = rawText.trim();
  if (trimmed.startsWith('```')) {
    return {
      valid: false,
      error: 'Response contains markdown code fences; raw JSON object required.',
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      valid: false,
      error: `Invalid JSON syntax: ${err.message}`,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, error: 'Top-level JSON value must be an object.' };
  }

  for (const field of TRADE_SIGNAL_JSON_SCHEMA.required) {
    if (!(field in parsed) || parsed[field] === undefined || parsed[field] === null) {
      return { valid: false, error: `Missing required field: "${field}".` };
    }
  }

  if (typeof parsed.symbol !== 'string' || !parsed.symbol.trim()) {
    return { valid: false, error: 'Field "symbol" must be a non-empty string.' };
  }

  if (!['stock', 'crypto'].includes(parsed.assetType)) {
    return {
      valid: false,
      error: `Field "assetType" must be "stock" or "crypto", got "${parsed.assetType}".`,
    };
  }

  if (expectedContext.assetType && parsed.assetType !== expectedContext.assetType) {
    return {
      valid: false,
      error: `Field "assetType" ("${parsed.assetType}") does not match expected "${expectedContext.assetType}".`,
    };
  }

  const numFields = ['currentPrice', 'dayHigh', 'dayLow', 'stopLoss', 'targetPrice', 'confidence'];
  for (const nf of numFields) {
    if (typeof parsed[nf] !== 'number' || !Number.isFinite(parsed[nf])) {
      return { valid: false, error: `Field "${nf}" must be a finite number.` };
    }
  }

  if (parsed.currentPrice <= 0) {
    return {
      valid: false,
      error: `Field "currentPrice" must be > 0, got ${parsed.currentPrice}.`,
    };
  }

  if (parsed.dayHigh < 0 || parsed.dayLow < 0) {
    return { valid: false, error: 'Fields "dayHigh" and "dayLow" must be >= 0.' };
  }

  if (parsed.dayHigh > 0 && parsed.dayLow > 0 && parsed.dayHigh < parsed.dayLow) {
    return {
      valid: false,
      error: `Field "dayHigh" (${parsed.dayHigh}) cannot be less than "dayLow" (${parsed.dayLow}).`,
    };
  }

  if (typeof parsed.currentTime !== 'string' || !parsed.currentTime.trim()) {
    return { valid: false, error: 'Field "currentTime" must be a non-empty string.' };
  }

  if (!['BUY', 'SELL', 'HOLD'].includes(parsed.action)) {
    return {
      valid: false,
      error: `Field "action" must be BUY, SELL, or HOLD, got "${parsed.action}".`,
    };
  }

  if (parsed.stopLoss < 0 || parsed.targetPrice < 0) {
    return { valid: false, error: 'Fields "stopLoss" and "targetPrice" must be >= 0.' };
  }

  if (parsed.confidence < 0 || parsed.confidence > 1) {
    return {
      valid: false,
      error: `Field "confidence" must be in [0, 1], got ${parsed.confidence}.`,
    };
  }

  if (parsed.action === 'BUY') {
    if (parsed.stopLoss >= parsed.currentPrice) {
      return {
        valid: false,
        error: `For BUY action, stopLoss (${parsed.stopLoss}) must be < currentPrice (${parsed.currentPrice}).`,
      };
    }
    if (parsed.targetPrice <= parsed.currentPrice) {
      return {
        valid: false,
        error: `For BUY action, targetPrice (${parsed.targetPrice}) must be > currentPrice (${parsed.currentPrice}).`,
      };
    }
  } else if (parsed.action === 'SELL') {
    if (parsed.stopLoss <= parsed.currentPrice) {
      return {
        valid: false,
        error: `For SELL action, stopLoss (${parsed.stopLoss}) must be > currentPrice (${parsed.currentPrice}).`,
      };
    }
    if (parsed.targetPrice >= parsed.currentPrice) {
      return {
        valid: false,
        error: `For SELL action, targetPrice (${parsed.targetPrice}) must be < currentPrice (${parsed.currentPrice}).`,
      };
    }
  }

  if (typeof parsed.reason !== 'string' || !parsed.reason.trim()) {
    return { valid: false, error: 'Field "reason" must be a non-empty string.' };
  }

  return { valid: true, data: parsed };
}

export function estimateCostUsd(modelId, inputTokens = 0, outputTokens = 0) {
  const preset = MODEL_PRESETS.find((m) => m.id === modelId) || MODEL_PRESETS[0];
  if (!preset) return 0;
  return (
    (inputTokens / 1_000_000) * preset.inputPer1M +
    (outputTokens / 1_000_000) * preset.outputPer1M
  );
}
