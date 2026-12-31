import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import type { Project } from "../../workspace/model/generated-workspace";
import type { Event } from "../../session/model/generated";

type Projects = { loaded: boolean; byId: Record<string, Project>; ids: string[] };
export const useProjectsStore = create<Projects>(() => ({ loaded:false, byId: {}, ids: [] }));

export function reduceProjects(events: Event[], snapshot?: Project[]) {
  useProjectsStore.setState(state => {
    const byId = snapshot ? Object.fromEntries(snapshot.map(p => [p.id, p])) : { ...state.byId };
    for (const event of events) {
      const project = event.data as Project;
      if (event.type === "project.updated") byId[project.id] = project;
      if (event.type === "project.removed") delete byId[project.id];
    }
    const ids = Object.values(byId).filter(p => !p.task).sort((a,b) => a.sortOrder - b.sortOrder || a.addedAt.localeCompare(b.addedAt) || a.id.localeCompare(b.id)).map(p => p.id);
    return { byId, ids, loaded:state.loaded || snapshot!==undefined };
  });
}
export const useProjectIds = () => useProjectsStore(useShallow(state => state.ids));
