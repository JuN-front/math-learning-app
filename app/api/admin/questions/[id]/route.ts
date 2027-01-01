/**
 * PATCH  /api/admin/questions/[id]  … 問題の編集・公開切り替え（送った項目だけ更新）
 * DELETE /api/admin/questions/[id]  … 問題の削除（回答データも削除される）
 *
 * 編集できる項目:
 *   published, body, answer_mode, allow_attachment, show_feedback, allow_comment,
 *   accepted_answers, has_explanation, exp_understanding/extraction/equation/answer/check,
 *   sub_questions（id ありは更新、id なしは追加、送られなかったものは削除）
 * 編集できない項目: phase, content_id, has_sub_questions（大問⇔小問の切り替え）, level, groups, set_key
 *
 * 回答が1件でもある小問は、削除できない（回答データが消えるため）。
 */
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/db';

/* eslint-disable @typescript-eslint/no-explicit-any */

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(x => String(x).trim()).filter(Boolean) : [];

const orNull = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v : '';
  return s.trim() ? s : null;
};

function validateMode(answer_mode: string, phase: string): string | null {
  if (!['staged', 'direct_answer', 'direct_text'].includes(answer_mode)) return 'Invalid answer_mode';
  if (phase !== 'practice' && answer_mode !== 'staged') return 'pre/post phase must use staged answer_mode';
  if (phase === 'practice' && answer_mode === 'staged') return 'practice phase cannot use staged answer_mode';
  return null;
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<Response> {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== 'admin') return bad('Forbidden', 403);

  const { id } = await context.params;
  let body: Record<string, any>;
  try { body = await request.json(); } catch { return bad('Invalid JSON'); }

  const existing = await prisma.question.findUnique({
    where: { id },
    select: { id: true, phase: true, has_sub_questions: true, answer_mode: true },
  });
  if (!existing) return bad('Not found', 404);

  // ── 問題本体の更新内容 ────────────────────────────────────────────────────
  const data: Record<string, unknown> = {};

  if (typeof body.published === 'boolean') data.published = body.published;
  if (typeof body.allow_attachment === 'boolean') data.allow_attachment = body.allow_attachment;
  if (typeof body.show_feedback === 'boolean') data.show_feedback = body.show_feedback;
  if (typeof body.allow_comment === 'boolean') data.allow_comment = body.allow_comment;

  if (typeof body.body === 'string') {
    if (!body.body.trim()) return bad('問題文が空です');
    data.body = body.body.trim();
  }

  if (typeof body.answer_mode === 'string') {
    const mode = body.answer_mode === 'simple' ? 'direct_answer' : body.answer_mode;
    const err = validateMode(mode, existing.phase);
    if (err) return bad(err);
    data.answer_mode = mode;
  }

  const finalMode = (data.answer_mode as string | undefined) ?? existing.answer_mode;

  if (body.accepted_answers !== undefined) {
    if (existing.has_sub_questions) return bad('小問がある問題の正解は、小問ごとに設定してください');
    const answers = strArr(body.accepted_answers);
    // 答えのみの練習問題は、正解が必要（記述式・事前事後は空でもよい）
    if (existing.phase === 'practice' && finalMode === 'direct_answer' && answers.length === 0) {
      return bad('正解を入力してください');
    }
    data.accepted_answers = answers;
  }

  if (!existing.has_sub_questions) {
    if (typeof body.has_explanation === 'boolean') data.has_explanation = body.has_explanation;
    for (const k of ['exp_understanding', 'exp_extraction', 'exp_equation', 'exp_answer', 'exp_check']) {
      if (body[k] !== undefined) data[k] = orNull(body[k]);
    }
  }

  // ── 小問の更新（追加・更新・削除） ─────────────────────────────────────────
  const ops: any[] = [];
  if (body.sub_questions !== undefined) {
    if (!existing.has_sub_questions) return bad('この問題は小問なしです');
    if (!Array.isArray(body.sub_questions) || body.sub_questions.length < 2) return bad('小問は2問以上必要です');

    const current = await prisma.subQuestion.findMany({ where: { question_id: id }, select: { id: true } });
    const currentIds = new Set<string>(current.map((c: { id: string }) => c.id));

    const incoming = body.sub_questions.map((s: any, i: number) => ({
      id: typeof s.id === 'string' && s.id ? s.id : null,
      order: i,
      body: String(s.body ?? '').trim(),
      accepted_answers: strArr(s.accepted_answers),
      has_explanation: !!s.has_explanation,
      exp_understanding: orNull(s.exp_understanding),
      exp_extraction: orNull(s.exp_extraction),
      exp_equation: orNull(s.exp_equation),
      exp_answer: orNull(s.exp_answer),
      exp_check: orNull(s.exp_check),
    }));

    for (let i = 0; i < incoming.length; i++) {
      if (!incoming[i].body) return bad(`小問(${i + 1})の問題文が空です`);
      if (incoming[i].id && !currentIds.has(incoming[i].id)) return bad('存在しない小問が指定されました');
    }

    const keep = new Set<string>(incoming.filter((s: any) => s.id).map((s: any) => s.id));
    const removed = [...currentIds].filter(x => !keep.has(x));
    if (removed.length > 0) {
      const n = await prisma.subQuestionResponse.count({ where: { sub_question_id: { in: removed } } });
      if (n > 0) return bad('回答がある小問は削除できません（回答データが消えてしまうため）', 409);
      ops.push(prisma.subQuestion.deleteMany({ where: { id: { in: removed } } }));
    }
    for (const s of incoming) {
      const { id: sid, ...fields } = s;
      if (sid) ops.push(prisma.subQuestion.update({ where: { id: sid }, data: fields }));
      else ops.push(prisma.subQuestion.create({ data: { ...fields, question_id: id } }));
    }
  }

  if (Object.keys(data).length === 0 && ops.length === 0) return bad('更新する項目がありません');

  const [question] = await prisma.$transaction([
    prisma.question.update({ where: { id }, data }),
    ...ops,
  ]);
  return NextResponse.json({ ok: true, question });
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<Response> {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== 'admin') return bad('Forbidden', 403);

  const { id } = await context.params;
  await prisma.question.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}