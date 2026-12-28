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

This action takes the files your workflow built, sends them to your [Freshboot](https://github.com/Freshboot/Freshboot) server and puts a link on the pull request. Click it and you get clean Windows, Linux or Android machines in your browser with the app installed. It can also open the machines right away and fail the job if the app doesn't open.

You need a Freshboot server, 0.1.0 or newer. Both are pretty new so please tell us what breaks.

<br />

## Setup

1. Make an API key on your server under Settings, API keys. The member role is enough.
2. In your repo, save the server address as the variable `FRESHBOOT_URL` and the key as the secret `FRESHBOOT_TOKEN`.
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

You get one comment on the pull request with the link. When you push again it edits that comment, it doesn't spam a new one.

This only works for branches in your own repo. For [pull requests from forks](#pull-requests-from-forks) you need a second workflow.

<br />

## Modes

`mode: link` (the default) just adds the build and makes a link, nothing opens until somebody clicks it.

`mode: test` opens the machines right now, waits, and fails the job if the app doesn't open on one of them. The comment and job summary show a table with every system, what happened and links to screenshots.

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

Files need to be in the workspace or in `runner.temp`. Every system gets whichever file fits it, and the job fails if a system has none.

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

Normally you have to sign in to your server to use the link, so only your people can. Screenshot and test links always need that.

If you set `anyone: true`, anybody with the link can use it. On a public repo that's everyone who can see the pull request, the job summary or the log. They get machines on your server running your build, those count against the limits of whoever's key it is, and only 5 run at once per link (more if you ask for more systems). The machines can't get to your server or private network, but they can use your internet, so think about `network: off`.

An admin also has to turn on People without an account and New machines for anyone, under Settings, Server.

<br />

## Old Builds

The server only keeps the newest build of each pull request, and deletes it 14 days after the last push. Links to deleted builds stop working. Admins can change the number of days under Settings, Limits. You don't need a GitHub App or webhook.

<br />

## Reaching Your Server

The runner has to be able to reach your server. If it can't, the job says `Can't reach the Freshboot server` and why. Pick one of these:

Public address. Put Freshboot behind a reverse proxy with HTTPS. Easiest one, and the link works from anywhere.

Runner in your network. Use `runs-on: self-hosted`. On a public repo don't ever let a self hosted runner run `pull_request` jobs, anyone can send code to them. The [second workflow for forks](#pull-requests-from-forks) doesn't run anything from the pull request so that one is safe.

Tailscale. Connect the job to your network first with [Tailscale's action](https://github.com/tailscale/github-action):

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

Then only people on your network can open the link.

Set your server's public address under Settings, Server, the links in the comment use it.

If you made your own certificate, set `NODE_EXTRA_CA_CERTS` on the step to the certificate file.

<br />

## Pull Requests From Forks

A pull request from a fork doesn't get secrets, so it can't send anything to your server. That's on purpose, it's running code some stranger wrote.

Don't fix that with `pull_request_target` and checking out the pull request. That event has your secrets and a token that can write to your repo, and building runs whatever the pull request put in its scripts, packages and settings. They could take everything.

Use two workflows instead. The first one builds with no permissions and saves the files. The second runs from your default branch after that, has the secret, and just moves the files to your server.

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

Why this is safe:

- The second workflow never checks out anything and doesn't run anything from the files. Keep it like that.
- App name and systems are written in your workflow, not read from the files.
- PR number, branch, commit and author come from GitHub, not the artifact. The action finds the pull request itself and does nothing if there's already a newer commit.
- The files do run on your machines, but those can't reach your server or network. Anyone who can open a pull request can make your server run them, within the limits of the key's account.

<br />

## Other CI

The `freshboot` command line tool does the same thing in any CI. Your server has it at `/downloads` for Linux, macOS and Windows, so the version always matches. It reads `FRESHBOOT_URL` and `FRESHBOOT_TOKEN`, only exits with 0 if every machine opened the app, and writes JUnit results. With `--repo` and `--pull-request` only the newest build of each merge request is kept.

GitLab CI, put `FRESHBOOT_URL` and `FRESHBOOT_TOKEN` in as masked variables. Merge requests from forks don't get protected variables.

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

Forgejo Actions, if you built a `dist` folder earlier in the job:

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

Jenkins multibranch pipeline, save the key as a secret text credential:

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

On Windows runners download `freshboot-windows-amd64.exe`, on Mac `freshboot-darwin-arm64`. If you just want a link and no test, add the build with `freshboot push dist/app.deb --json` and pass its id to `freshboot share <id> --on debian-13`.

<br />

## Development

Run `npm ci`, then `npm run type-check`, `npm test` and `npm run build`. `dist/` is committed because GitHub runs it as is, CI checks it matches `src/`.

<br />

## Support

See [SUPPORT.md](https://github.com/Freshboot/.github/blob/main/SUPPORT.md). Security problems go to us privately, see [SECURITY.md](https://github.com/Freshboot/.github/blob/main/SECURITY.md).

<br />

## License

Apache 2.0, see [LICENSE](LICENSE).
