export function BrandHeader({ where }: { where: string }) {
  return (
    <header className="header">
      <svg aria-hidden="true" width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="#1E5AA8" strokeWidth="2" strokeLinecap="round">
        <path d="M3 17c3-3 5-3 8 0s5 3 8 0 5-3 6-1" />
        <path d="M3 11c3-3 5-3 8 0s5 3 8 0 5-3 6-1" />
      </svg>
      <span className="brand">Brightwater Labs</span>
      <span className="where">{where}</span>
    </header>
  );
}
