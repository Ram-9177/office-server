#!/usr/bin/env sh
# The push guard (the team's branch rule, 21 November 2026).
#
# Only three kinds of branch stay: main, development and release/x.y.z.
# Nobody pushes straight to them: they change only through a pull request.
# This script refuses a push that would change or delete one of them.
# Creating one is allowed: it happens once in step 0.1, and when a release branch is cut.
#
# Git runs it before every push, through .husky/pre-push, and gives it one line
# for each branch on the way out:
#   <local ref> <local commit> <remote ref> <remote commit>
# The remote commit is all zeros when the branch does not exist on GitHub yet.

refused=0

while read -r _local_ref _local_sha remote_ref remote_sha; do
  case "$remote_ref" in
    refs/heads/main | refs/heads/development | refs/heads/release/*) ;;
    *) continue ;;
  esac

  case "$remote_sha" in
    *[!0]*) ;;        # the branch exists on GitHub: this push would change or delete it
    *) continue ;;    # all zeros: the branch is being created
  esac

  branch=${remote_ref#refs/heads/}
  {
    echo ""
    echo "Push refused: '$branch' is one of the branches that stay (main, development, release/x.y.z)."
    echo "Nobody pushes straight to them. Put the work on a feat/ branch and open a pull request."
    echo "This is the team's branch rule. Do not go round it with --no-verify."
    echo ""
  } >&2
  refused=1
done

exit "$refused"
