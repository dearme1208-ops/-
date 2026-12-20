"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, uid } from "@/lib/db";
import { useHomeFilteredMasterTasks } from "@/lib/homeMode";
import { findOrCreateMasterTask, normalizeMasterKey } from "@/lib/master";
import { useSetting } from "@/lib/settings";
import { computeRemainingEstimatedSeconds } from "@/lib/tasks";
import { formatClock, formatHms, parseHmsToSeconds, shiftDateStr } from "@/lib/time";
import { pickUsualMasters } from "@/lib/usualTasks";
import type { DailyTask, MasterTask } from "@/lib/types";
import type { DailyTaskLinks } from "@/lib/workContext";
import Modal from "@/components/ui/Modal";
import { IconLabel } from "@/components/ui/Icon";
import MasterTaskPicker from "@/components/sections/MasterTaskPicker";
import VoiceInputButton from "@/components/ui/VoiceInputButton";
import { useWorkContext } from "@/lib/useWorkContext";

// 作業の追加画面の作り。設定でどれを使うか選べる。
//  tabs   … マスタ/自由入力をタブで切り替える(従来どおり)
//  menu   … 最初に「どこから追加するか」を選び、その先が専用の画面になる
//  single … マスタの一覧も自由入力も1枚に載せる
// どの作り方でも、追加そのものの扱い(予定の有無・残り想定時間の繰り越し・
// 仮計測との衝突・自由入力時のマスタ作成)は共通の処理を通る
export type AddTaskStyle = "tabs" | "menu" | "single";

export function normalizeAddTaskStyle(value: string): AddTaskStyle {
  return value === "menu" || value === "single" ? value : "tabs";
}

// 本日中に完了した業務を選ぶ欄。1件を選ぶと「続きから/新しく」の選択が伴うため、
// その判断は呼び出し元(本日タブ)のonSelectCompletedに委ねる
function CompletedTaskList({ tasks, onSelect }: { tasks: DailyTask[]; onSelect: (task: DailyTask) => void }) {
  const workCtx = useWorkContext();
  if (tasks.length === 0) {
    return <p className="text-xs text-cream/50">本日完了した業務はまだありません。</p>;
  }
  return (
    <div className="space-y-1.5">
      {tasks.map((t) => (
        <button
          key={t.id}
          onClick={() => onSelect(t)}
          className="flex w-full items-center gap-2 rounded-lg border border-cream/15 bg-ink px-2.5 py-2 text-left hover:bg-ink/60"
        >
          <span className="text-cream/60">✅</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[10px] text-cream/45">{t.category}</span>
            <span className="block truncate text-xs font-bold text-cream/85">{workCtx.label(t)}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

// 見込み時間のチェックと手段の入力をまとめた折りたたみ。どちらも任意で、毎回は使わないため、
// 開いた直後の画面では閉じておき、読む量を「何を追加するか」だけに絞る。
// すでに値が入っている時(画面を行き来して戻ってきた時など)は、入れた内容が隠れないよう開いて出す
function ExtrasFold({
  setPlan,
  onSetPlan,
  method,
  onMethod,
  methodSuggestions,
  children,
}: {
  setPlan: boolean;
  onSetPlan: (v: boolean) => void;
  method: string;
  onMethod: (v: string) => void;
  methodSuggestions?: string[];
  /** 見込みをチェックした時に出す想定時間の入力欄(自由入力のときだけ渡す) */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(() => setPlan || method.trim() !== "");
  return (
    <div className="mt-2">
      <button
        type="button"
        className="-mx-1 rounded px-1 py-1 text-xs text-cream/60 hover:text-cream"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? "▲" : "▼"} 見込み時間・手段
      </button>
      {open && (
        <div className="mt-2 space-y-3" data-testid="add-task-extras">
          <label className="flex items-center gap-1.5 text-xs text-cream/60">
            <input
              type="checkbox"
              checked={setPlan}
              onChange={(e) => onSetPlan(e.target.checked)}
              className="h-4 w-4 shrink-0 rounded border-cream/30 bg-ink accent-cream"
            />
            かかる時間の見込みを入れる（任意）
          </label>
          {children}
          <div>
            <label className="mb-1 block text-xs text-cream/60">手段（任意）</label>
            <input
              list="add-task-method-suggestions"
              placeholder="例: Excel、マクロ、クエリ、Claude"
              value={method}
              onChange={(e) => onMethod(e.target.value)}
              className="w-full rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
            />
            {methodSuggestions && methodSuggestions.length > 0 && (
              <datalist id="add-task-method-suggestions">
                {methodSuggestions.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function AddTaskDialog({
  date,
  provisionalRunning,
  lastStopTime,
  doneTasks,
  methodSuggestions,
  onRequestConflictStart,
  onAdded,
  onSelectCompleted,
  onClose,
  gateStart,
  templateWeekdayLabel,
  onGenerateFromTemplate,
}: {
  /** 曜日のテンプレートから今日の作業をまとめて作る(作業を1つずつ足す代わりに) */
  templateWeekdayLabel?: string;
  onGenerateFromTemplate?: () => void;
  /** すぐ開始する時に挟む確認(1日の最初の開始なら体調を聞く)。本日の作業のほかの開始操作と揃える */
  gateStart?: (action: () => Promise<void>) => Promise<void>;
  date: string;
  provisionalRunning: boolean;
  lastStopTime?: number | null;
  // 本日中に完了した業務（重複はまとめ済み）。「完了した業務から選ぶ」に使う
  doneTasks: DailyTask[];
  // 過去に使われた手段の候補(頻度順)。入力欄のdatalistに使う
  methodSuggestions?: string[];
  onRequestConflictStart: (
    category: string,
    name: string,
    estimatedSeconds: number,
    masterTaskId: string | undefined,
    links?: DailyTaskLinks & Pick<DailyTask, "hasPlan">
  ) => void;
  // 実際に追加できた時に、その作業が実行中("running")・未着手("pending")のどちらとして
  // 追加されたかを渡す(未計測との競合で呼び出し元に処理を委ねた場合は呼ばれない。
  // その場合はrequestStartNew側で別途「実行中」への切り替えが行われる)
  onAdded?: (status: "running" | "pending") => void;
  // 完了済みの業務を選んだ場合は「続きから/新しく」の選択が必要になるため、
  // このダイアログでは完結させず呼び出し元に委ねる(呼び出し元がこのダイアログを閉じる)
  onSelectCompleted: (task: DailyTask) => void;
  onClose: () => void;
}) {
  const [styleStr] = useSetting("today.addTaskStyle", "tabs");
  const style = normalizeAddTaskStyle(styleStr);

  const [mode, setMode] = useState<"master" | "free" | "done">("master");
  // 作業マスタがまだ1件も無い(使い始めたばかり)なら、選ぶものが無い「登録済みの作業から選ぶ」ではなく
  // 「自由入力」で開く。マスタの件数を読み終えた最初の1回だけ切り替え、以降は手動の選択を尊重する
  const masterCount = useLiveQuery(() => db.masterTasks.count(), []);
  const initialModeResolved = useRef(false);
  useEffect(() => {
    if (initialModeResolved.current || masterCount === undefined) return;
    initialModeResolved.current = true;
    if (masterCount === 0) setMode("free");
  }, [masterCount]);
  // メニュー型のときに今どの画面にいるか
  const [pane, setPane] = useState<"menu" | "master" | "favorite" | "free" | "done">("menu");
  const [selectedMaster, setSelectedMaster] = useState<MasterTask | null>(null);
  const [category, setCategory] = useState("");
  const [name, setName] = useState("");
  const [estimate, setEstimate] = useState("00:10:00");
  // どんな手段(Excel/マクロ/クエリ/Claude等)で行うか。任意で、マスタ選択・自由入力どちらの
  // 追加方法でも共通して設定できる(insertTaskに渡すDailyTask.methodになる)
  const [method, setMethod] = useState("");
  // 登録時点では実際の所要時間が読めないことが多いため、既定では見込み(予定)を入れない
  // （目安に近い「予測」はマスタの平均値から別途ガントチャートに自動表示される）。
  // 「かかる時間の見込みを入れる」をチェックした場合のみ、この作業に見込みを設定する
  const [setPlan, setSetPlan] = useState(false);
  // 🌟持ち越し。未操作(null)の間は、選んだ作業マスタの設定に従う。その日に終わらなければ翌日にも入る
  const [carryOverChoice, setCarryOverChoice] = useState<boolean | null>(null);

  // お気に入りはメニュー型でしか使わないので、それ以外のときは引きに行かない
  const favoritesRaw = useLiveQuery<MasterTask[]>(
    () =>
      style === "menu"
        ? db.masterTasks.filter((m) => !!m.isFavorite && !m.archived).toArray()
        : Promise.resolve([] as MasterTask[]),
    [style]
  );
  const favorites = useHomeFilteredMasterTasks(favoritesRaw);

  // 自由入力の候補。既存の業務区分と、選んだ区分(無ければ全体)の作業名を出し、表記の揺れによる重複登録を防ぐ
  const allMastersRaw = useLiveQuery(() => db.masterTasks.toArray(), []);
  const allMasters = useHomeFilteredMasterTasks(allMastersRaw);
  // 「いつもの」: 今の時間帯・平日/休日によくやる作業を、追加画面の一番上に出す(lib/usualTasks.ts)
  const recentRecords = useLiveQuery(() => db.records.where("date").aboveOrEqual(shiftDateStr(date, -60)).toArray(), [date]);
  const runningMasterIds = useLiveQuery(
    async () => new Set((await db.dailyTasks.where("date").equals(date).toArray()).filter((t) => t.status === "running").map((t) => t.masterTaskId ?? "")),
    [date]
  );
  const usualMasters = useMemo(
    () => pickUsualMasters(recentRecords ?? [], allMasters ?? [], new Date(), { exclude: runningMasterIds ?? new Set() }),
    [recentRecords, allMasters, runningMasterIds]
  );
  // 曜日のテンプレートからまとめて作る入口。1つずつ足すのではなく1日分を並べたい時のため、一番上に置く
  const templateRow = onGenerateFromTemplate ? (
    <button
      className="mb-3 flex w-full items-center justify-between gap-2 rounded-lg border border-cream/20 px-3 py-2 text-left text-sm hover:bg-cream/5"
      onClick={onGenerateFromTemplate}
    >
      <span className="text-cream">
        <IconLabel text={`📋 ${templateWeekdayLabel ?? "曜日"}のテンプレートから今日の作業を作る`} />
      </span>
      <span className="shrink-0 text-xs text-cream/45">まとめて ›</span>
    </button>
  ) : null;
  const usualRow = usualMasters.length > 0 && (
    <div className="mb-3" data-testid="usual-tasks">
      <p className="mb-1 text-[11px] text-cream/50">いつもこの時間にやっている作業（押すとすぐ開始）</p>
      <div className="flex flex-wrap gap-1.5">
        {usualMasters.map((m) => (
          <button key={m.id} className="btn-pill px-3 py-1.5 text-xs" onClick={() => submitMasterTask(m, Date.now())}>
            ▶ {m.name}
            <span className="ml-1 text-[10px] font-normal opacity-70">{m.category}</span>
          </button>
        ))}
      </div>
    </div>
  );
  const categoryOptions = useMemo(
    () => [...new Set((allMasters ?? []).filter((m) => !m.archived).map((m) => m.category))].sort((a, b) => a.localeCompare(b, "ja")),
    [allMasters]
  );
  const nameOptions = useMemo(() => {
    const cat = normalizeMasterKey(category);
    return [...new Set((allMasters ?? []).filter((m) => !m.archived && (!cat || normalizeMasterKey(m.category) === cat)).map((m) => m.name))].sort((a, b) =>
      a.localeCompare(b, "ja")
    );
  }, [allMasters, category]);
  // 同じ作業名(表記の違いを除く)が別の区分にある時は知らせる(例: 睡眠/静養 と 休憩/静養)
  const sameNameElsewhere = useMemo(() => {
    const nm = normalizeMasterKey(name);
    const cat = normalizeMasterKey(category);
    if (!nm) return [];
    return (allMasters ?? []).filter((m) => !m.archived && normalizeMasterKey(m.name) === nm && normalizeMasterKey(m.category) !== cat).slice(0, 4);
  }, [allMasters, name, category]);

  async function insertTask(
    taskCategory: string,
    taskName: string,
    estimatedSeconds: number,
    masterTaskId: string | undefined,
    startAt: number | undefined,
    hasPlan: boolean,
    masterCarryOver?: boolean
  ) {
    // 未計測(仮計測)が既に計測中の状態ですぐ開始しようとした場合、二重計測になって
    // しまうため、ここでは追加せず、呼び出し元（本日タブ）に判断を委ねる
    if (startAt !== undefined && provisionalRunning) {
      // 入力した手段・見積もりの有無も引き継ぐ(以前は仮計測との確認を挟むと手段が消えていた)
      onRequestConflictStart(taskCategory, taskName, hasPlan ? estimatedSeconds : 0, masterTaskId, {
        ...(method.trim() ? { method: method.trim() } : {}),
        hasPlan,
      });
      onClose();
      return;
    }
    const add = async () => {
    const count = (await db.dailyTasks.where("date").equals(date).toArray()).length;
    const task: DailyTask = {
      id: uid(),
      date,
      order: count,
      masterTaskId,
      category: taskCategory,
      name: taskName,
      estimatedSeconds: hasPlan ? estimatedSeconds : 0,
      hasPlan,
      status: startAt !== undefined ? "running" : "pending",
      segments: startAt !== undefined ? [{ start: startAt }] : [],
      accumulatedMs: 0,
      startedAt: startAt,
      isSpontaneous: true,
      method: method.trim() || undefined,
      ...((carryOverChoice ?? masterCarryOver) ? { carryOver: true } : {}),
    };
    await db.dailyTasks.add(task);
    onAdded?.(startAt !== undefined ? "running" : "pending");
    };
    onClose();
    if (startAt !== undefined && gateStart) await gateStart(add);
    else await add();
  }

  async function submitMasterTask(master: MasterTask, startAt: number | undefined) {
    // 同日中に同じ大項目・詳細作業名の作業が既にあれば、残りの想定時間を繰り越す
    const estimatedSeconds = setPlan
      ? await computeRemainingEstimatedSeconds(date, master.category, master.name, master.estimatedSeconds)
      : 0;
    await insertTask(master.category, master.name, estimatedSeconds, master.id, startAt, setPlan, master.carryOver);
  }

  async function submitMaster(startAt: number | undefined) {
    if (!selectedMaster) return;
    await submitMasterTask(selectedMaster, startAt);
  }

  async function submitFreeform(startAt: number | undefined) {
    if (!category.trim() || !name.trim()) return;
    const estimatedSeconds = setPlan ? parseHmsToSeconds(estimate) : 0;
    const master = await findOrCreateMasterTask(category, name, estimatedSeconds);
    await insertTask(category.trim(), name.trim(), estimatedSeconds, master.id, startAt, setPlan, master.carryOver);
  }

  // 「予定に入れるだけ / (前の作業の終了時刻)から開始 / 今から始める」の3つ。
  // どの作り方でも同じ選択肢を出したいので、ここにまとめている
  function Actions({
    submit,
    disabled,
    stacked,
  }: {
    submit: (startAt: number | undefined) => void;
    disabled?: boolean;
    /** 縦積みにする(1枚型・メニュー型のように横幅が足りない場面向け) */
    stacked?: boolean;
  }) {
    const wide = stacked ? " w-full" : "";
    const start = (
      <button key="start" className={`btn-pill text-sm${wide}`} onClick={() => submit(Date.now())} disabled={disabled}>
        今から始める
      </button>
    );
    // 前の作業を止めた時刻が今とほとんど同じ(使い始めでまだ何も止めていない等)なら、
    // 「すぐ開始」と区別がつかず紛らわしいので出さない
    const fromLastStop = lastStopTime != null && Date.now() - lastStopTime >= 60_000 && (
      <button
        key="from"
        className={`btn-pill-outline text-sm${wide}`}
        onClick={() => submit(lastStopTime)}
        disabled={disabled}
        title="前の作業が終了/一時停止した時刻から、この作業が始まっていたことにします"
      >
        {formatClock(lastStopTime)}から開始
      </button>
    );
    const addOnly = (
      <button key="only" className={`btn-pill-outline text-sm${wide}`} onClick={() => submit(undefined)} disabled={disabled}>
        予定に入れるだけ
      </button>
    );
    // 横並びのときは右端が主ボタンになる従来の並び、縦積みのときは上から主ボタンの順にする
    return (
      <div className={`mt-4 flex gap-2 ${stacked ? "flex-col" : "flex-wrap justify-end"}`}>
        {stacked ? [start, fromLastStop, addOnly] : [addOnly, fromLastStop, start]}
      </div>
    );
  }

  const estimateField = setPlan && (
    <div>
      <label className="mb-1 block text-xs text-cream/60">想定時間（予定）</label>
      <input
        placeholder="hh:mm:ss"
        value={estimate}
        onChange={(e) => setEstimate(e.target.value)}
        className="w-full rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
      />
    </div>
  );

  const freeFields = (
    <div className="space-y-2">
      <div>
        <label className="mb-1 block text-xs text-cream/60">区分</label>
        <input
          placeholder="例: 資料作成"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          list="add-task-categories"
          className="w-full rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
        />
        <datalist id="add-task-categories">
          {categoryOptions.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </div>
      <div>
        <label className="mb-1 block text-xs text-cream/60">詳細作業名</label>
        <div className="flex items-center gap-2">
          <input
            placeholder="例: 見積書の作成"
            value={name}
            onChange={(e) => setName(e.target.value)}
            list="add-task-names"
            className="w-full rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
          />
          <datalist id="add-task-names">
            {nameOptions.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <VoiceInputButton onResult={(text) => setName((v) => (v ? `${v} ${text}` : text))} />
        </div>
      </div>
      {sameNameElsewhere.length > 0 && (
        <div className="rounded-lg border border-cream/20 p-2 text-xs text-cream/75" data-testid="same-name-hint">
          <p>同じ作業名が、別の区分で登録されています。同じ作業なら、こちらを選ぶと集計が分かれません。</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {sameNameElsewhere.map((m) => (
              <button key={m.id} type="button" className="btn-pill-outline px-2.5 py-1 text-xs" onClick={() => setCategory(m.category)}>
                {m.category} / {m.name} を使う
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  // 見込み時間と手段は毎回は入れないので、1つの折りたたみにまとめて選ぶ画面の下に置く。
  // 3つの作り方(メニュー型・1枚型・タブ型)で同じものを出す
  useEffect(() => setCarryOverChoice(null), [selectedMaster?.id]);
  const carryOverOn = carryOverChoice ?? selectedMaster?.carryOver ?? false;
  const extras = (withEstimate: boolean) => (
    <>
    <label className="mt-2 flex items-center gap-1.5 text-xs text-cream/70" data-testid="add-task-carryover">
      <input
        type="checkbox"
        checked={carryOverOn}
        onChange={(e) => setCarryOverChoice(e.target.checked)}
        className="h-4 w-4 shrink-0 rounded border-cream/30 bg-ink accent-cream"
      />
      🌟 持ち越す（その日に終わらなければ翌日にも入れる）
    </label>
    <ExtrasFold
      setPlan={setPlan}
      onSetPlan={setSetPlan}
      method={method}
      onMethod={setMethod}
      methodSuggestions={methodSuggestions}
    >
      {withEstimate && estimateField}
    </ExtrasFold>
    </>
  );

  // ------------------------------------------------------------
  // メニュー型
  // ------------------------------------------------------------
  if (style === "menu") {
    return (
      <Modal title="作業を追加" onClose={onClose}>
        {templateRow}
        {usualRow}
        {pane === "menu" && (
          <div className="space-y-2">
            <p className="text-xs text-cream/50">どこから追加しますか</p>
            <button className="btn-pill w-full text-sm" onClick={() => setPane("master")}>
              作業マスタから選ぶ
            </button>
            <button className="btn-pill w-full text-sm" onClick={() => setPane("favorite")}>
              お気に入りから選ぶ
            </button>
            {doneTasks.length > 0 && (
              <button className="btn-pill w-full text-sm" onClick={() => setPane("done")}>
                ✅ 完了した業務から選ぶ
              </button>
            )}
            <button className="btn-pill w-full text-sm" onClick={() => setPane("free")}>
              自由入力する
            </button>
            <button className="btn-pill-outline w-full text-sm" onClick={onClose}>
              閉じる
            </button>
          </div>
        )}

        {pane === "master" && (
          <div>
            <MasterTaskPicker selectedId={selectedMaster?.id} onSelect={setSelectedMaster} />
            {extras(false)}
            <Actions submit={submitMaster} disabled={!selectedMaster} stacked />
            <button className="btn-pill-outline mt-2 w-full text-sm" onClick={() => setPane("menu")}>
              戻る
            </button>
          </div>
        )}

        {pane === "favorite" && (
          <div>
            <div className="space-y-1.5">
              {favorites === undefined ? null : favorites.length === 0 ? (
                <p className="text-xs text-cream/50">お気に入りに登録された作業はまだありません。</p>
              ) : (
                favorites.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setSelectedMaster(m)}
                    className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left ${
                      selectedMaster?.id === m.id ? "border-cream bg-cream/10" : "border-cream/15 bg-ink"
                    }`}
                  >
                    <span className="text-alert">★</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[10px] text-cream/45">{m.category}</span>
                      <span className="block truncate text-xs font-bold text-cream/85">{m.name}</span>
                    </span>
                    <span className="shrink-0 text-[10px] tabular-nums text-cream/40">{formatHms(m.estimatedSeconds)}</span>
                  </button>
                ))
              )}
            </div>
            {extras(false)}
            <Actions submit={submitMaster} disabled={!selectedMaster} stacked />
            <button className="btn-pill-outline mt-2 w-full text-sm" onClick={() => setPane("menu")}>
              戻る
            </button>
          </div>
        )}

        {pane === "done" && (
          <div>
            <p className="mb-2 text-xs text-cream/50">
              選ぶと「続きから開始/新しく開始」を選べます。
            </p>
            <CompletedTaskList tasks={doneTasks} onSelect={onSelectCompleted} />
            <button className="btn-pill-outline mt-2 w-full text-sm" onClick={() => setPane("menu")}>
              戻る
            </button>
          </div>
        )}

        {pane === "free" && (
          <div>
            {freeFields}
            {extras(true)}
            <Actions submit={submitFreeform} disabled={!category.trim() || !name.trim()} stacked />
            <button className="btn-pill-outline mt-2 w-full text-sm" onClick={() => setPane("menu")}>
              戻る
            </button>
          </div>
        )}
      </Modal>
    );
  }

  // ------------------------------------------------------------
  // 1枚型
  // ------------------------------------------------------------
  if (style === "single") {
    return (
      <Modal title="作業を追加" onClose={onClose}>
        {templateRow}
        {usualRow}
        <MasterTaskPicker selectedId={selectedMaster?.id} onSelect={setSelectedMaster} />
        {extras(false)}
        <Actions submit={submitMaster} disabled={!selectedMaster} stacked />
        <div className="mt-4 space-y-2 border-t border-cream/10 pt-3">
          <p className="text-xs text-cream/50">マスタに無い作業は、ここに直接書いて追加できます</p>
          <div className="flex gap-1.5">
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="区分"
              className="min-w-0 flex-1 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-xs text-cream"
            />
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="詳細作業名"
              className="min-w-0 flex-1 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-xs text-cream"
            />
            <button
              className="btn-pill-outline shrink-0 text-xs"
              disabled={!category.trim() || !name.trim()}
              onClick={() => submitFreeform(undefined)}
              title="この内容で追加します（計測は始めません）"
            >
              追加
            </button>
          </div>
          {estimateField}
        </div>
        {doneTasks.length > 0 && (
          <div className="mt-4 space-y-2 border-t border-cream/10 pt-3">
            <p className="text-xs text-cream/50">✅ 本日すでに完了した業務から選んで再開することもできます</p>
            <CompletedTaskList tasks={doneTasks} onSelect={onSelectCompleted} />
          </div>
        )}
      </Modal>
    );
  }

  // ------------------------------------------------------------
  // タブ型(従来)
  // ------------------------------------------------------------
  return (
    <Modal title="作業を追加" onClose={onClose}>
        {templateRow}
        {usualRow}
      {/* 切り替えは同じ幅の升に1行ずつ収める(長い文言が2行に割れて高さがばらついていた)。
          「自由入力」はe2eが完全一致で押すので文言を変えない */}
      <div
        className={`mb-3 grid gap-2 ${doneTasks.length > 0 ? "grid-cols-3" : "grid-cols-2"} [&>button]:whitespace-nowrap [&>button]:px-2 [&>button]:text-[11px] [&>button]:leading-tight`}
      >
        <button
          className={mode === "master" ? "btn-pill" : "btn-pill-outline"}
          onClick={() => setMode("master")}
          title="登録済みの作業から選ぶ"
        >
          登録済みから
        </button>
        <button
          className={mode === "free" ? "btn-pill" : "btn-pill-outline"}
          onClick={() => setMode("free")}
        >
          自由入力
        </button>
        {doneTasks.length > 0 && (
          <button
            className={mode === "done" ? "btn-pill" : "btn-pill-outline"}
            onClick={() => setMode("done")}
            title="本日すでに完了した業務から選ぶ"
          >
            <IconLabel text="✅ 完了済みから" />
          </button>
        )}
      </div>

      {mode === "master" ? (
        <div className="space-y-2">
          <MasterTaskPicker selectedId={selectedMaster?.id} onSelect={setSelectedMaster} />
          {extras(false)}
          <Actions submit={submitMaster} disabled={!selectedMaster} />
        </div>
      ) : mode === "free" ? (
        <div className="space-y-2">
          {freeFields}
          {extras(true)}
          <Actions submit={submitFreeform} disabled={!category.trim() || !name.trim()} />
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-cream/50">選ぶと「続きから開始/新しく開始」を選べます。</p>
          <CompletedTaskList tasks={doneTasks} onSelect={onSelectCompleted} />
        </div>
      )}
    </Modal>
  );
}
