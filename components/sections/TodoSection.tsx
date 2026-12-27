"use client";

import { csvLines, parseCsvLine, readTextFile } from "@/lib/csv";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  useDraggable,
  useDroppable,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy, useSortable, arrayMove } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { db, uid } from "@/lib/db";
import {
  canBeParent,
  completeTodoTask,
  computeDateOrderedPosition,
  DEFAULT_TAG_PRESETS,
  effectiveDueDate,
  effectiveTag,
  fillRecurrenceDefaults,
  findParentCandidates,
  normalizeUrl,
  parseParentPrefix,
  parsePresetList,
  setTodoArchived,
  setTodoParent,
  todoTrashLabel,
  trashTodos,
  undoTodoChanges,
  upsertTodoFromCsv,
  type TodoChange,
} from "@/lib/todo";
import { deleteFromTrash, isTrashItemGone, TRASH_ALREADY_RESTORED_MESSAGE } from "@/lib/trash";
import { isImeComposing, isSubmitEnter } from "@/lib/keyboard";
import ParentTaskPicker from "@/components/sections/todo/ParentTaskPicker";
import { todoPostpones, todoWaitingInfo } from "@/lib/waiting";
import { useWaitingSettings } from "@/lib/waitingSettings";
import { todoTasksToCsv, todoCsvTemplate, parseTodoCsv } from "@/lib/todoCsv";
import { downloadTextFile } from "@/lib/report";
import { useSetting } from "@/lib/settings";
import { useToday } from "@/lib/useToday";
import { parseCompose } from "@/lib/claudeCompose";
import { cardOverrunClass, emphasisTextClass, overrunLabel, useVisualMode } from "@/lib/theme";
import {
  daysBetweenDateStrs,
  todayStr,
  formatDateJp,
  formatDateTimeJp,
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
  shiftDateStr,
} from "@/lib/time";
import { addTodosToToday, undoAddTodosToToday } from "@/lib/todoToday";
import { foafNumberOf } from "@/lib/hayarigami";
import { wordsFor as hayarigamiWordsFor } from "@/lib/hayarigamiWords";
import SceneCanvas from "@/components/hayarigami/SceneCanvas";
import { buildScoutBoard, scoutGradeOf } from "@/lib/powerpro";
import { itemWeight } from "@/lib/mountain";
import { powerproWordsFor } from "@/lib/powerproWords";
import { DraftBoard, RankEmblem, ScoutBust } from "@/components/powerpro/PowerproCanvas";
import { rankCssColor } from "@/lib/powerproArt";
import { attachMailFile, openMailAttachment, readFileAsDataUrl, type MailAttachmentFields } from "@/lib/mailImport";
import type { DailyTask, MemoNote, ProjectItem, RecurrenceRule, RecurrenceType, TodoList, TodoTask } from "@/lib/types";
import { RECURRENCE_TYPE_LABELS, WEEKDAY_JP, ORDINAL_LABELS } from "@/lib/types";
import { DEFAULT_MEMO_NOTE_COLOR, estimateChecklistNoteHeight, estimateTextNoteHeight } from "@/lib/memo";
import { placeTodoOnBoard, removeTodoFromBoard } from "@/lib/boardPlacement";
import Modal from "@/components/ui/Modal";
import DueDateLoadWarning from "@/components/ui/DueDateLoadWarning";
import WeeklyReviewModal from "@/components/WeeklyReviewModal";
import TodoCalendarView from "@/components/sections/TodoCalendarView";
import CategoryWorkNameDialog from "@/components/sections/CategoryWorkNameDialog";
import GuideImportDialog from "@/components/sections/GuideImportDialog";
import type { TreeNode, TreeNodeBadge } from "@/components/ui/TreeView";
import PedigreeTable from "@/components/ui/PedigreeTable";
import { showUndoToast } from "@/lib/toast";
import { addTrialSample } from "@/lib/trialSample";
import { completeTodosWithUndo, completeTodoWithUndo, completeTodoWithUndoToast } from "@/lib/progressActions";
import { countOverdueExceptRecurring, groupOverdueTodos, HOLD_TAG, OVERDUE_GROUP_LABELS, type OverdueGroupKey } from "@/lib/overdueGroups";
import { deleteProjectCascade } from "@/lib/projects";
import BottomTabBar, { type TabBarStyle } from "@/components/ui/BottomTabBar";
import { useRunningTaskStrip } from "@/lib/runningStrip";
import ProgressSyncModal from "@/components/ProgressSyncModal";
import { DueTerrainPanel, WaitingHourglassPanel } from "@/components/viz/PlanningViz";
import Icon, { IconLabel } from "@/components/ui/Icon";
import EmptyArt from "@/components/ui/EmptyArt";

const DEFAULT_LIST_TITLE = "タスク";
const CUSTOM_TAG_VALUE = "__custom__";
const NO_TAG_VALUE = "";
const CUSTOM_CATEGORY_VALUE = "__custom__";
const NO_CATEGORY_VALUE = "";
const CUSTOM_CUSTOMER_VALUE = "__custom__";
const NO_CUSTOMER_VALUE = "";
const KANBAN_UNSET = "__unset__";

const DEFAULT_PX_PER_DAY = 28;
const MIN_PX_PER_DAY = 0.3;
const MAX_PX_PER_DAY = 80;
const ROW_H = 40;
const MIN_LABEL_SPACING_PX = 50;

type ViewKey = "myday" | "important" | "planned" | "overdue" | "waiting" | `list:${string}`;
const DISPLAY_MODES = ["list", "gantt", "calendar", "kanban", "tree"] as const;
type DisplayMode = (typeof DISPLAY_MODES)[number];
const FIXED_VIEWS = ["myday", "important", "planned", "overdue", "waiting"];
function isViewKey(v: string): v is ViewKey {
  return FIXED_VIEWS.includes(v) || (v.startsWith("list:") && v.length > 5);
}

// リスト内の並び替え。「手動」はドラッグ&ドロップで決めたorder順、それ以外は
// 選んだ項目でその都度並べ替える(手動の並び順自体は保持され、いつでも「手動」に戻せる)
type TodoSortMode = "manual" | "category" | "title" | "customer" | "dueDate" | "important" | "status";

// タスク1件分の「島」。一覧全体が既にpanelで囲まれているため、島にpanelをそのまま使うと
// 背景と同じ色になって境目が見えない。cream側へ一段持ち上げて、囲いの中でも浮いて見せる
const TASK_ISLAND_CLASS = "todo-island rounded-2xl border border-cream/20 bg-cream/[0.05] p-3 shadow-panel";

type TodoLook = "classic" | "calm" | "title";

// 見た目の試し比べ。同じデータのまま、その場で切り替えて見比べる(どれにするか決まったら外す)
function TodoLookSwitch({ look, onChange, empty }: { look: TodoLook; onChange: (v: string) => void; empty: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="todo-look-switch">
      <span className="text-xs text-cream/60">見た目の試し</span>
      <div className="seg">
        {(
          [
            ["classic", "今のまま"],
            ["calm", "案A 色を整える"],
            ["title", "案B 件名を先に"],
          ] as const
        ).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={look === key} onClick={() => onChange(key)}>
            {label}
          </button>
        ))}
      </div>
      {empty && (
        <button className="btn-pill-outline text-xs" onClick={() => void addTrialSample().then(() => window.location.reload())}>
          見本のデータを入れる
        </button>
      )}
    </div>
  );
}

// 完了を押した時、丸に印が付いて行が静かに消えてから実際に完了にする(見た目の案A・案Bだけ)。
// 確認の窓が開いて完了にならなかった時は、すぐ元の姿に戻る
function useLeavingComplete(onComplete: () => void, enabled: boolean): { leaving: boolean; complete: () => void } {
  const [leaving, setLeaving] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  function complete() {
    if (!enabled || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return onComplete();
    if (leaving) return;
    setLeaving(true);
    timers.current = [window.setTimeout(onComplete, 320), window.setTimeout(() => setLeaving(false), 700)];
  }
  return { leaving, complete };
}

function CheckMark() {
  return (
    <svg className="todo-check-mark h-3.5 w-3.5" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
      <path d="M4.5 10.5l3.5 3.5 7.5-8" />
    </svg>
  );
}

// 一覧のサブタスク行の「⋯」と、サブタスクの塊の末尾の「+ サブタスク」から行う操作
interface SubtaskActions {
  open: (sub: TodoTask) => void;
  changeParent: (sub: TodoTask) => void;
  promote: (sub: TodoTask) => void;
  remove: (sub: TodoTask) => void;
  add: (parent: TodoTask, title: string) => Promise<void>;
}

const TODO_SORT_MODE_LABELS: Record<TodoSortMode, string> = {
  manual: "手動(ドラッグ&ドロップ)",
  category: "分類名順",
  title: "タスク名順",
  customer: "客先名順",
  dueDate: "期日順",
  important: "重要度順",
  status: "対応状況順",
};

// 日本語のロケール比較。空欄は常に末尾に回す
function compareJaOrBlankLast(a: string | undefined, b: string | undefined): number {
  const av = a?.trim() || null;
  const bv = b?.trim() || null;
  if (av === bv) return 0;
  if (av === null) return 1;
  if (bv === null) return -1;
  return av.localeCompare(bv, "ja");
}

// 対応状況(tag)は設定タブで並び替え可能なプリセット(社内確認中→客先確認中→…)を持つため、
// 名前順ではなくそのプリセットの並び順で比較する。プリセットに無いカスタム値は末尾側(名前順)、
// 未設定は常に最後
function compareStatusTag(a: string | undefined, b: string | undefined, statusOrder: string[]): number {
  const av = a?.trim() || null;
  const bv = b?.trim() || null;
  if (av === bv) return 0;
  if (av === null) return 1;
  if (bv === null) return -1;
  const ai = statusOrder.indexOf(av);
  const bi = statusOrder.indexOf(bv);
  if (ai !== -1 && bi !== -1) return ai - bi;
  if (ai !== -1) return -1;
  if (bi !== -1) return 1;
  return av.localeCompare(bv, "ja");
}

function compareTodoTasksBySortMode(
  a: TodoTask,
  b: TodoTask,
  mode: TodoSortMode,
  statusOrder: string[],
  subtasksByParent: Map<string, TodoTask[]>
): number {
  switch (mode) {
    case "category":
      return compareJaOrBlankLast(a.category, b.category);
    case "title":
      return compareJaOrBlankLast(a.title, b.title);
    case "customer":
      return compareJaOrBlankLast(a.customer, b.customer);
    case "dueDate":
      return compareJaOrBlankLast(a.dueDate, b.dueDate);
    case "important":
      return Number(b.important) - Number(a.important);
    case "status":
      return compareStatusTag(
        effectiveTag(a, subtasksByParent.get(a.id) ?? [], statusOrder),
        effectiveTag(b, subtasksByParent.get(b.id) ?? [], statusOrder),
        statusOrder
      );
    default:
      return 0;
  }
}

interface SavedTodoView {
  id: string;
  name: string;
  filterTag: string;
  filterCategory: string;
  filterCustomer: string;
  // 対応状況を複数指定してOR条件で絞り込みたい場合に使う(単一のfilterTagでは表せない)。
  // 指定がある場合はfilterTagより優先される
  filterTags?: string[];
}
type KanbanAxis = "tag" | "category";

// 「対応中・客先確認中・社内確認中」だけを自動抽出するビューを、初回起動時に一度だけ
// 自動生成しておく。以後ユーザーが削除しても復活しないよう、生成済みかどうかは
// 別のフラグ(todo.autoStatusViewSeeded)で管理する
const AUTO_STATUS_VIEW_TAGS = ["対応中", "客先確認中", "社内確認中"];
const AUTO_STATUS_VIEW_NAME = "対応中・確認中";

export default function TodoSection({
  initialDetailTaskId,
  onInitialDetailConsumed,
  initialFilterTaskId,
  onInitialFilterConsumed,
}: {
  // 他タブ(期日リマインダーポップアップ等)から「このタスクの詳細を開いた状態でToDoタブを表示したい」
  // という要求を受け取るための初期値。consumeされたら親側でnullに戻してもらう
  initialDetailTaskId?: string | null;
  onInitialDetailConsumed?: () => void;
  // ハブモードのボードから「このタスクだけに絞り込んだ状態でToDoタブを見たい」という
  // 要求を受け取るための初期値。詳細ダイアログは開かず、検索欄にタイトルを入れて一覧の中で見せる
  initialFilterTaskId?: string | null;
  onInitialFilterConsumed?: () => void;
} = {}) {
  // 見ていたビュー・表示切替・絞り込みは次に開いた時も残す(検索語だけはその場限り)
  const [viewStr, setViewStr] = useSetting("todo.view", "myday");
  // 保存値が知らないビュー(古い版・壊れた値)ならマイデイにする
  const view: ViewKey = isViewKey(viewStr) ? viewStr : "myday";
  const setView = (v: ViewKey) => setViewStr(v);
  const [csvMenuOpen, setCsvMenuOpen] = useState(false);
  // 本日の作業を計測したままToDoを触ることが多いので、このタブでも
  // 下部バーに「今なにを計測しているか」を出す
  const runningStrip = useRunningTaskStrip();
  const [showCsvToolsStr] = useSetting("csvTools.todo", "true");
  const showCsvTools = showCsvToolsStr === "true";
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [bottomViewBarStr] = useSetting("todo.bottomViewBar", "false");
  const bottomViewBar = bottomViewBarStr === "true";
  // 本日の作業タブの「簡易表示（アイコンのみ）」と同じ設定を共有する。
  // ToDoの「＋ 新しいリスト」もその方針に揃え、ONの間はアイコンだけにする
  const [simpleButtonsStr] = useSetting("today.simpleButtons", "false");
  const simpleButtons = simpleButtonsStr === "true";
  const [tabBarStyle] = useSetting("ui.bottomTabBarStyle", "pill");
  const [tabBarAdaptiveEmphasisStr] = useSetting("ui.bottomTabBarAdaptiveEmphasis", "false");
  const tabBarAdaptiveEmphasis = tabBarAdaptiveEmphasisStr === "true";
  const [storedDisplayModeStr, setStoredDisplayModeStr] = useSetting("todo.displayMode", "list");
  const storedDisplayMode: DisplayMode = (DISPLAY_MODES as readonly string[]).includes(storedDisplayModeStr) ? (storedDisplayModeStr as DisplayMode) : "list";
  const setDisplayMode = (m: DisplayMode) => setStoredDisplayModeStr(m);
  const [showNewList, setShowNewList] = useState(false);
  const [newListTitle, setNewListTitle] = useState("");
  // タスク追加フォームは既定で畳んでおき、「+ タスクを追加」ボタンで必要な入力欄を
  // まとめて開く(常時表示だと入力欄が多く、狭い画面では特に圧迫感があったため)
  const [showAddTaskForm, setShowAddTaskForm] = useState(false);
  const [showWeeklyReview, setShowWeeklyReview] = useState(false);
  const [listMenuOpen, setListMenuOpen] = useState(false);
  const [quickTitle, setQuickTitle] = useState("");
  const quickAddBusyRef = useRef(false);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  // 「追加して続ける」で件名欄へ戻すための参照
  const newTaskTitleRef = useRef<HTMLInputElement>(null);
  // ポップアップはEscでも閉じられるようにする。入力内容は消さずに残すので、
  // 誤って閉じてももう一度開けば続きから打てる
  useEffect(() => {
    if (!showAddTaskForm) return;
    const onKey = (e: KeyboardEvent) => {
      // 手前の窓(親タスクの選択など)が先に閉じた時・変換中のEscでは閉じない
      if (e.key === "Escape" && !e.defaultPrevented && !isImeComposing(e)) setShowAddTaskForm(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showAddTaskForm]);
  // タスク追加欄でどのリストに追加するかを選べるようにする。閲覧中のビューが特定の
  // リストに紐付いていない(マイデイ・重要・期日・期限切れ・検索結果)場合、既定では
  // 先頭のリストに入ってしまうため、明示的に選び直せるようにしておく
  const [newTaskListId, setNewTaskListId] = useState("");
  const [newTaskAction, setNewTaskAction] = useState("");
  const [newTaskDueDate, setNewTaskDueDate] = useState("");
  const [newTaskTagMode, setNewTaskTagMode] = useState<string>(NO_TAG_VALUE);
  const [newTaskCustomTag, setNewTaskCustomTag] = useState("");
  const [newTaskCategoryMode, setNewTaskCategoryMode] = useState<string>(NO_CATEGORY_VALUE);
  const [newTaskCustomCategory, setNewTaskCustomCategory] = useState("");
  const [newTaskCustomerMode, setNewTaskCustomerMode] = useState<string>(NO_CUSTOMER_VALUE);
  const [newTaskCustomCustomer, setNewTaskCustomCustomer] = useState("");
  // 登録時に決めておくサブタスクの下書き。親タスクがまだ存在しないので、
  // 保存せず名前だけを並べておき、追加した瞬間に親と一緒に書き込む
  const [newTaskSubtasks, setNewTaskSubtasks] = useState<string[]>([]);
  const [newTaskSubtaskDraft, setNewTaskSubtaskDraft] = useState("");
  // 「親タスク（任意）」で選んだ親。選んでいる間は、追加するタスクをその親のサブタスクとして作る
  const [newTaskParentId, setNewTaskParentId] = useState("");
  // 親タスクの選択窓。新規追加の親選び・既存タスクの付け替え・選択モードの一括付け替えで共通に使う
  const [parentPicker, setParentPicker] = useState<
    | { kind: "new" }
    | { kind: "task"; taskId: string; reopenDetail: boolean }
    | { kind: "bulk"; taskIds: string[] }
    | null
  >(null);
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);
  // 「コピーして追加」で作ったタスクを開いている間、それがコピーだと分かる帯を出す(元と見た目が同じで、
  // コピーできたのか分からなかったため)
  const [copiedFrom, setCopiedFrom] = useState<{ id: string; title: string } | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterTag, setFilterTag] = useSetting("todo.filterTag", "");
  // 対応状況を複数選んでOR条件で絞り込むビュー(保存済みビューから適用された場合のみ使う)。
  // 単一選択のfilterTagとは独立して持ち、どちらか一方だけが有効になる
  const [filterTagsMultiJson, setFilterTagsMultiJson] = useSetting("todo.filterTagsMulti", "[]");
  const filterTagsMulti: string[] = useMemo(() => {
    try {
      const p = JSON.parse(filterTagsMultiJson);
      return Array.isArray(p) ? p.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }, [filterTagsMultiJson]);
  const setFilterTagsMulti = (tags: string[]) => setFilterTagsMultiJson(JSON.stringify(tags));
  const [filterCategory, setFilterCategory] = useSetting("todo.filterCategory", "");
  const [filterCustomer, setFilterCustomer] = useSetting("todo.filterCustomer", "");
  // 対応状況・分類・客先の組み合わせに名前を付けて保存し、1タップで呼び出せるようにする
  const [savedViewsJson, setSavedViewsJson] = useSetting("todo.savedViews", "[]");
  const savedViews: SavedTodoView[] = useMemo(() => {
    try {
      const parsed = JSON.parse(savedViewsJson);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [savedViewsJson]);
  // 名前は小さな窓で聞く(prompt()はスマホのPWAで出ないことがあるため)。開いている間だけtrue
  const [namingView, setNamingView] = useState(false);
  function saveCurrentAsView(name: string) {
    setNamingView(false);
    if (!name.trim()) return;
    const view: SavedTodoView =
      filterTagsMulti.length > 0
        ? { id: uid(), name: name.trim(), filterTag: "", filterCategory, filterCustomer, filterTags: filterTagsMulti }
        : { id: uid(), name: name.trim(), filterTag, filterCategory, filterCustomer };
    setSavedViewsJson(JSON.stringify([...savedViews, view]));
  }
  function applySavedView(view: SavedTodoView) {
    if (view.filterTags && view.filterTags.length > 0) {
      setFilterTagsMulti(view.filterTags);
      setFilterTag("");
    } else {
      setFilterTagsMulti([]);
      setFilterTag(view.filterTag);
    }
    setFilterCategory(view.filterCategory);
    setFilterCustomer(view.filterCustomer);
  }
  function deleteSavedView(id: string) {
    setSavedViewsJson(JSON.stringify(savedViews.filter((v) => v.id !== id)));
  }

  // 初回起動時のみ、「対応中・客先確認中・社内確認中」を自動抽出する保存済みビューを
  // 1つ用意しておく。生成済みフラグを見ているので、ユーザーが後で削除しても復活しない。
  // db.settings.get()はキー未設定時もundefinedを返すため、useLiveQueryの戻り値だけでは
  // 「読み込み中」と「未設定」を区別できない。1回限りのasync effectでawaitの完了そのものを
  // 「読み込み終わった」の合図として使う
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const seededRow = await db.settings.get("todo.autoStatusViewSeeded");
      if (cancelled || seededRow?.value === "true") return;
      await db.settings.put({ key: "todo.autoStatusViewSeeded", value: "true" });
      const savedRow = await db.settings.get("todo.savedViews");
      let parsed: SavedTodoView[] = [];
      try {
        const p = JSON.parse(savedRow?.value ?? "[]");
        if (Array.isArray(p)) parsed = p;
      } catch {
        parsed = [];
      }
      const alreadyExists = parsed.some(
        (v) =>
          v.filterTags && v.filterTags.length === AUTO_STATUS_VIEW_TAGS.length && AUTO_STATUS_VIEW_TAGS.every((t) => v.filterTags!.includes(t))
      );
      if (alreadyExists || cancelled) return;
      const autoView: SavedTodoView = {
        id: uid(),
        name: AUTO_STATUS_VIEW_NAME,
        filterTag: "",
        filterCategory: "",
        filterCustomer: "",
        filterTags: AUTO_STATUS_VIEW_TAGS,
      };
      await db.settings.put({ key: "todo.savedViews", value: JSON.stringify([...parsed, autoView]) });
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const [kanbanAxisStr, setKanbanAxisStr] = useSetting("todo.kanbanAxis", "tag");
  const kanbanAxis: KanbanAxis = kanbanAxisStr === "category" ? "category" : "tag";
  const setKanbanAxis = (a: KanbanAxis) => setKanbanAxisStr(a);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importResult, setImportResult] = useState<string>("");
  const [showGuideImport, setShowGuideImport] = useState(false);
  const [showProgressSync, setShowProgressSync] = useState(false);
  const [pxPerDay, setPxPerDay] = useState(DEFAULT_PX_PER_DAY);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // このタグが選択されたタスクは自動的に重要にする（設定タブで変更可能。空なら無効）
  const [autoImportantTag] = useSetting("todo.autoImportantTag", "対応中");
  // ガントチャートを開いた際の初期表示位置。「今日」を基準にするか、登録されている
  // 一番古い期日（開始日/作成日）を基準にするかを選べるようにする
  const [ganttAnchor, setGanttAnchor] = useSetting("todo.ganttAnchor", "today");

  const today = useToday();

  // ドラフトボード(育成選手モードの見出し)で使う。行側とは別に、一覧の親でも参照する
  const {
    themedMode: sectionThemedMode,
    wordingEnabled: sectionWording,
    wordingThemedMode: sectionWordingThemedMode,
  } = useVisualMode();

  const lists = useLiveQuery(() => db.todoLists.orderBy("order").toArray(), []);
  const allTasks = useLiveQuery(() => db.todoTasks.toArray(), []);
  const projects = useLiveQuery(() => db.projects.toArray(), []);
  // 「本日の作業に追加」ダイアログの初期値(大項目)に、紐づく案件があればその件名を出すための参照
  const projectTitleById = useMemo(() => new Map((projects ?? []).map((p) => [p.id, p.title])), [projects]);

  // 本日すでに「本日の作業」へ追加済みのTodoタスクID一覧。詳細ダイアログの
  // 「本日の作業に追加」ボタンの二重追加防止・状態表示に使う
  const todayDailyTasks = useLiveQuery(() => db.dailyTasks.where("date").equals(today).toArray(), [today]);
  const addedTodoTaskIdsToday = useMemo(
    () => new Set((todayDailyTasks ?? []).filter((t) => !!t.todoTaskId).map((t) => t.todoTaskId!)),
    [todayDailyTasks]
  );

  // 初回は既定のリストを1つ用意しておく
  useEffect(() => {
    if (lists && lists.length === 0) {
      db.todoLists.add({ id: uid(), title: DEFAULT_LIST_TITLE, order: 0, createdAt: Date.now() });
    }
  }, [lists]);

  // 期日リマインダーポップアップ等から「このタスクの詳細を開いた状態で」遷移してきた場合、
  // 詳細ダイアログを自動的に開く。開いたら親側の保持値を消費済みにしてもらう(再遷移時の再発火防止)
  useEffect(() => {
    if (!initialDetailTaskId) return;
    setDetailTaskId(initialDetailTaskId);
    onInitialDetailConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDetailTaskId]);

  // ハブモードのボードから遷移してきた場合、詳細ダイアログではなく検索欄に件名を
  // 入れて絞り込んだ状態で一覧に見せる(ビューは問わず全リスト横断で探せる検索の
  // 仕組みをそのまま使う)。allTasksの読み込みを待ってから消費する
  useEffect(() => {
    if (!initialFilterTaskId || allTasks === undefined) return;
    const target = allTasks.find((t) => t.id === initialFilterTaskId);
    setFilterTag("");
    setFilterTagsMulti([]);
    setFilterCategory("");
    setFilterCustomer("");
    setSearchQuery(target ? target.title : "");
    setFiltersOpen(true);
    onInitialFilterConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFilterTaskId, allTasks]);

  // リスト削除を「元に戻す」した直後は、画面側のlistsがまだ古く(戻したリストが入っていない)、
  // 下の「存在しないリストならマイデイへ」に弾かれてしまう。戻したリストが届くまでは弾かない
  const restoringListIdRef = useRef<string | null>(null);
  useEffect(() => {
    // リストが1つも無い時も、無いリストを見たままにしない
    if (view.startsWith("list:") && lists) {
      const listId = view.slice(5);
      if (!lists.some((l) => l.id === listId)) {
        if (restoringListIdRef.current === listId) return;
        setView("myday");
      } else if (restoringListIdRef.current === listId) {
        restoringListIdRef.current = null;
      }
    }
  }, [view, lists]);

  // 対応状況・分類の選択肢は設定タブで管理する（分類は既定値を持たず、設定したものだけが選択肢になる）
  const [tagPresetsJson] = useSetting("todo.tagPresets", JSON.stringify(DEFAULT_TAG_PRESETS));
  const tagOptions = useMemo(() => parsePresetList(tagPresetsJson), [tagPresetsJson]);
  const [categoryPresetsJson] = useSetting("todo.categoryPresets", "[]");
  const categoryOptions = useMemo(() => parsePresetList(categoryPresetsJson), [categoryPresetsJson]);

  const customerOptions = useMemo(() => {
    const used = new Set<string>();
    for (const t of allTasks ?? []) {
      if (t.customer) used.add(t.customer);
    }
    return [...used].sort();
  }, [allTasks]);

  const listTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of lists ?? []) map.set(l.id, l.title);
    return map;
  }, [lists]);

  const subtasksByParent = useMemo(() => {
    const map = new Map<string, TodoTask[]>();
    for (const t of allTasks ?? []) {
      if (!t.parentTaskId) continue;
      if (!map.has(t.parentTaskId)) map.set(t.parentTaskId, []);
      map.get(t.parentTaskId)!.push(t);
    }
    for (const arr of map.values()) arr.sort((a, b) => a.order - b.order);
    return map;
  }, [allTasks]);

  // アーカイブ済みは既定では一覧・検索から外す。完了済みが積み上がって一覧が長くなりがちな
  // 運用でも、ここをONにすればいつでも通常の一覧・検索でそのまま見返せる
  const [showArchivedStr, setShowArchivedStr] = useSetting("todo.showArchived", "false");
  const showArchived = showArchivedStr === "true";
  const topLevelTasks = useMemo(
    () => (allTasks ?? []).filter((t) => !t.parentTaskId && (showArchived || !t.archived)),
    [allTasks, showArchived]
  );
  const archivedCount = useMemo(() => (allTasks ?? []).filter((t) => !t.parentTaskId && t.archived).length, [allTasks]);

  // 期限切れ: 未完了かつ自分自身の期日が本日より前のタスク・サブタスク。
  // 親タスク本体の期日だけでなく、サブタスク自身の期日が過ぎている場合はサブタスクを
  // そのまま個別の項目として含める（親だけをリスケジュールしてもサブタスク自身の期日は
  // 変わらず期限切れが解消されないため、サブタスクを直接選んでリスケジュールできるようにする）
  const overdueTasks = useMemo(() => {
    const items: TodoTask[] = [];
    for (const t of topLevelTasks) {
      if (!t.completed && !!t.dueDate && t.dueDate < today) items.push(t);
      // 親を「タスクだけ完了」にした場合、残ったサブタスクはもう対応不要なので期限切れに数えない
      if (t.completed) continue;
      for (const s of subtasksByParent.get(t.id) ?? []) {
        if (!s.completed && !!s.dueDate && s.dueDate < today) items.push(s);
      }
    }
    return items;
  }, [topLevelTasks, subtasksByParent, today]);

  const [lookStr, setLook] = useSetting("todo.look", "classic");
  const look: TodoLook = lookStr === "calm" || lookStr === "title" ? lookStr : "classic";

  // タブに出す「期限切れ」の件数。定期の押し忘れは遅れではないので数えず、一覧の中で別に見せる
  const todoById = useMemo(() => new Map((allTasks ?? []).map((t) => [t.id, t])), [allTasks]);
  const overdueCount = useMemo(() => countOverdueExceptRecurring(overdueTasks, todoById), [overdueTasks, todoById]);

  // 相手の返事待ち(設定で選んだ対応状況)の未完了ToDo。長く待たされているものほど上に出す
  // (その状況になった日時の記録が無い、機能追加前から付いていた印のものは末尾)
  const { waitingTags, nudgeDays } = useWaitingSettings();
  const waitingTasks = useMemo(() => {
    const now = Date.now();
    return topLevelTasks
      .filter((t) => !t.completed)
      .map((t) => ({ t, w: todoWaitingInfo(t, subtasksByParent.get(t.id) ?? [], tagOptions, waitingTags, nudgeDays, now) }))
      .filter((x) => x.w !== null)
      .sort((a, b) => (b.w!.days ?? -1) - (a.w!.days ?? -1))
      .map((x) => x.t);
    // todayを含めるのは、日付が変わったら日数を数え直すため
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topLevelTasks, subtasksByParent, tagOptions, waitingTags, nudgeDays, today]);

  // マイデイ・重要・期限日も、本日の作業タブの実行中/予定/完了と同じく、開かなくても
  // 中身の量が分かるよう件数を出す(未完了のみを数える。完了済みは注意を要さないため)。
  // 現在の絞り込みview(visibleTasks)とは無関係に、常にその区分の件数を出したいので、
  // topLevelTasksから独立して求める
  const mydayCount = useMemo(
    () => topLevelTasks.filter((t) => !t.completed && t.myDayDate === today).length,
    [topLevelTasks, today]
  );
  const importantCount = useMemo(
    () => topLevelTasks.filter((t) => !t.completed && t.important).length,
    [topLevelTasks]
  );
  const plannedCount = useMemo(
    () => topLevelTasks.filter((t) => !t.completed && !!effectiveDueDate(t, subtasksByParent.get(t.id) ?? [])).length,
    [topLevelTasks, subtasksByParent]
  );
  const parentTitleById = useMemo(() => new Map(topLevelTasks.map((t) => [t.id, t.title])), [topLevelTasks]);
  // 一覧表示(通常view)でのタスク複数選択+一括操作。期限超過ビューの一括操作とは別の独立した仕組み
  const [bulkSelectionMode, setBulkSelectionMode] = useState(false);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(new Set());
  function toggleTaskSelect(id: string) {
    setSelectedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const [selectedOverdueIds, setSelectedOverdueIds] = useState<Set<string>>(new Set());
  const [bulkRescheduleDate, setBulkRescheduleDate] = useState(() =>
    todayStr(new Date(Date.now() + 86400000))
  );

  // 期限切れから外れた（完了・期日変更等）タスクは選択状態からも自動的に外す
  useEffect(() => {
    setSelectedOverdueIds((prev) => {
      const overdueIds = new Set(overdueTasks.map((t) => t.id));
      const next = new Set([...prev].filter((id) => overdueIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [overdueTasks]);

  function toggleOverdueSelect(id: string) {
    setSelectedOverdueIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function selectAllOverdue() {
    setSelectedOverdueIds(new Set(overdueTasks.map((t) => t.id)));
  }
  function clearOverdueSelection() {
    setSelectedOverdueIds(new Set());
  }

  // 期限切れの一覧から、選んだものをまとめて完了にする。間違えて押しても1回で全件戻せるようにする
  async function completeOverdueBulk(tasks: TodoTask[], withOpenSubtasks: boolean) {
    const done = await completeTodosWithUndo(tasks, today, { withOpenSubtasks });
    if (!done) return;
    setSelectedOverdueIds(new Set());
    const note =
      done.recurringCount === 0 ? "" : done.recurringCount === done.count ? "（次回の期日へ進めました）" : `（定期の${done.recurringCount}件は次回の期日へ）`;
    showUndoToast(`${done.count}件をまとめて完了にしました${note}`, () => void done.undo());
  }

  // 選択中のタスクの期日を、指定した日付にまとめて変更する（一括/選択どちらもこの1つの仕組みで対応）
  async function applyBulkReschedule(newDate: string) {
    if (!newDate || selectedOverdueIds.size === 0) return;
    const ids = [...selectedOverdueIds];
    await db.transaction("rw", db.todoTasks, async () => {
      for (const id of ids) {
        await db.todoTasks.update(id, { dueDate: newDate });
      }
    });
    setSelectedOverdueIds(new Set());
  }

  // 期日（サブタスクの期日を含む）が本日になったタスクは、繰り返しの有無に関わらず自動的にマイデイへ反映する
  useEffect(() => {
    if (!allTasks) return;
    const toAdd = topLevelTasks.filter(
      (t) =>
        !t.completed &&
        t.myDayDate !== today &&
        // 今日のマイデイから手で外したものは入れ直さない(外した直後にここで戻ってしまい、外せなかった)
        t.myDayDismissedDate !== today &&
        effectiveDueDate(t, subtasksByParent.get(t.id) ?? []) === today
    );
    if (toAdd.length === 0) return;
    db.transaction("rw", db.todoTasks, async () => {
      for (const t of toAdd) {
        await db.todoTasks.update(t.id, { myDayDate: today });
      }
    });
  }, [allTasks, topLevelTasks, subtasksByParent, today]);

  const currentListId = view.startsWith("list:") ? view.slice(5) : null;
  // 並び替えはリストごとに独立して覚える(あるリストを分類名順にしても他のリストには影響しない)
  const [sortModeStr, setSortModeStr] = useSetting(`todo.sortMode.${currentListId ?? "__none__"}`, "manual");
  const sortMode = (sortModeStr as TodoSortMode) || "manual";

  // ビューを切り替えたら、タスク追加欄の「追加先リスト」選択は一旦既定(閲覧中のリスト)に
  // 戻す。空文字は「未選択=既定を使う」を表す
  useEffect(() => {
    setNewTaskListId("");
    setNewTaskParentId("");
  }, [view]);

  const searchActive =
    searchQuery.trim() !== "" || filterTag !== "" || filterTagsMulti.length > 0 || filterCategory !== "" || filterCustomer !== "";
  // 折りたたんだ状態でも「今いくつ条件が効いているか」だけはボタンに出す
  const activeFilterCount =
    (searchQuery.trim() !== "" ? 1 : 0) +
    (filterTag !== "" || filterTagsMulti.length > 0 ? 1 : 0) +
    (filterCategory !== "" ? 1 : 0) +
    (filterCustomer !== "" ? 1 : 0);

  // 検索語と絞り込みをまとめて外す(フィルタ欄の「クリア」と、0件時の「条件をクリア」で共通)
  function clearFilters() {
    setSearchQuery("");
    setFilterTag("");
    setFilterTagsMulti([]);
    setFilterCategory("");
    setFilterCustomer("");
  }

  const visibleTasks = useMemo(() => {
    let filtered: TodoTask[];
    if (searchActive) {
      filtered = topLevelTasks;
    } else if (view === "myday") {
      filtered = topLevelTasks.filter((t) => t.myDayDate === today);
    } else if (view === "important") {
      filtered = topLevelTasks.filter((t) => t.important);
    } else if (view === "planned") {
      filtered = topLevelTasks.filter((t) => !!effectiveDueDate(t, subtasksByParent.get(t.id) ?? []));
    } else if (view === "overdue") {
      filtered = overdueTasks;
    } else if (view === "waiting") {
      // 並びは待たされている日数の長い順(waitingTasksの順)をそのまま使う
      return waitingTasks;
    } else if (currentListId) {
      filtered = topLevelTasks.filter((t) => t.listId === currentListId);
    } else {
      filtered = [];
    }
    if (searchActive) {
      const q = searchQuery.trim().toLowerCase();
      const hit = (t: TodoTask) =>
        t.title.toLowerCase().includes(q) || (t.action ?? "").toLowerCase().includes(q) || (t.notes ?? "").toLowerCase().includes(q);
      filtered = filtered.filter((t) => {
        // サブタスクの名前・メモで当たった時も、親を出す(サブタスクは親の下に並ぶ)
        if (q && !hit(t) && !(subtasksByParent.get(t.id) ?? []).some(hit)) return false;
        const tTag = effectiveTag(t, subtasksByParent.get(t.id) ?? [], tagOptions);
        if (filterTagsMulti.length > 0) {
          if (!filterTagsMulti.includes(tTag ?? "")) return false;
        } else if (filterTag && tTag !== filterTag) {
          return false;
        }
        if (filterCategory && t.category !== filterCategory) return false;
        if (filterCustomer && t.customer !== filterCustomer) return false;
        return true;
      });
    }
    return [...filtered].sort((a, b) => {
      const doneDiff = Number(a.completed) - Number(b.completed);
      if (doneDiff !== 0) return doneDiff;
      // 完了済み同士は、完了した順(直近に完了したものが一番上)に並べる
      if (a.completed && b.completed) {
        return (b.completedAt ?? 0) - (a.completedAt ?? 0);
      }
      if ((view === "planned" || view === "overdue") && !searchActive) {
        const dueA = effectiveDueDate(a, subtasksByParent.get(a.id) ?? []) ?? "9999-99-99";
        const dueB = effectiveDueDate(b, subtasksByParent.get(b.id) ?? []) ?? "9999-99-99";
        return dueA.localeCompare(dueB);
      }
      if (currentListId && !searchActive && sortMode !== "manual") {
        const cmp = compareTodoTasksBySortMode(a, b, sortMode, tagOptions, subtasksByParent);
        if (cmp !== 0) return cmp;
      }
      return a.order - b.order;
    });
  }, [
    view,
    currentListId,
    topLevelTasks,
    overdueTasks,
    waitingTasks,
    today,
    searchActive,
    searchQuery,
    filterTag,
    filterTagsMulti,
    filterCategory,
    filterCustomer,
    subtasksByParent,
    sortMode,
    tagOptions,
  ]);

  // このビューにタスクが1件も無い間は表示切替(かんばん/ガント等)のボタン自体を畳むため、
  // かんばん等を選んだままタスクが0件のビューへ来ると、切り替えの手段が無いまま
  // 空のかんばん盤面等に取り残されてしまう。そうならないよう自動でリストへ戻す
  // (覚えている表示切替は消さず、0件の間だけリストで見せる)
  const displayMode: DisplayMode = visibleTasks.length === 0 ? "list" : storedDisplayMode;

  const incompleteTasks = visibleTasks.filter((t) => !t.completed);
  const completedTasks = visibleTasks.filter((t) => t.completed);
  // ガント・カレンダーは既定で未完了のタスクだけを対象にする(一覧の「完了済み」欄と同様、
  // デフォルトでは埋もれさせない)。トグルで完了済みも重ねて表示できる
  const [showCompletedInTimeline, setShowCompletedInTimeline] = useState(false);
  const tasksForTimeline = useMemo(
    () => visibleTasks.filter((t) => !!t.dueDate && (showCompletedInTimeline || !t.completed)),
    [visibleTasks, showCompletedInTimeline]
  );
  // カレンダー表示では、案件の段階と同様にサブタスクも自身の期日でその日に表示したい。
  // ガント側の表示対象(親)に含まれるタスクのサブタスクだけを対象にする
  const subtasksForTimeline = useMemo(
    () =>
      visibleTasks.flatMap((t) =>
        (subtasksByParent.get(t.id) ?? [])
          .filter((s) => !!s.dueDate && (showCompletedInTimeline || !s.completed))
          .map((s) => ({ subtask: s, parentTitle: t.title }))
      ),
    [visibleTasks, subtasksByParent, showCompletedInTimeline]
  );

  // 系統図テーブルのグループ列(左から順に結合表示する階層)
  const todoTreeGroupLabels = ["リスト", "分類", "対応状況"];

  // 系統図テーブル表示: リスト(大)→分類→対応状況→タスク→サブタスクのカスケード表示。
  // 現在のview(マイデイ/重要/期限日/期限切れ/特定リスト)で絞り込んだ結果を、リストごとにまとめ直す
  const todoTree = useMemo<TreeNode[]>(() => {
    const tasksToShow = visibleTasks.filter((t) => showCompletedInTimeline || !t.completed);
    const byList = new Map<string, TodoTask[]>();
    for (const t of tasksToShow) {
      if (!byList.has(t.listId)) byList.set(t.listId, []);
      byList.get(t.listId)!.push(t);
    }

    // 分類・対応状況ごとにタスクをグルーピングし、未設定は「未分類」「未設定」にまとめる
    const groupByField = (tasks: TodoTask[], getValue: (t: TodoTask) => string | undefined, fallback: string): Map<string, TodoTask[]> => {
      const map = new Map<string, TodoTask[]>();
      for (const t of tasks) {
        const key = (getValue(t) ?? "").trim() || fallback;
        if (!map.has(key)) map.set(key, []);
        map.get(key)!.push(t);
      }
      return map;
    };

    const buildTaskNode = (t: TodoTask): TreeNode => {
      const overdue = !t.completed && !!t.dueDate && t.dueDate < today;
      // タスク行は「タスク名」列+「アクション」列の表形式にする
      const taskBadges: TreeNodeBadge[] = [];
      if (t.important) taskBadges.push({ text: "重要" });
      if (t.completed) taskBadges.push({ text: "完了", tone: "muted" });

      const subs = (subtasksByParent.get(t.id) ?? []).filter((s) => showCompletedInTimeline || !s.completed);
      return {
        id: t.id,
        label: t.title,
        emphasis: overdue,
        valueLabel: t.action ?? "",
        badges: taskBadges,
        children: subs.map((s) => {
          // サブタスク行は「サブタスク名」列+「期日」列の表形式にする
          const subOverdue = !s.completed && !!s.dueDate && s.dueDate < today;
          const subBadges: TreeNodeBadge[] = [];
          if (s.completed) subBadges.push({ text: "完了", tone: "muted" });
          return {
            id: s.id,
            label: s.title,
            emphasis: subOverdue,
            valueLabel: s.dueDate ? formatDateJp(s.dueDate) : "",
            badges: subBadges,
          };
        }),
      };
    };

    return (lists ?? [])
      .filter((l) => (byList.get(l.id) ?? []).length > 0)
      .map((list) => {
        const listTasks = byList.get(list.id) ?? [];
        const byCategory = groupByField(listTasks, (t) => t.category, "未分類");
        const categoryNodes: TreeNode[] = Array.from(byCategory.entries()).map(([categoryLabel, categoryTasks]) => {
          const byTag = groupByField(categoryTasks, (t) => effectiveTag(t, subtasksByParent.get(t.id) ?? [], tagOptions), "未設定");
          const tagNodes: TreeNode[] = Array.from(byTag.entries()).map(([tagLabel, tagTasks]) => ({
            id: `${list.id}::${categoryLabel}::${tagLabel}`,
            label: tagLabel,
            badges: [{ text: `${tagTasks.length}件`, tone: "muted" }],
            children: tagTasks.map(buildTaskNode),
          }));
          return {
            id: `${list.id}::${categoryLabel}`,
            label: categoryLabel,
            badges: [{ text: `${categoryTasks.length}件`, tone: "muted" }],
            children: tagNodes,
          };
        });
        return {
          id: list.id,
          label: list.title,
          badges: [{ text: `${listTasks.length}件`, tone: "muted" }],
          children: categoryNodes,
        };
      });
  }, [visibleTasks, showCompletedInTimeline, lists, subtasksByParent, today, tagOptions]);

  const detailTask = allTasks?.find((t) => t.id === detailTaskId) ?? null;
  const detailParent = detailTask?.parentTaskId ? (allTasks?.find((t) => t.id === detailTask.parentTaskId) ?? null) : null;
  const newTaskParent = newTaskParentId ? (allTasks?.find((t) => t.id === newTaskParentId) ?? null) : null;

  // 手で並べ替えられる場所かどうか(並び替え設定は問わない)。
  // 期日順などで並んでいる最中は、手で動かしても次の再描画で元の位置へ戻ってしまうため、
  // 実際にハンドルを出すのは下のreorderEnabled(手動のとき)だけに絞る
  // 「返事待ち」は待たされている日数順、「期限日」「期限切れ」は期日順で並ぶため、手では動かせない
  const reorderAvailableHere =
    displayMode === "list" && !searchActive && view !== "planned" && view !== "overdue" && view !== "waiting";
  const reorderEnabled = reorderAvailableHere && sortMode === "manual";
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = incompleteTasks.findIndex((t) => t.id === active.id);
    const newIndex = incompleteTasks.findIndex((t) => t.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    const reordered = arrayMove(incompleteTasks, oldIndex, newIndex);
    // orderはリストごとの並び順。マイデイ・重要のように複数のリストのタスクが混ざる画面で
    // 見えている全タスクへ 0,1,2… を振ると、各リストの並びが壊れる(他のリストのタスクと同じ値になり、
    // 見えていないタスクとの前後も変わる)。動かしたタスクと同じリストのものだけを対象に、
    // いま持っているorderの値を新しい見た目の順へ割り当て直す(値の集合は変えない)
    const dragged = incompleteTasks[oldIndex];
    const mates = reordered.filter((t) => t.listId === dragged.listId);
    const orders = mates.map((t) => t.order).sort((a, b) => a - b);
    // 同じ値が混ざっていると割り当て直しても順番が決まらないので、その分だけ後ろへずらして一意にする
    for (let i = 1; i < orders.length; i++) {
      if (orders[i] <= orders[i - 1]) orders[i] = orders[i - 1] + 1;
    }
    await db.transaction("rw", db.todoTasks, async () => {
      for (let i = 0; i < mates.length; i++) {
        if (mates[i].order !== orders[i]) await db.todoTasks.update(mates[i].id, { order: orders[i] });
      }
    });
  }

  async function addList() {
    if (!newListTitle.trim()) return;
    await db.todoLists.add({ id: uid(), title: newListTitle.trim(), order: (lists?.length ?? 0), createdAt: Date.now() });
    setNewListTitle("");
    setShowNewList(false);
  }

  async function deleteList(listId: string) {
    // 確認ダイアログで止めるより、すぐ消して「元に戻す」を出す方が手数が少なく、押し間違いも取り返せる
    // (以前は確認のあと戻す手段が無かった)。戻せるよう、消す前の中身をそのまま控えておく。
    // 画面用のallTasksではなくDBから直接読むのは、読み込み途中でも取りこぼさないため
    const list = await db.todoLists.get(listId);
    if (!list) return;
    const deletedTasks = await db.todoTasks.where("listId").equals(listId).toArray();
    const wasViewing = view === `list:${listId}`;
    // 件数はサブタスクを除いた、一覧で見えていた数にする(中身はサブタスクも含めて全部戻す)
    const count = deletedTasks.filter((t) => !t.parentTaskId).length;
    let trashId: string | null = null;
    await db.transaction("rw", db.todoLists, db.todoTasks, db.trash, async () => {
      // ゴミ箱にも入れる(トーストが消えたあとも7日間は戻せる)
      trashId = await trashTodos(`リスト「${list.title}」とToDo${count}件`, deletedTasks, [list]);
      await db.todoTasks.bulkDelete(deletedTasks.map((t) => t.id));
      await db.todoLists.delete(listId);
    });
    if (wasViewing) setView("myday");
    showUndoToast(`リスト「${list.title}」と中のタスク${count}件を削除しました`, async () => {
      // ゴミ箱から既に戻していたら、戻した後の変更を控えで上書きしない
      if (await isTrashItemGone(trashId)) return showUndoToast(TRASH_ALREADY_RESTORED_MESSAGE);
      // bulkPut: 戻すまでの間に同じIDが作られていても失敗せず、控えた内容で戻す
      await db.transaction("rw", db.todoLists, db.todoTasks, db.trash, async () => {
        if (trashId) await db.trash.delete(trashId);
        await db.todoLists.put(list);
        await db.todoTasks.bulkPut(deletedTasks);
      });
      if (wasViewing) {
        restoringListIdRef.current = listId;
        setView(`list:${listId}`);
      }
    });
  }

  function resolveTag(mode: string, custom: string): string | undefined {
    if (mode === CUSTOM_TAG_VALUE) return custom.trim() || undefined;
    return mode || undefined;
  }

  function resolveCategory(mode: string, custom: string): string | undefined {
    if (mode === CUSTOM_CATEGORY_VALUE) return custom.trim() || undefined;
    return mode || undefined;
  }

  function resolveCustomer(mode: string, custom: string): string | undefined {
    if (mode === CUSTOM_CUSTOMER_VALUE) return custom.trim() || undefined;
    return mode || undefined;
  }

  // 入力中のサブタスク名を1行として確定する
  function commitSubtaskDraft() {
    const title = newTaskSubtaskDraft.trim();
    if (!title) return;
    setNewTaskSubtasks((prev) => [...prev, title]);
    setNewTaskSubtaskDraft("");
  }

  // keepOpen を立てると、追加したあともポップアップを開いたままにして続けて入力できる。
  // そのときは追加先リスト・対応状況・分類・客先を残す(同じ属性のものを何件も
  // 続けて入れることが多いため)。閉じる場合はすべて初期状態へ戻す
  async function addTask(options?: { keepOpen?: boolean }) {
    if (!newTaskTitle.trim()) return;
    if (newTaskParentId) {
      await addTaskAsSubtask(options);
      return;
    }
    const targetListId = newTaskListId || currentListId || lists?.[0]?.id;
    if (!targetListId) return;
    const id = uid();
    const dueDate = newTaskDueDate || undefined;
    // 期日を入れた場合はリスト内で日付順の位置に(既存タスクの編集時と同じ並べ替えロジック)、
    // 期日なしの場合は埋もれないよう一番上に挿入する(どちらも既存タスクのorderを振り直して場所を空ける)
    const order = dueDate
      ? await computeDateOrderedPosition(targetListId, id, dueDate)
      : await shiftSiblingsForTopInsert(targetListId);
    const tag = resolveTag(newTaskTagMode, newTaskCustomTag);
    const task: TodoTask = {
      id,
      listId: targetListId,
      title: newTaskTitle.trim(),
      action: newTaskAction.trim() || undefined,
      tag,
      category: resolveCategory(newTaskCategoryMode, newTaskCustomCategory),
      customer: resolveCustomer(newTaskCustomerMode, newTaskCustomCustomer),
      dueDate,
      // 設定で指定したタグが選択されていれば自動的に重要にする（それ以外は閲覧中のビューに従う）
      important: view === "important" || (!!autoImportantTag && tag === autoImportantTag),
      completed: false,
      order,
      createdAt: Date.now(),
      myDayDate: view === "myday" ? today : undefined,
    };
    await db.todoTasks.add(task);
    notifyIfHidden(task);
    // 下書きしておいたサブタスクを、親と同じリストに、打った順のまま付ける。
    // サブタスクを持つタスクの対応状況はサブタスクから自動で決まる(親に付けた値は使われない)ため、
    // 追加時に選んだ対応状況はサブタスクにも付ける。付けないと、選んだ状況が消えたように見えていた
    const drafts = [...newTaskSubtasks, newTaskSubtaskDraft.trim()].filter((t) => t !== "");
    if (drafts.length > 0) {
      await db.todoTasks.bulkAdd(
        drafts.map((title, i) => ({
          id: uid(),
          listId: targetListId,
          parentTaskId: id,
          title,
          ...(tag ? { tag } : {}),
          important: false,
          completed: false,
          order: i,
          createdAt: Date.now(),
        }))
      );
    }
    setNewTaskTitle("");
    setNewTaskAction("");
    setNewTaskDueDate("");
    // サブタスクは1件ごとに違うので、続けて入力する場合も必ず空にする
    setNewTaskSubtasks([]);
    setNewTaskSubtaskDraft("");
    if (options?.keepOpen) {
      // 続けて入力する場合は、件名欄へ戻してすぐ次を打てるようにする
      newTaskTitleRef.current?.focus();
      return;
    }
    setNewTaskTagMode(NO_TAG_VALUE);
    setNewTaskCustomTag("");
    setNewTaskCategoryMode(NO_CATEGORY_VALUE);
    setNewTaskCustomCategory("");
    setNewTaskCustomerMode(NO_CUSTOMER_VALUE);
    setNewTaskCustomCustomer("");
    setShowAddTaskForm(false);
  }

  // 「親タスク（任意）」を選んだ時の追加。親のリストに、親のサブタスクの末尾として入れる
  async function addTaskAsSubtask(options?: { keepOpen?: boolean }) {
    const parent = await db.todoTasks.get(newTaskParentId);
    if (!parent || !canBeParent(parent)) {
      showUndoToast("選んだ親タスクは親にできなくなっています（完了・アーカイブ・削除など）。親を選び直してください");
      setNewTaskParentId("");
      return;
    }
    const tag = resolveTag(newTaskTagMode, newTaskCustomTag);
    const sub = await createSubtask(parent, {
      title: newTaskTitle.trim(),
      action: newTaskAction.trim() || undefined,
      tag,
      category: resolveCategory(newTaskCategoryMode, newTaskCustomCategory),
      customer: resolveCustomer(newTaskCustomerMode, newTaskCustomCustomer),
      dueDate: newTaskDueDate || undefined,
    });
    notifyIfHidden(sub, parent);
    setNewTaskTitle("");
    setNewTaskAction("");
    setNewTaskDueDate("");
    if (options?.keepOpen) {
      // 同じ親へ続けて足すことが多いので、親はそのまま残す
      newTaskTitleRef.current?.focus();
      return;
    }
    setNewTaskParentId("");
    setNewTaskTagMode(NO_TAG_VALUE);
    setNewTaskCustomTag("");
    setNewTaskCategoryMode(NO_CATEGORY_VALUE);
    setNewTaskCustomCategory("");
    setNewTaskCustomerMode(NO_CUSTOMER_VALUE);
    setNewTaskCustomCustomer("");
    setShowAddTaskForm(false);
  }

  // サブタスクを1件作る(親のリスト・親のサブタスクの末尾)。最初の1件には親の対応状況を引き継ぐ
  async function createSubtask(parent: TodoTask, fields: Partial<TodoTask> & { title: string }): Promise<TodoTask> {
    const subs = await db.todoTasks.where("parentTaskId").equals(parent.id).toArray();
    const order = subs.reduce((m, t) => Math.max(m, t.order + 1), 0);
    const tag = fields.tag ?? (subs.length === 0 ? parent.tag : undefined);
    const sub: TodoTask = {
      important: false,
      completed: false,
      createdAt: Date.now(),
      ...fields,
      ...(tag ? { tag } : {}),
      id: uid(),
      listId: parent.listId,
      parentTaskId: parent.id,
      order,
    };
    if (autoImportantTag && sub.tag === autoImportantTag) sub.important = true;
    await db.todoTasks.add(sub);
    return sub;
  }

  // 追加したタスクが今の画面に出ない時(マイデイで別リストへ足した等)は、どこに入ったかを知らせる。
  // サブタスクは親が出ていれば見える
  function notifyIfHidden(task: TodoTask, parent?: TodoTask) {
    if (searchActive) return;
    const t = parent ?? task;
    let visible: boolean;
    if (view === "myday") visible = t.myDayDate === today;
    else if (view === "important") visible = t.important;
    else if (view === "planned") visible = !!(t.dueDate || task.dueDate);
    else if (view === "overdue") visible = !!task.dueDate && task.dueDate < today;
    else if (view === "waiting") visible = !!t.tag && waitingTags.includes(t.tag);
    else visible = t.listId === currentListId;
    if (visible) return;
    const listName = listTitleById.get(task.listId) ?? "";
    showUndoToast(
      parent
        ? `「${task.title}」を「${parent.title}」のサブタスクとして、リスト「${listName}」に追加しました（この画面には出ません）`
        : `「${task.title}」をリスト「${listName}」に追加しました（この画面には出ません）`
    );
  }

  // 親の付け替え(サブタスクにする・親を変更・通常のタスクに戻す)。結果を知らせ、元に戻せるようにする
  async function applyParentChange(taskId: string, parentId: string | null): Promise<boolean> {
    const before = await db.todoTasks.get(taskId);
    const res = await setTodoParent(taskId, parentId);
    if (!res.ok) {
      showUndoToast(res.message);
      return false;
    }
    const name = before?.title ?? "";
    const moved = res.fromListId !== res.toListId ? `（リスト「${listTitleById.get(res.toListId) ?? ""}」へ移動）` : "";
    showUndoToast(
      parentId ? `「${name}」を「${res.parentTitle}」のサブタスクにしました${moved}` : `「${name}」を通常のタスクに戻しました`,
      () => void undoParentChanges(res.changes)
    );
    return true;
  }

  async function undoParentChanges(changes: TodoChange[]) {
    const r = await undoTodoChanges(changes);
    if (r.skipped > 0) showUndoToast(`ほかで変更されていた${r.skipped}件は元に戻しませんでした`);
  }

  // 親タスクの選択窓で親が選ばれた時
  async function handleParentPicked(parent: TodoTask) {
    const picker = parentPicker;
    setParentPicker(null);
    if (!picker) return;
    if (picker.kind === "new") {
      setNewTaskParentId(parent.id);
      // ほかのリストの親を選んだら、追加先も親のリストにする
      setNewTaskListId(parent.listId);
      return;
    }
    if (picker.kind === "task") {
      await applyParentChange(picker.taskId, parent.id);
      if (picker.reopenDetail) setDetailTaskId(picker.taskId);
      return;
    }
    // 一括: 選んだ親自身は除き、1件ずつ付け替える。断られたものは理由ごとに数えて知らせる
    const all: TodoChange[] = [];
    let ok = 0;
    const refused = new Map<string, number>();
    for (const id of picker.taskIds) {
      if (id === parent.id) continue;
      const res = await setTodoParent(id, parent.id);
      if (res.ok) {
        ok++;
        all.push(...res.changes);
      } else {
        refused.set(res.message, (refused.get(res.message) ?? 0) + 1);
      }
    }
    setSelectedTaskIds(new Set());
    const refusedText = [...refused].map(([m, n]) => `${n}件: ${m}`).join(" / ");
    if (ok === 0) {
      showUndoToast(`サブタスクにできませんでした（${refusedText || "対象がありません"}）`);
      return;
    }
    showUndoToast(
      `${ok}件を「${parent.title}」のサブタスクにしました${refusedText ? `（できなかったもの ${refusedText}）` : ""}`,
      () => void undoParentChanges(all)
    );
  }

  // 期日を入れずに追加したタスクを一番上に置くため、同じリストの既存タスク(トップレベルのみ)の
  // orderを1つずつ後ろにずらし、新タスクの挿入位置(0)を返す
  async function shiftSiblingsForTopInsert(listId: string): Promise<number> {
    const siblings = (await db.todoTasks.where("listId").equals(listId).toArray()).filter((t) => !t.parentTaskId);
    await db.transaction("rw", db.todoTasks, async () => {
      for (const s of siblings) await db.todoTasks.update(s.id, { order: s.order + 1 });
    });
    return 0;
  }

  async function setTaskColumnValue(task: TodoTask, axis: KanbanAxis, value: string | undefined) {
    if (axis === "tag") {
      const updates: Partial<TodoTask> = { tag: value };
      if (autoImportantTag && value === autoImportantTag) updates.important = true;
      await db.todoTasks.update(task.id, updates);
    } else {
      await db.todoTasks.update(task.id, { category: value });
    }
  }

  async function toggleComplete(task: TodoTask) {
    if (!task.completed) {
      const openSubtasks = (subtasksByParent.get(task.id) ?? []).filter((s) => !s.completed);
      if (openSubtasks.length > 0) {
        setPendingCompleteTask(task);
        return;
      }
      // 繰り返しは期日が次へ進むだけなので、何が起きたかを知らせて戻せるようにする(他画面と共通)
      await completeTodoWithUndoToast(task, today);
      return;
    }
    await db.todoTasks.update(task.id, { completed: false, completedAt: undefined });
  }

  // 未完了のサブタスクが残っている状態でタスクを完了しようとした際、サブタスクも
  // まとめて完了にするか・タスクだけ完了にするか選んでもらうための確認
  const [pendingCompleteTask, setPendingCompleteTask] = useState<TodoTask | null>(null);

  async function resolveCompleteWithSubtasks() {
    if (!pendingCompleteTask) return;
    const task = pendingCompleteTask;
    const openSubtasks = (subtasksByParent.get(task.id) ?? []).filter((s) => !s.completed);
    setPendingCompleteTask(null);
    const at = Date.now();
    await db.transaction("rw", db.todoTasks, async () => {
      for (const s of openSubtasks) await db.todoTasks.update(s.id, { completed: true, completedAt: at });
    });
    const done = await completeTodoWithUndo(task, today);
    if (!done) return;
    showUndoToast(done.message, async () => {
      await done.undo();
      // ここで完了にしたサブタスクは、そのあと手を入れていなければ未完了に戻す
      await db.transaction("rw", db.todoTasks, async () => {
        for (const s of openSubtasks) {
          const cur = await db.todoTasks.get(s.id);
          if (cur?.completed && cur.completedAt === at) await db.todoTasks.update(s.id, { completed: false, completedAt: undefined });
        }
      });
    });
  }

  async function resolveCompleteTaskOnly() {
    if (!pendingCompleteTask) return;
    const task = pendingCompleteTask;
    setPendingCompleteTask(null);
    await completeTodoWithUndoToast(task, today);
  }

  async function toggleImportant(task: TodoTask) {
    await db.todoTasks.update(task.id, { important: !task.important });
  }

  async function toggleMyDay(task: TodoTask) {
    // 外す時は「今日は外した」印を残す。期日が今日のタスクは自動でマイデイに入るため、
    // 印が無いと外した直後に入れ直されてしまう。入れ直した時は印を消す
    await db.todoTasks.update(
      task.id,
      task.myDayDate === today
        ? { myDayDate: undefined, myDayDismissedDate: today }
        : { myDayDate: today, myDayDismissedDate: undefined }
    );
  }

  async function deleteTask(task: TodoTask) {
    const subs = subtasksByParent.get(task.id) ?? [];
    const trashId = await trashTodos(todoTrashLabel([task], subs.length), [task, ...subs]);
    await db.todoTasks.bulkDelete([task.id, ...subs.map((s) => s.id)]);
    if (detailTaskId === task.id) setDetailTaskId(null);
    showUndoToast(`「${task.title}」を削除しました`, async () => {
      if (await isTrashItemGone(trashId)) return showUndoToast(TRASH_ALREADY_RESTORED_MESSAGE);
      if (trashId) await deleteFromTrash(trashId);
      await db.todoTasks.bulkAdd([task, ...subs]);
    });
  }

  // アーカイブ: 削除と違いデータは残したまま、通常の一覧・検索の既定表示から外す。
  // 完了済みが積み上がって一覧が長くなりがちな運用向けの「消さずに退避する」操作
  // 親をアーカイブするとサブタスクも一緒にアーカイブし、解除すると一緒に戻す(lib/todo.ts setTodoArchived)
  async function toggleArchiveTask(task: TodoTask) {
    const next = !task.archived;
    const changes = await setTodoArchived(task.id, next);
    if (detailTaskId === task.id) setDetailTaskId(null);
    showUndoToast(next ? `「${task.title}」をアーカイブしました` : `「${task.title}」のアーカイブを解除しました`, () => {
      void undoTodoChanges(changes);
    });
  }

  // 選択中タスクの一括操作。タグ変更・マイデイ追加・完了・削除をこの1つの選択状態で共通に扱う
  async function applyBulkTag(tagValue: string) {
    const ids = [...selectedTaskIds];
    if (ids.length === 0) return;
    await db.transaction("rw", db.todoTasks, async () => {
      for (const id of ids) {
        await db.todoTasks.update(id, { tag: tagValue });
        // サブタスクを持つタスクの対応状況はサブタスクから決まる(effectiveTag)ため、親に書くだけでは
        // 画面の表示が変わらない。未完了のサブタスクにも同じ対応状況を付ける
        for (const sub of subtasksByParent.get(id) ?? []) {
          if (!sub.completed) await db.todoTasks.update(sub.id, { tag: tagValue });
        }
      }
    });
  }

  async function applyBulkMyDay() {
    const ids = [...selectedTaskIds];
    if (ids.length === 0) return;
    await db.transaction("rw", db.todoTasks, async () => {
      for (const id of ids) await db.todoTasks.update(id, { myDayDate: today });
    });
    setSelectedTaskIds(new Set());
  }

  // 一括完了も、1件ずつの完了と同じく、未完了のサブタスクが残っていればどうするか聞く
  const [pendingBulkComplete, setPendingBulkComplete] = useState<TodoTask[] | null>(null);
  async function applyBulkComplete() {
    const targets = (allTasks ?? []).filter((t) => selectedTaskIds.has(t.id) && !t.completed);
    if (targets.some((t) => (subtasksByParent.get(t.id) ?? []).some((s) => !s.completed))) {
      setPendingBulkComplete(targets);
      return;
    }
    await completeBulk(targets, false);
  }

  async function completeBulk(targets: TodoTask[], withSubtasks: boolean) {
    setPendingBulkComplete(null);
    if (withSubtasks) {
      const openSubs = targets.flatMap((t) => (subtasksByParent.get(t.id) ?? []).filter((s) => !s.completed));
      await db.transaction("rw", db.todoTasks, async () => {
        for (const s of openSubs) await db.todoTasks.update(s.id, { completed: true, completedAt: Date.now() });
      });
    }
    for (const t of targets) {
      await completeTodoTask(t, today);
    }
    setSelectedTaskIds(new Set());
  }

  // 選択中タスクをまとめて別リストへ移動する。子から親だけ選んでも取り残されないよう、
  // 選択したタスクのサブタスクも一緒に移す
  async function applyBulkMoveList(targetListId: string) {
    const ids = [...selectedTaskIds];
    if (ids.length === 0 || !targetListId) return;
    const targets = (allTasks ?? []).filter((t) => ids.includes(t.id));
    const subs = targets.flatMap((t) => subtasksByParent.get(t.id) ?? []);
    await db.transaction("rw", db.todoTasks, async () => {
      for (const t of [...targets, ...subs]) await db.todoTasks.update(t.id, { listId: targetListId });
    });
    setSelectedTaskIds(new Set());
  }

  async function applyBulkDelete() {
    const targets = (allTasks ?? []).filter((t) => selectedTaskIds.has(t.id));
    if (targets.length === 0) return;
    const subs = targets.flatMap((t) => subtasksByParent.get(t.id) ?? []);
    const trashId = await trashTodos(todoTrashLabel(targets, subs.length), [...targets, ...subs]);
    await db.todoTasks.bulkDelete([...targets.map((t) => t.id), ...subs.map((s) => s.id)]);
    showUndoToast(`${targets.length}件のタスクを削除しました`, async () => {
      if (await isTrashItemGone(trashId)) return showUndoToast(TRASH_ALREADY_RESTORED_MESSAGE);
      if (trashId) await deleteFromTrash(trashId);
      await db.todoTasks.bulkAdd([...targets, ...subs]);
    });
    setSelectedTaskIds(new Set());
  }

  // タスクをコピーして新規タスクとして追加する（よく使う内容をテンプレート的に使い回す用）。
  // 期日・完了状態・案件連携など「そのインスタンス固有」の情報は引き継がず、
  // 件名・アクション・タグ・分類・客先(取引先)・メモ・見込み時間・サブタスクの構成だけを複製する。
  // サブタスクも件名だけでなく同じ項目を写す(対応状況はサブタスクから決まるので、写さないと
  // コピーの対応状況が空になる)。期日・通知・完了状態・添付は写さない
  async function copyTask(task: TodoTask) {
    const subs = subtasksByParent.get(task.id) ?? [];
    const count = (allTasks ?? []).filter((t) => t.listId === task.listId && !t.parentTaskId).length;
    const newId = uid();
    const newTask: TodoTask = {
      id: newId,
      listId: task.listId,
      title: task.title,
      action: task.action,
      url: task.url,
      tag: task.tag,
      category: task.category,
      customer: task.customer,
      clientId: task.clientId,
      notes: task.notes,
      estimateMinutes: task.estimateMinutes,
      important: false,
      completed: false,
      order: count,
      createdAt: Date.now(),
    };
    await db.todoTasks.add(newTask);
    for (let i = 0; i < subs.length; i++) {
      await db.todoTasks.add({
        id: uid(),
        listId: task.listId,
        parentTaskId: newId,
        title: subs[i].title,
        action: subs[i].action,
        url: subs[i].url,
        tag: subs[i].tag,
        category: subs[i].category,
        customer: subs[i].customer,
        notes: subs[i].notes,
        estimateMinutes: subs[i].estimateMinutes,
        important: false,
        completed: false,
        order: i,
        createdAt: Date.now(),
      });
    }
    setDetailTaskId(newId);
    setCopiedFrom({ id: newId, title: task.title });
    showUndoToast(
      `「${task.title}」をコピーして追加しました${subs.length > 0 ? `（サブタスク${subs.length}件も）` : ""}。開いているのはコピーです`,
      async () => {
        const created = await db.todoTasks.filter((t) => t.id === newId || t.parentTaskId === newId).primaryKeys();
        await db.todoTasks.bulkDelete(created);
        setCopiedFrom(null);
        setDetailTaskId((cur) => (cur === newId ? task.id : cur));
      }
    );
  }

  // サブタスクを消す。戻す時は、同じidのタスクがまだ無い時だけ戻す(戻すまでに作られた分を上書きしない)
  async function deleteSubtaskWithUndo(sub: TodoTask) {
    // 画面に出ていた古い写しではなく、消す直前の最新の内容を控える
    const snapshot = (await db.todoTasks.get(sub.id)) ?? sub;
    const trashId = await trashTodos(todoTrashLabel([snapshot]), [snapshot]);
    await db.todoTasks.delete(sub.id);
    if (detailTaskId === sub.id) setDetailTaskId(null);
    showUndoToast(`サブタスク「${snapshot.title}」を削除しました`, async () => {
      if (await isTrashItemGone(trashId)) return showUndoToast(TRASH_ALREADY_RESTORED_MESSAGE);
      await db.transaction("rw", db.todoTasks, db.trash, async () => {
        if (trashId) await db.trash.delete(trashId);
        if (await db.todoTasks.get(snapshot.id)) return;
        // 親が消えた・別のタスクのサブタスクになった時は、親なしの迷子や2段目を作らないよう通常のタスクとして戻す
        const parent = snapshot.parentTaskId ? await db.todoTasks.get(snapshot.parentTaskId) : undefined;
        if (snapshot.parentTaskId && (!parent || parent.parentTaskId)) {
          await db.todoTasks.add({ ...snapshot, parentTaskId: undefined, listId: parent?.listId ?? snapshot.listId });
        } else {
          await db.todoTasks.add({ ...snapshot, listId: parent?.listId ?? snapshot.listId });
        }
      });
    });
  }

  const subtaskActions: SubtaskActions = {
    open: (sub) => setDetailTaskId(sub.id),
    changeParent: (sub) => setParentPicker({ kind: "task", taskId: sub.id, reopenDetail: false }),
    promote: (sub) => void applyParentChange(sub.id, null),
    remove: (sub) => void deleteSubtaskWithUndo(sub),
    add: async (parent, title) => {
      const fresh = await db.todoTasks.get(parent.id);
      if (!fresh || fresh.parentTaskId) return;
      await createSubtask(fresh, { title });
    },
  };

  async function toggleSubtaskComplete(sub: TodoTask) {
    await db.todoTasks.update(sub.id, { completed: !sub.completed, completedAt: !sub.completed ? Date.now() : undefined });
  }

  async function updateSubtaskTitleInline(sub: TodoTask, title: string) {
    const trimmed = title.trim();
    if (!trimmed || trimmed === sub.title) return;
    await db.todoTasks.update(sub.id, { title: trimmed });
  }

  async function updateSubtaskDueDateInline(sub: TodoTask, dueDate: string) {
    await db.todoTasks.update(sub.id, { dueDate: dueDate || undefined });
  }

  async function updateSubtaskTagInline(sub: TodoTask, tag: string) {
    await db.todoTasks.update(sub.id, { tag: tag || undefined });
  }

  async function updateSubtaskImageInline(sub: TodoTask, imageDataUrl: string | undefined) {
    await db.todoTasks.update(sub.id, { imageDataUrl });
  }

  async function updateSubtaskMailInline(sub: TodoTask, mail: MailAttachmentFields | undefined) {
    await db.todoTasks.update(sub.id, {
      mailFileDataUrl: mail?.mailFileDataUrl,
      mailFileName: mail?.mailFileName,
      mailSubject: mail?.mailSubject,
    });
  }

  async function reorderSubtasks(subtasks: TodoTask[], oldIndex: number, newIndex: number) {
    const reordered = arrayMove(subtasks, oldIndex, newIndex);
    await db.transaction("rw", db.todoTasks, async () => {
      for (let i = 0; i < reordered.length; i++) {
        await db.todoTasks.update(reordered[i].id, { order: i });
      }
    });
  }

  // タスクの内容を案件タブに反映する（1度反映すると同じタスクからは再反映しない）
  // Todoタスクをメモの付箋に変換する(メモタブ側のconvertNoteToTodoの逆方向)。元のTodoは
  // 残したまま、内容をコピーした付箋を追加するだけの非破壊的な操作にする。サブタスクが
  // あればチェックリスト付箋(親タスク+各サブタスクの完了状態をそのまま反映)、無ければ
  // タイトル・次の行動・メモをまとめたテキスト付箋にする
  async function convertTodoToMemo(task: TodoTask, taskSubtasks: TodoTask[]) {
    let board = await db.memoBoards.orderBy("order").first();
    if (!board) {
      board = { id: uid(), title: "メモ", order: 0, createdAt: Date.now() };
      await db.memoBoards.add(board);
    }
    const existingCount = await db.memoNotes.where("boardId").equals(board.id).count();
    const offset = (existingCount * 24) % 220;
    const now = Date.now();
    const hasSubtasks = taskSubtasks.length > 0;
    const text = hasSubtasks ? "" : [task.title, task.action, task.notes].filter(Boolean).join("\n\n");
    // 内容量(テキストの行数・チェックリストの項目数)に応じて、あとから手を加えずに
    // ちょうど収まる高さを見積もる
    const height = hasSubtasks ? estimateChecklistNoteHeight(taskSubtasks.length + 1) : estimateTextNoteHeight(text);
    const note: MemoNote = {
      id: uid(),
      boardId: board.id,
      x: 40 + offset,
      y: 40 + offset,
      width: 220,
      height,
      color: DEFAULT_MEMO_NOTE_COLOR,
      text,
      order: existingCount + 1,
      createdAt: now,
      updatedAt: now,
      isChecklist: hasSubtasks,
      checklistItems: hasSubtasks
        ? [
            { id: uid(), text: task.title, done: task.completed },
            ...taskSubtasks.map((s) => ({ id: uid(), text: s.title, done: s.completed })),
          ]
        : undefined,
    };
    await db.memoNotes.add(note);
    showUndoToast(`「${task.title}」をメモに変換しました`, async () => {
      await db.memoNotes.delete(note.id);
    });
  }

  async function reflectToProject(task: TodoTask, category: string, workName: string) {
    if (task.projectId) return;
    const item: ProjectItem = {
      id: uid(),
      title: task.title,
      category,
      workName,
      dueDate: task.dueDate ?? today,
      createdAt: Date.now(),
    };
    await db.projects.add(item);
    await db.todoTasks.update(task.id, { projectId: item.id });
    showUndoToast(`「${task.title}」を案件に追加しました`, async () => {
      // WBS・先行案件の参照もまとめて外す
      await deleteProjectCascade(item.id);
      // 別の案件へ反映し直していたら、その紐づけは残す
      const cur = await db.todoTasks.get(task.id);
      if (cur?.projectId === item.id) await db.todoTasks.update(task.id, { projectId: undefined });
    });
  }

  // Todoタスクを本日の作業に追加する。同じタスクを紐付けたDailyTask(todoTaskId)を作り、
  // 作業側から元のTodoを表示・完了・編集できるようにする
  async function addTaskToToday(task: TodoTask, category: string, workName: string) {
    const { added } = await addTodosToToday([{ task, category, workName }], today);
    if (added.length === 0) {
      showUndoToast(`「${task.title}」は今日すでに予定に入っています`);
      return;
    }
    // 押しても画面が変わらず、入ったのか分からなかった
    showUndoToast(`「${workName}」を本日の作業（予定）に追加しました`, async () => {
      await undoAddTodosToToday(added.map((t) => t.id));
    });
  }

  function downloadTemplate() {
    downloadTextFile("todo_template.csv", todoCsvTemplate());
  }

  function exportCsv() {
    if (!allTasks || !lists) return;
    downloadTextFile(`todo_${today}.csv`, todoTasksToCsv(allTasks, lists));
  }

  async function importCsv(file: File) {
    const text = await readTextFile(file);
    const { rows, errors } = parseTodoCsv(text);
    setImportErrors(errors);
    if (rows.length === 0) {
      setImportResult("");
      return;
    }
    // 親(parentId)の列があるCSVの時だけ親を書き換える(列の無いCSVで既存のサブタスクが親から外れないように)
    const header = parseCsvLine(csvLines(text)[0] ?? "").map((h) => h.trim().replace(/^\uFEFF/, ""));
    const { created, updated, listsCreated, errors: rowErrors } = await upsertTodoFromCsv(rows, {
      hasParentColumn: header.includes("parentId"),
    });
    if (rowErrors.length > 0) setImportErrors([...errors, ...rowErrors]);
    setImportResult(`${created}件を新規追加、${updated}件を更新しました（新規リスト${listsCreated}件）。`);
  }

  const listLabel = (key: ViewKey) => {
    if (key === "myday") return "マイデイ";
    if (key === "important") return "重要";
    if (key === "planned") return "期限日";
    if (key === "overdue") return "期限切れ";
    if (key === "waiting") return "返事待ち";
    return lists?.find((l) => l.id === key.slice(5))?.title ?? "";
  };

  const panelTitle = searchActive ? `検索結果（${visibleTasks.length}件）` : listLabel(view);

  // ガントチャート用データ（開始日があればそこから、なければ作成日〜期日のバー）
  const { ganttStart, ganttTotalDays, ganttRows } = useMemo(() => {
    const list = tasksForTimeline;
    if (list.length === 0) return { ganttStart: today, ganttTotalDays: 1, ganttRows: [] as { task: TodoTask; barStart: number; barEnd: number; overdue: boolean }[] };
    let start = today;
    let end = today;
    for (const t of list) {
      const barStartStr = t.startDate ?? todayStr(new Date(t.createdAt));
      if (barStartStr < start) start = barStartStr;
      if (t.dueDate! < start) start = t.dueDate!;
      if (t.dueDate! > end) end = t.dueDate!;
    }
    end = todayStr(new Date(new Date(end + "T00:00:00").getTime() + 2 * 86400000));
    const total = Math.max(daysBetweenDateStrs(start, end), 1);
    const rows = list.map((t) => {
      // 開始日(または作成日)が期日より後になっているタスク(期日を過ぎてから登録された
      // 期限切れタスク等)でも、バーが開始日側に潰れて期日が見えなくなることがないよう、
      // 2つの日付のうち早い方・遅い方でバーの左端・右端を決める
      const barStartStr = t.startDate ?? todayStr(new Date(t.createdAt));
      const a = daysBetweenDateStrs(start, barStartStr);
      const b = daysBetweenDateStrs(start, t.dueDate!);
      const overdue = !t.completed && t.dueDate! < today;
      return { task: t, barStart: Math.min(a, b), barEnd: Math.max(a, b), overdue };
    });
    return { ganttStart: start, ganttTotalDays: total, ganttRows: rows };
  }, [tasksForTimeline, today]);

  const ganttTodayIndex = daysBetweenDateStrs(ganttStart, today);
  const ganttDayMarks = Array.from({ length: ganttTotalDays + 1 }, (_, i) => i);
  const labelStepDays = Math.max(1, Math.ceil(MIN_LABEL_SPACING_PX / pxPerDay));

  function zoomIn() {
    setPxPerDay((v) => Math.min(MAX_PX_PER_DAY, +(v * 1.4).toFixed(2)));
  }
  function zoomOut() {
    setPxPerDay((v) => Math.max(MIN_PX_PER_DAY, +(v / 1.4).toFixed(2)));
  }
  function fitToView() {
    const containerWidth = scrollRef.current?.clientWidth ?? 0;
    if (containerWidth <= 0 || ganttTotalDays <= 0) return;
    const fit = Math.max(0, containerWidth - 24) / ganttTotalDays;
    setPxPerDay(Math.min(MAX_PX_PER_DAY, Math.max(MIN_PX_PER_DAY, +fit.toFixed(3))));
  }

  // 「今日」を初期位置にする設定の場合、ガントチャート表示時・拡大縮小時に
  // 今日の位置が見える所までスクロールする(「一番古い期日」の場合は既定の左端=0のままにする)
  useEffect(() => {
    if (displayMode !== "gantt") return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollLeft = ganttAnchor === "today" ? Math.max(0, ganttTodayIndex * pxPerDay - el.clientWidth / 2) : 0;
  }, [displayMode, ganttAnchor, ganttTodayIndex, pxPerDay, ganttTotalDays]);

  // パネル見出しの「⚙ リスト」(スマホだけ畳む)の中身
  const showSortControl = visibleTasks.length > 0 && displayMode === "list" && !!currentListId && !searchActive;
  const hasListMenu = showSortControl || archivedCount > 0 || showArchived || (!!currentListId && !searchActive);

  // 一覧の上の1行追加。Enterで今のビュー・リストへ足す。「明日」「金曜まで」「@分類」「！」は parseCompose で受け取る
  async function quickAdd() {
    const raw = quickTitle.trim();
    if (!raw || quickAddBusyRef.current) return;
    const targetListId = currentListId || lists?.[0]?.id;
    if (!targetListId) return;
    // 連打したEnterで同じタスクが2件入らないよう、書き込みが終わるまで次を受け付けない
    quickAddBusyRef.current = true;
    try {
      await quickAddInner(raw, targetListId);
    } finally {
      quickAddBusyRef.current = false;
    }
  }

  async function quickAddInner(raw: string, targetListId: string) {
    // 「＞親の名前の一部 件名」なら、このリストで名前が1件だけ当たる親のサブタスクにする
    const prefix = parseParentPrefix(raw);
    let fallbackNote = "";
    if (prefix) {
      const fresh = await db.todoTasks.where("listId").equals(targetListId).toArray();
      const found = findParentCandidates(fresh, targetListId, prefix.parentQuery);
      if (found.length === 1) {
        const parent = found[0];
        const parsed = parseCompose(prefix.rest, today);
        const sub = await createSubtask(parent, {
          title: parsed.title || prefix.rest,
          category: parsed.category,
          dueDate: parsed.dueDate,
          estimateMinutes: parsed.estimateMin,
          ...(parsed.important ? { important: true } : {}),
        });
        setQuickTitle("");
        showUndoToast(`「${sub.title}」を「${parent.title}」のサブタスクに追加しました`);
        return;
      }
      fallbackNote =
        found.length === 0
          ? `「${prefix.parentQuery}」に当たる親タスクがこのリストに無いため、通常のタスクとして追加しました`
          : `「${prefix.parentQuery}」に当たる親タスクが${found.length}件あり決められないため、通常のタスクとして追加しました`;
    }
    const parsed = parseCompose(raw, today);
    const title = parsed.title || raw;
    const id = uid();
    const dueDate = parsed.dueDate;
    const order = dueDate ? await computeDateOrderedPosition(targetListId, id, dueDate) : await shiftSiblingsForTopInsert(targetListId);
    const task: TodoTask = {
      id,
      listId: targetListId,
      title,
      category: parsed.category,
      dueDate,
      // 「30分」などの見込み時間も受け取る(計測を始める時の想定時間に使う)
      estimateMinutes: parsed.estimateMin,
      important: parsed.important || view === "important",
      completed: false,
      order,
      createdAt: Date.now(),
      // 期日を今日にしたもの・マイデイで足したものはマイデイに入れる
      myDayDate: view === "myday" || dueDate === today ? today : undefined,
    };
    await db.todoTasks.add(task);
    setQuickTitle("");
    if (fallbackNote) showUndoToast(fallbackNote);
    else notifyIfHidden(task);
  }

  return (
    // data-look: 一覧の見た目(classic=今のまま / calm=色を整える / title=件名を先に)。違いは globals.css の [data-look] だけに置く
    <div className="flex flex-col gap-4" data-look={look}>
      <TodoLookSwitch look={look} onChange={setLook} empty={allTasks !== undefined && allTasks.length === 0} />
      {/* 表示の切り替え(マイデイ・重要・リスト…)。スマホでは何段にも折り返してタスクが下へ押し出されて
          いたので、狭い画面では1行の横スクロールにする */}
      <div className="scroll-fade-right -mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap [&>*]:shrink-0 [&_button]:whitespace-nowrap">
        {!bottomViewBar &&
          (["myday", "important", "planned"] as ViewKey[]).map((v) => {
            const count = v === "myday" ? mydayCount : v === "important" ? importantCount : plannedCount;
            return (
              <button
                key={v}
                onClick={() => setView(v)}
                className={view === v ? "btn-pill px-3.5 py-1.5 text-xs" : "btn-pill-outline px-3.5 py-1.5 text-xs"}
              >
                <IconLabel text={v === "myday" ? "☀ マイデイ" : v === "important" ? "★ 重要" : "📅 期限日"} />
                {count > 0 && `（${count}）`}
              </button>
            );
          })}
        {!bottomViewBar && (
          <button
            onClick={() => setView("overdue")}
            className={view === "overdue" ? "btn-pill px-3.5 py-1.5 text-xs" : "btn-pill-outline px-3.5 py-1.5 text-xs"}
          >
            <Icon emoji="⚠" /> 期限切れ{overdueCount > 0 && `（${overdueCount}）`}
          </button>
        )}
        {!bottomViewBar && (
          <button
            onClick={() => setView("waiting")}
            className={view === "waiting" ? "btn-pill px-3.5 py-1.5 text-xs" : "btn-pill-outline px-3.5 py-1.5 text-xs"}
            title={`対応状況が「${waitingTags.join("・")}」のToDo(相手の返事待ち)を、待っている日数の長い順に並べます`}
          >
            <Icon emoji="⏳" /> 返事待ち{waitingTasks.length > 0 && `（${waitingTasks.length}）`}
          </button>
        )}
        {(lists ?? []).map((l) => (
          <div key={l.id} className="flex items-center">
            <button
              onClick={() => setView(`list:${l.id}`)}
              className={view === `list:${l.id}` ? "btn-pill px-3.5 py-1.5 text-xs" : "btn-pill-outline px-3.5 py-1.5 text-xs"}
            >
              {l.title}
            </button>
          </div>
        ))}
        {showNewList ? (
          <div className="flex items-center gap-1">
            <input
              autoFocus
              value={newListTitle}
              onChange={(e) => setNewListTitle(e.target.value)}
              onKeyDown={(e) => isSubmitEnter(e) && addList()}
              placeholder="リスト名"
              className="w-32 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-sm text-cream"
            />
            <button className="btn-pill text-xs" onClick={addList}>
              追加
            </button>
            <button className="btn-pill-outline text-xs" onClick={() => setShowNewList(false)}>
              ×
            </button>
          </div>
        ) : simpleButtons ? (
          <button
            className="btn-pill-outline px-3 py-2 text-base"
            onClick={() => setShowNewList(true)}
            title="新しいリストを追加"
            aria-label="新しいリストを追加"
          >
            ➕
          </button>
        ) : (
          <button className="btn-pill-outline text-sm" onClick={() => setShowNewList(true)}>
            + 新しいリスト
          </button>
        )}
      </div>

      {/* 検索・3つの絞り込み・保存済みビューで画面の上半分が埋まり、肝心のタスクが
          見えるまでスクロールが要るため、条件を何も使っていない間は折りたたんでおく。
          絞り込み中は開いたままにして、何で絞っているか隠れないようにする */}
      <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
        <button
          className={searchActive ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
          onClick={() => setFiltersOpen((v) => !v)}
          aria-expanded={filtersOpen || searchActive}
        >
          <IconLabel text={`🔍 絞り込み${activeFilterCount > 0 ? `（${activeFilterCount}）` : ""} ${filtersOpen || searchActive ? "▲" : "▼"}`} />
        </button>
        {!filtersOpen && !searchActive && savedViews.length > 0 && (
          <span className="text-xs text-cream/40">保存済みビュー {savedViews.length}件</span>
        )}
        {/* 別のAIとのやり取り・CSVの取り込み/書き出しも同じ行に並べ、上部の段数を減らす。
            スマホでは右寄せのまま折り返すと段がガタつくので、1段まるごと使って同じ幅で並べる */}
        <span className="flex w-full gap-2 sm:ml-auto sm:w-auto [&>button]:flex-1 [&>button]:whitespace-nowrap sm:[&>button]:flex-none">
          <button
            className="btn-pill-outline text-xs"
            onClick={() => setShowProgressSync(true)}
            title="別のAI(Claudeなど)に案件・ToDoの進捗を登録してもらう"
          >
            <IconLabel text="🤖 AIと進捗をやり取り" />
          </button>
          {showCsvTools && (
            <button className="btn-pill-outline text-xs" onClick={() => setCsvMenuOpen((v) => !v)} aria-expanded={csvMenuOpen}>
              <IconLabel text={`📂 取り込み・書き出し ${csvMenuOpen ? "▲" : "▼"}`} />
            </button>
          )}
        </span>
      </div>

      <div className={`flex-wrap items-center gap-2 ${filtersOpen || searchActive ? "flex" : "hidden"}`}>
        <input
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="🔍 タスクを検索"
          className="min-w-[10rem] flex-1 rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
        />
        <select
          value={filterTag}
          onChange={(e) => {
            setFilterTag(e.target.value);
            setFilterTagsMulti([]);
          }}
          className="rounded-lg border border-cream/20 bg-ink px-2 py-2 text-xs text-cream"
        >
          <option value="">対応状況: すべて</option>
          {tagOptions.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        {filterTagsMulti.length > 0 && (
          <span className="flex items-center gap-1 rounded-lg border border-cream/20 bg-ink px-2 py-2 text-xs text-cream">
            対応状況: {filterTagsMulti.join(" / ")}
            <button className={`${TOUCH_HIT} text-cream/40 hover:text-alert`} onClick={() => setFilterTagsMulti([])} aria-label="対応状況の条件を解除">
              ✕
            </button>
          </span>
        )}
        <select
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value)}
          className="rounded-lg border border-cream/20 bg-ink px-2 py-2 text-xs text-cream"
        >
          <option value="">分類: すべて</option>
          {categoryOptions.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          value={filterCustomer}
          onChange={(e) => setFilterCustomer(e.target.value)}
          className="rounded-lg border border-cream/20 bg-ink px-2 py-2 text-xs text-cream"
        >
          <option value="">客先: すべて</option>
          {customerOptions.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        {searchActive && (
          <button
            className="btn-pill-outline text-xs"
            onClick={clearFilters}
          >
            クリア
          </button>
        )}
      </div>

      {(filtersOpen || searchActive) &&
        (savedViews.length > 0 || filterTag || filterTagsMulti.length > 0 || filterCategory || filterCustomer) && (
        <div className="flex flex-wrap items-center gap-2">
          {savedViews.length > 0 && <span className="text-xs text-cream/40">保存済みビュー:</span>}
          {savedViews.map((v) => (
            <div key={v.id} className="flex items-center gap-1 rounded-full border border-cream/20 py-1 pl-1 pr-2">
              <button className="rounded-full px-2 py-0.5 text-xs text-cream hover:bg-cream/10" onClick={() => applySavedView(v)}>
                {v.name}
              </button>
              <button className={`${TOUCH_HIT} text-cream/30 hover:text-alert`} onClick={() => deleteSavedView(v.id)} aria-label={`${v.name}を削除`}>
                ✕
              </button>
            </div>
          ))}
          {(filterTag || filterTagsMulti.length > 0 || filterCategory || filterCustomer) && (
            <button className="btn-pill-outline text-xs" onClick={() => setNamingView(true)}>
              + この条件を保存
            </button>
          )}
          {namingView && <SavedViewNameDialog onSubmit={saveCurrentAsView} onClose={() => setNamingView(false)} />}
        </div>
      )}

      {showCsvTools && csvMenuOpen && (
        <div className="flex flex-wrap justify-end gap-2">
          <button className="btn-pill-outline text-sm" onClick={downloadTemplate}>
            CSVテンプレート
          </button>
          <button className="btn-pill-outline text-sm" onClick={exportCsv}>
            CSVエクスポート
          </button>
          <button className="btn-pill-outline text-sm" onClick={() => fileInputRef.current?.click()}>
            CSVインポート
          </button>
          <button className="btn-pill-outline text-sm" onClick={() => setShowGuideImport(true)}>
            <IconLabel text="📋 ガイド貼り付けインポート" />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) importCsv(file);
              e.target.value = "";
            }}
          />
        </div>
      )}

      {importResult && <p className="text-xs text-cream/70">{importResult}</p>}
      {importErrors.length > 0 && (
        <div className="panel border border-alert/40 p-3 text-xs text-alert">
          {importErrors.map((e, i) => (
            <div key={i}>{e}</div>
          ))}
        </div>
      )}

      <div className="panel p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-cream/10 pb-3">
          <h2 className="font-display text-lg font-bold">{panelTitle}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <button
              className="btn-pill-outline text-xs"
              onClick={() => setShowWeeklyReview(true)}
              title="期日切れ・期日未設定のまま放置されたToDoを1件ずつ見直します"
            >
              <IconLabel text="📋 週次レビュー" />
            </button>
            {/* 表示切替(リスト/かんばん/ガント等)や選択モードは、このビューに1件も
                無い間は切り替える対象自体が無く、押しても空の盤面が出るだけになる。
                「タスクを追加」だけが押せれば足りるので畳んでおく */}
            {visibleTasks.length > 0 && (
              <>
                {/* 5つの表示形式のボタンはスマホでは2段を使うので、狭い画面では選択欄にする */}
                <span className="relative inline-flex sm:hidden">
                  <select
                    value={displayMode}
                    onChange={(e) => setDisplayMode(e.target.value as DisplayMode)}
                    className="appearance-none rounded-full border border-cream/20 bg-ink py-1.5 pl-3 pr-7 text-xs text-cream"
                    aria-label="表示形式"
                  >
                    {(["list", "kanban", "gantt", "calendar", "tree"] as DisplayMode[]).map((m) => (
                      <option key={m} value={m}>
                        {m === "list" ? "リスト" : m === "kanban" ? "かんばん" : m === "gantt" ? "ガント" : m === "calendar" ? "カレンダー" : "系統図"}
                      </option>
                    ))}
                  </select>
                  {/* appearance-none で消えた▼の代わり。どのモードでも出す(押せるのは select 本体) */}
                  <svg
                    className="pointer-events-none absolute right-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-cream/60"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5.5 8l4.5 4.5L14.5 8" />
                  </svg>
                </span>
                {(["list", "kanban", "gantt", "calendar", "tree"] as DisplayMode[]).map((m) => (
                  <button
                    key={m}
                    onClick={() => setDisplayMode(m)}
                    className={`${displayMode === m ? "btn-pill text-xs" : "btn-pill-outline text-xs"} hidden sm:inline-flex`}
                  >
                    {m === "list"
                      ? "リスト"
                      : m === "kanban"
                        ? "かんばん"
                        : m === "gantt"
                          ? "ガント"
                          : m === "calendar"
                            ? "カレンダー"
                            : "系統図"}
                  </button>
                ))}
                {(displayMode === "gantt" || displayMode === "calendar" || displayMode === "tree") && (
                  <label className="ml-2 flex items-center gap-1.5 text-xs text-cream/60">
                    <input
                      type="checkbox"
                      checked={showCompletedInTimeline}
                      onChange={(e) => setShowCompletedInTimeline(e.target.checked)}
                      className="h-4 w-4 rounded border-cream/30 bg-ink accent-cream"
                    />
                    完了済みも表示
                  </label>
                )}
                {displayMode === "list" && view !== "overdue" && (
                  <button
                    onClick={() => {
                      setBulkSelectionMode((v) => !v);
                      setSelectedTaskIds(new Set());
                    }}
                    className={bulkSelectionMode ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                  >
                    <IconLabel text="☑ 選択モード" />
                  </button>
                )}
              </>
            )}
            {/* 並び替え・アーカイブ済み・リストの削除はたまにしか使わないので、スマホでは「⚙ リスト」に畳む。
                広い画面(sm以上)では display:contents で従来どおり同じ行に並べる */}
            {hasListMenu && (
              <button
                className={`${listMenuOpen ? "btn-pill" : "btn-pill-outline"} text-xs sm:hidden`}
                onClick={() => setListMenuOpen((v) => !v)}
                aria-expanded={listMenuOpen}
              >
                <IconLabel text={`⚙ リスト ${listMenuOpen ? "▲" : "▼"}`} />
              </button>
            )}
            {hasListMenu && (
              <div
                className={`${listMenuOpen ? "flex" : "hidden"} w-full flex-wrap items-center gap-2 rounded-lg border border-cream/10 p-2 sm:contents`}
              >
                {showSortControl && (
                  <label className="flex items-center gap-1.5 text-xs text-cream/60 sm:ml-2">
                    並び替え:
                    <select
                      value={sortMode}
                      onChange={(e) => setSortModeStr(e.target.value)}
                      className="rounded-lg border border-cream/20 bg-ink px-2 py-1 text-xs text-cream"
                    >
                      {(Object.keys(TODO_SORT_MODE_LABELS) as TodoSortMode[]).map((m) => (
                        <option key={m} value={m}>
                          {TODO_SORT_MODE_LABELS[m]}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {(archivedCount > 0 || showArchived) && (
                  <button
                    onClick={() => setShowArchivedStr(showArchived ? "false" : "true")}
                    className={showArchived ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                    title="完了後にアーカイブしたタスクを、通常の一覧・検索に含めるかどうかを切り替えます"
                  >
                    🗄 アーカイブ済み（{archivedCount}）: {showArchived ? "表示中" : "非表示"}
                  </button>
                )}
                {currentListId && !searchActive && (
                  <button className="text-xs text-alert" onClick={() => deleteList(currentListId)}>
                    このリストを削除
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="mb-3 flex items-center gap-2">
          {/* いつも出しておく1行追加。細かく決めたい時は右の「+ タスクを追加」で窓を開く */}
          <input
            value={quickTitle}
            onChange={(e) => setQuickTitle(e.target.value)}
            onKeyDown={(e) => {
              // 日本語変換の確定のEnterでは追加しない
              if (isSubmitEnter(e)) void quickAdd();
            }}
            placeholder="＋ すぐ追加（Enter）"
            aria-label="すばやく追加"
            title="「明日」「金曜まで」などの期限、「@分類」、「30分」(見込み時間)、末尾の「！」(重要)も読み取ります。「＞親の名前の一部 件名」でその親のサブタスクになります"
            className="min-w-0 flex-1 rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
          />
          <button className="btn-pill-outline shrink-0 text-sm" onClick={() => setShowAddTaskForm(true)}>
            + タスクを追加
          </button>
        </div>
        {/* 入力欄は一覧の中に並べず、独立したポップアップで受ける。
            件名のほかに期日・対応状況・分類・客先と入力欄が多く、一覧の上に
            横並びで畳み込むと折り返して読みにくいうえ、一覧そのものを押し下げていた */}
        {showAddTaskForm && (
          <Modal title="タスクを追加" onClose={() => setShowAddTaskForm(false)}>
            <div className="flex flex-col gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-xs text-cream/60">件名</span>
                <input
                  ref={newTaskTitleRef}
                  autoFocus
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  onKeyDown={(e) => isSubmitEnter(e) && addTask()}
                  placeholder="やることを一言で"
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-cream/60">アクション（任意）</span>
                <input
                  value={newTaskAction}
                  onChange={(e) => setNewTaskAction(e.target.value)}
                  onKeyDown={(e) => isSubmitEnter(e) && addTask()}
                  placeholder="次にとる具体的な動き"
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-cream/60">期日（任意）</span>
                <span className="-mt-0.5 text-[11px] text-cream/40">
                  設定するとリスト内で期日順の位置に入ります
                </span>
                <input
                  type="date"
                  value={newTaskDueDate}
                  onChange={(e) => setNewTaskDueDate(e.target.value)}
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                />
                <DueDateLoadWarning dateStr={newTaskDueDate} />
              </label>
              {(lists ?? []).length > 1 && (
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-cream/60">追加先のリスト</span>
                  <select
                    value={newTaskParent ? newTaskParent.listId : newTaskListId || currentListId || lists?.[0]?.id || ""}
                    onChange={(e) => setNewTaskListId(e.target.value)}
                    // 親を選んでいる間は親のリストに入るので選べない
                    disabled={!!newTaskParent}
                    className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream disabled:opacity-60"
                  >
                    {(lists ?? []).map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="flex flex-col gap-1">
                <span className="text-xs text-cream/60">対応状況</span>
                <select
                  value={newTaskTagMode}
                  onChange={(e) => setNewTaskTagMode(e.target.value)}
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                >
                  <option value={NO_TAG_VALUE}>対応状況なし</option>
                  {tagOptions.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                  <option value={CUSTOM_TAG_VALUE}>＋ 新しい対応状況...</option>
                </select>
              </label>
              {newTaskTagMode === CUSTOM_TAG_VALUE && (
                <input
                  value={newTaskCustomTag}
                  onChange={(e) => setNewTaskCustomTag(e.target.value)}
                  placeholder="対応状況名"
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                />
              )}
              <label className="flex flex-col gap-1">
                <span className="text-xs text-cream/60">分類</span>
                <select
                  value={newTaskCategoryMode}
                  onChange={(e) => setNewTaskCategoryMode(e.target.value)}
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                >
                  <option value={NO_CATEGORY_VALUE}>分類なし</option>
                  {categoryOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                  <option value={CUSTOM_CATEGORY_VALUE}>＋ 新しい分類...</option>
                </select>
              </label>
              {newTaskCategoryMode === CUSTOM_CATEGORY_VALUE && (
                <input
                  value={newTaskCustomCategory}
                  onChange={(e) => setNewTaskCustomCategory(e.target.value)}
                  placeholder="分類名"
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                />
              )}
              <label className="flex flex-col gap-1">
                <span className="text-xs text-cream/60">客先</span>
                <select
                  value={newTaskCustomerMode}
                  onChange={(e) => setNewTaskCustomerMode(e.target.value)}
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                >
                  <option value={NO_CUSTOMER_VALUE}>客先なし</option>
                  {customerOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                  <option value={CUSTOM_CUSTOMER_VALUE}>＋ 新しい客先...</option>
                </select>
              </label>
              {newTaskCustomerMode === CUSTOM_CUSTOMER_VALUE && (
                <input
                  value={newTaskCustomCustomer}
                  onChange={(e) => setNewTaskCustomCustomer(e.target.value)}
                  placeholder="客先名"
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                />
              )}
              {/* 親を選ぶと、このタスクをその親のサブタスクとして追加する(親のリストに入る)。
                  サブタスクは1段までなので、親を選んでいる間は下のサブタスクの下書きは出さない */}
              <div className="flex flex-col gap-1">
                <span className="text-xs text-cream/60">親タスク（任意）</span>
                {newTaskParent ? (
                  <div className="flex items-center gap-2 rounded-lg border border-cream/20 bg-ink px-3 py-2" data-testid="new-task-parent">
                    <span className="min-w-0 flex-1 truncate text-sm text-cream">{newTaskParent.title}</span>
                    <span className="chip shrink-0">{listTitleById.get(newTaskParent.listId) ?? ""}</span>
                    <button type="button" className="text-xs text-cream/60 underline" onClick={() => setParentPicker({ kind: "new" })}>
                      変更
                    </button>
                    <button
                      type="button"
                      className={`${TOUCH_HIT} text-cream/40 hover:text-alert`}
                      onClick={() => setNewTaskParentId("")}
                      aria-label="親タスクを外す"
                    >
                      ✕
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn-pill-outline self-start text-xs"
                    onClick={() => setParentPicker({ kind: "new" })}
                  >
                    親タスクを選ぶ…
                  </button>
                )}
              </div>
              {/* サブタスクは登録時にまとめて決められるようにする。
                  やることを書き出す時点で手順が頭にあることが多く、
                  追加してから詳細を開き直して1件ずつ足すのは二度手間になるため。
                  親タスクがまだ無いので、ここでは名前を並べておくだけにして、
                  「追加」を押した瞬間に親と一緒に書き込む */}
              <div className={`flex-col gap-1.5 ${newTaskParent ? "hidden" : "flex"}`}>
                <span className="text-xs text-cream/60">サブタスク（任意）</span>
                {newTaskSubtasks.map((sub, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="text-cream/30">└</span>
                    <input
                      value={sub}
                      onChange={(e) =>
                        setNewTaskSubtasks((prev) => prev.map((s, j) => (j === i ? e.target.value : s)))
                      }
                      className="flex-1 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-sm text-cream"
                    />
                    <button
                      className={`${TOUCH_HIT} text-cream/40 hover:text-alert`}
                      onClick={() => setNewTaskSubtasks((prev) => prev.filter((_, j) => j !== i))}
                      aria-label={`${sub}を外す`}
                    >
                      ✕
                    </button>
                  </div>
                ))}
                <div className="flex items-center gap-2">
                  <span className="text-cream/30">└</span>
                  <input
                    value={newTaskSubtaskDraft}
                    onChange={(e) => setNewTaskSubtaskDraft(e.target.value)}
                    onKeyDown={(e) => {
                      // ここでのEnterは「次のサブタスクへ」。タスクそのものの追加は起こさない
                      if (!isSubmitEnter(e)) return;
                      e.preventDefault();
                      commitSubtaskDraft();
                    }}
                    placeholder="手順を1行ずつ（Enterで次の行）"
                    className="flex-1 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-sm text-cream"
                  />
                  <button
                    className="btn-pill-outline text-xs"
                    onClick={commitSubtaskDraft}
                    disabled={!newTaskSubtaskDraft.trim()}
                  >
                    行を足す
                  </button>
                </div>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <button className="btn-pill text-sm" onClick={() => addTask()} disabled={!newTaskTitle.trim()}>
                  追加
                </button>
                {/* 続けて何件も入れることのほうが多いので、閉じずに次を入力できる道も残す。
                    リスト・対応状況・分類・客先はそのままにして、件名だけ空にする */}
                <button
                  className="btn-pill-outline text-sm"
                  onClick={() => addTask({ keepOpen: true })}
                  disabled={!newTaskTitle.trim()}
                  title="追加したあともこの画面を開いたままにして、続けて入力します"
                >
                  追加して続ける
                </button>
                <button className="btn-pill-outline text-sm" onClick={() => setShowAddTaskForm(false)}>
                  閉じる
                </button>
              </div>
            </div>
          </Modal>
        )}

        {/* 育成選手モード: 一覧を読み下す前に、スカウト部の状況を一枚で見せる。
            階級ごとの人数と最優先ターゲットが分かれば、どこに人が溜まっているかが形で掴める */}
        {sectionThemedMode === "powerpro" && (() => {
          const board = buildScoutBoard(allTasks ?? [], today);
          const PW = powerproWordsFor(sectionWording);
          const top = board.top;
          return (
            <DraftBoard
              tiers={board.tiers}
              topName={top?.title ?? null}
              topCategory={top?.category ?? null}
              topGrade={top?.grade ?? "C"}
              topDays={top?.days ?? null}
              topLabel={top ? (sectionWording ? top.label : top.labelPlain) : ""}
              active={board.active}
              signed={board.signed}
              labels={{
                title: PW.draftTitle,
                target: PW.draftTarget,
                active: PW.draftActive,
                signed: PW.draftSigned,
                noTarget: PW.draftNoTarget,
              }}
              className="mb-3 overflow-hidden rounded-xl"
            />
          );
        })()}

        {displayMode === "calendar" ? (
          <TodoCalendarView tasks={tasksForTimeline} subtasks={subtasksForTimeline} today={today} />
        ) : displayMode === "tree" ? (
          <PedigreeTable nodes={todoTree} groupLabels={todoTreeGroupLabels} />
        ) : displayMode === "kanban" ? (
          <KanbanBoard
            tasks={visibleTasks}
            subtasksByParent={subtasksByParent}
            axis={kanbanAxis}
            onAxisChange={setKanbanAxis}
            tagOptions={tagOptions}
            categoryOptions={categoryOptions}
            autoImportantTag={autoImportantTag}
            onMoveTask={setTaskColumnValue}
            onOpenDetail={(task) => setDetailTaskId(task.id)}
          />
        ) : displayMode === "gantt" ? (
          <div>
            {ganttRows.length === 0 ? (
              <p className="px-1 py-4 text-sm text-cream/50">
                {!showCompletedInTimeline && visibleTasks.some((t) => !!t.dueDate)
                  ? "表示するタスクがありません（完了済みのみのため。「完了済みも表示」をONにすると見られます）。"
                  : "期日が設定されたタスクはありません。"}
              </p>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-end gap-1">
                  <span className="mr-1 text-xs text-cream/50">初期位置</span>
                  <button
                    className={ganttAnchor === "today" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                    onClick={() => setGanttAnchor("today")}
                  >
                    今日
                  </button>
                  <button
                    className={ganttAnchor === "oldest" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                    onClick={() => setGanttAnchor("oldest")}
                  >
                    一番古い期日
                  </button>
                  <span className="mx-1 h-4 border-l border-cream/15" />
                  <button className="btn-pill-outline px-3 py-1.5 text-sm" onClick={zoomOut} aria-label="縮小">
                    －
                  </button>
                  <button className="btn-pill-outline px-3 py-1.5 text-sm" onClick={zoomIn} aria-label="拡大">
                    ＋
                  </button>
                  <button className="btn-pill-outline text-xs" onClick={fitToView}>
                    全体表示
                  </button>
                </div>
                <div className="flex">
                  <div className="w-28 shrink-0 pr-2 sm:w-40">
                    <div className="mb-2 h-6 border-b border-cream/20" />
                    {ganttRows.map((r) => (
                      <div
                        key={r.task.id}
                        className="flex flex-col justify-center overflow-hidden text-[11px] leading-tight text-cream/70"
                        style={{ height: ROW_H }}
                        title={r.task.title}
                      >
                        {r.task.customer && <span className="truncate text-cream/50">{r.task.customer}</span>}
                        <span className="truncate">{r.task.title}</span>
                      </div>
                    ))}
                  </div>
                  <div ref={scrollRef} className="min-w-0 flex-1 overflow-x-auto">
                    <div style={{ width: ganttTotalDays * pxPerDay + 24 }}>
                      <div className="relative mb-2 h-6 border-b border-cream/20 text-xs text-cream/50">
                        {ganttDayMarks
                          .filter((d) => d % labelStepDays === 0)
                          .map((d) => (
                            <div
                              key={d}
                              className="absolute top-0 border-l border-cream/10 pl-1"
                              style={{ left: d * pxPerDay }}
                            >
                              {formatDateJp(
                                todayStr(new Date(new Date(ganttStart + "T00:00:00").getTime() + d * 86400000))
                              )}
                            </div>
                          ))}
                      </div>
                      <div className="relative" style={{ height: ganttRows.length * ROW_H }}>
                        {ganttDayMarks
                          .filter((d) => d % labelStepDays === 0)
                          .map((d) => (
                            <div
                              key={d}
                              className="absolute top-0 bottom-0 border-l border-cream/5"
                              style={{ left: d * pxPerDay }}
                            />
                          ))}
                        <div
                          className="absolute top-0 bottom-0 border-l-2 border-alert/70"
                          style={{ left: ganttTodayIndex * pxPerDay }}
                        />
                        {ganttRows.map((r, idx) => {
                          const top = idx * ROW_H;
                          const left = r.barStart * pxPerDay;
                          const width = Math.max((r.barEnd - r.barStart) * pxPerDay, 3);
                          return (
                            <div key={r.task.id} className="absolute left-0 right-0" style={{ top, height: ROW_H }}>
                              <div
                                className={`absolute rounded ${
                                  r.task.completed ? "bg-cream/30" : r.overdue ? "bg-alert" : "bg-cream/70"
                                }`}
                                style={{ left, width, top: 9, height: 20 }}
                                title={`${r.task.title}（期日 ${r.task.dueDate}）`}
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
                <p className="mt-2 text-xs text-cream/40">赤い縦線が本日の位置です。バーは開始日（未設定の場合は登録日）から期日までの期間を表します。</p>
              </>
            )}
          </div>
        ) : view === "overdue" ? (
          <OverdueBulkList
            tasks={incompleteTasks}
            today={today}
            parentTitleById={parentTitleById}
            subtasksByParent={subtasksByParent}
            tagOptions={tagOptions}
            todoById={todoById}
            waitingTags={waitingTags}
            grouped={!searchActive}
            onComplete={(task) => void toggleComplete(task)}
            onCompleteBulk={completeOverdueBulk}
            selectedIds={selectedOverdueIds}
            onToggleSelect={toggleOverdueSelect}
            onSelectAll={selectAllOverdue}
            onClearSelection={clearOverdueSelection}
            rescheduleDate={bulkRescheduleDate}
            onRescheduleDateChange={setBulkRescheduleDate}
            onApplyReschedule={() => applyBulkReschedule(bulkRescheduleDate)}
            onQuickReschedule={(days) => applyBulkReschedule(todayStr(new Date(Date.now() + days * 86400000)))}
            onOpenDetail={(id) => setDetailTaskId(id)}
          />
        ) : (
          <>
            {bulkSelectionMode && (
              <div className="panel mb-3 flex flex-wrap items-center gap-2 p-3">
                <span className="text-xs text-cream/60">{selectedTaskIds.size}件選択中</span>
                <button
                  className="btn-pill-outline text-xs"
                  onClick={() => setSelectedTaskIds(new Set(incompleteTasks.map((t) => t.id)))}
                >
                  全選択
                </button>
                <button className="btn-pill-outline text-xs" onClick={() => setSelectedTaskIds(new Set())}>
                  選択解除
                </button>
                <select
                  disabled={selectedTaskIds.size === 0}
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) applyBulkTag(e.target.value);
                    e.target.value = "";
                  }}
                  className="rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-xs text-cream disabled:opacity-40"
                >
                  <option value="" disabled>
                    対応状況を変更...
                  </option>
                  {tagOptions.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                {(lists ?? []).length > 1 && (
                  <select
                    disabled={selectedTaskIds.size === 0}
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) applyBulkMoveList(e.target.value);
                      e.target.value = "";
                    }}
                    className="rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-xs text-cream disabled:opacity-40"
                  >
                    <option value="" disabled>
                      リストへ移動...
                    </option>
                    {(lists ?? []).map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.title}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  className="btn-pill-outline text-xs disabled:opacity-40"
                  disabled={selectedTaskIds.size === 0}
                  onClick={() => setParentPicker({ kind: "bulk", taskIds: [...selectedTaskIds] })}
                  title="選んだタスクを、ほかのタスクのサブタスクにします"
                >
                  サブタスクにする…
                </button>
                <button
                  className="btn-pill-outline text-xs disabled:opacity-40"
                  disabled={selectedTaskIds.size === 0}
                  onClick={applyBulkMyDay}
                >
                  ☀ マイデイに追加
                </button>
                <button
                  className="btn-pill-outline text-xs disabled:opacity-40"
                  disabled={selectedTaskIds.size === 0}
                  onClick={applyBulkComplete}
                >
                  ✓ 完了にする
                </button>
                <button
                  className="btn-pill-outline text-xs text-alert disabled:opacity-40"
                  disabled={selectedTaskIds.size === 0}
                  onClick={applyBulkDelete}
                >
                  削除
                </button>
              </div>
            )}
            {/* 親タスクのまとまりごとに、設定タブと同じ「島」(panel)として切り出す。
                親タスクとその自分のサブタスクは同じ島の中に入るので、どのサブタスクが
                どの親のものかが枠だけで読み取れる */}
            {/* 親タスクを掴むためのハンドル(⠿)は手動並び替えのときにしか出せない
                (期日順などで並んでいる最中に手で動かしても、次の再描画で元の位置へ戻ってしまうため)。
                サブタスク側のハンドルは常に出ているので、黙って消えていると
                「親はどこを掴むのか」が分からない。その場で切り替えられる形で理由を添える */}
            {reorderAvailableHere && !bulkSelectionMode && sortMode !== "manual" && incompleteTasks.length > 1 && (
              <p className="mb-2 text-xs text-cream/50">
                並び替えが「{TODO_SORT_MODE_LABELS[sortMode]}」のため、親タスクはドラッグで動かせません。
                <button className="ml-1 underline hover:text-cream/80" onClick={() => setSortModeStr("manual")}>
                  手動に切り替える
                </button>
              </p>
            )}
            <div className="space-y-2">
              {reorderEnabled && !bulkSelectionMode ? (
                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                  <SortableContext items={incompleteTasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
                    {incompleteTasks.map((task) => (
                      <SortableTaskBlock
                        key={task.id}
                        task={task}
                        subtasks={subtasksByParent.get(task.id) ?? []}
                        listTitle={searchActive ? listTitleById.get(task.listId) : undefined}
                        tagOptions={tagOptions}
                        onToggleComplete={() => toggleComplete(task)}
                        onToggleImportant={() => toggleImportant(task)}
                        onOpenDetail={() => setDetailTaskId(task.id)}
                        onToggleSubtask={toggleSubtaskComplete}
                        onUpdateSubtaskTitle={updateSubtaskTitleInline}
                        onUpdateSubtaskDueDate={updateSubtaskDueDateInline}
                        onUpdateSubtaskTag={updateSubtaskTagInline}
                        onUpdateSubtaskImage={updateSubtaskImageInline}
                        onUpdateSubtaskMail={updateSubtaskMailInline}
                        onReorderSubtasks={reorderSubtasks}
                        subtaskActions={subtaskActions}
                      />
                    ))}
                  </SortableContext>
                </DndContext>
              ) : (
                incompleteTasks.map((task) => (
                  <div key={task.id} className={TASK_ISLAND_CLASS}>
                    <TaskBlock
                      task={task}
                      subtasks={subtasksByParent.get(task.id) ?? []}
                      listTitle={searchActive ? listTitleById.get(task.listId) : undefined}
                      tagOptions={tagOptions}
                      onToggleComplete={() => toggleComplete(task)}
                      onToggleImportant={() => toggleImportant(task)}
                      onOpenDetail={() => setDetailTaskId(task.id)}
                      onToggleSubtask={toggleSubtaskComplete}
                      onUpdateSubtaskTitle={updateSubtaskTitleInline}
                      onUpdateSubtaskDueDate={updateSubtaskDueDateInline}
                      onUpdateSubtaskTag={updateSubtaskTagInline}
                      onUpdateSubtaskImage={updateSubtaskImageInline}
                      onUpdateSubtaskMail={updateSubtaskMailInline}
                      onReorderSubtasks={reorderSubtasks}
                      subtaskActions={subtaskActions}
                      selectionMode={bulkSelectionMode}
                      selected={selectedTaskIds.has(task.id)}
                      onToggleSelect={() => toggleTaskSelect(task.id)}
                    />
                  </div>
                ))
              )}
              {incompleteTasks.length === 0 &&
                (allTasks === undefined ? (
                  // 読み込み中は「空」を一瞬見せない(小さな仮置きだけ出す)
                  <div className="space-y-2" aria-busy="true" aria-label="読み込み中">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-11 animate-pulse rounded-xl bg-cream/5" />
                    ))}
                  </div>
                ) : searchActive && visibleTasks.length === 0 ? (
                  <div className="empty-state">
                    <p>条件に合うタスクはありません</p>
                    <button className="btn-pill-outline mt-2 text-xs" onClick={clearFilters}>
                      条件をクリア
                    </button>
                  </div>
                ) : (
                  // 森モードでは切り株から双葉の線画を添える(文言は<p>に残すので、テストの文字列一致は同じ)
                  <div className="empty-state">
                    <EmptyArt name="todo" />
                    <p>タスクはありません。</p>
                  </div>
                ))}
            </div>

            {completedTasks.length > 0 && (
              <div className="mt-4 border-t border-cream/10 pt-3">
                <button
                  className="mb-2 text-xs text-cream/50 hover:text-cream/80"
                  onClick={() => setShowCompleted((v) => !v)}
                >
                  {showCompleted ? "▼" : "▶"} 完了済み（{completedTasks.length}）
                </button>
                {showCompleted && (
                  <div className="space-y-2">
                    {completedTasks.map((task) => (
                      <div key={task.id} className={TASK_ISLAND_CLASS}>
                        <TaskBlock
                          task={task}
                          subtasks={subtasksByParent.get(task.id) ?? []}
                          listTitle={searchActive ? listTitleById.get(task.listId) : undefined}
                          tagOptions={tagOptions}
                          onToggleComplete={() => toggleComplete(task)}
                          onToggleImportant={() => toggleImportant(task)}
                          onOpenDetail={() => setDetailTaskId(task.id)}
                          onToggleSubtask={toggleSubtaskComplete}
                          onUpdateSubtaskTitle={updateSubtaskTitleInline}
                          onUpdateSubtaskDueDate={updateSubtaskDueDateInline}
                          onUpdateSubtaskTag={updateSubtaskTagInline}
                          onUpdateSubtaskImage={updateSubtaskImageInline}
                          onUpdateSubtaskMail={updateSubtaskMailInline}
                          subtaskActions={subtaskActions}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* 期日の地形と返事待ちの砂時計。スマホでは一覧の後ろに置き、タスクを先に見せる。
          PC(lg)では従来どおり一番上に横並び(order-first) */}
      <div className="grid gap-4 lg:order-first lg:grid-cols-2 lg:items-start">
        <DueTerrainPanel />
        <WaitingHourglassPanel kind="todo" onOpen={(id) => setDetailTaskId(id)} />
      </div>

      {bottomViewBar && (
        <BottomTabBar
          items={[
            { key: "myday", icon: "☀", label: "マイデイ", count: mydayCount, tone: look === "classic" ? undefined : "plain" },
            { key: "important", icon: "★", label: "重要", count: importantCount, tone: look === "classic" ? undefined : "plain" },
            { key: "planned", icon: "📅", label: "期限日", count: plannedCount, tone: look === "classic" ? undefined : "plain" },
            { key: "overdue", icon: "⚠", label: "期限切れ", count: overdueCount },
            { key: "waiting", icon: "⏳", label: "返事待ち", count: waitingTasks.length, tone: look === "classic" ? undefined : "caution" },
          ]}
          activeKey={view}
          onSelect={(k) => setView(k as ViewKey)}
          style={tabBarStyle as TabBarStyle}
          adaptiveEmphasis={tabBarAdaptiveEmphasis}
          // このタブからは本日の作業へ切り替える導線を持たないので、表示だけ行う
          running={
            runningStrip
              ? {
                  ...runningStrip,
                  overrunLabel: overrunLabel(sectionWordingThemedMode),
                  overrunAnimClass: sectionThemedMode ? cardOverrunClass(sectionThemedMode) : "card-overrun",
                }
              : null
          }
        />
      )}

      {detailTask && (
        <TaskDetailModal
          key={detailTask.id}
          task={detailTask}
          copiedFromTitle={copiedFrom?.id === detailTask.id ? copiedFrom.title : undefined}
          subtasks={subtasksByParent.get(detailTask.id) ?? []}
          lists={lists ?? []}
          tagOptions={tagOptions}
          categoryOptions={categoryOptions}
          customerOptions={customerOptions}
          today={today}
          linkedProjectTitle={
            detailTask.projectId
              ? projectTitleById.get(detailTask.projectId)
              : detailParent?.projectId
                ? projectTitleById.get(detailParent.projectId)
                : undefined
          }
          parentTask={detailParent ?? undefined}
          onOpenParent={() => detailParent && setDetailTaskId(detailParent.id)}
          onRequestParentChange={() => {
            // 詳細の入力内容と食い違わないよう、詳細を閉じてから選び、選んだら開き直す
            const id = detailTask.id;
            setDetailTaskId(null);
            setParentPicker({ kind: "task", taskId: id, reopenDetail: true });
          }}
          onPromote={async () => {
            const id = detailTask.id;
            setDetailTaskId(null);
            await applyParentChange(id, null);
            setDetailTaskId(id);
          }}
          onClose={() => setDetailTaskId(null)}
          onComplete={async () => {
            // 詳細で直した分を書き込んだ後の姿で完了にする(繰り返しの次回期日も新しい値から決める)
            const id = detailTask.id;
            setDetailTaskId(null);
            const fresh = await db.todoTasks.get(id);
            if (fresh) await toggleComplete(fresh);
          }}
          onToggleMyDay={() => toggleMyDay(detailTask)}
          onDelete={() => deleteTask(detailTask)}
          onArchive={() => toggleArchiveTask(detailTask)}
          onCopy={() => copyTask(detailTask)}
          onReflectToProject={(category, workName) => reflectToProject(detailTask, category, workName)}
          onAddToToday={(category, workName) => addTaskToToday(detailTask, category, workName)}
          onConvertToMemo={() => convertTodoToMemo(detailTask, subtasksByParent.get(detailTask.id) ?? [])}
          alreadyAddedToToday={addedTodoTaskIdsToday.has(detailTask.id)}
        />
      )}

      {showWeeklyReview && <WeeklyReviewModal onClose={() => setShowWeeklyReview(false)} />}

      {showProgressSync && <ProgressSyncModal onClose={() => setShowProgressSync(false)} />}
      {showGuideImport && (
        <GuideImportDialog
          lists={lists ?? []}
          defaultListId={currentListId ?? lists?.[0]?.id}
          onClose={() => setShowGuideImport(false)}
          onImported={(n) => {
            setImportResult(`${n}件のタスク・サブタスクを取り込みました。`);
            setShowGuideImport(false);
          }}
        />
      )}

      {parentPicker && (
        <ParentTaskPicker
          tasks={allTasks ?? []}
          lists={lists ?? []}
          defaultListId={
            parentPicker.kind === "new"
              ? newTaskListId || currentListId || lists?.[0]?.id
              : parentPicker.kind === "task"
                ? allTasks?.find((t) => t.id === parentPicker.taskId)?.listId
                : allTasks?.find((t) => t.id === parentPicker.taskIds[0])?.listId
          }
          excludeTaskIds={parentPicker.kind === "task" ? [parentPicker.taskId] : parentPicker.kind === "bulk" ? parentPicker.taskIds : []}
          currentParentId={
            parentPicker.kind === "task" ? allTasks?.find((t) => t.id === parentPicker.taskId)?.parentTaskId : newTaskParentId || undefined
          }
          title={parentPicker.kind === "bulk" ? `${parentPicker.taskIds.length}件をサブタスクにする` : "親タスクを選ぶ"}
          note={
            parentPicker.kind === "bulk"
              ? "サブタスクを持つタスクは、サブタスクにできません（1段まで）。"
              : parentPicker.kind === "task"
                ? "繰り返し・マイデイ・統合ボードの位置は、サブタスクになると外れます（元に戻すで戻ります）。"
                : undefined
          }
          onPick={(p) => void handleParentPicked(p)}
          onClose={() => {
            const picker = parentPicker;
            setParentPicker(null);
            // 詳細から開いた時は、選ばずに閉じても詳細へ戻す
            if (picker.kind === "task" && picker.reopenDetail) setDetailTaskId(picker.taskId);
          }}
        />
      )}

      {pendingBulkComplete && (
        <Modal title="サブタスクが未完了です" onClose={() => setPendingBulkComplete(null)}>
          <p className="mb-4 text-sm text-cream/80">
            選んだ{pendingBulkComplete.length}件のうち
            {pendingBulkComplete.filter((t) => (subtasksByParent.get(t.id) ?? []).some((s) => !s.completed)).length}
            件に、未完了のサブタスクが残っています。どうしますか？
          </p>
          <div className="flex flex-col gap-2">
            <button className="btn-pill text-sm" onClick={() => void completeBulk(pendingBulkComplete, true)}>
              サブタスクもまとめて完了にする
            </button>
            <button className="btn-pill-outline text-sm" onClick={() => void completeBulk(pendingBulkComplete, false)}>
              タスクだけ完了にする（サブタスクはそのまま）
            </button>
            <button className="text-xs text-cream/50" onClick={() => setPendingBulkComplete(null)}>
              キャンセル
            </button>
          </div>
        </Modal>
      )}

      {pendingCompleteTask && (
        <Modal title="サブタスクが未完了です" onClose={() => setPendingCompleteTask(null)}>
          <p className="mb-4 text-sm text-cream/80">
            「{pendingCompleteTask.title}」には未完了のサブタスクが
            {(subtasksByParent.get(pendingCompleteTask.id) ?? []).filter((s) => !s.completed).length}件残っています。
            どうしますか？
          </p>
          <div className="flex flex-col gap-2">
            <button className="btn-pill text-sm" onClick={resolveCompleteWithSubtasks}>
              サブタスクもまとめて完了にする
            </button>
            <button className="btn-pill-outline text-sm" onClick={resolveCompleteTaskOnly}>
              タスクだけ完了にする（サブタスクはそのまま）
            </button>
            <button className="text-xs text-cream/50" onClick={() => setPendingCompleteTask(null)}>
              キャンセル
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// 期限切れタスクの一覧。左の丸でその場で完了にでき、「誰の番か」の4つに分けて並べる。
// 「☑ まとめて変更」を押した時だけ選択の四角を出し、選んだ分の期日変更・完了をまとめて行う
function OverdueBulkList({
  tasks,
  today,
  parentTitleById,
  subtasksByParent,
  tagOptions,
  todoById,
  waitingTags,
  grouped,
  onComplete,
  onCompleteBulk,
  selectedIds,
  onToggleSelect,
  onSelectAll,
  onClearSelection,
  rescheduleDate,
  onRescheduleDateChange,
  onApplyReschedule,
  onQuickReschedule,
  onOpenDetail,
}: {
  tasks: TodoTask[];
  today: string;
  parentTitleById: Map<string, string>;
  subtasksByParent: Map<string, TodoTask[]>;
  tagOptions: string[];
  todoById: Map<string, TodoTask>;
  waitingTags: string[];
  /** 検索・絞り込み中は期限切れ以外も並ぶため、分けずに1つの一覧で見せる */
  grouped: boolean;
  onComplete: (task: TodoTask) => void;
  onCompleteBulk: (tasks: TodoTask[], withOpenSubtasks: boolean) => Promise<void>;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  rescheduleDate: string;
  onRescheduleDateChange: (date: string) => void;
  onApplyReschedule: () => void;
  onQuickReschedule: (days: number) => void;
  onOpenDetail: (id: string) => void;
}) {
  const allSelected = tasks.length > 0 && tasks.every((t) => selectedIds.has(t.id));
  const [selecting, setSelecting] = useState(false);
  // 保留は動かないと決めたものなので、最初は畳んでおく
  const [folded, setFolded] = useState<Set<OverdueGroupKey>>(new Set<OverdueGroupKey>(["hold"]));
  const [confirming, setConfirming] = useState<TodoTask[] | null>(null);

  const tagOf = (t: TodoTask) => (t.parentTaskId ? t.tag : effectiveTag(t, subtasksByParent.get(t.id) ?? [], tagOptions));

  if (tasks.length === 0) {
    return (
      <div className="empty-state">
        <EmptyArt name="todo" />
        <p>期限切れのタスクはありません。</p>
      </div>
    );
  }

  const groups = grouped ? groupOverdueTodos(tasks, { parentById: todoById, tagOf, waitingTags }).filter((g) => g.tasks.length > 0) : null;

  function toggleFold(key: OverdueGroupKey) {
    setFolded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleSelecting() {
    if (selecting) onClearSelection();
    setSelecting(!selecting);
  }

  const renderRow = (task: TodoTask) => (
    <OverdueRow
      key={task.id}
      task={task}
      today={today}
      tag={tagOf(task)}
      parentTitle={task.parentTaskId ? (parentTitleById.get(task.parentTaskId) ?? "親タスク") : undefined}
      selecting={selecting}
      selected={selectedIds.has(task.id)}
      onToggleSelect={() => onToggleSelect(task.id)}
      onComplete={() => onComplete(task)}
      onOpenDetail={() => onOpenDetail(task.id)}
    />
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-cream/50">{selecting ? "選んだ分をまとめて変えられます" : "左の丸を押すと、その場で完了になります"}</span>
        <button className={`${selecting ? "btn-pill" : "btn-pill-outline"} text-xs`} onClick={toggleSelecting}>
          {selecting ? "選択をやめる" : "☑ まとめて変更"}
        </button>
      </div>

      {selecting && (
        <div className="panel space-y-2 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              className="text-xs text-cream/60 hover:text-cream"
              onClick={allSelected ? onClearSelection : onSelectAll}
            >
              {allSelected ? "☑ 選択解除" : "☐ すべて選択"}
            </button>
            <span className="text-xs text-cream/50">選択中 {selectedIds.size}件 / 全{tasks.length}件</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              className="btn-pill text-xs"
              disabled={selectedIds.size === 0}
              onClick={() => setConfirming(tasks.filter((t) => selectedIds.has(t.id)))}
            >
              ✓ 選択した{selectedIds.size}件を完了
            </button>
            <button
              className="btn-pill-outline text-xs"
              disabled={selectedIds.size === 0}
              onClick={() => onQuickReschedule(0)}
            >
              今日に変更
            </button>
            <button
              className="btn-pill-outline text-xs"
              disabled={selectedIds.size === 0}
              onClick={() => onQuickReschedule(1)}
            >
              明日に変更
            </button>
            <button
              className="btn-pill-outline text-xs"
              disabled={selectedIds.size === 0}
              onClick={() => onQuickReschedule(7)}
            >
              1週間後に変更
            </button>
            <input
              type="date"
              value={rescheduleDate}
              onChange={(e) => onRescheduleDateChange(e.target.value)}
              className="rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-sm text-cream"
            />
            <button className="btn-pill text-xs" disabled={selectedIds.size === 0} onClick={onApplyReschedule}>
              選択した{selectedIds.size}件をこの日付に変更
            </button>
          </div>
          <DueDateLoadWarning dateStr={rescheduleDate} />
        </div>
      )}

      {groups ? (
        groups.map((g) => {
          // 選んでいる間は、畳んだ中に選んだものが隠れないように開いておく
          const open = selecting || !folded.has(g.key);
          return (
            <section key={g.key} className="space-y-1.5" data-group={g.key} data-testid={`overdue-group-${g.key}`}>
              <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
                <button
                  className="text-xs font-bold text-cream/70 hover:text-cream"
                  aria-expanded={open}
                  onClick={() => toggleFold(g.key)}
                >
                  {open ? "▾" : "▸"} {OVERDUE_GROUP_LABELS[g.key]}（{g.tasks.length}）
                </button>
                {g.key === "recurring" && !selecting && (
                  <button className="btn-pill-outline text-xs" onClick={() => setConfirming(g.tasks)}>
                    ✓ やった分をまとめて完了
                  </button>
                )}
              </div>
              {open && g.tasks.map(renderRow)}
            </section>
          );
        })
      ) : (
        <div className="space-y-1.5">{tasks.map(renderRow)}</div>
      )}

      {confirming && (
        <OverdueCompleteDialog
          tasks={confirming}
          parentTitleById={parentTitleById}
          subtasksByParent={subtasksByParent}
          onClose={() => setConfirming(null)}
          onConfirm={async (picked, withOpenSubtasks) => {
            setConfirming(null);
            await onCompleteBulk(picked, withOpenSubtasks);
            setSelecting(false);
          }}
        />
      )}
    </div>
  );
}

// 期限切れの1行。左の丸で完了、まとめて変更の間は選択の四角になる
function OverdueRow({
  task,
  today,
  tag,
  parentTitle,
  selecting,
  selected,
  onToggleSelect,
  onComplete,
  onOpenDetail,
}: {
  task: TodoTask;
  today: string;
  tag: string | undefined;
  parentTitle: string | undefined;
  selecting: boolean;
  selected: boolean;
  onToggleSelect: () => void;
  onComplete: () => void;
  onOpenDetail: () => void;
}) {
  const { themedMode, wordingThemedMode } = useVisualMode();
  const [look] = useSetting("todo.look", "classic");
  const { leaving, complete } = useLeavingComplete(onComplete, look !== "classic");
  const daysOverdue = task.dueDate ? daysBetweenDateStrs(task.dueDate, today) : null;
  return (
    <div
      data-testid="overdue-row"
      data-leaving={leaving || undefined}
      className={`overdue-row flex items-center gap-3 rounded-lg border border-alert/30 bg-alert/5 px-3 py-2 ${
        themedMode ? cardOverrunClass(themedMode) : ""
      }`}
    >
      {selecting ? (
        <button
          onClick={onToggleSelect}
          aria-label="選択"
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 text-xs ${
            selected ? "border-cream bg-cream text-ink" : "border-cream/40"
          }`}
        >
          {selected ? "✓" : ""}
        </button>
      ) : (
        // ほかの一覧と同じ完了の丸。押せる範囲だけ40pxに広げる(負の余白で行の高さは変えない)
        <button
          onClick={complete}
          aria-label="完了"
          title={task.recurrence ? "済みにして次回の期日へ進める" : "完了にする"}
          className="todo-check -my-2.5 -ml-2.5 -mr-2.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
        >
          <span
            className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${
              leaving ? "border-cream bg-cream text-ink" : task.important ? "border-alert" : "border-cream/40"
            }`}
          >
            {leaving ? <CheckMark /> : null}
          </span>
        </button>
      )}
      <button className="min-w-0 flex-1 text-left" onClick={onOpenDetail}>
        {parentTitle && <div className="truncate text-[10px] text-cream/40">└ {parentTitle}のサブタスク</div>}
        <div className="overdue-title truncate text-sm text-cream">{task.title}</div>
        <div className="flex flex-wrap items-center gap-2 text-[10px] text-cream/50">
          {tag && <span>{tag}</span>}
          {task.category && <span>{task.category}</span>}
          {task.customer && <span>{task.customer}</span>}
        </div>
      </button>
      <div className={`overdue-date shrink-0 text-right text-xs font-bold ${themedMode ? emphasisTextClass(themedMode) : "text-alert"}`}>
        {task.dueDate ? formatDateJp(task.dueDate) : ""}
        {daysOverdue !== null && daysOverdue > 0 && (
          <div className={`text-xs ${themedMode ? "overrun-flicker" : ""}`}>
            {wordingThemedMode === "va11halla"
              ? `${daysOverdue}日 オーダー未処理`
              : wordingThemedMode === "persona5"
                ? `${daysOverdue}日 未接触の標的`
                : wordingThemedMode === "natsuyasumi"
                  ? `日記が${daysOverdue}日分たまってます`
                  : wordingThemedMode === "lobotomy"
                    ? `${daysOverdue}日 業務逸脱`
                    : `${daysOverdue}日超過`}
          </div>
        )}
      </div>
    </div>
  );
}

// まとめて完了にする前の確認。名前を一覧で見せ、やっていないものはここで外してもらう
function OverdueCompleteDialog({
  tasks,
  parentTitleById,
  subtasksByParent,
  onClose,
  onConfirm,
}: {
  tasks: TodoTask[];
  parentTitleById: Map<string, string>;
  subtasksByParent: Map<string, TodoTask[]>;
  onClose: () => void;
  onConfirm: (picked: TodoTask[], withOpenSubtasks: boolean) => Promise<void>;
}) {
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [withSubs, setWithSubs] = useState(true);
  const picked = tasks.filter((t) => !excluded.has(t.id));
  const hasRecurring = picked.some((t) => t.recurrence);
  const openSubCount = picked
    .filter((t) => !t.recurrence && !t.parentTaskId)
    .reduce((n, t) => n + (subtasksByParent.get(t.id) ?? []).filter((s) => !s.completed && !picked.some((p) => p.id === s.id)).length, 0);

  function toggle(id: string) {
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <Modal title="まとめて完了にしますか？" onClose={onClose}>
      <p className="mb-3 text-sm text-cream/80">
        まだやっていないものは、押して外してください。
        {hasRecurring && "定期は、次回の期日へ進みます。"}
      </p>
      <ul className="mb-3 max-h-[45vh] space-y-1 overflow-y-auto pr-1">
        {tasks.map((t) => {
          const on = !excluded.has(t.id);
          return (
            <li key={t.id}>
              <label
                className={`flex cursor-pointer items-center gap-2.5 rounded-lg border border-cream/15 px-3 py-2 text-sm ${
                  on ? "text-cream" : "text-cream/40 line-through"
                }`}
              >
                <input type="checkbox" checked={on} onChange={() => toggle(t.id)} className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  {t.parentTaskId && <span className="block truncate text-[10px] text-cream/40">└ {parentTitleById.get(t.parentTaskId) ?? "親タスク"}</span>}
                  <span className="block truncate">{t.title}</span>
                </span>
                <span className="shrink-0 text-xs text-cream/50">{t.dueDate ? formatDateJp(t.dueDate) : ""}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {openSubCount > 0 && (
        <label className="mb-3 flex cursor-pointer items-center gap-2 text-xs text-cream/70">
          <input type="checkbox" checked={withSubs} onChange={() => setWithSubs(!withSubs)} className="h-4 w-4" />
          残っているサブタスク{openSubCount}件も一緒に完了にする
        </label>
      )}
      <div className="flex flex-col gap-2">
        <button className="btn-pill text-sm" disabled={picked.length === 0} onClick={() => void onConfirm(picked, withSubs)}>
          {picked.length}件を完了にする
        </button>
        <button className="text-xs text-cream/50" onClick={onClose}>
          やめる
        </button>
      </div>
    </Modal>
  );
}

// サブタスク1行分。名前・期日をその場で編集できる入力欄を持つ
function SubtaskRow({
  sub,
  today,
  tagOptions,
  onToggleSubtask,
  onUpdateSubtaskTitle,
  onUpdateSubtaskDueDate,
  onUpdateSubtaskTag,
  onUpdateSubtaskImage,
  onUpdateSubtaskMail,
  dragHandleProps,
  actions,
}: {
  sub: TodoTask;
  today: string;
  /** 対応状況の選択肢(設定タブで管理しているプリセット)。親タスクと同じものを使う */
  tagOptions: string[];
  onToggleSubtask: (sub: TodoTask) => void;
  onUpdateSubtaskTitle: (sub: TodoTask, title: string) => void;
  onUpdateSubtaskDueDate: (sub: TodoTask, dueDate: string) => void;
  onUpdateSubtaskTag: (sub: TodoTask, tag: string) => void;
  onUpdateSubtaskImage: (sub: TodoTask, imageDataUrl: string | undefined) => void;
  onUpdateSubtaskMail: (sub: TodoTask, mail: MailAttachmentFields | undefined) => void;
  dragHandleProps?: { attributes: ReturnType<typeof useSortable>["attributes"]; listeners: ReturnType<typeof useSortable>["listeners"] };
  actions?: SubtaskActions;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const subOverdue = !sub.completed && !!sub.dueDate && sub.dueDate < today;
  const subDueToday = !sub.completed && !!sub.dueDate && sub.dueDate === today;
  const subImageInputRef = useRef<HTMLInputElement>(null);
  const [subImageExpanded, setSubImageExpanded] = useState(false);
  // スマホでは添付(画像・メール)の追加ボタンを「📎」を押したときだけ出す
  const [showAttach, setShowAttach] = useState(false);
  const subMailInputRef = useRef<HTMLInputElement>(null);
  // 読み込めなかった理由(空なら失敗していない)。大きすぎる等の理由が分かる時はそれを出す
  const [subMailError, setSubMailError] = useState("");
  return (
    <div
      data-due={subOverdue ? "overdue" : subDueToday ? "today" : undefined}
      data-bare={(!sub.tag && !sub.dueDate && !sub.imageDataUrl && !sub.mailFileDataUrl && !subMailError && !showAttach) || undefined}
      className={`sub-row rounded-lg border border-cream/15 bg-cream/[0.025] px-2 py-1.5 transition-colors hover:border-cream/25 hover:bg-cream/[0.05] ${
        sub.completed ? "opacity-50" : ""
      } ${subDueToday ? "ring-1 ring-alert/40" : ""}`}
    >
      <div className="flex items-center gap-2">
        {dragHandleProps && (
          <button
            {...dragHandleProps.attributes}
            {...dragHandleProps.listeners}
            style={{ touchAction: "none" }}
            className="shrink-0 cursor-grab px-0.5 text-cream/30 active:cursor-grabbing"
            aria-label="サブタスクを並び替え"
          >
            ⠿
          </button>
        )}
        <button
          onClick={() => onToggleSubtask(sub)}
          aria-label="完了"
          className={`sub-check flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 text-[10px] ${
            sub.completed ? "border-cream bg-cream text-ink" : "border-cream/40"
          }`}
        >
          {sub.completed ? "✓" : ""}
        </button>
        <input
          key={sub.id + sub.title}
          defaultValue={sub.title}
          onBlur={(e) => onUpdateSubtaskTitle(sub, e.target.value)}
          onKeyDown={(e) => isSubmitEnter(e) && (e.target as HTMLInputElement).blur()}
          className={`sub-title min-w-0 flex-1 bg-transparent text-xs text-cream focus:outline-none focus:ring-1 focus:ring-cream/30 ${
            sub.completed ? "text-cream/40 line-through" : ""
          }`}
        />
        {actions && (
          <span className="relative flex shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="サブタスクの操作"
              aria-expanded={menuOpen}
              className={`${TOUCH_HIT} -my-1 flex h-7 w-7 items-center justify-center rounded-full text-sm ${menuOpen ? "text-cream" : "text-cream/40 hover:text-cream/70"}`}
            >
              ⋯
            </button>
            {menuOpen && (
              <span className="panel absolute right-0 top-full z-30 mt-1 flex w-max flex-col gap-0.5 p-1.5 shadow-lg" data-testid="subtask-menu">
                {(
                  [
                    ["詳細", actions.open],
                    ["親を変更", actions.changeParent],
                    ["通常のタスクに戻す", actions.promote],
                    ["削除", actions.remove],
                  ] as const
                ).map(([label, fn]) => (
                  <button
                    key={label}
                    type="button"
                    className={`rounded-md px-3 py-1.5 text-left text-xs hover:bg-cream/10 ${label === "削除" ? "text-alert" : "text-cream/80"}`}
                    onClick={() => {
                      setMenuOpen(false);
                      fn(sub);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </span>
            )}
          </span>
        )}
      </div>
      {/* 対応状況・添付・期日を1行に収める(スマホで2行に折り返し、サブタスク1件で3行使っていた)。
          完了したサブタスクでは、もう触らないので出さない */}
      <div className={`sub-controls mt-1 flex-wrap items-center justify-end gap-1.5 ${sub.completed ? "hidden" : "flex"}`}>
        {subDueToday && (
          <span className="shrink-0 rounded-full bg-alert/20 px-1 py-0.5 text-[9px] font-bold text-alert">本日</span>
        )}
        {!sub.imageDataUrl && !sub.mailFileDataUrl && (
          <button
            className="shrink-0 px-0.5 text-[11px] text-cream/40 hover:text-cream/70 sm:hidden"
            onClick={() => setShowAttach((v) => !v)}
            aria-expanded={showAttach}
            aria-label="画像・メールを添付"
            title="画像・メールを添付"
          >
            📎
          </button>
        )}
        <select
          key={`tagselect-${sub.id}-${sub.tag ?? ""}`}
          value={sub.tag ?? ""}
          onChange={(e) => onUpdateSubtaskTag(sub, e.target.value)}
          data-empty={!sub.tag || undefined}
          className={`w-[5.5rem] shrink-0 rounded border bg-transparent px-1 py-0.5 text-[11px] focus:outline-none sm:w-24 ${
            sub.tag
              ? "border-cream/30 bg-cream/10 font-bold text-cream/90 focus:border-cream/50"
              : "border-transparent text-cream/30 focus:border-cream/20"
          }`}
          title="対応状況"
        >
          <option value="">対応状況なし</option>
          {tagOptions.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
          {sub.tag && !tagOptions.includes(sub.tag) && <option value={sub.tag}>{sub.tag}</option>}
        </select>
        <button
          onClick={() => (sub.imageDataUrl ? setSubImageExpanded(true) : subImageInputRef.current?.click())}
          data-empty={(!sub.imageDataUrl && !showAttach) || undefined}
          // 付いていない添付の追加ボタンは、狭い画面では「📎」を押したときだけ出し、対応状況と期日を1行に収める
          className={`shrink-0 text-[11px] text-cream/40 hover:text-cream/70 ${sub.imageDataUrl || showAttach ? "" : "hidden sm:inline"}`}
          title={sub.imageDataUrl ? "画像を表示" : "画像を追加"}
        >
          {sub.imageDataUrl ? "🖼️" : "📷"}
        </button>
        <input
          ref={subImageInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const dataUrl = await readFileAsDataUrl(file);
            onUpdateSubtaskImage(sub, dataUrl);
            e.target.value = "";
          }}
        />
        <input
          ref={subMailInputRef}
          type="file"
          accept=".msg"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            e.target.value = "";
            try {
              setSubMailError("");
              onUpdateSubtaskMail(sub, await attachMailFile(file));
            } catch (err) {
              setSubMailError(err instanceof Error ? err.message : "読み込み失敗");
            }
          }}
        />
        {sub.mailFileDataUrl ? (
          <span className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => openMailAttachment(sub.mailFileDataUrl!, sub.mailFileName || "mail.msg")}
              title={`ダウンロードして元のメールを開きます: ${sub.mailSubject ?? sub.mailFileName ?? ""}`}
              className={`${TOUCH_HIT} text-[11px] text-cream/40 hover:text-cream/70`}
            >
              📧
            </button>
            <button
              onClick={() => onUpdateSubtaskMail(sub, undefined)}
              className={`${TOUCH_HIT} text-[9px] text-cream/30 hover:text-alert`}
              aria-label={`${sub.title}の添付メールを削除`}
            >
              ✕
            </button>
          </span>
        ) : (
          <button
            onClick={() => subMailInputRef.current?.click()}
            data-empty={!showAttach || undefined}
            className={`shrink-0 text-[11px] text-cream/40 hover:text-cream/70 ${showAttach ? "" : "hidden sm:inline"}`}
            title="メールを添付 (.msg)"
          >
            📧
          </button>
        )}
        {subMailError && <span className="text-[9px] text-alert">{subMailError}</span>}
        <input
          key={sub.id + (sub.dueDate ?? "")}
          type="date"
          defaultValue={sub.dueDate ?? ""}
          onChange={(e) => onUpdateSubtaskDueDate(sub, e.target.value)}
          data-empty={!sub.dueDate || undefined}
          className={`sub-date w-[6.25rem] shrink-0 rounded border border-transparent bg-transparent px-0.5 text-[10px] focus:border-cream/20 focus:outline-none sm:w-[6.75rem] ${
            subOverdue || subDueToday ? "font-bold text-alert" : "text-cream/40"
          }`}
        />
        {sub.dueDate && (
          <button
            className={`${TOUCH_HIT} shrink-0 text-[10px] text-cream/40 hover:text-alert`}
            onClick={() => onUpdateSubtaskDueDate(sub, "")}
            aria-label="期日をクリア"
          >
            ✕
          </button>
        )}
      </div>
      {subImageExpanded && sub.imageDataUrl && (
        <Modal
          title={`${sub.title}の画像`}
          variant="bare"
          closeOnBackdrop
          scrimClassName="bg-black/80"
          panelClassName="max-h-[85vh] max-w-full"
          onClose={() => setSubImageExpanded(false)}
        >
          <div>
            <img src={sub.imageDataUrl} alt={sub.title} className="max-h-[75vh] max-w-full rounded-lg object-contain" />
            <div className="mt-2 flex justify-center gap-2">
              <button
                className="btn-pill-outline text-xs"
                onClick={() => {
                  onUpdateSubtaskImage(sub, undefined);
                  setSubImageExpanded(false);
                }}
              >
                画像を削除
              </button>
              <button className="btn-pill text-xs" onClick={() => setSubImageExpanded(false)}>
                閉じる
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function SortableSubtaskRow(props: {
  sub: TodoTask;
  today: string;
  tagOptions: string[];
  onToggleSubtask: (sub: TodoTask) => void;
  onUpdateSubtaskTitle: (sub: TodoTask, title: string) => void;
  onUpdateSubtaskDueDate: (sub: TodoTask, dueDate: string) => void;
  onUpdateSubtaskTag: (sub: TodoTask, tag: string) => void;
  onUpdateSubtaskImage: (sub: TodoTask, imageDataUrl: string | undefined) => void;
  onUpdateSubtaskMail: (sub: TodoTask, mail: MailAttachmentFields | undefined) => void;
  actions?: SubtaskActions;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: props.sub.id });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 };
  return (
    <div ref={setNodeRef} style={style}>
      <SubtaskRow {...props} dragHandleProps={{ attributes, listeners }} />
    </div>
  );
}

// メインタスクの下にサブタスクを一段ずらして表示する（Todoist風）
function TaskBlock({
  task,
  subtasks,
  listTitle,
  tagOptions,
  onToggleComplete,
  onToggleImportant,
  onOpenDetail,
  onToggleSubtask,
  onUpdateSubtaskTitle,
  onUpdateSubtaskDueDate,
  onUpdateSubtaskTag,
  onUpdateSubtaskImage,
  onUpdateSubtaskMail,
  onReorderSubtasks,
  subtaskActions,
  selectionMode,
  selected,
  onToggleSelect,
}: {
  task: TodoTask;
  subtasks: TodoTask[];
  listTitle?: string;
  tagOptions: string[];
  onToggleComplete: () => void;
  onToggleImportant: () => void;
  onOpenDetail: () => void;
  onToggleSubtask: (sub: TodoTask) => void;
  onUpdateSubtaskTitle: (sub: TodoTask, title: string) => void;
  onUpdateSubtaskDueDate: (sub: TodoTask, dueDate: string) => void;
  onUpdateSubtaskTag: (sub: TodoTask, tag: string) => void;
  onUpdateSubtaskImage: (sub: TodoTask, imageDataUrl: string | undefined) => void;
  onUpdateSubtaskMail: (sub: TodoTask, mail: MailAttachmentFields | undefined) => void;
  onReorderSubtasks?: (subtasks: TodoTask[], oldIndex: number, newIndex: number) => void;
  subtaskActions?: SubtaskActions;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
}) {
  const today = useToday();
  // 設定画面の「完了済みサブタスクの表示」と同じキーを共有する。ここで切り替えても
  // 設定画面側の表示に反映され、逆に設定画面で変えてもここに反映される(単一の値)
  const [showCompletedSubtasksStr, setShowCompletedSubtasksStr] = useSetting("todo.showCompletedSubtasks", "true");
  const showCompletedSubtasks = showCompletedSubtasksStr === "true";
  const [subtasksCollapsed, setSubtasksCollapsed] = useState(false);
  const subtaskSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  // 進捗表示(TaskRow内の「完了数/全数」)は全サブタスクを対象にする一方、
  // ここでの一覧描画だけ設定に応じて完了済みを間引く
  const visibleSubtasks = showCompletedSubtasks ? subtasks : subtasks.filter((s) => !s.completed);
  const doneSubtaskCount = subtasks.filter((s) => s.completed).length;

  // サブタスクが多いと、スクロールで親タスクの行が画面の上へ消え、サブタスクだけが並んで
  // 何のサブタスクか分からなくなる。見出し行を画面上端に貼り付け、親の行が見えなくなっている
  // 間だけ見出しに親タスク名を出す
  const parentRowRef = useRef<HTMLDivElement>(null);
  const [parentRowHidden, setParentRowHidden] = useState(false);
  useEffect(() => {
    const el = parentRowRef.current;
    if (!el || subtasks.length === 0 || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => {
      setParentRowHidden(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [subtasks.length]);

  function handleSubtaskDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id || !onReorderSubtasks) return;
    const oldIndex = visibleSubtasks.findIndex((s) => s.id === active.id);
    const newIndex = visibleSubtasks.findIndex((s) => s.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    onReorderSubtasks(visibleSubtasks, oldIndex, newIndex);
  }

  return (
    <div className="space-y-1">
      <div ref={parentRowRef} className="flex items-start gap-2">
        {selectionMode && (
          <button
            onClick={onToggleSelect}
            aria-label="選択"
            className={`mt-3 flex h-4 w-4 shrink-0 items-center justify-center rounded border-2 text-[10px] ${
              selected ? "border-cream bg-cream text-ink" : "border-cream/40"
            }`}
          >
            {selected ? "✓" : ""}
          </button>
        )}
        <div className="min-w-0 flex-1">
          <TaskRow
            task={task}
            subtasks={subtasks}
            listTitle={listTitle}
            tagOptions={tagOptions}
            onToggleComplete={onToggleComplete}
            onToggleImportant={onToggleImportant}
            onOpenDetail={onOpenDetail}
          />
        </div>
      </div>
      {subtasks.length > 0 && (
        <div className="ml-3 space-y-1.5 border-l border-cream/10 pl-2 sm:ml-7 sm:pl-3">
          <div
            className={`sticky top-0 z-10 -ml-3 flex flex-wrap items-center gap-x-3 gap-y-1 pl-3 ${
              parentRowHidden ? "rounded-b-lg bg-ink/95 py-1 shadow-md" : ""
            }`}
          >
            {parentRowHidden && (
              <span className="w-full truncate text-xs font-bold text-cream" data-testid="subtask-parent-sticky">
                {task.title}
              </span>
            )}
            <button
              type="button"
              onClick={() => setSubtasksCollapsed((c) => !c)}
              className="flex items-center gap-1 text-[10px] text-cream/40"
              aria-expanded={!subtasksCollapsed}
              aria-label={subtasksCollapsed ? "サブタスクを展開" : "サブタスクを折りたたむ"}
            >
              <span className={`inline-block transition-transform ${subtasksCollapsed ? "-rotate-90" : ""}`}>▾</span>
              サブタスク {doneSubtaskCount}/{subtasks.length}
            </button>
            {doneSubtaskCount > 0 && (
              <button
                type="button"
                onClick={() => setShowCompletedSubtasksStr(showCompletedSubtasks ? "false" : "true")}
                className="text-[10px] text-cream/40 underline decoration-dotted underline-offset-2 hover:text-cream/70"
              >
                {showCompletedSubtasks ? "完了済みを隠す" : `完了済み${doneSubtaskCount}件を表示`}
              </button>
            )}
          </div>
          {!subtasksCollapsed && (
            <>
              {visibleSubtasks.length === 0 && (
                <p className="text-[10px] text-cream/30">未完了のサブタスクはありません</p>
              )}
              {onReorderSubtasks ? (
                <DndContext sensors={subtaskSensors} collisionDetection={closestCenter} onDragEnd={handleSubtaskDragEnd}>
                  <SortableContext items={visibleSubtasks.map((s) => s.id)} strategy={verticalListSortingStrategy}>
                    {visibleSubtasks.map((sub) => (
                      <SortableSubtaskRow
                        key={sub.id}
                        sub={sub}
                        today={today}
                        tagOptions={tagOptions}
                        onToggleSubtask={onToggleSubtask}
                        onUpdateSubtaskTitle={onUpdateSubtaskTitle}
                        onUpdateSubtaskDueDate={onUpdateSubtaskDueDate}
                        onUpdateSubtaskTag={onUpdateSubtaskTag}
                        onUpdateSubtaskImage={onUpdateSubtaskImage}
                        onUpdateSubtaskMail={onUpdateSubtaskMail}
                        actions={subtaskActions}
                      />
                    ))}
                  </SortableContext>
                </DndContext>
              ) : (
                visibleSubtasks.map((sub) => (
                  <SubtaskRow
                    key={sub.id}
                    sub={sub}
                    today={today}
                    tagOptions={tagOptions}
                    onToggleSubtask={onToggleSubtask}
                    onUpdateSubtaskTitle={onUpdateSubtaskTitle}
                    onUpdateSubtaskDueDate={onUpdateSubtaskDueDate}
                    onUpdateSubtaskTag={onUpdateSubtaskTag}
                    onUpdateSubtaskImage={onUpdateSubtaskImage}
                    onUpdateSubtaskMail={onUpdateSubtaskMail}
                    actions={subtaskActions}
                  />
                ))
              )}
              {subtaskActions && !task.completed && <InlineSubtaskAdd onAdd={(title) => subtaskActions.add(task, title)} />}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// サブタスクの塊の末尾の「+ サブタスク」。押すと1行の入力欄になり、Enterで足して続けて打てる
function InlineSubtaskAdd({ onAdd }: { onAdd: (title: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const busy = useRef(false);
  async function submit() {
    const title = value.trim();
    if (!title || busy.current) return;
    busy.current = true;
    try {
      await onAdd(title);
      setValue("");
    } finally {
      busy.current = false;
    }
  }
  if (!open) {
    return (
      <button type="button" className="text-[11px] text-cream/40 hover:text-cream/70" onClick={() => setOpen(true)}>
        + サブタスク
      </button>
    );
  }
  return (
    <div className="flex items-center gap-1.5">
      <input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (isSubmitEnter(e)) {
            e.preventDefault();
            void submit();
          } else if (e.key === "Escape" && !isImeComposing(e)) {
            e.preventDefault();
            setOpen(false);
          }
        }}
        onBlur={() => {
          if (!value.trim()) setOpen(false);
        }}
        placeholder="サブタスク名（Enterで追加）"
        aria-label="サブタスク名"
        className="min-w-0 flex-1 rounded-lg border border-cream/20 bg-ink px-2 py-1 text-xs text-cream"
      />
      <button type="button" className="btn-pill-outline text-xs" onMouseDown={(e) => e.preventDefault()} onClick={() => void submit()} disabled={!value.trim()}>
        追加
      </button>
    </div>
  );
}

function SortableTaskBlock(props: {
  task: TodoTask;
  subtasks: TodoTask[];
  listTitle?: string;
  tagOptions: string[];
  onToggleComplete: () => void;
  onToggleImportant: () => void;
  onOpenDetail: () => void;
  onToggleSubtask: (sub: TodoTask) => void;
  onUpdateSubtaskTitle: (sub: TodoTask, title: string) => void;
  onUpdateSubtaskDueDate: (sub: TodoTask, dueDate: string) => void;
  onUpdateSubtaskTag: (sub: TodoTask, tag: string) => void;
  onUpdateSubtaskImage: (sub: TodoTask, imageDataUrl: string | undefined) => void;
  onUpdateSubtaskMail: (sub: TodoTask, mail: MailAttachmentFields | undefined) => void;
  onReorderSubtasks?: (subtasks: TodoTask[], oldIndex: number, newIndex: number) => void;
  subtaskActions?: SubtaskActions;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.task.id,
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };
  return (
    // 島の枠は、ドラッグ中の移動がかかるこの要素自身に付ける。
    // 外側のラッパーに付けると、掴んで動かしたときに中身だけが動いて枠が取り残される
    <div ref={setNodeRef} style={style} className={`${TASK_ISLAND_CLASS} flex items-start gap-1`}>
      <button
        {...attributes}
        {...listeners}
        style={{ touchAction: "none" }}
        className="mt-1 cursor-grab px-1 text-cream/30 active:cursor-grabbing"
        aria-label="並び替え"
      >
        ⠿
      </button>
      <div className="min-w-0 flex-1">
        <TaskBlock {...props} />
      </div>
    </div>
  );
}

// 小さな✕などの押せる範囲を、指で触る端末でだけ広げる(見た目・行の高さは変えず、透明な::afterで40px角ほどにする)
const TOUCH_HIT = "relative [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-3";

// 行の右端の小さなアイコン。見た目はそのまま、押せる範囲を40px角にする(負の余白で行の高さ・幅を抑える)
const ROW_ICON_HIT = "-mx-1 -my-2.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full";

function TaskRow({
  task,
  subtasks,
  listTitle,
  tagOptions,
  onToggleComplete,
  onToggleImportant,
  onOpenDetail,
}: {
  task: TodoTask;
  subtasks: TodoTask[];
  listTitle?: string;
  tagOptions: string[];
  onToggleComplete: () => void;
  onToggleImportant: () => void;
  onOpenDetail: () => void;
}) {
  const today = useToday();
  const [autoImportantTag] = useSetting("todo.autoImportantTag", "対応中");
  const { themedMode, wordingEnabled } = useVisualMode();
  const dueDate = effectiveDueDate(task, subtasks);
  const tag = effectiveTag(task, subtasks, tagOptions);
  // 相手の返事待ちなら「何日目か」と催促の目安、期日を後ろへずらしてきた回数(lib/waiting.ts)
  const { waitingTags, nudgeDays } = useWaitingSettings();
  const waiting = task.completed ? null : todoWaitingInfo(task, subtasks, tagOptions, waitingTags, nudgeDays, Date.now());
  const postpones = task.completed ? null : todoPostpones(task, subtasks);
  const overdue = !task.completed && !!dueDate && dueDate < today;
  const dueToday = !task.completed && !!dueDate && dueDate === today;
  const [look] = useSetting("todo.look", "classic");
  const { leaving, complete } = useLeavingComplete(onToggleComplete, look !== "classic" && !task.completed);
  const doneCount = subtasks.filter((s) => s.completed).length;
  // 期日がなく重要でもない、長期間手つかずのタスクは経過日数に応じて徐々に色褪せさせる
  // (期日ベースの赤系警告とは重ならない範囲だけを対象にする、静かな気づきのための表現)
  const ageDays = task.completed || dueDate || task.important ? 0 : daysBetweenDateStrs(todayStr(new Date(task.createdAt)), today);
  const agingClass = ageDays >= 30 ? "opacity-45 grayscale" : ageDays >= 14 ? "opacity-70 grayscale-[50%]" : "";
  // 怪異調査モード: 未解決の噂1件ごとに、現場の写真(生成)とF.O.A.F.データベース風の
  // 通し番号を添える。写真の荒れ具合(intensity)は放置度合いという実データに連動させ、
  // ここでも「作った値」ではなく実際の状態を絵にする
  const hayarigamiMode = themedMode === "hayarigami";
  const hayarigamiIntensity = task.completed ? 0.05 : overdue ? 0.85 : dueToday ? 0.5 : 0.2;
  // 育成選手モード: ToDoタブは「スカウトリスト」。1件を1人の候補選手に見立て、
  // 胸像の背景の熱さと評価(S〜C)を、期日までの余裕と重要度という実データから決める
  const powerproMode = themedMode === "powerpro";
  const scout = powerproMode ? scoutGradeOf(task, today) : null;
  // 登山モード: ToDoはザックの中身。期日までの余裕と重要度から「重さ」を決め、
  // 何が荷物として効いているかを重量そのもので見せる(期日を過ぎたものほど重い)
  const mountainMode = themedMode === "mountain";
  const packGrams =
    mountainMode && !task.completed ? itemWeight(dueDate ? daysBetweenDateStrs(today, dueDate) : null, !!task.important) : null;
  const heaviest = 3400; // 期日を大きく過ぎた重要タスクの上限。バーの満杯の基準にする
  return (
    <div
      title={ageDays >= 14 ? `${ageDays}日間手つかずです` : undefined}
      // 通常は共通の一覧札(list-row-card)。育成選手モードは名鑑風の独自の札なので従来の枠のまま残す
      className={`flex items-center gap-2 ${
        powerproMode
          ? "gap-2.5 rounded-xl border-y border-r border-cream/20 bg-cream/[0.04] py-2.5 pl-0 pr-3 shadow-sm transition-[opacity,filter,background-color,border-color] hover:border-cream/35 hover:bg-cream/[0.08]"
          : "list-row-card todo-row"
      } ${task.completed ? "opacity-50" : agingClass} ${
        overdue && themedMode ? cardOverrunClass(themedMode) : dueToday ? "ring-1 ring-caution/50" : ""
      }`}
      style={
        powerproMode && scout
          ? {
              // 左端に階級色の帯。名鑑をめくったとき、色だけで階級が拾えるようにする
              borderLeft: "6px solid transparent",
              borderImage: `${rankCssColor(scout.grade)} 1`,
              borderImageSlice: 1,
              boxShadow: "inset 0 1px 0 rgba(255,255,255,.06), 0 2px 10px -6px rgba(10,16,32,.6)",
            }
          : undefined
      }
      data-due={overdue ? "overdue" : dueToday ? "today" : undefined}
      data-status={waiting ? "waiting" : !!autoImportantTag && tag === autoImportantTag ? "doing" : undefined}
      data-quiet={!!task.recurrence || tag === HOLD_TAG || undefined}
      data-leaving={leaving || undefined}
    >
      {hayarigamiMode && (
        <SceneCanvas
          seed={`${task.category ?? "噂"}/${task.title}`}
          intensity={hayarigamiIntensity}
          night={overdue}
          className="h-11 w-11 shrink-0 overflow-hidden rounded border border-cream/25"
        />
      )}
      {powerproMode && scout && (
        <div className="relative ml-2.5 shrink-0">
          <ScoutBust
            seed={`${task.category ?? "候補"}/${task.title}`}
            urgency={scout.urgency}
            done={task.completed}
            grade={scout.grade}
            size={54}
            className="block overflow-hidden rounded-lg"
          />
          <span
            className="pointer-events-none absolute inset-0 rounded-lg"
            // 台紙の縁そのものが階級の色になったので、この上に重ねる線は色を持たせない
            style={{ boxShadow: "inset 0 0 0 1px rgba(255,255,255,.24), 0 2px 8px -4px rgba(10,16,32,.7)" }}
          />
          {/* 階級は平たい札ではなく、盾の記章で出す */}
          <RankEmblem
            rank={scout.grade}
            size={24}
            className="absolute -bottom-1.5 -right-1.5 drop-shadow-[0_1px_2px_rgba(0,0,0,.5)]"
          />
        </div>
      )}
      {/* 丸は20pxのまま、押せる範囲だけ40pxに広げる(負の余白で行の高さは変えない) */}
      <button
        onClick={complete}
        aria-label="完了"
        className="todo-check -my-2.5 -ml-2.5 -mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
      >
        <span
          className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${
            task.completed || leaving ? "border-cream bg-cream text-ink" : task.important ? "border-alert" : "border-cream/40"
          }`}
        >
          {/* 印は文字の✓ではなく線画にし、付いた瞬間に線で描かれる(todo-check-mark)。
              完了→未完了→完了で要素が作り直されるので、描く動きは「付けた時」だけ走る */}
          {task.completed || leaving ? <CheckMark /> : null}
        </span>
      </button>
      <button className="todo-row-body min-w-0 flex-1 text-left" onClick={onOpenDetail}>
        <div className="flex flex-wrap items-center gap-1.5">
          {hayarigamiMode && (
            <span className="rounded-full border border-cream/20 bg-cream/5 px-1.5 py-0.5 font-mono text-[10px] text-cream/45">
              {hayarigamiWordsFor(wordingEnabled).fileNoPrefix}
              {foafNumberOf(task.id)}
            </span>
          )}
          {powerproMode && scout && (
            <>
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-black tracking-wider"
                style={{
                  border: "1px solid rgba(201,162,39,.5)",
                  background: "linear-gradient(180deg, rgba(255,240,186,.14), rgba(201,162,39,.08))",
                  color: "rgb(var(--cream-rgb) / .8)",
                }}
              >
                {wordingEnabled ? scout.label : scout.labelPlain}
              </span>
            </>
          )}
          {listTitle && (
            <span className="chip">{listTitle}</span>
          )}
          {/* 対応状況と客先は、一覧を追うときに件名の次によく見る情報なので、
              リスト名・分類より一段大きく・濃く出す */}
          {tag && (
            <span
              className="chip"
              data-size="lg"
              data-status-chip
              data-tone={!!autoImportantTag && tag === autoImportantTag ? "alert" : "strong"}
            >
              {tag}
              {waiting?.days != null && <span className="ml-1 font-normal tabular-nums">{waiting.days}日目</span>}
            </span>
          )}
          {waiting?.overdue && (
            // 催促の目安は「そろそろ声をかける頃」の注意。期限切れの警告(alert)とは色を分ける
            <span
              className="chip"
              data-tone="caution"
              title={`「${waiting.tag}」になってから${waiting.days}日目です。催促や状況確認の目安(${nudgeDays}日目)を過ぎています`}
            >
              <Icon emoji="⏰" /> 催促の目安
            </span>
          )}
          {postpones && postpones.count > 0 && (
            <span
              className="chip tabular-nums"
              data-tone={postpones.count >= 3 ? "alert" : undefined}
              title="期日を後ろへずらした回数と、ずらした日数の合計(サブタスクの期日も含む)"
            >
              ↪ 延期{postpones.count}回・計{postpones.totalDays}日
            </span>
          )}
          {task.category && (
            <span className="chip">
              {task.category}
            </span>
          )}
          {task.customer && (
            <span className="chip" data-size="lg" data-tone="strong">
              {task.customer}
            </span>
          )}
          <span className={`todo-title text-[0.9375rem] leading-snug text-cream ${task.completed ? "line-through" : ""}`}>{task.title}</span>
          {task.action && <span className="todo-action text-xs text-cream/50">→ {task.action}</span>}
          {task.recurrence && !task.completed && <span className="text-xs text-cream/40">🔁</span>}
          {task.projectId && (
            <span className="text-xs text-cream/40" title="案件に反映済み">
              📁
            </span>
          )}
          {task.reminderAt && !task.reminderFiredAt && (
            <span className="text-xs text-cream/40" title={`${formatDateTimeJp(task.reminderAt)}に通知`}>
              🔔 {formatDateTimeJp(task.reminderAt)}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {dueDate && (
            <span
              className={
                overdue
                  ? `font-bold ${themedMode ? emphasisTextClass(themedMode) : "text-alert"} ${themedMode ? "overrun-flicker" : ""}`
                  : dueToday
                    ? // 本日期限は「今日中に」の注意。期限切れ(alert)と見分けられるよう琥珀色にする
                      "font-bold text-caution"
                    : "text-cream/50"
              }
            >
              {task.startDate && task.dueDate
                ? `${formatDateJp(task.startDate)} → ${formatDateJp(task.dueDate)}`
                : formatDateJp(dueDate)}
              {!task.dueDate && <span className="ml-1 text-cream/30">(サブタスク)</span>}
              {dueToday && (
                <span className="chip ml-1" data-tone="caution">本日</span>
              )}
            </span>
          )}
          {/* 期日までの残り・超過の日数を、日付とは別に大きな札で見せる(遠い先は出さない) */}
          {dueDate && !task.completed && !dueToday && (() => {
            const diff = daysBetweenDateStrs(dueDate, today); // 正=超過、負=残り
            if (diff <= 0 && -diff > 14) return null;
            const soon = diff <= 0 && -diff <= 3;
            return (
              <span
                data-testid="due-days"
                className={`rounded-md px-1.5 py-0.5 text-xs font-bold tabular-nums ${
                  diff > 0
                    ? "bg-alert/20 text-alert"
                    : soon
                      ? "bg-caution/20 text-caution"
                      : "bg-cream/10 text-cream/70"
                }`}
              >
                {diff > 0 ? `${diff}日超過` : `あと${-diff}日`}
              </span>
            );
          })()}
          {/* 登山モード: この1件がザックの中でどれだけ重いか。期日を過ぎたものほど重い */}
          {packGrams !== null && (
            <span
              className="flex shrink-0 items-center gap-1"
              title={`ザックの重さ ${(packGrams / 1000).toFixed(1)}kg（期日までの余裕と重要度から決まります）`}
            >
              <span className="progress-track h-1.5 w-8 overflow-hidden rounded-full bg-cream/10">
                <span
                  className={`block h-full rounded-full ${overdue ? "bg-alert" : "bg-cream/45"}`}
                  style={{ width: `${Math.min(100, (packGrams / heaviest) * 100)}%` }}
                />
              </span>
              <span className={`text-[10px] tabular-nums ${overdue ? "font-bold text-alert" : "text-cream/45"}`}>
                {(packGrams / 1000).toFixed(1)}kg
              </span>
            </span>
          )}
          {subtasks.length > 0 && (
            <span className="text-cream/40">
              {doneCount}/{subtasks.length}
            </span>
          )}
        </div>
      </button>
      {task.url && (
        <button
          onClick={() => window.open(normalizeUrl(task.url!), "_blank", "noopener,noreferrer")}
          aria-label="リンクを開く"
          title={task.url}
          className={`${ROW_ICON_HIT} text-lg text-cream/50 hover:text-cream`}
        >
          🔗
        </button>
      )}
      {/* 行の🗂はボードに置いてある印(押すと外す)。置くのは詳細の「統合ボードに置く」から */}
      {!task.parentTaskId && task.boardX !== undefined && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            removeTodoFromBoard(task.id);
          }}
          aria-label="統合ボードから外す"
          title="統合ボードから外す"
          className={`${ROW_ICON_HIT} text-lg text-cream`}
        >
          <Icon emoji="🗂" />
        </button>
      )}
      {!task.completed && <QuickDueButton task={task} />}
      <button onClick={onToggleImportant} aria-label="重要" className={`${ROW_ICON_HIT} -mr-2 text-lg`}>
        {task.important ? <Icon emoji="★" filled className="todo-star text-alert" /> : <Icon emoji="☆" className="text-cream/30" />}
      </button>
    </div>
  );
}

// 期日をワンタップで動かす(詳細を開いて日付を入れ直さなくてよい)。
// 「今日・明日・来週月曜・期日なし」を出し、選んだら「元に戻す」付きで知らせる
function QuickDueButton({ task }: { task: TodoTask }) {
  const [open, setOpen] = useState(false);
  const today = useToday();
  const d = new Date(`${today}T00:00:00`);
  const toNextMonday = ((8 - d.getDay()) % 7) || 7;
  const options: { label: string; value: string | undefined }[] = [
    { label: "今日", value: today },
    { label: "明日", value: shiftDateStr(today, 1) },
    { label: "来週月曜", value: shiftDateStr(today, toNextMonday) },
    { label: "期日なし", value: undefined },
  ];
  async function setDue(value: string | undefined) {
    setOpen(false);
    const before = task.dueDate;
    if (before === value) return;
    await db.todoTasks.update(task.id, { dueDate: value });
    showUndoToast(
      value ? `「${task.title}」の期日を${formatDateJp(value)}にしました` : `「${task.title}」の期日を外しました`,
      () => void db.todoTasks.update(task.id, { dueDate: before })
    );
  }
  return (
    <span className="relative flex shrink-0">
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label="期日を動かす"
        aria-expanded={open}
        title="期日を今日・明日・来週月曜などへ動かす"
        className={`${ROW_ICON_HIT} text-lg ${open ? "text-cream" : "text-cream/30 hover:text-cream/70"}`}
      >
        ⏩
      </button>
      {open && (
        <span
          className="panel absolute right-0 top-full z-30 mt-1 flex w-max flex-col gap-1 p-1.5 shadow-lg"
          onClick={(e) => e.stopPropagation()}
          data-testid="quick-due"
        >
          {options.map((o) => (
            <button
              key={o.label}
              className={`rounded-md px-3 py-1.5 text-left text-xs hover:bg-cream/10 ${task.dueDate === o.value ? "font-bold text-cream" : "text-cream/80"}`}
              onClick={() => setDue(o.value)}
            >
              {o.label}
              {o.value && <span className="ml-2 text-[10px] text-cream/45">{formatDateJp(o.value)}</span>}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

// タスク詳細の画像添付欄。他の入力欄と違い「保存」ボタンを待たず、選択/削除した
// 時点で即座にDBへ反映する(画像は一覧の他編集操作から独立した添付物のため)
function TaskImageField({ task }: { task: TodoTask }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [imageDataUrl, setImageDataUrl] = useState(task.imageDataUrl);
  const [expanded, setExpanded] = useState(false);

  async function handleFile(file: File) {
    const dataUrl = await readFileAsDataUrl(file);
    setImageDataUrl(dataUrl);
    await db.todoTasks.update(task.id, { imageDataUrl: dataUrl });
  }
  async function removeImage() {
    setImageDataUrl(undefined);
    setExpanded(false);
    await db.todoTasks.update(task.id, { imageDataUrl: undefined });
  }

  return (
    <div className="flex items-center gap-2">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFile(file);
          e.target.value = "";
        }}
      />
      {imageDataUrl ? (
        <>
          <img
            src={imageDataUrl}
            alt=""
            onClick={() => setExpanded(true)}
            className="h-14 w-14 shrink-0 cursor-pointer rounded-lg border border-cream/20 object-cover"
          />
          <button className="text-xs text-cream/50 underline decoration-dotted hover:text-cream/80" onClick={() => inputRef.current?.click()}>
            画像を差し替え
          </button>
          <button className="text-xs text-alert" onClick={removeImage} aria-label={`${task.title}の画像を削除`}>
            削除
          </button>
        </>
      ) : (
        <button className="btn-pill-outline text-xs" onClick={() => inputRef.current?.click()}>
          📷 画像を追加
        </button>
      )}
      {expanded && imageDataUrl && (
        <Modal
          title={`${task.title}の画像`}
          variant="bare"
          closeOnBackdrop
          scrimClassName="bg-black/80"
          panelClassName="max-h-[85vh] max-w-full"
          onClose={() => setExpanded(false)}
        >
          <img src={imageDataUrl} alt="" className="max-h-[75vh] max-w-full rounded-lg object-contain" />
          <div className="mt-2 flex justify-center">
            <button className="btn-pill text-xs" onClick={() => setExpanded(false)}>
              閉じる
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// タスク詳細のメール添付欄。画像添付欄と同じく、選択/削除した時点で即座にDBへ反映する。
// Outlookの.msgファイル本体を保持しておき、クリックでダウンロード/OS側の既定アプリに渡す
// (このアプリ内でメールを解釈して開くことはできないため、付箋の「元のメールを開く」と同じ形)
function TaskMailField({ task }: { task: TodoTask }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [mail, setMail] = useState<MailAttachmentFields | undefined>(
    task.mailFileDataUrl
      ? { mailFileDataUrl: task.mailFileDataUrl, mailFileName: task.mailFileName ?? "mail.msg", mailSubject: task.mailSubject ?? "" }
      : undefined
  );
  // 読み込めなかった理由(空なら失敗していない)。大きすぎる等の理由が分かる時はそれを出す
  const [error, setError] = useState("");

  async function handleFile(file: File) {
    try {
      setError("");
      const attached = await attachMailFile(file);
      setMail(attached);
      await db.todoTasks.update(task.id, {
        mailFileDataUrl: attached.mailFileDataUrl,
        mailFileName: attached.mailFileName,
        mailSubject: attached.mailSubject,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "読み込み失敗(.msg形式か確認してください)");
    }
  }
  async function removeMail() {
    setMail(undefined);
    await db.todoTasks.update(task.id, { mailFileDataUrl: undefined, mailFileName: undefined, mailSubject: undefined });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        ref={inputRef}
        type="file"
        accept=".msg"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFile(file);
          e.target.value = "";
        }}
      />
      {mail ? (
        <>
          <button
            type="button"
            onClick={() => openMailAttachment(mail.mailFileDataUrl, mail.mailFileName || "mail.msg")}
            title="ダウンロードして元のメールを開きます(既定のメールアプリに渡されます)"
            className="rounded-lg border border-cream/20 bg-ink px-3 py-1.5 text-xs text-cream hover:border-cream/40"
          >
            📧 {mail.mailSubject || mail.mailFileName}
          </button>
          <button className="text-xs text-cream/50 underline decoration-dotted hover:text-cream/80" onClick={() => inputRef.current?.click()}>
            差し替え
          </button>
          <button className="text-xs text-alert" onClick={removeMail} aria-label={`${task.title}の添付メールを削除`}>
            削除
          </button>
        </>
      ) : (
        <button className="btn-pill-outline text-xs" onClick={() => inputRef.current?.click()}>
          📧 メールを添付 (.msg)
        </button>
      )}
      {error && <span className="text-xs text-alert">{error}</span>}
    </div>
  );
}

function TaskDetailModal({
  task,
  subtasks,
  lists,
  tagOptions,
  categoryOptions,
  customerOptions,
  today,
  linkedProjectTitle,
  copiedFromTitle,
  onClose,
  onComplete,
  onArchive,
  onToggleMyDay,
  onDelete,
  onCopy,
  onReflectToProject,
  onAddToToday,
  onConvertToMemo,
  alreadyAddedToToday,
  parentTask,
  onOpenParent,
  onRequestParentChange,
  onPromote,
}: {
  task: TodoTask;
  subtasks: TodoTask[];
  lists: TodoList[];
  tagOptions: string[];
  categoryOptions: string[];
  customerOptions: string[];
  today: string;
  linkedProjectTitle?: string;
  /** 「コピーして追加」で作った直後なら、元のタスクの名前 */
  copiedFromTitle?: string;
  onClose: () => void;
  /** 完了にする(未完了に戻す)。閉じるのは呼ぶ側で行う */
  onComplete: () => void;
  onArchive: () => void;
  onToggleMyDay: () => void;
  onDelete: () => void;
  onCopy: () => void;
  onReflectToProject: (category: string, workName: string) => void;
  onAddToToday: (category: string, workName: string) => void;
  onConvertToMemo: () => void;
  alreadyAddedToToday: boolean;
  /** サブタスクの時、その親 */
  parentTask?: TodoTask;
  /** 親の詳細へ移る */
  onOpenParent: () => void;
  /** 親を選ぶ(サブタスクにする・親を変更)。詳細は呼ぶ側で閉じる */
  onRequestParentChange: () => void;
  /** 通常のタスクに戻す */
  onPromote: () => void;
}) {
  // サブタスクの詳細では、サブタスクで使わない項目(リスト・繰り返し・マイデイ・アーカイブ・コピー・
  // さらに下のサブタスク)を出さない。リストは親に合わせて決まり、サブタスクは1段まで
  const isSubtask = !!task.parentTaskId;
  const [autoImportantTag] = useSetting("todo.autoImportantTag", "対応中");
  const [showReflectDialog, setShowReflectDialog] = useState(false);
  const [showAddToTodayDialog, setShowAddToTodayDialog] = useState(false);
  const [title, setTitle] = useState(task.title);
  const [listId, setListId] = useState(task.listId);
  const [initialListId] = useState(task.listId);
  const [action, setAction] = useState(task.action ?? "");
  const [url, setUrl] = useState(task.url ?? "");
  const [notes, setNotes] = useState(task.notes ?? "");
  const [startDate, setStartDate] = useState(task.startDate ?? "");
  const [dueDate, setDueDate] = useState(task.dueDate ?? "");
  const [reminderInput, setReminderInput] = useState(task.reminderAt ? toDatetimeLocalValue(task.reminderAt) : "");
  const [tagMode, setTagMode] = useState(task.tag && !tagOptions.includes(task.tag) ? CUSTOM_TAG_VALUE : (task.tag ?? NO_TAG_VALUE));
  const [customTag, setCustomTag] = useState(task.tag && !tagOptions.includes(task.tag) ? task.tag : "");
  const [categoryMode, setCategoryMode] = useState(
    task.category && !categoryOptions.includes(task.category) ? CUSTOM_CATEGORY_VALUE : (task.category ?? NO_CATEGORY_VALUE)
  );
  const [customCategory, setCustomCategory] = useState(
    task.category && !categoryOptions.includes(task.category) ? task.category : ""
  );
  const [customerMode, setCustomerMode] = useState(
    task.customer && !customerOptions.includes(task.customer) ? CUSTOM_CUSTOMER_VALUE : (task.customer ?? NO_CUSTOMER_VALUE)
  );
  const [customCustomer, setCustomCustomer] = useState(
    task.customer && !customerOptions.includes(task.customer) ? task.customer : ""
  );
  const [clientId, setClientId] = useState(task.clientId ?? "");
  const clients = useLiveQuery(() => db.clients.orderBy("order").toArray(), []);
  const [recurrenceEnabled, setRecurrenceEnabled] = useState(!!task.recurrence);
  const [recurrence, setRecurrence] = useState<RecurrenceRule>(
    task.recurrence ?? { type: "weekly", interval: 1, weekdays: [new Date().getDay()] }
  );
  // 画面に出す値・保存する値・次回期日の計算に使う値を同じにするため、利用者がまだ触っていない項目は
  // 期日(無ければ今日)から補った形(rec)で表示し、保存時もそのまま書き込む。以前は「毎月1日」と
  // 表示しながら保存はされず、実際は期日の日付で繰り返していた
  const rec = fillRecurrenceDefaults(recurrence, dueDate || today);
  const [newSubtask, setNewSubtask] = useState("");
  // 「くわしく」の開閉は次に開いた時も同じにする(毎回開け直す手間をなくす)
  const [moreOpenStr, setMoreOpenStr] = useSetting("todo.detailMoreOpen", "false");
  const moreOpen = moreOpenStr === "true";

  function resolveTag(): string | undefined {
    if (tagMode === CUSTOM_TAG_VALUE) return customTag.trim() || undefined;
    return tagMode || undefined;
  }

  function resolveCategory(): string | undefined {
    if (categoryMode === CUSTOM_CATEGORY_VALUE) return customCategory.trim() || undefined;
    return categoryMode || undefined;
  }

  function resolveCustomer(): string | undefined {
    if (customerMode === CUSTOM_CUSTOMER_VALUE) return customCustomer.trim() || undefined;
    return customerMode || undefined;
  }

  // 開いた時の入力内容。✕・背景・Escで閉じた時に、変わっていれば黙って捨てずに保存する
  const editSnapshot = JSON.stringify([
    title, listId, action, url, notes, startDate, dueDate, tagMode, customTag, categoryMode, customCategory,
    customerMode, customCustomer, clientId, recurrenceEnabled, recurrenceEnabled ? recurrence : null,
  ]);
  const [initialSnapshot] = useState(editSnapshot);
  // 開いた時点の各項目の値(保存時に、触っていない項目を書き込まないための比較用)
  const initialValues = useRef<Partial<Record<keyof TodoTask, string>>>({});
  if (Object.keys(initialValues.current).length === 0) {
    const init0 = !(subtasks.length > 0) ? resolveTag() : undefined;
    initialValues.current = {
      title: JSON.stringify(title.trim()),
      action: JSON.stringify(action.trim() || undefined),
      url: JSON.stringify(url.trim() || undefined),
      notes: JSON.stringify(notes.trim() || undefined),
      startDate: JSON.stringify(startDate || undefined),
      dueDate: JSON.stringify(dueDate || undefined),
      category: JSON.stringify(resolveCategory()),
      customer: JSON.stringify(resolveCustomer()),
      clientId: JSON.stringify(clientId || undefined),
      recurrence: JSON.stringify(recurrenceEnabled ? rec : undefined),
      ...(subtasks.length > 0 ? {} : { tag: JSON.stringify(init0) }),
    };
  }
  const dirty = editSnapshot !== initialSnapshot;

  // 閉じる: 変更があれば保存してから閉じる(件名が空なら保存できないのでそのまま閉じる)
  function requestClose() {
    if (closingRef.current) return;
    if (dirty && title.trim()) void save();
    else onClose();
  }

  // 保存して閉じる・完了にするの途中で、もう一度押されたり Esc されたりしても二重に書き込まない
  const closingRef = useRef(false);

  // 親の付け替え・親の詳細へ移る前に、直した分を書き込んでおく(閉じると入力内容が消えるため)
  async function saveThen(next: () => void) {
    if (closingRef.current) return;
    closingRef.current = true;
    if (dirty && title.trim()) await writeUpdates();
    next();
  }

  // 完了にする: 直した分を先に書き込んでから完了にする
  async function completeFromDetail() {
    if (closingRef.current) return;
    closingRef.current = true;
    if (dirty && title.trim()) await writeUpdates();
    onComplete();
  }

  async function save() {
    if (!title.trim() || closingRef.current) return;
    closingRef.current = true;
    try {
      await writeUpdates();
    } catch (e) {
      closingRef.current = false;
      throw e;
    }
    onClose();
  }

  async function writeUpdates() {
    // サブタスクを持つ場合、対応状況はサブタスク側から自動算出されるため手動では上書きしない
    // (この場合tagModeのUIも読み取り専用のため、resolveTag()の値はそもそも使わない)
    const hasSubtasks = subtasks.length > 0;
    const tag = hasSubtasks ? effectiveTag(task, subtasks, tagOptions) : resolveTag();
    const updates: Partial<TodoTask> = {
      title: title.trim(),
      action: action.trim() || undefined,
      url: url.trim() || undefined,
      notes: notes.trim() || undefined,
      startDate: startDate || undefined,
      dueDate: dueDate || undefined,
      category: resolveCategory(),
      customer: resolveCustomer(),
      clientId: clientId || undefined,
      recurrence: recurrenceEnabled ? rec : undefined,
    };
    if (!hasSubtasks) {
      updates.tag = tag;
    }
    // 開いてから触っていない項目は書き込まない。開いている間にほかの所(本日の作業の完了で
    // 繰り返しの期日が進んだ等)で変わった値を、開いた時の古い値で上書きしないため
    const init = initialValues.current;
    for (const key of Object.keys(init) as (keyof typeof init)[]) {
      if (key in updates && JSON.stringify(updates[key]) === init[key]) delete updates[key];
    }
    // 設定で指定したタグが選択されていれば自動的に重要にする（タグを外しても重要フラグは自動では解除しない）
    if (autoImportantTag && tag === autoImportantTag) {
      updates.important = true;
    }
    // 期日を今日にした場合はマイデイに自動反映する
    // (今日のマイデイから手で外した後、期日を変えずに保存しただけなら入れ直さない)
    if (dueDate === today && (task.dueDate !== today || task.myDayDismissedDate !== today)) {
      updates.myDayDate = today;
    }
    // リストを変更した場合、サブタスクも一緒に新しいリストへ移す(サブタスクだけ元の
    // リストに取り残されて宙に浮いてしまうのを防ぐ)。並び順は移動先リストの末尾にする
    // 開いている間に親の付け替えなどでリストが変わった時に、開いた時のリストへ戻さない
    const listChanged = listId !== task.listId && listId !== initialListId;
    if (listChanged) {
      updates.listId = listId;
      if (!task.parentTaskId) {
        const count = (await db.todoTasks.where("listId").equals(listId).toArray()).filter((t) => !t.parentTaskId).length;
        updates.order = count;
      }
    }
    // 開始日(優先)または期日が設定されていれば、リスト内で日付順の位置に並べ替える
    // (リストを変更した場合は移動先リストの末尾を優先するため、ここでは上書きしない)
    // 日付を変えていない保存(メモだけ直した等)では並べ替えない。手で並べ替えた位置が、
    // 開いて保存するたびに日付順へ戻ってしまうのを防ぐ
    const sortDate = startDate || dueDate;
    const datesChanged = (startDate || "") !== (task.startDate ?? "") || (dueDate || "") !== (task.dueDate ?? "");
    if (sortDate && datesChanged && !task.parentTaskId && !listChanged) {
      updates.order = await computeDateOrderedPosition(task.listId, task.id, sortDate);
    }
    await db.todoTasks.update(task.id, updates);
    if (listChanged && subtasks.length > 0) {
      await db.transaction("rw", db.todoTasks, async () => {
        for (const sub of subtasks) await db.todoTasks.update(sub.id, { listId });
      });
    }
  }

  // 通知(リマインダー)は他のフィールドと違い「保存」ボタンを待たず即座に反映する
  // (お気に入りやマイデイ追加などの即時アクションと同じ扱い)。再設定した場合は
  // reminderFiredAtをクリアし、その新しい時刻でまた通知できるようにする
  async function setReminder() {
    const ms = fromDatetimeLocalValue(reminderInput);
    if (!ms) return;
    await db.todoTasks.update(task.id, { reminderAt: ms, reminderFiredAt: undefined });
  }

  async function clearReminder() {
    setReminderInput("");
    await db.todoTasks.update(task.id, { reminderAt: undefined, reminderFiredAt: undefined });
  }

  async function addSubtask() {
    if (!newSubtask.trim()) return;
    // subtasks.lengthだと、ガイドインポート等で大きい/歯抜けのorder値が既に
    // 付いている場合に既存サブタスクより手前に来てしまうことがあるため、
    // 実際の最大orderの次の値を使って確実に最下部に追加する
    const maxOrder = subtasks.reduce((max, s) => Math.max(max, s.order), -1);
    await db.todoTasks.add({
      id: uid(),
      listId: task.listId,
      parentTaskId: task.id,
      title: newSubtask.trim(),
      important: false,
      completed: false,
      order: maxOrder + 1,
      createdAt: Date.now(),
      // 最初のサブタスクを足すと、親の対応状況はサブタスクから決まるようになり、親に付けていた
      // 対応状況が消えたように見えていた。最初の1件には親の対応状況を引き継ぐ
      ...(subtasks.length === 0 && task.tag ? { tag: task.tag } : {}),
    });
    setNewSubtask("");
  }

  async function toggleSubtask(sub: TodoTask) {
    await db.todoTasks.update(sub.id, { completed: !sub.completed, completedAt: !sub.completed ? Date.now() : undefined });
  }

  // ✕は小さく押し間違えやすいので、消した直後なら元に戻せるようにする
  async function deleteSubtask(sub: TodoTask) {
    const trashId = await trashTodos(todoTrashLabel([sub]), [sub]);
    await db.todoTasks.delete(sub.id);
    showUndoToast(`サブタスク「${sub.title}」を削除しました`, async () => {
      if (await isTrashItemGone(trashId)) return showUndoToast(TRASH_ALREADY_RESTORED_MESSAGE);
      if (trashId) await deleteFromTrash(trashId);
      await db.todoTasks.add(sub);
    });
  }

  async function updateSubtaskDueDate(sub: TodoTask, dueDate: string) {
    await db.todoTasks.update(sub.id, { dueDate: dueDate || undefined });
  }

  async function updateSubtaskTitle(sub: TodoTask, title: string) {
    const trimmed = title.trim();
    if (!trimmed || trimmed === sub.title) return;
    await db.todoTasks.update(sub.id, { title: trimmed });
  }

  // 畳んだ中で値が入っている項目。編集中の値(まだ保存していない分)で判定し、
  // 即時保存の通知・画像・メールだけはタスク本体を見る
  const foldedSetLabels = [
    recurrenceEnabled && !isSubtask ? "繰り返し" : "",
    task.reminderAt ? "通知" : "",
    action.trim() ? "アクション" : "",
    url.trim() ? "URL" : "",
    task.imageDataUrl ? "画像" : "",
    task.mailFileDataUrl ? "メール" : "",
    resolveCategory() ? "分類" : "",
    resolveCustomer() ? "客先" : "",
    clientId ? "取引先" : "",
    startDate ? "開始日" : "",
  ].filter(Boolean);

  return (
    <Modal title={copiedFromTitle !== undefined ? "タスクの詳細（コピー）" : "タスクの詳細"} onClose={requestClose}>
      <div className="max-h-[70vh] space-y-3 overflow-y-auto">
        {copiedFromTitle !== undefined && (
          <p className="rounded-lg border border-cream/30 bg-cream/10 px-3 py-2 text-sm text-cream" role="status" data-testid="todo-copied-notice">
            📋 「{copiedFromTitle}」をコピーして、新しいタスクとして追加しました。ここで直すとコピーの方が変わります（元のタスクはそのまま）。
          </p>
        )}
        {isSubtask && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-cream/15 bg-cream/[0.04] px-3 py-2" data-testid="todo-detail-parent">
            <span className="text-xs text-cream/60">親:</span>
            <button
              type="button"
              className="min-w-0 max-w-full truncate text-left text-sm text-cream underline decoration-dotted underline-offset-2"
              onClick={() => void saveThen(onOpenParent)}
              title="親タスクの詳細を開きます"
            >
              {parentTask?.title ?? "（見つかりません）"}
            </button>
            <span className="ml-auto flex gap-2">
              <button type="button" className="btn-pill-outline text-xs" onClick={() => void saveThen(onRequestParentChange)}>
                親を変更
              </button>
              <button type="button" className="btn-pill-outline text-xs" onClick={() => void saveThen(onPromote)}>
                通常のタスクに戻す
              </button>
            </span>
          </div>
        )}
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
          placeholder="タイトル"
        />

        {/* 見出し・入力欄は2列の格子で左端をそろえる */}
        <div className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
          <label className="text-xs text-cream/60">期日</label>
          <div className="flex min-w-0 flex-wrap items-center gap-2 [&>input]:max-w-full [&>select]:max-w-full">
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
            />
            {dueDate && (
              <button className="text-xs text-cream/50 hover:text-alert" onClick={() => setDueDate("")}>
                クリア
              </button>
            )}
          </div>
        </div>
        <DueDateLoadWarning dateStr={dueDate} excludeTodoId={task.id} />

        <div className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
          <label className="text-xs text-cream/60">対応状況</label>
          <div className="flex min-w-0 flex-wrap items-center gap-2 [&>input]:max-w-full [&>select]:max-w-full">
          {subtasks.length > 0 ? (
            <>
              <span className="rounded-full border border-cream/20 bg-cream/10 px-2 py-0.5 text-xs text-cream">
                {effectiveTag(task, subtasks, tagOptions) ?? "未設定"}
              </span>
              <span className="text-[10px] text-cream/40">サブタスクの対応状況から自動的に決まります</span>
            </>
          ) : (
            <>
              <select
                value={tagMode}
                onChange={(e) => setTagMode(e.target.value)}
                className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
              >
                <option value={NO_TAG_VALUE}>対応状況なし</option>
                {tagOptions.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
                <option value={CUSTOM_TAG_VALUE}>＋ 新しい対応状況...</option>
              </select>
              {tagMode === CUSTOM_TAG_VALUE && (
                <input
                  value={customTag}
                  onChange={(e) => setCustomTag(e.target.value)}
                  placeholder="対応状況名"
                  className="w-28 rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                />
              )}
            </>
          )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {!isSubtask && (
            <button
              className={task.myDayDate === today ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
              onClick={onToggleMyDay}
            >
              <IconLabel text={`☀ ${task.myDayDate === today ? "マイデイから削除" : "マイデイに追加"}`} />
            </button>
          )}
          <button
            className={alreadyAddedToToday ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setShowAddToTodayDialog(true)}
            disabled={alreadyAddedToToday}
          >
            <IconLabel text={`📌 ${alreadyAddedToToday ? "本日の作業に追加済み" : "本日の作業に追加"}`} />
          </button>
          {!isSubtask && (
            <button
              className="btn-pill-outline text-xs disabled:opacity-40"
              onClick={() => void saveThen(onRequestParentChange)}
              disabled={subtasks.length > 0}
              title={
                subtasks.length > 0
                  ? "サブタスクを持つタスクは、ほかのタスクのサブタスクにできません（1段まで）"
                  : "ほかのタスクの下に入れて、サブタスクにします"
              }
            >
              サブタスクにする…
            </button>
          )}
        </div>
        {!isSubtask && subtasks.length > 0 && (
          <p className="-mt-1 text-[10px] text-cream/40">
            サブタスクを持つため「サブタスクにする」は使えません（サブタスクは1段まで）
          </p>
        )}

        {showReflectDialog && (
          <CategoryWorkNameDialog
            title="案件に反映"
            confirmLabel="反映する"
            defaultCategory={task.tag ?? ""}
            defaultWorkName={task.title}
            onConfirm={(category, workName) => {
              onReflectToProject(category, workName);
              setShowReflectDialog(false);
            }}
            onClose={() => setShowReflectDialog(false)}
          />
        )}

        {showAddToTodayDialog && (
          <CategoryWorkNameDialog
            title="本日の作業に追加"
            confirmLabel="追加する"
            defaultCategory={linkedProjectTitle ?? task.tag ?? ""}
            defaultWorkName={task.title}
            onConfirm={(category, workName) => {
              onAddToToday(category, workName);
              setShowAddToTodayDialog(false);
            }}
            onClose={() => setShowAddToTodayDialog(false)}
          />
        )}

        {/* サブタスク: 行は背景つきで区別し、字下げはしない(追加欄がほかの欄と左端をそろえる)。
            サブタスクの詳細では出さない(3段目を作らせない) */}
        {!isSubtask && (
        <div>
          <h4 className="mb-1.5 text-xs font-bold text-cream/70">サブタスク</h4>
          <div className="space-y-1.5">
            {subtasks.map((sub) => (
              <div key={sub.id} className="flex items-center gap-2 rounded-lg bg-ink/50 px-2 py-1.5">
                <button
                  onClick={() => toggleSubtask(sub)}
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 text-[10px] ${
                    sub.completed ? "border-cream bg-cream text-ink" : "border-cream/40"
                  }`}
                >
                  {sub.completed ? "✓" : ""}
                </button>
                <input
                  key={sub.id}
                  defaultValue={sub.title}
                  onBlur={(e) => updateSubtaskTitle(sub, e.target.value)}
                  onKeyDown={(e) => isSubmitEnter(e) && e.currentTarget.blur()}
                  className={`flex-1 rounded-md border border-transparent bg-transparent px-1 py-0.5 text-xs text-cream hover:border-cream/20 focus:border-cream/30 focus:bg-ink focus:outline-none ${
                    sub.completed ? "text-cream/40 line-through" : ""
                  }`}
                />
                <input
                  key={sub.id + (sub.dueDate ?? "")}
                  type="date"
                  defaultValue={sub.dueDate ?? ""}
                  onBlur={(e) => updateSubtaskDueDate(sub, e.target.value)}
                  className="w-32 shrink-0 rounded-md border border-cream/20 bg-ink px-1.5 py-1 text-[11px] text-cream"
                />
                {sub.dueDate && (
                  <button
                    className={`${TOUCH_HIT} shrink-0 text-[11px] text-cream/40 hover:text-alert`}
                    onClick={() => updateSubtaskDueDate(sub, "")}
                    aria-label="期日をクリア"
                  >
                    ✕
                  </button>
                )}
                <button className={`${TOUCH_HIT} text-cream/40 hover:text-alert`} onClick={() => deleteSubtask(sub)} aria-label={`${sub.title}を削除`}>
                  ✕
                </button>
              </div>
            ))}
            <div className="flex items-center gap-2">
              <input
                value={newSubtask}
                onChange={(e) => setNewSubtask(e.target.value)}
                onKeyDown={(e) => isSubmitEnter(e) && addSubtask()}
                placeholder="+ サブタスクを追加"
                className="flex-1 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-xs text-cream"
              />
              <button className="btn-pill-outline text-xs" onClick={addSubtask}>
                追加
              </button>
            </div>
          </div>
        </div>
        )}

        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="メモ"
          rows={3}
          className="w-full rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
        />

        {/* よく使う項目(期日・対応状況・サブタスク・メモ)だけを常に出し、残りはここへ畳む。
            スマホで期日やサブタスクが画面の外へ押し出されていたため。畳んでいても値はこの
            コンポーネントのstateが持っているので、「保存」は開閉に関係なく全項目を書き込む */}
        <div>
          <button
            type="button"
            className="btn-pill-outline w-full text-xs"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpenStr(moreOpen ? "false" : "true")}
          >
            {moreOpen ? "▲ くわしくを閉じる" : isSubtask ? "▼ くわしく（分類・客先・通知 など）" : "▼ くわしく（リスト・分類・繰り返し など）"}
          </button>
          {/* 畳んだまま設定済みの項目に気づけないと困るので、閉じている間は何が入っているかだけ1行で出す */}
          {!moreOpen && foldedSetLabels.length > 0 && (
            <p className="mt-1 text-[11px] text-cream/60" data-testid="todo-detail-folded-summary">
              設定あり: {foldedSetLabels.join("・")}
            </p>
          )}
        </div>
        {moreOpen && (
          <div className="space-y-3">
            {lists.length > 1 && !isSubtask && (
              <label className="grid grid-cols-[4.5rem_1fr] items-center gap-2 text-xs text-cream/60">
                リスト
                <select
                  value={listId}
                  onChange={(e) => setListId(e.target.value)}
                  className="min-w-0 rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                >
                  {lists.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.title}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <input
              value={action}
              onChange={(e) => setAction(e.target.value)}
              className="w-full rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
              placeholder="アクション（次にすべき行動）"
            />

            <div className="flex items-center gap-2">
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="w-full rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                placeholder="URL（一覧のリンクボタンから開けます）"
              />
              {url.trim() && (
                <button
                  onClick={() => window.open(normalizeUrl(url.trim()), "_blank", "noopener,noreferrer")}
                  aria-label="リンクを開く"
                  className="shrink-0 text-lg text-cream/50 hover:text-cream"
                >
                  🔗
                </button>
              )}
            </div>

            <TaskImageField task={task} />
            <TaskMailField task={task} />

            <div className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
              <label className="text-xs text-cream/60">分類</label>
              <div className="flex min-w-0 flex-wrap items-center gap-2 [&>input]:max-w-full [&>select]:max-w-full">
                <select
                  value={categoryMode}
                  onChange={(e) => setCategoryMode(e.target.value)}
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                >
                  <option value={NO_CATEGORY_VALUE}>分類なし</option>
                  {categoryOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                  <option value={CUSTOM_CATEGORY_VALUE}>＋ 新しい分類...</option>
                </select>
                {categoryMode === CUSTOM_CATEGORY_VALUE && (
                  <input
                    value={customCategory}
                    onChange={(e) => setCustomCategory(e.target.value)}
                    placeholder="分類名"
                    className="w-28 rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                  />
                )}
              </div>
            </div>

            <div className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
              <label className="text-xs text-cream/60">客先</label>
              <div className="flex min-w-0 flex-wrap items-center gap-2 [&>input]:max-w-full [&>select]:max-w-full">
                <select
                  value={customerMode}
                  onChange={(e) => setCustomerMode(e.target.value)}
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                >
                  <option value={NO_CUSTOMER_VALUE}>客先なし</option>
                  {customerOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                  <option value={CUSTOM_CUSTOMER_VALUE}>＋ 新しい客先...</option>
                </select>
                {customerMode === CUSTOM_CUSTOMER_VALUE && (
                  <input
                    value={customCustomer}
                    onChange={(e) => setCustomCustomer(e.target.value)}
                    placeholder="客先名"
                    className="w-28 rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                  />
                )}
              </div>
            </div>

            <div className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
              <label className="text-xs text-cream/60">取引先</label>
              <div className="flex min-w-0 flex-wrap items-center gap-2 [&>input]:max-w-full [&>select]:max-w-full">
                <select
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                >
                  <option value="">（なし）</option>
                  {(clients ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <span className="text-[10px] text-cream/40">「案件」タブで登録した取引先マスタと紐付けます（客先とは別）</span>
              </div>
            </div>

            <div className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
              <label className="text-xs text-cream/60">開始日</label>
              <div className="flex min-w-0 flex-wrap items-center gap-2 [&>input]:max-w-full [&>select]:max-w-full">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                />
                {startDate && (
                  <button className="text-xs text-cream/50 hover:text-alert" onClick={() => setStartDate("")}>
                    クリア
                  </button>
                )}
              </div>
            </div>
            <p className="text-[10px] text-cream/40">
              開始日を設定した場合、リスト内の並び順は期日ではなく開始日が優先されます。
            </p>

            <div className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
              <label className="text-xs text-cream/60"><IconLabel text="🔔 通知" /></label>
              <div className="flex min-w-0 flex-wrap items-center gap-2 [&>input]:max-w-full [&>select]:max-w-full">
                <input
                  type="datetime-local"
                  value={reminderInput}
                  onChange={(e) => setReminderInput(e.target.value)}
                  className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
                />
                <button className="btn-pill-outline text-xs" onClick={setReminder} disabled={!reminderInput}>
                  設定
                </button>
                {task.reminderAt && (
                  <button className="text-xs text-cream/50 hover:text-alert" onClick={clearReminder}>
                    クリア
                  </button>
                )}
              </div>
            </div>
            {task.reminderAt && (
              <p className="text-[10px] text-cream/40">
                {formatDateTimeJp(task.reminderAt)}に通知{task.reminderFiredAt ? "（通知済み）" : ""}
              </p>
            )}

            {/* 繰り返し設定(サブタスクは親の繰り返しに合わせて進むので出さない) */}
            {!isSubtask && (
            <div className="rounded-lg border border-cream/10 p-3">
              <label className="flex items-center gap-2 text-xs text-cream/70">
                <input
                  type="checkbox"
                  checked={recurrenceEnabled}
                  onChange={(e) => setRecurrenceEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-cream/30 bg-ink accent-cream"
                />
                繰り返し
              </label>
              {recurrenceEnabled && (
                <div className="mt-2 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {/* 種類を変えたら細かい指定は捨て、新しい種類の既定(期日から決まる)を出し直す */}
                    <select
                      value={rec.type}
                      onChange={(e) => setRecurrence({ type: e.target.value as RecurrenceType, interval: rec.interval })}
                      className="rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-xs text-cream"
                    >
                      {(Object.keys(RECURRENCE_TYPE_LABELS) as RecurrenceType[]).map((t) => (
                        <option key={t} value={t}>
                          {RECURRENCE_TYPE_LABELS[t]}
                        </option>
                      ))}
                    </select>
                    <span className="text-xs text-cream/60">間隔</span>
                    <input
                      type="number"
                      min={1}
                      value={rec.interval}
                      onChange={(e) => setRecurrence({ ...rec, interval: Math.max(1, Number(e.target.value) || 1) })}
                      className="w-14 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-center text-xs text-cream"
                    />
                  </div>

                  {rec.type === "weekly" && (
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        onClick={() => setRecurrence({ ...rec, weekdays: [1, 2, 3, 4, 5] })}
                        className="btn-pill-outline text-xs"
                      >
                        平日
                      </button>
                      {WEEKDAY_JP.map((label, w) => {
                        const active = (rec.weekdays ?? []).includes(w);
                        return (
                          <button
                            key={w}
                            onClick={() => {
                              const cur = rec.weekdays ?? [];
                              const next = active ? cur.filter((x) => x !== w) : [...cur, w];
                              setRecurrence({ ...rec, weekdays: next });
                            }}
                            className={active ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {rec.type === "monthlyDate" && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
                      <span>毎月</span>
                      <button
                        onClick={() => setRecurrence({ ...rec, day: 1 })}
                        className={rec.day === 1 ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                      >
                        月初
                      </button>
                      <button
                        onClick={() => setRecurrence({ ...rec, day: -1 })}
                        className={rec.day === -1 ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                      >
                        月末
                      </button>
                      {rec.day !== -1 && (
                        <>
                          <input
                            type="number"
                            min={1}
                            max={31}
                            value={rec.day}
                            onChange={(e) => setRecurrence({ ...rec, day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })}
                            className="w-14 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-center text-xs text-cream"
                          />
                          <span>日</span>
                        </>
                      )}
                    </div>
                  )}

                  {rec.type === "monthlyWeekday" && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
                      <span>毎月</span>
                      <select
                        value={rec.ordinal}
                        onChange={(e) => setRecurrence({ ...rec, ordinal: Number(e.target.value) as 1 | 2 | 3 | 4 | -1 })}
                        className="rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-xs text-cream"
                      >
                        {([1, 2, 3, 4, -1] as (1 | 2 | 3 | 4 | -1)[]).map((o) => (
                          <option key={o} value={o}>
                            {ORDINAL_LABELS[o]}
                          </option>
                        ))}
                      </select>
                      <select
                        value={rec.weekday}
                        onChange={(e) => setRecurrence({ ...rec, weekday: Number(e.target.value) })}
                        className="rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-xs text-cream"
                      >
                        {WEEKDAY_JP.map((label, w) => (
                          <option key={w} value={w}>
                            {label}曜日
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {rec.type === "yearly" && (
                    <div className="flex items-center gap-2 text-xs text-cream/60">
                      <span>毎年</span>
                      <input
                        type="number"
                        min={1}
                        max={12}
                        value={rec.month}
                        onChange={(e) => setRecurrence({ ...rec, month: Math.min(12, Math.max(1, Number(e.target.value) || 1)) })}
                        className="w-14 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-center text-xs text-cream"
                      />
                      <span>月</span>
                      <input
                        type="number"
                        min={1}
                        max={31}
                        value={rec.day}
                        onChange={(e) => setRecurrence({ ...rec, day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })}
                        className="w-14 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-center text-xs text-cream"
                      />
                      <span>日</span>
                    </div>
                  )}
                  <p className="text-[10px] text-cream/40">完了にすると自動で次回の期日に進み、完了状態には戻りません。</p>
                </div>
              )}
            </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                className={task.projectId ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                onClick={() => setShowReflectDialog(true)}
                disabled={!!task.projectId}
              >
                📁 {task.projectId ? "案件に反映済み" : "案件に反映"}
              </button>
              <button
                className="btn-pill-outline text-xs"
                onClick={onConvertToMemo}
                title={subtasks.length > 0 ? "サブタスクを含めてチェックリスト付箋にします" : "タイトル・次の行動・メモをまとめた付箋にします"}
              >
                <IconLabel text="📝 メモに変換" />
              </button>
              {!task.parentTaskId && (
                <button
                  className={task.boardX !== undefined ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                  onClick={() => {
                    if (task.boardX !== undefined) removeTodoFromBoard(task.id);
                    else placeTodoOnBoard(task.id);
                  }}
                >
                  <IconLabel text={`🗂 ${task.boardX !== undefined ? "統合ボードから外す" : "統合ボードに置く"}`} />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 狭い画面で折り返しても、主ボタン群は右寄せ・「保存」がいちばん右(最後)に来るようにする */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-cream/10 pt-3">
        <div className="flex items-center gap-3">
          <button className="text-xs text-alert" onClick={onDelete}>
            タスクを削除
          </button>
          {!isSubtask && (
          <button
            className="text-xs text-cream/50 hover:text-cream"
            onClick={onArchive}
            title={
              task.archived
                ? "通常の一覧・検索に戻します"
                : "削除せずに、通常の一覧・検索の既定表示から外します"
            }
          >
            <IconLabel text={task.archived ? "🗄 アーカイブを解除" : "🗄 アーカイブする"} />
          </button>
          )}
        </div>
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          {!isSubtask && (
            <button className="btn-pill-outline text-sm" onClick={onCopy} title="内容をコピーして新しいタスクを追加します">
              コピーして追加
            </button>
          )}
          <button
            className="btn-pill-outline text-sm"
            onClick={() => void completeFromDetail()}
            title={task.completed ? "未完了に戻します" : "直した内容を保存して、完了にします"}
          >
            {task.completed ? "↺ 未完了に戻す" : "✓ 完了にする"}
          </button>
          <button className="btn-pill text-sm" onClick={save}>
            保存
          </button>
        </div>
      </div>
    </Modal>
  );
}

// 対応状況(タグ)または分類(カテゴリ)を列にした、ドラッグ&ドロップで移動できるかんばん表示
function KanbanBoard({
  tasks,
  subtasksByParent,
  axis,
  onAxisChange,
  tagOptions,
  categoryOptions,
  autoImportantTag,
  onMoveTask,
  onOpenDetail,
}: {
  tasks: TodoTask[];
  subtasksByParent: Map<string, TodoTask[]>;
  axis: KanbanAxis;
  onAxisChange: (axis: KanbanAxis) => void;
  tagOptions: string[];
  categoryOptions: string[];
  autoImportantTag: string;
  onMoveTask: (task: TodoTask, axis: KanbanAxis, value: string | undefined) => void;
  onOpenDetail: (task: TodoTask) => void;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const columns = useMemo(() => [...(axis === "tag" ? tagOptions : categoryOptions), KANBAN_UNSET], [axis, tagOptions, categoryOptions]);

  // 対応状況の列分けは、サブタスクを持つタスクなら自動算出したeffectiveTagで行う
  // (対応状況はサブタスクから自動的に決まるため、手動のtask.tagはもう使わない)
  const tasksByColumn = useMemo(() => {
    const map = new Map<string, TodoTask[]>();
    for (const col of columns) map.set(col, []);
    for (const t of tasks) {
      const value = axis === "tag" ? effectiveTag(t, subtasksByParent.get(t.id) ?? [], tagOptions) : t.category;
      const col = value && map.has(value) ? value : KANBAN_UNSET;
      map.get(col)!.push(t);
    }
    return map;
  }, [tasks, axis, columns, subtasksByParent, tagOptions]);

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over) return;
    const overId = String(over.id);
    if (!overId.startsWith("col:")) return;
    const value = overId.slice(4);
    const task = tasks.find((t) => t.id === active.id);
    if (!task) return;
    // 対応状況はサブタスクがあれば自動算出のため、ドラッグでの手動変更は無効
    if (axis === "tag" && (subtasksByParent.get(task.id) ?? []).length > 0) return;
    const current = (axis === "tag" ? task.tag : task.category) ?? KANBAN_UNSET;
    if (current === value) return;
    onMoveTask(task, axis, value === KANBAN_UNSET ? undefined : value);
  }

  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <span className="text-xs text-cream/60">列の基準:</span>
        <button
          className={axis === "tag" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
          onClick={() => onAxisChange("tag")}
        >
          対応状況
        </button>
        <button
          className={axis === "category" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
          onClick={() => onAxisChange("category")}
        >
          分類
        </button>
        <span className="text-[10px] text-cream/40">カードをドラッグして列間を移動できます</span>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <div className="flex gap-3 overflow-x-auto pb-2">
          {columns.map((col) => (
            <KanbanColumn
              key={col}
              columnId={col}
              label={col === KANBAN_UNSET ? "未設定" : col}
              tasks={tasksByColumn.get(col) ?? []}
              subtasksByParent={subtasksByParent}
              lockDrag={axis === "tag"}
              highlighted={axis === "tag" && !!autoImportantTag && col === autoImportantTag}
              onOpenDetail={onOpenDetail}
            />
          ))}
        </div>
      </DndContext>
    </div>
  );
}

function KanbanColumn({
  columnId,
  label,
  tasks,
  subtasksByParent,
  lockDrag,
  highlighted,
  onOpenDetail,
}: {
  columnId: string;
  label: string;
  tasks: TodoTask[];
  subtasksByParent: Map<string, TodoTask[]>;
  lockDrag: boolean;
  highlighted: boolean;
  onOpenDetail: (task: TodoTask) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `col:${columnId}` });
  return (
    <div
      ref={setNodeRef}
      className={`w-56 shrink-0 rounded-lg border p-2 transition-colors ${
        isOver ? "border-cream/50 bg-cream/5" : "border-cream/10"
      }`}
    >
      <div className="mb-2 flex items-center justify-between px-1">
        <span className={`text-xs font-bold ${highlighted ? "text-alert" : "text-cream/80"}`}>{label}</span>
        <span className="text-[10px] text-cream/40">{tasks.length}</span>
      </div>
      <div className="min-h-[2rem] space-y-1.5">
        {tasks.map((t) => (
          <KanbanCard
            key={t.id}
            task={t}
            // サブタスクを持つタスクの対応状況は自動算出のため、この軸ではドラッグ移動を無効にする
            locked={lockDrag && (subtasksByParent.get(t.id) ?? []).length > 0}
            onOpenDetail={() => onOpenDetail(t)}
          />
        ))}
        {tasks.length === 0 && <p className="px-1 py-2 text-[10px] text-cream/30">なし</p>}
      </div>
    </div>
  );
}

function KanbanCard({ task, locked, onOpenDetail }: { task: TodoTask; locked: boolean; onOpenDetail: () => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: task.id, disabled: locked });
  const style = {
    transform: CSS.Translate.toString(transform),
    opacity: isDragging ? 0.4 : 1,
    touchAction: "none" as const,
  };
  return (
    <button
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...(locked ? {} : listeners)}
      onClick={onOpenDetail}
      title={locked ? "対応状況はサブタスクから自動的に決まります(サブタスク側の対応状況を変更してください)" : undefined}
      className={`w-full rounded-lg border border-cream/10 bg-ink/50 px-2 py-1.5 text-left ${
        locked ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"
      } ${task.completed ? "opacity-50" : ""}`}
    >
      <div className="flex items-center gap-1">
        {task.important && <span className="text-alert">★</span>}
        <span className={`flex-1 truncate text-xs text-cream ${task.completed ? "text-cream/40 line-through" : ""}`}>
          {task.title}
        </span>
        {locked && <span className="shrink-0 text-[10px] text-cream/30" aria-label="自動算出">🔒</span>}
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-cream/50">
        {task.customer && <span>{task.customer}</span>}
        {task.dueDate && <span>{formatDateJp(task.dueDate)}</span>}
      </div>
    </button>
  );
}

// 保存する条件に名前を付けてもらう小さな窓(prompt()の代わり)。Enterで保存、Esc(Modal側)・キャンセルで閉じる
function SavedViewNameDialog({ onSubmit, onClose }: { onSubmit: (name: string) => void; onClose: () => void }) {
  const [value, setValue] = useState("");
  const inputId = useId();
  const canSave = value.trim() !== "";
  return (
    <Modal title="この条件を保存" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) onSubmit(value.trim());
        }}
      >
        <label htmlFor={inputId} className="block text-sm text-cream/70">
          この条件の名前
        </label>
        <input
          id={inputId}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoFocus
          className="w-full rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
        />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-pill-outline text-sm" onClick={onClose}>
            キャンセル
          </button>
          <button type="submit" className="btn-pill text-sm" disabled={!canSave}>
            保存
          </button>
        </div>
      </form>
    </Modal>
  );
}
