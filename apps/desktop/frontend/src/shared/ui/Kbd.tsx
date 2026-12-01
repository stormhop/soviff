import { formatKeys } from "../../app/platform";

export function Kbd({ keys, box = false }: { keys: string[]; box?: boolean }) {
  return <span className={box ? "kbd box" : "kbd"}>{formatKeys(keys)}</span>;
}
