"use client";

import { useEffect, type ReactNode } from "react";
import BoardView from "@/components/BoardView";
import { useSetting } from "@/lib/settings";
import { BOARD_ENABLED_KEY } from "@/lib/boardStore";

// ToDoタブの上に「工程表のToDo／タスクボード」の切り替えを足すだけ。工程表のToDo画面は変えない。
// 設定でオフ(既定)の間は、今までと同じ画面
export default function TodoWithBoard({ children, forceOwn }: { children: ReactNode; forceOwn: boolean }) {
  const [enabled] = useSetting(BOARD_ENABLED_KEY, "false");
  const [view, setView] = useSetting("board.todoView", "own");
  // ほかの画面から工程表のToDoを開きに来た時は、工程表の側を出す
  useEffect(() => {
    if (forceOwn) setView("own");
  }, [forceOwn, setView]);
  if (enabled !== "true") return <>{children}</>;
  const board = view === "board" && !forceOwn;
  return (
    <div className="space-y-3">
      <div className="seg" role="group" aria-label="ToDoの表示">
        <button aria-pressed={!board} onClick={() => setView("own")}>
          工程表のToDo
        </button>
        <button aria-pressed={board} onClick={() => setView("board")}>
          タスクボード
        </button>
      </div>
      {board ? <BoardView /> : children}
    </div>
  );
}
