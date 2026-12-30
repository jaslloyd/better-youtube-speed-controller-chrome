// Loads the extension in a real Chrome, opens a video page and reports what
// happened: the player's state over time, whether the overlay is there,
// whether the player has collapsed, the extension's console output, and a
// screenshot. See TESTING.md.
//
//   node scripts/check-video.mjs <url> [--no-ext] [--wait 15] [--out file.png]

import { chromium } from "playwright";
import {
  Browser,
  computeExecutablePath,
  install,
  resolveBuildId,
  detectBrowserPlatform,
} from "@puppeteer/browsers";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i === -1 ? fallback : args[i + 1];
};
const url = args.find((a) => /^https?:\/\//.test(a));
const withExtension = !args.includes("--no-ext");
const waitSeconds = Number(flag("--wait", 15));
const out = resolve(flag("--out", join(root, ".cache", "check-video.png")));

if (!url) {
  console.error(
    "Usage: node scripts/check-video.mjs <url> [--no-ext] [--wait 15] [--out file.png]",
  );
  process.exit(1);
}

// Chrome for Testing, not Playwright's bundled Chromium: that build has no
// H.264, so Twitch and many YouTube streams fail with "No playable format".
const getChrome = async () => {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cacheDir = join(root, ".cache", "chrome");
  const platform = detectBrowserPlatform();
  const buildId = await resolveBuildId(Browser.CHROME, platform, "stable");
  const path = computeExecutablePath({
    browser: Browser.CHROME,
    buildId,
    cacheDir,
  });
  if (!existsSync(path)) {
    console.log(`Downloading Chrome for Testing ${buildId}...`);
    await install({ browser: Browser.CHROME, buildId, cacheDir });
  }
  return path;
};

// Copy only the extension's own files: Chrome refuses to load an unpacked
// extension containing names starting with "_", which node_modules has.
const copyExtension = () => {
  const dir = mkdtempSync(join(tmpdir(), "bvsc-ext-"));
  for (const f of [
    "manifest.json",
    "content.js",
    "overlay.css",
    "popup.html",
    "popup.js",
    "popup.css",
    "icons",
  ]) {
    cpSync(join(root, f), join(dir, f), { recursive: true });
  }
  return dir;
};

const extDir = withExtension ? copyExtension() : null;
const profileDir = mkdtempSync(join(tmpdir(), "bvsc-profile-"));

const context = await chromium.launchPersistentContext(profileDir, {
  executablePath: await getChrome(),
  headless: false,
  viewport: { width: 1400, height: 900 },
  args: [
    "--headless=new",
    "--autoplay-policy=no-user-gesture-required",
    ...(extDir
      ? [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`]
      : []),
  ],
});

try {
  const page = await context.newPage();
  const logs = [];
  page.on("console", (m) => {
    const text = m.text();
    // Keep our own output and anything that sounds like a player failure
    if (/speed|bvsc|player|playback|error #|not supported/i.test(text)) {
      logs.push(`[${m.type()}] ${text.split("\n")[0]}`);
    }
  });
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));

  console.log(`${withExtension ? "With" : "Without"} extension: ${url}`);
  await page.goto(url, { waitUntil: "domcontentloaded" });

  // Cookie walls (YouTube's in the EU) block playback until answered, and can
  // show up a few seconds in, so this runs before every sample
  const dismissConsent = () =>
    page
      // Match the visible text: YouTube's aria-label is a long sentence
      .locator("button:visible", { hasText: /^\s*reject( all)?\s*$/i })
      .first()
      .click({ timeout: 300 })
      .then(() => true)
      .catch(() => false);

  const state = () =>
    page.evaluate(() => {
      const isTwitch = location.hostname.endsWith("twitch.tv");
      const video = isTwitch
        ? document.querySelector('[data-a-target="video-player"] video')
        : document.querySelector("#movie_player video");
      const player = isTwitch
        ? document.querySelector('[data-a-target="video-player"]')
        : document.querySelector("#movie_player");
      const overlay = document.getElementById("bvsc-overlay");
      return {
        time: video ? Number(video.currentTime.toFixed(1)) : null,
        rate: video?.playbackRate ?? null,
        paused: video?.paused ?? null,
        readyState: video?.readyState ?? null,
        error: video?.error?.message ?? null,
        playerHeight: player
          ? Math.round(player.getBoundingClientRect().height)
          : null,
        overlay: overlay
          ? overlay.querySelector("#bvsc-currentRate")?.textContent
          : null,
      };
    });

  const samples = [];
  for (let i = 0; i < waitSeconds; i++) {
    await page.waitForTimeout(1000);
    if (await dismissConsent()) console.log("(dismissed a cookie dialog)");
    const s = await state();
    samples.push(s);
    console.log(`t+${String(i + 1).padStart(2)}s`, JSON.stringify(s));
  }

  await page.screenshot({ path: out });

  console.log("\nConsole:");
  console.log(logs.length ? logs.join("\n") : "(nothing relevant)");

  // A quick read of the samples, so a pass or fail is obvious
  const last = samples.at(-1) ?? {};
  const first = samples.find((s) => s.time !== null);
  const problems = [];
  if (last.time === null) problems.push("no main player video found");
  if (last.error) problems.push(`video error: ${last.error}`);
  if (first && last.time !== null && last.time <= first.time)
    problems.push("video time is not advancing");
  if (last.playerHeight === 0) problems.push("player has collapsed to 0px");
  if (withExtension && !last.overlay) problems.push("overlay is missing");

  console.log(`\nScreenshot: ${out}`);
  console.log(
    problems.length ? `PROBLEMS:\n- ${problems.join("\n- ")}` : "OK",
  );
  process.exitCode = problems.length ? 1 : 0;
} finally {
  await context.close();
  rmSync(profileDir, { recursive: true, force: true });
  if (extDir) rmSync(extDir, { recursive: true, force: true });
}
