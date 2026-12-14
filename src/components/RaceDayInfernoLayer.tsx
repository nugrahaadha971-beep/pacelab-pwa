interface RaceDayInfernoLayerProps {
  enabled?: boolean;
}

const EMBER_CLASS_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14] as const;

export default function RaceDayInfernoLayer({ enabled = true }: RaceDayInfernoLayerProps) {
  if (!enabled) return null;

  return (
    <div
      id="fullScreenFireLayer"
      aria-hidden="true"
      className="inferno-layer pointer-events-none fixed inset-0 z-0 overflow-hidden"
    >
      {/* Latar dasar panas statis (tanpa blur atau animasi box-shadow) */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom,rgba(154,52,18,0.28)_0%,rgba(11,11,14,0.96)_72%)]" />

      {/* Lapisan Cahaya Api 1: Gradien vertikal merah-oranye-emas tepi bawah (GPU translate3d + scaleY + opacity) */}
      <div className="inferno-glow-bottom pointer-events-none absolute inset-x-0 bottom-0 h-[56vh]" />

      {/* Lapisan Cahaya Api 2: Gradien samping & sudut bawah (GPU translate3d + scaleY + opacity) */}
      <div className="inferno-glow-sides pointer-events-none absolute inset-x-0 bottom-0 h-[62vh]" />

      {/* Maksimal 14 partikel bara api CSS murni berbasis translate3d + opacity */}
      {EMBER_CLASS_IDS.map((id) => (
        <span key={id} className={`inferno-ember inferno-ember-${id}`} />
      ))}
    </div>
  );
}
