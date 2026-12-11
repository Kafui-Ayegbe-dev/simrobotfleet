// A robot's identity colour next to its name. The name is always shown too,
// so colour is never the only way to tell robots apart.
export function RobotDot({ index }: { index?: number }) {
  return <span className={`robot-dot robot-dot--${(index ?? 0) % 5}`} aria-hidden="true" />;
}
