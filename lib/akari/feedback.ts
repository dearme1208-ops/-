import { db } from "../db";
import { todayStr } from "../time";
import type { AkariDraftKind, AkariFeedback } from "./types";

// 「灯りの書記」の下書きを確定・却下した記録。設定(settings)の "akari.feedback" に JSON で置く。
// 種類ごとの回数は、却下が続く種類を控えめに出すため(lib/akari/drafts.ts isKindSuppressed)。
// dismissed は「却下した下書きのidと日付」で、同じ日に同じ下書きを二度出さないために使う
// (日付が変われば意味がないので、書き込むたびに今日以外の分は捨てる)

export const AKARI_FEEDBACK_KEY = "akari.feedback";

export const EMPTY_FEEDBACK: AkariFeedback = {
  accepted: { gap: 0, forgotStop: 0, plan: 0 },
  rejected: { gap: 0, forgotStop: 0, plan: 0 },
  dismissed: {},
};

const KINDS: AkariDraftKind[] = ["gap", "forgotStop", "plan"];

function emptyFeedback(): AkariFeedback {
  return { accepted: { ...EMPTY_FEEDBACK.accepted }, rejected: { ...EMPTY_FEEDBACK.rejected }, dismissed: {} };
}

/** 保存されていた JSON を読み取る。壊れていても空の記録として扱う */
export function parseFeedback(json: string | undefined | null): AkariFeedback {
  const out = emptyFeedback();
  if (!json) return out;
  try {
    const raw = JSON.parse(json) as Partial<AkariFeedback>;
    for (const k of KINDS) {
      const a = Number(raw?.accepted?.[k]);
      const r = Number(raw?.rejected?.[k]);
      out.accepted[k] = Number.isFinite(a) && a > 0 ? Math.floor(a) : 0;
      out.rejected[k] = Number.isFinite(r) && r > 0 ? Math.floor(r) : 0;
    }
    if (raw?.dismissed && typeof raw.dismissed === "object") {
      for (const [id, d] of Object.entries(raw.dismissed)) if (typeof d === "string") out.dismissed[id] = d;
    }
  } catch {
    // 壊れた記録は無かったことにする
  }
  return out;
}

/**
 * 確定・却下を1回分足した記録を返す(元の記録は変えない)。
 * 却下で draftId と today があれば、その下書きを今日は出さないよう dismissed に入れる。
 * today があれば、今日以外の dismissed は捨てる
 */
export function applyFeedback(
  fb: AkariFeedback,
  kind: AkariDraftKind,
  outcome: "accepted" | "rejected",
  draftId?: string,
  today?: string
): AkariFeedback {
  const next: AkariFeedback = {
    accepted: { ...fb.accepted },
    rejected: { ...fb.rejected },
    dismissed: today ? Object.fromEntries(Object.entries(fb.dismissed).filter(([, d]) => d === today)) : { ...fb.dismissed },
  };
  next[outcome][kind] = (next[outcome][kind] ?? 0) + 1;
  if (outcome === "rejected" && draftId && today) next.dismissed[draftId] = today;
  return next;
}

export async function loadFeedback(): Promise<AkariFeedback> {
  const row = await db.settings.get(AKARI_FEEDBACK_KEY);
  return parseFeedback(row?.value);
}

/** 確定・却下を記録し、記録した後の内容を返す。today を省くと端末の今日 */
export async function recordFeedback(
  kind: AkariDraftKind,
  outcome: "accepted" | "rejected",
  draftId?: string,
  today?: string
): Promise<AkariFeedback> {
  const day = today ?? todayStr();
  return db.transaction("rw", db.settings, async () => {
    const cur = parseFeedback((await db.settings.get(AKARI_FEEDBACK_KEY))?.value);
    const next = applyFeedback(cur, kind, outcome, draftId, day);
    await db.settings.put({ key: AKARI_FEEDBACK_KEY, value: JSON.stringify(next) });
    return next;
  });
}
