import { TREE_CHAT_TOOL_DECLARATIONS } from './treeChatTools.ts';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const FALLBACK_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'] as const;

export const MAX_CHAT_HISTORY_MESSAGES = 10;
export const MAX_CHAT_MESSAGE_CHARS = 1_200;
export const MAX_CHAT_CONTEXT_BODY_CHARS = 16_000;
export const MAX_CHAT_CONTENTS_TURNS = 24;
export const MAX_CHAT_CONTENTS_BYTES = 90_000;

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  text: string;
}

export interface GeminiFunctionCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export interface GeminiContentPart {
  text?: string;
  functionCall?: GeminiFunctionCall;
  functionResponse?: {
    id?: string;
    name: string;
    response: Record<string, unknown>;
  };
  thoughtSignature?: string;
}

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiContentPart[];
}

export interface ChatRequestPayload {
  messages?: ChatTurnInput[];
  contents?: GeminiContent[];
  context?: string;
  enableTools?: boolean;
}

export type GeminiChatResult =
  | {
      done: true;
      reply: string;
      model: string;
    }
  | {
      done: false;
      model: string;
      modelContent: GeminiContent;
      functionCalls: GeminiFunctionCall[];
    };

export const TREE_CHAT_SYSTEM_PROMPT = `You are a friendly, concise navigation guide and research assistant for a private family tree archive.
Help family members find relatives, answer questions about the family, compute exact tree statistics, discover stories/media, and navigate the app.

Rules:
1. Ground every genealogical fact strictly in the provided archive context or tool outputs. Never guess or fabricate dates, causes of death, or relationships.
2. You have read-only tools that query the entire family tree archive accurately (every person, family, cause of death, full biographical notes, citations, media items, and history narratives). ALWAYS call the appropriate tool when asked for:
   - Whole-tree rankings, extremes, or statistics (widest couple age difference, longest-lived, most children, youngest/oldest parents, causes of death, surnames, places, immigrants, military service).
   - Full-text searches across causes of death, notes, occupations, events, or stories (such as "who died of heart disease?").
   - Detailed biographies or exact kinship paths between people.
   Do not say the archive lacks data until you have checked with a relevant tool.
3. Whenever you mention a person, ALWAYS format them as a clickable markdown link using their exact ID: [Full Name](person:ID). Never display raw IDs like I12 or F5 in plain text.
4. Whenever you reference a media item, link it as [Title](media:ID).
5. Include clickable app navigation links when helpful:
   - [Focus Name in Tree](nav:focus:ID) to center the chart on that person
   - [Read Ancestor History](nav:history:ID) to open the history reader for that person
   - [Open People Directory](nav:section:people) or [Filter People](nav:people:q=TERM)
   - [Open Search](nav:search)
   - [Open Migration & Overview](nav:data:overview)
   - [Open Media Gallery](nav:data:media)
   - [Open Sources](nav:data:sources)
   - [Switch to Outline View](nav:view:outline) (also horizontal, vertical, icicle)
6. Keep answers concise, warm, and scannable (short paragraphs or bullet lists). Do not use em dashes; use commas or periods instead.
7. App UI overview for how-to questions: Top bar switches between Tree, People, Data, Search (Ctrl+K), and Ask. On the Tree canvas, click any card to open a person's profile, double-click or click Focus to re-center, use top controls to switch Horizontal/Vertical/Icicle/Outline views or adjust ancestor/descendant generations, and open a person's History from their profile drawer.`;

function sanitizeContentPart(raw: unknown): GeminiContentPart | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const part: GeminiContentPart = {};

  if (typeof rec.thoughtSignature === 'string' && rec.thoughtSignature.length <= 4096) {
    part.thoughtSignature = rec.thoughtSignature;
  }

  if (typeof rec.text === 'string') {
    const text = rec.text.slice(0, 8_000);
    if (text.trim()) part.text = text;
  }

  if (rec.functionCall && typeof rec.functionCall === 'object') {
    const fc = rec.functionCall as Record<string, unknown>;
    if (typeof fc.name === 'string' && fc.name.trim()) {
      part.functionCall = {
        ...(typeof fc.id === 'string' ? { id: fc.id.slice(0, 128) } : {}),
        name: fc.name.trim().slice(0, 64),
        args: fc.args && typeof fc.args === 'object' && !Array.isArray(fc.args)
          ? (fc.args as Record<string, unknown>)
          : {},
      };
    }
  }

  if (rec.functionResponse && typeof rec.functionResponse === 'object') {
    const fr = rec.functionResponse as Record<string, unknown>;
    if (typeof fr.name === 'string' && fr.name.trim()) {
      part.functionResponse = {
        ...(typeof fr.id === 'string' ? { id: fr.id.slice(0, 128) } : {}),
        name: fr.name.trim().slice(0, 64),
        response: fr.response && typeof fr.response === 'object' && !Array.isArray(fr.response)
          ? (fr.response as Record<string, unknown>)
          : { result: fr.response ?? null },
      };
    }
  }

  if (!part.text && !part.functionCall && !part.functionResponse) return null;
  return part;
}

export function sanitizeChatRequest(raw: unknown): {
  messages: ChatTurnInput[];
  contents: GeminiContent[];
  context: string;
  enableTools: boolean;
  error?: string;
} {
  if (!raw || typeof raw !== 'object') {
    return { messages: [], contents: [], context: '', enableTools: false, error: 'Invalid chat payload' };
  }
  const obj = raw as {
    messages?: unknown;
    contents?: unknown;
    context?: unknown;
    enableTools?: unknown;
  };
  const enableTools = obj.enableTools === true;
  const context =
    typeof obj.context === 'string' ? obj.context.trim().slice(0, MAX_CHAT_CONTEXT_BODY_CHARS) : '';

  if (Array.isArray(obj.contents) && obj.contents.length > 0) {
    const cleanedContents: GeminiContent[] = [];
    for (const item of obj.contents.slice(-MAX_CHAT_CONTENTS_TURNS)) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as { role?: unknown; parts?: unknown };
      const role = rec.role === 'model' ? 'model' : rec.role === 'user' ? 'user' : null;
      if (!role || !Array.isArray(rec.parts)) continue;
      const parts = rec.parts
        .map(sanitizeContentPart)
        .filter((p): p is GeminiContentPart => p !== null);
      if (parts.length > 0) {
        cleanedContents.push({ role, parts });
      }
    }
    if (cleanedContents.length === 0 || cleanedContents[cleanedContents.length - 1].role !== 'user') {
      return {
        messages: [],
        contents: [],
        context: '',
        enableTools,
        error: 'The latest turn in contents must be a user or tool-response turn',
      };
    }
    if (JSON.stringify(cleanedContents).length > MAX_CHAT_CONTENTS_BYTES) {
      return {
        messages: [],
        contents: [],
        context: '',
        enableTools,
        error: 'Chat payload exceeds size limit',
      };
    }
    return { messages: [], contents: cleanedContents, context, enableTools };
  }

  if (!Array.isArray(obj.messages) || obj.messages.length === 0) {
    return { messages: [], contents: [], context: '', enableTools, error: 'At least one message is required' };
  }

  const cleaned: ChatTurnInput[] = [];
  for (const item of obj.messages.slice(-MAX_CHAT_HISTORY_MESSAGES)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { role?: unknown; text?: unknown };
    const role = rec.role === 'assistant' ? 'assistant' : rec.role === 'user' ? 'user' : null;
    const text = typeof rec.text === 'string' ? rec.text.trim().slice(0, MAX_CHAT_MESSAGE_CHARS) : '';
    if (!role || !text) continue;
    cleaned.push({ role, text });
  }

  if (cleaned.length === 0 || cleaned[cleaned.length - 1].role !== 'user') {
    return {
      messages: [],
      contents: [],
      context: '',
      enableTools,
      error: 'The latest message must be a non-empty user message',
    };
  }

  const contents: GeminiContent[] = cleaned.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.text }],
  }));

  return { messages: cleaned, contents, context, enableTools };
}

export async function callGeminiTreeChat(params: {
  apiKey: string;
  messages?: ChatTurnInput[];
  contents?: GeminiContent[];
  context: string;
  enableTools?: boolean;
  model?: string;
  fetchImpl?: typeof fetch;
}): Promise<GeminiChatResult> {
  const fetchFn = params.fetchImpl || fetch;
  const preferredModel = (params.model || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  const candidateModels = [...new Set([preferredModel, ...FALLBACK_GEMINI_MODELS])];

  const systemText = params.context
    ? `${TREE_CHAT_SYSTEM_PROMPT}\n\nACTIVE ARCHIVE CONTEXT:\n${params.context}`
    : TREE_CHAT_SYSTEM_PROMPT;

  const contents: GeminiContent[] =
    params.contents && params.contents.length > 0
      ? params.contents
      : (params.messages || []).map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.text }],
        }));

  const bodyObj: Record<string, unknown> = {
    system_instruction: { parts: [{ text: systemText }] },
    contents,
    generationConfig: {
      temperature: 0.25,
      maxOutputTokens: 900,
    },
  };
  if (params.enableTools) {
    bodyObj.tools = [{ functionDeclarations: TREE_CHAT_TOOL_DECLARATIONS }];
  }
  const body = JSON.stringify(bodyObj);

  let lastError = 'Gemini request failed';
  for (const modelName of candidateModels) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`;
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': params.apiKey,
      },
      body,
    });

    if (res.status === 404 || res.status === 503) {
      lastError = `Model ${modelName} unavailable (HTTP ${res.status})`;
      continue;
    }

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) detail = errJson.error.message;
      } catch {
        // Ignore non-JSON error body
      }
      if (res.status === 429) {
        throw new Error('The chat assistant is busy right now. Please try again in a moment.');
      }
      throw new Error(`Gemini API error: ${detail}`);
    }

    const payload = (await res.json()) as {
      candidates?: Array<{ content?: GeminiContent }>;
    };
    const modelContent = payload.candidates?.[0]?.content;
    const parts = modelContent?.parts || [];

    if (params.enableTools) {
      const functionCalls: GeminiFunctionCall[] = [];
      for (const p of parts) {
        if (p.functionCall?.name) {
          functionCalls.push({
            ...(p.functionCall.id ? { id: p.functionCall.id } : {}),
            name: p.functionCall.name,
            args: p.functionCall.args && typeof p.functionCall.args === 'object' ? p.functionCall.args : {},
          });
        }
      }
      if (functionCalls.length > 0 && modelContent) {
        return {
          done: false,
          model: modelName,
          modelContent: {
            role: 'model',
            parts,
          },
          functionCalls,
        };
      }
    }

    const reply = parts
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join('')
      .trim();

    if (!reply) {
      lastError = 'Gemini returned an empty response';
      continue;
    }

    return { done: true, reply, model: modelName };
  }

  throw new Error(lastError);
}
