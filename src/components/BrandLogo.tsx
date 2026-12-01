interface BrandLogoProps {
  size?: number;
  showText?: boolean;
  showWordmark?: boolean;
}

export default function BrandLogo({ size = 32, showText = false, showWordmark }: BrandLogoProps) {
  const showLabel = showWordmark ?? showText;

  return (
    <span className="inline-flex items-center gap-2.5">
      <svg
        width={size}
        height={size}
        viewBox="0 0 512 512"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="512" height="512" rx="112" fill="#111312" />
        <rect
          x="8"
          y="8"
          width="496"
          height="496"
          rx="104"
          stroke="#C6FF00"
          strokeOpacity="0.24"
          strokeWidth="4"
        />

        {/* 4+1 garis kecepatan (speed lines) di sisi kiri L */}
        <path d="M108 164 L198 158 L194 170 Z" fill="#FFFFFF" />
        <path d="M46 212 L185 204 L180 218 Z" fill="#C6FF00" />
        <path d="M84 260 L172 252 L166 266 Z" fill="#C6FF00" />
        <path d="M110 304 L159 296 L154 310 Z" fill="#C6FF00" />
        <path d="M96 346 L146 339 L142 351 Z" fill="#FFFFFF" />

        {/* Monogram geometris huruf L miring ke depan */}
        <path
          d="M214 124 L240 216 L212 344 L360 344 L302 404 L132 404 L204 146 Z"
          fill="#C6FF00"
        />

        {/* Aksen segitiga putih tajam */}
        <path d="M216 124 H288 L240 216 Z" fill="#FFFFFF" />
        <path d="M368 346 V404 H312 Z" fill="#FFFFFF" />

        {/* Siluet pelari abstrak melesat ke kanan atas */}
        <ellipse cx="412" cy="166" rx="19" ry="17.5" fill="#C6FF00" />
        <path d="M401 149 L362 147 L395 160 Z" fill="#C6FF00" />
        <path
          d="M268 208 C302 162 360 152 396 182 C412 195 423 211 433 218 C445 211 456 195 464 181 C464 214 444 240 420 240 C406 240 394 227 386 214 C377 233 367 250 355 262 C387 258 408 266 402 284 C394 304 354 324 310 340 C335 316 364 293 370 281 C358 278 341 278 329 281 C304 311 273 343 236 369 C262 327 297 284 318 252 C330 234 341 217 350 199 C331 190 302 193 268 208 Z"
          fill="#C6FF00"
        />
        <path d="M326 200 L282 204 L318 211 Z" fill="#C6FF00" />
        <path d="M318 220 L288 224 L313 230 Z" fill="#C6FF00" />
      </svg>

      {showLabel && (
        <span className="font-display text-xl font-black italic tracking-tight text-[#C6FF00]">
          LAJU
        </span>
      )}
    </span>
  );
}
