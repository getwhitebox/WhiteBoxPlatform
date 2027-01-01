"use client";
// Clickable top-down diagram of a container for marking where an issue is.
import { useState } from "react";
import {
  ISSUE_SIDE_LABELS,
  ISSUE_SURFACE_LABELS,
  ISSUE_ZONE_LABELS,
} from "@/lib/labels";
import type { IssueSide, IssueSurface, IssueZone } from "@/generated/prisma/client";

const ZONES: IssueZone[] = ["DOOR_END", "MIDDLE", "BACK_END"];
const SIDES: IssueSide[] = ["LEFT", "CENTER", "RIGHT"];
const SURFACES = Object.keys(ISSUE_SURFACE_LABELS) as IssueSurface[];

export function BoxDiagram({ initial }: {
  initial?: { surface?: string; zone?: string; side?: string };
}) {
  // Empty values (a new report) fall back to the floor, the most common spot.
  const startSurface = initial?.surface && initial.surface in ISSUE_SURFACE_LABELS ? initial.surface : "FLOOR";
  const [surface, setSurface] = useState<string>(startSurface);
  const [zone, setZone] = useState<string>(initial?.zone || "");
  const [side, setSide] = useState<string>(initial?.side || "");
  const surfaceLabel = ISSUE_SURFACE_LABELS[surface as IssueSurface] ?? "surface";
  const usesGrid = surface !== "DOORS" && surface !== "EXTERIOR";

  return (
    <div className="space-y-3">
      <input type="hidden" name="surface" value={surface} />
      <input type="hidden" name="zone" value={usesGrid ? zone : ""} />
      <input type="hidden" name="side" value={usesGrid ? side : ""} />

      <fieldset>
        <legend className="mb-1 text-sm font-medium text-zinc-700 dark:text-zinc-300">Which surface?</legend>
        <div className="flex flex-wrap gap-2">
          {SURFACES.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={surface === s}
              onClick={() => setSurface(s)}
              className={
                "min-h-11 rounded-full px-4 text-sm font-medium ring-1 md:min-h-9 " +
                (surface === s
                  ? "bg-brand text-white ring-brand"
                  : "bg-white text-zinc-700 ring-zinc-300 hover:bg-zinc-50 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-700")
              }
            >
              {ISSUE_SURFACE_LABELS[s]}
            </button>
          ))}
        </div>
      </fieldset>

      {usesGrid && (
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Where on the {surfaceLabel.toLowerCase()}? Tap a square (optional)
          </legend>
          <p className="mb-2 text-xs text-zinc-600 dark:text-zinc-400">
            Looking down on the box from above, standing at the doors. Left and right are as you look in.
          </p>
          <div className="flex max-w-sm items-stretch gap-2">
            <div className="flex w-10 items-center justify-center rounded-lg bg-amber-100 text-xs font-semibold text-amber-900 [writing-mode:vertical-rl] dark:bg-amber-950 dark:text-amber-200">
              DOORS
            </div>
            <div className="grid flex-1 grid-cols-3 grid-rows-3 gap-1 rounded-lg bg-zinc-200 p-1 dark:bg-zinc-700">
              {SIDES.map((sd) =>
                ZONES.map((z) => {
                  const selected = zone === z && side === sd;
                  return (
                    <button
                      key={`${z}-${sd}`}
                      type="button"
                      aria-pressed={selected}
                      aria-label={`${ISSUE_ZONE_LABELS[z]}, ${ISSUE_SIDE_LABELS[sd]}`}
                      onClick={() => {
                        if (selected) {
                          setZone("");
                          setSide("");
                        } else {
                          setZone(z);
                          setSide(sd);
                        }
                      }}
                      className={
                        "h-12 rounded text-xs leading-tight " +
                        (selected
                          ? "bg-red-600 font-semibold text-white"
                          : "bg-white text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:bg-zinc-900 dark:hover:bg-zinc-800")
                      }
                    >
                      {selected ? "●" : ""}
                    </button>
                  );
                }),
              )}
            </div>
            <div className="flex w-6 items-center justify-center text-xs text-zinc-600 dark:text-zinc-400 [writing-mode:vertical-rl]">
              back
            </div>
          </div>
          <div className="mt-1 flex max-w-sm justify-between pl-12 text-xs text-zinc-600 dark:text-zinc-400">
            <span>door end</span>
            <span>middle</span>
            <span>back end</span>
          </div>
          <p className="mt-2 text-sm text-zinc-700 dark:text-zinc-300">
            {zone && side
              ? `Marked: ${ISSUE_ZONE_LABELS[zone as IssueZone].toLowerCase()}, ${ISSUE_SIDE_LABELS[side as IssueSide].toLowerCase()} side`
              : "No spot marked"}
          </p>
        </fieldset>
      )}
    </div>
  );
}
