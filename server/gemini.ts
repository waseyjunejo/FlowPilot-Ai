import { GoogleGenAI, Type } from '@google/genai';

let cachedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.');
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export interface GeminiExecutionResult {
  text: string;
  tokensUsed: number;
  model: string;
}

export async function runGeminiTextTask(params: {
  model?: string;
  systemInstruction?: string;
  prompt: string;
}): Promise<GeminiExecutionResult> {
  const ai = getGeminiClient();
  const model = params.model === 'gemini-3.1-flash-lite' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';

  const response = await ai.models.generateContent({
    model,
    contents: params.prompt,
    config: params.systemInstruction
      ? { systemInstruction: params.systemInstruction }
      : undefined,
  });

  const text = (response.text ?? '').trim();
  const tokensUsed = response.usageMetadata?.totalTokenCount ?? Math.ceil((params.prompt.length + text.length) / 4);
  return { text, tokensUsed, model };
}

export async function runGeminiClassifyTask(params: {
  model?: string;
  systemInstruction?: string;
  prompt: string;
  categories: string[];
}): Promise<GeminiExecutionResult> {
  const ai = getGeminiClient();
  const model = params.model === 'gemini-3.1-flash-lite' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
  const categoryList = params.categories.length > 0 ? params.categories : ['sales', 'support', 'billing', 'general'];

  const response = await ai.models.generateContent({
    model,
    contents: `Classify the following input into exactly one of these categories: ${categoryList.join(', ')}.\n\nInput:\n${params.prompt}`,
    config: {
      systemInstruction: params.systemInstruction || 'You are a precise enterprise classification engine.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          category: {
            type: Type.STRING,
            description: `Must be one of: ${categoryList.join(', ')}`,
          },
          confidence: {
            type: Type.NUMBER,
            description: 'Confidence score between 0 and 1.',
          },
          rationale: {
            type: Type.STRING,
            description: 'Concise 1-sentence reason for the classification.',
          },
        },
        required: ['category', 'confidence', 'rationale'],
      },
    },
  });

  const text = (response.text ?? '{}').trim();
  const tokensUsed = response.usageMetadata?.totalTokenCount ?? Math.ceil((params.prompt.length + text.length) / 4);
  return { text, tokensUsed, model };
}
