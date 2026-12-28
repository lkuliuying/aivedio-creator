interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Geometric FrameCraft 帧匠 emblem: 16:9 viewfinder corners framing a chamfered indigo frame.
 * Adapts cleanly from 16px topbar chrome to large splashes across dark and light themes.
 */
export function BrandMark({ size = 18, className = '' }: BrandMarkProps) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className ? `fc-mark ${className}` : 'fc-mark'}
    >
      {/* Precision 16:9 viewfinder corner brackets */}
      <path
        d="M3 8V5.5A1.5 1.5 0 0 1 4.5 4H7.5M16.5 4H19.5A1.5 1.5 0 0 1 21 5.5V8M21 16V18.5A1.5 1.5 0 0 1 19.5 20H16.5M7.5 20H4.5A1.5 1.5 0 0 1 3 18.5V16"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Chamfered crafted cinema frame */}
      <path
        d="M8.1 7.75H16.65L15.1 16.25H6.55L8.1 7.75Z"
        fill="var(--vc-accent, #5e7ce2)"
      />
      {/* Subtle play/aperture cut inside the frame */}
      <path
        d="M10.45 10.15L13.75 12L10.45 13.85V10.15Z"
        fill="var(--vc-on-accent, #f7f9ff)"
        opacity="0.92"
      />
    </svg>
  );
}
