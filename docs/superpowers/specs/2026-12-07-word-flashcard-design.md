# Word flashcard + "3 writes" made visible

2026-12-07 · Radek + Claude · branch `first-session-calm` (worktree `~/loro-calm`)

## Why

Two of the six day-0 feedback answers since 1.9.7 were 😕:

- "This app is extremely overwhelming, too many tutorials all at once" (fixed separately by the card pacer on this branch).
- "I don't understand how I'm going to learn."

The learning rule is simple: **a saved word is learned after you write it right 3 times in your videos** (about 1 min after saving, then 10 min, then the next day). But nothing shows it clearly. The road has three 9 px pips. The feed blank looks the same on the first time as on the third.

Words is also cluttered for what people do there. Tapping a word opens a card with **▶ Hear it in a video**, **Practise now** (a 3-exercise drill) and Remove. 11 of 210 store installs ever ran the drill, and one user ran 50 of the 90 sets.

Radek (2026-12-07): replace the hear-it and the 3 practice exercises with "just a flashcard where you tap the word and see the explanation on it, and it takes just a tap". Then make "how many times a user has to write it to learn it" noticeable, "for example a colour difference".

## Goals

1. Tapping a word in Words opens a flashcard: the word on the front, one tap flips it to the meaning.
2. Every saved word shows how far it is from learned (0, 1 or 2 of 3, or learned) with **the same colour and pips in Words and in the feed**.
3. The feed teaches the rule as it happens: when you write your word right, you see it move a step.

## Non-goals

- **Flipping the card does not count toward learning** (Radek picked "A: just a look"). Only writing it right in a video moves a word. No self-grading, no "I knew it" button.
- No new explanation content. The explanations blob is mostly unwritten (2 of 48 batches). The card shows it when present, as today.
- No change to the SRS rules (KNOWN_BOX = 3, intervals, wrong answer → lapsed box 0, roadmap lock).
- No new tutorial, popup or coach mark.

## Anti-goals (a failure even if it works)

- "Learned" meaning anything other than "written right 3 times in videos".
- The road going back to many colours. It was calmed on purpose ("still chaotic" → one accent). Gold stays the feed's one-off "★ learned" **moment**; mint stays the learned **state** on the road.
- Anything drawn over a playing YouTube frame (embed terms). Feed additions live in the subtitle band, like the level blank's tier chip.

## Approaches considered

1. **Words only.** Flashcard plus step colours on the road and card. Smallest, but it teaches only people who open Words (6 of 24 trial users ever practised there).
2. **Words + feed (picked by Radek).** The same, plus the feed's green blank carries the word's step before you type, and a right answer visibly fills the next pip. It teaches the rule in the feed, where people actually spend their time.
3. *(Dropped)* A separate "how learning works" screen or tour beat. That's another tutorial, exactly what the feedback complained about.

## The design

### One definition of "how far along"

A core helper, e.g. `learnStep(rows): 0 | 1 | 2 | 'learned'`, built from what `Pips` already does: `state === 'known'` → learned; `lapsed` → 0; otherwise `min(box, KNOWN_BOX)`. Road, card and feed all read it, so they can never disagree.

- **Per word, not per saved row** (Claude's call). Storage keeps one row per word per video, and grading moves one row. The step is read from **the least advanced row of that word**, the same row the road already draws (`roadmap.oneRowPerWord`). So a wrong answer on any copy shows as 0 everywhere, and the feed chip and the road agree. Grading is not changed.
- **'known' counts as learned here** (Claude's call), as `Pips` and the Learned face already do. That covers starter-deck grants and old one-keystroke fills too, so a card opened from the Learned face never shows pips. The stricter `progress.isLearned` keeps doing what it does today (counts, ladder, "learned this week"); this design does not touch those.

### The step colours (Claude's call, Radek confirms from a mockup before the build)

| step | colour | pips |
|---|---|---|
| 0 of 3 | white / ink (today's open word) | ○○○ |
| 1 of 3 | pale mint | ●○○ |
| 2 of 3 | mint, stronger | ●●○ |
| learned | full mint + ✓ (road unchanged) | ✓ |

The pips always go with the colour, so it never relies on colour alone. Yellow is not used: it already means "almost right" in the feed. Blue is not used: it means level words.

### Flashcard (replaces WordDetailSheet's actions; same window/Modal rules)

- **Front:** the Spanish word, large, in its step colour. Pips and "written right 1 of 3" under it. "Tap to flip" hint.
- **Back (one tap, flip animation):** translation; the sentence it was saved from (Spanish with the word highlighted, plus English), using the existing SentenceWithHit/TranslationWithHit; the explanation when the blob has one; the where-line ("Back in your videos tomorrow", from whereItIs). A small "Remove from my words" at the foot.
- Tap again flips back. Close as today (backdrop / swipe).
- **Blue words** (known from a level blank, never saved): same card, line "You knew it in a video ✓", no pips, no remove.
- **Locked words:** same card, line "Waiting on your road. It opens as you learn the words before it."
- **Learned words** (Learned face, city chips): same card, ✓ instead of pips.
- **Removed from Words:** ▶ Hear it in a video, Practise now, PracticeDrill, and Words' hear-it/review modes of WordVideoPanel. Road tap and long-press both open the card.
- Writes nothing to storage. New analytics event `word_card_flipped { step }`. `practice_set` stops firing.

### Road

Open coins show the step: the word (or coin face, builder's choice after the mockup) takes the step colour, and the pips get bigger/clearer. The current word stays the white "here" coin with its halo; its pips show its step. The "meaning · N writes left" line stays.

### Feed

- **Before typing:** a recall blank gets a small pips chip on its left (●○○), in the same slot and style as the level blank's tier chip, tinted to the step.
- **Right answer, not the learning one:** if the word's step went up, the next pip fills with a pop in the new step's colour (~1 s, in the existing celebration window). Nothing pauses.
- **Right answer that did not move the word** (an early answer, which `isEarlyAnswer` treats as practice, or a right answer on a copy that isn't the word's least advanced): the usual right-answer celebration, **no pip fill** (Claude's call: a pip that fills without the word moving would be untrue).
- **A word already learned coming back:** a small mint ✓ chip in the same slot (Claude's call: the scale reads the same at every stage).
- **The learning answer:** unchanged, the gold ★ "learned" moment and the top-strip pill.
- **Wrong answer:** the rule already drops the word to 0 (lapsed). The chip shows the new count the next time the word comes back, with no animation of losing pips (Claude's call: honest without punishing).

### Copy

- Tour `wordsTrain` beat: drop "Tap it to hear it again". New line about the 3 writes. **Wording is Radek's** (it's the "how am I going to learn" line).
- RoadmapPath long-press comment ("hear it, see it explained, remove it") and any "Hear it in a video" mentions get updated.

## Constraints

- Ships only in an App Store build (no OTA channel). Builds are Radek's call.
- Radek tests on his phone via Metro from `~/loro-calm/apps/mobile`. No simulator.
- The Words screen keeps exactly one native `<Modal>` (VocabScreen); the card stays panel content inside it.

## Calls Claude made (Radek to check)

- Step colours (pending the mockup), the wrong answer not animating lost pips, the step read per word from its least advanced copy, 'known' = learned for the scale, no pip fill on an answer that didn't move the word, a ✓ chip for learned words in the feed.

## Left to the builder

Flip animation, exact sizes, whether the step colour goes on the coin face or the word text (after the mockup), cleanup of now-dead code paths, and tests for `learnStep` in core.
