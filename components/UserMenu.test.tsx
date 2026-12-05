import { describe, expect, it } from "vitest";
import { initialsFor } from "./UserMenu";

describe("initialsFor", () => {
  it("uses first and last name initials, uppercased", () => {
    expect(initialsFor({ firstName: "aryan", lastName: "bhargav" })).toBe("AB");
  });
  it("uses one initial when only a first name exists", () => {
    expect(initialsFor({ firstName: "Sam", lastName: " " })).toBe("S");
  });
  it("falls back to the username, then the email", () => {
    expect(initialsFor({ username: "trader01", email: "x@y.in" })).toBe("T");
    expect(initialsFor({ email: "priya@example.com" })).toBe("P");
  });
  it("handles non-Latin names and missing data", () => {
    expect(initialsFor({ firstName: "अर्जुन", lastName: "शर्मा" })).toBe("अश");
    expect(initialsFor({})).toBe("?");
  });
});
