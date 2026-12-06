#!/usr/bin/env bash
# Fork addition: opens (or comments) the issue named $TITLE when $PROBLEMS is not empty, closes it otherwise.
set -euo pipefail
existing=$(gh issue list -R "$GITHUB_REPOSITORY" --state open --search "\"$TITLE\" in:title" --json number,title \
  -q ".[] | select(.title == \"$TITLE\") | .number" | head -n1)
problems=$(printf '%s' "${PROBLEMS:-}" | sed '/^[[:space:]]*$/d')
if [ -n "$problems" ]; then
  body=$(printf 'Vérification automatique du %s (UTC) :\n\n%s\n\nCette issue se ferme toute seule quand tout est revenu à la normale.' "$(date -u '+%d/%m %H:%M')" "$problems")
  if [ -n "$existing" ]; then
    # Comment only when the list changed (no notification every 6 hours for the same problem).
    last=$(gh issue view "$existing" -R "$GITHUB_REPOSITORY" --json body,comments -q '[.body] + [.comments[].body] | last')
    if [[ "$last" != *"$problems"* ]]; then
      gh issue comment "$existing" -R "$GITHUB_REPOSITORY" --body "$body"
    fi
  else
    gh issue create -R "$GITHUB_REPOSITORY" --title "$TITLE" --body "$body"
  fi
elif [ -n "$existing" ]; then
  gh issue close "$existing" -R "$GITHUB_REPOSITORY" --comment "Tout est revenu à la normale."
fi
