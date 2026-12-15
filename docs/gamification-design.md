# Rewarding gap-filling: design, 15 December 2026

Pathways already has a gap board, good first gaps, a contributor guide, weighted
review votes, roles, a leaderboard and contributor credit on pathway pages. This pass
makes those rewards credible to researchers and hard to game, and adds a few things
that make progress visible.

## What the research and the personas ask for

- Credit matters more than points. Curators value ORCID-linked, citable credit
  (APICURON). Leaderboards help only when they reward accepted, correct work
  ([personas.md](personas.md), "What the research says").
- P3 (biocurator): "I'd rather have ten good submissions a month than a thousand
  votes." She dislikes gamification that rewards volume.
- UC-18 (contribution record) was Partial: the leaderboard paid 1 point per review,
  however the review turned out, and there was no exportable record.
- APICURON describes curation as events (entity, activity, agent, timestamp), each
  activity with a score. It separates **badges** (absolute counts, not competitive)
  from **medals** (rank within a time window).

## Principles

1. **Points come only from outcomes.** Nothing earns points when it is filed. A
   contribution earns points once it is accepted, and loses them if a curator reverts it.
2. **Harder gaps are worth more.** Naming the enzyme for an orphan reaction is a real
   finding. Adding a citation to a reaction whose enzyme is already known is useful but
   small.
3. **Reviews earn points only when they hold up.** A review counts when its vote matches
   the final outcome. A vote for something later reverted stops counting, and a vote
   against it starts counting. This makes rubber-stamp rings unprofitable: one curator
   revert takes the points from the contributor and from everyone who approved.
4. **Nothing is stored.** Points, ranks and milestones are computed from the curation
   record each time, so a revert, a ban or a fixed bug corrects every number at once.
5. **No streaks, no daily rewards.** They reward showing up, not being right, and
   researchers work in bursts around their own papers.
6. **Plain language, no cartoons.** Milestones read like lines on a CV ("Assigned an
   enzyme to an orphan reaction"), each with its criterion and the date it was earned.

## Point values

| Activity | Points | When it counts |
| --- | ---: | --- |
| Enzyme assigned to an orphan reaction | 20 | contribution accepted, not reverted |
| Chemistry mapped (Rhea or EC) | 10 | contribution accepted, not reverted |
| Dead-end metabolite explained | 10 | contribution accepted, not reverted |
| Citation added to a reaction | 5 | contribution accepted, not reverted |
| Error reported and fixed | 10 | a curator resolved the report |
| Pathway summary written | 10 | a curator accepted the summary |
| Flag upheld | 5 | a curator agreed and removed the contribution |
| Review confirmed | 2 | your vote matched the final outcome |

Rejected, reverted and still-open work earns nothing. There is no penalty for a review
that didn't hold up, so people aren't scared off disagreeing; accuracy is shown instead.

## What changes on the site

- **Leaderboard**: time windows (last 30 days, this year, all time) so newcomers can
  place, a per-pathway board, and columns for accepted work and confirmed reviews. A
  "How points work" table sits under it.
- **Contributor page**: points by activity, review accuracy (confirmed out of decided),
  milestones with dates, and on your own page the open gaps in pathways you've already
  worked on. A credit record downloads as CSV or JSON (one row per event: entity,
  activity, agent ORCID, timestamp, points), in the shape APICURON uses.
- **Pathway page**: "Community progress": how many gaps contributors have closed here,
  how many remain, how many are good first gaps, with a link to the pathway's board.
- **Notifications** name the real points an acceptance earned.

## Milestones

| Milestone | Criterion |
| --- | --- |
| First contribution accepted | 1 accepted contribution |
| Enzyme finder | assigned an enzyme to an orphan reaction (shows the count) |
| Trusted reviewer | 3 accepted contributions; reviews now count double |
| Careful reviewer | 10 confirmed reviews with at least 80% accuracy |
| Pathway steward | 5 accepted contributions in one pathway (names the pathway) |
| Error spotter | 3 problem reports resolved |
| Summary author | a pathway summary accepted |

"Trusted reviewer" is the existing vote-weight rule, now shown, so the milestone is a
real privilege rather than decoration.

## Left out on purpose

- Streaks, daily goals, XP levels, avatars, sounds.
- Points for filing, voting or flagging on their own.
- Ranking curators against each other on moderation work (it would push them to act
  faster rather than better).
- Medals for top-N in a window. With only a few contributors these would be noise;
  revisit once there are dozens.
