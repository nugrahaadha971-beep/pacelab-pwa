interface BrandLogoProps {
  size?: number;
  showText?: boolean;
  showWordmark?: boolean;
}

export default function BrandLogo({ size = 32, showText = false, showWordmark }: BrandLogoProps) {
  const showLabel = showWordmark ?? showText;

  return (
    <span className="inline-flex items-center gap-2.5">
      <img
        src={`${import.meta.env.BASE_URL}pwa-192x192.png`}
        alt=""
        width={size}
        height={size}
        aria-hidden="true"
        className="shrink-0 rounded-xl object-cover"
      />

      {showLabel && (
        <span className="font-display text-xl font-extrabold italic tracking-tight text-accent">
          LAJU
        </span>
      )}
    </span>
  );
}
