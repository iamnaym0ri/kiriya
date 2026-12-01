export default function Icon() {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <rect x="6" y="12" width="52" height="44" rx="10" fill="#b9a3e3" />
      {[0, 1, 2, 3].map((col) =>
        [0, 1, 2].map((row) => {
          const owner = (row === 2 && col < 3) || (row === 1 && col === 1) ? "#ec5f95" : row === 2 || (row === 1 && col === 2) ? "#6f74d8" : "#f6f0fb";
          return <circle key={`${col}-${row}`} cx={15 + col * 11.4} cy={22 + row * 12} r="4.6" fill={owner} />;
        }),
      )}
      <circle cx="49" cy="7" r="5" fill="#ec5f95" />
    </svg>
  );
}
