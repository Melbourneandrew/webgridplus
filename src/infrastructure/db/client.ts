import { getCloudflareContext } from "@opennextjs/cloudflare";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

// Bindings belong to the active Worker request.
export function getDb() {
  return drizzle(getCloudflareContext().env.DB, { schema });
}
