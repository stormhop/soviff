import { create } from "zustand";
import type { Project } from "../../entities/workspace/model/generated-workspace";

export type Method = "existing" | "clone" | "new" | "import";
type Admission = {
  method?: Method | "menu";
  added?: (project: Project) => void | Promise<void>;
  pickedPath?: string;
};
export const useAdmission = create<Admission>(() => ({}));
export function showAdmission(
  method: Method | "menu" = "menu",
  added?: Admission["added"],
  pickedPath?: string,
) {
  useAdmission.setState({ method, added, pickedPath });
}
