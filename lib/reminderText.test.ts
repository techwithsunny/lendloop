import { expect, test } from "vitest";
import { reminderText } from "./reminderText";

test("says how a loan's last reminder went, and how long ago", () => {
  const today = "2027-01-20";
  expect(reminderText(null, today)).toBeNull();
  expect(reminderText({ day: "2027-01-20", status: "sent" }, today)).toBe("Reminder sent today");
  expect(reminderText({ day: "2027-01-19", status: "sent" }, today)).toBe("Reminder sent yesterday");
  expect(reminderText({ day: "2027-01-18", status: "sent" }, today)).toBe("Reminder sent 2 days ago");
  expect(reminderText({ day: "2026-12-31", status: "sent" }, today)).toBe("Reminder sent 20 days ago");
  expect(reminderText({ day: "2027-01-19", status: "failed" }, today)).toBe("Reminder failed");
  expect(reminderText({ day: "2027-01-19", status: "claimed" }, today)).toBe("Reminder not confirmed");
  // The viewer's clock is behind the server's day: no "-1 days ago".
  expect(reminderText({ day: "2027-01-21", status: "sent" }, today)).toBe("Reminder sent today");
});
