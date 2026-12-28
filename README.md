<div align="center">

<img src="https://raw.githubusercontent.com/Freshboot/Freshboot/main/public/icon.svg" width="120" height="120" alt="Freshboot Logo" />

<h1>Freshboot Action</h1>

<p>Try every pull request on brand new computers and phones, on your own server</p>

<p>
  <a href="https://github.com/Freshboot/Action/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Freshboot/Action/ci.yml?branch=main&style=flat&label=CI&labelColor=1a1a1a" /></a>
  <img alt="Stars" src="https://img.shields.io/github/stars/Freshboot/Action?style=flat&label=Stars&color=3574f0&labelColor=1a1a1a" />
  <img alt="License" src="https://img.shields.io/github/license/Freshboot/Action?style=flat&label=License&color=3574f0&labelColor=1a1a1a" />
</p>

</div>

<br />

## Overview

Sends the files your workflow built to your [Freshboot](https://github.com/Freshboot/Freshboot) server and puts a link on the pull request. The link opens clean Windows, Linux or Android machines with the app installed. In test mode the job also fails if the app doesn't open.

Needs a Freshboot server, 0.1.0 or newer.

<br />

## Setup

1. Make an API key with the member role under Settings, API keys.
2. In your repo, set the variable `FRESHBOOT_URL` to the server address and the secret `FRESHBOOT_TOKEN` to the key.
3. Add the step after your build:

```yaml
name: Pull request

on:
  pull_request:

permissions: {}

jobs:
  freshboot:
    runs-on: ubuntu-24.04
    permissions:
      contents: read
      pull-requests: write # to write the comment
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false

      - run: make dist

      - uses: Freshboot/Action@v1
        with:
          url: ${{ vars.FRESHBOOT_URL }}
          token: ${{ secrets.FRESHBOOT_TOKEN }}
          files: dist/*.exe, dist/*.deb
          systems: windows-11, debian-13
```

The pull request gets one comment with the link, and new pushes update it.

This only works for branches in your own repo, [forks](#pull-requests-from-forks) need a second workflow.

<br />

## Modes

`mode: link` is the default. It adds the build and makes a link, nothing opens until it's clicked.

`mode: test` opens the machines right away and fails the job if the app doesn't open. The comment and job summary show the result of each system with screenshots.

```yaml
- uses: Freshboot/Action@v1
  with:
    url: ${{ vars.FRESHBOOT_URL }}
    token: ${{ secrets.FRESHBOOT_TOKEN }}
    files: dist/*.deb
    systems: debian-13, ubuntu-26.04
    mode: test
    record: true
    keep: 30 # leave the machines open for 30 minutes to look at them
```

<br />

## Inputs

| Input          | Default             | What                                                                                             |
| -------------- | ------------------- | ------------------------------------------------------------------------------------------------ |
| `url`          |                     | Address of your server                                                                           |
| `token`        |                     | API key of your server                                                                           |
| `files`        |                     | Files of the build, as paths or patterns, separated by commas or lines                           |
| `systems`      |                     | 1 to 10 system ids, like `windows-11, debian-13`. The server lists them under Systems            |
| `mode`         | `link`              | `link` or `test`                                                                                 |
| `app`          | name of the repo    | Name of the app on the server                                                                    |
| `version`      | from the run        | Version of the build. Empty gives `pr12-abc1234`, the tag, or the branch and commit              |
| `network`      | `internet`          | `internet`, or `off` for machines without any network                                            |
| `record`       | `false`             | Record the screens of a test                                                                     |
| `keep`         | `60` link, `0` test | Minutes. In link mode how long a machine lives, in test mode how long it stays open after        |
| `timeout`      | `20`                | Minutes a test may take                                                                          |
| `comment`      | `on`                | `on` or `off`, the comment on the pull request                                                   |
| `anyone`       | `false`             | Let people without an account open the link, see [Who can open the link](#who-can-open-the-link) |
| `link-days`    | `14`                | Days the link works. The server may allow fewer                                                  |
| `github-token` | the job's token     | Only for the comment. It needs `pull-requests: write`                                            |

Files must be in the workspace or `runner.temp`. Each system takes the file that fits it, and the job fails if one has none.

## Outputs

| Output      | What                                                                                 |
| ----------- | ------------------------------------------------------------------------------------ |
| `share-url` | Link that opens clean machines with the build                                        |
| `test-url`  | Page of the test, only in test mode                                                  |
| `build-id`  | Id of the build on the server                                                        |
| `outcome`   | `opened` when all went well, else what went wrong, like `not_opened`. Test mode only |
| `results`   | JSON per system with `outcome`, `message` and `screenshots`. Test mode only          |

<br />

## Who Can Open the Link

By default you need to sign in to your server. Screenshot and test links always need that.

With `anyone: true` anybody with the link can use it, which on a public repo means everyone who can read the pull request. Their machines run your build on your server, count against the key's account, and at most 5 run at once per link (more if you list more systems). They can't reach your server or private network but they can use your internet, see `network: off`.

An admin has to turn on People without an account and New machines for anyone under Settings, Server.

<br />

## Old Builds

Only the newest build of each pull request is kept, and it's deleted 14 days after the last push (change it under Settings, Limits). No GitHub App or webhook needed.

<br />

## Reaching Your Server

The runner has to reach your server, otherwise the job says `Can't reach the Freshboot server` and why. Options:

Public address: put Freshboot behind a reverse proxy with HTTPS. Easiest, and links work from anywhere.

Self hosted runner: `runs-on: self-hosted`. Never run `pull_request` jobs on one in a public repo, anyone can send code to it. The [fork workflow](#pull-requests-from-forks) is safe since it runs nothing from the pull request.

Tailscale: connect first with [Tailscale's action](https://github.com/tailscale/github-action):

```yaml
- uses: tailscale/github-action@v4
  with:
    oauth-client-id: ${{ secrets.TS_OAUTH_CLIENT_ID }}
    oauth-secret: ${{ secrets.TS_OAUTH_SECRET }}
    tags: tag:ci
    ping: freshboot.your-tailnet.ts.net

- uses: Freshboot/Action@v1
  with:
    url: https://freshboot.your-tailnet.ts.net
    token: ${{ secrets.FRESHBOOT_TOKEN }}
    files: dist/*.deb
    systems: debian-13
```

Links then only work for people on your network.

Set the server's public address under Settings, Server so the links in comments are right. For a self signed certificate set `NODE_EXTRA_CA_CERTS` on the step to the certificate file.

<br />

## Pull Requests From Forks

Fork pull requests don't get secrets, so they can't send anything to your server.

Don't work around it with `pull_request_target` and a checkout of the pull request. That gives a stranger's code your secrets and write access to your repo.

Use two workflows: one builds with no permissions, the other runs from your default branch with the secret and only uploads the files.

`.github/workflows/build.yml`:

<!-- examples/fork-build.yml -->

```yaml
# Builds every pull request, also from forks. It has no secrets and no rights.
name: Build

on:
  pull_request:

permissions: {}

jobs:
  build:
    runs-on: ubuntu-24.04
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false

      # Your build. It runs the code of the pull request.
      - run: make dist

      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: build
          path: dist/
          if-no-files-found: error
```

`.github/workflows/freshboot.yml`:

<!-- examples/fork-freshboot.yml -->

```yaml
# Takes the files the Build workflow made and puts a link on the pull request.
# It has the secret, so it never checks out or runs anything of the pull request.
name: Freshboot

# It runs from the default branch, so a pull request can't change it.
on: # zizmor: ignore[dangerous-triggers] nothing from the run is executed
  workflow_run:
    workflows: [Build]
    types: [completed]

permissions: {}

# A newer push of the same pull request stops the run for the older one.
concurrency:
  group: freshboot-${{ github.event.workflow_run.head_repository.full_name }}-${{ github.event.workflow_run.head_branch }}
  cancel-in-progress: true

jobs:
  open:
    if: github.event.workflow_run.event == 'pull_request' && github.event.workflow_run.conclusion == 'success'
    runs-on: ubuntu-24.04
    permissions:
      actions: read # to take the files of the other run
      pull-requests: write # to write the comment
    steps:
      # Outside the workspace, the files are only data here.
      - uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2
        with:
          name: build
          path: ${{ runner.temp }}/build
          run-id: ${{ github.event.workflow_run.id }}
          github-token: ${{ github.token }}

      - uses: Freshboot/Action@v1 # zizmor: ignore[unpinned-uses] or pin a commit
        with:
          url: ${{ vars.FRESHBOOT_URL }}
          token: ${{ secrets.FRESHBOOT_TOKEN }}
          files: |
            ${{ runner.temp }}/build/*.exe
            ${{ runner.temp }}/build/*.deb
          # Write the name here. Without it the repository's name is used.
          app: my-app
          systems: windows-11, debian-13
```

Why it's safe:

- The second workflow has no checkout and runs nothing from the files. Keep it that way.
- App name and systems come from your workflow, not the files.
- PR number, branch, commit and author come from GitHub. The action finds the pull request itself and skips it if there's a newer commit.
- The files do run on your machines, which can't reach your server or network. Anyone who can open a pull request can make your server run them, within the key's limits.

<br />

## Other CI

The `freshboot` CLI does the same from any CI. Download it from your server at `/downloads` so the version matches. It reads `FRESHBOOT_URL` and `FRESHBOOT_TOKEN`, exits 0 only if every machine opened the app, and writes JUnit results. `--repo` and `--pull-request` keep only the newest build per merge request.

GitLab CI, with `FRESHBOOT_URL` and `FRESHBOOT_TOKEN` as masked variables (fork merge requests don't get protected ones):

```yaml
freshboot:
  image: debian:13
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  before_script:
    - apt-get update && apt-get install -y curl ca-certificates
    - curl -fsSL "$FRESHBOOT_URL/downloads/freshboot-linux-amd64" -o /usr/local/bin/freshboot
    - chmod +x /usr/local/bin/freshboot
  script:
    - >
      freshboot test dist/app.deb --on debian-13,ubuntu-26.04 --wait --close --junit freshboot.xml
      --repo "$CI_PROJECT_PATH" --pull-request "$CI_MERGE_REQUEST_IID"
      --branch "$CI_MERGE_REQUEST_SOURCE_BRANCH_NAME" --commit "$CI_COMMIT_SHA"
      --back-link "$CI_MERGE_REQUEST_PROJECT_URL/-/merge_requests/$CI_MERGE_REQUEST_IID"
  artifacts:
    when: always
    reports:
      junit: freshboot.xml
```

Forgejo Actions, with `dist` built earlier in the job:

```yaml
- name: Test on clean machines
  env:
    FRESHBOOT_URL: ${{ vars.FRESHBOOT_URL }}
    FRESHBOOT_TOKEN: ${{ secrets.FRESHBOOT_TOKEN }}
    NUMBER: ${{ github.event.pull_request.number }}
    REPO: ${{ github.repository }}
    COMMIT: ${{ github.event.pull_request.head.sha }}
  run: |
    curl -fsSL "$FRESHBOOT_URL/downloads/freshboot-linux-amd64" -o freshboot
    chmod +x freshboot
    ./freshboot test dist/app.deb --on debian-13 --wait --close \
      --repo "$REPO" --pull-request "$NUMBER" --commit "$COMMIT"
```

Jenkins multibranch pipeline, key saved as a secret text credential:

```groovy
pipeline {
  agent any
  environment {
    FRESHBOOT_URL = 'https://freshboot.example.com'
    FRESHBOOT_TOKEN = credentials('freshboot-token')
  }
  stages {
    stage('Build') {
      steps { sh 'make dist' }
    }
    stage('Freshboot') {
      when { changeRequest() }
      steps {
        sh '''
          curl -fsSL "$FRESHBOOT_URL/downloads/freshboot-linux-amd64" -o freshboot
          chmod +x freshboot
          ./freshboot test dist/app.deb --on debian-13 --wait --close --junit freshboot.xml \
            --repo "${JOB_NAME%/*}" --pull-request "$CHANGE_ID" --commit "$GIT_COMMIT"
        '''
      }
    }
  }
  post {
    always { junit allowEmptyResults: true, testResults: 'freshboot.xml' }
  }
}
```

Windows runners use `freshboot-windows-amd64.exe`, Macs `freshboot-darwin-arm64`. For just a link, run `freshboot push dist/app.deb --json` then `freshboot share <id> --on debian-13`.

<br />

## Development

`npm ci`, `npm run type-check`, `npm test`, `npm run build`. Commit `dist/`, CI checks it matches `src/`.

<br />

## Support

- [Support](https://github.com/Freshboot/.github/blob/main/SUPPORT.md)
- [Security reports](https://github.com/Freshboot/.github/blob/main/SECURITY.md)

<br />

## License

Apache License 2.0. See [LICENSE](LICENSE).
