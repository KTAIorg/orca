# Upstream sync policy

This repository is a true fork of Orca, not a disconnected snapshot. Keep upstream history and make KT changes explicit, reviewable, and repeatable.

## Remotes and roles

- Canonical upstream: `https://github.com/stablyai/orca.git`.
- `upstream` is the read-only source of official Orca branches and release tags. Never push KT changes to it.
- `origin` is the KT fork remote. It receives KT integration branches, reviewed changes, and KT release artifacts.
- Fetch upstream refs and tags explicitly; do not treat a fork branch as evidence of upstream state.

## Branch model

- `origin/main` is the KT integration baseline.
- `upstream/main` and upstream release tags are official inputs, not KT deployment branches.
- Develop KT changes on focused feature branches based on the current KT integration baseline.
- Sync through a dedicated branch and merge upstream history. Do not rebase published KT history onto upstream and do not squash away the upstream ancestry.
- Resolve, test, and review the sync before promoting it through the normal KT release process.

## KT customization whitelist

KT-owned changes are limited to:

1. KT Identity authentication and account-provider integration.
2. Wallet and NewAPI integration boundaries.
3. KT branding and product identity.
4. KT CI, release, and deployment configuration.

Keep each customization behind the existing provider or configuration boundary. Changes outside this list should first be proposed upstream. Do not add parallel account, routing, or deployment architectures in the fork.

## Sync cadence

- Review every stable upstream release tag for inclusion.
- Track upstream security fixes immediately rather than waiting for the next routine sync.
- Perform a catch-up sync at least monthly when no release-tag sync has occurred.
- Record the upstream tag or commit used for each sync in the sync change description.

## Conflict policy

- Preserve current upstream architecture and behavior by default; retain only intentional whitelisted KT behavior.
- Resolve semantically. Never choose an entire side merely to remove conflict markers.
- Honor upstream deletions unless a reviewed KT requirement explicitly restores the module.
- Keep KT credentials isolated from Orca Cloud endpoints and preserve official Orca account behavior.
- Do not hide unrelated upstream changes inside KT feature work, and do not change version numbers during conflict resolution.

## Verification

Use the repository-required Node and package-manager versions. At minimum:

1. Reinstall from the merged lockfile when dependency inputs changed.
2. Run every existing test covering the conflicted or changed behavior, including KT Identity and official Orca account tests.
3. Run focused `oxlint` and `oxfmt` checks on changed files with `ORCA_BACKGROUND_LAUNCH=1` for test and app execution.
4. Run the repository's final changed-file gate before review or promotion.
5. Leave a clear record of unresolved review findings, skipped checks, and remaining merge state.

A sync is not complete while conflicts remain, required tests are red, or verification was performed only on a partial working tree.
