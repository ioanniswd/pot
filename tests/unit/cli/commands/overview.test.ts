import '../../../helpers/setup.js'; // must be first — sets POT_CONFIG_PATH before config.ts loads
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { run } from '../../../../src/cli/app.js';
import * as config from '../../../../src/services/config.js';
import { makeConfig, makeRawPr } from '../../../helpers/test-data.js';
import { mockGh, restoreGh } from '../../../helpers/test-utils.js';
import { applyPreset } from '../../../../src/cli/commands/overview.js';
import type {
  OverviewOptions,
  RegisteredPreset,
} from '../../../../src/types.js';

function makeOptions(
  overrides: Partial<OverviewOptions> = {}
): OverviewOptions {
  return {
    all: undefined,
    users: undefined,
    user: undefined,
    urlOnly: undefined,
    actionable: undefined,
    ownerName: undefined,
    repositoryNames: undefined,
    registerNew: undefined,
    registered: 'team',
    cached: undefined,
    json: undefined,
    ...overrides,
  };
}

const PRESET: RegisteredPreset = {
  users: 'john-doe,jane-doe,jack-doe',
  ownerName: 'test-owner',
};

describe('applyPreset', () => {
  it('keeps preset values when the matching flags were not passed', () => {
    const result = applyPreset(PRESET, makeOptions());

    expect(result.users).toBe('john-doe,jane-doe,jack-doe');
    expect(result.ownerName).toBe('test-owner');
  });

  it('gives passed flags precedence over preset values', () => {
    const result = applyPreset(PRESET, makeOptions({ users: 'jane-doe' }));

    expect(result.users).toBe('jane-doe');
    expect(result.ownerName).toBe('test-owner');
  });

  it('keeps passed flags that the preset does not define', () => {
    const result = applyPreset(PRESET, makeOptions({ json: true }));

    expect(result.json).toBe(true);
    expect(result.users).toBe('john-doe,jane-doe,jack-doe');
  });

  it('restores --all unless the caller supplies a narrower user list', () => {
    const preset = { all: true };
    expect(applyPreset(preset, makeOptions()).all).toBe(true);
    expect(
      applyPreset(preset, makeOptions({ users: 'alice' })).all
    ).toBeUndefined();
  });

  it('clears registered so the preset is not resolved twice', () => {
    const result = applyPreset(PRESET, makeOptions());

    expect(result.registered).toBeUndefined();
  });

  it('keeps a false flag value instead of falling back to the preset', () => {
    const result = applyPreset(
      { ...PRESET, user: 'john-doe' },
      makeOptions({ actionable: false })
    );

    expect(result.actionable).toBe(false);
    expect(result.user).toBe('john-doe');
  });
});

describe('overview users', () => {
  beforeEach(() => {
    const prs = [
      makeRawPr({ reviewRequests: [{ login: 'bob' }] }),
      makeRawPr({
        number: 2,
        author: { login: 'carol' },
        reviewRequests: [{ login: 'dan' }],
      }),
    ];
    mockGh(() => ({ stdout: JSON.stringify(prs), stderr: '', exitCode: 0 }));
  });

  afterEach(restoreGh);

  async function overview(...args: string[]): Promise<string> {
    const settings = spyOn(config, 'requireConfig').mockResolvedValue(
      makeConfig({ user: 'alice' })
    );
    const output = spyOn(process.stdout, 'write').mockReturnValue(true);
    try {
      await run(args);
      return output.mock.calls.map(([chunk]) => chunk).join('');
    } finally {
      output.mockRestore();
      settings.mockRestore();
    }
  }

  it('limits the overview to the configured user and their peers by default', async () => {
    const result = JSON.parse(await overview('--json'));
    expect(result.users.map((u: { username: string }) => u.username)).toEqual([
      'alice',
      'bob',
    ]);
  });

  it('includes unrelated authors and reviewers with --all but keeps personal details', async () => {
    const result = JSON.parse(await overview('--all', '--json'));
    expect(result.users.map((u: { username: string }) => u.username)).toEqual([
      'alice',
      'bob',
      'carol',
      'dan',
    ]);
    expect(result.authored).toHaveLength(1);
    expect(result.authored[0].number).toBe(1);
    expect(result.reviewing).toEqual([]);
  });

  it('shows the whole team in the table even with a user filter', async () => {
    const table = await overview('--all', '--users=bob');
    expect(table).toContain('-- alice --');
    expect(table).toContain('carol');
    expect(table).toContain('dan');
  });
});
