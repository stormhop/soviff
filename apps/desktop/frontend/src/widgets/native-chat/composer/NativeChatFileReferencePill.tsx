import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { File } from "lucide-react";
import { NativeChatPromptPill } from "./NativeChatPromptPill";

export function NativeChatFileReferencePill({ node, selected }: NodeViewProps) {
  const path = String(node.attrs.path);
  const label = path.split("/").filter(Boolean).at(-1) || path;
  return <NodeViewWrapper as="span" className="inline" contentEditable={false}>
    <NativeChatPromptPill icon={File} label={label} spokenLabel={`File: ${label}`}
      selected={selected} data-native-chat-file-reference={path}/>
  </NodeViewWrapper>;
}
