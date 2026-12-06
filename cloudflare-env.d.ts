/// <reference types="@cloudflare/workers-types" />
interface CloudflareEnv {
  DB: D1Database;
  PROFILE_PICTURES: R2Bucket;
  SESSION_SECRET: string;
}
