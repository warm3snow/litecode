export function BrandMark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="brand-mark">
      <rect x="2" y="2" width="60" height="60" rx="15" fill="#18181b" />
      <path d="M19 20.5 L33.5 32 L19 43.5" fill="none" stroke="#ffffff" strokeWidth="6.2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="37" y="38" width="14" height="6" rx="3" fill="#ff6a3d" />
      <circle cx="48" cy="15" r="4.5" fill="#3ecf8e" />
    </svg>
  );
}
