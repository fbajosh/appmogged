import { finishAuthorization, spotifyEnabled } from "./spotify.js";

const params = new URLSearchParams(window.location.search);
history.replaceState(null, "", window.location.pathname);
if (spotifyEnabled) {
  try {
    await finishAuthorization(params);
    window.location.replace("/spotify-normalizer/");
  } catch {
    document.querySelector("#status").textContent = "Could not restore the Spotify session. Return to your ranking to retry.";
  }
} else {
  window.location.replace("/spotify-normalizer/");
}
