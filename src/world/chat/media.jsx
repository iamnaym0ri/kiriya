// Photos, videos and GIFs inside messages (round 3). Every picture is shown through useMediaUrl
// (src/lib/chatCrypto.js), never from media.url directly, and every tile reserves its space from the
// stored width and height, so nothing jumps while it loads.
import { useEffect, useMemo, useRef, useState } from "react";
import { useMediaUrl } from "../../lib/chatCrypto.js";
import { ChatIcon } from "./parts.jsx";
import { mosaic, soloRatio } from "./layout.js";
import { SpoilerPill, pointIn, useDust } from "./spoiler.jsx";

export { mosaic };

export const clock = (seconds = 0) => {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** A finished picture fades in over its reserved space (and over this phone's own preview). */
function useLoaded(src) {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => setLoaded(false), [src]);
  return [loaded, () => setLoaded(true)];
}

function Progress({ value }) {
  const r = 15;
  const c = 2 * Math.PI * r;
  return (
    <span className="tile__progress" aria-label={`uploading, ${Math.round(value)}%`}>
      <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true">
        <circle cx="18" cy="18" r={r} />
        <circle cx="18" cy="18" r={r} strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0.04, value / 100))} />
      </svg>
    </span>
  );
}

/**
 * One photo or video in a message. `onOpen(index, element, urls)` opens the viewer. A spoiler's
 * (`spoiler`: { shown, point }) is blurred under white dust until tapped; then it comes into focus
 * in a ring from the finger: a sharp copy over the blurred one, its round mask growing (Telegram-like).
 */
function Tile({ item, index, solo, onOpen, register, spoiler = null, onReveal }) {
  const isVideo = item.type === "video";
  const src = useMediaUrl(item);
  const posterEntry = useMemo(() => (isVideo && item.poster ? item.poster : null), [isVideo, item.poster]);
  const poster = useMediaUrl(posterEntry);
  const shown = isVideo ? poster : src;
  const [loaded, onLoad] = useLoaded(shown);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const box = useRef(null);
  const video = useRef(null);
  const local = isVideo ? item.poster?.localUrl : item.localUrl;
  const uploading = typeof item.progress === "number" && item.progress < 100;
  const canvas = useRef(null);
  const phase = useDust({
    shown: !spoiler || spoiler.shown,
    canvas,
    point: spoiler?.point,
    options: () => ({ density: 0.03, stillDensity: 0.08, max: 2600, size: [1.2, 1.9], speed: [8, 20], color: "#fff", ringMs: 500 }),
    onStart: (at) => {
      const node = box.current;
      const where = pointIn(at, node) ?? { x: (node?.clientWidth ?? 0) / 2, y: (node?.clientHeight ?? 0) / 2 };
      node?.style.setProperty("--sx", `${where.x.toFixed(1)}px`);
      node?.style.setProperty("--sy", `${where.y.toFixed(1)}px`);
      node?.style.setProperty("--sr", "0px");
    },
    onRing: (radius) => box.current?.style.setProperty("--sr", `${radius.toFixed(1)}px`),
  });
  const hidden = phase !== "shown";

  useEffect(() => {
    register?.(index, { src, poster, element: box.current });
  }, [register, index, src, poster]);

  // A solo video plays right in the bubble; one in a grid opens full screen.
  function tap(event) {
    if (uploading) return;
    // A spoiler: the first tap only shows it (every hidden part of the message at once).
    if (hidden) {
      event.stopPropagation();
      if (phase === "hidden" || phase === "covering") onReveal?.();
      return;
    }
    if (isVideo && solo && src) {
      event.stopPropagation();
      if (!playing) {
        setPlaying(true);
        requestAnimationFrame(() => video.current?.play?.()?.catch?.(() => setPlaying(false)));
      } else if (video.current?.paused) video.current.play().catch(() => {});
      else video.current?.pause();
      return;
    }
    onOpen?.(index, box.current);
  }

  return (
    <span
      ref={box}
      className="tile"
      data-type={item.type}
      data-loaded={loaded || undefined}
      data-playing={playing || undefined}
      data-spoiler={hidden ? phase : undefined}
      role="button"
      tabIndex={0}
      aria-label={hidden ? `a spoiler ${isVideo ? "video" : "photo"}, tap to see it` : isVideo ? `a video, ${clock(item.duration)}` : (item.alt ?? "a photo")}
      onClick={tap}
      onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && tap(event)}
    >
      {local && !loaded && <img className="tile__local" src={local} alt="" aria-hidden="true" draggable="false" />}
      {shown && <img className="tile__img" src={shown} alt="" draggable="false" decoding="async" loading="lazy" onLoad={onLoad} onError={onLoad} />}
      {phase === "revealing" && shown && <img className="tile__sharp" src={shown} alt="" aria-hidden="true" draggable="false" />}
      {isVideo && playing && src && (
        <video
          ref={video}
          className="tile__video"
          src={src}
          playsInline
          preload="auto"
          onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          onEnded={() => {
            setPlaying(false);
            setTime(0);
          }}
        />
      )}
      {hidden && <canvas ref={canvas} className="tile__dust" aria-hidden="true" />}
      {isVideo && !hidden && (
        <>
          {!playing && (
            <span className="tile__play" aria-hidden="true">
              <ChatIcon name="play" size={solo ? 26 : 20} />
            </span>
          )}
          <span className="tile__duration" aria-hidden="true">
            {playing ? `${clock(time)} / ${clock(item.duration)}` : clock(item.duration)}
          </span>
          {solo && playing && (
            <button
              type="button"
              className="tile__expand"
              aria-label="Watch full screen"
              onClick={(event) => {
                event.stopPropagation();
                video.current?.pause();
                setPlaying(false);
                onOpen?.(index, box.current);
              }}
            >
              <ChatIcon name="expand" size={18} />
            </button>
          )}
        </>
      )}
      {uploading && <Progress value={item.progress} />}
    </span>
  );
}

/**
 * The photos and videos of one message: a single one at the bubble's full width and its own shape
 * (very tall or very wide ones are gently capped), several in Discord's mosaic.
 */
export function Album({ items, onOpen, spoiler = null, onReveal }) {
  const urls = useRef([]);
  const register = useMemo(() => (index, value) => (urls.current[index] = value), []);
  const open = (index) =>
    onOpen?.(
      items.map((item, i) => ({
        type: item.type,
        src: urls.current[i]?.src ?? null,
        poster: urls.current[i]?.poster ?? null,
        thumb: item.type === "video" ? urls.current[i]?.poster : urls.current[i]?.src,
        width: item.width,
        height: item.height,
        alt: item.alt,
        element: urls.current[i]?.element,
      })),
      index,
    );
  const layout = mosaic(items.length);
  if (items.length === 1) {
    const [item] = items;
    const ratio = soloRatio(item.width, item.height);
    return (
      <div className="album album--solo" style={{ "--ar": ratio }}>
        <Tile item={item} index={0} solo onOpen={open} register={register} spoiler={spoiler} onReveal={onReveal} />
        {spoiler && <SpoilerPill shown={spoiler.shown} />}
      </div>
    );
  }
  if (layout === "feature")
    return (
      <div className="album album--feature">
        {items.map((item, i) => (
          <Tile key={i} item={item} index={i} onOpen={open} register={register} spoiler={spoiler} onReveal={onReveal} />
        ))}
        {spoiler && <SpoilerPill shown={spoiler.shown} />}
      </div>
    );
  let at = 0;
  return (
    <div className="album">
      {layout.map((count, row) => {
        const start = at;
        at += count;
        return (
          <div key={row} className="album__row" data-count={count}>
            {items.slice(start, start + count).map((item, i) => (
              <Tile key={start + i} item={item} index={start + i} onOpen={open} register={register} spoiler={spoiler} onReveal={onReveal} />
            ))}
          </div>
        );
      })}
      {spoiler && <SpoilerPill shown={spoiler.shown} />}
    </div>
  );
}

/** Plays only while on screen, so a long history of GIFs and videos costs nothing off screen. */
function useOnScreen(ref) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "120px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return visible;
}

/**
 * A GIF: GIPHY's full-size MP4 played as a muted, looping video (sharp and light), with a still as
 * its poster. Older messages only stored a small GIF; their GIPHY id still finds the better one.
 * When iOS won't start a video by itself (Low Power Mode refuses autoplay, even muted), and with
 * Reduce Motion on, it shows the animated image (`url`, GIPHY's WebP/GIF) instead, which plays by
 * itself the way GIFs do elsewhere on the phone (Josh, 2026-11-28: GIFs always play; iOS's own
 * "Auto-Play Animated Images" switch is where they stop).
 */
export function GifMedia({ media }) {
  const box = useRef(null);
  const onScreen = useOnScreen(box);
  const reduced = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const mp4Entry = useMemo(() => {
    const url = media.mp4 ?? (media.giphyId && /^[A-Za-z0-9]+$/.test(media.giphyId) ? `https://media.giphy.com/media/${media.giphyId}/giphy.mp4` : null);
    return url ? { url } : null;
  }, [media.mp4, media.giphyId]);
  const stillEntry = useMemo(() => (media.still ? { url: media.still } : null), [media.still]);
  const mp4 = useMediaUrl(mp4Entry);
  const still = useMediaUrl(stillEntry);
  const image = useMediaUrl(media);
  const [failed, setFailed] = useState(false);
  const video = useRef(null);
  // A refused play() (NotAllowedError) means no autoplay here: swap to the animated image. Pausing
  // while it starts (scrolled away) rejects with AbortError, which changes nothing.
  const start = (node) => node?.play?.()?.catch?.((error) => error?.name === "NotAllowedError" && setFailed(true));
  const ratio = media.width && media.height ? Math.min(2.4, Math.max(0.5, media.width / media.height)) : 4 / 3;
  useEffect(() => {
    const node = video.current;
    if (!node) return;
    if (onScreen) start(node);
    else node.pause?.();
  }, [onScreen, mp4]);
  return (
    <div ref={box} className="gif" style={{ "--ar": ratio }}>
      {mp4 && !failed && !reduced ? (
        <video
          ref={video}
          src={onScreen || video.current ? mp4 : undefined}
          poster={still ?? undefined}
          muted
          loop
          playsInline
          autoPlay
          preload="metadata"
          aria-label={media.alt ?? "a GIF"}
          onError={() => setFailed(true)}
          onCanPlay={(event) => onScreen && start(event.currentTarget)}
        />
      ) : (
        (image || still) && <img src={image ?? still} alt={media.alt ?? "a GIF"} loading="lazy" decoding="async" />
      )}
      <span className="gif__badge" aria-hidden="true">
        GIF
      </span>
    </div>
  );
}

/**
 * A sticker: the iPhone's own stickers and Genmoji (a see-through PNG, sealed like a photo), and the
 * old built-in and uploaded ones. No bubble, no box: just the sticker. What she just sent shows from
 * the phone's own copy until the stored one has loaded.
 */
export function StickerMedia({ media }) {
  const src = useMediaUrl(media);
  const [loaded, setLoaded] = useState(false);
  return (
    <div className="msg__sticker" data-loaded={loaded || undefined}>
      {media.localUrl && !loaded && <img className="msg__sticker-local" src={media.localUrl} alt="" aria-hidden="true" draggable="false" />}
      {src && <img src={src} alt={media.alt || "a sticker"} loading="lazy" decoding="async" draggable="false" onLoad={() => setLoaded(true)} />}
    </div>
  );
}

/** The tiny picture beside a quoted reply (its first photo, the video's poster or the GIF's still). */
export function QuoteThumb({ media, kind, className = "quote__thumb" }) {
  const entry = useMemo(() => {
    if (!media) return null;
    if (kind === "image") {
      const first = media.items?.[0] ?? media;
      return first?.type === "video" ? (first.poster ?? null) : first;
    }
    if (kind === "gif") return media.still ? { url: media.still } : media;
    if (kind === "sticker") return media;
    return null;
  }, [media, kind]);
  const src = useMediaUrl(entry);
  if (!src) return null;
  return <img className={className} src={src} alt="" aria-hidden="true" loading="lazy" decoding="async" />;
}
