// What a player shows of its video, and what its keys do with it.

/** Until it has played, nobody knows how long a frame of it is. */
const USUAL_FRAME = 1 / 30;
/** What an arrow goes by, in seconds. */
export const LEAP = 5;
const LOUDER = 0.1;
export const SPEEDS = [0.25, 0.5, 1, 1.5, 2] as const;

export interface VideoState {
  readonly isPlaying: boolean;
  /** In seconds, as of `duration`, which is 0 while that is not known. */
  readonly time: number;
  readonly duration: number;
  readonly speed: number;
  readonly isLooping: boolean;
  /** 0 where it is muted. */
  readonly volume: number;
  readonly hasSound: boolean;
}

export const NOTHING_YET: VideoState = {
  isPlaying: false,
  time: 0,
  duration: 0,
  speed: 1,
  isLooping: false,
  volume: 1,
  hasSound: false,
};

/** Each browser says it in its own way, and Chromium only once it has read some of the sound. */
interface MaySound {
  readonly audioTracks?: { readonly length: number };
  readonly mozHasAudio?: boolean;
  readonly webkitAudioDecodedByteCount?: number;
}
const hasSound = (video: HTMLMediaElement & MaySound): boolean =>
  (video.audioTracks?.length ?? 0) > 0 || video.mozHasAudio === true || (video.webkitAudioDecodedByteCount ?? 0) > 0;

export const stateOf = (video: HTMLMediaElement, before: VideoState): VideoState => ({
  isPlaying: !video.paused && !video.ended,
  time: video.currentTime,
  duration: Number.isFinite(video.duration) ? video.duration : 0,
  speed: video.playbackRate,
  isLooping: video.loop,
  volume: video.muted ? 0 : video.volume,
  hasSound: before.hasSound || hasSound(video),
});

/** How far it is loaded from where it is, in seconds. */
export function loadedUpTo({ buffered, currentTime }: HTMLMediaElement): number {
  for (let index = 0; index < buffered.length; index += 1) {
    if (buffered.start(index) <= currentTime + USUAL_FRAME && buffered.end(index) >= currentTime) {
      return buffered.end(index);
    }
  }
  return currentTime;
}

const endOf = ({ duration }: HTMLMediaElement): number => (Number.isFinite(duration) ? duration : 0);
export const goTo = (video: HTMLVideoElement, seconds: number): void => {
  video.currentTime = Math.min(endOf(video), Math.max(0, seconds));
};

export const toggle = (video: HTMLMediaElement): void => {
  if (video.paused) {
    // What keeps it from playing is told as an error of the element, or the browser wants a press.
    video.play().catch(() => undefined);
  } else {
    video.pause();
  }
};

export const setVolume = (video: HTMLVideoElement, volume: number): void => {
  const next = Math.min(1, Math.max(0, volume));
  video.muted = next === 0;
  if (next > 0) {
    video.volume = next;
  }
};

const frames = new WeakMap<HTMLVideoElement, number>();
/** Learns how long a frame of it is as it plays, until what it answers is called. */
export function learnFrames(video: HTMLVideoElement): () => void {
  if (!("requestVideoFrameCallback" in video)) {
    return () => undefined;
  }
  let last: number | undefined;
  const onFrame: VideoFrameRequestCallback = (_now, { mediaTime }) => {
    const took = last === undefined ? 0 : mediaTime - last;
    last = mediaTime;
    // Some are left out on a busy machine, and a jump says nothing: the shortest is right.
    if (took > 1 / 241 && took < (frames.get(video) ?? 0.2)) {
      frames.set(video, took);
    }
    asked = video.requestVideoFrameCallback(onFrame);
  };
  let asked = video.requestVideoFrameCallback(onFrame);
  return () => {
    video.cancelVideoFrameCallback(asked);
  };
}

export const stepFrame = (video: HTMLVideoElement, by: 1 | -1): void => {
  video.pause();
  goTo(video, video.currentTime + by * (frames.get(video) ?? USUAL_FRAME));
};

interface KeyPress {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}

/** Does what a key is for, as people know it from elsewhere. Answers whether it is for anything. */
export function pressKey(
  video: HTMLVideoElement,
  { key, code, ctrlKey, metaKey, altKey }: KeyPress,
  toggleFullscreen: () => void,
): boolean {
  if (ctrlKey || metaKey || altKey) {
    return false;
  }
  // The letters by their place too, for who writes in another script.
  switch (key.length === 1 && key !== " " && /^(?:Key|Comma|Period)/.test(code) ? code : key) {
    case " ":
    case "KeyK":
      toggle(video);
      return true;
    case "ArrowLeft":
    case "ArrowRight":
      goTo(video, video.currentTime + (key === "ArrowLeft" ? -LEAP : LEAP));
      return true;
    case "ArrowUp":
    case "ArrowDown":
      setVolume(video, (video.muted ? 0 : video.volume) + (key === "ArrowUp" ? LOUDER : -LOUDER));
      return true;
    case "Home":
      goTo(video, 0);
      return true;
    case "End":
      goTo(video, endOf(video));
      return true;
    case "Comma":
    case "Period":
      stepFrame(video, code === "Comma" ? -1 : 1);
      return true;
    case "KeyL":
      video.loop = !video.loop;
      video.dispatchEvent(new Event("loopchange"));
      return true;
    case "KeyM":
      video.muted = !video.muted;
      return true;
    case "KeyF":
      toggleFullscreen();
      return true;
    default:
      return false;
  }
}

/** `1:04`, and with hours where there are some. */
export function sayTime(seconds: number): string {
  const whole = Math.floor(seconds + 0.001);
  const [hours, minutes] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60];
  const rest = String(whole % 60).padStart(2, "0");
  return hours === 0 ? `${minutes}:${rest}` : `${hours}:${String(minutes).padStart(2, "0")}:${rest}`;
}
