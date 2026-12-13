// Roll, the film canister who lives in the darkroom. Pure SVG + CSS; the mood follows the studio's state.
export type Mood = "idle" | "busy" | "happy" | "oops";

export function Roll({ mood = "idle", size = 32, className = "" }: { mood?: Mood; size?: number; className?: string }) {
  return (
    <svg className={`roll ${className}`} data-mood={mood} width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <g className="roll-body">
        {/* film leader, out of the slot on the right */}
        <g className="roll-leader">
          <path d="M46 40 h11 q4 0 4 4 v4 q0 3 -3 3 h-12 z" fill="#3a2a1f" />
          <rect x="49" y="42.2" width="2.6" height="2" rx="0.6" fill="#f3e7d4" />
          <rect x="54" y="42.2" width="2.6" height="2" rx="0.6" fill="#f3e7d4" />
          <rect x="49" y="47.4" width="2.6" height="2" rx="0.6" fill="#f3e7d4" />
          <rect x="54" y="47.4" width="2.6" height="2" rx="0.6" fill="#f3e7d4" />
        </g>
        {/* spool and caps */}
        <rect x="27.5" y="2.5" width="9" height="6" rx="1.8" fill="#2b211b" />
        <rect x="15" y="7" width="34" height="7" rx="2.5" fill="#2b211b" />
        <rect x="16" y="13" width="32" height="38" rx="3" fill="#dc3f28" />
        <rect x="16" y="13" width="5" height="38" fill="#fff" opacity="0.18" />
        <rect x="15" y="50" width="34" height="7" rx="2.5" fill="#2b211b" />
        {/* label band with the face */}
        <rect x="16" y="20" width="32" height="22" fill="#fbf3e6" />
        <g className="roll-face">
          <g className="roll-eyes">
            <ellipse className="roll-eye" cx="26" cy="29" rx="2.4" ry="3" fill="#2b211b" />
            <ellipse className="roll-eye" cx="38" cy="29" rx="2.4" ry="3" fill="#2b211b" />
          </g>
          <path className="roll-happy-eyes" d="M23.2 30 q2.8 -4 5.6 0 M35.2 30 q2.8 -4 5.6 0" stroke="#2b211b" strokeWidth="2" fill="none" strokeLinecap="round" />
          <path className="roll-oops-eyes" d="M23.5 27 l5 4 M28.5 27 l-5 4 M35.5 27 l5 4 M40.5 27 l-5 4" stroke="#2b211b" strokeWidth="1.9" strokeLinecap="round" />
          <circle cx="22.5" cy="34.5" r="2" fill="#f2a08f" opacity="0.8" />
          <circle cx="41.5" cy="34.5" r="2" fill="#f2a08f" opacity="0.8" />
          <path className="roll-smile" d="M28.5 34.5 q3.5 3.4 7 0" stroke="#2b211b" strokeWidth="1.9" fill="none" strokeLinecap="round" />
          <ellipse className="roll-o" cx="32" cy="36" rx="2" ry="2.3" fill="#2b211b" />
          <path className="roll-frown" d="M28.5 37.5 q3.5 -3 7 0" stroke="#2b211b" strokeWidth="1.9" fill="none" strokeLinecap="round" />
        </g>
        {/* little feet */}
        <ellipse cx="24" cy="59.5" rx="4" ry="2.2" fill="#2b211b" />
        <ellipse cx="40" cy="59.5" rx="4" ry="2.2" fill="#2b211b" />
      </g>
      <g className="roll-spark">
        <path d="M8 14 l1.6 3.6 3.6 1.6 -3.6 1.6 -1.6 3.6 -1.6 -3.6 -3.6 -1.6 3.6 -1.6z" fill="#f2b632" />
        <path d="M56 8 l1.1 2.4 2.4 1.1 -2.4 1.1 -1.1 2.4 -1.1 -2.4 -2.4 -1.1 2.4 -1.1z" fill="#f2b632" />
      </g>
    </svg>
  );
}
