import { Rectangle, type BarShapeProps, type RectangleProps } from "recharts";

/**
 * Shape for the inner bar of a two-bar `stackOffset="sign"` stack. When the
 * outer bar is empty or points the other way, this bar ends the stack on its
 * side of zero, so it gets the rounded corners.
 */
export function stackEndBar(key: string, outerKey: string, radius: RectangleProps["radius"]) {
  return function StackEndBar(props: BarShapeProps) {
    const endsStack = props.payload[key] * props.payload[outerKey] <= 0;
    return <Rectangle {...props} radius={endsStack ? radius : 0} />;
  };
}
