import { AUTO_EXPORT_NOTICE, type buildNowSnapshot, type DueState } from "./autoExportData";

// 人が読む一覧(スマホのドライブアプリなどで見る)。JSONと同じ中身を、読める形にしたもの
export const AUTO_LIST_FILE = "koutei-一覧.md";

type Snap = ReturnType<typeof buildNowSnapshot>;

const SECTIONS: { state: DueState; title: string }[] = [
  { state: "overdue", title: "期限超過" },
  { state: "today", title: "今日が期日" },
  { state: "soon", title: "7日以内" },
  { state: "later", title: "その先" },
  { state: "none", title: "期日なし" },
];

const STATUS_LABEL: Record<string, string> = { pending: "予定", running: "計測中", paused: "中断", done: "完了" };

function dayLabel(daysLeft: number | null): string {
  if (daysLeft === null) return "";
  if (daysLeft < 0) return `（${-daysLeft}日超過）`;
  if (daysLeft === 0) return "（今日）";
  return `（あと${daysLeft}日）`;
}

export function buildListMarkdown(snap: Snap, exportedAt: Date): string {
  const lines: string[] = [
    "# 工程表の一覧",
    "",
    `書き出し: ${exportedAt.toLocaleString("ja-JP")}`,
    "",
    `期限超過 ${snap.summary.todoOverdue} ／ 今日 ${snap.summary.todoDueToday} ／ 7日以内 ${snap.summary.todoDueWithin7Days}`,
    "",
    "## ToDo",
  ];
  const titleById = new Map(snap.openTodos.map((t) => [t.id, t.title]));
  for (const { state, title } of SECTIONS) {
    const rows = snap.openTodos.filter((t) => t.dueState === state);
    if (rows.length === 0) continue;
    lines.push("", `### ${title}（${rows.length}件）`);
    for (const t of rows) {
      const parent = t.parentTaskId ? titleById.get(t.parentTaskId) : undefined;
      const extra = [t.dueDate ? `${t.dueDate}${dayLabel(t.daysLeft)}` : "", t.customer, t.tag].filter(Boolean).join(" ・ ");
      lines.push(`- ${parent ? `${parent} ＞ ` : ""}${t.title}${extra ? ` — ${extra}` : ""}`);
    }
  }
  lines.push("", "## 案件");
  if (snap.openProjects.length === 0) lines.push("", "なし");
  for (const p of snap.openProjects) {
    lines.push(
      `- ${p.title} — ${[p.dueDate ? `${p.dueDate}${dayLabel(p.daysLeft)}` : "", p.tag, p.stageTotal ? `段階 ${p.stageDone}/${p.stageTotal}` : ""].filter(Boolean).join(" ・ ")}`
    );
  }
  lines.push("", "## 今日の作業");
  if (snap.todayTasks.length === 0) lines.push("", "なし");
  for (const t of snap.todayTasks) {
    lines.push(`- [${STATUS_LABEL[t.status] ?? t.status}] ${t.category} / ${t.name}${t.elapsedMinutes ? `（${t.elapsedMinutes}分）` : ""}`);
  }
  lines.push("", "---", AUTO_EXPORT_NOTICE, "");
  return lines.join("\n");
}
