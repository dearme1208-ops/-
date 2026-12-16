"use client";

import { useMemo, useState } from "react";
import { formatClock } from "@/lib/time";
import { showUndoToast } from "@/lib/toast";
import { recordFeedback } from "@/lib/akari/feedback";
import { AKARI_UNDO_REFUSED_MESSAGE, acceptForgotStop, acceptGap, acceptPlan, type AkariApplyResult } from "@/lib/akari/apply";
import type { AkariDraft, ForgotStopDraft, GapDraft, PlanDraft } from "@/lib/akari/types";
import CategoryWorkNameDialog from "@/components/sections/CategoryWorkNameDialog";
import { DraftKindIcon, LanternArt } from "./AkariArt";

// 灯りの下書き(受け皿)。アプリが先回りして作った下書きを並べ、利用者はひと押しで確かめるだけ。
// どの下書きも、ここで押すまではデータを書き換えない。確定したら「元に戻す」付きの知らせを出し、
// 確定・却下は lib/akari/feedback.ts に記録する(却下が続く種類は控えめに出すため)

/**
 * 押した下書きを画面ですぐ下げるための鍵。仮計測の空白は、確定した後も残りの時間が同じidで
 * 出直すので、始まりの時刻まで含める。段取りは一度確定したらその日は出さない(idは日ごと)
 */
function hideKey(d: AkariDraft): string {
  return d.kind === "gap" ? `${d.id}@${d.start}` : d.id;
}

function span(start: number, end: number): string {
  return `${formatClock(start)}〜${formatClock(end)}`;
}

export default function AkariDraftTray({
  drafts,
  today,
  onSplitProvisional,
  onForgotStopAccepted,
}: {
  drafts: AkariDraft[];
  today: string;
  /** 仮計測の時間を「分ける」ための、既存の仮計測カード(分割の欄つき)を開く。無ければ「分ける」は出さない */
  onSplitProvisional?: (taskId: string) => void;
  /** 止め忘れを確定できた後に呼ぶ(通常の「終了」と同じ後処理: 紐づく先の完了確認・中断した作業の再開) */
  onForgotStopAccepted?: (taskId: string) => void;
}) {
  // 押した下書きは、データの書き換えが一覧に届くのを待たずにすぐ下げる(元に戻したら戻す)
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pickingFor, setPickingFor] = useState<GapDraft | null>(null);
  const visible = useMemo(() => drafts.filter((d) => !hidden.has(hideKey(d))), [drafts, hidden]);

  function hide(id: string) {
    setHidden((prev) => new Set(prev).add(id));
  }
  function unhide(id: string) {
    setHidden((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  /** 確定: 処理 → 記録 → 元に戻す付きの知らせ。元に戻したら下書きをまた出す */
  async function accept(
    draft: AkariDraft,
    message: string | ((r: AkariApplyResult & { added?: number }) => string),
    run: () => Promise<AkariApplyResult & { added?: number }>,
    /** 案を直して確定した(「ちがう」から選んだ)時は、推測が外れたとして却下に数える(下書きは消さないのでidは渡さない) */
    corrected = false,
    /** 確定できた後の後処理(止め忘れの「終了」の後処理など) */
    after?: () => void,
  ) {
    if (busyId) return;
    setBusyId(draft.id);
    try {
      const result = await run();
      if (!result.ok) {
        // 何も書き換えていない(その間に作業が変わった等)。下書きは作り直されるので残しておく
        showUndoToast(result.message);
        return;
      }
      hide(hideKey(draft));
      after?.();
      void (corrected ? recordFeedback(draft.kind, "rejected") : recordFeedback(draft.kind, "accepted", draft.id, today)).catch(() => {});
      showUndoToast(typeof message === "function" ? message(result) : message, async () => {
        try {
          // その後に変わっていたら戻さない(新しいデータを上書きしない)
          if (await result.undo()) unhide(hideKey(draft));
          else showUndoToast(AKARI_UNDO_REFUSED_MESSAGE);
        } catch (e) {
          console.error("元に戻せませんでした", e);
        }
      });
    } catch (e) {
      console.error("下書きを確定できませんでした", e);
      showUndoToast("下書きを確定できませんでした。もう一度お試しください");
    } finally {
      setBusyId(null);
    }
  }

  /** 却下: 今日はもう出さない(記録だけ。データは何も変えない) */
  function reject(draft: AkariDraft) {
    hide(hideKey(draft));
    void recordFeedback(draft.kind, "rejected", draft.id, today).catch(() => {});
  }

  return (
    <section className="akari-tray panel" data-testid="akari-tray" aria-labelledby="akari-tray-title">
      <h2 id="akari-tray-title" className="akari-tray-head">
        <span className="akari-dot" aria-hidden="true" />
        {visible.length > 0 ? (
          <span>
            灯りの下書き <span className="num">{visible.length}</span>件 <span className="akari-tray-sub">・ 確かめるだけ</span>
          </span>
        ) : (
          <span>灯りの下書き</span>
        )}
      </h2>

      {visible.length === 0 ? (
        <div className="akari-tray-empty">
          <LanternArt />
          <p>確かめるものはありません</p>
        </div>
      ) : (
        <ul className="akari-draft-list">
          {visible.map((d) => (
            <li key={d.id} className="akari-draft" data-testid="akari-draft" data-kind={d.kind} aria-busy={busyId === d.id}>
              {d.kind === "gap" && (
                <GapCard
                  draft={d}
                  busy={busyId === d.id}
                  onAccept={() => {
                    const s = d.suggestion!;
                    return accept(d, `${span(d.start, d.end)}を「${s.name}」にしました`, () =>
                      acceptGap(d, { category: s.category, name: s.name, masterTaskId: s.masterTaskId }),
                    );
                  }}
                  onPick={() => setPickingFor(d)}
                  onSplit={d.provisionalTaskId && onSplitProvisional ? () => onSplitProvisional(d.provisionalTaskId!) : undefined}
                  onReject={() => reject(d)}
                />
              )}
              {d.kind === "forgotStop" && (
                <ForgotStopCard
                  draft={d}
                  busy={busyId === d.id}
                  onAccept={() =>
                    accept(
                      d,
                      `「${d.taskLabel}」を${formatClock(d.endAt)}で終了しました`,
                      () => acceptForgotStop(d),
                      false,
                      onForgotStopAccepted ? () => onForgotStopAccepted(d.taskId) : undefined,
                    )
                  }
                  onReject={() => reject(d)}
                />
              )}
              {d.kind === "plan" && (
                <PlanCard
                  draft={d}
                  busy={busyId === d.id}
                  onAccept={(items) =>
                    accept(
                      d,
                      (r) => `${r.added ?? items.length}件を今日の予定に入れました`,
                      () => acceptPlan(items, today),
                    )
                  }
                  onReject={() => reject(d)}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      {pickingFor && (
        <CategoryWorkNameDialog
          title={`${span(pickingFor.start, pickingFor.end)} の作業を選ぶ`}
          confirmLabel="この作業にする"
          initialMode="master"
          defaultCategory={pickingFor.suggestion?.category}
          onConfirm={(category, name) => {
            const d = pickingFor;
            setPickingFor(null);
            void accept(d, `${span(d.start, d.end)}を「${name}」にしました`, () => acceptGap(d, { category, name }), !!d.suggestion);
          }}
          onClose={() => setPickingFor(null)}
        />
      )}
    </section>
  );
}

function DraftHead({ kind, children }: { kind: AkariDraft["kind"]; children: React.ReactNode }) {
  return (
    <div className="akari-draft-head">
      <DraftKindIcon kind={kind} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function GapCard({
  draft,
  busy,
  onAccept,
  onPick,
  onSplit,
  onReject,
}: {
  draft: GapDraft;
  busy: boolean;
  onAccept: () => void;
  onPick: () => void;
  onSplit?: () => void;
  onReject: () => void;
}) {
  const s = draft.suggestion;
  const what = draft.provisionalTaskId ? "仮計測の時間" : "記録のない時間";
  return (
    <>
      <DraftHead kind="gap">
        <p className="akari-draft-text">
          <span className="num">{span(draft.start, draft.end)}</span>（{what}）は
          {s ? (
            <>
              <br />
              <b className="akari-em">{s.name}</b>
              <span className="akari-cat">（{s.category}）</span>では？
            </>
          ) : (
            <>何をしていましたか？</>
          )}
        </p>
        {s?.reason && <p className="akari-reason">{s.reason}</p>}
      </DraftHead>
      <div className="akari-actions">
        {s ? (
          <>
            <button className="akari-btn akari-btn-main" onClick={onAccept} disabled={busy}>
              そのとおり
            </button>
            <button className="akari-btn" onClick={onPick} disabled={busy}>
              ちがう
            </button>
          </>
        ) : (
          <button className="akari-btn akari-btn-main" onClick={onPick} disabled={busy}>
            作業を選ぶ
          </button>
        )}
        {onSplit && (
          <button className="akari-btn" onClick={onSplit} disabled={busy}>
            分ける
          </button>
        )}
        <button className="akari-btn akari-btn-quiet" onClick={onReject} disabled={busy}>
          このままにする
        </button>
      </div>
    </>
  );
}

function ForgotStopCard({
  draft,
  busy,
  onAccept,
  onReject,
}: {
  draft: ForgotStopDraft;
  busy: boolean;
  onAccept: () => void;
  onReject: () => void;
}) {
  return (
    <>
      <DraftHead kind="forgotStop">
        <p className="akari-draft-text">
          <b className="akari-em">{draft.taskLabel}</b> は<br />
          <span className="num">{formatClock(draft.endAt)}</span> ごろに終わっていたのでは？
        </p>
        {draft.reason && <p className="akari-reason">{draft.reason}</p>}
      </DraftHead>
      <div className="akari-actions">
        <button className="akari-btn akari-btn-main" onClick={onAccept} disabled={busy}>
          そのとおり（{formatClock(draft.endAt)}で終了）
        </button>
        <button className="akari-btn" onClick={onReject} disabled={busy}>
          まだ続けている
        </button>
      </div>
    </>
  );
}

function PlanCard({
  draft,
  busy,
  onAccept,
  onReject,
}: {
  draft: PlanDraft;
  busy: boolean;
  onAccept: (items: PlanDraft["items"]) => void;
  onReject: () => void;
}) {
  // 段取りの候補は既定ですべて入れる。外したものだけを覚える(下書きが作り直されて増えた分は入れる側で出る)。
  // 「近く期日が来るもの」は既定では入れない。印を付けたものだけを覚える
  const [unchecked, setUnchecked] = useState<Set<string>>(() => new Set());
  const [soonChecked, setSoonChecked] = useState<Set<string>>(() => new Set());
  const soon = draft.soon ?? [];
  const chosen = [...draft.items.filter((i) => !unchecked.has(i.todoId)), ...soon.filter((i) => soonChecked.has(i.todoId))];
  const total = draft.items.length + soon.length;
  function toggleIn(setter: typeof setUnchecked, id: string) {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const row = (item: PlanDraft["items"][number], checked: boolean, onToggle: () => void) => (
    <li key={item.todoId}>
      <label className="akari-plan-row">
        <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`「${item.title}」を今日の予定に入れる`} />
        <span className="min-w-0 flex-1">
          <span className="akari-plan-title">{item.title}</span>
          <span className="akari-plan-meta">
            <span className="akari-cat">{item.category}</span>
            {item.reason && <span> ・ {item.reason}</span>}
          </span>
        </span>
      </label>
    </li>
  );
  return (
    <>
      <DraftHead kind="plan">
        <p className="akari-draft-text">
          {draft.items.length > 0 ? "今日の段取りの案です。入れるものに印を付けてください" : "近く期日が来るToDoがあります。今日入れるものがあれば印を付けてください"}
        </p>
      </DraftHead>
      {draft.items.length > 0 && (
        <ul className="akari-plan-list">{draft.items.map((item) => row(item, !unchecked.has(item.todoId), () => toggleIn(setUnchecked, item.todoId)))}</ul>
      )}
      {soon.length > 0 && (
        <>
          <p className="akari-reason" id={`akari-soon-${draft.id}`}>
            近く期日が来るもの
          </p>
          <ul className="akari-plan-list" aria-labelledby={`akari-soon-${draft.id}`} data-testid="akari-plan-soon">
            {soon.map((item) => row(item, soonChecked.has(item.todoId), () => toggleIn(setSoonChecked, item.todoId)))}
          </ul>
        </>
      )}
      <div className="akari-actions">
        <button className="akari-btn akari-btn-main" onClick={() => onAccept(chosen)} disabled={busy || chosen.length === 0}>
          今日の予定に入れる{chosen.length !== total && chosen.length > 0 ? `（${chosen.length}件）` : ""}
        </button>
        <button className="akari-btn akari-btn-quiet" onClick={onReject} disabled={busy}>
          今日は入れない
        </button>
      </div>
    </>
  );
}
