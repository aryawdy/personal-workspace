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
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  if (env === process.env && existsSync('.env')) process.loadEnvFile('.env');
  const password = env.WORKSPACE_PASSWORD ?? '';
  if (password.length < 8) {
    throw new Error('Set WORKSPACE_PASSWORD (8 characters or more) in .env. See .env.example.');
  }
  return {
    password,
    port: Number(env.PORT || 3000),
    host: env.HOST || '127.0.0.1',
    dataDir: resolve(env.DATA_DIR || 'data'),
    oauthToken: env.CLAUDE_CODE_OAUTH_TOKEN ?? '',
    model: env.CLAUDE_MODEL ?? '',
    webAccess: env.CLAUDE_WEB_ACCESS !== 'off',
    cookieSecure: env.COOKIE_SECURE === 'on',
  };
}
