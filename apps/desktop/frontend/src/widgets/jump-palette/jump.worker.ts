import { rankTargets, type Target } from "./ranking";
let rows: Target[] = [];
self.onmessage = ({ data }) => {
  if (data.rows) rows = data.rows;
  if (data.query)
    self.postMessage({ id: data.id, hits: rankTargets(rows, data.query) });
};
