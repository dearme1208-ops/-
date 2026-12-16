// 「灯りの書記」(森の新しい形)の下書き。アプリが先回りして作り、利用者がひと押しで確かめる。
// 下書きは表示のたびに今のデータから作り直す(保存しない)。確定・却下だけを記録し、
// 却下が続いた種類は出しすぎないよう控える。どの下書きも、確定するまでデータを書き換えない。

/** 記録のない時間(仮計測・空白)の割り当て案 */
export interface GapDraft {
  kind: "gap";
  /** 同じ下書きを見分けるための安定したid(例: "gap:<仮計測のid>" / "gap:<開始ms>-<終了ms>") */
  id: string;
  start: number;
  end: number;
  /** 仮計測(isProvisional)の作業から作った時はそのid。空白(作業の無い時間)の時は無し */
  provisionalTaskId?: string;
  /** 割り当て先の案。見当がつかない時は無し(利用者が選ぶ) */
  suggestion?: { category: string; name: string; masterTaskId?: string; reason: string };
}

/** 止め忘れの案: 計測中の作業が、実はもっと前に終わっていたのでは */
export interface ForgotStopDraft {
  kind: "forgotStop";
  id: string;
  taskId: string;
  taskLabel: string;
  /** 終わっていたと思われる時刻 */
  endAt: number;
  reason: string;
}

/** 朝の段取り案: 期限切れ・本日期限・催促どきのToDoから、今日の予定に入れる候補 */
export interface PlanDraft {
  kind: "plan";
  id: string;
  items: { todoId: string; title: string; category: string; reason: string }[];
  /**
   * 近く期日が来るもの(期日の近いToDoの知らせ「todo.reminderDaysBefore」日以内で、明日以降が期日のもの)。
   * 灯りの書記では起動時の「期日が近いTodo」の窓を出さないので、その代わりにここへ控えめに並べる。
   * 既定では印を付けない(入れるかは利用者が決める)
   */
  soon?: { todoId: string; title: string; category: string; reason: string }[];
}

export type AkariDraft = GapDraft | ForgotStopDraft | PlanDraft;
export type AkariDraftKind = AkariDraft["kind"];

/** 確定・却下の記録(種類ごとの回数)。却下が続く種類は出す頻度を下げる */
export interface AkariFeedback {
  accepted: Record<AkariDraftKind, number>;
  rejected: Record<AkariDraftKind, number>;
  /** 却下したidと日付(同じ日に同じ下書きを二度出さない) */
  dismissed: Record<string, string>;
}

/** 森の並べ方の設定キー。"classic"(今の森) | "akari"(灯りの書記) */
export const HOME_LAYOUT_KEY = "home.layout";
export type HomeLayout = "classic" | "akari";
