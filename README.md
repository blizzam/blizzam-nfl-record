# Blizzam NFL record

The Blizzam NFL Model's predicted home margin for every NFL game of the 2026 season, committed here before kickoff and
graded after. The Model is on [blizzam.com](https://blizzam.com), and
[How the Model works](https://blizzam.com/help#model) says what goes into it.

For information, not betting advice.

## How to read a file

Each week has one table, as `2026/week-16.csv` and, with the same rows, `2026/week-16.json`. One row is one game.

| Column | What it is |
| --- | --- |
| `home`, `away` | The two clubs |
| `kickoff` | Kickoff, in UTC |
| `predicted_home_margin` | Points the Model has the home club winning by. `3.5` is the home club by 3.5; `-3.5` is the visitors by 3.5 |
| `built_at` | When the Model made that number, in UTC |
| `home_score`, `away_score` | The final score, blank until the game is final |
| `error` | Points between the prediction and the result |
| `straight_up` | Did the Model have the winner? `right`, `wrong`, `tie` (the game was tied) or `no pick` (the Model had it even) |
| `note` | Anything to know about the row, such as why a game has no number |

`2026/week-16-tracker.csv` and `2026/week-16-tracker.txt` hold the same predictions to one decimal, in the layout
[ThePredictionTracker](https://www.thepredictiontracker.com) uses. They stop at the week's first kickoff.

## How to check that a number came before kickoff

Open a week's file, choose History, and compare each commit's time with the game's `kickoff`. This repo's own job makes
every commit to a week's files from Week 16 on, and the Actions tab shows each run for 90 days.

- Numbers are read on Tuesday afternoon, on Wednesday morning, three times on Thursday, and twice before the first kickoff
  on Saturday and on Sunday. A number can move until its game is near.
- GitHub can start a run hours late, so the job comes twice an hour and makes the read that is owed. `last-read.json` says
  which read was made last, when, and when the next one is due.
- From ten minutes before a game's kickoff its number here never changes. The last one posted is the one graded.
- The site can update after the last run here, so a graded number can differ a little from the site's.
- A number that got here too late says "posted after kickoff" in its note.

**Weeks 1-15 are not timestamped.** They were posted together in December 2026 from the site's stored builds, and their
rows say so. The before-kickoff proof starts with Week 16.

- Week 1 has no Model numbers: none from before kickoff was kept.
- Weeks 2-12 come from an earlier version of the Model, which started from the betting market's line and adjusted it. From
  Week 13 the Model makes its own number.

## Licence and credit

The Model's numbers are free to use under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Credit "Blizzam".

Results: [nflverse](https://nflverse.com), CC BY 4.0.
