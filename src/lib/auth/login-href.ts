/** The PIN screen, coming back to `nextPath` (a same-origin path such as "/pos/2") after login. */
export function loginHref(nextPath: string): string {
  return `/login?next=${encodeURIComponent(nextPath)}`;
}
