import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { isAnswerCorrect } from '@/lib/mathExpr';

// 異常に長い入力を弾く（数式の解析は別途 200 文字まで）
const MAX_ANSWER_LEN = 2000;

// POST /api/questions/[id]/answer
// Body (staged / pre・post):
//   { understanding, extraction, equation, answer, check?, started_at?, assigned_variant? }
// Body (direct_answer / direct_text / practice):
//   { answer, comment?, started_at? }
// Body (sub-question):
//   { sub_question_id, understanding?, ..., answer, check?, started_at? }
//
// 正誤判定は isAnswerCorrect（lib/mathExpr.ts）：
//   全角半角・上付き文字・LaTeX などを正規化し、文字列一致 → 数式としての同値 の順に判定する。
// SECURITY: accepted_answers は絶対にクライアントに送らない（判定はこのファイル内で完結させる）
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<Response> {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: questionId } = await context.params;
  const userId = session.user.id;

  const question = await prisma.question.findUnique({
    where: { id: questionId },
    select: {
      id: true,
      phase: true,
      answer_mode: true,
      accepted_answers: true,
      allow_comment: true,
      has_sub_questions: true,
      show_feedback: true,
      published: true,
      has_explanation: true,
      exp_understanding: true,
      exp_extraction: true,
      exp_equation: true,
      exp_answer: true,
      exp_check: true,
      variant: true,
    },
  });

  if (!question) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!question.published && session.user.role !== 'admin') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let body: Record<string, any>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const answer = String(body.answer ?? '').trim();
  if (!answer) return NextResponse.json({ error: 'Answer required' }, { status: 400 });
  if (answer.length > MAX_ANSWER_LEN) {
    return NextResponse.json({ error: 'Answer too long' }, { status: 400 });
  }

  // ── Sub-question answer ────────────────────────────────────────────────────
  if (body.sub_question_id) {
    const subQ = await prisma.subQuestion.findUnique({
      where: { id: String(body.sub_question_id) },
      select: {
        id: true,
        accepted_answers: true,
        has_explanation: true,
        exp_understanding: true,
        exp_extraction: true,
        exp_equation: true,
        exp_answer: true,
        exp_check: true,
      },
    });
    if (!subQ) return NextResponse.json({ error: 'SubQuestion not found' }, { status: 404 });

    const is_correct = isAnswerCorrect(answer, subQ.accepted_answers);

    const prevWrong = await prisma.subQuestionResponse.count({
      where: { user_id: userId, sub_question_id: subQ.id, is_correct: false },
    });
    const prevAttempts = await prisma.subQuestionResponse.count({
      where: { user_id: userId, sub_question_id: subQ.id },
    });

    await prisma.subQuestionResponse.create({
      data: {
        user_id: userId,
        sub_question_id: subQ.id,
        attempt: prevAttempts + 1,
        group: session.user.group ?? null,
        understanding: body.understanding ?? null,
        extraction: body.extraction ?? null,
        equation: body.equation ?? null,
        answer,
        check: body.check ?? null,
        is_correct,
        started_at: body.started_at ? new Date(body.started_at) : null,
      },
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const resp: Record<string, any> = { is_correct };
    if (is_correct && subQ.has_explanation) {
      resp.explanation = {
        exp_understanding: subQ.exp_understanding,
        exp_extraction: subQ.exp_extraction,
        exp_equation: subQ.exp_equation,
        exp_answer: subQ.exp_answer,
        exp_check: subQ.exp_check,
      };
    } else if (!is_correct && prevWrong + 1 >= 3 && subQ.has_explanation) {
      resp.explanation_unlocked = true;
    }
    return NextResponse.json(resp);
  }

  // ── Main question answer ───────────────────────────────────────────────────
  const is_correct = question.accepted_answers.length > 0
    ? isAnswerCorrect(answer, question.accepted_answers)
    : true; // direct_text（記述式）で accepted_answers が空の場合は記録のみ

  const prevWrong = await prisma.questionResponse.count({
    where: { user_id: userId, question_id: questionId, is_correct: false },
  });
  const prevAttempts = await prisma.questionResponse.count({
    where: { user_id: userId, question_id: questionId },
  });

  // assigned_variant: practice は常に null
  // pre/post は client の値を question.variant で検証してフォールバック
  let assigned_variant: string | null = null;
  if (question.phase !== 'practice' && question.variant) {
    const clientVariant = body.assigned_variant ?? null;
    assigned_variant =
      clientVariant === question.variant ? clientVariant : question.variant;
  }

  // comment: allow_comment が true のときのみ保存
  const comment = question.allow_comment ? (body.comment ?? null) : null;

  // staged (C-Cモデル) のときのみ各段階フィールドを保存
  const isStagedMode = question.answer_mode === 'staged';

  await prisma.questionResponse.create({
    data: {
      user_id: userId,
      question_id: questionId,
      attempt: prevAttempts + 1,
      group: session.user.group ?? null,
      assigned_variant,
      understanding: isStagedMode ? (body.understanding ?? null) : null,
      extraction:    isStagedMode ? (body.extraction ?? null)    : null,
      equation:      isStagedMode ? (body.equation ?? null)      : null,
      answer,
      check:         isStagedMode ? (body.check ?? null)         : null,
      comment,
      is_correct,
      started_at: body.started_at ? new Date(body.started_at) : null,
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const resp: Record<string, any> = { is_correct };

  // 解説は staged (pre/post) のみ返す。practice は正誤のみ
  if (isStagedMode) {
    if (is_correct && question.has_explanation) {
      resp.explanation = {
        exp_understanding: question.exp_understanding,
        exp_extraction:    question.exp_extraction,
        exp_equation:      question.exp_equation,
        exp_answer:        question.exp_answer,
        exp_check:         question.exp_check,
      };
    } else if (!is_correct && prevWrong + 1 >= 3 && question.has_explanation) {
      resp.explanation_unlocked = true;
    }
  }

  // direct_text（記述式）は正誤判定しない旨をクライアントに伝える
  if (question.answer_mode === 'direct_text') {
    resp.is_correct = null; // null = 判定なし（記述式）
  }

  return NextResponse.json(resp);
}