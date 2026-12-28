import { readCached, writeCached } from './config.js';
import { ConfigError, GhError } from '../errors.js';
import { log } from '../logger.js';
import type { Config, OverviewOptions, RawPr, RawReview } from '../types.js';

const GH_FIELDS =
  'number,title,url,author,additions,deletions,isDraft,reviews,reviewRequests';

export async function checkGhInstalled(): Promise<void> {
  const proc = Bun.spawn(['gh', '--version'], {
    stdout: 'ignore',
    stderr: 'ignore',
  });
  await proc.exited;
  if (proc.exitCode !== 0) {
    throw new GhError(
      'GitHub CLI (gh) is not installed or not in PATH.\n' +
        'Install from https://cli.github.com, then run: gh auth login'
    );
  }
}

export async function checkGhAuth(): Promise<void> {
  const proc = Bun.spawn(['gh', 'auth', 'status'], {
    stdout: 'ignore',
    stderr: 'ignore',
  });
  await proc.exited;
  if (proc.exitCode !== 0) {
    throw new GhError('Not authenticated with GitHub. Run: gh auth login');
  }
}

export async function fetchPrs(
  config: Config,
  options: OverviewOptions
): Promise<RawPr[]> {
  const ownerName = options.ownerName ?? config.ownerName;
  const repoNamesRaw =
    options.repositoryNames ?? config.repositoryNames.join(',');

  if (!ownerName) {
    throw new ConfigError(
      'owner_name must be set in config or passed via --owner-name'
    );
  }

  const repoNames = repoNamesRaw
    .toString()
    .split(',')
    .map((r) => r.trim())
    .filter(Boolean);

  if (repoNames.length === 0) {
    throw new ConfigError(
      'repository_names must be set in config or passed via --repository-names'
    );
  }

  const prs = await fetchOrReadCached(ownerName, repoNames, config, options);
  return config.ignoreDrafts ? prs.filter((pr) => !pr.isDraft) : prs;
}

/** The cache keeps all PRs, drafts too, so `ignoreDrafts` applies after it. */
async function fetchOrReadCached(
  ownerName: string,
  repoNames: string[],
  config: Config,
  options: OverviewOptions
): Promise<RawPr[]> {
  const cacheKey = [...repoNames].sort().join(',');

  if (options.cached) {
    const hit = await readCached(cacheKey);
    if (hit) {
      log(`cache hit for ${cacheKey}`);
      return hit as RawPr[];
    }
  }

  const all: RawPr[] = [];
  for (const repo of repoNames) {
    const prs = await fetchReposPrs(`${ownerName}/${repo}`);
    all.push(...prs);
  }

  if (config.cacheEnabled) {
    await writeCached(cacheKey, all);
  }

  return all;
}

async function runGh(args: string[], context: string): Promise<string> {
  const cmd = ['gh', ...args];
  log(`running: ${cmd.join(' ')}`);
  const proc = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (proc.exitCode !== 0) {
    throw new GhError(`${context} failed: ${stderr.trim()}`);
  }
  return stdout;
}

async function fetchReviews(
  repo: string,
  number: number
): Promise<RawReview[]> {
  const stdout = await runGh(
    ['pr', 'view', String(number), '--repo', repo, '--json', 'reviews'],
    `Fetching reviews for ${repo}#${number}`
  );
  try {
    const { reviews } = JSON.parse(stdout);
    if (Array.isArray(reviews)) return reviews;
  } catch {
    // Report invalid JSON and missing reviews with the same PR context.
  }
  throw new GhError(`Failed to parse reviews for ${repo}#${number}`);
}

async function fetchReposPrs(repo: string): Promise<RawPr[]> {
  const args = [
    'pr',
    'list',
    '--repo',
    repo,
    '--state',
    'open',
    '--json',
    GH_FIELDS,
    '--limit',
    '100',
  ];
  const stdout = await runGh(args, `gh pr list for ${repo}`);
  let prs: RawPr[];
  try {
    prs = JSON.parse(stdout) as RawPr[];
  } catch {
    throw new GhError(
      `Failed to parse gh output for ${repo}: ${stdout.slice(0, 200)}`
    );
  }

  // gh pr list caps reviews at 100. gh pr view retrieves the full history.
  for (const pr of prs) {
    if (pr.reviews?.length === 100) {
      pr.reviews = await fetchReviews(repo, pr.number);
    }
  }
  return prs;
}
