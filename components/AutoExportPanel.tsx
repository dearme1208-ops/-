"use client";

import {
  chooseExportFolder,
  exportAutoNow,
  forgetExportFolder,
  restoreExportPermission,
  setAutoExportPaused,
  useAutoExport,
} from "@/lib/autoExport";
import { AUTO_EXPORT_ALL_FILE, AUTO_EXPORT_NOW_FILE } from "@/lib/autoExportData";
import { AUTO_LIST_FILE } from "@/lib/autoExportList";
import { AUTO_SPEC_FILE } from "@/lib/autoExportSpec";
import { checkInbox, IMPORT_ENABLED_KEY, IMPORT_LAST_KEY } from "@/lib/autoImport";
import { useSetting } from "@/lib/settings";
import { confirmDialog } from "@/components/ui/ConfirmDialog";

function statusText(s: ReturnType<typeof useAutoExport>): string {
  const when = s.lastAt ? new Date(s.lastAt).toLocaleString("ja-JP") : "まだ書き出していません";
  switch (s.status) {
    case "off":
      return "オフ";
    case "on":
      return `オン（前回の書き出し: ${when}）`;
    case "paused":
      return "一時停止中（自動では書き出しません）";
    case "needsPermission":
      return "許可が切れました。「許可して再開」を押してください";
    case "error":
      return `失敗（${s.error}）`;
    default:
      return "";
  }
}

// 設定の「自動書き出し」。別のブラウザや、そこにいるClaudeが、同じフォルダのファイルを読むだけで
// 最新のデータを見られるようにする。クラウドには送らない
export default function AutoExportPanel() {
  const s = useAutoExport();
  const [importStr, setImportOn] = useSetting(IMPORT_ENABLED_KEY, "true");
  const [lastStr] = useSetting(IMPORT_LAST_KEY, "");
  const importOn = importStr !== "false";
  const [at, applied, failed] = lastStr.split("|");
  const last = at ? `${new Date(Number(at)).toLocaleString("ja-JP")}（反映${applied}件・失敗${failed}件）` : "";
  if (s.status === "unsupported") {
    return (
      <div className="panel space-y-2 p-4" data-testid="auto-export">
        <h3 className="section-title font-display">自動書き出し</h3>
        <p className="text-sm text-cream/60">このブラウザは対応していません（Chrome・Edgeで使えます）。</p>
      </div>
    );
  }
  const hasFolder = s.status !== "off";
  return (
    <div className="panel space-y-3 p-4" data-testid="auto-export">
      <h3 className="section-title font-display">自動書き出し</h3>
      <p className="text-xs text-cream/60">
        選んだフォルダに、データを保存するたび（4秒まとめて）最新の内容を書き出します。別のブラウザや、そこにいるClaudeが、同じフォルダの
        <code className="mx-1">{AUTO_EXPORT_NOW_FILE}</code>（いま動いているデータ）、<code className="mx-1">{AUTO_LIST_FILE}</code>（人が読む一覧）、<code className="mx-1">{AUTO_EXPORT_ALL_FILE}</code>（全データ）を読むだけで、最新を見られます。クラウドには送りません。
      </p>
      <p className="text-sm text-cream" data-testid="auto-export-status">
        状態: {statusText(s)}
      </p>
      {hasFolder && <p className="text-xs text-cream/60">書き出し先: {s.folderName}</p>}
      <div className="space-y-1 rounded-lg border border-cream/15 p-3">
        <label className="flex items-center gap-2 text-sm text-cream">
          <input
            type="checkbox"
            className="h-4 w-4 shrink-0"
            checked={importOn}
            onChange={(e) => {
              setImportOn(e.target.checked ? "true" : "false");
              if (e.target.checked) window.setTimeout(() => void checkInbox(true), 100);
            }}
          />
          指示ファイル（koutei-inbox*.json）を自動で取り込む
        </label>
        <p className="text-xs text-cream/60">
          同じフォルダに指示ファイルを置くと、アプリを開いている間（起動時・画面に戻った時・約1分おき）に、ToDo・案件の追加・変更・完了を承認なしで反映します。削除はしません。取り込み直後の通知の「元に戻す」で取り消せます。書き方はフォルダの仕様書（{AUTO_SPEC_FILE}）にあります。
        </p>
        {last && <p className="text-xs text-cream/60" data-testid="auto-import-last">前回の取り込み: {last}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-pill text-xs" onClick={() => void chooseExportFolder()}>
          {hasFolder ? "フォルダを選び直す" : "書き出し先のフォルダを選ぶ"}
        </button>
        {s.status === "needsPermission" && (
          <button className="btn-pill text-xs" onClick={() => void restoreExportPermission()}>
            許可して再開
          </button>
        )}
        {hasFolder && s.status !== "needsPermission" && (
          <button className="btn-pill-outline text-xs" onClick={() => void setAutoExportPaused(s.status !== "paused")}>
            {s.status === "paused" ? "オンにする" : "オフにする（一時停止）"}
          </button>
        )}
        {hasFolder && s.status !== "needsPermission" && (
          <button className="btn-pill-outline text-xs" disabled={s.busy} onClick={() => void exportAutoNow()}>
            今すぐ書き出す
          </button>
        )}
        {hasFolder && (
          <button
            className="btn-pill-outline text-xs"
            onClick={async () => {
              if (
                await confirmDialog({
                  title: "フォルダの設定を消しますか？",
                  body: "書き出し先の設定を消して、自動書き出しをやめます。すでに書き出したファイルはフォルダに残ります。",
                  okLabel: "設定を消す",
                  danger: true,
                })
              ) {
                await forgetExportFolder();
              }
            }}
          >
            フォルダの設定を消す
          </button>
        )}
      </div>
      <ul className="list-disc space-y-0.5 pl-5 text-xs text-cream/60">
        <li>自動で書き出すブラウザは1つに決めてください（2つのブラウザで同じフォルダを選ぶと、上書きし合います）。</li>
        <li>書き出したファイルは社外秘です。社外やクラウドへ送らないでください。</li>
      </ul>
    </div>
  );
}
