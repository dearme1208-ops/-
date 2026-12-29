"use client";

import BoardSettingPanel from "@/components/BoardSettingPanel";
import AutoExportPanel from "@/components/AutoExportPanel";

// 「AI連携」タブ。フォルダへの書き出しと、指示ファイルの取り込みの設定をまとめる
export default function LinkSection() {
  return (
    <div className="space-y-4">
      <div className="panel space-y-2 p-4">
        <h3 className="section-title font-display">始め方</h3>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-cream/80">
          <li>下の「書き出し先のフォルダを選ぶ」で、専用のフォルダ（Google ドライブの中など）を選びます。</li>
          <li>ClaudeやGeminiに、そのフォルダの仕様書（koutei-仕様書.md）を読んでもらいます。</li>
          <li>AIが置いた指示ファイルは、アプリを開いている間に自動で取り込みます。</li>
        </ol>
      </div>
      <AutoExportPanel />
      <BoardSettingPanel />
    </div>
  );
}
