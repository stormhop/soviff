export const templates = [
  {
    name: "Weekday repo audit",
    trigger: "weekdays",
    time: "09:00",
    weekday: 1,
    missedRunGraceSec: 43200,
    prompt:
      "Review the repository health. Check dependency updates, failing tests, lint/typecheck status, and risky open changes. Summarize findings and suggest the next action.",
  },
  {
    name: "Release readiness review",
    trigger: "weekly",
    time: "14:00",
    weekday: 4,
    missedRunGraceSec: 86400,
    prompt:
      "Prepare a release readiness summary. Look for blockers, unmerged risky changes, missing validation, and documentation gaps. End with a concise release/no-release recommendation.",
  },
  {
    name: "Daily change review",
    trigger: "daily",
    time: "16:30",
    weekday: 1,
    missedRunGraceSec: 10800,
    prompt:
      "Review recent changes in this workspace. Focus on correctness risks, UX regressions, missing tests, and follow-up tasks. Keep the report short and actionable.",
  },
  {
    name: "Hourly maintenance check",
    trigger: "hourly",
    time: "00:15",
    weekday: 1,
    missedRunGraceSec: 1800,
    prompt:
      "Check for stuck work, stale generated files, failing validation, and anything that needs human attention. Report only actionable issues.",
  },
];
