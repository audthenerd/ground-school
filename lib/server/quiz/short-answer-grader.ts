/**
 * LLM grading for one short-answer quiz item.
 *
 * Shared by `/api/quiz-grade` and the server-side quiz submission, so both
 * use the same prompt and score parsing. Each route resolves the model itself
 * (`resolveModelFromRequest(req, body, 'quiz-grade')`), so model authorization
 * stays at the route, where the authorization coverage test finds it.
 */
import { callLLM } from '@/lib/ai/llm';
import { withGenerationSystemPrompt } from '@/lib/ground-school/generation-system-prompt';
import { refreshGenerationSystemPromptCache } from '@/lib/server/prompt-settings';
import type { ResolvedModel } from '@/lib/server/resolve-model';

export interface ShortAnswerGradeInput {
  readonly question: string;
  readonly userAnswer: string;
  readonly points: number;
  readonly commentPrompt?: string;
  readonly language?: string;
}

export interface ShortAnswerGrade {
  /** Integer from 0 to `points`. */
  readonly score: number;
  readonly comment: string;
}

/**
 * Grade one short answer with an already-resolved quiz-grade model.
 * Throws when the model call fails; callers decide the fallback. An
 * unparseable model reply is scored at half marks.
 */
export async function gradeShortAnswerWithModel(
  resolved: Pick<ResolvedModel, 'model' | 'thinkingConfig' | 'serverManaged'>,
  input: ShortAnswerGradeInput,
): Promise<ShortAnswerGrade> {
  const { question, userAnswer, points, commentPrompt, language } = input;
  const { model: languageModel, thinkingConfig, serverManaged } = resolved;

  const isZh = language === 'zh-CN';
  await refreshGenerationSystemPromptCache();

  const systemPrompt = withGenerationSystemPrompt(
    isZh
      ? `你是一位专业的教育评估专家，正在为正式测验题目评分并给出反馈。
说明为什么正确选项正确，以及所选干扰项为何有吸引力；错误是信息，不是失败。
必须以如下 JSON 格式回复（不要包含其他内容）：
{"score": <0到${points}的整数>, "comment": "<一两句说明对错原因的评语>"}`
      : `You are a professional educational assessor grading a quiz assessment item.
Explain why the correct answer is correct, and why a chosen distractor was attractive. An error is information, not a failure — no praise inflation, no admonishment.
You must reply in the following JSON format only (no other content):
{"score": <integer from 0 to ${points}>, "comment": "<one or two sentences naming what was wrong or right and why>"}`,
  );

  const userPrompt = isZh
    ? `题目：${question}
满分：${points}分
${commentPrompt ? `评分要点：${commentPrompt}\n` : ''}学生答案：${userAnswer}`
    : `Question: ${question}
Full marks: ${points} points
${commentPrompt ? `Grading guidance: ${commentPrompt}\n` : ''}Student answer: ${userAnswer}`;

  const result = await callLLM(
    {
      model: languageModel,
      system: systemPrompt,
      prompt: userPrompt,
    },
    'quiz-grade',
    undefined,
    thinkingConfig,
    { serverManaged },
  );

  const text = result.text.trim();
  try {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON found');
    const parsed = JSON.parse(jsonMatch[0]);
    return {
      score: Math.max(0, Math.min(points, Math.round(Number(parsed.score)))),
      comment: String(parsed.comment || ''),
    };
  } catch {
    return {
      score: Math.round(points * 0.5),
      comment: isZh
        ? '已作答，请参考标准答案。'
        : 'Answer received. Please refer to the standard answer.',
    };
  }
}
