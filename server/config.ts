import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export type Config = {
  password: string;
  port: number;
  host: string;
  dataDir: string;
  oauthToken: string;
  model: string;
  webAccess: boolean;
  cookieSecure: boolean;
  sshHost: string;
  sshUser: string;
  sshPort: number;
  databaseUrl: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  if (env === process.env && existsSync('.env')) process.loadEnvFile('.env');
  const password = env.WORKSPACE_PASSWORD ?? '';
  if (password.length < 8) {
    throw new Error('Set WORKSPACE_PASSWORD (8 characters or more) in .env. See .env.example.');
  }
  const databaseUrl = env.DATABASE_URL ?? '';
  // The value holds a password, so it is never repeated in the message.
  if (!/^postgres(ql)?:\/\//.test(databaseUrl) || !URL.canParse(databaseUrl)) {
    throw new Error('Set DATABASE_URL to postgres://user:password@host:5432/database. Special characters in the password must be URL-encoded.');
  }
  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a number from 1 to 65535.');
  const sshHost = env.SSH_HOST ?? '';
  const sshUser = env.SSH_USER ?? '';
  // A leading dash would be read by ssh as an option.
  if ([sshHost, sshUser].some((value) => value && !/^[A-Za-z0-9_][A-Za-z0-9_.:-]*$/.test(value))) {
    throw new Error('SSH_HOST and SSH_USER may only contain letters, digits, dots, colons, dashes and underscores.');
  }
  return {
    sshHost,
    sshUser,
    sshPort: Number(env.SSH_PORT || 22),
    databaseUrl,
    password,
    port,
    host: env.HOST || '127.0.0.1',
    dataDir: resolve(env.DATA_DIR || 'data'),
    oauthToken: env.CLAUDE_CODE_OAUTH_TOKEN ?? '',
    model: env.CLAUDE_MODEL ?? '',
    webAccess: env.CLAUDE_WEB_ACCESS !== 'off',
    cookieSecure: env.COOKIE_SECURE === 'on',
  };
}
