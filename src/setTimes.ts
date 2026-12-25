import { Exercise_fullName, Exercise_get } from "../upstream/src/models/exercise";
import { Weight_print } from "../upstream/src/models/weight";
import type { IHistoryRecord, ISettings } from "../upstream/src/types";

/**
 * The sets of a workout in the order they were logged, like `2026-12-23T16:06:54Z Squat 1x5 100kg @8`.
 * Upstream's text format groups the sets by exercise and has no times.
 */
export function setTimes(record: IHistoryRecord, settings: ISettings): string[] {
  return record.entries
    .flatMap((entry) => {
      const name = Exercise_fullName(Exercise_get(entry.exercise, settings.exercises), settings);
      return [
        ...entry.warmupSets.map((set) => ({ set, name: `${name} (warmup)` })),
        ...entry.sets.map((set) => ({ set, name })),
      ];
    })
    // Imported sets without a time of their own carry the start of the workout.
    .filter(({ set }) => set.isCompleted && set.timestamp && set.timestamp !== record.startTime)
    .sort((a, b) => a.set.timestamp! - b.set.timestamp!)
    .map(({ set, name }) => [
      new Date(set.timestamp!).toISOString().replace(/\.\d+/, ""),
      name,
      `1x${set.completedReps ?? 0}${set.completedRepsLeft == null ? "" : `|${set.completedRepsLeft}`}`,
      ...(set.completedWeight ? [Weight_print(set.completedWeight)] : []),
      ...(set.completedRpe == null ? [] : [`@${set.completedRpe}`]),
      ...(set.completedSetTimer == null ? [] : [`${set.completedSetTimer}s`]),
    ].join(" "));
}
