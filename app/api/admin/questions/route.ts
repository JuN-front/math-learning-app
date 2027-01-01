/**
 * GET  /api/admin/questions?contentId=...
 *   → { questions: [...] }  content に紐づく問題一覧（accepted_answers も含む ※管理者のみ）
 *
 * POST /api/admin/questions
 *   body.type:
 *     'practice'     … 練習問題（大問 / 小問あり）
 *     'test_set'     … 事前・事後テストのセット（グループ A/B/C の3問を一括）
 *     'variant_pair' … 事前・事後テストの P1/P2 ペア
 *     'question'     … 汎用（content_id, phase, body を直接指定）
 *
 * 解答形式 answer_mode:
 *   'staged'        C-Cモデル（事前・事後テスト専用）
 *   'direct_answer' 答えのみ（練習問題）
 *   'direct_text'   記述式（練習問題）
 *   旧画面の 'simple' は 'direct_answer' として受け付ける
 */
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/db';

/* eslint-disable @typescript-eslint/no-explicit-any */

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

function normalizeMode(mode: unknown): string {
  return mode === 'simple' ? 'direct_answer' : String(mode ?? '');
}

// pre/post は staged のみ、practice は staged 禁止
function validateMode(answer_mode: string, phase: string): string | null {
  if (!['staged', 'direct_answer', 'direct_text'].includes(answer_mode)) return 'Invalid answer_mode';
  if (phase !== 'practice' && answer_mode !== 'staged') return 'pre/post phase must use staged answer_mode';
  if (phase === 'practice' && answer_mode === 'staged') return 'practice phase cannot use staged answer_mode';
  return null;
}

const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(x => String(x).trim()).filter(Boolean) : [];

function expFields(src: any) {
  return {
    exp_understanding: src?.exp_understanding || null,
    exp_extraction: src?.exp_extraction || null,
    exp_equation: src?.exp_equation || null,
    exp_answer: src?.exp_answer || null,
    exp_check: src?.exp_check || null,
  };
}

function subQuestionCreates(subs: any): any[] {
  if (!Array.isArray(subs)) return [];
  return subs.map((s: any, i: number) => ({
    order: typeof s.order === 'number' ? s.order : i,
    body: String(s.body ?? ''),
    accepted_answers: strArr(s.accepted_answers),
    has_explanation: !!s.has_explanation,
    ...expFields(s),
  }));
}

async function nextOrder(content_id: string): Promise<number> {
  const m = await prisma.question.aggregate({ where: { content_id }, _max: { order: true } });
  return (m._max.order ?? -1) + 1;
}

// ── GET ─────────────────────────────────────────────────────────────────────
export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const contentId = request.nextUrl.searchParams.get('contentId');
  if (!contentId) return bad('contentId required');

  const questions = await prisma.question.findMany({
    where: { content_id: contentId },
    orderBy: { order: 'asc' },
    select: {
      id: true, content_id: true, order: true, phase: true, body: true,
      answer_mode: true, allow_comment: true,
      accepted_answers: true, // 管理者のみ
      allow_attachment: true, show_feedback: true, published: true,
      level: true, set_key: true, groups: true, variant: true, pair_key: true,
      has_explanation: true, has_sub_questions: true,
      exp_understanding: true, exp_extraction: true, exp_equation: true, exp_answer: true, exp_check: true,
      created_at: true, updated_at: true,
      sub_questions: {
        orderBy: { order: 'asc' },
        select: {
          id: true, order: true, body: true,
          accepted_answers: true, // 管理者のみ
          has_explanation: true,
          exp_understanding: true, exp_extraction: true, exp_equation: true, exp_answer: true, exp_check: true,
        },
      },
    },
  });
  return NextResponse.json({ questions });
}

// ── POST ────────────────────────────────────────────────────────────────────
export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let body: Record<string, any>;
  try { body = await request.json(); } catch { return bad('Invalid JSON'); }

  const type: string = body.type ?? 'question';

  // ── 練習問題 ─────────────────────────────────────────────────────────────
  if (type === 'practice') {
    const { content_id } = body;
    const qBody = String(body.body ?? '').trim();
    if (!content_id || !qBody) return bad('content_id, body required');

    const answer_mode = normalizeMode(body.answer_mode) || 'direct_answer';
    const modeError = validateMode(answer_mode, 'practice');
    if (modeError) return bad(modeError);

    const hasSub = !!body.has_sub_questions;
    const subs = hasSub ? subQuestionCreates(body.sub_questions) : [];
    if (hasSub && subs.length < 2) return bad('小問は2問以上必要です');

    const q = await prisma.question.create({
      data: {
        content_id, phase: 'practice', body: qBody, answer_mode,
        allow_comment: !!body.allow_comment,
        accepted_answers: hasSub ? [] : strArr(body.accepted_answers),
        allow_attachment: !!body.allow_attachment,
        show_feedback: !!body.show_feedback,
        published: !!body.published,
        has_sub_questions: hasSub,
        has_explanation: !hasSub && !!body.has_explanation,
        ...(hasSub ? {} : expFields(body)),
        order: await nextOrder(content_id),
        ...(subs.length ? { sub_questions: { create: subs } } : {}),
      },
    });
    return NextResponse.json({ ok: true, id: q.id });
  }

  // ── 事前・事後テストのセット（グループ A/B/C を一括） ───────────────────────
  if (type === 'test_set') {
    const { content_id, phase, questions } = body;
    if (!content_id || !phase || !Array.isArray(questions) || questions.length === 0) {
      return bad('content_id, phase, questions required');
    }
    if (phase !== 'pre' && phase !== 'post') return bad('test_set is only for pre/post phase');

    const set_key = `${content_id}_${phase}_${Date.now()}`;
    let order = await nextOrder(content_id);

    const creates = [];
    for (const item of questions) {
      const qBody = String(item.body ?? '').trim();
      if (!qBody) return bad('問題文が空の問題があります');
      const hasSub = !!item.has_sub_questions;
      const subs = hasSub ? subQuestionCreates(item.sub_questions) : [];
      if (hasSub && subs.length < 2) return bad('小問は2問以上必要です');
      creates.push(prisma.question.create({
        data: {
          content_id, phase, body: qBody,
          answer_mode: 'staged', // 事前・事後は C-C 形式で固定
          accepted_answers: hasSub ? [] : strArr(item.accepted_answers),
          allow_attachment: !!body.allow_attachment,
          show_feedback: !!body.show_feedback,
          published: false,
          level: item.level ?? null,
          set_key,
          groups: item.group ? [String(item.group)] : [],
          has_sub_questions: hasSub,
          order: order++,
          ...(subs.length ? { sub_questions: { create: subs } } : {}),
        },
      }));
    }
    const created = await prisma.$transaction(creates);
    return NextResponse.json({ ok: true, set_key, ids: created.map((c: { id: string }) => c.id) });
  }

  // ── P1/P2 ペア ──────────────────────────────────────────────────────────
  if (type === 'variant_pair') {
    const { content_id, phase, p1_body, p2_body } = body;
    if (!content_id || !phase || !p1_body || !p2_body) {
      return bad('content_id, phase, p1_body, p2_body required');
    }
    if (phase === 'practice') return bad('variant_pair is only for pre/post phase');

    const pair_key = `${content_id}_${Date.now()}`;
    const baseOrder = body.order ?? (await nextOrder(content_id));
    const shared = {
      content_id, phase, answer_mode: 'staged',
      accepted_answers: strArr(body.accepted_answers),
      show_feedback: !!body.show_feedback,
      published: !!body.published,
      level: body.level ?? null,
      set_key: body.set_key ?? null,
      groups: Array.isArray(body.groups) ? body.groups : [],
      pair_key,
      has_explanation: !!body.has_explanation,
      ...expFields(body),
    };
    const [p1, p2] = await prisma.$transaction([
      prisma.question.create({ data: { ...shared, body: p1_body, variant: 'P1', order: baseOrder } }),
      prisma.question.create({ data: { ...shared, body: p2_body, variant: 'P2', order: baseOrder + 1 } }),
    ]);
    return NextResponse.json({ ok: true, pair_key, p1: { id: p1.id }, p2: { id: p2.id } });
  }

  // ── 汎用（content_id, phase, body を直接指定） ──────────────────────────────
  const { content_id, phase } = body;
  const qBody = String(body.body ?? '').trim();
  if (!content_id || !phase || !qBody) {
    const missing = [!content_id && 'content_id', !phase && 'phase', !qBody && 'body'].filter(Boolean);
    return bad(`content_id, phase, body required（不足: ${missing.join(', ')}／受信した項目: ${Object.keys(body).join(', ')}）`);
  }
  const answer_mode = normalizeMode(body.answer_mode) || (phase === 'practice' ? 'direct_answer' : 'staged');
  const modeError = validateMode(answer_mode, phase);
  if (modeError) return bad(modeError);

  const hasSub = !!body.has_sub_questions;
  const subs = hasSub ? subQuestionCreates(body.sub_questions) : [];
  const q = await prisma.question.create({
    data: {
      content_id, phase, body: qBody, answer_mode,
      allow_comment: !!body.allow_comment,
      accepted_answers: hasSub ? [] : strArr(body.accepted_answers),
      allow_attachment: !!body.allow_attachment,
      show_feedback: !!body.show_feedback,
      published: !!body.published,
      level: body.level ?? null,
      set_key: body.set_key ?? null,
      groups: Array.isArray(body.groups) ? body.groups : [],
      variant: body.variant ?? null,
      pair_key: body.pair_key ?? null,
      has_sub_questions: hasSub,
      has_explanation: !hasSub && !!body.has_explanation,
      ...(hasSub ? {} : expFields(body)),
      order: body.order ?? (await nextOrder(content_id)),
      ...(subs.length ? { sub_questions: { create: subs } } : {}),
    },
  });
  return NextResponse.json({ ok: true, id: q.id });
}