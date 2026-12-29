"use client";

import { useEffect } from "react";
import { initAutoExport } from "@/lib/autoExport";
import { startBoardSync } from "@/lib/boardStore";
import { startAutoImport } from "@/lib/autoImport";
import { startMailStats } from "@/lib/mailStatsSync";

// 自動書き出しの起動(前回選んだフォルダの復元と、許可の確認)。画面は出さない
export default function AutoExportInit() {
  useEffect(() => {
    void initAutoExport().then(() => {
      startAutoImport();
      startBoardSync();
      startMailStats();
    });
  }, []);
  return null;
}
