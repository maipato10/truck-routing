import { TRUCK_BODY, TRUCK_VIEWBOX, TRUCK_WINDOW } from "@/lib/truckShape";

/** Navy pill with a truck and the route letter: the same badge the map shows for each moving truck. */
export function TruckBadge({ id }: { id: string }) {
  return (
    <span
      className="inline-flex h-5.5 flex-none items-center gap-1 rounded-full bg-navy-deep pr-1.5 pl-1 text-[11px] font-extrabold text-white"
      aria-hidden="true"
    >
      <svg width={18} height={12} viewBox={`0 0 ${TRUCK_VIEWBOX.width} ${TRUCK_VIEWBOX.height}`}>
        <path d={TRUCK_BODY} fill="currentColor" />
        <path d={TRUCK_WINDOW} className="fill-navy-deep" />
      </svg>
      {id}
    </span>
  );
}
