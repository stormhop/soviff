import { lazy, useState, type ComponentType } from "react";

function fileView<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>) {
  let loaded: ComponentType<Props> | undefined;
  let pending: ReturnType<typeof load> | undefined;

  function preload() {
    return pending ??= load().then(module => {
      loaded = module.default;
      return module;
    }).catch(error => {
      pending = undefined;
      throw error;
    });
  }

  const LazyView = lazy(preload);
  function View(props: Props) {
    const [Component] = useState<ComponentType<Props>>(() => loaded ?? LazyView);
    return <Component {...props} />;
  }

  return Object.assign(View, { preload });
}

export const Editor = fileView(() => import("../editor/Editor"));
export const FileDiff = fileView(() => import("../diff/FileDiff"));
export const CombinedDiff = fileView(() => import("../diff/CombinedDiff"));
