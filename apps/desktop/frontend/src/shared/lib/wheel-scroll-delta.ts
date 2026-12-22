const LINE = 16;

export function wheelPixels({ deltaY, deltaMode }: Pick<WheelEvent, "deltaMode" | "deltaY">, page: number) {
  return deltaY * [1, LINE, page][deltaMode];
}
