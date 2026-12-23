# NFL red-zone table
Carries and targets inside the 20 and inside the 5, per player and week, counted from [nflverse](https://github.com/nflverse/nflverse-data)'s public play-by-play (CC BY 4.0).

- `redzone_<season>.csv`: one row per player and week with a red-zone carry or target, and one per team and week (GSIS ID empty) with the team's totals.
  RZ: 20-yard line or closer. I5: 5-yard line or closer. Regular season only. Without two-point tries and kneel-downs; scrambles count as carries.
- `status.json`: season, last week, number of rows, and when the table last changed.

The job (`.github/workflows/redzone.yml`) runs Tuesday and Thursday at 10:17 UTC and counts the whole season again. To run it by hand: Actions → Red-zone table → Run workflow.
A download that looks wrong (a column missing, a week gone, more than 10% of the rows gone) stops the run and the old table stays.

GitHub switches off scheduled jobs in public repositories that go quiet for 60 days: check the Actions page every August.

On a computer with Node 22 or newer: `node redzone.js`, and `node test/run.js` for the tests.
