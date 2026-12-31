import { afterEach, describe, expect, it } from 'bun:test';
import { ConfigError, GhError } from '../../../src/errors.js';
import { Pr } from '../../../src/lib/pr.js';
import { fetchPrs } from '../../../src/services/github.js';
import complexFixture from '../../helpers/fixtures/gh_prs_complex.json';
import simpleFixture from '../../helpers/fixtures/gh_prs_simple.json';
import { makeConfig, makeRawPr } from '../../helpers/test-data.js';
import { mockGh, restoreGh } from '../../helpers/test-utils.js';

afterEach(() => {
  restoreGh();
});

describe('fetchPrs', () => {
  it('parses gh JSON output correctly', async () => {
    mockGh(() => ({
      stdout: JSON.stringify(complexFixture),
      stderr: '',
      exitCode: 0,
    }));

    const result = await fetchPrs(makeConfig(), {});

    expect(result).toHaveLength(3);
    expect(result[0].author.login).toBe('alice');
    expect(result[0].title).toBe('Add feature X');
    expect(result[0].additions).toBe(120);
  });

  it('handles empty PR list', async () => {
    mockGh(() => ({ stdout: '[]', stderr: '', exitCode: 0 }));

    const result = await fetchPrs(makeConfig(), {});

    expect(result).toEqual([]);
  });

  it('throws GhError on gh command failure', async () => {
    mockGh(() => ({
      stdout: '',
      stderr: 'Error: not found',
      exitCode: 1,
    }));

    await expect(fetchPrs(makeConfig(), {})).rejects.toBeInstanceOf(GhError);
  });

  it('throws GhError on invalid JSON output', async () => {
    mockGh(() => ({
      stdout: 'invalid json {',
      stderr: '',
      exitCode: 0,
    }));

    await expect(fetchPrs(makeConfig(), {})).rejects.toBeInstanceOf(GhError);
  });

  it('constructs correct gh command', async () => {
    let capturedCmd: string[] = [];

    mockGh((cmd) => {
      capturedCmd = cmd;
      return { stdout: '[]', stderr: '', exitCode: 0 };
    });

    await fetchPrs(makeConfig({ repositories: ['test-owner/test-repo'] }), {});

    expect(capturedCmd).toContain('gh');
    expect(capturedCmd).toContain('pr');
    expect(capturedCmd).toContain('list');
    expect(capturedCmd).toContain('--repo');
    expect(capturedCmd).toContain('test-owner/test-repo');
    expect(capturedCmd).toContain('--state');
    expect(capturedCmd).toContain('open');
    expect(capturedCmd).toContain('--json');
    expect(capturedCmd).toContain(
      'number,title,url,author,additions,deletions,isDraft,reviews,reviewRequests'
    );
    expect(capturedCmd).toContain('--limit');
    expect(capturedCmd).toContain('100');
  });

  it('flattens PRs from multiple repositories across different owners', async () => {
    const repos = ['owner-a/repo-a', 'owner-b/repo-b'];
    const capturedRepos: string[] = [];

    mockGh((cmd) => {
      const repoIdx = cmd.indexOf('--repo');
      const repo = cmd[repoIdx + 1];
      capturedRepos.push(repo);
      const isRepoA = repo === 'owner-a/repo-a';
      return {
        stdout: JSON.stringify(isRepoA ? simpleFixture : complexFixture),
        stderr: '',
        exitCode: 0,
      };
    });

    const result = await fetchPrs(makeConfig({ repositories: repos }), {});

    expect(capturedRepos).toEqual(['owner-a/repo-a', 'owner-b/repo-b']);
    expect(result).toHaveLength(4); // 1 from owner-a/repo-a + 3 from owner-b/repo-b
  });

  it('overrides config repositories when --repos option is passed', async () => {
    const capturedRepos: string[] = [];

    mockGh((cmd) => {
      capturedRepos.push(cmd[cmd.indexOf('--repo') + 1]);
      return { stdout: '[]', stderr: '', exitCode: 0 };
    });

    await fetchPrs(makeConfig({ repositories: ['org-a/old'] }), {
      repos: 'org-x/api, org-y/web',
    });

    expect(capturedRepos).toEqual(['org-x/api', 'org-y/web']);
  });

  it('throws ConfigError when no repositories are configured or passed', async () => {
    await expect(
      fetchPrs(makeConfig({ repositories: [] }), {})
    ).rejects.toBeInstanceOf(ConfigError);
  });

  it('throws ConfigError when a repository is not in owner/repo format', async () => {
    await expect(
      fetchPrs(makeConfig(), { repos: 'missing-owner' })
    ).rejects.toBeInstanceOf(ConfigError);
  });

  it('isolates cached entries for same-named repos under different owners', async () => {
    mockGh((cmd) => {
      const repo = cmd[cmd.indexOf('--repo') + 1];
      const pr =
        repo === 'owner-a/shared'
          ? makeRawPr({ number: 1 })
          : makeRawPr({ number: 2 });
      return { stdout: JSON.stringify([pr]), stderr: '', exitCode: 0 };
    });

    await fetchPrs(
      makeConfig({ cacheEnabled: true, repositories: ['owner-a/shared'] }),
      {}
    );
    await fetchPrs(
      makeConfig({ cacheEnabled: true, repositories: ['owner-b/shared'] }),
      {}
    );
    restoreGh();
    mockGh(() => {
      throw new Error('gh must not run on cache hit');
    });

    const fromA = await fetchPrs(
      makeConfig({ repositories: ['owner-a/shared'] }),
      { cached: true }
    );
    const fromB = await fetchPrs(
      makeConfig({ repositories: ['owner-b/shared'] }),
      { cached: true }
    );

    expect(fromA.map((p) => p.number)).toEqual([1]);
    expect(fromB.map((p) => p.number)).toEqual([2]);
  });

  describe('full review history', () => {
    const first = Array.from({ length: 100 }, () => ({
      author: { login: 'bob' },
      state: 'CHANGES_REQUESTED' as const,
      submittedAt: '2024-04-01T00:00:00Z',
    }));
    const large = makeRawPr({ number: 42, reviews: first });

    it('uses the later approval without duplicating the first page', async () => {
      const last = {
        author: { login: 'bob' },
        state: 'APPROVED',
        submittedAt: '2024-04-02T00:00:00Z',
      };
      const short = makeRawPr({ number: 1, reviews: first.slice(1) });
      const calls: string[][] = [];
      mockGh((cmd) => {
        calls.push(cmd);
        const stdout = cmd.includes('list')
          ? JSON.stringify([short, large])
          : JSON.stringify({ reviews: [...first, last] });
        return { stdout, stderr: '', exitCode: 0 };
      });

      const prs = await fetchPrs(makeConfig(), {});

      expect(prs[1].reviews).toHaveLength(101);
      expect(new Pr(prs[1]).numOfApprovals).toBe(1);
      expect(new Pr(prs[1]).activeReviewers).toEqual([]);
      expect(prs[0]).toEqual(short);
      expect(calls).toHaveLength(2);
      expect(calls[1]).toEqual([
        'gh',
        'pr',
        'view',
        '42',
        '--repo',
        'test-owner/test-repo',
        '--json',
        'reviews',
      ]);
    });

    it('keeps exactly 100 reviews when the list is already complete', async () => {
      mockGh((cmd) => ({
        stdout: JSON.stringify(
          cmd.includes('list') ? [large] : { reviews: first }
        ),
        stderr: '',
        exitCode: 0,
      }));

      const [pr] = await fetchPrs(makeConfig(), {});
      expect(pr.reviews).toEqual(first);
    });

    it('rejects a view response without a review array', async () => {
      mockGh((cmd) => ({
        stdout: cmd.includes('list')
          ? JSON.stringify([large])
          : '{"reviews":null}',
        stderr: '',
        exitCode: 0,
      }));

      await expect(fetchPrs(makeConfig(), {})).rejects.toBeInstanceOf(GhError);
    });

    it('does not return truncated reviews if gh pr view fails', async () => {
      mockGh((cmd) =>
        cmd.includes('list')
          ? { stdout: JSON.stringify([large]), stderr: '', exitCode: 0 }
          : { stdout: '', stderr: 'rate limit', exitCode: 1 }
      );

      await expect(fetchPrs(makeConfig(), {})).rejects.toBeInstanceOf(GhError);
    });
  });

  describe('draft PRs', () => {
    const prs = [
      makeRawPr({ number: 1, isDraft: false }),
      makeRawPr({ number: 2, isDraft: true }),
    ];

    function mockPrs(): void {
      mockGh(() => ({ stdout: JSON.stringify(prs), stderr: '', exitCode: 0 }));
    }

    it('keeps draft PRs when ignoreDrafts is not set', async () => {
      mockPrs();

      const result = await fetchPrs(makeConfig(), {});

      expect(result.map((pr) => pr.number)).toEqual([1, 2]);
    });

    it('removes draft PRs when ignoreDrafts is true', async () => {
      mockPrs();

      const result = await fetchPrs(makeConfig({ ignoreDrafts: true }), {});

      expect(result.map((pr) => pr.number)).toEqual([1]);
    });

    it('removes draft PRs from cached data when ignoreDrafts is true', async () => {
      mockPrs();
      await fetchPrs(
        makeConfig({
          cacheEnabled: true,
          repositories: ['test-owner/drafts-repo'],
        }),
        {}
      );
      restoreGh();
      mockGh(() => {
        throw new Error('gh must not run when the cache has the data');
      });

      const result = await fetchPrs(
        makeConfig({
          ignoreDrafts: true,
          repositories: ['test-owner/drafts-repo'],
        }),
        { cached: true }
      );

      expect(result.map((pr) => pr.number)).toEqual([1]);
    });
  });
});
