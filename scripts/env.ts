import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Load root .env once for local runs. Shell/hosting values win.
 * Values are never printed or logged.
 */
export function loadRootEnv(envPath: string = resolve(ROOT, '.env'), target: NodeJS.ProcessEnv = process.env): void {
  if (!existsSync(envPath)) return;
  const text = readFileSync(envPath, 'utf8');
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/u.exec(line);
    if (!match) continue;
    const key = match[1]!;
    let value = match[2]!.trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (target[key] === undefined || target[key] === '') target[key] = value;
  }
}

export function isProductionContext(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.CONTEXT === 'production' || env.NETLIFY_CONTEXT === 'production') return true;
  return env.CF_PAGES === '1' && env.CF_PAGES_BRANCH === 'main';
}

export function isStaging(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LANIER_STAGING === '1' || env.LANIER_STAGING === 'true';
}

export function assertHttpsOrigin(value: string | undefined, name: string): string {
  const candidate = (value ?? '').trim();
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error(`${name} must be set to a valid HTTPS origin for production.`);
  }
  if (url.protocol !== 'https:') throw new Error(`${name} must use HTTPS for production.`);
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
    throw new Error(`${name} must not point to localhost for production.`);
  }
  return candidate.replace(/\/+$/u, '');
}
