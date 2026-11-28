import type { ThemeId } from "@gaolda/contracts";

export interface CamaraAbiertaMarkProps {
  theme: ThemeId;
  size?: number;
}

/**
 * Monochrome + ice-blue Camera-Aperture brand mark aligned with Gaolda's P2 Graphite palette.
 */
export function CamaraAbiertaMark({ theme, size = 48 }: CamaraAbiertaMarkProps) {
  const isLight = theme === "gaolda-light";
  const frameColor = isLight ? "#14171D" : "#E5E8EE";
  const coreColor = isLight ? "#0284C7" : "#38BDF8";

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M 14.2 3.2 L 8.2 3.2 A 5.0 5.0 0 0 0 3.2 8.2 L 3.2 15.8 A 5.0 5.0 0 0 0 8.2 20.8 L 15.8 20.8 A 5.0 5.0 0 0 0 20.8 15.8 L 20.8 9.8 L 17.6 9.8 L 17.6 15.8 A 1.8 1.8 0 0 1 15.8 17.6 L 8.2 17.6 A 1.8 1.8 0 0 1 6.4 15.8 L 6.4 8.2 A 1.8 1.8 0 0 1 8.2 6.4 L 14.2 6.4 Z"
        fill={frameColor}
      />
      <rect x="9.6" y="9.6" width="4.8" height="4.8" rx="1.35" fill={coreColor} />
    </svg>
  );
}
