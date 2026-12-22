import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { Package } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { NativeChatPromptPill } from "./NativeChatPromptPill";

const title = (slug: string) => slug.replace(/[-_]+/g, " ").trim().replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());

function skillName(token: string) {
  const [, scope, name] = /^[$/](?:skill:)?(?:([^:]+):)?(.*)$/.exec(token) ?? ["", undefined, token];
  return scope ? `${title(name)} (${title(scope)})` : title(name);
}

export function NativeChatSkillPill({ node, selected }: NodeViewProps) {
  const token = String(node.attrs.token);
  const name = skillName(token);
  return (
    <NodeViewWrapper as="span" className="inline" contentEditable={false}>
      <NativeChatPromptPill icon={Package} label={name} spokenLabel={msg("Skill: {{name}}", { name })} selected={selected} data-native-chat-skill={token} />
    </NodeViewWrapper>
  );
}
