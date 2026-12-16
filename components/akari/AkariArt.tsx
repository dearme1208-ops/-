// 「灯りの書記」の小さな線画(提灯・下書きの印)。色は CSS の currentColor と
// 森の琥珀(--forest-amber-rgb)から取るので、ここでは形だけを描く

/** 下書きが無い時に出す、小さな提灯の線画 */
export function LanternArt({ size = 56 }: { size?: number }) {
  return (
    <svg className="akari-lantern" width={size} height={size} viewBox="0 0 56 56" aria-hidden="true">
      <circle className="akari-lantern-glow" cx="28" cy="31" r="22" />
      <path d="M28 4v6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" opacity=".6" />
      <path d="M22 10h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" opacity=".7" />
      <rect x="17" y="13" width="22" height="30" rx="7" className="akari-lantern-body" />
      <rect x="21.5" y="18" width="13" height="20" rx="4" className="akari-lantern-light" />
      <path d="M22 46h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" opacity=".7" />
    </svg>
  );
}

/** 下書きの種類ごとの小さな印(空白の時間=時計、止め忘れ=止まる印、段取り=一覧) */
export function DraftKindIcon({ kind }: { kind: "gap" | "forgotStop" | "plan" }) {
  return (
    <svg className="akari-kind-icon" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      {kind === "gap" && (
        <>
          <circle cx="9" cy="9" r="7.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M9 4.8V9l3 1.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </>
      )}
      {kind === "forgotStop" && (
        <>
          <circle cx="9" cy="9" r="7.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <rect x="6.2" y="6.2" width="5.6" height="5.6" rx="1" fill="currentColor" />
        </>
      )}
      {kind === "plan" && (
        <>
          <rect x="2.5" y="2.5" width="13" height="13" rx="2.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M5.5 7l1.4 1.4L9.5 5.8M5.5 12h7M11 7.5h1.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}
