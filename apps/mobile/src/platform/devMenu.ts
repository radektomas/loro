import { DevSettings } from 'react-native';
import { storage } from '@loro/core/storage';
import { signOut } from '@loro/core/auth';
import { devRaiseDayDone } from '../feed/dayDone';
import { devRaiseWidgetOffer } from '../feed/widgetOfferBus';
import { devRaiseReminderAsk, markReminderAskAfterPurchase } from '../feed/reminderAskBus';
import { devRequestRating } from './rating';
import { devRaiseFeedback } from '../feedback/feedbackBus';
import { devRaiseLevelUp } from '../feed/levelUp';
import { devRaiseReviewEnd } from '../feed/reviewSession';
import { devRaiseWordLearned } from '../feed/wordLearned';
import { devRaiseTripMoment } from '../feed/tripMoments';
import { devShowCityCard } from '../share/SharePreview';
import { devSendNotification } from './notifications';
import { isDevPaywallForced, setDevPaywallForced } from './purchases';
import { setDevPaywallStyle, setDevPaywallVariant } from './remoteFlags';
import { devRestartTour } from '../tour/tour';
import { DEV_ARRIVAL_WALL_KEY, endFreePass } from '../paywall/freePass';
import { DEV_SHOW_PAYWALL_FEEDBACK_KEY } from '../paywall/PaywallFeedback';
import { devRaiseHomeHello } from '../feed/helloBus';
import { setDevOnboarding } from '../onboarding/flow';
import { mmkv, storageDriver } from './storage';

/**
 * THE DEV MENU — the closest thing this app has to a command palette.
 *
 * Shake the device, press m in the Metro terminal, or ⌃⌘Z in the simulator.
 *
 * ⚠️ IT IS REGISTERED TWICE, AND THAT IS NOT BELT AND BRACES — IT IS THE BUG
 * THIS MODULE SHIPPED WITH.
 *
 * `DevSettings.addMenuItem` adds to React Native's OWN dev menu. This app is
 * built with expo-dev-client, whose menu is a different screen written in
 * Swift: expo-dev-menu reads RCTDevSettings for the toggle states it mirrors
 * (EXDevMenuDevSettings.swift) and NEVER reads the custom item list. There is
 * no reference to addMenuItem anywhere in that package. So for four releases
 * every entry below existed, ran, logged, and was impossible to see or tap.
 *
 * expo-dev-menu's own channel is registerDevMenuItems, re-exported by
 * expo-dev-client. Both are called with the same four items, because a build
 * without expo-dev-client still wants the React Native menu. Requiring it
 * lazily inside the __DEV__ guard keeps a package that only exists in a
 * development build from being reached for in a release one, and the catch
 * means a rename in a future SDK degrades to the RN menu rather than taking
 * the boot with it.
 *
 * WHY IT EXISTS. Onboarding and the paywall are the two screens that are
 * hardest to look at on a device that has already been used, and they are also
 * the two that every conversion change lands on:
 *
 *   - `storage.isOnboarded()` is not just a flag. It returns true for anyone
 *     with saved words or watched videos, so clearing the flag on a device that
 *     has run the feed leaves the gate shut and the flow unreachable. The only
 *     honest reset is a real wipe.
 *   - The wall needs the gate to say "not entitled", and on a dev device it
 *     usually says the opposite: the local .env carries the RevenueCat key so
 *     nothing fails open, and a promotional entitlement granted for support
 *     rides on the account. Signing out drops it and everything else with it.
 *
 * Both were previously fixed by editing a constant and reloading, or by
 * deleting and reinstalling the app. These are the same operations, one tap
 * away, on the device where the problem is.
 *
 * WHY IT IS SAFE. `DevSettings.addMenuItem` is React Native core and exists
 * only in development builds — there is no menu to add to in a release binary.
 * Every entry point here is additionally guarded by `__DEV__`, which the bundler
 * inlines, so the whole module's body is dead code eliminated from production
 * rather than merely unreachable.
 *
 * THE LABELS ARE STATIC. addMenuItem takes a title once, so the paywall
 * override is two entries (set and clear) rather than one that reports its own
 * state. Reading the current value into a label would only be right until
 * somebody changed it.
 */

/** Guards against a double registration across a Fast Refresh of this module. */
let installed = false;

type MenuItem = { name: string; run: () => void };

/**
 * Publish to whichever dev menu this build actually has. See the header note:
 * neither mechanism reaches the other's menu.
 */
function publish(items: MenuItem[]): void {
  for (const item of items) DevSettings.addMenuItem(item.name, item.run);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const devClient = require('expo-dev-client');
    // Async, and nothing waits on it — but an unhandled rejection here would
    // surface as a red box at boot, which is a loud failure for a dev
    // convenience that is allowed to be absent.
    devClient
      .registerDevMenuItems?.(
        items.map((item) => ({
          name: item.name,
          callback: item.run,
          // The menu must get out of the way: every one of these reloads.
          shouldCollapse: true,
        }))
      )
      ?.catch((error: unknown) => {
        console.log('[loro:dev] could not register expo dev menu items', error);
      });
  } catch (error) {
    console.log('[loro:dev] expo dev menu unavailable', error);
  }
}

/** Opens the one-page wall on the next load, over whatever this device has
    been pinned to before. Wipes nothing. */
function pinOnePageWall(): void {
  setDevPaywallVariant('hard');
  setDevPaywallStyle('single');
  storageDriver.local.removeItem(DEV_ARRIVAL_WALL_KEY);
  storageDriver.local.setItem('loro.mobile.freePassEnded', 'launch');
  setDevPaywallForced(true);
}

export function installDevMenu(): void {
  if (!__DEV__ || installed) return;
  installed = true;

  /**
   * SAY WHETHER THE OVERRIDE IS ON, once, at boot.
   *
   * The failure it prevents is a confusing one: finishing onboarding on an
   * entitled device lands in the feed, which looks like the handover is broken
   * when it is the gate correctly reporting a real subscription. The absence of
   * this line in the log is the answer.
   */
  if (isDevPaywallForced()) {
    console.log(
      '[loro:dev] paywall override ACTIVE — the gate will report NOT entitled'
    );
  } else {
    console.log(
      '[loro:dev] paywall override off — finishing onboarding lands wherever ' +
        'your real entitlement says. Press m in Metro → "Loro · First run ' +
        '(ends on the paywall)", or set DEV_FORCE_PAYWALL in purchases.ts.'
    );
  }

  /**
   * A COLD DEVICE MEANS WIPING 'loro.', AND THE CATALOG SURVIVES IT.
   *
   * The snapshot's keys sit outside that namespace on purpose (see
   * platform/catalog.ts), so the video list on disk is untouched, the taste
   * reel resolves on the first render, and there is no download to wait
   * through before reaching the walkthrough.
   *
   * The reload is not a nicety either: module-level caches and React state
   * still hold the wiped values, so without it the app keeps running on data
   * that no longer exists.
   */
  publish([
    /* Radek, 2026-12-29: "add a button into the dev menu like NEWWWW
       PAYWALL". None of the three wipes anything. */
    {
      name: 'NEWWWW PAYWALL',
      run: () => {
        setDevOnboarding(false);
        // A device that never finished the flow would open on it instead.
        storage.setOnboarded();
        pinOnePageWall();
        DevSettings.reload();
      },
    },
    {
      name: 'NEWWWW ONBOARDING (then the new paywall)',
      run: () => {
        setDevOnboarding(true);
        pinOnePageWall();
        DevSettings.reload();
      },
    },
    {
      name: 'NEWWWW · back to the app',
      run: () => {
        setDevOnboarding(false);
        storage.setOnboarded();
        setDevPaywallForced(false);
        DevSettings.reload();
      },
    },
    /** FIRST, so it is the first thing the menu shows (Radek, 2026-09-18:
        "so i can see it right away and not search it like a crazy man").
        Open the Feed tab, then tap. */
    /* The 'note' arm of the launch wall (2026-12-07; at the very top, Radek:
       "add a thing in the dev menu where i can see it right away"): pins this phone to it
       and opens the wall now. "Paywall style: clear" further down unpins. */
    {
      name: '★★★★ SEE IT NOW · Paywall: a note from the Loro team',
      run: () => {
        setDevPaywallStyle('note');
        storageDriver.local.removeItem(DEV_ARRIVAL_WALL_KEY);
        // A phone that already met the "Don't stop now" wall in Sevilla gets
        // that wall again instead of the launch one, and the note only lives
        // on the launch wall (Radek saw "Don't stop now", 2026-12-07).
        storageDriver.local.setItem('loro.mobile.freePassEnded', 'launch');
        setDevPaywallForced(true);
        DevSettings.reload();
      },
    },
    { name: '★★★ NEW · Paywall: back to the one-page wall', run: () => { setDevPaywallStyle('single'); storageDriver.local.removeItem(DEV_ARRIVAL_WALL_KEY); storageDriver.local.setItem('loro.mobile.freePassEnded', 'launch'); setDevPaywallForced(true); DevSettings.reload(); } },
    /* WHAT A FIRST-TIME USER SEES (Radek, 2026-12-01: "a tool in the dev
       tools that I can click and see what a first time user will see").
       Both wipe this device's Loro progress and sign out, which is what makes
       it a first time: the opening-blanks counter goes with the wipe, so the
       feed puts a blank in each video's second sentence again. */
    /* RIGHT AFTER THE TRIAL STARTS (Radek, 2026-12-07: "see what the new
       user will see exactly"). The minutes the two 😕 day-0 feedbacks were
       about: the tour, then the card pacer's order (reminder ask two videos
       after the tour, feedback at the 8th video, nothing back to back).
       Straight into the feed like the option below, plus the purchase's
       reminder ask waiting, as a real trial start leaves it. The ask only
       shows while iOS notification permission is still undecided. */
    {
      name: '★★★ NEW · First-time user right after the trial starts (tour → cards, wipes progress)',
      run: async () => {
        try {
          await signOut();
        } catch {
          // Not signed in: nothing to sign out of.
        }
        storageDriver.clearByPrefix('loro.');
        storage.setOnboarded();
        storage.setSelfLevel('zero');
        storage.setStartLevel('A1');
        devRestartTour();
        setDevPaywallForced(false);
        markReminderAskAfterPurchase();
        console.log('[loro:dev] first-time user just after the trial — tour armed, reminder ask waiting');
        DevSettings.reload();
      },
    },
    {
      name: '★★★ NEW · First-time user: onboarding → paywall, as shipped (wipes progress)',
      run: async () => {
        try {
          await signOut();
        } catch {
          // Not signed in: nothing to sign out of.
        }
        // The live wall: hard arm, one page (both A/B tests are dialled to 0).
        setDevPaywallVariant('hard');
        setDevPaywallStyle('single');
        setDevPaywallForced(true);
        storageDriver.clearByPrefix('loro.');
        console.log('[loro:dev] first-time user — onboarding, then the one-page wall');
        DevSettings.reload();
      },
    },
    {
      name: '★★★ NEW · First-time user: straight into the feed (opening blanks, wipes progress)',
      run: async () => {
        try {
          await signOut();
        } catch {
          // Not signed in: nothing to sign out of.
        }
        storageDriver.clearByPrefix('loro.');
        storage.setOnboarded();
        storage.setSelfLevel('zero');
        storage.setStartLevel('A1');
        devRestartTour();
        setDevPaywallForced(false);
        console.log('[loro:dev] first-time user in the feed — tour armed, opening blanks on');
        DevSettings.reload();
      },
    },
    { name: '★★★★ SEE IT NOW · Loro offers their show (open Home first)', run: () => devRaiseHomeHello('bob') },
    { name: '★★★ NEW · Reminder ask after purchase', run: () => devRaiseReminderAsk() },
    { name: '★★★ NEW · Apple rating sheet (dev always shows it)', run: () => devRequestRating() },
    { name: "★★★ NEW · How's Loro so far? (feedback, open the Feed tab)", run: () => devRaiseFeedback() },
    { name: '★★ NEW · Lock screen widget card', run: () => devRaiseWidgetOffer() },
    { name: '★★ NEW · ¡Día hecho! (goal dots)', run: () => devRaiseDayDone() },
    { name: '★★ NEW · Word learned (gold pill, top strip)', run: () => devRaiseWordLearned() },
    { name: '★ Share · Postcard, city to city (Bogotá → Medellín)', run: () => devShowCityCard('city') },
    { name: '★ Share · Postcard, country to country (Cartagena → Quito)', run: () => devShowCityCard('country') },
    { name: '★ Loro · Toast: word learned', run: () => devRaiseWordLearned() },
    { name: '★ Loro · Trip: first word saved (top strip)', run: () => devRaiseTripMoment('firstSave') },
    { name: '★ Loro · Trip: 1 word to the next city', run: () => devRaiseTripMoment('oneAway') },
    { name: '★ Loro · Trip: city reached', run: () => devRaiseTripMoment('arrived') },
    /** Every notification kind, sent 3 s after the tap; tap again for the next version. */
    { name: '◆ Notif · Ask a learned word back', run: () => void devSendNotification('recall') },
    { name: '◆ Notif · Word to train', run: () => void devSendNotification('train') },
    { name: '◆ Notif · Next city', run: () => void devSendNotification('trip') },
    { name: '◆ Notif · Next country', run: () => void devSendNotification('newCountry') },
    { name: '◆ Notif · Arrived in an empty city', run: () => void devSendNotification('welcome') },
    { name: '◆ Notif · Local word', run: () => void devSendNotification('local') },
    { name: '◆ Notif · Loro being Loro', run: () => void devSendNotification('loro') },
    { name: '◆ Notif · Streak', run: () => void devSendNotification('streak') },
    { name: '◆ Notif · Streak freeze used', run: () => void devSendNotification('freeze') },
    { name: '◆ Notif · Streak ended, new run', run: () => void devSendNotification('newRun') },
    { name: '◆ Notif · Evening nudge', run: () => void devSendNotification('evening') },
    { name: '◆ Notif · Trial ends in 2 days', run: () => void devSendNotification('trial') },
    /**
     * THE DEFAULT FIRST RUN, AND IT ENDS AT THE WALL.
     *
     * Every onboarding entry sets the override now, and there used to be one
     * that did not. That difference cost several runs: wiping the flow's
     * storage does not touch the ENTITLEMENT, which lives on the RevenueCat
     * account rather than on the device, so finishing the taste reel on a
     * subscribed machine handed over to the feed. It looked like the handoff
     * was broken; it was the gate correctly reporting a real subscription.
     *
     * Wiping and forcing are one operation because they are one INTENTION:
     * nobody resets onboarding in order to watch it end somewhere other than
     * where a new install ends. The entitled path is the next entry down.
     */
    /** The whole new-user path with the 3-page wall: onboarding from the
        top, then demo → value → price. Pins the hard arm and the multi
        style (both dev keys, so the wipe below keeps them). */
    {
      name: 'Loro · ★ Full first run: onboarding + 3-page paywall',
      run: () => {
        setDevPaywallVariant('hard');
        setDevPaywallStyle('multi');
        setDevPaywallForced(true);
        storageDriver.clearByPrefix('loro.');
        console.log('[loro:dev] full first run — onboarding, then the multi-page wall');
        DevSettings.reload();
      },
    },
    /** The first-run walkthrough again (tour/tour.ts), straight into the
        feed: clears the paywall override so a subscribed device lands there. */
    /** The walkthrough as a BRAND-NEW account would get it: every loro.* key
        wiped (saved words, blue words, trip, history), onboarding marked
        done at A1, the tour armed, straight into the feed. Destroys this
        device's progress — it is the point. */
    {
      name: 'Loro · ★ Home as a brand-new user (wipes progress)',
      run: async () => {
        // Signed out FIRST: a signed-in device would hydrate the account's
        // words straight back down after the wipe (storage followsAuth).
        try {
          await signOut();
        } catch {
          // Not signed in, or offline: the wipe below is still the point.
        }
        storageDriver.clearByPrefix('loro.');
        storage.setOnboarded();
        storage.setSelfLevel('zero');
        storage.setStartLevel('A1');
        devRestartTour();
        setDevPaywallForced(false);
        console.log('[loro:dev] wiped loro.* — fresh account');
        DevSettings.reload();
      },
    },
    {
      name: 'Loro · First run as a new user (Madrid free, then paywall)',
      run: () => {
        setDevPaywallForced(true);
        storageDriver.clearByPrefix('loro.');
        console.log('[loro:dev] wiped loro.* + forcing the paywall — restarting');
        DevSettings.reload();
      },
    },
    /**
     * The other half, named rather than implied: onboarding again, ending
     * wherever the real entitlement says — the feed, on a subscribed device.
     * It CLEARS the override rather than leaving it alone, so the previous
     * run's choice cannot leak into this one.
     */
    {
      name: 'Loro · First run (keep my entitlement)',
      run: () => {
        setDevPaywallForced(false);
        storageDriver.clearByPrefix('loro.');
        console.log(
          '[loro:dev] wiped loro.*, override cleared — this run ends wherever ' +
            'your real entitlement says'
        );
        DevSettings.reload();
      },
    },
    /** The wall as it comes out of the first arrival ("Don't stop now"),
        with this device's own Madrid words. No wipe. */
    {
      name: "Loro · Paywall after Madrid (Don't stop now)",
      run: () => {
        setDevPaywallForced(true);
        storageDriver.local.setItem('loro.mobile.freePassEnded', 'arrival');
        storageDriver.local.setItem(DEV_ARRIVAL_WALL_KEY, '1');
        console.log('[loro:dev] forcing the arrival paywall');
        DevSettings.reload();
      },
    },
    /** "What's holding you back?" on screen now: the wall, with the card
        already up (closing Apple's sheet in a dev client is unreliable). */
    {
      name: "Loro · Paywall feedback card (preview)",
      run: () => {
        setDevPaywallForced(true);
        storageDriver.local.setItem('loro.mobile.freePassEnded', 'arrival');
        storageDriver.local.setItem(DEV_ARRIVAL_WALL_KEY, '1');
        storageDriver.local.setItem(DEV_SHOW_PAYWALL_FEEDBACK_KEY, '1');
        console.log('[loro:dev] showing the paywall with the feedback card');
        DevSettings.reload();
      },
    },
    /** Just the wall, on the device as it stands. No wipe, nothing destroyed. */
    {
      name: 'Loro · Show paywall now',
      run: () => {
        setDevPaywallForced(true);
        // The free Madrid pass would otherwise keep the feed up.
        endFreePass('launch');
        console.log('[loro:dev] forcing the paywall');
        DevSettings.reload();
      },
    },
    /**
     * PLAY ONE YOUTUBE ID IN THE FEED'S PLAYER, whatever slide is up. The
     * collections work (2026-09-11) hinges on whether "made for kids"
     * uploads — Peppa, Masha, Bluey — actually play inside the embedded
     * player, and this is the hour-long check that answers it before a
     * harvest. The id is a Peppa episode the caption probe already passed.
     * Letterboxed in the 9:16 box; that is fine for a playback test.
     */
    {
      name: 'Loro · Play a Peppa episode (kids-embed test)',
      run: () => requestDevVideo('8EtuM5xgpno'),
    },
    /**
     * THE CARDS, ON DEMAND (Radek, 2026-09-15: "add them to the devtools so
     * I can see them all"). Each raises its card with made-up numbers and
     * touches no latch, so the real one still fires when it is earned.
     * Open the Feed tab first — the cards live there.
     */
    { name: 'Loro · Card: level up → Turista', run: () => devRaiseLevelUp(2) },
    { name: 'Loro · Card: level up → Se Defiende', run: () => devRaiseLevelUp(3) },
    { name: 'Loro · Card: level up → Casi Local', run: () => devRaiseLevelUp(4) },
    { name: 'Loro · Card: level up → Local', run: () => devRaiseLevelUp(5) },
    { name: 'Loro · Card: level up → Nativo', run: () => devRaiseLevelUp(6) },
    { name: 'Loro · Card: review session done', run: () => devRaiseReviewEnd() },
    /** The Madrid-pass A/B (remoteFlags.ts): pin this device to an arm, or
        clear it so the next launch decides from the remote percent. Pair
        with "First run as a new user" to play either version from the top. */
    {
      name: 'Loro · Paywall A/B: Madrid free first',
      run: () => {
        setDevPaywallVariant('madrid');
        DevSettings.reload();
      },
    },
    {
      name: 'Loro · Paywall A/B: hard wall after onboarding',
      run: () => {
        setDevPaywallVariant('hard');
        DevSettings.reload();
      },
    },
    {
      name: 'Loro · Paywall A/B: clear (decide from remote)',
      run: () => {
        setDevPaywallVariant(null);
        DevSettings.reload();
      },
    },
    /** The wall-shape split (remoteFlags.getPaywallStyle). Multi = demo →
        value → price; single = the one-page wall. Pin, then "Show paywall now". */
    {
      name: 'Loro · Paywall style: multi-page (demo → value → price)',
      run: () => {
        setDevPaywallStyle('multi');
        mmkv.remove('loro.paywallDemoSeen');
        storageDriver.local.removeItem(DEV_ARRIVAL_WALL_KEY);
        setDevPaywallForced(true);
        DevSettings.reload();
      },
    },
    {
      name: 'Loro · Paywall style: single page',
      run: () => {
        setDevPaywallStyle('single');
        storageDriver.local.removeItem(DEV_ARRIVAL_WALL_KEY);
        setDevPaywallForced(true);
        DevSettings.reload();
      },
    },
    {
      name: 'Loro · Paywall style: clear (decide from remote)',
      run: () => {
        setDevPaywallStyle(null);
        DevSettings.reload();
      },
    },
    /** The demo phone in front of the launch wall shows once per install
        (paywall/DemoIntro.tsx); this forgets it was seen and opens the wall. */
    {
      name: 'Loro · Paywall demo: show again',
      run: () => {
        mmkv.remove('loro.paywallDemoSeen');
        storageDriver.local.removeItem(DEV_ARRIVAL_WALL_KEY);
        setDevPaywallForced(true);
        DevSettings.reload();
      },
    },
    /** Back to the real verdict from RevenueCat. */
    {
      name: 'Loro · Clear paywall override',
      run: () => {
        setDevPaywallForced(false);
        storageDriver.local.removeItem(DEV_ARRIVAL_WALL_KEY);
        console.log('[loro:dev] paywall override cleared — real entitlement again');
        DevSettings.reload();
      },
    },
  ]);
}

// ---------------------------------------------------- dev video bus

const devVideoListeners = new Set<(youtubeId: string) => void>();

function requestDevVideo(youtubeId: string): void {
  console.log(`[loro:dev] loading ${youtubeId} into the feed's player`);
  if (devVideoListeners.size === 0) {
    console.log('[loro:dev] no feed player is listening — open the Feed tab first');
  }
  for (const l of devVideoListeners) l(youtubeId);
}

/** The feed's player driver subscribes in __DEV__ only. */
export function subscribeDevVideo(listener: (youtubeId: string) => void): () => void {
  devVideoListeners.add(listener);
  return () => devVideoListeners.delete(listener);
}
