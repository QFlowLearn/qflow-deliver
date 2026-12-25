import { expect } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { globSync } from "node:fs";

export function seed(sql: string) {
  const candidates = globSync("workers/runtime/.wrangler/state/v3/d1/*/*.sqlite").filter((file) => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      return db.prepare("SELECT 1 FROM sqlite_master WHERE name='advising_staff'").get();
    } finally {
      db.close();
    }
  });
  expect(candidates).toHaveLength(1);
  const db = new DatabaseSync(candidates[0]);
  try {
    db.exec("BEGIN;" + sql + ";COMMIT;");
  } finally {
    db.close();
  }
}
