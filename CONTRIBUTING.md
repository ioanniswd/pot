# Contributing

Each change goes into `master` through a pull request. The code owner (`.github/CODEOWNERS`) reviews and approves it before the merge.

## Use of AI

You are welcome to use AI, and we encourage it. An agent can write the code, the tests, the commits and the text of the pull request.

However, a human must be involved in the creation of each pull request. Before the pull request is created, a human must approve the changes or features introduced. After that approval, the agent can open the pull request. This is a measure to prevent rogue agents from opening pull requests on their own, adding bloat and features no one asked for.

## The history of master

Each pull request becomes one merge commit on `master`. The commits of the pull request sit in one straight line under it:

```text
*   Merge branch 'feature/show-pr-number'
|\
| * Document the PR number column
| * Show the PR number before the title
|/
*   Merge branch 'bug/undefined-options'
|\
| * Do not overwrite registered options with undefined
|/
```

The merge commit groups the commits of one pull request, and each commit shows one change. To see this shape, run `git log --graph --oneline master`.

These [GitHub rulesets](https://github.com/ioanniswd/pot/rules) apply to `master`:

- `require-pull-request`: `master` accepts changes only through a pull request. The only merge method is "Create a merge commit".
- `no-merge-without-build-pass`: The branch must contain the latest `master`, and the CI jobs must pass. The job `No merge commits` fails if the branch has a merge commit.
- `require-code-owner-approval`: The code owner must approve the pull request. A new push removes the approval.
- `master-no-force-push`: Nobody can force-push to `master` or delete it.

## Make a change

1. If there is no issue for the change, create one that describes the purpose of the pull request.
2. If you do not have write access, [fork the repository](https://github.com/ioanniswd/pot/fork).
3. Create a branch from the latest `master`. Give it a name that shows the type and the change: `feature/show-pr-number`, `bug/undefined-options` or `chore/update-dependencies`.
4. Make your change, and add tests for it.
5. Run `task check` for the lint and the type check, and `task test:unit` for the unit tests.
6. Read your own diff before you open the pull request. If an agent wrote the code, this is the human approval that [Use of AI](#use-of-ai) requires.
7. Commit your changes, and push the branch.
8. Open a pull request to `master`, and use the [PR body template](.github/pull_request_template.md).

## Keep the commits clean

Put one conceptual change in each commit, and describe that change in the message. If the message contains the word "and", the commit is frequently two commits.

During the review, push each correction as a fixup commit. The reviewer can then see what changed after the last review:

```bash
git commit --fixup <commit>
git push
```

After the push, reply with the hash of the fixup commit in the thread that requested the change. GitHub makes the hash a link, and the reviewer can open the correction directly.

## Prepare the branch for the merge

When the review is complete, squash the fixups and put the branch on top of the latest `master`. Rebase the branch. Do not merge `master` into it.

In these commands, `origin` is this repository. If you work from a fork, add this repository as the remote `upstream`. Then use `upstream` in the first two commands.

```bash
git fetch origin
git rebase -i --autosquash origin/master
git push -f
```

If you use the "Update branch" button on the pull request, select "Update with rebase". The other option adds a merge commit.

The push removes the approval. Wait until CI passes, then ask for the approval again.

## Merge

After the approval, a maintainer merges the pull request.

## Changelog and releases

`CHANGELOG.md` uses the format of [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). It is for the users of pot. Changes that have no effect on them, such as CI or refactors, do not need an entry.

In your pull request, add the entry below `## [Unreleased]`, under the heading for its type: `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed` or `Security`. If the heading is not there, add it. Do not change the version.

```markdown
## [Unreleased]

### Fixed
- `--cached` shows the correct number of reviews (#123)
```

A maintainer makes the release:

1. In `CHANGELOG.md`, change `## [Unreleased]` to the new version and the date, for example `## [3.5.0] - 2027-01-15`. Then add an empty `## [Unreleased]` above it.
2. Set the same version in `package.json`. Obey [Semantic Versioning](https://semver.org/spec/v2.0.0.html): a correction increases the patch number, a new feature the minor number, and a breaking change the major number.
3. Merge these changes through a pull request.
4. Push the tag, for example `v3.5.0`, from the updated `master`. The tag starts the release workflow.
