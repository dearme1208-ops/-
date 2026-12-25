import { AUTO_EXPORT_ALL_FILE, AUTO_EXPORT_NOW_FILE, AUTO_EXPORT_NOTICE } from "./autoExportData";
import { AUTO_IMPORT_FILE, AUTO_IMPORT_RESULT_FILE } from "./autoImportData";

export const AUTO_SPEC_FILE = "koutei-仕様書.md";

// 自動書き出しのたびに、このフォルダに置く仕様書。フォルダを読むClaudeは、最初にこれを読む
export const AUTO_SPEC_TEXT = `# 工程表 連携フォルダの仕様書

${AUTO_EXPORT_NOTICE}

このフォルダは、工程表アプリ(ToDo・作業時間の管理)の自動書き出し先です。
このファイルは書き出しのたびに上書きされます。書き換えても元に戻ります。

## ファイル
| ファイル | 書く側 | 内容 |
|---|---|---|
| ${AUTO_EXPORT_NOW_FILE} | アプリ | いま動いているデータ(今日の作業・計測中・未完了のToDoと案件) |
| ${AUTO_EXPORT_ALL_FILE} | アプリ | 全データ |
| ${AUTO_IMPORT_FILE} | あなた(Claudeなど) | ToDoの追加・変更・完了の指示 |
| ${AUTO_IMPORT_RESULT_FILE} | アプリ | 指示を処理した結果 |

アプリが書くファイルは、書き換えないでください。変更は必ず ${AUTO_IMPORT_FILE} で指示します。

## ${AUTO_EXPORT_NOW_FILE} の主な項目
- today: アプリの今日(YYYY-MM-DD)。exportedAt: 書き出した時刻(UTC)
- summary: todoOverdue(期限超過) / todoDueToday / todoDueWithin7Days / running
- openTodos[]: id, title, dueDate, dueState(overdue|today|soon(7日以内)|later|none), daysLeft(負は超過), overdueDays, tag, category, customer, important, notes, projectId, parentTaskId
- openProjects[]: id, title, dueDate, dueState, daysLeft, stageDone/stageTotal
- todayTasks[] / runningTask: category, name, status(pending|running|paused|done), plannedMinutes, elapsedMinutes

## 指示ファイル ${AUTO_IMPORT_FILE}
UTF-8のJSON。アプリを開いている間、起動時・画面に戻った時・約1分おきに読みます。閉じている間の指示は次に開いた時に反映します。

\`\`\`json
{
  "operations": [
    { "id": "20261226-001", "type": "add", "title": "A社へ見積を送る", "dueDate": "2026-12-28", "list": "仕事", "customer": "A社" },
    { "id": "20261226-002", "type": "update", "todoId": "openTodosのid", "dueDate": "2027-01-08", "appendNote": "会議で延期" },
    { "id": "20261226-003", "type": "complete", "todoId": "openTodosのid" }
  ]
}
\`\`\`

- id: 指示ごとに一意の文字列(必須)。処理済みのidは二度と反映しません。やり直す場合は新しいidにします。
- type: add / update / complete のみ。**削除はできません**。
- add: title必須。list(無ければ最初のリスト。無い名前は新しく作る)、parentId(サブタスクにする)、dueDate、tag、category、customer、important、notes
- update: todoId必須。title、dueDate(nullで期日を消す)、tag、category、customer、important、appendNote(メモの末尾に追記)
- complete: todoId必須。繰り返しタスクは次回の期日に進みます。
- 日付はYYYY-MM-DD。
- 指示は承認なしで自動反映されます。内容に確信がない時は、先に人に確認してください。
- 書き込みは一度に全部(途中の状態を残さない)。前の指示が残っていても、処理済みidは無視されます。
- 結果は ${AUTO_IMPORT_RESULT_FILE} の results[] (id, status: applied|skipped|error, message, todoId)

## 守ること
- 社外秘。このフォルダの中身を社外・クラウドへ送らないでください。
`;
