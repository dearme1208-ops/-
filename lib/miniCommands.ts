// ミニ表示の窓から本体へ送る操作。実際の処理(一時停止・終了の記録、完了後の確認など)は
// 本日の作業(TodaySection)が受け取って、本体の画面と同じ流れで行う
export const MINI_COMMAND_EVENT = "koutei:mini-command";
export type MiniCommand = { kind: "pause" | "finish" | "detail"; taskId: string };

export function sendMiniCommand(cmd: MiniCommand): void {
  window.dispatchEvent(new CustomEvent<MiniCommand>(MINI_COMMAND_EVENT, { detail: cmd }));
}
