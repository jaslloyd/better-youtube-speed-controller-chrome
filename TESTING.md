# Testing

There are no unit tests. The extension's bugs show up in how it interacts with YouTube's and Twitch's live pages, so test it against the real sites in a real browser.

`scripts/check-video.mjs` does that. It loads the extension into Chrome for Testing, opens a video page, records the player's state for a while, then prints a verdict and saves a screenshot. Both people and AI agents can use it.

## Setup

```sh
npm install
```

On first run the script downloads Chrome for Testing (stable) into `.cache/chrome`. To use a Chrome you already have, set `CHROME_PATH` instead.

Don't use Playwright's bundled Chromium. It has no H.264, so Twitch, and many YouTube videos, fail with `No playable format`. That looks like an extension bug when it isn't one.

## Running a check

```sh
npm run check -- '<video url>'            # with the extension
npm run check -- '<video url>' --no-ext   # baseline, extension not loaded
npm run check -- '<video url>' --wait 30 --out /tmp/shot.png
```

Quote the URL: zsh treats `?` as a glob and gives `no matches found`.

Good test URLs:

- Twitch VOD: `https://www.twitch.tv/videos/<id>?t=1h0m0s`. Pick a recent VOD from a channel's Videos tab. Subscriber-only and expired VODs won't play logged out.
- Twitch clip: `https://www.twitch.tv/<channel>/clip/<slug>`
- YouTube: `https://www.youtube.com/watch?v=jNQXAC9IVRw`. It's 19 seconds long, so use `--wait 10` or a longer video.

## Reading the output

Each second it prints a line like:

```
t+ 5s {"time":3610.2,"rate":2,"paused":false,"readyState":4,"error":null,"playerHeight":461,"overlay":"2x"}
```

- `time`: the video's current time. It should advance by about `rate` seconds a second.
- `rate`: the `<video>` element's playbackRate. With nothing saved, the extension applies 2x by default.
- `error`: the media error, if there is one.
- `playerHeight`: the height of the site's player element. `0` means our CSS or DOM changes have collapsed the player.
- `overlay`: the label on our `- 2x +` overlay, or `null` if it isn't on the page.

After the samples it prints the relevant console lines (ours plus the player's), the screenshot path, and either `OK` or a list of `PROBLEMS`. It exits with 1 on problems.

**Always look at the screenshot.** The numbers can be fine while the page is visibly broken. That's how the Twitch "?" bug looked: the video was playing at 2x, but it was hidden.

## Narrowing down a bug

1. **Reproduce it**: run the check with the extension on the URL from the bug report.
2. **Get a baseline**: run it again with `--no-ext`. If the bug is still there, the cause is the site or the test browser, not us.
3. **Find when it started**: swap in an older `content.js` and re-run. Restore it afterwards.
   ```sh
   git show <commit>:content.js > content.js
   npm run check -- '<url>'
   git checkout content.js
   ```
4. **Isolate the cause**: in a short Playwright script with no extension, do one thing the extension does, such as setting `video.playbackRate`, injecting a div into the player, or setting a style on the container. See which one breaks the page. Comparing a few `getComputedStyle` / `getBoundingClientRect` values before and after a change often shows the cause directly.
5. **Confirm the fix**: re-run the original check, check the screenshot, and check that the old code now produces `PROBLEMS`.

## Things to cover after changing `content.js`

- A YouTube video plays at the saved rate and the overlay appears on it.
- A Twitch VOD and a Twitch clip both play at the saved rate, with the video visible and the overlay on it.
- On a Twitch live stream (`twitch.tv/<channel>` while they're live), there's no overlay and the rate is 1x.
- `-`, `+` and clicking the rate label work. The script doesn't click them; test by hand or extend the script.
- Navigating between videos without a full reload keeps the rate. The script loads one URL; extend it if the change touches navigation.

## Gotchas

- The script dismisses cookie dialogs, such as YouTube's EU consent wall, by clicking "Reject" / "Reject all". If a site changes that button, playback stays paused and the check reports "video time is not advancing".
- Ads can take over the player for the first seconds. Use a longer `--wait` if the numbers look like an ad.
- Each run uses a fresh profile, so you're logged out and nothing has been saved to storage.
