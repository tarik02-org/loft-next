import { useAgentChange } from "@loft/client/queries/agents";
import { LONGEST_DESCRIPTION, LONGEST_NAME } from "@loft/domain/Agent";
import type { Agent, AgentUse } from "@loft/domain/Agent";
import type { EntityScope } from "@loft/domain/EntityScope";
import { settingsParts } from "@loft/domain/SettingsPart";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { KeptInput } from "@loft/ui/KeptInput";
import { Problem } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { unheard } from "@loft/utils/answering";
import { useState } from "react";

import { EntityScopeField, useScopeLabel } from "#/components/settings/EntityScopeField.tsx";
import { Instructions } from "#/components/settings/SettingsFields.tsx";

const PARTS = settingsParts({
  about: { title: "About" },
  name: { title: "Name" },
  purpose: {
    title: "When to use it",
    description: "Other agents read this when they choose whom to give work to.",
  },
  uses: { title: "Can be used for", description: "Whether you choose it for threads, and other agents for subagents." },
  scope: { title: "Available in", description: "Where it can be chosen." },
});

const USES = [
  ["thread subagent", "Threads and subagents", ["thread", "subagent"]],
  ["thread", "Threads", ["thread"]],
  ["subagent", "Subagents", ["subagent"]],
] as const satisfies ReadonlyArray<readonly [string, string, ReadonlyArray<AgentUse>]>;

/** What it is, apart from what it changes where it works. Each change is kept at once. */
export function AboutAgent({ agent }: { readonly agent: Agent }) {
  const { shown, change, error } = useAgentChange(agent);
  const scopeLabel = useScopeLabel();
  const [isMoving, setIsMoving] = useState(false);
  const { name, description = "", uses } = shown;
  const use = USES.find(([, , all]) => all.length === uses.length && all.every((one) => uses.includes(one))) ?? USES[0];

  return (
    <>
      <Problem error={error} />
      <SettingsSection {...PARTS.about}>
        <SettingsRow
          {...PARTS.name}
          control={
            <KeptInput
              name={PARTS.name.title}
              aria-label={PARTS.name.title}
              className="w-64 max-w-full"
              required
              maxLength={LONGEST_NAME}
              value={name}
              onTell={(typed) => {
                const next = typed.trim();
                return next === "" || next === name ? undefined : change({ name: next });
              }}
            />
          }
        />
        <SettingsRow {...PARTS.purpose}>
          <div className="pt-2">
            <Instructions
              label={PARTS.purpose.title}
              kept={description}
              rows={2}
              maxLength={LONGEST_DESCRIPTION}
              placeholder="Reads changes and says what is wrong"
              onTell={(typed) => change({ description: typed.trim() === "" ? null : typed.trim() })}
            />
          </div>
        </SettingsRow>
        <SettingsRow
          {...PARTS.uses}
          control={
            <Select
              aria-label={PARTS.uses.title}
              className="w-60"
              value={use[0]}
              options={USES.map(([id, title]) => [id, title] as const)}
              onChange={(next) => {
                unheard(change({ uses: USES.find(([id]) => id === next)?.[2] ?? uses }));
              }}
            />
          }
        />
        <SettingsRow
          {...PARTS.scope}
          control={
            <>
              <span className="max-w-64 truncate text-sm text-muted-foreground">{scopeLabel(shown)}</span>
              <Button
                size="xs"
                variant="outline"
                aria-label="Change where it is available"
                onClick={() => {
                  setIsMoving(true);
                }}
              >
                Change…
              </Button>
            </>
          }
        />
      </SettingsSection>
      <DialogPresence>
        {isMoving ? (
          <ScopeDialog
            value={shown}
            onSave={(scope) => change({ scope })}
            onClose={() => {
              setIsMoving(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}

interface ScopeDialogProps {
  readonly value: EntityScope;
  readonly onSave: (scope: EntityScope) => Promise<unknown>;
  readonly onClose: () => void;
}

/** Kept as a whole: on the way from zones to a project it would belong to one that nobody has chosen. */
function ScopeDialog({ value: { projectId, zones }, onSave, onClose }: ScopeDialogProps) {
  const [scope, setScope] = useState<EntityScope>(
    projectId !== undefined ? { projectId } : zones === undefined ? {} : { zones },
  );
  return (
    <FormDialog title="Where it is available" onClose={onClose} onSubmit={() => onSave(scope)}>
      <EntityScopeField value={scope} onChange={setScope} />
    </FormDialog>
  );
}
