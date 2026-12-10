export interface IranCity {
  nameFa: string;
  nameEn: string;
  slug: string;
  iata?: string;
  trainCode?: number;
  busCode?: string;
  aliases: readonly string[];
}

export const IRAN_CITIES: readonly IranCity[] = [
  {
    nameFa: 'تهران',
    nameEn: 'Tehran',
    slug: 'tehran',
    iata: 'THR',
    trainCode: 1,
    busCode: '11320000',
    aliases: ['تهران', 'تهرون', 'tehran', 'thr', 'ika'],
  },
  {
    nameFa: 'مشهد',
    nameEn: 'Mashhad',
    slug: 'mashhad',
    iata: 'MHD',
    trainCode: 191,
    busCode: '31310000',
    aliases: ['مشهد', 'mashhad', 'mhd'],
  },
  {
    nameFa: 'اصفهان',
    nameEn: 'Isfahan',
    slug: 'isfahan',
    iata: 'IFN',
    trainCode: 243,
    busCode: '21310000',
    aliases: ['اصفهان', 'isfahan', 'esfahan', 'ifn'],
  },
  {
    nameFa: 'شیراز',
    nameEn: 'Shiraz',
    slug: 'shiraz',
    iata: 'SYZ',
    trainCode: 311,
    busCode: '41310000',
    aliases: ['شیراز', 'shiraz', 'syz'],
  },
  {
    nameFa: 'تبریز',
    nameEn: 'Tabriz',
    slug: 'tabriz',
    iata: 'TBZ',
    trainCode: 28,
    busCode: '26310000',
    aliases: ['تبریز', 'tabriz', 'tbz'],
  },
  {
    nameFa: 'کرمان',
    nameEn: 'Kerman',
    slug: 'kerman',
    iata: 'KER',
    trainCode: 161,
    busCode: '45310000',
    aliases: ['کرمان', 'kerman', 'ker'],
  },
  {
    nameFa: 'اهواز',
    nameEn: 'Ahvaz',
    slug: 'ahvaz',
    iata: 'AWZ',
    trainCode: 110,
    busCode: '36310000',
    aliases: ['اهواز', 'ahvaz', 'ahwaz', 'awz'],
  },
  {
    nameFa: 'کیش',
    nameEn: 'Kish',
    slug: 'kish',
    iata: 'KIH',
    aliases: ['کیش', 'kish', 'kih'],
  },
  {
    nameFa: 'قشم',
    nameEn: 'Qeshm',
    slug: 'qeshm',
    iata: 'GSM',
    aliases: ['قشم', 'qeshm', 'gsm'],
  },
  {
    nameFa: 'رشت',
    nameEn: 'Rasht',
    slug: 'rasht',
    iata: 'RAS',
    trainCode: 441,
    busCode: '54310000',
    aliases: ['رشت', 'rasht', 'ras'],
  },
  {
    nameFa: 'یزد',
    nameEn: 'Yazd',
    slug: 'yazd',
    iata: 'AZD',
    trainCode: 150,
    busCode: '95310000',
    aliases: ['یزد', 'yazd', 'azd'],
  },
  {
    nameFa: 'بندرعباس',
    nameEn: 'Bandar Abbas',
    slug: 'bandar-abbas',
    iata: 'BND',
    trainCode: 165,
    busCode: '84310000',
    aliases: ['بندرعباس', 'بندر عباس', 'bandar abbas', 'bandarabbas', 'bnd'],
  },
  {
    nameFa: 'ساری',
    nameEn: 'Sari',
    slug: 'sari',
    iata: 'SRY',
    trainCode: 75,
    busCode: '16310000',
    aliases: ['ساری', 'sari', 'sry'],
  },
  {
    nameFa: 'ارومیه',
    nameEn: 'Urmia',
    slug: 'urmia',
    iata: 'OMH',
    busCode: '57310000',
    aliases: ['ارومیه', 'urmia', 'oroumieh', 'omh'],
  },
  {
    nameFa: 'کرمانشاه',
    nameEn: 'Kermanshah',
    slug: 'kermanshah',
    iata: 'KSH',
    trainCode: 350,
    busCode: '75310000',
    aliases: ['کرمانشاه', 'kermanshah', 'ksh'],
  },
  {
    nameFa: 'همدان',
    nameEn: 'Hamadan',
    slug: 'hamadan',
    iata: 'HDM',
    trainCode: 345,
    busCode: '75320000',
    aliases: ['همدان', 'hamadan', 'hamedan', 'hdm'],
  },
  {
    nameFa: 'اردبیل',
    nameEn: 'Ardabil',
    slug: 'ardabil',
    iata: 'ADU',
    busCode: '91310000',
    aliases: ['اردبیل', 'ardabil', 'ardebil', 'adu'],
  },
  {
    nameFa: 'زاهدان',
    nameEn: 'Zahedan',
    slug: 'zahedan',
    iata: 'ZAH',
    trainCode: 168,
    busCode: '61310000',
    aliases: ['زاهدان', 'zahedan', 'zah'],
  },
  {
    nameFa: 'گرگان',
    nameEn: 'Gorgan',
    slug: 'gorgan',
    iata: 'GBT',
    trainCode: 81,
    busCode: '97310000',
    aliases: ['گرگان', 'gorgan', 'gbt'],
  },
  {
    nameFa: 'بیرجند',
    nameEn: 'Birjand',
    slug: 'birjand',
    iata: 'XBJ',
    busCode: '96310000',
    aliases: ['بیرجند', 'birjand', 'xbj'],
  },
  {
    nameFa: 'بوشهر',
    nameEn: 'Bushehr',
    slug: 'bushehr',
    iata: 'BUZ',
    busCode: '87310000',
    aliases: ['بوشهر', 'bushehr', 'buz'],
  },
  {
    nameFa: 'چابهار',
    nameEn: 'Chabahar',
    slug: 'chabahar',
    iata: 'ZBR',
    aliases: ['چابهار', 'chabahar', 'zbr'],
  },
  {
    nameFa: 'آبادان',
    nameEn: 'Abadan',
    slug: 'abadan',
    iata: 'ABD',
    aliases: ['آبادان', 'ابادان', 'abadan', 'abd'],
  },
  {
    nameFa: 'سنندج',
    nameEn: 'Sanandaj',
    slug: 'sanandaj',
    iata: 'SDG',
    busCode: '79310000',
    aliases: ['سنندج', 'sanandaj', 'sdg'],
  },
  {
    nameFa: 'قم',
    nameEn: 'Qom',
    slug: 'qom',
    trainCode: 141,
    busCode: '94310000',
    aliases: ['قم', 'qom'],
  },
  {
    nameFa: 'کاشان',
    nameEn: 'Kashan',
    slug: 'kashan',
    trainCode: 145,
    busCode: '21320000',
    aliases: ['کاشان', 'kashan'],
  },
  {
    nameFa: 'زنجان',
    nameEn: 'Zanjan',
    slug: 'zanjan',
    trainCode: 16,
    busCode: '67310000',
    aliases: ['زنجان', 'zanjan'],
  },
  {
    nameFa: 'قزوین',
    nameEn: 'Qazvin',
    slug: 'qazvin',
    trainCode: 8,
    busCode: '98310000',
    aliases: ['قزوین', 'qazvin'],
  },
];

function normalizeCityKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200c/g, ' ')
    .replace(/\s+/g, ' ');
}

export function resolveIranCity(input: string): IranCity | null {
  const key = normalizeCityKey(input);
  if (!key) return null;
  for (const city of IRAN_CITIES) {
    if (city.aliases.some((alias) => normalizeCityKey(alias) === key)) {
      return city;
    }
  }
  return null;
}

const jalaliPartsFormatter = new Intl.DateTimeFormat('en-u-ca-persian', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Asia/Tehran',
});

/** Converts a Gregorian ISO date (YYYY-MM-DD) to a Jalali slug (e.g. 1405-09-24). */
export function isoToJalaliSlug(isoDate: string): string {
  const parts = jalaliPartsFormatter.formatToParts(
    new Date(`${isoDate}T12:00:00+03:30`),
  );
  const year = parts.find((p) => p.type === 'year')?.value ?? '1405';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}
