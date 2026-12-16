import { daysInclusive } from "../convex/lib/dates";

type Reminder = { day: string; status: "claimed" | "sent" | "failed" } | null;

// The line shown under an overdue loan. `today` is "YYYY-MM-DD" in UTC, like the reminder's day.
export function reminderText(reminder: Reminder, today: string): string | null {
  if (reminder === null) return null;
  if (reminder.status === "failed") return "Reminder failed";
  // Handed to n8n, and n8n never said how it went.
  if (reminder.status === "claimed") return "Reminder not confirmed";
  const days = daysInclusive(reminder.day, today) - 1;
  if (days <= 0) return "Reminder sent today";
  return days === 1 ? "Reminder sent yesterday" : `Reminder sent ${days} days ago`;
}
