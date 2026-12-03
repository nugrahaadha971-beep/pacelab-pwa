/** Pemetaan ID produsen FIT SDK ke nama merek yang mudah dibaca. */
export const FIT_MANUFACTURERS: Readonly<Record<number, string>> = {
  1: 'Garmin',
  2: 'Garmin (FR405)',
  15: 'Dynastream',
  23: 'Suunto',
  32: 'Wahoo',
  71: 'Polar',
  89: 'Tacx',
  255: 'Development',
  260: 'Zwift',
  267: 'Bryton',
  289: 'Hammerhead',
  294: 'Coros',
};

/** Pemetaan ID produk Garmin umum dari FIT SDK (`garmin_product`). */
export const GARMIN_PRODUCTS: Readonly<Record<number, string>> = {
  2697: 'Garmin Forerunner 935',
  2886: 'Garmin Forerunner 645',
  2888: 'Garmin Forerunner 645 Music',
  3076: 'Garmin Forerunner 35',
  3113: 'Garmin Forerunner 945',
  3287: 'Garmin Fenix 6S',
  3289: 'Garmin Forerunner 245',
  3290: 'Garmin Forerunner 245 Music',
  3291: 'Garmin Fenix 6',
  3314: 'Garmin Fenix 6X',
  3469: 'Garmin Forerunner 45',
  3589: 'Garmin Forerunner 745',
  3703: 'Garmin Venu 2',
  3869: 'Garmin Forerunner 55',
  3889: 'Garmin Fenix 7',
  3905: 'Garmin Fenix 7S',
  3906: 'Garmin Fenix 7X',
  3943: 'Garmin Epix (Gen 2)',
  3990: 'Garmin Forerunner 255 Music',
  3992: 'Garmin Forerunner 255',
  3993: 'Garmin Forerunner 255S',
  4024: 'Garmin Forerunner 955',
  4257: 'Garmin Forerunner 265',
  4258: 'Garmin Forerunner 265S',
  4260: 'Garmin Venu 3',
  4265: 'Garmin Instinct 2',
  4315: 'Garmin Forerunner 965',
  4375: 'Garmin Fenix 7 Pro',
  4432: 'Garmin Forerunner 165',
  4433: 'Garmin Forerunner 165 Music',
};

export function formatFitDeviceName(
  manufacturer?: number | null,
  product?: number | null,
): string | null {
  if (manufacturer == null && product == null) return null;

  if (manufacturer === 1 || manufacturer === 2) {
    if (product != null && GARMIN_PRODUCTS[product]) {
      return GARMIN_PRODUCTS[product];
    }
    return product != null ? `Garmin (produk ${product})` : 'Garmin';
  }

  const brand = manufacturer != null ? FIT_MANUFACTURERS[manufacturer] : undefined;
  if (brand) {
    return product != null ? `${brand} (produk ${product})` : brand;
  }

  return `${manufacturer ?? '?'} ${product ?? '?'}`.trim();
}
