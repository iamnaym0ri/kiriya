// Play together's games (docs/refactor/TOGETHER.md): every `games/<game-id>/index.js`
// default-exports its card. Cards load eagerly (they're tiny); a game's screen loads when it opens.
// Its rules live in shared/duo/<game-id>.js (the server is the referee) under the same id.
const modules = import.meta.glob("./games/*/index.js", { eager: true });

export const KINDS = [
  // "\uFE0E" draws the swords as a text symbol in the row's colour, not as grey emoji metal.
  { id: "versus", title: "head to head", blurb: "who’s better? (≖‿≖)", mark: "⚔\uFE0E" },
  { id: "fun", title: "just for fun", blurb: "silly, sweet, no keeping score", mark: "✿" },
  { id: "team", title: "team us", blurb: "win or lose together", mark: "♡" },
];
const KIND_ORDER = new Map(KINDS.map((kind, index) => [kind.id, index]));

export const DUO_GAMES = Object.values(modules)
  .map((module) => module.default)
  .filter((game) => game?.id && KIND_ORDER.has(game.kind) && typeof game.load === "function" && (import.meta.env.DEV || !game.devOnly))
  .sort((a, b) => (a.order ?? 50) - (b.order ?? 50) || String(a.title).localeCompare(String(b.title)));

export const duoGameById = (id) => DUO_GAMES.find((game) => game.id === id) ?? null;
