// =============================================================================
// SYSTEM database access – for automatic background tasks only (e.g. the daily
// reminder run), where nobody is signed in.
//
// ⚠ This connection is NOT limited by the company walls. Only use it from
// code that is itself protected (e.g. the cron route checks CRON_SECRET) and
// that deliberately works across companies. Never use it to serve a page.
// =============================================================================
import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

let client: PrismaClient | undefined;

export function systemDb(): PrismaClient {
  if (!client) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not set");
    client = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  }
  return client;
}
