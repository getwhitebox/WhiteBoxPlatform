// =============================================================================
// Sales tax by location (docs/PLAN.md 9 – Sales tax).
//
// Every charge records WHERE the box was (its tax area, e.g. Utah location
// code 27-020 St. George) and the combined rate on that day. Rates change by
// quarter, so each area keeps dated rates and old charges keep their rate.
//
// Where a charge is taxed:
//   • box on the customer's site       → the job site's tax area
//   • box at the customer's new address → the new address's tax area
//   • box in our storage yard           → the yard's city
//   • charges without a rental          → the job site
// A job site's area can be chosen by hand (needed for unincorporated
// addresses); otherwise it's picked from the city name.
//
// Prices can include the tax (worked out backwards: tax = price × r / (1 + r))
// or have it added on top. Company setting `taxIncluded`.
// =============================================================================
import "server-only";
import type { Db } from "@/lib/db";
import type { RentalLocation, TaxCategory } from "@/generated/prisma/client";

/** "St. George" / "Saint George" / " st  george " → "st george" */
export function normCity(s: string | null | undefined) {
  return (s ?? "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/^saint\s+/, "st ")
    .replace(/\s+/g, " ")
    .trim();
}

export type TaxBook = {
  taxRentals: boolean;
  taxServices: boolean;
  taxIncluded: boolean;
  fallbackMilli: number; // company's single rate, for charges with no area
  areas: { id: string; name: string; code: string; cities: string[]; rates: { rateMilli: number; from: string }[] }[];
};

export async function loadTaxBook(db: Db, companyId: string): Promise<TaxBook> {
  const c = await db.company.findUniqueOrThrow({
    where: { id: companyId },
    select: { taxRateBps: true, taxRentals: true, taxServices: true, taxIncluded: true },
  });
  const areas = await db.taxArea.findMany({
    where: { companyId, archivedAt: null },
    select: { id: true, name: true, code: true, cities: true, rates: { select: { rateMilli: true, effectiveFrom: true }, orderBy: { effectiveFrom: "desc" } } },
  });
  return {
    taxRentals: c.taxRentals,
    taxServices: c.taxServices,
    taxIncluded: c.taxIncluded,
    fallbackMilli: c.taxRateBps * 10,
    areas: areas.map((a) => ({ ...a, rates: a.rates.map((r) => ({ rateMilli: r.rateMilli, from: r.effectiveFrom.toISOString().slice(0, 10) })) })),
  };
}

/** The tax area whose city list contains this city (exact match after tidying). */
export function areaForCity(book: Pick<TaxBook, "areas">, city: string | null | undefined) {
  const n = normCity(city);
  if (!n) return null;
  return book.areas.find((a) => a.cities.some((c) => normCity(c) === n)) ?? null;
}

/** Combined rate (thousandths of a percent) for an area on a date. */
export function rateOn(book: TaxBook, areaId: string | null, dateIso: string) {
  const area = areaId ? book.areas.find((a) => a.id === areaId) : null;
  if (!area) return book.fallbackMilli;
  return area.rates.find((r) => r.from <= dateIso)?.rateMilli ?? area.rates.at(-1)?.rateMilli ?? book.fallbackMilli;
}

export function isTaxable(category: TaxCategory, s: { taxRentals: boolean; taxServices: boolean }) {
  return (category === "RENTAL" && s.taxRentals) || (category === "SERVICE" && s.taxServices);
}

/** Tax in a line: added on top, or the part of an all-in price that is tax. Exported for tests. */
export function lineTax(amountCents: number, rateMilli: number, included: boolean) {
  if (!rateMilli) return 0;
  return included ? Math.round((amountCents * rateMilli) / (100_000 + rateMilli)) : Math.round((amountCents * rateMilli) / 100_000);
}

type SiteInfo = { taxAreaId: string | null; newTaxAreaId: string | null; siteCity: string | null; newCity: string | null };

/** Tax area for a place: chosen by hand, else from the city. */
export function areaFor(book: TaxBook, place: RentalLocation | "YARD", site: SiteInfo | null, yardCity?: string | null) {
  if (place === "STORAGE" || place === "YARD") return areaForCity(book, yardCity)?.id ?? null;
  if (!site) return null;
  if (place === "NEW_ADDRESS") return site.newTaxAreaId ?? areaForCity(book, site.newCity)?.id ?? site.taxAreaId ?? areaForCity(book, site.siteCity)?.id ?? null;
  return site.taxAreaId ?? areaForCity(book, site.siteCity)?.id ?? null;
}

/** Everything needed to place charges for one job site (and its rentals). */
export async function placeContext(db: Db, companyId: string, projectId: string | null, rentalIds: string[]) {
  // One at a time: these run inside a transaction on a single connection.
  const book = await loadTaxBook(db, companyId);
  const site = projectId
    ? await db.project.findFirst({ where: { id: projectId, companyId }, select: { taxAreaId: true, newTaxAreaId: true, siteCity: true, newCity: true } })
    : null;
  const rentals = rentalIds.length
    ? await db.rental.findMany({ where: { id: { in: rentalIds }, companyId }, select: { id: true, location: true, storageLocation: { select: { city: true } } } })
    : [];
  return { book, site, rentals: new Map(rentals.map((r) => [r.id, r])) };
}
