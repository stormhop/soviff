import { PointerSensor, type PointerSensorOptions, type SensorProps } from "@dnd-kit/core";

export class TabPointerSensor extends PointerSensor {
  constructor(props: SensorProps<PointerSensorOptions>) {
    const node = props.activeNode.node.current;
    const event = props.event as PointerEvent;
    const ownerDocument = node?.ownerDocument;
    let firstMove: PointerEvent | undefined;

    function track(eventMove: PointerEvent) {
      if (eventMove.pointerId === event.pointerId) firstMove = eventMove;
    }

    function stopTracking() {
      ownerDocument?.removeEventListener("pointermove", track, true);
    }

    function release() {
      stopTracking();
      if (node?.hasPointerCapture(event.pointerId)) {
        node.releasePointerCapture(event.pointerId);
      }
    }

    if (event.isTrusted) node?.setPointerCapture(event.pointerId);
    ownerDocument?.addEventListener("pointermove", track, true);
    super({
      ...props,
      onStart(coordinates) {
        stopTracking();
        props.onStart(coordinates);
        if (firstMove) props.onMove({ x: firstMove.clientX, y: firstMove.clientY });
      },
      onEnd() {
        release();
        props.onEnd();
      },
      onCancel() {
        release();
        props.onCancel();
      },
    });
  }
}
