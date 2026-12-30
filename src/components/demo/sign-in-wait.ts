/**
 * Public demo: the sign-in that is under way. The PIN screen says so here (LoginForm), and SignInWait,
 * which stays on the page while the next screen loads, reads it.
 */

export interface SignIn {
  /** When the PIN was sent. */
  since: number;
  /** The screen it leads to; null until the PIN is accepted. */
  to: string | null;
}

let current: SignIn | null = null;
const listeners = new Set<() => void>();

function set(next: SignIn | null): void {
  current = next;
  for (const listener of listeners) listener();
}

export const signInStarted = (): void => set({ since: Date.now(), to: null });
export const signInAccepted = (to: string): void => set({ since: current?.since ?? Date.now(), to });
export const signInOver = (): void => set(null);
export const signInNow = (): SignIn | null => current;
export function onSignInChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
