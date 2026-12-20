import type { DueChange } from "./changeTracking";
export type Weekday = 1 | 2 | 3 | 4 | 5; // 1=月 ... 5=金

export const WEEKDAY_LABELS: Record<Weekday, string> = {
  1: "月",
  2: "火",
  3: "水",
  4: "木",
  5: "金",
};

export interface MasterTask {
  id: string;
  category: string;
  name: string;
  estimatedSeconds: number;
  isFavorite: boolean;
  sampleCount: number; // 実績平均の算出に使ったサンプル数（表示用）
  createdAt: number;
  updatedAt: number;
  tags?: string[]; // タグ別の作業時間集計に使う自由入力タグ
  archived?: boolean; // 使用頻度の低いマスタをアーカイブした際にtrue。一覧・ピッカーの既定表示から除外する
  quickSlot?: number; // 1〜4。ホーム画面ショートカット(?quickstart=N)から開始/終了できる枠に割り当て済みの場合に設定
  clientId?: string; // この作業がどの取引先向けかの括り（任意）。案件のclientIdと同じ取引先マスタ(db.clients)を共有する。
  // 設定すると、この作業マスタに紐づく実績(WorkRecord.masterTaskId経由)を取引先ごとに集計できる
  carryOver?: boolean; // 「持ち越し(🌟)」。trueの作業は、追加・テンプレート生成のたびに今日の作業へ🌟付きで入り、
  // その日のうちに完了しなければ翌日にも自動で入る(lib/carryOver.ts)。お気に入り(isFavorite)とは別の印
  excludedFromHome?: boolean; // 森モード「茂みへ隠す」タブでの除外指定。trueの場合、森モード中は
  // この作業マスタに紐づく実績(WorkRecord.masterTaskId経由)が主要な集計画面から除外される
}

// 位置情報による地点到着検知(自動開始)で使う、事前登録した場所。
// 到着(半径圏内に入る)を検知すると、紐づく業務区分/作業名で自動的に計測を開始する
export interface GeoPlace {
  id: string;
  label: string; // 表示名（例: A社本社）
  lat: number;
  lon: number;
  radiusMeters: number;
  category: string;
  name: string;
  createdAt: number;
}

// 天気変化の通知で使う、事前登録した場所。地点到着検知(GeoPlace)とは別の独立した登録で、
// 自動開始の紐付け(業務区分/作業名/半径)を持たず、天気予報を取得するための座標のみを持つ
export interface WeatherPlace {
  id: string;
  label: string; // 表示名（例: 自宅）
  lat: number;
  lon: number;
  createdAt: number;
}

// 登録地点(WeatherPlace)ごとに、当日分として取得済みの時間帯別降水確率予報をキャッシュする。
// アプリを開いている間に取得できた情報を保存しておくだけで、閉じている/バックグラウンドの間は
// 更新されない(その時点の情報のまま)。notifiedForIsoで同じ変化を二重通知しないようにする
export interface WeatherForecast {
  id: string; // `${placeId}::${date}`
  placeId: string;
  date: string; // YYYY-MM-DD
  fetchedAt: number;
  hourly: { atIso: string; precipProbability: number }[];
  notifiedForIso?: string;
}

export interface TemplateItem {
  id: string;
  weekday: Weekday;
  order: number;
  masterTaskId?: string;
  category: string;
  name: string;
  estimatedSeconds: number;
}

export type TaskStatus = "pending" | "running" | "paused" | "done";

export interface TimeSegment {
  start: number; // epoch ms
  end?: number; // epoch ms, undefined = still running
}

export interface DailyTask {
  id: string;
  date: string; // YYYY-MM-DD
  order: number;
  masterTaskId?: string;
  category: string;
  name: string;
  estimatedSeconds: number;
  status: TaskStatus;
  segments: TimeSegment[];
  accumulatedMs: number; // completed segments total
  manualAdjustmentMs?: number; // 「時間を加算」で手動追加した分。segmentsとは独立して保持し、
  // pause/finish時にsegments合計で上書きされないようにする（実際の区間ではないためGanttの
  // セグメント表示には出さず、合計時間の算出時にのみ加算する）
  recordedMs?: number; // 実績(WorkRecord)へ反映済みの合計時間。完了後に「続きから」再開して
  // もう一度完了した際、前回までに反映済みの分を実績へ二重に足さないために使う
  recordedSegmentCount?: number; // 上記の反映時点で既にあった区間の数。これ以降に追加された区間が新しい実働分
  startedAt?: number;
  endedAt?: number;
  isSpontaneous: boolean;
  notifiedOverrun?: boolean;
  overrunPromptShown?: boolean;
  overrunPromptDismissedAt?: number;
  isProvisional?: boolean; // 未計測時間の自動仮計測タスク（作業未割り当て）
  projectId?: string; // 案件から追加された場合、その案件のID
  stageId?: string; // 案件の段階（マイルストーン）から追加された場合、その段階のID
  todoTaskId?: string; // ToDoタスクから追加された場合、その元になったTodoTaskのID
  // （案件経由の場合も、その案件がTodoタスクから反映されたものならここに元Todoが入る）
  isTrouble?: boolean; // トラブル対応タスクかどうか
  resumeTaskIds?: string[]; // 中断した（一時停止させられた）作業のID一覧。この作業の完了時にまとめて再開する
  note?: string; // 完了時の一言メモ
  guessSeconds?: number; // 開始前後にユーザー自身が申告した「何分で終わりそうか」の予想。
  // システムが算出するpredictedSeconds(過去実績からの自動推定)とは別物で、完了時に実績と
  // 突き合わせて的中度を見せる「予測ゲーム」用。未入力なら比較UIは出さない
  scheduledTime?: string; // HH:MM。カレンダー予定インポート等で設定され、その時刻になったら自動的に差し込み開始する
  autoStartNotified?: boolean; // scheduledTimeによる自動開始・通知をすでに行ったか（二重発火防止）
  autoStartDisabled?: boolean; // true の場合、scheduledTimeになっても自動開始せず時刻の目安表示のみにする
  timeboxEnd?: string; // HH:MM。タイムボックス(時間割)の枠の終わり。枠の始まりはscheduledTime(lib/timebox.ts)
  timeboxEndHandled?: boolean; // 枠の終わりの「時間です」をすでに出したか（二重発火防止。延長すると戻す）
  carryOver?: boolean; // 🌟持ち越し。その日に完了しないと翌日の作業にも自動で入る(lib/carryOver.ts)
  hasPlan?: boolean; // false の場合、この作業インスタンスには「予定」を設定しない（目安のestimatedSecondsは0扱い）。
  // 未設定/trueは従来通り予定ありとして扱う（テンプレート・予定インポート・クイックスタート等は常に予定あり）
  secondaryProjectIds?: string[]; // 兼務・並行作業などで、主案件(projectId)以外にも時間を按分したい場合の
  // 追加の案件タグ。段階完了フロー等には影響せず、集計・レポートでの時間合算にのみ使う
  stoppedAt?: number; // 一時停止・完了などの状態遷移が実際に(その場のユーザー操作で)発生した時刻。
  // endedAt/segmentsの終了時刻は後から手動編集で変わりうるが、こちらは実際に操作した瞬間のみを
  // 記録するため、「直近に何かを止めた時刻」の判定(未計測の自動仮計測の起点など)に使う
  boardX?: number; // 統合ボード(UnifiedBoardSection)上の自由配置座標。日付が変わればタスク自体が
  boardY?: number; // 入れ替わるため、位置も自然にリセットされる(付箋のようにずっと保持はしない)
  boardLocked?: boolean; // trueの場合、統合ボード上でドラッグ・矢印キー移動ができない
  boardPinned?: boolean; // trueの場合、統合ボード上で他のカードより必ず手前に表示される
  method?: string; // この作業をどんな手段で行ったか（例: Excel、マクロ、クエリ、Claude）。任意入力で、
  // 「作業内容を編集」から設定・変更できる。完了時にWorkRecord.methodへ引き継がれ、同じ作業の
  // 所要時間が手段によってどう変化したかを比較する材料になる
}

export interface WorkRecord {
  id: string;
  date: string; // YYYY-MM-DD
  category: string;
  name: string;
  masterTaskId?: string;
  seconds: number;
  startedAt: number;
  endedAt: number;
  method?: string; // この実績をどんな手段で行ったか（例: Excel、マクロ、クエリ、Claude）。任意。
  // 同じ作業(masterTaskId)の実績を手段ごとに集計・比較し、所要時間の変化から効果を見るのに使う
  excludedFromStats: boolean;
  excludeReason?: "auto-iqr" | "manual";
  manualOverride?: boolean; // true = ユーザーが除外/復活を手動指定済み。自動IQR判定の対象外
  projectId?: string; // 案件から追加された作業の場合、その案件のID
  stageId?: string; // 案件の段階（マイルストーン）から追加された作業の場合、その段階のID
  todoTaskId?: string; // ToDoタスク(サブタスクを含む)から追加された作業の場合、その元になったTodoTaskのID。
  // 案件のprojectId/stageIdと同じ考え方で、ToDo・サブタスク単位の作業時間集計に使う
  isTrouble?: boolean; // トラブル対応の実績かどうか。詳細作業名が実績ごとに異なるため、
  // ランキング等の集計では詳細作業名を無視し、大項目でひとつにまとめて集計する
  note?: string; // 作業完了時の一言メモ（複数の実績が合算された場合は最後に編集したメモで上書きされる）
  secondaryProjectIds?: string[]; // 主案件(projectId)以外にも時間を按分したい場合の追加の案件タグ
  segments?: TimeSegment[]; // 実際に計測していた区間(一時停止で分断された区間ごと)。
  // 定時以降の実働判定など、startedAt〜endedAtの範囲をそのまま「働いていた」とみなすと
  // 一時停止していた間も含めてしまうため、可能な場合はここから正確な重なりを計算する。
  // 手動加算分やCSV取り込み・実績編集など区間が不明な記録ではundefinedのままになる
}

export interface AppSetting {
  key: string;
  value: string;
}

// 未計測の自動計測から除外する時間帯（休憩など）。日付を問わず毎日この時刻範囲に適用する
export interface BreakRange {
  start: string; // HH:MM
  end: string; // HH:MM
  forceStop?: boolean; // trueの場合、この時刻になると計測中の作業を強制的に一時停止して休憩扱いにする
  checklist?: string[]; // forceStop時に表示するチェックリスト項目（例: 目薬をさす、水を飲む）
}

// 体調記録。1日の中で何度でも記録でき、記録時点で計測中だった作業を紐付ける
export interface ConditionLog {
  id: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM（記録した時刻の表示用）
  loggedAt: number;
  level: string; // CONDITION_LEVELSのlevelと対応
  category?: string; // 記録時点で計測中だった作業の大項目（なければ未記録）
  name?: string; // 記録時点で計測中だった作業の詳細作業名
}

export interface ProjectStage {
  id: string;
  title: string;
  completed: boolean;
  completedAt?: number; // 完了にした時刻(epoch ms)。レポートで「いつ完了したか」を区別するために使う
  dueDate?: string; // YYYY-MM-DD（任意）
  tag?: string; // 対応状況（社内確認中・客先確認中 など）。ToDoのtagと同じ選択肢を使う
  targetCount?: number; // 目標件数（見積り10件・チーム移籍20件など、件数で進捗管理したい場合に設定）
  completedCount?: number; // targetCountを設定した場合の、これまでの完了件数
  imageDataUrl?: string; // この段階に添付した画像。1枚のみ、data URLとしてそのまま保存する
  // 付箋の「元のメールを開く」と同じ仕組み。Outlookの.msgファイル本体をdata URLとして
  // 保持しておき、クリックでダウンロード/OS側の既定アプリに渡す(1件のみ)
  mailFileDataUrl?: string;
  mailFileName?: string;
  mailSubject?: string; // 開かなくても件名だけで分かるよう、添付時にファイルから抽出して保持する
  tagChangedAt?: number; // 対応状況(tag)を最後に変えた時刻。「客先確認中 5日目」の表示に使う(lib/changeTracking.ts)
  // 同じ種類の過去の案件でこの段階にかかった時間(秒)。「型から作る」で引き継いだ参考値
  referenceSeconds?: number;
}

// 取引先（顧客企業）。案件・ToDoに紐付けて、取引先ごとの案件・作業を横断的に見られるようにする
export interface Client {
  id: string;
  name: string;
  order: number;
  createdAt: number;
  notes?: string;
}

export interface ProjectItem {
  id: string;
  title: string; // 件名
  groupName?: string; // グループ名（任意）。別アプリから機種名違いで別々にインポートされた
  // 案件でも、実態としては同じ案件として一覧でまとめて表示・進捗を合算したい場合に使う。
  // 自由入力で、件名・詳細作業名はそのまま(機種ごとの区別も残る)
  category: string; // 業務区分（大項目）。本日の作業に反映する際の区分になる
  workName: string; // 詳細作業名（本日の作業に反映する際の作業名）
  dueDate: string; // 期日 YYYY-MM-DD
  tag?: string; // 対応状況（社内確認中・客先確認中 など）。段階(ProjectStage.tag)・ToDoのtagと同じ選択肢を使う。
  // 案件そのものの状況を表すもので、個々の段階のtagとは独立している
  url?: string; // 関連リンク。ToDoのurlと同じく、一覧のリンクボタンから直接開ける
  predecessorProjectIds?: string[]; // 先行案件(この案件が始まる前に終わっているべき案件)。
  // WBSのpredecessorIdsと同じ考え方だが、こちらは案件単位(段階単位ではない)。
  // 期日ガントチャートに依存の矢印を描くためだけに使い、日付の自動調整はしない
  clientId?: string; // 取引先（任意）
  createdAt: number;
  completedAt?: number;
  fromImport?: boolean; // CSVインポートで作成/更新された案件かどうか。次回インポートで
  // 行が見当たらなくなった場合の自動完了判定はこのフラグが立っている案件だけに適用する
  autoCompletedByImport?: boolean; // 次回インポートに行が見当たらなくなったことによる自動完了かどうか。
  // 実際に作業が終わったとは限らない(単に詳細作業名が変わって別行扱いになっただけの場合も多い)ため、
  // レポート等で「完了」として讃える対象からは区別して扱う。ユーザーが手動で完了操作をした場合は
  // trueにせず、既にtrueだった場合はfalseへ戻す
  hourlyRate?: number; // この案件専用の時給/単価（円）。無ければカテゴリ別/デフォルト単価を使う
  tagChangedAt?: number; // 対応状況(tag)を最後に変えた時刻(lib/changeTracking.ts)
  dueHistory?: DueChange[]; // 期日の変更履歴。延期の回数・日数の表示に使う(lib/changeTracking.ts)
  retrospective?: string; // 完了時の振り返り(次に同じ種類の案件をやるとき気をつけること)
  templateFromId?: string; // 「型にして新しく作る」で作った場合の、元にした案件のID
  stages?: ProjectStage[]; // 案件を段階（マイルストーン）に分けて進捗管理する場合に使う
  estimatedTotalSeconds?: number; // 見積もり総所要時間（任意）。設定すると、直近の消化ペースから
  // 期日に間に合うかを予測する「納期到達予測」の対象になる
  // 統合ボード上での位置。ボードに置いていない案件では未設定のまま
  boardX?: number;
  boardY?: number;
  boardLocked?: boolean; // trueの場合、統合ボード上でドラッグ・矢印キー移動ができない
  boardPinned?: boolean; // trueの場合、統合ボード上で他のカードより必ず手前に表示される
  // ---- 経営分析フレームワーク(任意)。案件を1つの「事業」に見立てて、
  // ITパスポート試験にも出るような定番の戦略分析を書き留められるようにしたもの。
  // すべて空欄可(未入力の案件では分析タブを開いても何も表示されない) ----
  swot?: { strengths: string; weaknesses: string; opportunities: string; threats: string };
  bsc?: { financial: string; customer: string; process: string; growth: string };
  threeC?: { customer: string; competitor: string; company: string };
  // クロスSWOT(TOWS分析)。SWOTの4象限を掛け合わせて具体的な戦略に落とし込む、
  // SWOT分析の実践的な発展形
  crossSwot?: { aggressive: string; differentiation: string; improvement: string; defensive: string };
  // 付箋の「元のメールを開く」と同じ仕組み。Outlookの.msgファイル本体をdata URLとして
  // 保持しておき、クリックでダウンロード/OS側の既定アプリに渡す(1件のみ)
  mailFileDataUrl?: string;
  mailFileName?: string;
  mailSubject?: string; // 開かなくても件名だけで分かるよう、添付時にファイルから抽出して保持する
  // 完了はしたが削除はしたくない古い案件を、通常の一覧・検索の既定表示から外すためのフラグ。
  // 削除と違いデータは残るので、「アーカイブ済みを表示」をONにすれば通常の一覧・検索で見返せる
  archived?: boolean;
}

// ---- WBS(作業分解構成図) ----
// 案件の段階(ProjectStage)がフラットな1階層のマイルストーン管理なのに対し、こちらは
// 案件1件の中身を任意の深さの親子構造(工程→タスク→サブタスク→…)に分解し、
// 開始日・終了日・進捗率・先行タスク(依存関係)まで持たせた、より本格的な工程管理のための構造。
// 表示上のWBS番号(1 / 1.1 / 1.1.2 …)は保存せず、常にその時点の並び順・階層から
// 計算して出す(並び替え・削除のたびに手で振り直す必要が無いようにするため)
// 打刻(📍)。忙しくて計測の開始・完了を押せない時に、ボタン1回で「この時刻に何をしていたか」の目印だけ残す。
// 次の打刻までを1区間とみなし、後で落ち着いた時に実績(WorkRecord)へ変える
export interface QuickStamp {
  id: string;
  date: string; // YYYY-MM-DD
  at: number; // 打刻した時刻
  note?: string; // 一言(任意)。例:「資料」「昼」「電話」
  recordId?: string; // 実績に変えた場合、その作業(本日の作業の完了済みの作業)のID
  recordLabel?: string; // 実績に変えた時の「区分 / 作業名」(表示用)
  skipped?: boolean; // 「記録しない」にした(休憩・移動など)
}

export interface WbsNode {
  id: string;
  projectId: string; // 属する案件(ProjectItem.id)
  parentId?: string; // 親ノード。未設定なら最上位(工程)
  order: number; // 同じ親を持つノード同士の並び順
  title: string;
  startDate?: string; // 開始日 YYYY-MM-DD
  endDate?: string; // 終了日 YYYY-MM-DD(startDateのみで終了日が無ければ1日のタスクとして扱う)
  progress: number; // 進捗率0〜100。子を持つノードでは表示・集計のたびに子から自動計算した値で
  // 上書きされ、この保存値自体は参照されない(葉ノードだけがこの値をそのまま使う)
  predecessorIds?: string[]; // 先行タスク(他のWbsNode.id)。両方とも開始日・終了日が
  // 揃っている場合に、ガントチャート上で終了→開始の依存線として描画される
  assignee?: string; // 担当者(自由入力、任意)
  collapsed?: boolean; // ツリー表示でこのノードの子を畳んでいるか
  createdAt: number;
  updatedAt: number;
}

// ---- ToDo ----

export interface TodoList {
  id: string;
  title: string;
  order: number;
  createdAt: number;
}

export type RecurrenceType = "daily" | "weekly" | "monthlyDate" | "monthlyWeekday" | "yearly";
export type RecurrenceOrdinal = 1 | 2 | 3 | 4 | -1; // monthlyWeekday用: 第1..4, -1=最終

export interface RecurrenceRule {
  type: RecurrenceType;
  interval: number; // N日ごと/N週ごと/Nヶ月ごと/N年ごと
  weekdays?: number[]; // weekly用: 0=日..6=土
  day?: number; // monthlyDate用: 日付(1-31, -1=月末), yearly用: 日付
  month?: number; // yearly用: 月(1-12)
  weekday?: number; // monthlyWeekday用: 0=日..6=土
  ordinal?: RecurrenceOrdinal;
}

export const RECURRENCE_TYPE_LABELS: Record<RecurrenceType, string> = {
  daily: "毎日",
  weekly: "毎週",
  monthlyDate: "毎月（日付指定）",
  monthlyWeekday: "毎月（第◯曜日）",
  yearly: "毎年",
};

export const WEEKDAY_JP = ["日", "月", "火", "水", "木", "金", "土"];

export const ORDINAL_LABELS: Record<RecurrenceOrdinal, string> = {
  1: "第1",
  2: "第2",
  3: "第3",
  4: "第4",
  "-1": "最終",
};

export interface TodoTask {
  id: string;
  listId: string;
  parentTaskId?: string; // 設定されていればサブタスク
  title: string;
  action?: string; // 次にすべき具体的な行動。件名(title)とは別に記録する
  url?: string; // 関連リンク。一覧のリンクボタンから直接開ける
  tag?: string; // 対応状況。社内確認中・客先確認中・打ち合わせ など
  category?: string; // 分類。見積・生産性検討・単価改定 など、案件の種類
  customer?: string; // 客先名
  notes?: string;
  startDate?: string; // 開始日 YYYY-MM-DD。設定されていれば期日よりこちらを優先してリスト順に反映する
  dueDate?: string; // YYYY-MM-DD
  estimateMinutes?: number; // 見込み時間(分)。Claudeモードの入力欄で「30分」などと書いた場合。計測を始める時の想定時間に使う
  important: boolean;
  completed: boolean;
  completedAt?: number;
  myDayDate?: string; // この日付の「マイデイ」に追加されている場合にセット
  // この日付のマイデイから利用者が手で外した印。期日が今日のタスクは自動でマイデイに入るため、
  // 外した直後に入れ直されないよう、その日だけ自動追加の対象から除く(索引は不要)
  myDayDismissedDate?: string;
  order: number;
  createdAt: number;
  recurrence?: RecurrenceRule;
  projectId?: string; // 案件タブに反映済みの場合、その案件のID
  clientId?: string; // 取引先（任意）。customer(自由記入の客先名)とは別に、取引先マスタと紐付ける場合に使う
  reminderAt?: number; // 通知したい日時(epoch ms)。設定すると、その時刻になった際にタブに関わらず画面へポップアップで知らせる
  reminderFiredAt?: number; // 上記の通知を実際に表示した時刻。二重に通知しないためのフラグ(reminderAtを再設定するとクリアされる)
  boardX?: number; // 統合ボード(UnifiedBoardSection)上の自由配置座標。付箋と違いこちらは
  boardY?: number; // ToDo自体が残り続ける限り保持する(マイデイから外れると自然に表示対象から外れる)
  boardLocked?: boolean; // trueの場合、統合ボード上でドラッグ・矢印キー移動ができない
  boardPinned?: boolean; // trueの場合、統合ボード上で他のカードより必ず手前に表示される
  boardHidden?: boolean; // trueの場合、自動表示の条件(重要・期日ありなど)に当てはまっても
  // ボードから下げた状態を維持する(✕で下げた後、条件に一致していても再出現しないようにするため)。
  // 「一覧から置く」で改めて置くとクリアされる
  imageDataUrl?: string; // タスク(サブタスクを含む)に添付した画像。1枚のみ、data URLとしてそのまま保存する
  // 付箋の「元のメールを開く」と同じ仕組み。Outlookの.msgファイル本体をdata URLとして
  // 保持しておき、クリックでダウンロード/OS側の既定アプリに渡す(1件のみ、サブタスクにも設定できる)
  mailFileDataUrl?: string;
  mailFileName?: string;
  mailSubject?: string; // 開かなくても件名だけで分かるよう、添付時にファイルから抽出して保持する
  tagChangedAt?: number; // 対応状況(tag)を最後に変えた時刻(lib/changeTracking.ts)
  dueHistory?: DueChange[]; // 期日の変更履歴。延期の回数・日数の表示に使う(lib/changeTracking.ts)
  // 繰り返しタスクを完了して次回の期日へ進めた時刻。期日の変更を延期と区別するための印
  lastRecurrenceAt?: number;
  // 完了はしたが削除はしたくない古いタスクを、通常の一覧・検索の既定表示から外すためのフラグ。
  // 削除と違いデータは残るので、「アーカイブ済みを表示」をONにすれば通常の一覧・検索で見返せる
  archived?: boolean;
}

// ---- マンダラチャート ----

// 大谷翔平選手の目標達成シートで知られる9x9マス(3x3ブロックのさらに3x3)の目標設定図。
// 中心1マスの目標→周囲8マスのテーマ→各テーマごとの8マスの具体策、という構造を
// 素直に配列で持つ(グリッド上の座標計算はlib/mandala.ts側で行う)
export interface MandalaChart {
  id: string;
  title: string;
  goal: string;
  themes: string[]; // 長さ8
  actions: string[][]; // actions[themeIndex][actionIndex]、8x8
  // 具体策セルだけ、既存/新規のToDoタスクと紐付けられる。未紐付けはundefined
  actionTodoIds: (string | undefined)[][]; // actionTodoIds[themeIndex][actionIndex]、8x8
  createdAt: number;
  updatedAt: number;
}

// ---- メモ(付箋+手書きボード) ----

// 1ページ完結の固定サイズボード。無限キャンバスにはせず、複数ボードを切り替える形で
// 用途ごとに分ける(付箋の一覧・タッチペンでの手書き・音声入力メモをこの上に置く)
export interface MemoBoard {
  id: string;
  title: string;
  order: number;
  createdAt: number;
}

export interface MemoNote {
  id: string;
  boardId: string;
  x: number; // ボード内の左上からのpx位置
  y: number;
  width: number;
  height: number;
  color: string; // MEMO_NOTE_COLORSのキー
  textColor?: string; // MEMO_NOTE_TEXT_COLORSのキー。未設定は既定の濃い文字色
  text: string;
  order: number; // 重なった際の前後関係(ドラッグ/新規作成のたびに最前面へ)
  // 最前面に固定。ほかの付箋をいくら前に出しても、この付箋は必ずその上に出る。
  // メモタブと統合ボードで同じ付箋を共有しているので、固定もどちらにも効く
  pinned?: boolean;
  boardLocked?: boolean; // trueの場合、統合ボード上でドラッグ・矢印キー移動ができない
  // trueの場合、文字量(チェックリストなら項目数)に応じて高さを常に自動で合わせる
  // (増減とも追従する)。falseまたは未設定なら従来通り、手動リサイズ+はみ出した分だけ
  // 自動で広げる(縮めるのは手動のみ)動作のまま
  autoSize?: boolean;
  createdAt: number;
  updatedAt: number;
  isChecklist?: boolean; // trueの場合、textではなくchecklistItemsを表示する
  checklistItems?: MemoChecklistItem[];
  mailFileDataUrl?: string; // Outlookの.msgファイルを取り込んだ付箋の場合、元のファイル本体(data URL)。
  mailFileName?: string; // 付箋から「元のメールを開く」でダウンロード/OS側のOutlook等に渡すために保持する
}

export interface MemoChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface MemoStroke {
  id: string;
  boardId: string;
  points: { x: number; y: number }[]; // ボード内のpx座標。2点未満は保存しない
  color: string; // CSSカラー
  width: number; // 線の太さ(px)
  createdAt: number;
}

// 付箋同士を結ぶ線。座標は持たず、両端の付箋IDだけを保持する(付箋を動かしても
// 自動的に追従させるため、線の位置は表示側で付箋の現在位置から都度計算する)
export interface MemoConnector {
  id: string;
  boardId: string;
  fromNoteId: string;
  toNoteId: string;
  createdAt: number;
  label?: string; // 線に添える短いラベル(「原因」「対応」等)
}

export type BoardShapeType = "rect" | "circle" | "line" | "arrow";

// 統合ボード上に置く単純な図形(囲み線・グルーピング用)。付箋と違って本文は持たないが、
// 短いラベルだけは添えられる。付箋・手書きと同じくメモ帳(boardId)単位で持たせてある
export interface BoardShape {
  id: string;
  boardId: string;
  type: BoardShapeType;
  x: number; // 左上(rect/circle)、または始点(line/arrow)のボード内px位置
  y: number;
  width: number; // rect/circleは幅。line/arrowは終点までのx方向の距離
  height: number; // rect/circleは高さ。line/arrowは終点までのy方向の距離
  color: string; // MEMO_NOTE_COLORSのキー
  opacity?: number; // 塗りの濃さ(0〜1)。未設定は既定値(lib/memo.tsのDEFAULT_BOARD_SHAPE_OPACITY)扱い
  label?: string; // 図形に添える短いラベル(囲んでいる範囲の見出しなど)
  order: number; // 重なり順
  createdAt: number;
  boardLocked?: boolean; // trueの場合、統合ボード上でドラッグ・矢印キー移動ができない
  boardPinned?: boolean; // trueの場合、統合ボード上で他のカードより必ず手前に表示される
}

// 対応状況(ToDoの「社内確認中」「保留」等、設定タブでカスタマイズ可能なプリセット)や
// 自由入力の一言を、付箋やToDo・案件などにくっ付けられる小さなスタンプ。
// くっつけた対象がある間は、位置を保存せず対象の現在位置からの相対オフセットだけを
// 持つ(付箋を結ぶMemoConnectorと同じ考え方で、対象を動かすと自動的に追従する)
export interface BoardStamp {
  id: string;
  boardId: string;
  text: string; // 表示する文字。対応状況プリセットでも自由入力でも同じフィールド
  color: string; // MEMO_NOTE_COLORSのキー
  x: number; // くっつけていない場合のボード内px位置
  y: number;
  width: number;
  height: number;
  // くっつけた対象。指定されている間はattachedDx/Dyを対象の現在位置に加算して表示する
  attachedToKind?: "note" | "task" | "todo" | "project" | "shape";
  attachedToId?: string;
  attachedDx?: number;
  attachedDy?: number;
  order: number;
  createdAt: number;
  boardLocked?: boolean; // trueの場合、統合ボード上でドラッグができない(くっつけ外れも防ぐ)
}

// ゴミ箱: 消したものを7日間とっておき、設定の「ゴミ箱」から戻せるようにする
export type TrashKind = "todo" | "project" | "record" | "dailyTask" | "master" | "memoNote" | "memoBoard" | "other";
export interface TrashItem {
  id: string;
  kind: TrashKind;
  /** 一覧に出す名前(例: 「ToDo「見積もり作成」とサブタスク2件」) */
  label: string;
  deletedAt: number;
  /** 戻す時に書き戻す行(テーブル名ごと)。消した時点の内容そのもの */
  rows: { table: string; rows: unknown[] }[];
}
