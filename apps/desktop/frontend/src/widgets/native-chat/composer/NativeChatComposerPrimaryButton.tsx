import type { ComponentProps } from "react";
import { Button } from "../../../shared/ui/button";

export function NativeChatComposerPrimaryButton({ focusComposer, ...props }: Omit<ComponentProps<typeof Button>, "size" | "onMouseDown"> & { focusComposer: () => void }) {
  return (
    <Button
      type="button"
      size="icon-round"
      data-composer-primary=""
      {...props}
      onMouseDown={(event) => {
        event.preventDefault();
        const chat = event.currentTarget.closest("[data-native-chat-root]");
        const typing = document.activeElement?.closest("[data-native-chat-prompt-editor]");
        if (event.button === 0 && typing && !chat?.contains(typing)) focusComposer();
      }}
    />
  );
}
