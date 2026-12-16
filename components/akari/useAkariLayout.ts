"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { HOME_LAYOUT_KEY, type HomeLayout } from "@/lib/akari/types";

/** 設定の値から、いま「灯りの書記」の並べ方かどうか(森モードで home.layout が akari の時だけ) */
export function isAkariLayout(visualMode: string, layout: string): boolean {
  return visualMode === "home" && layout === "akari";
}

/**
 * 「灯りの書記」(森の新しい形)で並べているか。
 * 森の見た目(theme.visualMode)と並べ方(home.layout)を一つの live query でまとめて読むので、
 * loaded が true になった時点の akari は必ず保存されている値から決まる(片方だけ既定値のまま判断しない)。
 * 読み終える前は loaded: false・akari: false(今の森)。起動時に開く窓(期日の近いToDoなど)は loaded を待ってから判断する
 */
export function useAkariLayout(): { akari: boolean; loaded: boolean; layout: HomeLayout; setLayout: (v: HomeLayout) => void } {
  const row = useLiveQuery(async () => {
    const [mode, layout] = await db.settings.bulkGet(["theme.visualMode", HOME_LAYOUT_KEY]);
    return { visualMode: mode?.value ?? "off", layout: layout?.value ?? "classic" };
  }, []);
  const layout: HomeLayout = row?.layout === "akari" ? "akari" : "classic";
  return {
    akari: row ? isAkariLayout(row.visualMode, layout) : false,
    loaded: row !== undefined,
    layout,
    setLayout: (v) => {
      void db.settings.put({ key: HOME_LAYOUT_KEY, value: v });
    },
  };
}
