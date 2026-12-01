export default function Icon() {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <rect x="4" y="12" width="22" height="12" rx="6" fill="#ffdbe8" />
      <rect x="38" y="12" width="22" height="12" rx="6" fill="#e1e2fb" />
      <rect x="10" y="28" width="18" height="11" rx="5.5" fill="#ffdbe8" />
      <rect x="36" y="28" width="18" height="11" rx="5.5" fill="#e1e2fb" />
      <g transform="translate(32 50)">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <ellipse key={i} cx="0" cy="-7" rx="4.6" ry="7" fill={i % 2 ? "#6f74d8" : "#ec5f95"} opacity="0.85" transform={`rotate(${i * 60})`} />
        ))}
        <circle r="4.6" fill="#fff9fd" />
      </g>
      <path d="M26 18h12M28 33.5h8" stroke="#c9b6d6" strokeWidth="2" strokeLinecap="round" strokeDasharray="1 4" />
    </svg>
  );
}
