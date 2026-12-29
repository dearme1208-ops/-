"use client";

import { useSetting } from "@/lib/settings";
import { BOARD_ENABLED_KEY, refreshBoard } from "@/lib/boardStore";
import { BOARD_FILE } from "@/lib/boardData";

export default function BoardSettingPanel() {
  const [enabled, setEnabled] = useSetting(BOARD_ENABLED_KEY, "false");
  return (
    <div className="panel space-y-2 p-4" data-testid="board-setting">
      <h3 className="section-title font-display">タスクボードの表示</h3>
      <label className="flex items-center gap-2 text-sm text-cream">
        <input
          type="checkbox"
          className="h-4 w-4 shrink-0"
          checked={enabled === "true"}
          onChange={(e) => {
            setEnabled(String(e.target.checked));
            window.setTimeout(() => void refreshBoard(), 100);
          }}
        />
        タスクボードを表示する
      </label>
      <p className="text-xs text-cream/60">
        オンにすると、ToDoタブに「タスクボード」の切り替えが出ます。部内タスクボードの書き出し（{BOARD_FILE}）を読むだけで、工程表のToDo・件数・集計・書き出しには混ざりません。PCは連携フォルダから自動で読み直し、携帯はファイルを選んで読み込みます。社外秘のデータなので、外部には送りません。
      </p>
    </div>
  );
}
