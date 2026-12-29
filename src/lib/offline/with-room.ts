/** The device gives the room back within a moment, not always at once. */
const WAITS_MS = [0, 300, 1_200];

/**
 * Stores something that must not be lost. If the device refuses, what can be missed goes (`makeRoom`) and it is tried
 * again; `store` must be safe to repeat. Rejects with the first refusal.
 */
export async function withRoom<T>(store: () => Promise<T>, makeRoom: (() => Promise<boolean>) | undefined): Promise<T> {
  try {
    return await store();
  } catch (refusal) {
    if (makeRoom === undefined || !(await makeRoom())) throw refusal;
    for (const wait of WAITS_MS) {
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      try {
        return await store();
      } catch {
        // Once more, or the first refusal stands.
      }
    }
    throw refusal;
  }
}
