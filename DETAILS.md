# What each column means, and when the numbers are posted

Each week has one table, as `2026/week-16.csv` and, with the same rows, `2026/week-16.json`. One row is one game.

| Column | What it is |
| --- | --- |
| `home`, `away` | The two clubs |
| `kickoff` | Kickoff, in UTC |
| `predicted_home_margin` | The newest number: points the Model has the home club winning by. `3.5` is the home club by 3.5; `-3.5` is the visitors by 3.5 |
| `tuesday`, `thursday`, `saturday` | What that number was at that day's read. Blank if the game had kicked off, or if no read was made that day |
| `close` | What it was at the read before kickoff, from 75 minutes before it |
| `built_at` | When the Model made that number, in UTC |
| `home_score`, `away_score` | The final score, blank until the game is final |
| `error` | Points between the prediction and the result |
| `straight_up` | Did the Model have the winner? `right`, `wrong`, `tie` (the game was tied) or `no pick` (the Model had it even) |
| `note` | Anything to know about the row, such as why a game has no number |

The four earlier numbers are each filled in once and never changed.

`2026/week-16-tracker.csv` and `2026/week-16-tracker.txt` hold the same predictions to one decimal, in the layout
[ThePredictionTracker](https://www.thepredictiontracker.com) uses. They stop at the week's first kickoff.

## When the numbers are posted

- Tuesday at 1:37 PM Pacific, Thursday at 11:07 AM and Saturday at 9:37 AM.
- Once more for each kickoff time, from 75 minutes before it. A game day also has a read at 8:07 AM, in case that last one is
  missed.
- Final scores go in at any of these, and the rest of last week's on Tuesday at 6:07 AM.

GitHub can start a run late, so this repository's job comes twice an hour and makes the read that is owed. `last-read.json`
says which read was made last, when, and when the next one is due.

## How to check that a number came before kickoff

Open a week's file, choose History, and compare each commit's time with the game's `kickoff`. This repository's own job makes
every commit to a week's files but one, and the Actions tab shows each run for 90 days. The one: on December 24, 2026, Week 16's
first `tuesday` and `thursday` numbers were copied from the files the job had posted on those days.

- From ten minutes before a game's kickoff its number here never changes. The last one posted is the one scored.
- The site can update after the last read here, so a number scored here can differ a little from the site's.
- A number that got here too late says "posted after kickoff" in its note and isn't counted in Results. "Picked the winner"
  also leaves out a tied game, and one the Model had even.

## Where the record starts

The record starts at Week 16 of the 2026 season. The earlier weeks were here until December 24, 2026, posted after their games
were played, and are in this repository's history.
