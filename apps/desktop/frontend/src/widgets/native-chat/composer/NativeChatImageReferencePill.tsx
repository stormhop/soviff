import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { Image } from "lucide-react";
import { NativeChatPromptPill } from "./NativeChatPromptPill";

export function NativeChatImageReferencePill({
  node,
  selected,
}: NodeViewProps) {
  const token = String(node.attrs.token);
  const label = token.replace(/^\[|\]$/g, "");
  return (
    <NodeViewWrapper as="span" className="inline" contentEditable={false}>
      <NativeChatPromptPill
        icon={Image}
        label={label}
        spokenLabel={label}
        selected={selected}
        data-native-chat-image-reference={token}
      />
    </NodeViewWrapper>
  );
}
