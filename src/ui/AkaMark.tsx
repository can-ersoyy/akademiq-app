/** The face of aka: a simple robot head. It takes the colour of the text around it, and `--aka-face` for its eyes and mouth. Its name stands beside it or in the label of the button. */
export function AkaMark({ size = 24 }: { size?: number }) {
  return <svg className="aka-mark" width={size} height={size} viewBox="0 0 48 48" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="24" y1="14" x2="24" y2="8.5" stroke="currentColor" strokeWidth="2.8" />
    <circle cx="24" cy="6" r="2.8" fill="currentColor" />
    <rect x="4" y="22" width="4" height="10" rx="2" fill="currentColor" />
    <rect x="40" y="22" width="4" height="10" rx="2" fill="currentColor" />
    <rect x="9" y="14" width="30" height="26" rx="7" fill="currentColor" />
    <g className="aka-eyes" fill="var(--aka-face)"><circle cx="18" cy="25" r="3" /><circle cx="30" cy="25" r="3" /></g>
    <rect x="18" y="32.5" width="12" height="2.6" rx="1.3" fill="var(--aka-face)" />
  </svg>
}
