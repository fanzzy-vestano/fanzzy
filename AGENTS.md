# Production releases

The user requires the latest admin interface, refund history, and approved-return
tracking and COD UPI/bank fields to be preserved in every release.

- Before preparing a release, read `https://fanzzy.in/_release.json` and inspect the
  deployed source commit. Start from that source or a descendant that includes it.
- The minimum approved application source is
  `f8476f0a0016d766c2ec5e1677ec9892d9e19b47`. `main` contains deployment controls;
  it is not the application release base. Do not substitute `master`, `main`, or
  an older release branch merely because it is configured as a default branch.
- Run `.github/scripts/check-release-base.mjs` with `RELEASE_SHA` set to the exact
  candidate before pushing a release pin or deploying an API Worker. The check
  must pass against the live source and the minimum approved source.
- If the live source cannot be verified or the candidate fails the check, stop
  deployment. Resolve ancestry by incorporating the latest approved source.
- A rollback, unrelated base, lowering the approved baseline, or removing this
  guard requires the user's explicit approval for that specific change. Never
  silently change bases to resolve a build failure.
- Check the candidate diff for unexpected admin changes, run release checks,
  deploy the exact checked revision, then verify live release metadata and UI.

Updating deployment safeguards does not itself authorize a new application deploy.
