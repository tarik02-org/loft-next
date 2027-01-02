import type { ControlOfEnvironments } from "#/components/equipment/EquipmentControl.tsx";
import { ProjectPicker } from "#/components/projects/ProjectPicker.tsx";
import type { NamingHere } from "#/components/projects/ProjectPicker.tsx";
import { withUsual } from "@loft/client/choosing/environmentChoice";
import { isShownIn } from "@loft/client/projects/zoneOfPlace";
import { useProjectsToPick } from "@loft/client/queries/lists";
import { useEquipmentLists } from "@loft/client/queries/together";
import { useShownZone } from "@loft/client/finding/shownZone";
import { ZonePicker } from "#/components/zones/ZonePicker.tsx";
import { onlyIn } from "@loft/domain/Zones";

interface PlacePickersProps extends Pick<ControlOfEnvironments, "value" | "zoneId" | "onChange"> {
  /** How a new project gets a name. In the project heading that has a field of its own. */
  readonly naming?: Pick<NamingHere, "next">;
}

/** The zone of a new project, and what it is inside of. */
export function PlacePickers(props: PlacePickersProps) {
  const lists = useEquipmentLists();
  const shown = useShownZone();
  const known = useProjectsToPick();
  const { value, naming, zoneId, onChange } = props;
  const { parentId, environmentIds, name } = value;
  return (
    <>
      {(naming !== undefined || parentId === null) && (
        <ZonePicker
          value={zoneId}
          onChange={(next) => {
            onChange({ ...value, zoneId: next });
          }}
        />
      )}
      <ProjectPicker
        side={naming === undefined ? "bottom" : "top"}
        none={naming === undefined ? "No other project" : "No project"}
        // One of another zone takes that along.
        projects={naming === undefined ? known : known.filter((one) => isShownIn(shown, onlyIn(one.zoneId)))}
        value={parentId}
        naming={
          naming && {
            ...naming,
            parentId,
            name,
            onName: (next) => {
              onChange({ ...value, name: next });
            },
            onClear: () => {
              onChange({ parentId, environmentIds });
            },
          }
        }
        onPick={(chosen) => {
          onChange({
            ...(naming === undefined ? value : {}),
            parentId: chosen,
            environmentIds: withUsual(lists, environmentIds, chosen),
          });
        }}
      />
    </>
  );
}
