import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const COOKIE = 'workspace_session';
export const SESSION_SECONDS = 60 * 60 * 24 * 30;
const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;

const digest = (value: string) => createHash('sha256').update(value).digest();

export function createAuth(password: string, secret: string, clock: () => number = Date.now) {
  // Keyed with the password too, so changing it signs every device out.
  const sign = (expires: number) => createHmac('sha256', `${secret}:${password}`).update(String(expires)).digest('base64url');
  const failures = new Map<string, { count: number; since: number }>();

  return {
    login(attempt: string, client: string): 'ok' | 'wrong' | 'locked' {
      let entry = failures.get(client);
      if (entry && clock() - entry.since > WINDOW_MS) entry = undefined;
      if (entry && entry.count >= MAX_FAILURES) return 'locked';
      if (timingSafeEqual(digest(attempt), digest(password))) {
        failures.delete(client);
        return 'ok';
      }
      failures.set(client, { count: (entry?.count ?? 0) + 1, since: entry?.since ?? clock() });
      return 'wrong';
    },
    issue(): string {
      const expires = Math.floor(clock() / 1000) + SESSION_SECONDS;
      return `${expires}.${sign(expires)}`;
    },
    verify(token: string | undefined): boolean {
      const [expires, signature] = (token ?? '').split('.');
      if (!signature || !(Number(expires) > clock() / 1000)) return false;
      return timingSafeEqual(digest(signature), digest(sign(Number(expires))));
    },
  };
}
export type Auth = ReturnType<typeof createAuth>;
