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
      {/* Swept aerospace delta & optical flight-corridor arc (unboxed, non-shield) */}
      <path
        d="M4.5 18.5C6.8 11.2 11.8 6.8 18.5 5.2"
        stroke="#9DBBFF"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M7.5 22L14.5 6.5L22.5 22L15.2 18.2L7.5 22Z"
        stroke="#F1F3F6"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <circle cx="14.8" cy="14.6" r="2" fill="#9DBBFF" />
    </svg>
  );
}
