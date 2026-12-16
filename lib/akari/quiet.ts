// 灯りの下書きを確定した時の「完了」の知らせを静かにする。
// 下書きの確定(止め忘れ・記録のない時間)も中では lib/tasks.ts finishDailyTask を通るので、
// そのままだと完了の判子(元に戻す付き)と、灯りの「元に戻す」付きの知らせが二重に出ていた。
// 確定している間だけ数を上げ、完了の知らせ(components/ui/CompletionPopupHost.tsx)はその間に届いたものを出さない。
// finishDailyTask は確定の処理の中で(await の途中で)知らせを出すので、処理の間ずっと数えておく

let depth = 0;

/** 渡した処理の間に届いた完了の知らせは出さない */
export async function withQuietCompletion<T>(fn: () => Promise<T>): Promise<T> {
  depth++;
  try {
    return await fn();
  } finally {
    depth--;
  }
}

/** いま灯りの下書きを確定している最中か(完了の知らせを出さない) */
export function isCompletionQuiet(): boolean {
  return depth > 0;
}
