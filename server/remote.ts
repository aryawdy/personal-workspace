import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Config } from './config.ts';

export type CommandCard = {
  id: string;
  command: string;
  reason: string;
  status: 'waiting' | 'running' | 'done' | 'denied';
  exit: number | null;
  output: string;
};

export type CommandResult = { exit: number; output: string };
export type Execute = (command: string, signal: AbortSignal) => Promise<CommandResult>;
export type RunCommand = (command: string, reason: string) => Promise<string>;

const APPROVAL_MS = 10 * 60 * 1000;
const COMMAND_MS = 2 * 60 * 1000;
const OUTPUT_LIMIT = 20_000;
const STORED_LIMIT = 8_000;

// Characters that could make the text you approve differ from what runs.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;

export function createApprovals(timeoutMs = APPROVAL_MS) {
  const pending = new Map<string, (approved: boolean) => void>();
  return {
    wait(id: string, signal: AbortSignal): Promise<boolean> {
      return new Promise((resolve) => {
        const settle = (approved: boolean) => {
          clearTimeout(timer);
          signal.removeEventListener('abort', cancel);
          pending.delete(id);
          resolve(approved);
        };
        const cancel = () => settle(false);
        const timer = setTimeout(cancel, timeoutMs);
        pending.set(id, settle);
        signal.addEventListener('abort', cancel);
        if (signal.aborted) cancel();
      });
    },
    decide(id: string, approved: boolean): boolean {
      const settle = pending.get(id);
      settle?.(approved);
      return Boolean(settle);
    },
  };
}
export type Approvals = ReturnType<typeof createApprovals>;

/** Every command for one chat turn goes through here: show it, wait for a decision, then run it. */
export function commandRunner(options: {
  approvals: Approvals;
  execute: Execute;
  signal: AbortSignal;
  cards: CommandCard[];
  show: (card: CommandCard) => Promise<unknown>;
}): RunCommand {
  const { approvals, execute, signal, cards, show } = options;
  return async (command, reason) => {
    if (HIDDEN.test(command) || command.length > 4000) {
      return 'Not run: the command is too long or contains hidden characters.';
    }
    const card: CommandCard = { id: randomUUID(), command, reason, status: 'waiting', exit: null, output: '' };
    cards.push(card);
    const decision = approvals.wait(card.id, signal);
    await show({ ...card });
    if (!(await decision) || signal.aborted) {
      card.status = 'denied';
      await show({ ...card });
      return 'The user did not approve this command. Do not retry it; ask them how to continue.';
    }
    card.status = 'running';
    await show({ ...card });
    console.log(`[server mode] running: ${JSON.stringify(command)}`);
    const result = await execute(command, signal);
    console.log(`[server mode] exit ${result.exit}`);
    Object.assign(card, { status: 'done', exit: result.exit, output: result.output.slice(0, STORED_LIMIT) });
    await show({ ...card });
    return `Exit code ${result.exit}\n${result.output}`;
  };
}

const keyPath = (config: Config) => join(config.dataDir, 'ssh', 'id_ed25519');

export function sshArgs(config: Config, command: string): string[] {
  return [
    '-i', keyPath(config), '-p', String(config.sshPort),
    '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'ConnectTimeout=10',
    // The server's key is remembered on first use; a later change is refused.
    '-o', 'StrictHostKeyChecking=accept-new', '-o', `UserKnownHostsFile="${join(config.dataDir, 'ssh', 'known_hosts')}"`,
    `${config.sshUser}@${config.sshHost}`, command,
  ];
}

export function sshExecute(config: Config): Execute {
  return (command, signal) => new Promise((resolve) => {
    const child = execFile('ssh', sshArgs(config, command), { signal, timeout: COMMAND_MS, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      let output = `${stdout}${stderr}`;
      if (error?.killed) output += '\n(stopped after 2 minutes; it may still be running on the server)';
      else if (error && typeof error.code !== 'number') output += `\n${error.message}`;
      if (output.length > OUTPUT_LIMIT) output = `${output.slice(0, OUTPUT_LIMIT)}\n(output cut)`;
      resolve({ exit: error ? (typeof error.code === 'number' ? error.code : -1) : 0, output });
    });
    child.stdin?.end();
  });
}

/** Creates the SSH key on first use and returns the public half to add to the server. */
export function ensureKey(config: Config): string {
  const path = keyPath(config);
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'personal-workspace', '-f', path]);
  }
  return readFileSync(`${path}.pub`, 'utf8').trim();
}
