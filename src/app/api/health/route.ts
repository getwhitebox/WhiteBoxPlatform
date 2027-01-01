// The hosting service asks this to know the app is up before sending visitors
// to a new version. It says nothing about the business.
export const dynamic = "force-dynamic";
export const GET = () => Response.json({ ok: true });
