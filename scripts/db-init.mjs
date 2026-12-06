import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import process from "node:process";
import pg from "pg";

for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required. Link this project to Neon or configure a PostgreSQL connection.");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

try {
  const schema = await readFile(new URL("../db/schema.sql", import.meta.url), "utf8");
  await pool.query(schema);
  console.log("Database schema applied.");
} finally {
  await pool.end();
}
