# Onboarding as one scene

Radek, 2026-12-29: the shows-first Home made the old onboarding look dated. He
asked for "extremely smooth", the same questions and texts, and "a bit of the
app in it". Seven tappable versions later he approved the last one and asked
for it in the app. This is what that version does, and how it is built.

## Goal

The same flow, met as one moving scene instead of a row of pages. Same stored
answers, same order of argument, same end: the ticket, then the paywall.

## Not doing

- No new native module: there is no way to ship one without a new build of the
  dev client, and nothing here needs it.
- No show pictures packed into the app. Covers load from YouTube, as on Home.
- No change to the date screen, the paywall, or what comes after.

## What changes, screen by screen

| Screen | Change |
|---|---|
| Start | A slow tilted wall of show covers behind the lyrics |
| Why | Covers lift off; rows of Spanish words light up per answer |
| Level | One Spanish sentence lights up as far as they would follow it |
| Show (new) | "Which show feels closest to you?" Replaces the topics question |
| Lesson | Their cover grows into it, then a real clip of that show plays; the word comes back in another episode of the same show |
| Pace | Same three answers, a week of bars under them |
| Date | Unchanged |
| Plan | Same ring; the four lines now say what Loro gives them |
| Ticket | Same ticket; FOCUS becomes YOUR SHOW and Loro flies in |

Rules from the seven rounds: covers only at the start, the show pick and the
lesson; nothing bounces; little text; every plan line is their own answer or
something the app does.

The show pick changes nothing in the app (Radek knows: "even tho its not doing
anything"). New users are no longer asked for topics, so their reels start
unweighted; topics can still be set in Progress, Settings.

## Approaches

1. **One scene behind stacked screens (picked).** Covers and Loro live in
   layers under and over the screens and glide between places; screens fade in
   and out on the spot. This is what was approved.
2. Keep the sliding row and decorate each page. Less work, but a cover cannot
   travel from one page to the next, which is the whole effect.
3. Show the web version inside a web view. Exact look, but a second player of
   web content at first launch, slower start, no native keyboard handling.

## How it is built

- `scene/moments.ts`: the lesson's two real lines per show, held to the shelf's
  own subtitles by the test. `scene/Footage.tsx` plays them on the app's one
  player (sound allowed by the tap on "¡Vamos!", muted again after the
  lesson). Nothing is drawn over the player, and without a connection the
  cover stays and the lesson still works.
- `scene/layout.ts`: the shows, which cover sits where on every screen. Pure
  numbers, covered by `scripts/onboarding-scene.test.mts`.
- `scene/Wall.tsx`, `Deck.tsx`, `Mood.tsx`, `Bird.tsx`: the layers.
- `scene/Panel.tsx`: how a screen's pieces arrive and leave, Loro's line, the
  button. Each piece reads whether its screen is on stage.
- The host still mounts every screen at once and re-renders only the one on
  stage. Reduce Motion makes every move instant.
- Funnel: the new screen reports as `show`; `topics` stops being reported.

## The paywall after it

Added the same day (Radek: "at least update it design wise and fact wise"). Only
the one-page wall changes, the one every install gets (all style switches are 0).

- Loro and "We want you to try Loro for free" with no bubble, then three ticked
  lines, then the App Store reviews as they were. "Your plan is ready" and the
  level chips go: the ticket one screen earlier says both.
- The facts are counted on the device and rounded down: full episodes, short
  clips, words. It used to sell only "real clips".
- No show pictures or names beside a price.
- The prices' place is held while they load, so the page does not jump, and the
  height check measures the page itself.
