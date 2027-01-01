export function appendItemDelta(item, data) {
  const payload =
    item.payload && typeof item.payload === "object" ? { ...item.payload } : {};
  const field = ["command", "mcp_tool", "read", "search", "web"].includes(
    item.kind,
  )
    ? "output"
    : "text";
  const prev = typeof payload[field] === "string" ? payload[field] : "";
  payload[field] = prev + data.delta;
  return { payload, prev };
}
