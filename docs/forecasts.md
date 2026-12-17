# Forecast game

A game played on the predictions (`docs/predictions.md`). A signed-in player stakes **game
points** on whether curators will accept a prediction as the answer to its gap. Code:
`web/src/lib/forecasts.ts`, page `/forecasts`, controls on each prediction (`/predictions` and
reaction pages), migration `024_forecast.sql`, tests `web/test/forecasts.test.ts`.

## What it is not

- Game points are not contributor credit (`docs/gamification-design.md`). They never appear on
  the credit leaderboard, the credit record or the contributor's points.
- Nothing here is evidence, changes a trust level, closes a gap or reaches the upstream gate.
- A forecast is not a vote. Having one bars you from deciding the gap (below).

## Rules

- Everyone starts with 100 game points. A forecast stakes 1–20, one per prediction, at most 30
  new forecasts per day. Stakes on open forecasts are held back from what you can stake.
- Playable predictions: `citation` and `enzyme` ones on a reaction (an enzyme prediction needs a
  gene id). `missing_step` suggests a reaction, which no submission kind names, so it can't be
  settled and isn't offered.
- **Right**: a submission naming the same gene (enzyme) or PMID (citation) for the same reaction
  is accepted.
- **Wrong**: such a submission is rejected or reverted by someone else's decision, or a different
  submission on the same gap is accepted. Right beats wrong if both happen.
- **Void** (stake returned): the gap is dismissed as not a gap, or the prediction is no longer in
  the table after a sync, with nothing settled.
- The outcome is never stored. It is computed from `submission` each read, like credit, so a
  revert re-settles everything.

## Keeping it honest

- **No forecasting with the outcome in view**: forecasting closes on a gap once any submission
  naming the prediction exists, or any submission on the gap is open or accepted.
- **No sinking your own bet**: your own rejected submission doesn't settle your own forecast.
- **No deciding where you have a stake**: anyone with a forecast on a gap can't vote on, accept,
  reject, revert or resolve a flag on submissions to that gap (`assertNoStake` in curation.ts).
- **No free money from the obvious side**: odds come from the method's benchmark. The method's
  first guess for a gap gets its `top_hit_rate`, ranks 2–3 share `hit_rate − top_hit_rate`,
  anything lower gets the floor; clamped to 5–90%. A winning "right" pays
  `stake × (1 − p) / p`, a winning "wrong" pays `stake × p / (1 − p)` (at least 1). The chance is
  stored on the forecast when it is made.
- **Stable key**: predictions are rebuilt on every sync, so a forecast copies the prediction's
  natural key (method, gap type, reaction, molecule, compartment, value) rather than its id, and
  keeps plain-text ids without foreign keys so a Human-GEM upgrade can't delete history.

## Known limits

- The odds are conditional on curators settling the question, and people mostly file the
  predictions they believe, so backing "right" is a little easier than the odds say. Watch the
  board once testers play; if it's lopsided, scale the odds or count only settled forecasts.
- With few players most predictions have no forecasts; the game is against the method, not
  against other players, so it works with one.
