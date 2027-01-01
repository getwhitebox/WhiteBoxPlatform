import "server-only";
import { withUser } from "@/lib/db";
import { rankPlaces } from "@/lib/places";
import type { Session } from "@/lib/session";

/** Cities and ZIPs to suggest, the ones this company uses most first. */
export async function getPlaces(session: Session) {
  return withUser(session.userId, async (db) => {
    const companyId = session.company.id;
    const sites = await db.project.groupBy({ by: ["siteCity", "siteState", "sitePostalCode"], where: { companyId, siteCity: { not: null } }, _count: { _all: true } });
    const customers = await db.customer.groupBy({ by: ["city", "state", "postalCode"], where: { companyId, city: { not: null } }, _count: { _all: true } });
    return rankPlaces([
      ...sites.map((s) => ({ city: s.siteCity, state: s.siteState, zip: s.sitePostalCode, n: s._count._all })),
      ...customers.map((c) => ({ city: c.city, state: c.state, zip: c.postalCode, n: c._count._all })),
    ]);
  });
}
