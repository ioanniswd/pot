import { createInterface } from 'node:readline';
import { defineCommand } from 'clerc';
import {
  parseRepositories,
  readConfig,
  writeConfig,
} from '../../services/config.js';

async function prompt(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

export const configCommand = defineCommand(
  {
    name: 'config',
    description:
      'Interactive setup: configure repositories, cache, and draft PRs',
    flags: {},
  },
  async () => {
    const existing = await readConfig();

    const repositoriesInput = await prompt(
      `Repositories (comma-separated owner/repo)${existing?.repositories?.length ? ` [${existing.repositories.join(',')}]` : ''}: `
    );
    const cacheAnswer = await prompt('Enable caching (y/n) [n]: ');
    const ignoreDraftsAnswer = await prompt('Ignore draft PRs (y/n) [n]: ');
    const user = await prompt(
      `Your GitHub username (for highlighting)${existing?.user ? ` [${existing.user}]` : ''}: `
    );

    const config = {
      repositories: repositoriesInput
        ? parseRepositories(repositoriesInput)
        : (existing?.repositories ?? []),
      cacheEnabled: cacheAnswer.toLowerCase().startsWith('y'),
      ignoreDrafts: ignoreDraftsAnswer.toLowerCase().startsWith('y'),
      user: user || existing?.user,
      registered: existing?.registered ?? {},
    };

    await writeConfig(config);
    process.stdout.write('Config saved.\n');
  }
);
