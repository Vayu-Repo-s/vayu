import type { SVGProps } from "react";

/**
 * Vayu AI mascot (from VayuAIMascot.svg, a template image): a round face with
 * two eyes cut out. Drawn in currentColor so it takes the surrounding text colour.
 */
export function VayuMascot(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path
        fillRule="evenodd"
        d="M12 1.8C17.9 1.8 22.5 6.3 22.5 12.1C22.5 18.1 18.2 22.2 12.2 22.2C6.2 22.2 1.5 18.1 1.5 12.4C1.5 6.5 6 1.8 12 1.8ZM10.5 10.2C10.2 9.55 10.48 8.77 11.13 8.47C11.78 8.17 12.55 8.45 12.85 9.1L14.08 11.74C14.38 12.39 14.1 13.17 13.45 13.47C12.8 13.77 12.03 13.49 11.73 12.84ZM15.13 8.68C14.84 8.06 15.11 7.33 15.73 7.04C16.35 6.75 17.08 7.02 17.37 7.64L18.47 10C18.76 10.62 18.49 11.35 17.87 11.64C17.25 11.93 16.52 11.66 16.23 11.04Z"
      />
    </svg>
  );
}
