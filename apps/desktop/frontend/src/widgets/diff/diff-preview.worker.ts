import { previewLines } from "./preview-lines";

self.onmessage = ({ data }) => {
  const { original, modified, collapse } = data;
  self.postMessage(previewLines(original, modified, collapse));
};
