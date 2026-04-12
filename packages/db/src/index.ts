import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

export function createDb(databaseUrl: string) {
  const sql = neon(databaseUrl);
  return drizzle(sql, { schema });
}

export type Db = ReturnType<typeof createDb>;

export * from "./schema";
export * from "./queries/orders";
export * from "./queries/plans";
export * from "./queries/subscriptions";
export * from "./queries/customerInvoices";
