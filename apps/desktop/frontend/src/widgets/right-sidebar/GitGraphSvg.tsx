import { memo } from "react";
import type { GitGraphColorVar, GitGraphRowModel } from "./git-graph-layout";

export const SWIMLANE_HEIGHT = 28;
export const SWIMLANE_WIDTH = 12;
const CURVE_RADIUS = 5;
const NODE_Y = SWIMLANE_HEIGHT / 2;
const CIRCLE_RADIUS = 3.5;
const CIRCLE_STROKE_WIDTH = 1.5;

function graphColor(color: GitGraphColorVar): string {
  return `var(--${color})`;
}

export const GitGraphSvg = memo(function GitGraphSvg({
  model,
  visibleWidth,
}: {
  model: GitGraphRowModel;
  visibleWidth?: number;
}) {
  const { commit, visibleParents, inputSwimlanes, outputSwimlanes, circleIndex, circleColor, kind } = model;
  const inputIndex = inputSwimlanes.findIndex((node) => node.id === commit.id);
  const intersects = (left: number, right: number, extent = 0.5) =>
    visibleWidth === undefined || (right + extent >= 0 && left - extent <= visibleWidth);

  const paths: { d: string; color: GitGraphColorVar }[] = [];
  let outputIdx = 0;

  for (let i = 0; i < inputSwimlanes.length; i += 1) {
    const color = inputSwimlanes[i].color;
    if (inputSwimlanes[i].id === commit.id) {
      if (
        i !== circleIndex &&
        intersects(
          SWIMLANE_WIDTH * Math.min(i, circleIndex + 1),
          SWIMLANE_WIDTH * (i + 1),
          SWIMLANE_WIDTH + 0.5,
        )
      ) {
        paths.push({
          color,
          d: [
            `M ${SWIMLANE_WIDTH * (i + 1)} 0`,
            `A ${SWIMLANE_WIDTH} ${SWIMLANE_WIDTH} 0 0 1 ${SWIMLANE_WIDTH * i} ${NODE_Y}`,
            `H ${SWIMLANE_WIDTH * (circleIndex + 1)}`,
          ].join(" "),
        });
      } else if (i === circleIndex && visibleParents.length > 0) {
        outputIdx += 1;
      }
      continue;
    }

    if (
      outputIdx < outputSwimlanes.length &&
      inputSwimlanes[i].id === outputSwimlanes[outputIdx].id
    ) {
      if (i === outputIdx && intersects(SWIMLANE_WIDTH * (i + 1), SWIMLANE_WIDTH * (i + 1))) {
        paths.push({
          color,
          d: `M ${SWIMLANE_WIDTH * (i + 1)} 0 V ${SWIMLANE_HEIGHT}`,
        });
      } else if (
        i !== outputIdx &&
        intersects(
          SWIMLANE_WIDTH * Math.min(i + 1, outputIdx + 1),
          SWIMLANE_WIDTH * Math.max(i + 1, outputIdx + 1),
          CURVE_RADIUS + 0.5,
        )
      ) {
        const shiftRight = outputIdx > i;
        const x1 = SWIMLANE_WIDTH * (i + 1);
        const x2 = SWIMLANE_WIDTH * (outputIdx + 1);
        const topTurnX = shiftRight ? x1 + CURVE_RADIUS : x1 - CURVE_RADIUS;
        const botTurnX = shiftRight ? x2 - CURVE_RADIUS : x2 + CURVE_RADIUS;
        const topSweep = shiftRight ? 0 : 1;
        const botSweep = shiftRight ? 1 : 0;
        paths.push({
          color,
          d: [
            `M ${x1} 0`,
            `V ${NODE_Y - CURVE_RADIUS}`,
            `A ${CURVE_RADIUS} ${CURVE_RADIUS} 0 0 ${topSweep} ${topTurnX} ${NODE_Y}`,
            `H ${botTurnX}`,
            `A ${CURVE_RADIUS} ${CURVE_RADIUS} 0 0 ${botSweep} ${x2} ${NODE_Y + CURVE_RADIUS}`,
            `V ${SWIMLANE_HEIGHT}`,
          ].join(" "),
        });
      }
      outputIdx += 1;
    }
  }

  if (visibleParents.length > 1) {
    const parentOut = new Map<string, number>();
    for (let i = 0; i < outputSwimlanes.length; i += 1) {
      parentOut.set(outputSwimlanes[i].id, i);
    }
    for (let i = 1; i < visibleParents.length; i += 1) {
      const targetOut = parentOut.get(visibleParents[i]);
      if (
        targetOut === undefined ||
        !intersects(
          SWIMLANE_WIDTH * Math.min(targetOut, circleIndex + 1),
          SWIMLANE_WIDTH * Math.max(targetOut + 1, circleIndex + 1),
          SWIMLANE_WIDTH + 0.5,
        )
      ) {
        continue;
      }
      paths.push({
        color: outputSwimlanes[targetOut].color,
        d: [
          `M ${SWIMLANE_WIDTH * targetOut} ${NODE_Y}`,
          `A ${SWIMLANE_WIDTH} ${SWIMLANE_WIDTH} 0 0 1 ${SWIMLANE_WIDTH * (targetOut + 1)} ${SWIMLANE_HEIGHT}`,
          `M ${SWIMLANE_WIDTH * targetOut} ${NODE_Y}`,
          `H ${SWIMLANE_WIDTH * (circleIndex + 1)}`,
        ].join(" "),
      });
    }
  }

  const cx = SWIMLANE_WIDTH * (circleIndex + 1);
  if (inputIndex !== -1 && intersects(cx, cx)) {
    paths.push({
      color: inputSwimlanes[inputIndex].color,
      d: `M ${cx} 0 V ${NODE_Y}`,
    });
  }
  if (visibleParents.length > 0 && intersects(cx, cx)) {
    paths.push({
      color: circleColor,
      d: `M ${cx} ${NODE_Y} V ${SWIMLANE_HEIGHT}`,
    });
  }

  const width =
    SWIMLANE_WIDTH * (Math.max(inputSwimlanes.length, outputSwimlanes.length, circleIndex + 1, 1) + 1);
  const isMerge = commit.parentIds.length > 1;
  const circleExtent =
    kind === "HEAD" ? CIRCLE_RADIUS + 3 + CIRCLE_STROKE_WIDTH / 2 : isMerge ? CIRCLE_RADIUS + 1 : CIRCLE_RADIUS;
  const showCircle = intersects(cx, cx, circleExtent);

  return (
    <svg
      aria-hidden="true"
      className="block shrink-0 overflow-visible"
      width={width}
      height={SWIMLANE_HEIGHT}
      viewBox={`0 0 ${width} ${SWIMLANE_HEIGHT}`}
    >
      {paths.map((path, index) => (
        <path
          key={index}
          d={path.d}
          fill="none"
          stroke={graphColor(path.color)}
          strokeLinecap="round"
          strokeWidth={1.5}
        />
      ))}
      {showCircle && kind === "HEAD" && (
        <>
          <circle
            cx={cx}
            cy={NODE_Y}
            r={CIRCLE_RADIUS + 2.5}
            fill={graphColor(circleColor)}
            stroke="var(--background)"
            strokeWidth={CIRCLE_STROKE_WIDTH}
          />
          <circle cx={cx} cy={NODE_Y} r={1.5} fill="var(--background)" />
        </>
      )}
      {showCircle && kind !== "HEAD" && isMerge && (
        <>
          <circle cx={cx} cy={NODE_Y} r={CIRCLE_RADIUS + 1} fill={graphColor(circleColor)} />
          <circle cx={cx} cy={NODE_Y} r={CIRCLE_RADIUS - 1.5} fill="var(--background)" />
        </>
      )}
      {showCircle && kind !== "HEAD" && !isMerge && (
        <circle cx={cx} cy={NODE_Y} r={CIRCLE_RADIUS} fill={graphColor(circleColor)} />
      )}
    </svg>
  );
});
