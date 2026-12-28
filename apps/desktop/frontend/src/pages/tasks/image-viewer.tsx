import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { useTranslate } from "../../shared/i18n/use-translate";
import type { ChatImage } from "../../widgets/native-chat/images/chat-images";
import { ChatImageViewer } from "../../widgets/native-chat/images/ChatImageViewer";

export function useImageViewer() {
  const { msg } = useTranslate();
  const [shown, show] = useState<{ images: ChatImage[]; start: number }>();
  function open({ target, currentTarget }: { target: EventTarget; currentTarget: HTMLElement }) {
    if (!(target instanceof HTMLImageElement) || !currentTarget.contains(target) || target.closest("a, button")) return false;
    const images = [...currentTarget.querySelectorAll<HTMLImageElement>(".task-image img")];
    show({
      start: Math.max(0, images.indexOf(target)),
      images: images.map(({ src, alt }, index) => ({ itemId: "task", index, src, alt, name: alt || msg("Image attachment") })),
    });
    return true;
  }
  return {
    viewer: shown && <ChatImageViewer {...shown} onClose={() => show(undefined)} />,
    handlers: {
      onClick: (event: MouseEvent<HTMLElement>) => void open(event),
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (event.key === "Enter" && open(event)) event.preventDefault();
      },
    },
  };
}
