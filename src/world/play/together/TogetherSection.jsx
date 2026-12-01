import { DUO_GAMES, KINDS } from "./registry.js";
import { useDuoSummary } from "./useDuo.js";
import "./together.css";

// Play together (Josh, 2026-11-30; docs/refactor/TOGETHER.md): the games for the two of them, in
// three rows (head to head, just for fun, team us). Each tile says where its match is: your turn,
// their turn, or the score. A "your move" card on top when something is waiting for this person.
export default function TogetherSection({ onOpen, seen, ready }) {
  const summary = useDuoSummary({ enabled: DUO_GAMES.length > 0 });
  if (!DUO_GAMES.length) return null;
  const data = summary.data;
  const me = data?.me ?? null;
  const them = me === "kiriya" ? "admin" : "kiriya";
  const themName = data?.names?.[them] ?? "";
  const waiting = DUO_GAMES.filter((game) => data?.games?.[game.id]?.live?.yourTurn);
  const playingNow = data?.them?.game ? DUO_GAMES.find((game) => game.id === data.them.game) : null;
  const rows = KINDS.map((kind) => ({ ...kind, games: DUO_GAMES.filter((game) => game.kind === kind.id) })).filter((row) => row.games.length);

  return (
    <section className="duo-section" aria-labelledby="duo-section-title">
      <header className="duo-section__head">
        <h2 className="duo-section__title" id="duo-section-title">
          play together
        </h2>
        <span className="duo-section__blurb">{themName ? `games for you and ${themName.toLowerCase()} ♡` : "games for the two of you ♡"}</span>
      </header>

      {waiting.length > 0 && (
        <button type="button" className="duo-section__waiting" onClick={() => onOpen(waiting[0].id)}>
          <span className="duo-section__ping" aria-hidden="true" />
          <span>
            your move in <strong>{waiting[0].title}</strong>
            {waiting.length > 1 ? ` + ${waiting.length - 1} more` : ""}
          </span>
          <span aria-hidden="true">›</span>
        </button>
      )}
      {!waiting.length && playingNow && (
        <button type="button" className="duo-section__waiting" data-tone="them" onClick={() => onOpen(playingNow.id)}>
          <span className="duo-section__ping" aria-hidden="true" />
          <span>
            {themName.toLowerCase()} is in <strong>{playingNow.title}</strong> right now
          </span>
          <span aria-hidden="true">›</span>
        </button>
      )}

      {rows.map((row) => (
        <section key={row.id} className="play-shelf duo-row" data-shelf={`duo-${row.id}`} aria-labelledby={`duo-row-${row.id}`}>
          <header className="play-shelf__head">
            <span className="play-shelf__mark" aria-hidden="true">
              {row.mark}
            </span>
            <h3 id={`duo-row-${row.id}`}>{row.title}</h3>
            <span className="play-shelf__blurb">{row.blurb}</span>
          </header>
          <ul className="play-shelf__row app-bleed" data-few={row.games.length < 3 || undefined}>
            {row.games.map((game) => {
              const Icon = game.Icon;
              const entry = data?.games?.[game.id];
              const chip = chipFor(game, entry, { me, them, themName });
              const isNew = ready && !entry?.live && !entry?.stats?.played && !seen?.has(game.id);
              return (
                <li key={game.id}>
                  <button type="button" className="play-tile duo-tile" onClick={() => onOpen(game.id)} aria-label={`${game.title}. ${chip?.label ?? game.blurb ?? ""}`}>
                    <span className="play-tile__art" aria-hidden="true">
                      {Icon ? <Icon /> : <span className="play-tile__glyph">{row.mark}</span>}
                      {isNew && <span className="play-tile__new">new</span>}
                      {chip && (
                        <span className="duo-tile__chip" data-tone={chip.tone}>
                          {chip.text}
                        </span>
                      )}
                    </span>
                    <span className="play-tile__text" aria-hidden="true">
                      <strong>{game.title}</strong>
                      {game.blurb && <span>{game.blurb}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </section>
  );
}

/** What the tile's corner says: your turn, their turn, or the score so far. */
function chipFor(game, entry, { me, them, themName }) {
  if (!entry || !me) return null;
  const live = entry.live;
  if (live?.yourTurn) return { tone: "you", text: live.turn === "both" ? "your move" : "your turn", label: "your turn" };
  if (live) return { tone: "them", text: `${themName.toLowerCase()}’s turn`, label: `${themName}’s turn` };
  const stats = entry.stats;
  if (!stats?.played) return null;
  if (game.kind === "versus") return { tone: "score", text: `${stats[me]} – ${stats[them]}`, label: `you ${stats[me]}, ${themName} ${stats[them]}` };
  if (stats.best != null) return { tone: "score", text: `best ${stats.best}`, label: `best ${stats.best}` };
  return { tone: "score", text: `played ${stats.played}`, label: `played ${stats.played} times` };
}
