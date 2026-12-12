import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(path.resolve(import.meta.dirname, "../..", p), "utf8");
const up = read("supabase/migrations/20261209090000_listing_submitted_at.sql");
const down = read("supabase/rollbacks/20261209090000_listing_submitted_at.down.sql");

describe("listing submitted_at (follow-up to the vendor-acquisition release)", () => {
  it("is stamped by the database only, when the status moves into pending_review", () => {
    expect(up).toContain("new.status = 'pending_review' and old.status is distinct from 'pending_review'");
    expect(up).toContain("new.submitted_at := old.submitted_at;");
    expect(up).toContain("before update on public.service_providers");
  });
  it("can't be set on insert or called directly", () => {
    expect(up).toContain("before insert on public.service_providers");
    expect(up).toContain("revoke all on function public.stamp_listing_submitted_at() from public, anon, authenticated;");
    expect(up).toContain("revoke all on function public.clear_listing_submitted_at() from public, anon, authenticated;");
  });
  it("has a rollback that removes everything it adds", () => {
    for (const x of ["service_providers_submitted_at", "service_providers_submitted_at_insert", "stamp_listing_submitted_at", "clear_listing_submitted_at", "drop column if exists submitted_at"]) {
      expect(down).toContain(x);
    }
  });
});
