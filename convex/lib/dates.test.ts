import { expect, test } from "vitest";
import { daysInclusive, isRealDay, today } from "./dates";

test("today is the UTC day", () => {
  expect(today(Date.UTC(2027, 0, 5, 23, 59))).toBe("2027-01-05");
  expect(today(Date.UTC(2027, 0, 6, 0, 0))).toBe("2027-01-06");
});

test("only real calendar days pass", () => {
  for (const day of ["2027-01-31", "2028-02-29", "2027-12-01"]) expect(isRealDay(day)).toBe(true);
  const bad = ["2027-02-30", "2027-02-29", "2027-13-01", "2027-00-10", "2027-1-5", "27-01-05",
    "2027-01-05T00:00:00Z", " 2027-01-05", "2027/01/05", "", "tomorrow"];
  for (const day of bad) expect(isRealDay(day), day).toBe(false);
});

test("a range counts both ends", () => {
  expect(daysInclusive("2027-01-05", "2027-01-05")).toBe(1);
  expect(daysInclusive("2027-01-05", "2027-02-03")).toBe(30);
  expect(daysInclusive("2027-02-27", "2027-03-01")).toBe(3);
  expect(daysInclusive("2028-02-27", "2028-03-01")).toBe(4);
});
