# Better YouTube Video Speed Controller

A Chrome extension (Manifest V3) in vanilla JS with no build step. It sets and controls the playback speed on YouTube, and on Twitch VODs and clips.

- `content.js` runs on the sites. It finds the main player's `<video>`, applies the saved rate and injects the `- 2x +` overlay. `overlay.css` styles the overlay.
- `popup.*` is the toolbar popup. The rate lives in `chrome.storage.sync`.
- `package.json` / `node_modules` are dev tooling only. Never make the extension itself depend on them.

## Testing

Read [TESTING.md](TESTING.md) before verifying a change or debugging a bug report. In short:

```sh
npm install
npm run check -- '<youtube or twitch video url>'          # with the extension
npm run check -- '<url>' --no-ext                         # baseline
```

Then look at the screenshot it saves, not just the `OK`. For a bug report, reproduce it, compare against `--no-ext` and older commits, and isolate the cause before fixing it. When changing `content.js`, check both YouTube and Twitch, because a fix for one site can break the other.
