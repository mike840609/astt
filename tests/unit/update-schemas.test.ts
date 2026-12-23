import { describe, expect, it } from "vitest";
import { z } from "zod";
import * as validators from "@/lib/validators";

// zod fills a missing key from .default() even behind .partial() or .optional(),
// so an update would write a value nobody sent: renaming an account set its
// balance to 0. Every schema named update… is checked, also ones added later.
const updateSchemas = Object.entries(validators).filter(([name]) => name.startsWith("update"));

describe("update schemas", () => {
  it("finds them", () => {
    expect(updateSchemas.length).toBeGreaterThan(5);
  });

  it.each(updateSchemas)("%s adds nothing to an empty update", (_name, schema) => {
    // Rebuilt from its fields: a required row id or an "at least one change" rule
    // would otherwise reject {} before the defaults can be seen.
    const fields = z.object((schema as unknown as { shape: z.ZodRawShape }).shape).partial();
    expect(fields.parse({})).toEqual({});
  });
});
