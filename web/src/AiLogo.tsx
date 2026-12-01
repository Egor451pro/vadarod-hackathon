import { useId } from "react";

export function AiLogo({ size = 28 }: { size?: number }) {
  const gradId = `ai-logo-${useId().replace(/:/g, "")}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 240 240"
      width={size}
      height={size}
      role="img"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="44" y1="195" x2="195" y2="43" gradientUnits="userSpaceOnUse">
          <stop stopColor="#DFFF00" />
          <stop offset=".42" stopColor="#00E676" />
          <stop offset="1" stopColor="#05C7F2" />
        </linearGradient>
      </defs>
      <circle
        cx="120"
        cy="120"
        r="86"
        fill="none"
        stroke={`url(#${gradId})`}
        strokeWidth="18"
        strokeLinecap="round"
        strokeDasharray="492 48"
        transform="rotate(-51 120 120)"
      />
      <path
        d="M76 131V109M105 156V84M134 143V97M163 127V113"
        fill="none"
        stroke={`url(#${gradId})`}
        strokeWidth="14"
        strokeLinecap="round"
      />
    </svg>
  );
}
