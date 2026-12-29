// This runs inside YouTube and Twitch pages
console.log("Better Video Speed Controller loaded");

const INITIAL_PLAYBACK_RATE = 1.0;
const DEFAULT_PLAYBACK_RATE = 2.0;

const isTwitch = location.hostname.endsWith("twitch.tv");

// Speed only makes sense for recorded content. On Twitch that's VODs and
// clips; live streams can't play ahead of the live edge, and other pages
// (directories, channel previews) have hover-preview videos we should ignore.
const isSupportedPage = () => {
  if (!isTwitch) return true;
  return (
    location.hostname === "clips.twitch.tv" ||
    /^\/videos\/\d+/.test(location.pathname) ||
    /\/clip\//.test(location.pathname)
  );
};

const setVideoSpeed = (rate) => {
  const videoEl = document.getElementsByTagName("video");
  if (videoEl.length > 0) {
    videoEl[0].playbackRate = rate;
    console.log(`Speed set to ${rate}x`);
    return true;
  }
  return false;
};

const setNewRateFromOverlay = (step) => {
  const newRate = document.querySelector("video").playbackRate + step;
  document.getElementById("bvsc-currentRate").textContent = `${newRate}x`;
  setVideoSpeed(newRate);
  chrome.storage.sync.set({ playbackRate: newRate });
};

const resetRate = () => {
  document.getElementById("bvsc-currentRate").textContent =
    `${INITIAL_PLAYBACK_RATE}x`;
  setVideoSpeed(INITIAL_PLAYBACK_RATE);
  chrome.storage.sync.set({ playbackRate: INITIAL_PLAYBACK_RATE });
};

const injectOverlay = (rate) => {
  const overlayElement = document.createElement("div");
  overlayElement.id = "bvsc-overlay";
  overlayElement.innerHTML = `
    <button id='bvsc-slower'>-</button>
    <button id='bvsc-currentRate'>${rate}x</button>
    <button id='bvsc-faster'>+</button>
  `;

  if (!document.getElementById("bvsc-styles")) {
    const style = document.createElement("link");
    style.id = "bvsc-styles";
    style.rel = "stylesheet";
    style.href = chrome.runtime.getURL("overlay.css");
    document.head.appendChild(style);
  }

  const videoEl = document.querySelector("video");
  const container =
    videoEl.closest(".html5-video-container") ??
    // Twitch: attach above the video layer so the player's own overlays
    // don't cover our controls
    videoEl.closest('[data-a-target="video-player"]') ??
    videoEl.parentElement;

  container.style.position = "relative";
  container.appendChild(overlayElement);

  document.getElementById("bvsc-slower").addEventListener("click", (e) => {
    e.stopPropagation();
    setNewRateFromOverlay(-0.25);
  });

  document.getElementById("bvsc-currentRate").addEventListener("click", (e) => {
    e.stopPropagation();
    resetRate();
  });

  document.getElementById("bvsc-faster").addEventListener("click", (e) => {
    e.stopPropagation();
    setNewRateFromOverlay(0.25);
  });

  // Need this as youtube will go fullscreen if you click really fast
  document.getElementById("bvsc-slower").addEventListener("dblclick", (e) => {
    e.stopPropagation();
  });

  document.getElementById("bvsc-faster").addEventListener("dblclick", (e) => {
    e.stopPropagation();
  });
};

// Removes the overlay and puts the video back to normal speed, for pages
// where we shouldn't be controlling playback (e.g. a Twitch live stream
// reached by navigating away from a VOD).
const teardown = () => {
  document.getElementById("bvsc-overlay")?.remove();
  const videoEl = document.querySelector("video");
  if (videoEl && videoEl.playbackRate !== INITIAL_PLAYBACK_RATE) {
    setVideoSpeed(INITIAL_PLAYBACK_RATE);
  }
};

// Sets the speed and injects the overlay. Returns true once a video exists
// and both have been handled (or the page isn't one we control), false if
// there's no video to work with yet.
const setup = (rate) => {
  if (!isSupportedPage()) {
    teardown();
    return true;
  }
  if (!document.querySelector("video")) {
    return false;
  }
  setVideoSpeed(rate);
  if (!document.getElementById("bvsc-overlay")) {
    injectOverlay(rate);
  }
  return true;
};

const main = () => {
  chrome.storage.sync.get("playbackRate", (result) => {
    const rate = result.playbackRate ?? DEFAULT_PLAYBACK_RATE;
    if (!setup(rate)) {
      console.warn("No video yet — watching for it...");

      const observer = new MutationObserver(() => {
        if (setup(rate)) {
          observer.disconnect();
        }
      });

      observer.observe(document.body, {
        childList: true, // watch for elements being added/removed
        subtree: true, // watch all descendants, not just direct children
      });
    }
  });
};

main();

document.addEventListener("yt-navigate-finish", main);

// Twitch is also a SPA but has no navigation event, and it often reuses the
// same <video> element between pages. Media events don't bubble, so listen in
// the capture phase to catch every new video source being loaded.
if (isTwitch) {
  document.addEventListener("loadedmetadata", main, true);
}

// Applies changes made from the popup (or the overlay in another tab)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync" || !changes.playbackRate || !isSupportedPage()) return;
  const rate = parseFloat(changes.playbackRate.newValue);
  if (Number.isNaN(rate)) return;
  console.log(`Changing speed of videos to ${rate}`);
  setVideoSpeed(rate);
  const rateEl = document.getElementById("bvsc-currentRate");
  if (rateEl) rateEl.textContent = `${rate}x`;
});
