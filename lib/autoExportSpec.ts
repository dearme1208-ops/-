import { AUTO_EXPORT_ALL_FILE, AUTO_EXPORT_NOTICE, AUTO_EXPORT_NOW_FILE } from "./autoExportData";
import { AUTO_LIST_FILE } from "./autoExportList";
import { AUTO_IMPORT_RESULT_FILE } from "./autoImportData";
import { MAIL_STATS_FILE } from "./mailStats";

export const AUTO_SPEC_FILE = "koutei-仕様書.md";
export const AUTO_OPERATIONS_FILE = "koutei-操作一覧.md";

// 自動書き出しのたびに、このフォルダに置く仕様書。フォルダを読むAI(Claude・Geminiなど)は、最初にこれを読む
export const AUTO_SPEC_TEXT = `# 工程表 連携フォルダの仕様書

${AUTO_EXPORT_NOTICE}

このフォルダは、工程表アプリ(ToDo・案件・作業時間の管理)の連携先です。
あなた(AI)は、まずこの仕様書を読み、次に ${AUTO_OPERATIONS_FILE} を読んでください。
アプリが書くファイルは、書き出しのたびに上書きされます。

## ファイル
| ファイル | 書く側 | 内容 |
|---|---|---|
| ${AUTO_EXPORT_NOW_FILE} | アプリ | いま動いているデータ。**指示に使うIDは snapshot の中にあります** |
| ${AUTO_LIST_FILE} | アプリ | 人が読む一覧 |
| ${AUTO_EXPORT_ALL_FILE} | アプリ | 全データ |
| ${AUTO_OPERATIONS_FILE} | アプリ | 指示の操作の一覧と書き方 |
| koutei-inbox-日時.json | **あなた** | ToDo・案件を更新する指示 |
| ${AUTO_IMPORT_RESULT_FILE} | アプリ | 指示を処理した結果 |
| ${MAIL_STATS_FILE} | 会社PCの集計 | メールの送信件数・文字数(「メールの記録」の画面が読むだけ) |

## 状況の変化を反映する手順
1. ${AUTO_EXPORT_NOW_FILE} の snapshot を読み、対象のIDと today を確認する
2. このフォルダに**新しい**ファイルを作る。名前は koutei-inbox-20261227-093000.json のように日時を付ける
   (普通のテキストファイルにすること。Googleドキュメント形式では読めません。既にあるファイルは書き換えない)
3. 中身は次の形のJSON
\`\`\`json
{
  "format": "koutei-progress-update",
  "version": 1,
  "operations": [
    { "id": "20261227-093000-1", "op": "updateTodo", "todoId": "snapshotのid", "dueDate": "2027-01-08", "appendNotes": "会議で延期" },
    { "id": "20261227-093000-2", "op": "addTodo", "list": "仕事", "title": "A社へ見積を送る", "dueDate": "2026-12-28" }
  ]
}
\`\`\`
4. アプリを開いている間、起動時・画面に戻った時・約1分おきに読まれ、**確認なしで反映されます**
5. ${AUTO_IMPORT_RESULT_FILE} の results (file, status: applied|error, message) で結果を確認する。反映後は一覧にも載ります
- id は任意ですが付けてください。同じidは二度反映しません
- 削除はできません。内容に確信がない時は、書く前に利用者に確認してください

## ${AUTO_EXPORT_NOW_FILE} の主な項目
- today, exportedAt, summary(todoOverdue / todoDueToday / todoDueWithin7Days / running)
- openTodos[] / openProjects[]: dueState(overdue|today|soon|later|none), daysLeft(負は超過), overdueDays
- todayTasks[] / runningTask: 今日の作業と経過(分)
- snapshot: 指示に使うID付きの案件・ToDo(段階・サブタスクを含む)

## 守ること
- 社外秘。このフォルダの中身を、許可された場所の外へ送らないでください。
`;
