import http from 'node:http';
import https from 'node:https';
import type { Store } from './db.ts';
import type { Execute } from './remote.ts';

export type Probe = { status: 'up' | 'down'; latency: number | null; reason: string; blocksEmbedding?: boolean };
export type Container = { status: 'up' | 'warn' | 'down'; text: string };
export type ListContainers = () => Promise<Map<string, Container>>;

/** Any answer below 500 counts as up: login pages and redirects mean the service is running. */
export function probe(url: string, timeoutMs = 5000): Promise<Probe> {
  return new Promise((done) => {
    const started = performance.now();
    const signal = AbortSignal.timeout(timeoutMs);
    const failed = (error: NodeJS.ErrnoException) => done({
      status: 'down', latency: null,
      reason: signal.aborted ? `no answer in ${timeoutMs / 1000} s` : error.code ?? error.message,
    });
    try {
      const client = url.startsWith('https:') ? https : http;
      // Homelab services often use self-signed certificates; only reachability is checked, nothing is sent.
      const request = client.request(url, { method: 'GET', rejectUnauthorized: false, signal }, (response) => {
        const latency = Math.round(performance.now() - started);
        const code = response.statusCode ?? 500;
        const { 'x-frame-options': frameOptions, 'content-security-policy': policy } = response.headers;
        const blocksEmbedding = Boolean(frameOptions) || /frame-ancestors/i.test(String(policy ?? ''));
        done({ status: code < 500 ? 'up' : 'down', latency, reason: code < 500 ? '' : `HTTP ${code}`, blocksEmbedding });
        response.destroy();
      });
      request.on('error', failed);
      request.end();
    } catch (error) {
      failed(error as Error);
    }
  });
}

/**
 * Addresses to try for a preview. A container on this server is also reachable under the name the
 * workspace was opened with, which helps when its URL is a LAN address and the browser is elsewhere.
 */
export function previewUrls(service: { url: string; on_server: boolean }, workspaceHost: string): string[] {
  if (!URL.canParse(service.url)) return [];
  const url = new URL(service.url);
  const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) || url.hostname === 'localhost';
  if (!service.on_server || !isIp || url.hostname === workspaceHost) return [url.href];
  const local = new URL(url);
  local.hostname = workspaceHost;
  return [url.href, local.href];
}

// Run by the website itself, without approval: it is fixed text and only lists containers.
const LIST_COMMAND = 'sudo -n podman ps -a --format "{{.Names}}|{{.State}}|{{.Status}}"';

export function parseContainers(output: string): Map<string, Container> {
  const containers = new Map<string, Container>();
  for (const line of output.split('\n')) {
    const [name, state, ...rest] = line.trim().split('|');
    if (!name || !state || rest.length === 0) continue;
    const status = rest.join('|');
    containers.set(name.toLowerCase(), {
      // Unhealthy means it runs but its health check fails, which is not the same as down.
      status: state !== 'running' ? 'down' : status.includes('(unhealthy)') ? 'warn' : 'up',
      text: status || state,
    });
  }
  return containers;
}

export function containerList(execute: Execute): ListContainers {
  let lastError = '';
  return async () => {
    const { exit, output } = await execute(LIST_COMMAND, AbortSignal.timeout(20_000));
    const error = exit === 0 ? '' : output.trim().slice(0, 200);
    if (error && error !== lastError) console.error(`Container status is unavailable: ${error}`);
    lastError = error;
    return exit === 0 ? parseContainers(output) : new Map();
  };
}

/** A service named like a container takes its status from Podman; the URL check is for the rest. */
export async function checkServices(store: Store, list?: ListContainers): Promise<void> {
  const containers = (await list?.()) ?? new Map<string, Container>();
  await Promise.all((await store.listServices()).map(async (service) => {
    const container = containers.get(service.name.trim().toLowerCase());
    const page = service.url ? await probe(service.url) : undefined;
    let status: 'up' | 'warn' | 'down' | 'unknown' = page?.status ?? 'unknown';
    let detail = page?.reason ? `URL check: ${page.reason}` : '';
    if (container) {
      status = container.status;
      detail = [container.text, page?.reason && `URL not reachable from the website (${page.reason})`].filter(Boolean).join(' · ');
    }
    await store.setServiceStatus(service.id, service.url, status, page?.latency ?? null, detail, Boolean(container));
  }));
}
