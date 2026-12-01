import { forwardRef } from "react";
import { boatCells } from "../../../../../../shared/duo/paper-boats.js";

// One pond: the water and its grid, any boats on it, the pebbles that landed, and whatever is
// happening right now (an aim ring, a splash). Boats and marks are placed in pond units, so the
// same pond draws big (the one you're playing on) or small (the other one, in the corner).

/** A folded paper boat seen from above, `len` squares long, with a little face that stays upright. */
export function PaperBoat({ len, dir = "h", face = "happy" }) {
  const W = len * 40;
  const mid = W / 2;
  const reach = Math.min(W * 0.32, 30 + (len - 2) * 8);
  const shape = (
    <>
      <path className="pb-boat__hull" d={`M3.5 20 L13 6 H${W - 13} L${W - 3.5} 20 L${W - 13} 34 H13 Z`} />
      <path className="pb-boat__shade" d={`M13 34 L${mid - reach} 20 L${mid} 31 L${mid + reach} 20 L${W - 13} 34 Z`} />
      <path className="pb-boat__fold" d={`M${mid - reach} 20 L${mid} 8.5 L${mid + reach} 20 Z`} />
      <path className="pb-boat__fold pb-boat__fold--low" d={`M${mid - reach} 20 L${mid} 31 L${mid + reach} 20 Z`} />
      <path className="pb-boat__crease" d={`M13 6 L${mid - reach} 20 L13 34 M${W - 13} 6 L${mid + reach} 20 L${W - 13} 34 M${mid - reach} 20 H${mid + reach}`} />
    </>
  );
  const [fx, fy] = dir === "v" ? [20, mid] : [mid, 20];
  return (
    <svg className="pb-boat__art" viewBox={dir === "v" ? `0 0 40 ${W}` : `0 0 ${W} 40`} preserveAspectRatio="none" aria-hidden="true">
      {dir === "v" ? <g transform="translate(40 0) rotate(90)">{shape}</g> : shape}
      {face && (
        <g className="pb-boat__face" transform={`translate(${fx} ${fy})`}>
          {face === "sunk" ? (
            <path d="M-8 -3.5l3.5 3.5m0 -3.5l-3.5 3.5M4.5 -3.5l3.5 3.5m0 -3.5l-3.5 3.5" />
          ) : face === "oops" ? (
            <path d="M-8.5 -4l3.5 2.5l-3.5 2.5M8.5 -4l-3.5 2.5l3.5 2.5M-2.2 3.4q2.2 -1.6 4.4 0" />
          ) : (
            <>
              <circle cx="-6" cy="-1.5" r="1.9" />
              <circle cx="6" cy="-1.5" r="1.9" />
              <path d="M-2.6 2.2q2.6 2.6 5.2 0" />
            </>
          )}
          {face !== "sunk" && (
            <>
              <circle className="pb-boat__blush" cx="-9.5" cy="2.6" r="2.2" />
              <circle className="pb-boat__blush" cx="9.5" cy="2.6" r="2.2" />
            </>
          )}
        </g>
      )}
    </svg>
  );
}

/** Where a boat sits on a pond of `size`, in percentages. */
export function boatBox(boat, len, size) {
  const row = Math.floor(boat.at / size);
  const col = boat.at % size;
  const unit = 100 / size;
  return {
    left: `${col * unit}%`,
    top: `${row * unit}%`,
    width: `${(boat.dir === "v" ? 1 : len) * unit}%`,
    height: `${(boat.dir === "v" ? len : 1) * unit}%`,
  };
}
export const cellBox = (at, size) => boatBox({ at, dir: "h" }, 1, size);

/** A pebble that landed: a splash ring on water, a little bonk on a boat. */
export function Mark({ shot, size, fresh, onSunk }) {
  return (
    <span className="pb-mark" data-kind={shot.hit ? "hit" : "miss"} data-fresh={fresh || undefined} data-sunk={onSunk || undefined} style={cellBox(shot.at, size)} aria-hidden="true">
      <span className="pb-mark__dot" />
    </span>
  );
}

/** The splash, hit or sinking that plays once where a pebble lands. */
export function Splash({ at, size, kind }) {
  return (
    <span className="pb-splash" data-kind={kind} style={cellBox(at, size)} aria-hidden="true">
      <span className="pb-splash__ring" />
      <span className="pb-splash__ring pb-splash__ring--late" />
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} className="pb-splash__drop" style={{ "--i": i }} />
      ))}
      {kind !== "miss" && <span className="pb-splash__bonk" />}
    </span>
  );
}

function LilyPads() {
  return (
    <svg className="pb-pond__lilies" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <g className="pb-lily">
        <path d="M-2 95 a6.5 6.5 0 1 0 6.5 -6.5 l-0.8 5 z" />
        <path d="M97 -2 a5 5 0 1 0 5 5 l-4.2 -0.7 z" />
      </g>
    </svg>
  );
}

/**
 * The pond itself. `boats` are { boat, len, i, sunk?, reveal?, lifted? } and `shots` the pebbles on
 * it. Children draw on top (aim rings, splashes, the boat being dragged).
 */
export const Pond = forwardRef(function Pond({ size, boats = [], shots = [], hide, owner, className = "", children, label, ...rest }, ref) {
  // Pebbles on a boat that went down shrink to little dents, so its face still shows.
  const sunkCells = new Set(boats.filter((entry) => entry.sunk).flatMap((entry) => boatCells(entry.boat, entry.len, size) ?? []));
  return (
    <div ref={ref} className={`pb-pond ${className}`} style={{ "--n": size }} data-owner={owner} aria-label={label} {...rest}>
      <div className="pb-pond__water" aria-hidden="true">
        <LilyPads />
      </div>
      <div className="pb-pond__grid" aria-hidden="true" />
      {boats.map(({ boat, len, i, sunk, reveal, lifted, invalid, face, float, hop, wobble }) => (
        <span
          key={`boat-${i}`}
          className="pb-boat"
          data-i={i}
          data-dir={boat.dir}
          data-hop={hop || undefined}
          data-wobble={wobble || undefined}
          data-sunk={sunk || undefined}
          data-reveal={reveal || undefined}
          data-lifted={lifted || undefined}
          data-invalid={invalid || undefined}
          style={{ ...boatBox(boat, len, size), ...(float ? { left: `${float.x}px`, top: `${float.y}px` } : {}), "--len": len, "--i": i }}
        >
          <PaperBoat len={len} dir={boat.dir} face={face ?? (sunk ? "sunk" : "happy")} />
          {sunk && (
            <span className="pb-bubbles" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
        </span>
      ))}
      {shots.map((shot) => (hide?.has(shot.at) ? null : <Mark key={`shot-${shot.at}`} shot={shot} size={size} fresh={shot.fresh} onSunk={sunkCells.has(shot.at)} />))}
      {children}
    </div>
  );
});

/** Every square a list of boats covers. */
export function coveredBy(boats, fleet, size, skip = -1) {
  const taken = new Set();
  boats.forEach((boat, i) => {
    if (i === skip) return;
    for (const cell of boatCells(boat, fleet[i], size) ?? []) taken.add(cell);
  });
  return taken;
}
