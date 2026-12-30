// This runs inside YouTube and Twitch pages
console.log("Better Video Speed Controller loaded");

const INITIAL_PLAYBACK_RATE = 1.0;
const DEFAULT_PLAYBACK_RATE = 2.0;
const STEP = 0.25;
const MIN_RATE = 0.25;
const MAX_RATE = 16;

const isTwitch = location.hostname.endsWith("twitch.tv");

// The rate saved in storage; null until it has loaded
let savedRate = null;
// The video we last applied the rate to, so a replaced element gets it too
let lastVideo = null;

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

// The page's main player video. Not just the first <video>: YouTube's home
// and search pages have hover-preview players that come first in the DOM.
const getVideo = () => {
  if (isTwitch) {
    return (
      document.querySelector('[data-a-target="video-player"] video') ??
      document.querySelector("video")
    );
  }
  return document.querySelector("#movie_player video");
};

const getContainer = (videoEl) =>
  videoEl.closest(".html5-video-container") ??
  // Twitch: attach above the video layer so the player's own overlays
  // don't cover our controls
  videoEl.closest('[data-a-target="video-player"]') ??
  videoEl.parentElement;

const clampRate = (rate) =>
  Math.min(MAX_RATE, Math.max(MIN_RATE, Math.round(rate * 100) / 100));

const updateLabel = (rate) => {
  const rateEl = document.getElementById("bvsc-currentRate");
  if (rateEl) rateEl.textContent = `${rate}x`;
};

const setVideoSpeed = (rate) => {
  const videoEl = getVideo();
  if (!videoEl) return false;
  videoEl.playbackRate = rate;
  updateLabel(rate);
  console.log(`Speed set to ${rate}x`);
  return true;
};

const saveRate = (rate) => {
  setVideoSpeed(rate);
  chrome.storage.sync.set({ playbackRate: rate });
};

const applySavedRate = () => {
  if (savedRate === null || !isSupportedPage()) return;
  setVideoSpeed(savedRate);
};

const injectOverlay = (container) => {
  const overlayElement = document.createElement("div");
  overlayElement.id = "bvsc-overlay";
  overlayElement.innerHTML = `
    <button id='bvsc-slower'>-</button>
    <button id='bvsc-currentRate'>${getVideo()?.playbackRate ?? savedRate}x</button>
    <button id='bvsc-faster'>+</button>
  `;

  if (!document.getElementById("bvsc-styles")) {
    const style = document.createElement("link");
    style.id = "bvsc-styles";
    style.rel = "stylesheet";
    style.href = chrome.runtime.getURL("overlay.css");
    document.head.appendChild(style);
  }

  // The overlay is absolutely positioned, so the container needs to be a
  // positioned element. Only change it if it's static: Twitch's player is
  // already position: absolute with inset 0, and forcing it to relative
  // collapses it to zero height, hiding the video.
  if (getComputedStyle(container).position === "static") {
    container.style.position = "relative";
  }
  container.appendChild(overlayElement);

  const step = (delta) => {
    const videoEl = getVideo();
    if (videoEl) saveRate(clampRate(videoEl.playbackRate + delta));
  };

  overlayElement
    .querySelector("#bvsc-slower")
    .addEventListener("click", (e) => {
      e.stopPropagation();
      step(-STEP);
    });

  overlayElement
    .querySelector("#bvsc-currentRate")
    .addEventListener("click", (e) => {
      e.stopPropagation();
      saveRate(INITIAL_PLAYBACK_RATE);
    });

  overlayElement
    .querySelector("#bvsc-faster")
    .addEventListener("click", (e) => {
      e.stopPropagation();
      step(STEP);
    });

  // Need this as youtube will go fullscreen if you click really fast
  overlayElement.addEventListener("dblclick", (e) => {
    e.stopPropagation();
  });
};

// Makes sure the overlay sits on the current main player. It's cheap when
// nothing changed, so it can run on every DOM mutation.
const ensureOverlay = () => {
  if (savedRate === null) return;

  let overlay = document.getElementById("bvsc-overlay");

  if (!isSupportedPage()) {
    // e.g. navigated from a Twitch VOD to a live stream: stop controlling it
    if (overlay) {
      overlay.remove();
      if (getVideo()?.playbackRate !== INITIAL_PLAYBACK_RATE) {
        setVideoSpeed(INITIAL_PLAYBACK_RATE);
      }
    }
    lastVideo = null;
    return;
  }

  const videoEl = getVideo();
  if (!videoEl) return;

  // A new player element (first load, or the site re-rendered it)
  if (videoEl !== lastVideo) {
    lastVideo = videoEl;
    applySavedRate();
  }

  const container = getContainer(videoEl);
  if (overlay && !container.contains(overlay)) {
    // Stuck on an old or preview player
    overlay.remove();
    overlay = null;
  }
  if (!overlay) {
    injectOverlay(container);
  }
};

// Both sites are SPAs that add, remove and re-render the player at will, so
// keep watching for the whole page lifetime. Batched to once per frame.
let ensureScheduled = false;
const observer = new MutationObserver(() => {
  if (ensureScheduled) return;
  ensureScheduled = true;
  requestAnimationFrame(() => {
    ensureScheduled = false;
    ensureOverlay();
  });
});
observer.observe(document.documentElement, { childList: true, subtree: true });

chrome.storage.sync.get("playbackRate", (result) => {
  savedRate = clampRate(
    parseFloat(result.playbackRate ?? DEFAULT_PLAYBACK_RATE),
  );
  ensureOverlay();
  applySavedRate();
});

// YouTube navigation between videos
document.addEventListener("yt-navigate-finish", applySavedRate);

// Both sites reuse the same <video> element for new videos, and may reset its
// speed when they do. Media events don't bubble, so listen in the capture
// phase to catch every new video source being loaded.
document.addEventListener(
  "loadedmetadata",
  (e) => {
    if (e.target === getVideo()) applySavedRate();
  },
  true,
);

// Applies changes made from the popup (or the overlay in another tab)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync" || !changes.playbackRate) return;
  const rate = parseFloat(changes.playbackRate.newValue);
  if (Number.isNaN(rate)) return;
  savedRate = clampRate(rate);
  applySavedRate();
});
