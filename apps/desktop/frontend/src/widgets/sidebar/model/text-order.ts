const natural = new Intl.Collator("und", { numeric: true, sensitivity: "base" });

export const compareIds = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);
export const compareNames = (a: string, b: string) => natural.compare(a, b) || compareIds(a, b);
