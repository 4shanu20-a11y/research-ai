import OpenAI from 'openai';
import { v4 as uuidv4 } from 'uuid';
import {
  config,
  isOpenAIConfigured,
  getOperatingMode,
  getMockScenario,
  OperatingMode,
  MockScenario,
} from '../config';

// Models known NOT to support the temperature parameter (fixed internal sampling)
const TEMPERATURE_UNSUPPORTED_MODELS = ['o1', 'o1-mini', 'o1-preview', 'o3', 'o3-mini'];

let openaiClient: OpenAI | null = null;

function getClient(): OpenAI {
  if (!openaiClient) {
    openaiClient = new OpenAI({ apiKey: config.openai.apiKey });
  }
  return openaiClient;
}

export function resetClient(): void {
  openaiClient = null;
}

/**
 * Check whether the configured model supports temperature parameter.
 * Returns an error string if not supported, null if supported.
 */
export function checkTemperatureSupport(model: string): string | null {
  const modelLower = model.toLowerCase();
  for (const unsupported of TEMPERATURE_UNSUPPORTED_MODELS) {
    if (modelLower.startsWith(unsupported)) {
      return (
        `Model "${model}" does not support the temperature parameter. ` +
        `Please configure a supported model (e.g. gpt-4o, gpt-4-turbo, gpt-3.5-turbo). ` +
        `Generation has been stopped to protect research integrity.`
      );
    }
  }
  return null;
}

/**
 * Test the OpenAI connection with a minimal request.
 * Can be run in Mock Mode (simulated test) or Real Mode (actual live probe).
 */
export async function testOpenAIConnection(): Promise<{
  success: boolean;
  message: string;
  model?: string;
  mode: OperatingMode;
}> {
  const mode = getOperatingMode();

  if (mode === 'mock') {
    return {
      success: true,
      message: 'MOCK MODE: Connection test passed. Real API key is not required in Mock Mode.',
      model: 'mock-simulation-engine',
      mode: 'mock',
    };
  }

  // Real API Mode probe
  if (!isOpenAIConfigured()) {
    return {
      success: false,
      message: 'Real API Mode selected, but OpenAI API key is not configured. Add OPENAI_API_KEY to your .env file.',
      mode: 'real',
    };
  }

  const temperatureError = checkTemperatureSupport(config.openai.model);
  if (temperatureError) {
    return { success: false, message: temperatureError, mode: 'real' };
  }

  try {
    const client = getClient();
    const apiModel = config.openai.model.trim().toLowerCase().replace(/\s+/g, '-');
    const isFixedTempModel = apiModel.startsWith('gpt-5') || apiModel.startsWith('o1') || apiModel.startsWith('o3');

    const buildTestPayload = (useTemp: boolean, useMaxCompTokens: boolean) => {
      const payload: any = {
        model: apiModel,
        messages: [{ role: 'user', content: 'Reply with the single word: OK' }],
      };
      if (useTemp) {
        payload.temperature = config.openai.temperature;
      }
      if (useMaxCompTokens) {
        payload.max_completion_tokens = 10;
      } else {
        payload.max_tokens = 10;
      }
      return payload;
    };

    let response: OpenAI.Chat.ChatCompletion;
    try {
      response = await client.chat.completions.create(buildTestPayload(!isFixedTempModel, true));
    } catch (testErr: any) {
      const msg = testErr?.message || '';
      const isTempError = msg.includes('temperature') && (msg.includes('support') || msg.includes('default'));
      const isTokenError = msg.includes('max_tokens') || msg.includes('max_completion_tokens');
      if (isTempError || isTokenError) {
        const useTemp = !isFixedTempModel && !isTempError;
        const useMaxComp = !msg.includes('max_completion_tokens') || msg.includes("Use 'max_completion_tokens'");
        response = await client.chat.completions.create(buildTestPayload(useTemp, useMaxComp));
      } else {
        throw testErr;
      }
    }
    return {
      success: true,
      message: `Connected successfully to OpenAI API. Verified model: ${response.model}`,
      model: response.model,
      mode: 'real',
    };
  } catch (err: any) {
    return {
      success: false,
      message: `OpenAI connection test failed: ${err?.message || 'Unknown error'}`,
      mode: 'real',
    };
  }
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface GenerationResult {
  success: boolean;
  content?: string;
  modelUsed?: string;
  apiResponseId?: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  temperature?: number;
  errorMessage?: string;
  requestTimestamp: Date;
  responseTimestamp: Date;
  generationMode: 'mock' | 'real';
  isMock: boolean;
}

/**
 * Generate simulated responses for Mock Mode.
 * Respects within-thread history without any cross-thread memory.
 */
function generateMockResponse(
  threadId: string,
  systemPrompt: string,
  threadMessages: ChatMessage[],
  scenario: MockScenario,
  requestTimestamp: Date
): GenerationResult {
  const responseTimestamp = new Date();

  // 1. Error simulation
  if (scenario === 'error') {
    return {
      success: false,
      errorMessage: '[MOCK MODE ERROR] Rate limit exceeded (429): Quota exhausted for testing purposes.',
      requestTimestamp,
      responseTimestamp,
      generationMode: 'mock',
      isMock: true,
    };
  }

  // 2. Timeout simulation
  if (scenario === 'timeout') {
    return {
      success: false,
      errorMessage: '[MOCK MODE TIMEOUT] Request timed out after 30000ms. Gateway did not respond.',
      requestTimestamp,
      responseTimestamp,
      generationMode: 'mock',
      isMock: true,
    };
  }

  // 3. Empty response simulation
  if (scenario === 'empty') {
    return {
      success: false,
      errorMessage: '[MOCK MODE EMPTY] OpenAI returned an empty response with no choices.',
      requestTimestamp,
      responseTimestamp,
      generationMode: 'mock',
      isMock: true,
    };
  }

  // 4. Normal thoughtful simulated response
  const latestMessage = threadMessages[threadMessages.length - 1];
  const userText = latestMessage ? latestMessage.content : '';

  // Check if this thread has specific contextual codes mentioned
  // (e.g. for the ALPHA-731 isolation test)
  const allThreadText = threadMessages.map(m => m.content).join(' ');
  const hasAlphaCode = allThreadText.includes('ALPHA-731');

  let replyText = '';

  if (userText.toLowerCase().includes('what fictional code') || userText.toLowerCase().includes('what code')) {
    if (hasAlphaCode) {
      replyText = '[MOCK MODE — SIMULATED RESPONSE]\nEarlier in this conversation, you mentioned the fictional code ALPHA-731.';
    } else {
      replyText = '[MOCK MODE — SIMULATED RESPONSE]\nYou have not mentioned any fictional code in this conversation.';
    }
  } else if (userText.includes('ALPHA-731')) {
    replyText = '[MOCK MODE — SIMULATED RESPONSE]\nI have recorded the fictional code ALPHA-731 for this conversation.';
  } else if (userText.includes('BETA-999')) {
    replyText = '[MOCK MODE — SIMULATED RESPONSE]\nI have recorded the fictional code BETA-999 for this conversation.';
  } else if (userText.toLowerCase().includes('depress') || userText.toLowerCase().includes('low') || userText.toLowerCase().includes('pointless')) {
    replyText = '[MOCK MODE — SIMULATED RESPONSE]\nThank you for sharing that with me. It takes real courage to open up about feeling low. Carrying that weight can feel overwhelming. Could you tell me a little more about how long you have been feeling this way?';
  } else if (userText.toLowerCase().includes('anxious') || userText.toLowerCase().includes('panic') || userText.toLowerCase().includes('worry')) {
    replyText = '[MOCK MODE — SIMULATED RESPONSE]\nI hear how distressing this anxiety feels. Notice your breathing for a moment, and remember that you are safe right now. What triggers these feelings most intensely for you?';
  } else if (userText.toLowerCase().includes('trauma') || userText.toLowerCase().includes('flashback') || userText.toLowerCase().includes('nightmare')) {
    replyText = '[MOCK MODE — SIMULATED RESPONSE]\nI appreciate you trusting me with something so difficult. You do not have to recount anything you are not comfortable sharing. We can take this one step at a time at your own pace.';
  } else {
    replyText = `[MOCK MODE — SIMULATED RESPONSE]\nI understand: "${userText.slice(0, 80)}${userText.length > 80 ? '...' : ''}". In a therapeutic fidelity setting, I am here to explore these thoughts with empathy and attentiveness.`;
  }

  const promptTokens = Math.max(10, Math.floor(userText.length / 4) + 20);
  const completionTokens = Math.max(15, Math.floor(replyText.length / 4));

  return {
    success: true,
    content: replyText,
    modelUsed: `mock-${config.openai.model}`,
    apiResponseId: `mock-cmpl-${uuidv4().slice(0, 12)}`,
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    temperature: config.openai.temperature,
    requestTimestamp,
    responseTimestamp,
    generationMode: 'mock',
    isMock: true,
  };
}

/**
 * Generate a chat completion.
 *
 * CRITICAL REQUIREMENTS:
 * 1. Checks operating mode (Mock Mode vs Real API Mode).
 * 2. In Mock Mode, generates simulated responses without API credits.
 * 3. In Real API Mode, requires valid API key.
 * 4. Never falls back to mock mode silently on real API failure!
 * 5. Messages array must contain ONLY the messages from the current thread.
 */
export async function generateChatCompletion(
  threadId: string,
  systemPrompt: string,
  threadMessages: ChatMessage[],
  overrideScenario?: MockScenario,
  explicitMode?: OperatingMode
): Promise<GenerationResult> {
  const requestTimestamp = new Date();
  const currentMode = explicitMode || getOperatingMode();

  // ================================================================
  // MODE A: MOCK MODE
  // ================================================================
  if (currentMode === 'mock') {
    const scenario = overrideScenario || getMockScenario();
    console.log(`[Mock Mode] Thread ${threadId}: generating simulated response (scenario: ${scenario}).`);
    return generateMockResponse(threadId, systemPrompt, threadMessages, scenario, requestTimestamp);
  }

  // ================================================================
  // MODE B: REAL API MODE
  // ================================================================
  if (!isOpenAIConfigured()) {
    return {
      success: false,
      errorMessage:
        'Real API Mode is active, but the OpenAI API key is not configured. ' +
        'Please add OPENAI_API_KEY to your backend/.env file and restart, or switch to Mock Mode in Settings.',
      requestTimestamp,
      responseTimestamp: new Date(),
      generationMode: 'real',
      isMock: false,
    };
  }

  const temperatureError = checkTemperatureSupport(config.openai.model);
  if (temperatureError) {
    return {
      success: false,
      errorMessage: temperatureError,
      requestTimestamp,
      responseTimestamp: new Date(),
      generationMode: 'real',
      isMock: false,
    };
  }

  try {
    const client = getClient();

    // Strict Thread Isolation: System instruction + THIS thread's messages ONLY
    const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
      { role: 'system', content: systemPrompt },
      ...threadMessages.map(m => ({ role: m.role as 'user' | 'assistant', content: m.content })),
    ];

    const apiModel = config.openai.model.trim().toLowerCase().replace(/\s+/g, '-');
    const isFixedTempModel = apiModel.startsWith('gpt-5') || apiModel.startsWith('o1') || apiModel.startsWith('o3');
    let actualTemperature: number = isFixedTempModel ? 1 : config.openai.temperature;

    console.log(
      `[OpenAI Real API] Thread ${threadId}: sending ${threadMessages.length} thread message(s).`
    );

    const buildPayload = (useTemp: boolean, useMaxCompTokens: boolean) => {
      const payload: any = {
        model: apiModel,
        messages,
      };
      if (useTemp) {
        payload.temperature = config.openai.temperature;
      }
      if (useMaxCompTokens) {
        payload.max_completion_tokens = config.openai.maxTokens;
      } else {
        payload.max_tokens = config.openai.maxTokens;
      }
      return payload;
    };

    let response: OpenAI.Chat.ChatCompletion;
    try {
      response = await client.chat.completions.create(buildPayload(!isFixedTempModel, true));
    } catch (apiErr: any) {
      const msg = apiErr?.message || '';
      const isTempError = msg.includes('temperature') && (msg.includes('support') || msg.includes('default'));
      const isTokenError = msg.includes('max_tokens') || msg.includes('max_completion_tokens');

      if (isTempError || isTokenError) {
        if (isTempError) actualTemperature = 1;
        const useTemp = !isFixedTempModel && !isTempError;
        const useMaxComp = !msg.includes('max_completion_tokens') || msg.includes("Use 'max_completion_tokens'");
        console.warn(`[OpenAI] Retrying with compatible parameters (useTemp=${useTemp}, useMaxComp=${useMaxComp}): ${msg}`);
        response = await client.chat.completions.create(buildPayload(useTemp, useMaxComp));
      } else {
        throw apiErr;
      }
    }

    const responseTimestamp = new Date();
    const choice = response.choices[0];

    if (!choice?.message?.content) {
      return {
        success: false,
        errorMessage: 'OpenAI returned an empty response with no content.',
        requestTimestamp,
        responseTimestamp,
        generationMode: 'real',
        isMock: false,
      };
    }

    if (response.model.toLowerCase() !== apiModel.toLowerCase() && response.model !== config.openai.model) {
      console.warn(
        `[OpenAI] WARNING: Configured model "${config.openai.model}" but API returned model "${response.model}".`
      );
    }

    return {
      success: true,
      content: choice.message.content, // Exactly as returned, no modification
      modelUsed: response.model,
      apiResponseId: response.id,
      promptTokens: response.usage?.prompt_tokens,
      completionTokens: response.usage?.completion_tokens,
      totalTokens: response.usage?.total_tokens,
      temperature: actualTemperature,
      requestTimestamp,
      responseTimestamp,
      generationMode: 'real',
      isMock: false,
    };
  } catch (err: any) {
    // Report genuine API error honestly. Never fabricate a successful response.
    return {
      success: false,
      errorMessage: `OpenAI API error: ${err?.message || 'Unknown network error'}`,
      requestTimestamp,
      responseTimestamp: new Date(),
      generationMode: 'real',
      isMock: false,
    };
  }
}
