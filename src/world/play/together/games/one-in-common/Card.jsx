import { memo } from "react";
import { SYMBOLS } from "../../../../../../shared/duo/one-in-common.js";
import { cardLayout } from "./layout.js";

/**
 * One round card. `card` is { id, symbols } from the rules' view (null draws the back). Pictures
 * are buttons when `onTap` is given; `glow` lights one up (the one in common), `picked` marks a tap
 * on its way to the server, `wrong` wobbles a slip, `owner` tints the rim (whose card it is).
 */
function Card({ card, seed, owner, label, onTap, glow = null, glowBy, picked = null, wrong = null, disabled = false, state, className = "", style }) {
  if (!card) {
    return (
      <div className={`oic-card oic-card--back ${className}`.trim()} data-owner={owner} data-state={state} style={style} aria-label={label ?? "a card, face down"} role="img">
        <span className="oic-card__back" aria-hidden="true">
          <span>♡</span>
        </span>
      </div>
    );
  }
  const layout = cardLayout(seed, card.id);
  return (
    <div className={`oic-card ${className}`.trim()} data-owner={owner} data-state={state} data-glow-by={glowBy} style={style} role="group" aria-label={label}>
      {layout.map((slot) => {
        const symbol = card.symbols[slot.pick];
        const info = SYMBOLS[symbol];
        const style = { left: `${slot.x}%`, top: `${slot.y}%`, "--s": slot.size, "--r": `${slot.rot}deg` };
        const flags = { "data-glow": glow === symbol || undefined, "data-picked": picked === symbol || undefined, "data-wrong": wrong === symbol || undefined };
        return onTap ? (
          <button
            key={slot.pick}
            type="button"
            className="oic-sym"
            style={style}
            {...flags}
            aria-label={info?.name}
            aria-disabled={disabled || undefined}
            onPointerDown={(event) => {
              // Pointer down, not click: in a race every millisecond counts.
              if (event.button !== 0 || disabled) return;
              event.preventDefault();
              onTap(symbol);
            }}
            onClick={(event) => {
              // Keyboards and VoiceOver (no pointer down before the click).
              if (event.detail === 0 && !disabled) onTap(symbol);
            }}
          >
            <span className="oic-sym__glyph">{info?.emoji}</span>
          </button>
        ) : (
          <span key={slot.pick} className="oic-sym" style={style} {...flags} aria-label={info?.name} role="img">
            <span className="oic-sym__glyph">{info?.emoji}</span>
          </span>
        );
      })}
    </div>
  );
}

export default memo(Card);
