# Tutorial: "your word is back"

Status: draft for Radek's OK. Nothing built. Base: `origin/main`, in a new worktree.

## Why

The in-app tutorial ends by telling people their word comes back in videos. Then it mostly doesn't.
Of 16 buyers (2026-11-18 to 12-27), 12 saved a word on day 0 and 2 met one of their own words again
that day (2 of 8 savers on 1.9.8+). Median active time was about 4 minutes.

## Decided by Radek

- Cut the map step.
- Add a "your word is back" step to the existing tutorial. No second walkthrough.

## The tutorial after the change

| Step | What happens | |
|---|---|---|
| `blank` | Fill the blue gap | same |
| `save` | Tap the glowing word, save it | word choice changes |
| `words` | "Saved!" Tap Words | same |
| `wordsHere` | "Your words live here" | same |
| `wordsTrain` | "It comes back in your videos" | button: "Show me" |
| `map` | "This is your trip" | removed |
| `back` | The feed opens another video just before their word, as the green gap | new |

Copy for `back` (draft):

- Before: **"Here's your word again"** / "New video, same word. Type what you hear."
- Right: **"You caught it!"** / "Two more like that and it's learned."
- Wrong: **"Not quite, no worries"** / "It'll come back in another video."

## How it works

1. **Word choice** (`FeedTour.targetIn`): prefer a word of 4+ letters, not among the most common ones,
   that is clearly spoken in another feed video. Checked on all 551 clips: every clip has one, with a
   median of 19 words that are said in 4+ other clips. If the current line has none, wait for the next
   line. Keep today's rule as the fallback, so the tutorial never stalls.
2. **Which word returns:** the one they actually saved, even if it isn't the glowing one. If they
   saved several, the latest one that has a landing.
3. **Make it due:** reuse `makeDueNow` (`onboarding/walkthrough.ts`). A fresh save is otherwise due
   only after a minute, and people leave Words sooner than that.
4. **Land on it:** `pickReviewTarget`, excluding the video it was saved from, then
   `requestReviewTarget`, and Shell switches to the feed. The video opens just before the word, and
   nothing is blanked ahead of it. `FeedScreen` ignores the landing's word while a tutorial runs, so
   the `back` step must pass it as `focusWord`.
5. **Reminder:** after a right answer and its celebration, the tutorial ends and the reminder card may
   open straight away, skipping the "2 videos after the tour" wait. In every other case the wait stays.
   The other cards keep their pacing.

## When it doesn't go to plan

- No other video says their word: skip `back`, end the tutorial after Words as today.
- They swipe past the video: the tutorial ends. The word stays due and returns normally.
- They press Skip: ends at once, as today.
- They leave the Words tab early: today's rule (back to `words`) stays.
- App killed during `back`: the tutorial counts as done on the next launch.
- Phone updated while stored on `map`: already read as `words`.

## Not changing

Onboarding, paywall, blue blanks, word card, trip map itself, feedback and widget cards.

## Approaches considered

- **Add the step to the existing tutorial (picked).** Smallest change, reuses the review landing.
- **A separate three-word guided session.** Dropped: repeats the tutorial we have.
- **Only make the feed bring saved words back sooner.** No new step, but nobody points it out, and it
  can still arrive after people have left.

## Checks

- Unit tests: word choice prefers returning words and falls back; the landing is never the source video;
  no landing ends the tutorial; stored `map` and `back` load correctly.
- Mobile typecheck and the full test suite.
- On Radek's phone: right, wrong, swipe away, Skip, own word, killed mid-step.

## Did it work

- Early: share of day-0 savers who answer one of their own words that day (2 of 8 on 1.9.8+).
- Real goal: share of buyers who open Loro on a later day (4 of 15).
- `tour_step` gains `back`. A new event records why it was skipped, when it was.
- With about 16 buyers in 6 weeks, the first number will move long before the second can be trusted.
