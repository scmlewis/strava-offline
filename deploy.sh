#!/usr/bin/env bash
# Publish the production build to the gh-pages branch, which GitHub Pages serves
# at https://scmlewis.github.io/strava-offline/ . There is no Actions workflow.
#
# Usage: ./deploy.sh
#   1. refuses to run if tracked source files have uncommitted changes
#   2. builds dist/ (tsc + vite build, incl. PWA service worker)
#   3. replaces the gh-pages branch contents with dist/ and pushes it
set -euo pipefail

REPO="$(cd "$(dirname "$0")" && pwd)"
cd "$REPO"

if [ -n "$(git status --porcelain --untracked-files=no -- src public index.html vite.config.ts package.json)" ]; then
  echo "Uncommitted changes in source files. Commit them first." >&2
  exit 1
fi

SHA="$(git rev-parse --short HEAD)"

echo "== building $SHA =="
npm run build

echo "== publishing dist/ to origin/gh-pages =="
git fetch --quiet origin gh-pages
WT="$(mktemp -d)"
# Git (native Windows binary under Git Bash) needs a native path, not /tmp/...
if command -v cygpath >/dev/null 2>&1; then WT_NATIVE="$(cygpath -m "$WT")"; else WT_NATIVE="$WT"; fi
cleanup() {
  cd "$REPO"
  git worktree remove --force "$WT_NATIVE" 2>/dev/null || rm -rf "$WT"
  git worktree prune
}
trap cleanup EXIT

git worktree add --quiet --detach "$WT_NATIVE" origin/gh-pages
cd "$WT"
# Keep the branch's own .gitignore; replace everything else with the new build.
find . -mindepth 1 -maxdepth 1 ! -name .git ! -name .gitignore -exec rm -rf {} +
cp -r "$REPO/dist/." .
git add -A
if git diff --cached --quiet; then
  echo "gh-pages already matches this build; nothing to publish."
else
  git -c user.name="deploy" -c user.email="deploy@local" commit --quiet -m "deploy: publish $SHA"
  git push --quiet origin HEAD:gh-pages
  echo "pushed gh-pages for $SHA"
fi
echo "live: https://scmlewis.github.io/strava-offline/"
