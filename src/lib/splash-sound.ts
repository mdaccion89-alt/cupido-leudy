// Plays the opening "Det" sound once during the intro splash.
// The audio file is expected at public/Det.*. If no file is present, or the
// browser blocks autoplay, this stays completely silent and never throws.

const SPLASH_SOUND_SOURCES = ["/Det.mp3", "/Det.wav", "/Det.ogg", "/Det.m4a"];

let splashSoundPlayed = false;
let splashSoundAttempted = false;

const GESTURE_EVENTS = ["pointerdown", "touchstart", "keydown", "click"] as const;

/**
 * Try to play the splash sound once. Returns a cleanup function that stops the
 * playback and removes any pending unlock listeners.
 */
export function playIntroSplashSoundOnce(): () => void {
  if (typeof window === "undefined" || splashSoundPlayed || splashSoundAttempted) {
    return () => {};
  }
  splashSoundAttempted = true;

  const audio = new Audio();
  audio.preload = "auto";
  audio.volume = 1;

  let sourceIndex = 0;
  let started = false;
  let disposed = false;

  const onGesture = () => {
    if (disposed || started) return;
    detachGesture();
    void attemptPlay();
  };

  const detachGesture = () => {
    for (const event of GESTURE_EVENTS) {
      window.removeEventListener(event, onGesture);
    }
  };

  const armGesture = () => {
    if (disposed) return;
    for (const event of GESTURE_EVENTS) {
      window.addEventListener(event, onGesture, { passive: true });
    }
  };

  const finish = () => {
    disposed = true;
    detachGesture();
  };

  const advanceSource = () => {
    if (disposed || started) return;
    sourceIndex += 1;
    if (sourceIndex < SPLASH_SOUND_SOURCES.length) {
      audio.src = SPLASH_SOUND_SOURCES[sourceIndex]!;
      audio.load();
    } else {
      finish();
    }
  };

  const attemptPlay = async () => {
    if (disposed || started) return;
    try {
      await audio.play();
      if (started || disposed) return;
      started = true;
      splashSoundPlayed = true;
      finish();
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      if (name === "NotAllowedError") {
        // Autoplay blocked — retry after the first user gesture.
        armGesture();
      } else {
        // Missing/unsupported file or decode error — try the next format.
        advanceSource();
      }
    }
  };

  const onCanPlay = () => {
    audio.removeEventListener("canplay", onCanPlay);
    void attemptPlay();
  };

  audio.addEventListener("canplay", onCanPlay);
  audio.addEventListener("error", advanceSource);
  audio.src = SPLASH_SOUND_SOURCES[sourceIndex]!;
  audio.load();
  void attemptPlay();
  armGesture();

  return () => {
    finish();
    audio.removeEventListener("canplay", onCanPlay);
    audio.removeEventListener("error", advanceSource);
    try {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    } catch {
      // ignore teardown errors
    }
  };
}
