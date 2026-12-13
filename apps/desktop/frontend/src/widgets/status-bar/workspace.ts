import { createContext, useContext } from "react";

export const StatusWorkspace = createContext("");

export function useStatusWorkspace() {
  return useContext(StatusWorkspace);
}
