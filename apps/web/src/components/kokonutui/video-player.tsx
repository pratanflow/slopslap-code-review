"use client";

/**
 * @author: @dorianbaffier
 * @description: Clip Trimmer (the frame) and Synced Transcript (the player)
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: plays a real video in place of a simulated clip. The trimming and the transcript are gone. Slows down
 * instead of speeding up, and has a full screen. Another part of the page can start it at any moment.
 */

import { Maximize, Pause, Play } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils";

const SPEEDS = [1, 0.5, 0.25];
const CHIP =
  "h-7 shrink-0 rounded-full border border-zinc-200 text-xs font-medium outline-none transition-colors duration-150 ease-out hover:bg-zinc-100 focus-visible:ring-2 focus-visible:ring-zinc-400";

function formatTime(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export interface VideoPlayerHandle {
  playFrom: (seconds: number) => void;
}

interface VideoPlayerProps {
  ref?: Ref<VideoPlayerHandle>;
  src: string;
  /** Shown until the video starts. */
  poster: string;
  /** What the video shows, for people who cannot see it. */
  label: string;
}

/** A video without sound. Its controls are below the picture, so that they hide nothing. */
export default function VideoPlayer({ ref, src, poster, label }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [speedIndex, setSpeedIndex] = useState(0);
  const rate = SPEEDS[speedIndex]!;

  // "timeupdate" comes only a few times a second, which looks like stutter in a short video.
  useEffect(() => {
    if (!playing) {
      return;
    }
    let frame = 0;
    const tick = () => {
      setTime(videoRef.current?.currentTime ?? 0);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  // React has no property for this event.
  useEffect(() => {
    const update = () =>
      setFullscreen(
        videoRef.current !== null &&
          document.fullscreenElement === videoRef.current
      );
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  useImperativeHandle(ref, () => ({
    playFrom(seconds) {
      const video = videoRef.current;
      if (!video) {
        return;
      }
      video.currentTime = seconds;
      video.play().catch(() => {});
    },
  }));

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (video.paused) {
      // It is rejected if the video cannot load, which "error" reports, or if a pause follows at once.
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  };

  const seek = (seconds: number) => {
    const video = videoRef.current;
    if (!video || duration === 0) {
      return;
    }
    const next = Math.min(duration, Math.max(0, seconds));
    video.currentTime = next;
    setTime(next);
    setStarted(true);
  };

  const changeSpeed = () => {
    const next = (speedIndex + 1) % SPEEDS.length;
    setSpeedIndex(next);
    if (videoRef.current) {
      videoRef.current.playbackRate = SPEEDS[next]!;
    }
  };

  const openFullscreen = () => {
    const video = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;
    // Safari on an iPhone only has its own method.
    if (video?.requestFullscreen) {
      video.requestFullscreen().catch(() => {});
    } else {
      video?.webkitEnterFullscreen?.();
    }
  };

  const handleProgress = (event: PointerEvent<HTMLDivElement>) => {
    if (event.type === "pointerdown") {
      event.currentTarget.setPointerCapture(event.pointerId);
    } else if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    seek(((event.clientX - rect.left) / rect.width) * duration);
  };

  const handleProgressKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = {
      ArrowLeft: -0.5,
      ArrowDown: -0.5,
      ArrowRight: 0.5,
      ArrowUp: 0.5,
      Home: -duration,
      End: duration,
    };
    if (event.key === " ") {
      event.preventDefault();
      togglePlay();
      return;
    }
    const move = moves[event.key];
    if (move !== undefined) {
      event.preventDefault();
      seek(time + move);
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-zinc-200">
      <div className="relative aspect-video bg-zinc-100">
        {/* It has no sound, so it needs no captions. In full screen, the bar below is out of sight. */}
        <video
          aria-label={label}
          className="size-full cursor-pointer"
          controls={fullscreen}
          muted
          onClick={fullscreen ? undefined : togglePlay}
          onDurationChange={(event) => {
            const { duration: length } = event.currentTarget;
            setDuration(Number.isFinite(length) ? length : 0);
          }}
          onError={() => setFailed(true)}
          onPause={(event) => {
            setPlaying(false);
            setTime(event.currentTarget.currentTime);
          }}
          onPlay={() => {
            setPlaying(true);
            setStarted(true);
          }}
          onSeeked={(event) => setTime(event.currentTarget.currentTime)}
          playsInline
          poster={poster}
          preload="metadata"
          ref={videoRef}
          src={src}
        />
        {!(started || failed) && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-3 bottom-3 flex items-center gap-1.5 rounded-full bg-[#000]/60 py-1.5 pr-3 pl-2.5 font-medium text-[#fff] text-xs tabular-nums"
          >
            <Play className="size-3" fill="currentColor" />
            {duration > 0 ? formatTime(Math.ceil(duration)) : "Play"}
          </span>
        )}
      </div>

      <div className="flex items-center gap-3 border-zinc-200 border-t px-3 py-2.5">
        <button
          aria-label={playing ? "Pause" : "Play"}
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-white outline-none transition-colors duration-150 ease-out hover:bg-zinc-700 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-offset-2 disabled:opacity-50"
          disabled={failed}
          onClick={togglePlay}
          type="button"
        >
          {playing ? (
            <Pause aria-hidden className="size-4" fill="currentColor" />
          ) : (
            <Play
              aria-hidden
              className="size-4 translate-x-px"
              fill="currentColor"
            />
          )}
        </button>
        {failed ? (
          <p className="text-sm text-zinc-600" role="status">
            The video could not be loaded. Reload the page to try again.
          </p>
        ) : (
          <>
            <span className="text-xs text-zinc-500 tabular-nums">
              {formatTime(time)}
            </span>
            <div
              aria-label="Seek"
              aria-valuemax={Math.ceil(duration)}
              aria-valuemin={0}
              aria-valuenow={Math.round(time)}
              aria-valuetext={`${formatTime(time)} of ${formatTime(Math.ceil(duration))}`}
              className="relative flex h-6 min-w-0 flex-1 cursor-pointer touch-none items-center rounded outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
              onKeyDown={handleProgressKey}
              onPointerDown={handleProgress}
              onPointerMove={handleProgress}
              role="slider"
              tabIndex={0}
            >
              <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-200">
                <div
                  className="h-full w-full origin-left rounded-full bg-zinc-900"
                  style={{
                    transform: `scaleX(${duration > 0 ? time / duration : 0})`,
                  }}
                />
              </div>
            </div>
            <span className="text-xs text-zinc-500 tabular-nums">
              {formatTime(Math.ceil(duration))}
            </span>
            <button
              aria-label={`Playback speed ${rate}x`}
              className={cn(CHIP, "px-2.5 tabular-nums")}
              onClick={changeSpeed}
              type="button"
            >
              {rate}×
            </button>
            <button
              aria-label="Full screen"
              className={cn(CHIP, "flex w-7 items-center justify-center")}
              onClick={openFullscreen}
              type="button"
            >
              <Maximize aria-hidden className="size-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
