/** The face of aka: a small round creature with two ears that sprouts an idea. It takes the colour of the text around it, and `--aka-face` for its eyes and mouth. Its name stands beside it or in the label of the button. */
export function AkaMark({ size = 24 }: { size?: number }) {
  return <svg className="aka-mark" width={size} height={size} viewBox="0 0 48 48" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M24 12C24 8 25.500 5.500 28.500 4.500" stroke="currentColor" strokeWidth="2.600" /><circle cx="30" cy="4.600" r="2.800" fill="currentColor" />
    <path d="M9 22C6.500 14.500 7.500 9.500 10.500 9C13.500 8.600 16.500 11 18.500 13.500C22 12.300 26 12.300 29.500 13.500C31.500 11 34.500 8.600 37.500 9C40.500 9.500 41.500 14.500 39 22C41.500 25 42.500 28.500 42 32C41 39.500 33.500 44 24 44C14.500 44 7 39.500 6 32C5.500 28.500 6.500 25 9 22Z" fill="currentColor" />
    <g className="aka-eyes" fill="var(--aka-face)"><ellipse cx="16.500" cy="27.500" rx="3.400" ry="4.200" /><ellipse cx="31.500" cy="27.500" rx="3.400" ry="4.200" /></g>
    <g fill="currentColor"><circle cx="17.700" cy="25.900" r="1.300" /><circle cx="32.700" cy="25.900" r="1.300" /></g>
    <path d="M20.500 33.500C21.300 35.600 23.200 35.600 24 33.800C24.800 35.600 26.700 35.600 27.500 33.500" stroke="var(--aka-face)" strokeWidth="2" />
    <g fill="var(--aka-face)" opacity="0.350"><ellipse cx="11.500" cy="33.500" rx="2.600" ry="1.600" /><ellipse cx="36.500" cy="33.500" rx="2.600" ry="1.600" /></g>
  </svg>
}
