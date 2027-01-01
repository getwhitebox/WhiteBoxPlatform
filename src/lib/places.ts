// Cities and their ZIP codes, so an address needs less typing and fewer typos.
// Source: zip-codes.com county lists (USPS data), read December 30, 2026.
// Where a city has street ZIPs, its PO-box-only ZIPs are left out.
export type Place = { city: string; state: string; zips: string[] };

const list = (state: string, rows: string) =>
  rows.split(";").map((r) => {
    const [city, zips] = r.trim().split(":");
    return { city, state, zips: zips.split(",") };
  });

export const KNOWN_PLACES: Place[] = [
  ...list("UT", "St George:84770,84790; Washington:84780; Hurricane:84737; Ivins:84738; Santa Clara:84765; La Verkin:84745; Toquerville:84774; Leeds:84746; Virgin:84779; Springdale:84767; Rockville:84763; Enterprise:84725; New Harmony:84757; Hildale:84784; Dammeron Valley:84783; Central:84722; Veyo:84782; Pine Valley:84781; Gunlock:84733"),
  ...list("UT", "Cedar City:84720,84721; Parowan:84761; Kanarraville:84742; Brian Head:84719; Beryl:84714; Modena:84753; Paragonah:84760; Newcastle:84756; Summit:84772; Kanab:84741; Duck Creek Village:84762; Orderville:84758; Glendale:84729; Alton:84710; Mount Carmel:84755"),
  ...list("NV", "Mesquite:89027,89034"),
  ...list("AZ", "Littlefield:86432; Colorado City:86021; Fredonia:86022"),
  ...list("UT", "Orem:84057,84058,84097; Provo:84601,84602,84604,84606; American Fork:84003; Lehi:84043,84048; Spanish Fork:84660; Springville:84663; Pleasant Grove:84062; Lindon:84042; Vineyard:84059; Payson:84651; Eagle Mountain:84005; Saratoga Springs:84045; Alpine:84004; Mapleton:84664; Salem:84653; Santaquin:84655; Cedar Valley:84013"),
];

/** "Saint George", "St. George" and "st george" are the same place. */
export const cityKey = (city: string) => city.trim().toLowerCase().replace(/\./g, "").replace(/^saint /, "st ").replace(/\s+/g, " ");

export const findCity = (places: Place[], city: string, state?: string) => {
  const matches = places.filter((p) => cityKey(p.city) === cityKey(city));
  return matches.find((p) => p.state === state?.trim().toUpperCase()) ?? matches[0];
};
export const findZip = (places: Place[], zip: string) => {
  const five = zip.trim().slice(0, 5);
  return /^\d{5}$/.test(five) ? places.find((p) => p.zips.includes(five)) : undefined;
};

export type Address = { line1: string; line2: string; city: string; state: string; postalCode: string };

/** Typing a city fills in the state and, when there's only one, the ZIP. A ZIP someone typed is never changed. */
export function withCity(a: Address, city: string, places: Place[], zipWasFilledIn: boolean): Address {
  const p = findCity(places, city);
  const zip = a.postalCode && !zipWasFilledIn ? a.postalCode : p?.zips.length === 1 ? p.zips[0] : "";
  return { ...a, city, state: p?.state ?? a.state, postalCode: zip };
}
/** Typing a ZIP fills in an empty city. */
export function withZip(a: Address, postalCode: string, places: Place[]): Address {
  const p = findZip(places, postalCode);
  return p && !a.city.trim() ? { ...a, postalCode, city: p.city, state: p.state } : { ...a, postalCode };
}
/** A friendly warning when the ZIP and city don't belong together. */
export function zipWarning(a: Address, places: Place[]) {
  const city = findCity(places, a.city, a.state);
  if (!city || !/^\d{5}/.test(a.postalCode.trim()) || city.zips.includes(a.postalCode.trim().slice(0, 5))) return null;
  const other = findZip(places, a.postalCode);
  return `Check this: ${a.postalCode.trim().slice(0, 5)} ${other ? `is ${other.city}` : `isn't a usual ZIP for ${city.city}`}. ${city.city} is ${city.zips.join(" or ")}.`;
}

/** Most-used cities first, plus any place this company has used at least twice. */
export function rankPlaces(used: { city: string | null; state: string | null; zip: string | null; n: number }[]): Place[] {
  const count = new Map<string, number>();
  const extra = new Map<string, Place & { zipCount: Map<string, number> }>();
  for (const u of used) {
    if (!u.city) continue;
    const key = cityKey(u.city);
    count.set(key, (count.get(key) ?? 0) + u.n);
    if (findCity(KNOWN_PLACES, u.city)) continue;
    const e = extra.get(key) ?? { city: u.city.trim(), state: u.state ?? "", zips: [], zipCount: new Map() };
    if (u.zip) e.zipCount.set(u.zip.slice(0, 5), (e.zipCount.get(u.zip.slice(0, 5)) ?? 0) + u.n);
    extra.set(key, e);
  }
  const learned = [...extra.entries()].filter(([k]) => count.get(k)! >= 2).map(([, e]) => ({ city: e.city, state: e.state, zips: [...e.zipCount].filter(([, n]) => n >= 2).map(([z]) => z) }));
  return [...KNOWN_PLACES, ...learned].map((p, i) => ({ p, i, n: count.get(cityKey(p.city)) ?? 0 })).sort((a, b) => b.n - a.n || a.i - b.i).map((x) => x.p);
}
