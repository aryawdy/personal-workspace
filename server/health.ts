import http from 'node:http';
import https from 'node:https';
import type { Store } from './db.ts';

export type Probe = { status: 'up' | 'down'; latency: number | null };

/** Any answer below 500 counts as up: login pages and redirects mean the service is running. */
export function probe(url: string, timeoutMs = 5000): Promise<Probe> {
  return new Promise((done) => {
    const started = performance.now();
    const down = () => done({ status: 'down', latency: null });
    try {
      const client = url.startsWith('https:') ? https : http;
      // Homelab services often use self-signed certificates; only reachability is checked, nothing is sent.
      const request = client.request(url, { method: 'GET', rejectUnauthorized: false, signal: AbortSignal.timeout(timeoutMs) }, (response) => {
        const latency = Math.round(performance.now() - started);
        done((response.statusCode ?? 500) < 500 ? { status: 'up', latency } : { status: 'down', latency });
        response.destroy();
      });
      request.on('error', down);
      request.end();
    } catch {
      down();
    }
  });
}

export async function checkServices(store: Store): Promise<void> {
  await Promise.all((await store.listServices()).filter((s) => s.url).map(async (service) => {
    const result = await probe(service.url);
    await store.setServiceStatus(service.id, service.url, result.status, result.latency);
  }));
}
