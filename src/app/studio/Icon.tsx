// A handful of line icons, drawn here (no icon dependency).
const P: Record<string, string> = {
  image: "M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15 9.5a1.5 1.5 0 1 0 0-.01",
  lock: "M6 11h12v9H6z M9 11V8a3 3 0 0 1 6 0v3",
  undo: "M9 7L5 11l4 4 M5 11h9a5 5 0 0 1 0 10h-3",
  redo: "M15 7l4 4-4 4 M19 11h-9a5 5 0 0 0 0 10h3",
  download: "M12 4v11 M7 10l5 5 5-5 M5 20h14",
  enter: "M5 12h13 M13 7l5 5-5 5",
  stop: "M7 7h10v10H7z",
  split: "M9 6l-4 6 4 6 M15 6l4 6-4 6",
  bookmark: "M7 4h10v16l-5-4-5 4z",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
};

export function Icon({ name }: { name: keyof typeof P | string }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={P[name] ?? ""} />
    </svg>
  );
}
