# The production branch

- The `production` branch must exist: without it `promote.yml` fails and creates none (`docs/decisions/0026-auto-promote.md`). Create it once with `git fetch origin && git push origin refs/remotes/origin/main:refs/heads/production`. Then `git ls-remote origin refs/heads/production` must print one line: the sha that `git rev-parse refs/remotes/origin/main` prints, a tab and `refs/heads/production`.
