import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ConfigError } from '../errors.js';
import type { Config, RegisteredPreset } from '../types.js';

const CONFIG_PATH =
  process.env.POT_CONFIG_PATH ??
  join(homedir(), '.config', 'pot', 'config.json');

const CACHE_DIR = join(dirname(CONFIG_PATH), 'cache');

const DEFAULT_CONFIG: Config = {
  repositories: [],
  cacheEnabled: false,
  registered: {},
};

const REPO_PATTERN = /^[^/\s]+\/[^/\s]+$/;

export function parseRepositories(input: string | string[]): string[] {
  const items = (typeof input === 'string' ? input.split(',') : input)
    .map((r) => r.trim())
    .filter(Boolean);

  const unique: string[] = [];
  const seen = new Set<string>();

  for (const repo of items) {
    if (!REPO_PATTERN.test(repo)) {
      throw new ConfigError(
        `Invalid repository "${repo}". Expected "owner/repo" format.`
      );
    }
    const key = repo.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(repo);
    }
  }

  return unique;
}

export async function readConfig(): Promise<Config | null> {
  try {
    const raw = await readFile(CONFIG_PATH, 'utf8');
    return JSON.parse(raw) as Config;
  } catch {
    return null;
  }
}

export async function writeConfig(config: Config): Promise<void> {
  await mkdir(dirname(CONFIG_PATH), { recursive: true });
  await writeFile(CONFIG_PATH, JSON.stringify(config, null, 2));
}

export async function requireConfig(): Promise<Config> {
  const config = await readConfig();
  if (!config) {
    throw new ConfigError(
      'No config found. Run `pot config` to set up repositories.'
    );
  }
  return config;
}

export async function savePreset(
  name: string,
  preset: RegisteredPreset
): Promise<void> {
  const config = (await readConfig()) ?? { ...DEFAULT_CONFIG };
  config.registered[name] = preset;
  await writeConfig(config);
}

export async function readCached(key: string): Promise<unknown[] | null> {
  try {
    const raw = await readFile(
      join(CACHE_DIR, `${sanitizeKey(key)}.json`),
      'utf8'
    );
    return JSON.parse(raw) as unknown[];
  } catch {
    return null;
  }
}

export async function writeCached(key: string, data: unknown[]): Promise<void> {
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(
    join(CACHE_DIR, `${sanitizeKey(key)}.json`),
    JSON.stringify(data)
  );
}

function sanitizeKey(key: string): string {
  return key.replace(/[^a-z0-9]/gi, '_');
}
