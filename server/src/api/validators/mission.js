import { WORLD } from "../../config/index.js";
import { FINAL_STATES, OPEN_STATES } from "../../missions/MissionManager.js";

export const MISSION_STATES = [...OPEN_STATES, ...FINAL_STATES];

/** Returns { value } on success or { errors: [...] } on failure. */
/** robotId is optional: leave it out to let the dispatcher pick a robot. */
export function validateCreateMission(body = {}) {
  const { robotId, x, y } = body;
  const errors = [];
  const inWorld = (v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= WORLD.halfSize;

  if (robotId != null && (typeof robotId !== "string" || !robotId))
    errors.push("robotId must be a non-empty string, or left out to let the fleet pick");
  if (!inWorld(x)) errors.push(`x must be a number in [-${WORLD.halfSize}, ${WORLD.halfSize}] m`);
  if (!inWorld(y)) errors.push(`y must be a number in [-${WORLD.halfSize}, ${WORLD.halfSize}] m`);

  return errors.length ? { errors } : { value: { robotId, goal: { x, y } } };
}

export function validateMissionQuery(query = {}) {
  const { state, robotId } = query;
  if (state && !MISSION_STATES.includes(state))
    return { errors: [`state must be one of: ${MISSION_STATES.join(", ")}`] };
  return { value: { state, robotId } };
}
