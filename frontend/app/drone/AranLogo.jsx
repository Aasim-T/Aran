export default function AranLogo({ size = 28 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="aran-mark"
    >
      {/* Chamfered flight-recorder enclosure */}
      <path
        d="M5 2.5H20L25.5 8V23C25.5 24.3807 24.3807 25.5 23 25.5H5C3.61929 25.5 2.5 24.3807 2.5 23V5C2.5 3.61929 3.61929 2.5 5 2.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeOpacity="0.42"
      />
      {/* Calibrated aperture corners */}
      <path
        d="M7 9V7H9M19 7H21V9M7 19V21H9M19 21H21V19"
        stroke="var(--accent-primary)"
        strokeWidth="1.5"
        strokeLinecap="square"
      />
      {/* Ascending flight trajectory vector & sealed baseline */}
      <path
        d="M8.5 17.5L14 9.5L19.5 17.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
      <path
        d="M11 15.5H17"
        stroke="var(--accent-primary)"
        strokeWidth="1.8"
        strokeLinecap="square"
      />
    </svg>
  );
}
