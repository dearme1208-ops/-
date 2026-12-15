"use client";

import { useState } from "react";
import Modal from "@/components/ui/Modal";
import type { TodoTask } from "@/lib/types";
import { isSubmitEnter } from "@/lib/keyboard";

export type BulkAddItem = { task: TodoTask; category: string; workName: string };

// 期限切れのToDoを一覧にし、チェックで選んだものを本日の作業の「予定」に入れる。
// 区分は1件ずつ直せるほか、「選んだものを同じ区分にする」でまとめて入れ替えられる。作業名はToDoの件名
export default function BulkAddToTodayDialog({
  tasks,
  defaultCategoryOf,
  alreadyAddedIds,
  subtitleOf,
  onConfirm,
  onClose,
}: {
  tasks: TodoTask[];
  /** 区分の初期値(紐づく案件の件名 → ToDoの分類 → 「ToDo」の順) */
  defaultCategoryOf: (task: TodoTask) => string;
  /** 今日すでに本日の作業へ入れてあるToDoのid(選べないようにする) */
  alreadyAddedIds: Set<string>;
  /** 行の下に小さく出す説明(期日・超過日数・親タスクなど) */
  subtitleOf?: (task: TodoTask) => string;
  onConfirm: (items: BulkAddItem[]) => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState(() =>
    tasks.map((task) => ({ task, category: defaultCategoryOf(task), workName: task.title, checked: false }))
  );
  const [allCategory, setAllCategory] = useState("");
  const selectable = rows.filter((r) => !alreadyAddedIds.has(r.task.id));
  const selected = selectable.filter((r) => r.checked);
  const allSelected = selectable.length > 0 && selected.length === selectable.length;
  const valid = selected.length > 0 && selected.every((r) => r.category.trim() && r.workName.trim());

  function setRow(id: string, patch: Partial<{ category: string; workName: string; checked: boolean }>) {
    setRows((prev) => prev.map((r) => (r.task.id === id ? { ...r, ...patch } : r)));
  }
  function setAll(checked: boolean) {
    setRows((prev) => prev.map((r) => (alreadyAddedIds.has(r.task.id) ? r : { ...r, checked })));
  }
  function applyAllCategory() {
    const c = allCategory.trim();
    if (!c) return;
    setRows((prev) => prev.map((r) => (r.checked ? { ...r, category: c } : r)));
  }

  function submit() {
    if (!valid) return;
    onConfirm(selected.map((r) => ({ task: r.task, category: r.category.trim(), workName: r.workName.trim() })));
  }

  return (
    <Modal title="期限切れのToDoを予定に入れる" onClose={onClose} size="lg">
      <div className="space-y-3" data-testid="bulk-add-today">
        <p className="caption">
          チェックしたToDoを、本日の作業の「予定」に入れます（ToDoの期日は変わりません）。区分と作業名は入れる前に直せます。
        </p>

        {rows.length === 0 ? (
          <p className="text-sm text-cream/70">期限切れのToDoはありません。</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                className="text-xs text-cream/70 hover:text-cream"
                disabled={selectable.length === 0}
                onClick={() => setAll(!allSelected)}
              >
                {allSelected ? "☑ 選択解除" : "☐ すべて選択"}
              </button>
              <span className="text-xs text-cream/50">
                選択中 {selected.length}件 / 全{rows.length}件
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                value={allCategory}
                onChange={(e) => setAllCategory(e.target.value)}
                onKeyDown={(e) => {
                  if (isSubmitEnter(e)) {
                    e.preventDefault();
                    applyAllCategory();
                  }
                }}
                placeholder="区分をまとめて入れる"
                aria-label="選んだものを同じ区分にする"
                className="min-w-0 flex-1 rounded-lg border border-cream/20 bg-ink px-3 py-1.5 text-sm text-cream"
              />
              <button
                type="button"
                className="btn-pill-outline text-xs"
                disabled={!allCategory.trim() || selected.length === 0}
                onClick={applyAllCategory}
              >
                選んだものに使う
              </button>
            </div>

            <ul className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
              {rows.map((r) => {
                const added = alreadyAddedIds.has(r.task.id);
                return (
                  <li
                    key={r.task.id}
                    className={`list-row-card grid grid-cols-[2rem_1fr] items-start gap-x-2 gap-y-1.5 rounded-lg p-2 ${added ? "opacity-50" : ""}`}
                  >
                    <input
                      type="checkbox"
                      className="mt-1.5 h-5 w-5 justify-self-center accent-[rgb(var(--accent-rgb))]"
                      checked={added ? false : r.checked}
                      disabled={added}
                      onChange={(e) => setRow(r.task.id, { checked: e.target.checked })}
                      aria-label={`「${r.task.title}」を選ぶ`}
                    />
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-sm font-semibold text-cream">{r.task.title}</span>
                        {added ? (
                          <span className="caption">今日の予定に入っています</span>
                        ) : (
                          subtitleOf && <span className="caption">{subtitleOf(r.task)}</span>
                        )}
                      </div>
                      {r.checked && !added && (
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[9rem_1fr]">
                          <input
                            value={r.category}
                            onChange={(e) => setRow(r.task.id, { category: e.target.value })}
                            placeholder="区分"
                            aria-label={`「${r.task.title}」の区分`}
                            className="min-w-0 rounded-lg border border-cream/20 bg-ink px-2 py-1 text-sm text-cream"
                          />
                          <input
                            value={r.workName}
                            onChange={(e) => setRow(r.task.id, { workName: e.target.value })}
                            placeholder="作業名"
                            aria-label={`「${r.task.title}」の作業名`}
                            className="min-w-0 rounded-lg border border-cream/20 bg-ink px-2 py-1 text-sm text-cream"
                          />
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-pill-outline text-sm" onClick={onClose}>
            やめる
          </button>
          <button type="button" className="btn-pill text-sm" disabled={!valid} onClick={submit}>
            選択した{selected.length}件を予定に入れる
          </button>
        </div>
      </div>
    </Modal>
  );
}
