import { defineCommand } from 'clerc';
import packageJson from '../../../package.json' with { type: 'json' };
import {
  readConfig,
  requireConfig,
  savePreset,
} from '../../services/config.js';
import { aggregate } from '../../lib/aggregator.js';
import { checkGhAuth, fetchPrs } from '../../services/github.js';
import type { OverviewOptions, RegisteredPreset } from '../../types.js';
import {
  formatAuthoredTable,
  formatOverviewTable,
  formatReviewingTable,
} from '../format.js';

const repoBase = packageJson.repository.url
  .replace(/^git\+/, '')
  .replace(/\.git$/, '');

const SKILL_URL = `${repoBase}/blob/master/.claude/skills/pot/SKILL.md`;
const README_URL = `${repoBase}/blob/master/README.md`;

export const overviewCommand = defineCommand(
  {
    name: '',
    description: [
      '[P]R [O]verview [T]ool',
      '',
      'Show PR overview and team workload to minimize context switching and speed up releases.',
      '',
      'Use `pot config` (interactive setup) to setup.',
      '',
      'For guidance on interpreting the output and deciding what to do next:',
      `  Guide (CLAUDE Skill): ${SKILL_URL}`,
      `  README: ${README_URL}`,
    ].join('\n'),
    flags: {
      all: {
        type: Boolean,
        description: 'Show all authors and active reviewers in the overview',
      },
      users: {
        type: String,
        description: 'Comma-separated list of users to display',
      },
      user: {
        type: String,
        description: 'Show detailed PR breakdown for this user',
      },
      'url-only': {
        type: Boolean,
        description: 'Print only PR URLs (requires --user)',
      },
      actionable: {
        type: String,
        description: 'Filter URLs by actionable status (true/false)',
      },
      'owner-name': { type: String, description: 'GitHub owner (org or user)' },
      'repository-names': {
        type: String,
        description: 'Comma-separated repository names',
      },
      'register-new': {
        type: String,
        description: 'Save current options under this name',
      },
      registered: { type: String, description: 'Use saved options by name' },
      cached: {
        type: Boolean,
        description: 'Use cached data from previous run',
      },
      json: { type: Boolean, description: 'Output raw JSON' },
    },
  },
  async (ctx) => {
    // The boolean flags end in `|| undefined` because clerc gives false when
    // the user does not pass the flag. A false value replaces the values that
    // come from a preset.
    let options: OverviewOptions = {
      all: ctx.flags.all || undefined,
      users: ctx.flags.users,
      user: ctx.flags.user,
      urlOnly: ctx.flags['url-only'] || undefined,
      actionable:
        ctx.flags.actionable === 'true'
          ? true
          : ctx.flags.actionable === 'false'
            ? false
            : undefined,
      ownerName: ctx.flags['owner-name'],
      repositoryNames: ctx.flags['repository-names'],
      registerNew: ctx.flags['register-new'],
      registered: ctx.flags.registered,
      cached: ctx.flags.cached || undefined,
      json: ctx.flags.json || undefined,
    };

    // Restore saved preset (flags take precedence over preset values)
    if (options.registered) {
      const config = await readConfig();
      const preset = config?.registered[options.registered];
      if (!preset) {
        process.stderr.write(
          `Registered config "${options.registered}" was not found.\n`
        );
        process.exit(1);
      }
      options = applyPreset(preset, options);
    }

    // Save current options as a preset
    if (options.registerNew) {
      const { registerNew, registered, cached, json, ...presetFields } =
        options;
      await savePreset(registerNew, presetFields);
    }

    if (options.urlOnly && !options.user) {
      process.stderr.write('--url-only requires --user\n');
      process.exit(1);
    }

    await checkGhAuth();
    const config = await requireConfig();
    const specifiedUser = options.user ?? config.user;
    const rawPrs = await fetchPrs(config, options);
    const data = aggregate(rawPrs, specifiedUser, options.urlOnly ?? false);

    // URL-only mode
    if (options.urlOnly) {
      const urls =
        options.actionable === undefined
          ? data.prUrls
          : data.prUrls.filter((u) => u.actionable === options.actionable);
      for (const u of urls) process.stdout.write(`${u.url}\n`);
      return;
    }

    // Determine which users to show
    const explicitUsers =
      options.users
        ?.split(',')
        .map((u) => u.trim())
        .filter(Boolean) ?? [];

    const allRelevant = new Set([
      ...explicitUsers,
      ...(specifiedUser ? [specifiedUser] : []),
      ...data.relevantUsersForSpecifiedUser,
    ]);

    const usersToInclude =
      !options.all && allRelevant.size > 0
        ? [...data.userPrCounts.keys()].filter((u) => allRelevant.has(u))
        : [...data.userPrCounts.keys()];

    if (options.json) {
      const out = usersToInclude.map((username) => {
        const counts = data.userPrCounts.get(username) ?? {
          author: 0,
          activeReviewer: 0,
        };
        const loc = data.locPerUser.get(username);
        return {
          username,
          authored: counts.author,
          reviewing: counts.activeReviewer,
          total: counts.author + counts.activeReviewer,
          actionable: data.actionablesCountPerAuthor.get(username) ?? 0,
          untouched: data.untouchedCountPerAuthor.get(username) ?? 0,
          totalAdditions: loc?.total.additions ?? 0,
          totalDeletions: loc?.total.deletions ?? 0,
          actionableAdditions: loc?.actionable.additions ?? 0,
          actionableDeletions: loc?.actionable.deletions ?? 0,
        };
      });
      process.stdout.write(
        `${JSON.stringify(
          specifiedUser
            ? {
                users: out,
                authored: data.specifiedUserPrs.authored,
                reviewing: data.specifiedUserPrs.reviewing,
              }
            : { users: out },
          null,
          2
        )}\n`
      );
      return;
    }

    // Text output
    process.stdout.write(
      `${formatOverviewTable(data, usersToInclude, specifiedUser)}\n`
    );

    if (specifiedUser) {
      // Links only in a terminal. Piped output keeps the full URL.
      const hyperlinks = process.stdout.isTTY === true;
      process.stdout.write('\n');
      process.stdout.write(
        `${formatAuthoredTable(data.specifiedUserPrs.authored, hyperlinks)}\n`
      );
      process.stdout.write('\n');
      process.stdout.write(
        `${formatReviewingTable(
          data.specifiedUserPrs.reviewing,
          data.actionablesCountPerAuthor,
          hyperlinks
        )}\n`
      );
    }
  }
);

/**
 * Apply a saved preset to the current options.
 *
 * The flags that the user gives replace the values from the preset. The flags
 * that the user does not give have the value `undefined`. This function
 * removes them first. If they stay, they replace the preset values with
 * `undefined` and the preset has no effect.
 */
export function applyPreset(
  preset: RegisteredPreset,
  options: OverviewOptions
): OverviewOptions {
  const givenFlags = Object.fromEntries(
    Object.entries(options).filter(([, value]) => value !== undefined)
  ) as OverviewOptions;

  // An explicit --users narrows an --all preset.
  if (options.users !== undefined && options.all === undefined) {
    givenFlags.all = undefined;
  }
  return { ...preset, ...givenFlags, registered: undefined };
}
