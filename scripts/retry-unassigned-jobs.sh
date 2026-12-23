#!/usr/bin/env bash
set -euo pipefail

latest=$(gh api "repos/$GH_REPO/commits/$HEAD_BRANCH" --jq .sha)
if [ "$latest" != "$HEAD_SHA" ]; then
  echo "A newer commit is on $HEAD_BRANCH"
  exit 0
fi

jobs=$(gh api --paginate "repos/$GH_REPO/actions/runs/$RUN_ID/jobs?per_page=100" --jq '.jobs[] | select(.conclusion == "cancelled") | .id')
for job in $jobs; do
  messages=$(gh api "repos/$GH_REPO/check-runs/$job/annotations" --jq '.[].message')
  if [[ "$messages" == *"not acquired by Runner"* ]]; then
    echo "Job $job did not get a machine"
    if [ "${DRY_RUN:-}" != true ]; then
      gh run rerun "$RUN_ID" --failed
    fi
    exit 0
  fi
done
echo "Every job got a machine"
