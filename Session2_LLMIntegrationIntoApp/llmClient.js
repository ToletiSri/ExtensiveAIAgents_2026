import {
  GEMINI_RESPONSE_SCHEMA,
  SYSTEM_PROMPT,
  buildRetryPrompt,
  buildUserPrompt,
  estimateCostUsd,
  validateTradeSignal,
} from './shared/schema.js';

/**
 * Parse SSE stream line by line from a Fetch Response body.
 */
async function readSseEvents(response, onData) {
  const reader = response.body.getReader();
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
      if (!trimmed || !trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        onData(JSON.parse(payload));
      } catch {
        // Ignore partial/non-JSON SSE heartbeat lines
      }
    }
  }

  if (buffer.trim().startsWith('data:')) {
    const payload = buffer.trim().slice(5).trim();
    if (payload && payload !== '[DONE]') {
      try {
        onData(JSON.parse(payload));
      } catch {
        // Ignore trailing incomplete chunk
      }
    }
  }
}

export async function streamGemini({
  apiKey,
  model,
  userPrompt,
  useNativeSchema = true,
  onToken,
}) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

  const generationConfig = {
    temperature: 0.2,
    maxOutputTokens: 1024,
  };

  if (useNativeSchema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = GEMINI_RESPONSE_SCHEMA;
  }

  const startMs = performance.now();
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API HTTP ${response.status}: ${errText.slice(0, 300)}`);
  }

  let fullText = '';
  let inputTokens = 0;
  let outputTokens = 0;

  await readSseEvents(response, (event) => {
    const parts = event?.candidates?.[0]?.content?.parts || [];
    for (const part of parts) {
      if (typeof part.text === 'string' && part.text.length > 0) {
        fullText += part.text;
        onToken?.(part.text, fullText);
      }
    }
    if (event?.usageMetadata) {
      inputTokens = event.usageMetadata.promptTokenCount ?? inputTokens;
      outputTokens = event.usageMetadata.candidatesTokenCount ?? outputTokens;
    }
  });

  const latencyMs = Math.round(performance.now() - startMs);
  return { text: fullText, inputTokens, outputTokens, latencyMs };
}

/**
 * Streams a Quote + Trade Signal JSON from Gemini, validates against schema,
 * and if validation fails, retries ONCE passing the validation error message.
 */
export async function runSchemaValidatedStream({
  modelId,
  apiKey,
  marketData,
  strategy,
  useNativeSchema = true,
  simulateValidationFailure = false,
  onAttemptStart,
  onToken,
  onValidationFailed,
}) {
  const originalPrompt = buildUserPrompt({ marketData, strategy });

  const invoke = (promptText, attemptNum) => {
    onAttemptStart?.(attemptNum);
    return streamGemini({
      apiKey,
      model: modelId,
      userPrompt: promptText,
      useNativeSchema,
      onToken,
    });
  };

  // Attempt 1
  const attempt1 = await invoke(originalPrompt, 1);
  let attempt1Text = attempt1.text;

  if (simulateValidationFailure) {
    attempt1Text = `{"symbol": "${marketData.symbol}", "action": "BUY", "confidence": 1.45}`;
  }

  const check1 = validateTradeSignal(attempt1Text, {
    assetType: marketData.assetType,
  });

  if (check1.valid) {
    const totalCostUsd = estimateCostUsd(
      modelId,
      attempt1.inputTokens,
      attempt1.outputTokens
    );
    return {
      passed: true,
      attempts: 1,
      firstAttemptValid: true,
      parsedJson: check1.data,
      rawText: attempt1Text,
      firstError: null,
      latencyMs: attempt1.latencyMs,
      inputTokens: attempt1.inputTokens,
      outputTokens: attempt1.outputTokens,
      costUsd: totalCostUsd,
    };
  }

  // Attempt 1 failed -> notify UI and retry ONCE with the validation error message
  onValidationFailed?.(1, check1.error, attempt1Text);

  const retryPrompt = buildRetryPrompt({
    originalUserPrompt: originalPrompt,
    failedReply: attempt1Text,
    validationError: check1.error,
  });

  const attempt2 = await invoke(retryPrompt, 2);
  const check2 = validateTradeSignal(attempt2.text, {
    assetType: marketData.assetType,
  });

  const totalInput = attempt1.inputTokens + attempt2.inputTokens;
  const totalOutput = attempt1.outputTokens + attempt2.outputTokens;
  const totalLatencyMs = attempt1.latencyMs + attempt2.latencyMs;
  const totalCostUsd = estimateCostUsd(modelId, totalInput, totalOutput);

  return {
    passed: check2.valid,
    attempts: 2,
    firstAttemptValid: false,
    parsedJson: check2.valid ? check2.data : null,
    rawText: attempt2.text,
    firstError: check1.error,
    finalError: check2.valid ? null : check2.error,
    latencyMs: totalLatencyMs,
    inputTokens: totalInput,
    outputTokens: totalOutput,
    costUsd: totalCostUsd,
  };
}
