import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DbError, readRows } from "@/lib/supabase/read";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";

describe("DbNum / DbInt / DbId (database values)", () => {
  it("accept JSON numbers and the numeric strings PostgREST sends for numeric / bigint", () => {
    expect(DbNum.parse(2.49)).toBe(2.49);
    expect(DbNum.parse("2.49")).toBe(2.49);
    expect(DbNum.parse(" -250 ")).toBe(-250);
    expect(DbInt.parse("20000")).toBe(20000);
  });

  it("reject what z.coerce.number() would silently turn into 0 or 1", () => {
    for (const value of [null, undefined, "", "  ", true, false, "1e3", "12,5", "abc"]) {
      expect(DbNum.safeParse(value).success, String(value)).toBe(false);
    }
    expect(DbInt.safeParse("1.5").success).toBe(false);
  });

  it("DbId accepts RFC uuids only", () => {
    expect(DbId.parse("3f2c1a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b")).toBe("3f2c1a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b");
    expect(DbId.safeParse("3f2c1a4b-0000-0000-0000-000000000000").success).toBe(false);
    expect(DbId.safeParse("not-a-uuid").success).toBe(false);
  });
});

describe("readRows", () => {
  const schema = z.array(z.object({ id: DbInt, name: z.string() }));

  it("returns the parsed rows", () => {
    expect(readRows("shops", schema, { data: [{ id: "1", name: "Delicias" }], error: null })).toEqual([{ id: 1, name: "Delicias" }]);
  });

  it("throws DbError with the source and the PostgREST code when the query failed", () => {
    expect(() => readRows("shops", schema, { data: null, error: { message: "permission denied", code: "42501" } })).toThrow(
      expect.objectContaining({ name: "DbError", source: "shops", code: "42501", message: "shops: permission denied" }),
    );
  });

  it("throws DbError naming the offending paths (not the values) when the rows have another shape", () => {
    let thrown: unknown;
    try {
      readRows("shops", schema, { data: [{ id: "x", name: "secret-name" }], error: null });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(DbError);
    expect(thrown).toMatchObject({ source: "shops", code: null, message: "shops: unexpected shape (0.id:invalid_union)" });
  });
});
