/**
 * POST /api/admin/questions/assign-variants
 *
 * P1/P2 の割り当てを設定する。
 *
 * モード1: 手動 (manual)
 *   body: { mode: 'manual', assignments: [{ question_id, variant }] }
 *   → 指定した question_id に variant を直接セットする
 *
 * モード2: 自動カウンターバランス (auto)
 *   body: { mode: 'auto', pair_keys: string[], user_ids?: string[] }
 *   → pair_keys で指定したペア群に対し、各生徒が P1/P2 を同数になるよう
 *     割り当てた「表示すべき variant テーブル」を返す。
 *     ※ Question 自体の variant は変えない（P1/P2 の問題文は固定）。
 *       代わりに、どの生徒にどちらを見せるかの割り当て表を返す。
 *
 * 自動モードの割り当てロジック:
 *   - pair_keys = [k1, k2, k3, k4, ...] (N ペア)
 *   - 各 user に対し、ランダムに半分を P1、半分を P2 と割り当て
 *   - N が奇数の場合は端数の 1 問を各ユーザーでランダムに P1 or P2 に
 *
 * レスポンス:
 *   manual: { ok: true, updated: number }
 *   auto:   { ok: true, table: [{ user_id, pair_key, assigned_variant }] }
 */

import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/db';

export async function POST(request: NextRequest): Promise<Response> {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let body: Record<string, any>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // ── 手動モード ───────────────────────────────────────────────────────────
  if (body.mode === 'manual') {
    const assignments: { question_id: string; variant: string }[] = body.assignments ?? [];
    if (!Array.isArray(assignments) || assignments.length === 0) {
      return NextResponse.json({ error: 'assignments required' }, { status: 400 });
    }

    let updated = 0;
    for (const { question_id, variant } of assignments) {
      if (!question_id || !['P1', 'P2'].includes(variant)) continue;
      await prisma.question.update({
        where: { id: question_id },
        data: { variant },
      });
      updated++;
    }

    return NextResponse.json({ ok: true, updated });
  }

  // ── 自動カウンターバランスモード ─────────────────────────────────────────
  if (body.mode === 'auto') {
    const pairKeys: string[] = body.pair_keys ?? [];
    if (!Array.isArray(pairKeys) || pairKeys.length === 0) {
      return NextResponse.json({ error: 'pair_keys required' }, { status: 400 });
    }

    // 対象ユーザーを取得（指定なければ role=user 全員）
    let userIds: string[] = body.user_ids ?? [];
    if (userIds.length === 0) {
      const users = await prisma.user.findMany({
        where: { role: 'user' },
        select: { id: true },
      });
      userIds = users.map(u => u.id);
    }

    const N = pairKeys.length;
    const half = Math.floor(N / 2);

    // 各ユーザーへのランダム割り当て表を生成
    const table: { user_id: string; pair_key: string; assigned_variant: 'P1' | 'P2' }[] = [];

    for (const userId of userIds) {
      // pair_keys をシャッフル
      const shuffled = [...pairKeys].sort(() => Math.random() - 0.5);
      // 前 half 個を P1、次 half 個を P2
      // 端数（N 奇数）の最後の 1 個はランダム
      const p1Keys = shuffled.slice(0, half);
      const p2Keys = shuffled.slice(half, 2 * half);
      const oddKey  = N % 2 === 1 ? [shuffled[N - 1]] : [];

      for (const pk of p1Keys) table.push({ user_id: userId, pair_key: pk, assigned_variant: 'P1' });
      for (const pk of p2Keys) table.push({ user_id: userId, pair_key: pk, assigned_variant: 'P2' });
      for (const pk of oddKey) {
        table.push({ user_id: userId, pair_key: pk, assigned_variant: Math.random() < 0.5 ? 'P1' : 'P2' });
      }
    }

    // NOTE: この table は「どの問題を見せるか」の事前割り当て表。
    // 実際にどちらを表示するかは QuestionCard 側で
    // /api/questions/[id]/answer に assigned_variant として送信し記録する。
    // ここでは表を返すだけ（DB への書き込みはしない）。
    // 管理者が確認・保存したい場合は、将来的に VariantAssignment テーブルを追加可能。
    return NextResponse.json({ ok: true, table });
  }

  return NextResponse.json({ error: 'mode must be "manual" or "auto"' }, { status: 400 });
}