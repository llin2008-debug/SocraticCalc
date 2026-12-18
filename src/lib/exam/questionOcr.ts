import { sendChatCompletion, type ChatMessage } from '../../services/llm';
import type { ModelConfig } from '../../types/settings';
import { DEMO_PRESET_OCR_TEXTS } from '../db/examSetRepo';

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('OCR aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('OCR aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 识别单道切题图片中的题干与 LaTeX 公式（demoMode 下不发外网直接回显预置题干）
 */
export async function extractQuestionTextFromImage(params: {
  modelConfig: ModelConfig;
  imageDataUrl: string;
  demoIndex?: number;
  signal?: AbortSignal;
}): Promise<{ text: string; isDemo: boolean }> {
  const { modelConfig, imageDataUrl, demoIndex = 0, signal } = params;

  if (modelConfig.demoMode) {
    await waitWithAbort(260, signal);
    const idx = Math.abs(demoIndex) % DEMO_PRESET_OCR_TEXTS.length;
    return {
      text: DEMO_PRESET_OCR_TEXTS[idx],
      isDemo: true
    };
  }

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        '你是数学试卷题干转录助手。请仅准确识别并转录图片中的题目文字与数学公式（行内公式用 $...$，独立公式/矩阵用 $$...$$），严禁给出任何解题思路、步骤或答案。如图片中有多个小题，请按原题号分段输出纯 Markdown/LaTeX 文本。'
    },
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: '请仅提取图片中的数学题干文本与 LaTeX 公式（不要解答）：'
        },
        {
          type: 'image_url',
          image_url: {
            url: imageDataUrl,
            detail: 'high'
          }
        }
      ]
    }
  ];

  const res = await sendChatCompletion(modelConfig, messages, {
    temperature: 0.1,
    maxTokens: 900,
    signal
  });

  const cleanText = res.content.trim();
  if (!cleanText) {
    throw new Error('模型未返回有效的题干文本，请检查图片清晰度或更换支持识图的模型。');
  }

  return {
    text: cleanText,
    isDemo: Boolean(res.isDemo)
  };
}
